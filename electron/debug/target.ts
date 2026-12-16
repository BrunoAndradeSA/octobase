/* Bloco de chamada do alvo (FR-3/FR-8, contrato do PRD-004).

   Monta `BEGIN [ :qc_ret := ] "OWNER"."UNIT"[."SUB"](:p1, ...); END;` a partir
   dos valores do diálogo. Nenhum identificador é interpolado sem validação e
   nenhum valor entra no SQL: valores sempre viajam em binds. A matriz P5 é
   aplicada aqui (tipo do bind) para que o main não duplique regras.

   Lacunas registradas: BOOLEAN OUT/IN OUT usa `DB_TYPE_BOOLEAN` (não medido no
   POC; o caminho medido é IN via `sys.diutil.int_to_bool`). BLOB/RAW usam
   `BUFFER` com teto de 32 KB no v1; LOB sob demanda é PRD-005. */

import oracledb from 'oracledb';
import {
  DebugError,
  isValidOracleIdentifier,
  packageMode,
  quoteOracleIdentifier,
} from './shared';

export type TargetValue = {
  /** Nome do parâmetro (só para diagnóstico; o bind é posicional). */
  name: string;
  /** Tipo formatado vindo de ALL_ARGUMENTS (ex.: `VARCHAR2(30)`). */
  dataType: string;
  /** `IN` | `OUT` | `IN OUT` (aceita `IN/OUT`). Default `IN`. */
  mode?: string;
  /** Presente ⇒ valor inicial; ausente em OUT significa BIND_OUT puro. */
  value?: unknown;
  /** Força a presença do valor (permite NULL explícito em OUT/IN OUT). */
  hasValue?: boolean;
};

export type TargetCallInput = {
  owner: string;
  name: string;
  /** Tipo do objeto: PROCEDURE/FUNCTION/PACKAGE/PACKAGE BODY. */
  type: string;
  /** Subprograma para PACKAGE/PACKAGE BODY. */
  subprogram?: string | null;
  /** Tipo de retorno (posição 0), presente para function. */
  returnType?: string | null;
  values?: TargetValue[];
};

export type TargetCall = {
  sql: string;
  binds: Record<string, any>;
};

const NUMERIC_TYPES = new Set([
  'NUMBER',
  'NUMERIC',
  'DECIMAL',
  'INTEGER',
  'INT',
  'SMALLINT',
  'FLOAT',
  'REAL',
  'BINARY_FLOAT',
  'BINARY_DOUBLE',
  'PLS_INTEGER',
  'BINARY_INTEGER',
  'SIMPLE_INTEGER',
]);

const TEXT_TYPES = new Set([
  'VARCHAR2',
  'VARCHAR',
  'NVARCHAR2',
  'CHAR',
  'NCHAR',
  'CLOB',
  'NCLOB',
  'LONG',
  'XMLTYPE',
  'ROWID',
  'UROWID',
]);

const BINARY_TYPES = new Set(['RAW', 'BLOB', 'LONG RAW']);

function identifier(value: unknown, label: string): string {
  const name = String(value ?? '').trim();
  if (!isValidOracleIdentifier(name)) {
    throw new DebugError(
      'E_DEBUG_WRAPPED',
      `${label} inválido: use um identificador Oracle (nome simples ou citado com aspas duplas) antes de iniciar o debug.`,
    );
  }
  // Nome já citado é preservado (aceita `""` interno); nome simples é
  // normalizado para maiúsculas (como o Oracle resolve não-citado) e citado
  // para nunca interpolar sem escape (FR-8).
  return name.startsWith('"') ? name : quoteOracleIdentifier(name.toUpperCase());
}

function baseType(dataType: unknown): string {
  return String(dataType ?? '')
    .trim()
    .toUpperCase()
    .replace(/^SYS\./, '')
    .replace(/\(.*\)\s*$/, '')
    .trim();
}

function isNumeric(base: string): boolean {
  return NUMERIC_TYPES.has(base);
}

function isText(base: string): boolean {
  return (
    TEXT_TYPES.has(base) ||
    base === 'DATE' ||
    base.startsWith('TIMESTAMP') ||
    base.startsWith('INTERVAL')
  );
}

function isBinary(base: string): boolean {
  return BINARY_TYPES.has(base);
}

function isBoolean(base: string): boolean {
  return base === 'BOOLEAN';
}

function illegalValue(label: string, detail: string): DebugError {
  return new DebugError('E_DEBUG_ILLEGAL_VALUE', `${label}: ${detail}`);
}

function unsupportedType(label: string, dataType: string): DebugError {
  return new DebugError(
    'E_DEBUG_UNSUPPORTED_TYPE',
    `${label}: tipo ${dataType} não suportado no v1.`,
  );
}

