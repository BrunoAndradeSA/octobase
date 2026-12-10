/* Modelo puro de metadados PK/FK por tabela e mapeamento seguro das colunas
   do resultado. A projeção segura (linkShape.ts) garante que o resultado vem
   de uma única tabela; aqui só decidimos quais colunas podem navegar. */

import type { ColumnDef } from './editTypes';

export type TableRef = { owner?: string; table: string };

export type ColumnRow = {
  OWNER: string;
  TABLE_NAME: string;
  COLUMN_NAME: string;
  /** Campos opcionais do dicionário para edição in-cell. */
  DATA_TYPE?: string | null;
  DATA_LENGTH?: number | null;
  CHAR_LENGTH?: number | null;
  DATA_PRECISION?: number | null;
  DATA_SCALE?: number | null;
  NULLABLE?: string | null;
  VIRTUAL_COLUMN?: string | null;
  COLUMN_ID?: number | null;
};

export type ConstraintRow = {
  OWNER: string;
  TABLE_NAME: string;
  CONSTRAINT_NAME: string;
  CONSTRAINT_TYPE: string;
  R_OWNER: string | null;
  R_CONSTRAINT_NAME: string | null;
  REF_TABLE: string | null;
  COLUMN_NAME: string;
  POSITION: number;
  REF_COLUMN: string | null;
};

export type FkRef = {
  constraint: string;
  refOwner: string;
  refTable: string;
  columns: string[];
  refColumns: string[];
};

export type TableMeta = {
  pk: Set<string>;
  fk: Set<string>;
  columns: Set<string>;
  fksByColumn: Map<string, FkRef[]>;
  /** Tipos/tamanhos por coluna (quando o dicionário os fornece). */
  columnDefs: Map<string, ColumnDef>;
};

export type ColumnKeyInfo = { pk: boolean; fk: boolean; fkRef?: FkRef };

type FkGroup = {
  owner: string;
  table: string;
  constraint: string;
  refOwner: string | null;
  refTable: string | null;
  columns: Array<{ position: number; name: string }>;
  refColumns: Array<{ position: number; name: string }>;
  incomplete: boolean;
};

function emptyTableMeta(): TableMeta {
  return {
    pk: new Set(),
    fk: new Set(),
    columns: new Set(),
    fksByColumn: new Map(),
    columnDefs: new Map(),
  };
}

/** Chave livre de colisão para identificadores que contenham ponto. */
export function metadataKey(owner: string, table: string): string {
  return `${owner}\u0000${table}`;
}

