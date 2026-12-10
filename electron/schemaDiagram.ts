/* Modelo puro do DER: consulta o dicionário pelo owner da sessão e monta
   tabelas, colunas, PKs/FKs e relações. Não importa Electron nem oracledb —
   a execução é injetada para permitir teste com um executor fake. */

import { catalogColumnType } from './catalogType';

export type SchemaDiagramColumn = {
  name: string;
  type: string;
  nullable: boolean;
  virtual: boolean;
  pk: boolean;
  fk: boolean;
};

export type SchemaDiagramTable = {
  name: string;
  comment: string | null;
  columns: SchemaDiagramColumn[];
  primaryKey: string[];
  externalFkCount: number;
};

export type SchemaDiagramRelation = {
  id: string;
  name: string;
  source: string;
  target: string;
  sourceColumns: string[];
  targetColumns: string[];
  disabled: boolean;
  validated: boolean;
};

export type SchemaDiagram = {
  owner: string;
  tables: SchemaDiagramTable[];
  relations: SchemaDiagramRelation[];
  warnings: string[];
  fetchedAt: number;
};

export type SchemaDiagramResult =
  | { ok: true; diagram: SchemaDiagram }
  | { ok: false; error: string; code?: string };

export type SchemaDiagramQueries = {
  tables: string;
  columns: string;
  constraints: string;
  binds: { owner: string };
};

export type SchemaDiagramTableRow = {
  TABLE_NAME: string;
  TABLE_COMMENT?: string | null;
};

export type SchemaDiagramColumnRow = {
  TABLE_NAME: string;
  COLUMN_NAME: string;
  DATA_TYPE?: string | null;
  DATA_LENGTH?: number | null;
  CHAR_LENGTH?: number | null;
  DATA_PRECISION?: number | null;
  DATA_SCALE?: number | null;
  NULLABLE?: string | null;
  COLUMN_ID?: number | null;
  VIRTUAL_COLUMN?: string | null;
};

export type SchemaDiagramConstraintRow = {
  TABLE_NAME: string;
  CONSTRAINT_NAME: string;
  CONSTRAINT_TYPE: string;
  R_OWNER?: string | null;
  R_CONSTRAINT_NAME?: string | null;
  REF_TABLE?: string | null;
  STATUS?: string | null;
  VALIDATED?: string | null;
  COLUMN_NAME: string;
  POSITION?: number | null;
  REF_COLUMN?: string | null;
};

/* Condições comuns de ALL_TABLES. O escopo é literal: inclui tabelas
   temporárias, IOT base, MVs/logs/filas do owner; exclui só as estruturas
   internas (aninhadas, lixeira, secundárias, IOT_OVERFLOW/IOT_MAPPING). */
const TABLE_SCOPE = `t.nested = 'NO'
   and (t.dropped is null or t.dropped = 'NO')
   and t.table_name not like 'BIN$%'
   and (t.secondary is null or t.secondary = 'N')
   and (t.iot_type is null or t.iot_type = 'IOT')`;

const TABLES_SQL = `select t.table_name, c.comments as table_comment
  from all_tables t
  left join all_tab_comments c
    on c.owner = t.owner
   and c.table_name = t.table_name
   and c.table_type in ('TABLE', 'MATERIALIZED VIEW')
 where t.owner = :owner
   and ${TABLE_SCOPE}
 order by t.table_name`;

const COLUMNS_SQL = `select c.table_name, c.column_name, c.data_type, c.data_length, c.char_length,
       c.data_precision, c.data_scale, c.nullable, c.column_id, c.virtual_column
  from all_tab_cols c
  join all_tables t
    on t.owner = c.owner
   and t.table_name = c.table_name
 where c.owner = :owner
   and c.hidden_column = 'NO'
   and ${TABLE_SCOPE}
 order by c.table_name, c.column_id`;

const CONSTRAINTS_SQL = `select c.table_name, c.constraint_name, c.constraint_type,
       c.r_owner, c.r_constraint_name, pc.table_name as ref_table,
       c.status, c.validated,
       cc.column_name, cc.position, pcc.column_name as ref_column
  from all_constraints c
  join all_tables t
    on t.owner = c.owner
   and t.table_name = c.table_name
  join all_cons_columns cc
    on cc.owner = c.owner
   and cc.constraint_name = c.constraint_name
  left join all_constraints pc
    on c.constraint_type = 'R'
   and pc.owner = c.r_owner
   and pc.constraint_name = c.r_constraint_name
  left join all_cons_columns pcc
    on pcc.owner = pc.owner
   and pcc.constraint_name = pc.constraint_name
   and pcc.position = cc.position
 where c.owner = :owner
   and c.constraint_type in ('P', 'R')
   and ${TABLE_SCOPE}
 order by c.table_name, c.constraint_name, cc.position`;

export function buildSchemaDiagramQueries(owner: string): SchemaDiagramQueries {
  return {
    tables: TABLES_SQL,
    columns: COLUMNS_SQL,
    constraints: CONSTRAINTS_SQL,
    binds: { owner },
  };
}