function decodeBinary(value: unknown, label: string): Buffer | null {
  if (value == null) return null;
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) return value;
  if (typeof value !== 'string') {
    throw illegalValue(label, 'RAW/BLOB deve ser Buffer ou texto hexadecimal.');
  }
  const trimmed = value.trim();
  const oracleHex = /^x'([0-9a-f]*)'$/i.exec(trimmed);
  const prefixHex = /^0x([0-9a-f]*)$/i.exec(trimmed);
  const hex = oracleHex ? oracleHex[1] : prefixHex ? prefixHex[1] : trimmed;
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length % 2 !== 0) {
    throw illegalValue(label, 'hexadecimal inválido (use dígitos pares).');
  }
  return Buffer.from(hex, 'hex');
}

function dateValue(value: unknown, label: string): Date | null {
  if (value == null) return null;
  if (value instanceof Date) return value;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/.exec(
    String(value).trim(),
  );
  if (!match) {
    throw illegalValue(label, 'data inválida (use ISO YYYY-MM-DD[ HH24:MI:SS]).');
  }
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
  const parsed = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  /* `new Date` normaliza 2026-02-30 para março; rejeitar em vez de enviar
     uma data que o usuário não digitou. */
  if (
    parsed.getFullYear() !== Number(year) ||
    parsed.getMonth() !== Number(month) - 1 ||
    parsed.getDate() !== Number(day) ||
    parsed.getHours() !== Number(hour) ||
    parsed.getMinutes() !== Number(minute) ||
    parsed.getSeconds() !== Number(second)
  ) {
    throw illegalValue(label, 'data inválida (use ISO YYYY-MM-DD[ HH24:MI:SS]).');
  }
  return parsed;
}

/** NUMBER é enviado como string para preservar até 38 dígitos; o driver
    converte para NUMBER sem passar pelo double do JavaScript. */
function numberValue(value: unknown, label: string): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
    throw illegalValue(label, 'valor numérico inválido.');
  }
  return text;
}

function bindTypeFor(
  dataType: string,
  label: string,
  dir?: number,
): { type: any; maxSize?: number } {
  const base = baseType(dataType);
  if (isNumeric(base)) return { type: oracledb.NUMBER };
  if (isBoolean(base)) return { type: oracledb.DB_TYPE_BOOLEAN };
  if (isBinary(base)) {
    if (dir === oracledb.BIND_OUT && base === 'BLOB') {
      return { type: oracledb.BLOB };
    }
    return { type: oracledb.BUFFER, maxSize: 32767 };
  }
  if (isText(base)) {
    if (dir === oracledb.BIND_OUT && (base === 'CLOB' || base === 'NCLOB')) {
      return { type: oracledb.CLOB };
    }
    return base === 'DATE'
      ? { type: oracledb.DATE }
      : { type: oracledb.STRING, maxSize: 32767 };
  }
  throw unsupportedType(label, dataType);
}

function valueFor(
  dataType: string,
  value: unknown,
  label: string,
): { value: unknown; expression?: string } {
  const base = baseType(dataType);
  if (value == null) return { value: null };
  if (isNumeric(base)) return { value: numberValue(value, label) };
  if (isBoolean(base)) {
    return { value: Boolean(value) };
  }
  if (isBinary(base)) return { value: decodeBinary(value, label) };
  if (base === 'DATE') return { value: dateValue(value, label) };
  if (isText(base)) return { value: String(value) };
  throw unsupportedType(label, dataType);
}

type ArgumentPlan = {
  bind: Record<string, any>;
  expression: string;
  declaration?: string;
  postAssignment?: string;
};

function buildArgument(
  spec: TargetValue,
  bindName: string,
  index: number,
): ArgumentPlan {
  const label = spec.name || `parâmetro ${index + 1}`;
  const mode = packageMode(spec.mode);
  const hasValue = spec.hasValue ?? spec.value !== undefined;
  const base = baseType(spec.dataType);

  if (!['IN', 'OUT', 'IN OUT'].includes(mode)) {
    throw illegalValue(label, `direção inválida: ${spec.mode}`);
  }
  if (!isNumeric(base) && !isBoolean(base) && !isBinary(base) && !isText(base)) {
    throw unsupportedType(label, spec.dataType);
  }
  if (mode === 'IN' && !hasValue) {
    throw illegalValue(label, 'parâmetro IN exige valor (use NULL explícito).');
  }

  if (isBoolean(base) && mode === 'IN') {
    return {
      bind: {
        dir: oracledb.BIND_IN,
        type: oracledb.NUMBER,
        val: spec.value == null ? null : spec.value ? 1 : 0,
      },
      expression: `sys.diutil.int_to_bool(:${bindName})`,
    };
  }

  /* BOOLEAN OUT/IN OUT não tem tipo de bind no driver: o POC mediu DIUTIL.
     A variável local boolean recebe/devolve por int_to_bool/bool_to_int. */
  if (isBoolean(base)) {
    const variable = `l_${bindName}`;
    if (!hasValue) {
      return {
        bind: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        expression: variable,
        declaration: `${variable} boolean;`,
        postAssignment: `:${bindName} := sys.diutil.bool_to_int(${variable});`,
      };
    }
    return {
      bind: {
        dir: oracledb.BIND_INOUT,
        type: oracledb.NUMBER,
        val: spec.value == null ? null : spec.value ? 1 : 0,
      },
      expression: variable,
      declaration: `${variable} boolean := sys.diutil.int_to_bool(:${bindName});`,
      postAssignment: `:${bindName} := sys.diutil.bool_to_int(${variable});`,
    };
  }

  const dir = mode === 'IN'
    ? oracledb.BIND_IN
    : hasValue
      ? oracledb.BIND_INOUT
      : oracledb.BIND_OUT;
  const { type, maxSize } = bindTypeFor(spec.dataType, label, dir);

  const bind: Record<string, any> = { dir, type };
  if (maxSize != null) bind.maxSize = maxSize;
  if (dir !== oracledb.BIND_OUT) {
    const { value } = valueFor(spec.dataType, spec.value, label);
    bind.val = value;
    /* NUMBER viaja como texto para preservar os 38 dígitos; o driver rejeita
       `type: NUMBER` com valor string (NJS-011). Bind como STRING e o Oracle
       converte implicitamente no parâmetro NUMBER. */
    if (isNumeric(base) && typeof value === 'string') {
      bind.type = oracledb.STRING;
      if (dir === oracledb.BIND_INOUT) bind.maxSize = 128;
    }
  }

  return { bind, expression: `:${bindName}` };
}

