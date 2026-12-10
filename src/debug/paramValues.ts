/* Modelo puro do diálogo de parâmetros do debugger (PRD-004, FR-3/P5).

   O diálogo só produz valores serializáveis; a matriz P5 de bind continua no
   main (`electron/debug/target.ts`), fonte única. Aqui ficam:
   - pré-preenchimento de DEFAULT_VALUE (aspas de literal removidas);
   - validação inline (nunca deixa valor inválido chegar ao Oracle);
   - BOOLEAN tri-state (TRUE/FALSE/NULL);
   - RAW/BLOB em hex Oracle `X'..'`, `0x..` ou bare (dígitos pares);
   - NULL explícito para IN e checkbox NULL para OUT/IN OUT. */

export type DebugParameterDescriptor = {
  name: string;
  dataType: string;
  mode: string;
  position: number;
  default: string | null;
  supported: boolean;
  unsupportedReason?: string;
};

export type ParamFieldState = {
  name: string;
  dataType: string;
  mode: string;
  supported: boolean;
  unsupportedReason?: string;
  /** Texto digitado; BOOLEAN usa TRUE/FALSE/NULL. */
  value: string;
  /** NULL explícito de OUT/IN OUT (vazio ⇒ BIND_OUT). */
  isNull: boolean;
};

export type DebugStartValue = {
  name: string;
  dataType: string;
  mode: string;
  value?: unknown;
  hasValue?: boolean;
};