export type SchemaDiagramInput = {
  owner: string;
  tables: SchemaDiagramTableRow[];
  columns: SchemaDiagramColumnRow[];
  constraints: SchemaDiagramConstraintRow[];
  warnings?: string[];
  fetchedAt: number;
};

type ConstraintPart = {
  position: number | null;
  order: number;
  column: string;
  refColumn: string | null;
};

type ConstraintGroup = {
  table: string;
  name: string;
  type: string;
  refOwner: string | null;
  refTable: string | null;
  status: string | null;
  validated: string | null;
  parts: ConstraintPart[];
  ambiguous: boolean;
};

function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameOwner(a: string, b: string): boolean {
  return a.toUpperCase() === b.toUpperCase();
}

function columnId(row: SchemaDiagramColumnRow): number {
  const value = Number(row.COLUMN_ID);
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

/** Remove linhas idênticas que um join do dicionário possa repetir. */
function uniqueParts(parts: ConstraintPart[]): ConstraintPart[] {
  const seen = new Set<string>();
  const out: ConstraintPart[] = [];
  for (const part of parts) {
    const key = `${part.position ?? ''}\u0000${part.column}\u0000${part.refColumn ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out;
}

function orderedParts(parts: ConstraintPart[]): ConstraintPart[] {
  return [...parts].sort((a, b) => {
    const pa = a.position == null ? Number.MAX_SAFE_INTEGER : a.position;
    const pb = b.position == null ? Number.MAX_SAFE_INTEGER : b.position;
    return pa - pb || a.order - b.order;
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Monta o modelo do DER a partir das linhas do dicionário. Função pura:
    não conhece Electron, oracledb nem o formato de saída do driver. */
export function buildSchemaDiagram(input: SchemaDiagramInput): SchemaDiagram {
  const warnings = [...(input.warnings ?? [])];
  const owner = input.owner;

  /* Tabelas: o nome é a chave (não há duplicata no mesmo owner). */
  const tableMap = new Map<string, SchemaDiagramTable>();
  for (const row of input.tables) {
    const name = row.TABLE_NAME;
    if (!name || tableMap.has(name)) continue;
    tableMap.set(name, {
      name,
      comment: row.TABLE_COMMENT == null ? null : String(row.TABLE_COMMENT),
      columns: [],
      primaryKey: [],
      externalFkCount: 0,
    });
  }

  /* Colunas: só de tabelas do conjunto, na ordem de COLUMN_ID. */
  const columnRows = new Map<string, Array<{ row: SchemaDiagramColumnRow; order: number }>>();
  for (const [order, row] of input.columns.entries()) {
    if (!row.TABLE_NAME || !tableMap.has(row.TABLE_NAME)) continue;
    const list = columnRows.get(row.TABLE_NAME);
    if (list) list.push({ row, order });
    else columnRows.set(row.TABLE_NAME, [{ row, order }]);
  }
  for (const table of tableMap.values()) {
    const rows = columnRows.get(table.name) ?? [];
    rows.sort((a, b) => columnId(a.row) - columnId(b.row) || a.order - b.order);
    table.columns = rows.map(({ row }) => ({
      name: row.COLUMN_NAME,
      type: catalogColumnType(row),
      nullable: String(row.NULLABLE ?? 'Y').toUpperCase() !== 'N',
      virtual: String(row.VIRTUAL_COLUMN ?? 'NO').toUpperCase() === 'YES',
      pk: false,
      fk: false,
    }));
  }

  /* Constraints agrupadas por (tabela, nome); nunca duplicar aresta. */
  const groups = new Map<string, ConstraintGroup>();
  for (const row of input.constraints) {
    const type = String(row.CONSTRAINT_TYPE ?? '').toUpperCase();
    if (type !== 'P' && type !== 'R') continue;
    const tableName = row.TABLE_NAME;
    const constraintName = row.CONSTRAINT_NAME;
    const columnName = row.COLUMN_NAME;
    if (!tableName || !constraintName || !columnName || !tableMap.has(tableName)) continue;

    const key = `${tableName}\u0000${constraintName}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        table: tableName,
        name: constraintName,
        type,
        refOwner: row.R_OWNER ?? null,
        refTable: row.REF_TABLE ?? null,
        status: row.STATUS ?? null,
        validated: row.VALIDATED ?? null,
        parts: [],
        ambiguous: false,
      };
      groups.set(key, group);
    } else if (group.type !== type) {
      group.ambiguous = true;
    }

    const rawPosition = row.POSITION == null ? NaN : Number(row.POSITION);
    group.parts.push({
      position: Number.isFinite(rawPosition) ? rawPosition : null,
      order: group.parts.length,
      column: columnName,
      refColumn: row.REF_COLUMN == null ? null : row.REF_COLUMN,
    });
  }

  const orderedGroups = [...groups.values()].sort(
    (a, b) => compareNames(a.table, b.table) || compareNames(a.name, b.name),
  );
  const relations: SchemaDiagramRelation[] = [];

  for (const group of orderedGroups) {
    const table = tableMap.get(group.table);
    if (!table) continue;
    if (group.ambiguous) {
      warnings.push(`Constraint ${group.table}.${group.name} ambígua: tipos P/R conflitantes.`);
      continue;
    }

    if (group.type === 'P') {
      if (table.primaryKey.length) continue;
      const names = orderedParts(uniqueParts(group.parts)).map(part => part.column);
      table.primaryKey = [...new Set(names)];
      continue;
    }

    /* Toda coluna de FK conta, mesmo quando o destino é externo/não resolvido. */
    for (const part of group.parts) {
      const column = table.columns.find(candidate => candidate.name === part.column);
      if (column) column.fk = true;
    }

    if (!group.refOwner || !group.refTable) {
      table.externalFkCount++;
      warnings.push(
        `FK ${group.table}.${group.name} não resolvida: destino sem privilégio no dicionário.`,
      );
      continue;
    }
    if (!sameOwner(group.refOwner, owner)) {
      table.externalFkCount++;
      continue;
    }
    const targetTable = tableMap.get(group.refTable);
    if (!targetTable) {
      table.externalFkCount++;
      warnings.push(
        `FK ${group.table}.${group.name} não resolvida: ${group.refOwner}.${group.refTable} não está no conjunto de tabelas do owner.`,
      );
      continue;
    }

    const parts = orderedParts(uniqueParts(group.parts));
    if (!parts.length) {
      warnings.push(`FK ${group.table}.${group.name} não resolvida: sem colunas no dicionário.`);
      continue;
    }
    const positions = new Set<number>();
    let positionError = false;
    for (const part of parts) {
      if (part.position == null || positions.has(part.position)) positionError = true;
      else positions.add(part.position);
    }
    if (positionError) {
      warnings.push(
        `FK ${group.table}.${group.name} não resolvida: posições das colunas não casam.`,
      );
      continue;
    }
    if (parts.some(part => !part.refColumn)) {
      warnings.push(
        `FK ${group.table}.${group.name} não resolvida: destino sem coluna correspondente.`,
      );
      continue;
    }

    relations.push({
      id: group.name,
      name: group.name,
      source: group.table,
      target: targetTable.name,
      sourceColumns: parts.map(part => part.column),
      targetColumns: parts.map(part => String(part.refColumn)),
      disabled: String(group.status ?? '').toUpperCase() !== 'ENABLED',
      validated: String(group.validated ?? '').toUpperCase() === 'VALIDATED',
    });
  }

  for (const table of tableMap.values()) {
    const pkColumns = new Set(table.primaryKey);
    for (const column of table.columns) column.pk = pkColumns.has(column.name);
  }

  const tables = [...tableMap.values()].sort((a, b) => compareNames(a.name, b.name));
  relations.sort((a, b) => compareNames(a.source, b.source) || compareNames(a.name, b.name));

  return { owner, tables, relations, warnings, fetchedAt: input.fetchedAt };
}

