/* Descritores de parâmetros do debugger (B7 / FR-7).

   Fonte: spec §6.2 (`debug:params`), §6.5 B7 e matriz P5 (§7). Lista
   subprogramas via ALL_PROCEDURES e parâmetros via ALL_ARGUMENTS com
   data_level = 0. Standalone usa `package_name is null`; package exige
   `package_name = :pkg` **e** `object_name = :sub` (nunca `or null`).

   O payload é discriminado (`kind:'subprograms'` | `kind:'parameters'`). Nenhum
   identificador é interpolado; todas as consultas usam binds. */

import oracledb from 'oracledb';
import {
  packageArgumentType,
  packageMode,
  type ArgumentRow,
} from './shared';

export type ParamsConnection = {
  execute(
    sql: string,
    binds?: Record<string, unknown>,
    opts?: unknown,
  ): Promise<{ rows?: unknown[] } | null | undefined>;
};

export type ParamInput = {
  owner: string;
  name: string;
  type: string;
  subprogram?: string | null;
  overload?: string | null;
};

export type SubprogramDescriptor = {
  name: string;
  subprogramId: number | null;
  overload: string | null;
  /** Parâmetros do subprograma (uma consulta por package, não N+1). */
  parameters?: ParameterDescriptor[];
};

export type OverloadDescriptor = {
  subprogramId: number | null;
  overload: string | null;
};

export type ParameterDescriptor = {
  name: string;
  dataType: string;
  mode: string;
  position: number;
  default: string | null;
  supported: boolean;
  unsupportedReason?: string;
};

export type SubprogramsPayload = {
  kind: 'subprograms';
  subprograms: SubprogramDescriptor[];
  /** true quando ALL_ARGUMENTS não pôde ser lido (lista só com nomes). */
  parametersUnavailable?: boolean;
};

export type ParametersPayload = {
  kind: 'parameters';
  subprogram: string;
  overloads: OverloadDescriptor[];
  parameters: ParameterDescriptor[];
  /** Tipo da posição 0 (retorno de function), ausente em procedures. */
  returnType?: string;
};

export type ParamsPayload = SubprogramsPayload | ParametersPayload;

const PACKAGE_TYPES = new Set(['PACKAGE', 'PACKAGE BODY']);
const COMPILABLE_TYPES = new Set(['PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY']);

function normalizeType(type: unknown): string {
  return String(type ?? '')
    .trim()
    .toUpperCase()
    .replace(/_/g, ' ');
}

export function canCompileObject(type: unknown): boolean {
  return COMPILABLE_TYPES.has(normalizeType(type));
}

// ---------------------------------------------------------------------------
// matriz P5 (§7): escalares suportados; RECORD/ROW TYPE/coleção/REF CURSOR/
// objetos/unknown não são.
// ---------------------------------------------------------------------------
const SUPPORTED_BASES = [
  'NUMBER',
  'PLS_INTEGER',
  'BINARY_INTEGER',
  'BINARY_FLOAT',
  'BINARY_DOUBLE',
  'VARCHAR2',
  'NVARCHAR2',
  'CHAR',
  'NCHAR',
  'DATE',
  'TIMESTAMP',
  'INTERVAL',
  'RAW',
  'BLOB',
  'ROWID',
  'UROWID',
  'CLOB',
  'NCLOB',
  'BOOLEAN',
];

function baseType(dataType: string): string {
  return dataType.replace(/\(.*\)\s*$/, '').trim().toUpperCase();
}

function isSupportedType(dataType: string): boolean {
  const base = baseType(dataType);
  return SUPPORTED_BASES.some((supported) => base === supported || base.startsWith(`${supported} `));
}

function unsupportedReason(row: ArgumentRow, dataType: string): string {
  const raw = String(row.DATA_TYPE ?? '').trim().toUpperCase();
  const upperType = dataType.trim().toUpperCase();

  if (/%ROWTYPE$/.test(upperType)) {
    return '%ROWTYPE não suportado no v1';
  }
  if (raw === 'PL/SQL RECORD' || /\bRECORD\b/.test(upperType)) {
    return 'RECORD não suportado no v1';
  }
  if (
    raw === 'PL/SQL TABLE' ||
    /TABLE OF|VARRAY|ASSOCIATIVE ARRAY/.test(raw) ||
    /TABLE OF|VARRAY|ASSOCIATIVE ARRAY/.test(upperType)
  ) {
    return 'coleções (TABLE OF/VARRAY) não suportadas no v1';
  }
  if (/REF\s*CURSOR|SYS_REFCURSOR/.test(upperType)) {
    return 'REF CURSOR não suportado no v1';
  }
  return `tipo não suportado no v1: ${dataType}`;
}