export type ParamValidation = {
  ok: boolean;
  errors: Record<string, string>;
  values: DebugStartValue[];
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

export function normalizeParamMode(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\//g, ' ')
    .replace(/\s+/g, ' ');
}

export function baseParamType(dataType: unknown): string {
  return String(dataType ?? '')
    .trim()
    .toUpperCase()
    .replace(/^SYS\./, '')
    .replace(/\(.*\)\s*$/, '')
    .trim();
}

function stripSqlStringLiteral(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function defaultFieldValue(
  descriptor: DebugParameterDescriptor,
  mode: string,
): { value: string; isNull: boolean } {
  const raw = descriptor.default == null ? '' : String(descriptor.default).trim();
  if (baseParamType(descriptor.dataType) === 'BOOLEAN') {
    if (!raw) return { value: mode === 'IN' ? 'NULL' : 'NULL', isNull: mode !== 'IN' };
    const upper = raw.toUpperCase();
    if (upper === 'TRUE' || upper === '1') return { value: 'TRUE', isNull: false };
    if (upper === 'FALSE' || upper === '0') return { value: 'FALSE', isNull: false };
    if (upper === 'NULL') return { value: 'NULL', isNull: mode !== 'IN' };
    return { value: raw, isNull: false };
  }
  if (!raw) return { value: '', isNull: mode !== 'IN' };
  return { value: stripSqlStringLiteral(raw), isNull: false };
}

export function createParamFields(
  parameters: DebugParameterDescriptor[],
): ParamFieldState[] {
  return (parameters ?? []).map((descriptor) => {
    const mode = normalizeParamMode(descriptor.mode) || 'IN';
    const initial = defaultFieldValue(descriptor, mode);
    return {
      name: String(descriptor.name ?? ''),
      dataType: String(descriptor.dataType ?? ''),
      mode,
      supported: descriptor.supported !== false,
      ...(descriptor.unsupportedReason
        ? { unsupportedReason: descriptor.unsupportedReason }
        : {}),
      value: initial.value,
      isNull: initial.isNull,
    };
  });
}

/** Hex Oracle: `X'0AFF'`, `0x0AFF` ou bare. Devolve os dígitos como digitados. */
export function parseHexValue(value: unknown): string {
  const trimmed = String(value ?? '').trim();
  const oracle = /^x'([0-9a-f]*)'$/i.exec(trimmed);
  const prefix = /^0x([0-9a-f]*)$/i.exec(trimmed);
  const hex = oracle ? oracle[1] : prefix ? prefix[1] : trimmed;
  if (!/^[0-9a-f]*$/i.test(hex)) {
    throw new Error('hexadecimal inválido (use apenas 0-9/A-F).');
  }
  if (hex.length % 2 !== 0) {
    throw new Error('hexadecimal inválido (use dígitos pares).');
  }
  if (hex.length / 2 > 32767) {
    throw new Error('hexadecimal excede o limite de 32 KB do v1.');
  }
  return hex;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2})?$/;

/** Formata no fuso local: o Oracle recebe a data como o usuário digitou.
    `toISOString()` converte para UTC e deslocava o dia à noite no Brasil. */
export function formatLocalDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function dateValue(value: string): string {
  if (value.toUpperCase() === 'SYSDATE') {
    return formatLocalDateTime(new Date());
  }
  if (!DATE_RE.test(value)) {
    throw new Error('data inválida (use ISO YYYY-MM-DD[ HH24:MI:SS]).');
  }
  return value;
}

function isTextLike(base: string): boolean {
  return (
    TEXT_TYPES.has(base) ||
    base.startsWith('TIMESTAMP') ||
    base.startsWith('INTERVAL')
  );
}

function validateValue(
  field: ParamFieldState,
  raw: string,
): { value: unknown; hasValue: boolean } {
  const base = baseParamType(field.dataType);
  if (base === 'BOOLEAN') {
    const upper = raw.toUpperCase();
    if (upper === 'TRUE') return { value: true, hasValue: true };
    if (upper === 'FALSE') return { value: false, hasValue: true };
    if (upper === 'NULL') return { value: null, hasValue: true };
    throw new Error('BOOLEAN aceita TRUE, FALSE ou NULL.');
  }
  if (NUMERIC_TYPES.has(base)) {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error('valor numérico inválido.');
    return { value: raw, hasValue: true };
  }
  if (BINARY_TYPES.has(base)) {
    return { value: parseHexValue(raw), hasValue: true };
  }
  if (base === 'DATE') {
    return { value: dateValue(raw), hasValue: true };
  }
  if (isTextLike(base)) {
    if (TEXT_TYPES.has(base)) {
      const size = /\((\d+)\)/.exec(String(field.dataType ?? ''));
      if (size && raw.length > Number(size[1])) {
        throw new Error(`comprimento máximo ${size[1]} (informado ${raw.length}).`);
      }
    }
    return { value: raw, hasValue: true };
  }
  throw new Error(`tipo ${field.dataType || '(vazio)'} não suportado no v1.`);
}

export function validateParamFields(fields: ParamFieldState[]): ParamValidation {
  const errors: Record<string, string> = {};
  const values: DebugStartValue[] = [];

  for (const field of fields ?? []) {
    const label = field.name || 'parâmetro';
    const mode = normalizeParamMode(field.mode) || 'IN';
    if (!['IN', 'OUT', 'IN OUT'].includes(mode)) {
      errors[label] = `direção inválida: ${field.mode}`;
      continue;
    }
    if (!field.supported) {
      errors[label] = field.unsupportedReason || 'tipo não suportado no v1.';
      continue;
    }

    /* Texto preserva os espaços digitados; os demais tipos usam o valor
       aparado. `'NULL'` entre aspas é a string literal; `NULL` puro é o SQL
       NULL (sem isso, nunca era possível enviar a palavra NULL a um VARCHAR2). */
    const original = String(field.value ?? '');
    const raw = original.trim();
    const base = baseParamType(field.dataType);
    const textLike = isTextLike(base);
    const quoted = textLike ? /^'(.*)'$/s.exec(original.trim()) : null;
    if (mode !== 'IN' && field.isNull) {
      values.push({ name: field.name, dataType: field.dataType, mode, hasValue: false });
      continue;
    }
    const empty = textLike ? original.length === 0 : raw === '';
    if (empty) {
      if (mode === 'IN') {
        errors[label] = 'informe um valor (ou NULL explícito).';
      } else {
        values.push({ name: field.name, dataType: field.dataType, mode, hasValue: false });
      }
      continue;
    }
    if (!quoted && raw.toUpperCase() === 'NULL') {
      values.push({ name: field.name, dataType: field.dataType, mode, value: null, hasValue: true });
      continue;
    }
    try {
      const parsed = validateValue(field, quoted ? quoted[1] : textLike ? original : raw);
      values.push({
        name: field.name,
        dataType: field.dataType,
        mode,
        value: parsed.value,
        hasValue: parsed.hasValue,
      });
    } catch (error) {
      errors[label] = (error as { message?: string } | null)?.message ?? String(error);
    }
  }

  return { ok: Object.keys(errors).length === 0, errors, values };
}