/** Executa as três consultas e devolve o modelo. Falha nas tabelas relança;
    falha em colunas/constraints vira warning e a seção fica vazia. */
export async function readSchemaDiagram(
  runQuery: (sql: string, binds: Record<string, string>) => Promise<{ rows: any[] }>,
  owner: string,
  fetchedAt: number,
): Promise<SchemaDiagram> {
  const queries = buildSchemaDiagramQueries(owner);
  const warnings: string[] = [];

  const tableResult = await runQuery(queries.tables, queries.binds);
  const tables = (tableResult?.rows ?? []) as SchemaDiagramTableRow[];

  /* Colunas e constraints são independentes e suaves: são disparadas juntas
     (scheduler) depois das tabelas; falha em uma não impede a outra (cada uma
     vira warning). Nota: o node-oracledb enfileira execuções concorrentes na
     MESMA conexão (errorOnConcurrentExecute=false), então o ganho de tempo no
     banco é pequeno — a vantagem aqui é o scheduling, não o driver. */
  let columns: SchemaDiagramColumnRow[] = [];
  let constraints: SchemaDiagramConstraintRow[] = [];
  const [columnsResult, constraintsResult] = await Promise.allSettled([
    runQuery(queries.columns, queries.binds),
    runQuery(queries.constraints, queries.binds),
  ]);
  if (columnsResult.status === 'fulfilled') {
    columns = (columnsResult.value?.rows ?? []) as SchemaDiagramColumnRow[];
  } else {
    warnings.push(`Colunas: ${errorMessage(columnsResult.reason)}`);
  }
  if (constraintsResult.status === 'fulfilled') {
    constraints = (constraintsResult.value?.rows ?? []) as SchemaDiagramConstraintRow[];
  } else {
    warnings.push(`Relações: ${errorMessage(constraintsResult.reason)}`);
  }

  return buildSchemaDiagram({ owner, tables, columns, constraints, warnings, fetchedAt });
}