function parameterDescriptor(row: ArgumentRow, owner: string): ParameterDescriptor {
  const dataType = packageArgumentType(row, owner);
  const supported = isSupportedType(dataType);
  const result: ParameterDescriptor = {
    name: String(row.ARGUMENT_NAME),
    dataType,
    mode: packageMode(row.IN_OUT),
    position: Number(row.POSITION) || 0,
    default: row.DEFAULT_VALUE == null ? null : String(row.DEFAULT_VALUE),
    supported,
  };
  if (!supported) result.unsupportedReason = unsupportedReason(row, dataType);
  return result;
}

function groupRows(rows: ArgumentRow[]): Map<string, { descriptor: OverloadDescriptor; rows: ArgumentRow[] }> {
  const groups = new Map<string, { descriptor: OverloadDescriptor; rows: ArgumentRow[] }>();
  for (const row of rows) {
    const subprogramId = row.SUBPROGRAM_ID == null ? null : Number(row.SUBPROGRAM_ID);
    const overload = row.OVERLOAD == null ? null : String(row.OVERLOAD);
    /* Um subprograma por chamada: o overload identifica o grupo; cópias
       spec × body com SUBPROGRAM_ID diferente não podem virar dois overloads. */
    const key = overload ?? '';
    const group = groups.get(key);
    if (group) {
      group.rows.push(row);
    } else {
      groups.set(key, { descriptor: { subprogramId, overload }, rows: [row] });
    }
  }
  return groups;
}