export function buildTableMeta(
  columns: ColumnRow[],
  constraints: ConstraintRow[],
): Map<string, TableMeta> {
  const out = new Map<string, TableMeta>();
  const ensure = (owner: string, table: string): TableMeta => {
    const key = metadataKey(owner, table);
    let meta = out.get(key);
    if (!meta) {
      meta = emptyTableMeta();
      out.set(key, meta);
    }
    return meta;
  };

  for (const row of columns) {
    if (!row?.OWNER || !row?.TABLE_NAME || !row?.COLUMN_NAME) continue;
    const meta = ensure(row.OWNER, row.TABLE_NAME);
    meta.columns.add(row.COLUMN_NAME);
    /* Só cria ColumnDef quando o ALL_TAB_COLUMNS completo foi consultado. */
    if (row.DATA_TYPE) {
      meta.columnDefs.set(row.COLUMN_NAME, {
        name: row.COLUMN_NAME,
        dataType: String(row.DATA_TYPE).toUpperCase(),
        dataLength: Number(row.DATA_LENGTH) || 0,
        charLength: Number(row.CHAR_LENGTH) || 0,
        precision: row.DATA_PRECISION == null ? null : Number(row.DATA_PRECISION),
        scale: row.DATA_SCALE == null ? null : Number(row.DATA_SCALE),
        nullable: String(row.NULLABLE ?? 'Y').toUpperCase() !== 'N',
        virtual: String(row.VIRTUAL_COLUMN ?? 'NO').toUpperCase() === 'YES',
        columnId: Number(row.COLUMN_ID) || 0,
      });
    }
  }

  const groups = new Map<string, FkGroup>();
  for (const row of constraints) {
    if (!row?.OWNER || !row?.TABLE_NAME || !row?.CONSTRAINT_NAME || !row?.COLUMN_NAME) continue;
    const meta = ensure(row.OWNER, row.TABLE_NAME);
    if (row.CONSTRAINT_TYPE === 'P') {
      meta.pk.add(row.COLUMN_NAME);
      continue;
    }
    if (row.CONSTRAINT_TYPE !== 'R') continue;

    meta.fk.add(row.COLUMN_NAME);
    const key = `${metadataKey(row.OWNER, row.TABLE_NAME)}\u0000${row.CONSTRAINT_NAME}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        owner: row.OWNER,
        table: row.TABLE_NAME,
        constraint: row.CONSTRAINT_NAME,
        refOwner: row.R_OWNER,
        refTable: row.REF_TABLE,
        columns: [],
        refColumns: [],
        incomplete: false,
      };
      groups.set(key, group);
    }
    const position = Number(row.POSITION) || 0;
    group.columns.push({ position, name: row.COLUMN_NAME });
    if (row.REF_COLUMN) {
      group.refColumns.push({ position, name: row.REF_COLUMN });
    } else {
      group.incomplete = true;
    }
    if (!row.R_OWNER || !row.REF_TABLE) group.incomplete = true;
  }

  for (const group of groups.values()) {
    if (group.incomplete || !group.refOwner || !group.refTable) continue;
    if (!group.columns.length || group.columns.length !== group.refColumns.length) continue;
    const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;
    const columns = [...group.columns].sort(byPosition);
    const refColumns = [...group.refColumns].sort(byPosition);
    if (columns.some((c, i) => c.position !== refColumns[i].position)) continue;

    const fk: FkRef = {
      constraint: group.constraint,
      refOwner: group.refOwner,
      refTable: group.refTable,
      columns: columns.map(c => c.name),
      refColumns: refColumns.map(c => c.name),
    };
    const meta = ensure(group.owner, group.table);
    for (const column of fk.columns) {
      const list = meta.fksByColumn.get(column);
      if (list) list.push(fk);
      else meta.fksByColumn.set(column, [fk]);
    }
  }

  return out;
}

export function columnKeyInfo(
  names: string[],
  tables: TableRef[],
  tableMeta: Map<string, TableMeta>,
  schema: string,
  linkTable: TableRef | null,
): Map<string, ColumnKeyInfo> {
  const out = new Map<string, ColumnKeyInfo>();
  const nameSet = new Set(names);
  const linkMeta = linkTable
    ? tableMeta.get(metadataKey(linkTable.owner ?? schema, linkTable.table))
    : undefined;

  for (const name of names) {
    let pk = false;
    let fk = false;
    for (const table of tables) {
      const meta = tableMeta.get(metadataKey(table.owner ?? schema, table.table));
      if (!meta) continue;
      if (meta.pk.has(name)) pk = true;
      if (meta.fk.has(name)) fk = true;
    }

    let fkRef: FkRef | undefined;
    if (linkMeta && linkMeta.columns.has(name)) {
      const candidates = linkMeta.fksByColumn.get(name) ?? [];
      if (candidates.length === 1) {
        const candidate = candidates[0];
        if (
          candidate.columns.length > 0 &&
          candidate.columns.length === candidate.refColumns.length &&
          candidate.columns.every(column => nameSet.has(column))
        ) {
          fkRef = candidate;
        }
      }
    }

    out.set(name, fkRef ? { pk, fk, fkRef } : { pk, fk });
  }

  return out;
}

/** Valores NUMBER de FK chegam como texto (fetchTypeHandler) para não perder
    precisão; inteiros seguros voltam a number, os demais ficam exatos. */
export function normalizeFkNumbers(
  rows: Array<Record<string, unknown>>,
  columns: Iterable<string>,
): void {
  const cols = [...columns];
  if (!cols.length) return;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    for (const column of cols) {
      const value = row[column];
      if (typeof value !== 'string') continue;
      const text = value.trim();
      if (!/^-?\d+$/.test(text)) continue;
      const numeric = Number(text);
      if (Number.isSafeInteger(numeric)) row[column] = numeric;
    }
  }
}

/** Tipos numéricos que o driver converte para VARCHAR (STRING) sem perda. */
export function isNumericDbType(metaData: any): boolean {
  const name = String(metaData?.dbType?.name ?? metaData?.dbType?.columnTypeName ?? '').toUpperCase();
  return (
    name === 'NUMBER' ||
    name.startsWith('BINARY_FLOAT') ||
    name.startsWith('BINARY_DOUBLE')
  );
}

/** Resolve refs sem owner contra o schema corrente e deduplica por chave. */
export function uniqueTableRefs(
  tables: TableRef[],
  defaultOwner: string,
  cap = Infinity,
): Array<{ owner: string; table: string }> {
  const out: Array<{ owner: string; table: string }> = [];
  const seen = new Set<string>();
  for (const t of tables) {
    const owner = t.owner ?? defaultOwner;
    if (!owner || !t.table) continue;
    const key = metadataKey(owner, t.table);
    if (seen.has(key)) continue;
    seen.add(key);
    if (out.length < cap) out.push({ owner, table: t.table });
  }
  return out;
}