type ReturnPlan = {
  bind: Record<string, any>;
  target: string;
  declaration?: string;
  postAssignment?: string;
};

function buildReturnPlan(returnType: unknown): ReturnPlan {
  const dataType = String(returnType ?? '').trim();
  if (!dataType) {
    throw new DebugError(
      'E_DEBUG_WRAPPED',
      'Função exige o tipo de retorno (posição 0 de ALL_ARGUMENTS).',
    );
  }
  const label = 'retorno';
  const base = baseType(dataType);
  if (isBoolean(base)) {
    return {
      bind: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      target: 'l_qc_ret',
      declaration: 'l_qc_ret boolean;',
      postAssignment: ':qc_ret := sys.diutil.bool_to_int(l_qc_ret);',
    };
  }
  /* CLOB/BLOB de retorno precisam do tipo LOB; STRING/BUFFER truncaria em
     32 KB. A leitura/truncamento de exibição é do PRD-005. */
  if (base === 'CLOB' || base === 'NCLOB') {
    return {
      bind: { dir: oracledb.BIND_OUT, type: oracledb.CLOB },
      target: ':qc_ret',
    };
  }
  if (base === 'BLOB') {
    return {
      bind: { dir: oracledb.BIND_OUT, type: oracledb.BLOB },
      target: ':qc_ret',
    };
  }
  const { type, maxSize } = bindTypeFor(dataType, label);
  const bind: Record<string, any> = { dir: oracledb.BIND_OUT, type };
  if (maxSize != null) bind.maxSize = maxSize;
  return { bind, target: ':qc_ret' };
}

export function buildTargetCall(input: TargetCallInput): TargetCall {
  const type = String(input.type ?? '').trim().toUpperCase().replace(/_/g, ' ');
  const isPackage = type === 'PACKAGE' || type === 'PACKAGE BODY';
  const owner = identifier(input.owner, 'owner');

  let callee: string;
  if (isPackage) {
    const subprogram = String(input.subprogram ?? '').trim();
    if (!subprogram) {
      throw new DebugError(
        'E_DEBUG_WRAPPED',
        'PACKAGE exige o subprograma selecionado antes de iniciar o debug.',
      );
    }
    callee = `${owner}.${identifier(input.name, 'package')}.${identifier(subprogram, 'subprograma')}`;
  } else {
    callee = `${owner}.${identifier(input.name, 'objeto')}`;
  }

  const args: string[] = [];
  const binds: Record<string, any> = {};
  const declarations: string[] = [];
  const postAssignments: string[] = [];
  (input.values ?? []).forEach((spec, index) => {
    const bindName = `p${index + 1}`;
    const plan = buildArgument(spec, bindName, index);
    binds[bindName] = plan.bind;
    if (plan.declaration) declarations.push(plan.declaration);
    if (plan.postAssignment) postAssignments.push(plan.postAssignment);
    args.push(plan.expression);
  });

  const argumentList = args.length ? `(${args.join(', ')})` : '';
  const call = `${callee}${argumentList}`;
  const isFunction = type === 'FUNCTION' || input.returnType != null;

  let callStatement: string;
  if (isFunction) {
    const plan = buildReturnPlan(input.returnType);
    binds.qc_ret = plan.bind;
    if (plan.declaration) declarations.push(plan.declaration);
    if (plan.postAssignment) postAssignments.push(plan.postAssignment);
    callStatement = `${plan.target} := ${call};`;
  } else {
    callStatement = `${call};`;
  }

  if (declarations.length || postAssignments.length) {
    return {
      sql: `declare\n  ${declarations.join('\n  ')}\nbegin\n  ${callStatement}\n  ${postAssignments.join('\n  ')}\nend;`,
      binds,
    };
  }
  return { sql: `begin ${callStatement} end;`, binds };
}