function pickGroup(
  groups: Map<string, { descriptor: OverloadDescriptor; rows: ArgumentRow[] }>,
  overload: string | null | undefined,
): ArgumentRow[] {
  if (!groups.size) return [];
  if (overload != null) {
    const wanted = String(overload);
    for (const group of groups.values()) {
      if (group.descriptor.overload === wanted) return group.rows;
    }
    return [];
  }
  return groups.values().next().value?.rows ?? [];
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
export async function paramDescriptors(
  conn: ParamsConnection,
  input: ParamInput,
): Promise<ParamsPayload> {
  const owner = String(input.owner ?? '');
  const name = String(input.name ?? '');
  const type = normalizeType(input.type);
  const subprogram = input.subprogram == null ? '' : String(input.subprogram);
  const isPackage = PACKAGE_TYPES.has(type);

  if (isPackage && !subprogram) {
    const result = await conn.execute(
      `select procedure_name, subprogram_id, overload
         from all_procedures
        where owner = :owner and object_name = :name
          and procedure_name is not null
        order by procedure_name, overload nulls first, subprogram_id`,
      { owner, name },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    /* Os parâmetros de TODOS os subprogramas vêm numa única consulta a
       ALL_ARGUMENTS (filtro por package_name, nunca `or null`). Evita abrir
       uma conexão transitória por membro do package só para montar a
       assinatura do seletor (PRD-003, P10). */
    /* ALL_ARGUMENTS é enriquecimento: se o dicionário negar a leitura, a lista
       de subprogramas continua útil (só sem assinatura). */
    let allRows: ArgumentRow[] = [];
    let parametersUnavailable = false;
    try {
      const argumentsResult = await conn.execute(
        `select object_name, subprogram_id, position, argument_name,
                data_type, pls_type, type_owner, type_name, type_subname,
                char_length, data_precision, data_scale, in_out, overload, default_value
           from all_arguments
          where owner = :owner and package_name = :pkg
            and data_level = 0
          order by object_name, subprogram_id, position`,
        { owner, pkg: name },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      allRows = (argumentsResult?.rows as ArgumentRow[] | undefined) ?? [];
    } catch {
      /* O chamador decide como avisar; o payload marca `parametersUnavailable`. */
      allRows = [];
      parametersUnavailable = true;
    }
    /* ALL_PROCEDURES e ALL_ARGUMENTS podem não concordar no SUBPROGRAM_ID
       (spec × body). A chave primária é (object_name, subprogram_id); o
       fallback por object_name (+ overload) cobre a divergência. */
    const rowsBySubprogram = new Map<string, ArgumentRow[]>();
    for (const row of allRows) {
      const id = row.SUBPROGRAM_ID == null ? null : Number(row.SUBPROGRAM_ID);
      const key = `${String(row.OBJECT_NAME ?? '')}::${id ?? ''}`;
      const list = rowsBySubprogram.get(key);
      if (list) list.push(row);
      else rowsBySubprogram.set(key, [row]);
    }
    const parametersOf = (descriptor: {
      name: string;
      subprogramId: number | null;
      overload: string | null;
    }): ParameterDescriptor[] => {
      const key = `${descriptor.name}::${descriptor.subprogramId ?? ''}`;
      let rows = rowsBySubprogram.get(key) ?? [];
      if (!rows.length) {
        const byName = allRows.filter(
          (row) => String(row.OBJECT_NAME ?? '') === descriptor.name,
        );
        const byOverload =
          descriptor.overload == null
            ? byName
            : byName.filter(
                (row) => String(row.OVERLOAD ?? '') === String(descriptor.overload),
              );
        /* Spec e body podem aparecer como duas cópias (SUBPROGRAM_ID
           diferente) com os mesmos argumentos: deduplica por posição+nome. */
        const seen = new Set<string>();
        rows = byOverload.filter((row) => {
          const key = `${String(row.POSITION ?? '')}:${String(row.ARGUMENT_NAME ?? '')}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      return rows
        .filter((row) => Number(row.POSITION) > 0 && row.ARGUMENT_NAME != null)
        .map((row) => parameterDescriptor(row, owner));
    };
    const subprograms = ((result?.rows as ArgumentRow[] | undefined) ?? []).map((row) => {
      const descriptor = {
        name: String(row.PROCEDURE_NAME ?? ''),
        subprogramId: row.SUBPROGRAM_ID == null ? null : Number(row.SUBPROGRAM_ID),
        overload: row.OVERLOAD == null ? null : String(row.OVERLOAD),
      };
      return { ...descriptor, parameters: parametersOf(descriptor) };
    });
    return {
      kind: 'subprograms',
      subprograms,
      ...(parametersUnavailable ? { parametersUnavailable: true } : {}),
    };
  }

  const sql = isPackage
    ? `select object_name, subprogram_id, position, argument_name,
              data_type, pls_type, type_owner, type_name, type_subname,
              char_length, data_precision, data_scale, in_out, overload, default_value
         from all_arguments
        where owner = :owner and package_name = :pkg and object_name = :sub
          and data_level = 0
        order by subprogram_id, position`
    : `select object_name, subprogram_id, position, argument_name,
              data_type, pls_type, type_owner, type_name, type_subname,
              char_length, data_precision, data_scale, in_out, overload, default_value
         from all_arguments
        where owner = :owner and package_name is null and object_name = :name
          and data_level = 0
        order by subprogram_id, position`;
  const binds = isPackage ? { owner, pkg: name, sub: subprogram } : { owner, name };
  const result = await conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
  const rows = ((result?.rows as ArgumentRow[] | undefined) ?? []);
  const groups = groupRows(rows);
  const selected = pickGroup(groups, input.overload);
  const seenArguments = new Set<string>();
  const parameters = selected
    .filter((row) => Number(row.POSITION) > 0 && row.ARGUMENT_NAME != null)
    .filter((row) => {
      const key = `${String(row.POSITION ?? '')}:${String(row.ARGUMENT_NAME ?? '')}`;
      if (seenArguments.has(key)) return false;
      seenArguments.add(key);
      return true;
    })
    .map((row) => parameterDescriptor(row, owner));
  const returnRow = selected.find(
    (row) => Number(row.POSITION) === 0 && row.ARGUMENT_NAME == null,
  );
  const returnType = returnRow ? packageArgumentType(returnRow, owner) : undefined;

  return {
    kind: 'parameters',
    subprogram,
    overloads: [...groups.values()].map((group) => group.descriptor),
    parameters,
    ...(returnType ? { returnType } : {}),
  };
}
