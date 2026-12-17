/* Catálogo/detalhes de objetos Oracle consultados pelo Explorer e pelo painel
   de detalhe: metadados de tabela, estrutura, constraints, índices, DDL, dados,
   views, sequences, packages e fonte. Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import type { OracleSession } from './oracleSessions';
import {
  buildTableMeta,
  columnKeyInfo,
  isNumericDbType,
  metadataKey,
  normalizeFkNumbers,
  uniqueTableRefs,
  type ColumnRow,
  type ConstraintRow,
  type TableMeta,
} from './fkMeta';
import { catalogColumnType } from './catalogType';
import { readLobText } from './lob-io';
import { sanitizeResultRows } from './rowSanitize';
import { maskQQuotes } from './sqlText';
import { allNumberTextFetcher, combineFetchTypeHandlers } from './numberFetchers';
import { buildLegacyJobDdl, jobPropertiesFromRow } from './explorerJobs';

const TABLE_DATA_ROW_CAP = 500;

/* --------------------------- Metadados de coluna -------------------------- */
// DbType (objeto do driver) não é clonável via IPC; vai só o rótulo do tipo.
export function columnTypeLabel(meta: any): string {
  const typ = meta?.dbType;
  const base = String(typ?.columnTypeName ?? typ?.name ?? '').toUpperCase() || 'UNKNOWN';
  const size = Number(meta?.byteSize) || 0;
  if (base === 'NUMBER' && Number(meta?.precision)) {
    const scale = Number(meta?.scale) || 0;
    return scale ? `NUMBER(${meta.precision},${scale})` : `NUMBER(${meta.precision})`;
  }
  if (size && /^(VARCHAR2|NVARCHAR2|CHAR|NCHAR|RAW)$/.test(base)) return `${base}(${size})`;
  if (base === 'TIMESTAMP' && Number(meta?.precision)) return `${base}(${meta.precision})`;
  return base;
}

export type TableRef = { owner?: string; table: string };

// Tabelas citadas em FROM/JOIN — só para achar PK/FK; subquery entra pelo FROM interno.
// Comma-join (`from a, b`) fica de fora: um "," no select list viraria falso positivo.
export function tablesIn(sql: string): TableRef[] {
  const body = maskQQuotes(sql)
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
  const out: TableRef[] = [];
  const seen = new Set<string>();
  const re = /\b(?:from|join)\s+((?:"[^"]+"|[A-Za-z_][\w$#]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$#]*))?)/gi;
  for (const m of body.matchAll(re)) {
    const parts = m[1].replace(/\s+/g, '').split('.');
    const clean = (s: string) => (s.startsWith('"') ? s.slice(1, -1) : s.toUpperCase());
    const ref: TableRef = parts.length > 1 ? { owner: clean(parts[0]), table: clean(parts[1]) } : { table: clean(parts[0]) };
    if (!ref.table || ref.table === 'DUAL') continue;
    const key = `${ref.owner ?? ''}.${ref.table}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

export const KEY_TABLE_CAP = 12;

// PK/FK por coluna: duas consultas em lote por execução (row-value IN).
// Falha de privilégio é silenciosa — o grid simplesmente não mostra as cápsulas
// e a navegação por FK não é habilitada.
export async function loadTableMeta(
  session: OracleSession,
  tables: TableRef[],
  defaultOwner: string = sessionSchema(session),
): Promise<Map<string, TableMeta>> {
  const pairs = uniqueTableRefs(tables, defaultOwner, KEY_TABLE_CAP);
  if (!pairs.length) return new Map();

  const binds: Record<string, string> = {};
  const tuples = pairs.map((p, i) => {
    binds[`o${i}`] = p.owner;
    binds[`t${i}`] = p.table;
    return `(:o${i}, :t${i})`;
  });

  const columns: ColumnRow[] = [];
  try {
    const r = await session.conn.execute(
      `select owner, table_name, column_name, data_type, data_length, char_length,
              data_precision, data_scale, nullable, virtual_column, column_id
         from all_tab_cols
        where (owner, table_name) in (${tuples.join(', ')})
          and hidden_column = 'NO'`,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    for (const row of (r.rows as any[]) ?? []) {
      columns.push({
        OWNER: String(row.OWNER ?? ''),
        TABLE_NAME: String(row.TABLE_NAME ?? ''),
        COLUMN_NAME: String(row.COLUMN_NAME ?? ''),
        DATA_TYPE: row.DATA_TYPE == null ? null : String(row.DATA_TYPE),
        DATA_LENGTH: Number(row.DATA_LENGTH) || 0,
        CHAR_LENGTH: Number(row.CHAR_LENGTH) || 0,
        DATA_PRECISION: row.DATA_PRECISION == null ? null : Number(row.DATA_PRECISION),
        DATA_SCALE: row.DATA_SCALE == null ? null : Number(row.DATA_SCALE),
        NULLABLE: row.NULLABLE == null ? null : String(row.NULLABLE),
        VIRTUAL_COLUMN: row.VIRTUAL_COLUMN == null ? null : String(row.VIRTUAL_COLUMN),
        COLUMN_ID: Number(row.COLUMN_ID) || 0,
      });
    }
  } catch {
    /* sem colunas: PK/FK ainda podem aparecer, mas o link fica desabilitado */
  }

  const constraints: ConstraintRow[] = [];
  try {
    const r = await session.conn.execute(
      `select c.owner, c.table_name, c.constraint_name, c.constraint_type,
              c.r_owner, c.r_constraint_name, pc.table_name as ref_table,
              cc.column_name, cc.position, pcc.column_name as ref_column
         from all_constraints c
         join all_cons_columns cc
           on cc.owner = c.owner and cc.constraint_name = c.constraint_name
         left join all_constraints pc
           on c.constraint_type = 'R'
          and pc.owner = c.r_owner
          and pc.constraint_name = c.r_constraint_name
         left join all_cons_columns pcc
           on pcc.owner = pc.owner
          and pcc.constraint_name = pc.constraint_name
          and pcc.position = cc.position
        where c.constraint_type in ('P', 'R')
          and (c.owner, c.table_name) in (${tuples.join(', ')})`,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    for (const row of (r.rows as any[]) ?? []) {
      constraints.push({
        OWNER: String(row.OWNER ?? ''),
        TABLE_NAME: String(row.TABLE_NAME ?? ''),
        CONSTRAINT_NAME: String(row.CONSTRAINT_NAME ?? ''),
        CONSTRAINT_TYPE: String(row.CONSTRAINT_TYPE ?? ''),
        R_OWNER: row.R_OWNER == null ? null : String(row.R_OWNER),
        R_CONSTRAINT_NAME:
          row.R_CONSTRAINT_NAME == null ? null : String(row.R_CONSTRAINT_NAME),
        REF_TABLE: row.REF_TABLE == null ? null : String(row.REF_TABLE),
        COLUMN_NAME: String(row.COLUMN_NAME ?? ''),
        POSITION: Number(row.POSITION) || 0,
        REF_COLUMN: row.REF_COLUMN == null ? null : String(row.REF_COLUMN),
      });
    }
  } catch {
    /* dicionário indisponível: segue sem PK/FK */
  }

  return buildTableMeta(columns, constraints);
}

/** `loadTableMeta` com memoização por owner.table dentro de uma execução: um
    script com N SELECTs sobre a mesma tabela não refaz as consultas do
    dicionário N vezes (antes eram 2 round-trips por statement). */
export async function loadMetaCached(
  session: OracleSession,
  tables: TableRef[],
  schema: string,
  cache: Map<string, TableMeta>,
): Promise<Map<string, TableMeta>> {
  const out = new Map<string, TableMeta>();
  const missing: TableRef[] = [];
  for (const table of tables) {
    const key = metadataKey(table.owner ?? schema, table.table);
    const hit = cache.get(key);
    if (hit) out.set(key, hit);
    else missing.push(table);
  }
  if (missing.length) {
    const fresh = await loadTableMeta(session, missing, schema);
    for (const [key, meta] of fresh) {
      cache.set(key, meta);
      out.set(key, meta);
    }
  }
  return out;
}

/* Nome não qualificado resolve contra CURRENT_SCHEMA, que pode diferir do
   usuário de login após ALTER SESSION. */
export async function currentSchema(session: OracleSession): Promise<string> {
  try {
    const r = await session.conn.execute(
      `select sys_context('USERENV', 'CURRENT_SCHEMA') as schema from dual`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const value = (r.rows as any[])?.[0]?.SCHEMA;
    return value == null ? session.schema : String(value);
  } catch {
    return session.schema;
  }
}

/** Schema corrente rastreado: leituras do Explorer e resolução de nomes não
 *  pagam um round trip ao dual. A consulta só acontece na abertura e depois de
 *  um ALTER SESSION bem-sucedido. */
export function sessionSchema(session: OracleSession): string {
  return session.currentSchema || session.schema;
}

export async function refreshSessionSchema(session: OracleSession): Promise<string> {
  try {
    session.currentSchema = await currentSchema(session);
  } catch {
    /* mantém o último valor conhecido */
  }
  return sessionSchema(session);
}

export function numericFkColumns(meta: any[], fkColumns: Iterable<string>): string[] {
  const byName = new Map((meta ?? []).map((m: any) => [String(m?.name ?? ''), m]));
  return [...fkColumns].filter(column => {
    const columnMeta = byName.get(column);
    return Boolean(columnMeta && isNumericDbType(columnMeta));
  });
}

/** FK NUMBER é buscada como texto para não perder precisão; o normalizador
    devolve number apenas quando o inteiro é seguro. */
export function fkNumberFetcher(columns: Iterable<string>): ((metaData: any) => any) | undefined {
  const set = new Set(columns);
  if (!set.size) return undefined;
  return (metaData: any) => {
    const name = String(metaData?.name ?? '');
    return set.has(name) && isNumericDbType(metaData) ? { type: oracledb.STRING } : undefined;
  };
}

export function columnInfo(
  meta: any[],
  tables: TableRef[],
  tableMeta: Map<string, TableMeta>,
  schema: string,
  linkTable: TableRef | null,
): any[] {
  const names = (meta ?? []).map((m: any) => String(m.name));
  const keys = columnKeyInfo(names, tables, tableMeta, schema, linkTable);
  return (meta ?? []).map((m: any) => {
    const name = String(m.name);
    const info = keys.get(name) ?? { pk: false, fk: false };
    return {
      name,
      type: columnTypeLabel(m),
      pk: info.pk,
      fk: info.fk,
      ...(info.fkRef ? { fkRef: info.fkRef } : {}),
      nullable: Boolean(m.nullable),
    };
  });
}

/* -------------------------- Detalhes de tabela --------------------------- */
// Explorer → tabela: docs/GUIDELINES.md (Describe, Query Data read-only, View SQL/DDL)
// e §13.5 (abas de colunas/constraints/indexes do Table Definition Editor).
// Metadados vêm do dicionário; o DDL canônico vem de DBMS_METADATA.GET_DDL.
// Cada seção falha isoladamente: uma tabela sem privilégio de DDL ainda mostra
// estrutura/dados/constraints/índices, e vice-versa.
export type CatalogSection = { columns: string[]; rows: any[]; error?: string };
export type TableDataSection = CatalogSection & { columnInfo: any[]; truncated: boolean };
export type TableDdlSection = { text: string; error?: string };

export function sectionError(e: any): string {
  return String(e?.message ?? e);
}

/** Identificador Oracle para o SELECT de dados (nomes vêm do catálogo, não do usuário). */
export function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export async function tableStructure(session: OracleSession, owner: string, table: string): Promise<CatalogSection> {
  const columns = ['Coluna', 'Tipo', 'Obrigatório', 'Default', 'Comentário'];
  try {
    const r = await session.conn.execute(
      `select c.column_name, c.data_type, c.data_length, c.char_length,
              c.data_precision, c.data_scale, c.nullable, c.data_default,
              cc.comments
         from all_tab_columns c
         left join all_col_comments cc
           on cc.owner = c.owner
          and cc.table_name = c.table_name
          and cc.column_name = c.column_name
        where c.owner = :o and c.table_name = :t
        order by c.column_id`,
      { o: owner, t: table },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const rows = ((r.rows as any[]) ?? []).map(row => {
      return {
        Coluna: row.COLUMN_NAME,
        Tipo: catalogColumnType(row),
        Obrigatório: row.NULLABLE === 'N' ? 'SIM' : 'NÃO',
        Default: row.DATA_DEFAULT == null ? null : String(row.DATA_DEFAULT).trim(),
        Comentário: row.COMMENTS ?? null,
      };
    });
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

export const CONSTRAINT_TYPE_LABEL: Record<string, string> = {
  P: 'PRIMARY KEY',
  U: 'UNIQUE',
  R: 'FOREIGN KEY',
  C: 'CHECK',
  V: 'CHECK OPTION',
  O: 'READ ONLY',
};

export async function tableConstraints(session: OracleSession, owner: string, table: string): Promise<CatalogSection> {
  const columns = ['Nome', 'Tipo', 'Colunas', 'Tabela ref.', 'On delete', 'Condição', 'Status'];
  try {
    const r = await session.conn.execute(
      `select c.constraint_name, c.constraint_type,
              (select listagg(cc.column_name, ', ') within group (order by cc.position)
                 from all_cons_columns cc
                where cc.owner = c.owner and cc.constraint_name = c.constraint_name) as columns_list,
              rc.table_name as ref_table, rc.owner as ref_owner,
              (select listagg(rcc.column_name, ', ') within group (order by rcc.position)
                 from all_cons_columns rcc
                where rcc.owner = c.r_owner and rcc.constraint_name = c.r_constraint_name) as ref_columns,
              c.delete_rule, c.search_condition_vc, c.status
         from all_constraints c
         left join all_constraints rc
           on rc.owner = c.r_owner and rc.constraint_name = c.r_constraint_name
        where c.owner = :o and c.table_name = :t
        order by case c.constraint_type
                   when 'P' then 1 when 'U' then 2 when 'R' then 3 when 'C' then 4 else 5
                 end,
                 c.constraint_name`,
      { o: owner, t: table },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const rows = ((r.rows as any[]) ?? []).map(row => {
      const refOwner = row.REF_OWNER == null ? '' : String(row.REF_OWNER);
      const refTable = row.REF_TABLE == null ? '' : String(row.REF_TABLE);
      const refColumns = row.REF_COLUMNS == null ? '' : String(row.REF_COLUMNS);
      const ref = refTable
        ? `${refOwner && refOwner !== owner ? `${refOwner}.` : ''}${refTable}${refColumns ? ` (${refColumns})` : ''}`
        : null;
      return {
        Nome: row.CONSTRAINT_NAME,
        Tipo: CONSTRAINT_TYPE_LABEL[String(row.CONSTRAINT_TYPE)] ?? row.CONSTRAINT_TYPE,
        Colunas: row.COLUMNS_LIST ?? null,
        'Tabela ref.': ref,
        'On delete': row.DELETE_RULE ?? null,
        Condição: row.SEARCH_CONDITION_VC ?? null,
        Status: row.STATUS ?? null,
      };
    });
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

export async function tableIndexes(session: OracleSession, owner: string, table: string): Promise<CatalogSection> {
  const columns = ['Nome', 'Único', 'Tipo', 'Colunas', 'Status', 'Tablespace'];
  try {
    // Uma linha por coluna do índice: all_ind_expressions resolve colunas
    // descendentes/funcionais que all_ind_columns expõe como SYS_NC... .
    const r = await session.conn.execute(
      `select i.owner as index_owner, i.index_name, i.uniqueness, i.index_type,
              i.status, i.tablespace_name,
              c.column_position, c.column_name, c.descend, e.column_expression
         from all_indexes i
         left join all_ind_columns c
           on c.index_owner = i.owner and c.index_name = i.index_name
         left join all_ind_expressions e
           on e.index_owner = c.index_owner
          and e.index_name = c.index_name
          and e.column_position = c.column_position
        where i.table_owner = :o and i.table_name = :t
        order by i.index_name, c.column_position`,
      { o: owner, t: table },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const byName = new Map<string, { row: any; cols: string[]; simple: boolean }>();
    for (const row of (r.rows as any[]) ?? []) {
      const key = `${row.INDEX_OWNER ?? ''}.${row.INDEX_NAME}`;
      let entry = byName.get(key);
      if (!entry) {
        entry = { row, cols: [], simple: true };
        byName.set(key, entry);
      }
      if (row.COLUMN_NAME == null) continue;
      const expr = row.COLUMN_EXPRESSION == null ? '' : String(row.COLUMN_EXPRESSION).trim();
      const raw = expr || String(row.COLUMN_NAME);
      // Expressão simples vem entre aspas ("ID"); preserve aspas de nomes mistos.
      const inner = expr.replace(/^"([^"]+)"$/, '$1');
      const simple = !expr || /^"[^"]+"$/.test(expr);
      if (!simple) entry.simple = false;
      const display = simple && /^[A-Z][A-Z0-9_$#]*$/.test(inner) ? inner : raw;
      entry.cols.push(`${display}${row.DESCEND === 'DESC' ? ' DESC' : ''}`);
    }
    const rows = [...byName.values()].map(({ row, cols, simple }) => {
      const rawType = String(row.INDEX_TYPE ?? '');
      // Oracle reporta índices descendentes como FUNCTION-BASED NORMAL; se todas
      // as expressões são colunas simples, o tipo visível é NORMAL.
      const type = rawType === 'FUNCTION-BASED NORMAL' && simple ? 'NORMAL' : rawType;
      return {
        Nome: row.INDEX_NAME,
        'Único': String(row.UNIQUENESS ?? '').toUpperCase() === 'UNIQUE' ? 'SIM' : 'NÃO',
        Tipo: type,
        Colunas: cols.length ? cols.join(', ') : null,
        Status: row.STATUS,
        Tablespace: row.TABLESPACE_NAME ?? null,
      };
    });
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

/* DDL canônico de qualquer objeto suportado pelo DBMS_METADATA. O tipo entra
   como bind: TABLE, VIEW, SEQUENCE, INDEX etc. O chamador decide o rótulo. */
export async function objectDdl(
  session: OracleSession,
  objectType: string,
  owner: string,
  name: string,
): Promise<TableDdlSection> {
  try {
    const r = await session.conn.execute(
      `select dbms_metadata.get_ddl(:ty, :n, :o) as ddl from dual`,
      { o: owner, n: name, ty: objectType },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const raw = (r.rows as any[])?.[0]?.DDL;
    const text = (await readLobText(raw)).trim();
    return text ? { text } : { text: '', error: `DBMS_METADATA não retornou o DDL (${objectType}).` };
  } catch (e: any) {
    return { text: '', error: sectionError(e) };
  }
}

export async function tableDdl(session: OracleSession, owner: string, table: string): Promise<TableDdlSection> {
  return objectDdl(session, 'TABLE', owner, table);
}

/* ------------------------------ Jobs -------------------------------------- */
/* Categoria Jobs do Explorer: scheduler (USER_SCHEDULER_JOBS) e legados
   (USER_JOBS). A detecção do tipo é pelo nome — scheduler primeiro; legado só
   quando o nome é numérico (to_char(job)). */
const JOB_SCHEDULER_PROPERTIES_SQL = `select job_name, job_type, job_action, program_name,
       schedule_name, schedule_type, repeat_interval, enabled, state,
       to_char(last_start_date, 'YYYY-MM-DD HH24:MI:SS') as last_start_date,
       to_char(next_run_date, 'YYYY-MM-DD HH24:MI:SS') as next_run_date,
       last_run_duration, run_count, failure_count, comments
  from user_scheduler_jobs
 where job_name = :name`;

const JOB_LEGACY_PROPERTIES_SQL = `select to_char(job) as job, what, interval,
       to_char(last_date, 'YYYY-MM-DD HH24:MI:SS') as last_date,
       to_char(next_date, 'YYYY-MM-DD HH24:MI:SS') as next_date,
       total_time, failures, broken
  from user_jobs
 where job = :job`;

const JOB_LEGACY_DDL_SQL = `select to_char(job) as job, what, interval,
       to_char(next_date, 'YYYY-MM-DD HH24:MI:SS') as next_date
  from user_jobs
 where job = :job`;

export async function jobProperties(
  session: OracleSession,
  owner: string,
  name: string,
): Promise<CatalogSection> {
  try {
    const r = await session.conn.execute(
      JOB_SCHEDULER_PROPERTIES_SQL,
      { name },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = (r.rows as any[])?.[0];
    if (row) return propertySection(jobPropertiesFromRow('scheduler', row));
    const trimmed = String(name ?? '').trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        columns: ['Propriedade', 'Valor'],
        rows: [],
        error: `Job não encontrado em USER_SCHEDULER_JOBS/USER_JOBS para ${owner}.${name}.`,
      };
    }
    const legacy = await session.conn.execute(
      JOB_LEGACY_PROPERTIES_SQL,
      { job: Number(trimmed) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const legacyRow = (legacy.rows as any[])?.[0];
    if (legacyRow) return propertySection(jobPropertiesFromRow('legacy', legacyRow));
    return {
      columns: ['Propriedade', 'Valor'],
      rows: [],
      error: `Job ${owner}.${name} não encontrado em USER_SCHEDULER_JOBS/USER_JOBS.`,
    };
  } catch (e: any) {
    return { columns: ['Propriedade', 'Valor'], rows: [], error: sectionError(e) };
  }
}

export async function jobDdl(
  session: OracleSession,
  owner: string,
  name: string,
): Promise<TableDdlSection> {
  try {
    const r = await session.conn.execute(
      'select job_name from user_scheduler_jobs where job_name = :name',
      { name },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    if (((r.rows as any[]) ?? []).length > 0) {
      return objectDdl(session, 'PROCOBJ', owner, name);
    }
    const trimmed = String(name ?? '').trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        text: '',
        error: `Job não encontrado em USER_SCHEDULER_JOBS/USER_JOBS para ${owner}.${name}.`,
      };
    }
    const legacy = await session.conn.execute(
      JOB_LEGACY_DDL_SQL,
      { job: Number(trimmed) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const legacyRow = (legacy.rows as any[])?.[0];
    if (!legacyRow) {
      return {
        text: '',
        error: `Job ${owner}.${name} não encontrado em USER_SCHEDULER_JOBS/USER_JOBS.`,
      };
    }
    return { text: buildLegacyJobDdl(legacyRow) };
  } catch (e: any) {
    return { text: '', error: sectionError(e) };
  }
}

export async function tableData(session: OracleSession, owner: string, table: string): Promise<TableDataSection> {
  try {
    const refs: TableRef[] = [{ owner, table }];
    let tableMeta = new Map<string, TableMeta>();
    try {
      tableMeta = await loadTableMeta(session, refs);
    } catch {
      /* metadados indisponíveis: os dados ainda são exibidos, sem link */
    }
    const linkMeta = tableMeta.get(metadataKey(owner, table));
    const fkColumns = linkMeta ? [...linkMeta.fksByColumn.keys()] : [];
    const fetchTypeHandler = combineFetchTypeHandlers(
      fkNumberFetcher(fkColumns),
      allNumberTextFetcher,
    );

    // Query Data read-only do docs/GUIDELINES.md; primeira página sem ROWID/editabilidade.
    const r = await session.conn.execute(
      `select * from ${quoteIdent(owner)}.${quoteIdent(table)}`,
      {},
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        maxRows: TABLE_DATA_ROW_CAP + 1,
        ...(fetchTypeHandler ? { fetchTypeHandler } : {}),
      },
    );
    const meta = (r.metaData ?? []) as any[];
    const all = (r.rows as any[]) ?? [];
    const truncated = all.length > TABLE_DATA_ROW_CAP;
    const rows = sanitizeResultRows(
      truncated ? all.slice(0, TABLE_DATA_ROW_CAP) : all,
      session.id,
      meta,
    );
    normalizeFkNumbers(rows, numericFkColumns(meta, fkColumns));
    return {
      columns: meta.map((m: any) => m.name),
      rows,
      columnInfo: columnInfo(meta, refs, tableMeta, session.schema, linkMeta ? refs[0] : null),
      truncated,
    };
  } catch (e: any) {
    return { columns: [], rows: [], columnInfo: [], truncated: false, error: sectionError(e) };
  }
}

/* Detalhe de VIEW — docs/GUIDELINES.md: Query data read-only, View SQL/DDL e
   dependências (§4.3, all_dependencies). A estrutura usa all_tab_columns,
   que também descreve colunas de views. A aba de "tabelas participantes" é
   decisão local registrada em docs/GUIDELINES.md. */
export const VIEW_DEP_MAX_DEPTH = 8;
export const VIEW_DEP_MAX_ROWS = 200;

export function propertySection(pairs: Array<[string, unknown]>): CatalogSection {
  return {
    columns: ['Propriedade', 'Valor'],
    rows: pairs.map(([Propriedade, Valor]) => ({
      Propriedade,
      Valor: Valor == null || Valor === '' ? null : String(Valor),
    })),
  };
}

export async function viewTables(session: OracleSession, owner: string, view: string): Promise<CatalogSection> {
  const columns = ['Owner', 'Tabela', 'Tipo', 'Nível', 'Via'];
  try {
    const seen = new Set<string>([`${owner}.${view}`]);
    let frontier = [{ owner, name: view, path: view, depth: 0 }];
    const rows: any[] = [];
    for (let level = 0; level < VIEW_DEP_MAX_DEPTH && frontier.length && rows.length < VIEW_DEP_MAX_ROWS; level += 1) {
      const next: typeof frontier = [];
      for (const parent of frontier) {
        const r = await session.conn.execute(
          `select referenced_owner, referenced_name, referenced_type
             from all_dependencies
            where owner = :o and name = :n
              and referenced_owner is not null
              and referenced_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
            order by referenced_owner, referenced_name`,
          { o: parent.owner, n: parent.name },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
        for (const dep of (r.rows as any[]) ?? []) {
          const depOwner = String(dep.REFERENCED_OWNER ?? '');
          const depName = String(dep.REFERENCED_NAME ?? '');
          if (!depOwner || !depName) continue;
          const key = `${depOwner}.${depName}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const depType = String(dep.REFERENCED_TYPE ?? '').toUpperCase();
          const path = parent.depth === 0 ? depName : `${parent.path} > ${depName}`;
          // Views intermediárias não entram na lista: o pedido é pelas tabelas
          // participantes; a coluna "Via" preserva o caminho até a tabela base.
          if (depType === 'VIEW' && level + 1 < VIEW_DEP_MAX_DEPTH) {
            next.push({ owner: depOwner, name: depName, path, depth: level + 1 });
            continue;
          }
          rows.push({
            Owner: depOwner,
            Tabela: depName,
            Tipo: depType,
            'Nível': level + 1,
            Via: parent.depth === 0 ? 'direta' : parent.path,
          });
          if (rows.length >= VIEW_DEP_MAX_ROWS) break;
        }
        if (rows.length >= VIEW_DEP_MAX_ROWS) break;
      }
      frontier = next;
    }
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

export async function viewDetails(session: OracleSession, owner: string, view: string) {
  const [structure, data, constraints, tables, ddl] = await Promise.all([
    tableStructure(session, owner, view),
    tableData(session, owner, view),
    tableConstraints(session, owner, view),
    viewTables(session, owner, view),
    objectDdl(session, 'VIEW', owner, view),
  ]);
  return { structure, data, constraints, tables, ddl };
}

/* Detalhe de SEQUENCE — docs/GUIDELINES.md: Owner, Minimum value, Maximum value,
   Initial value, Increment by, Cache size, Cycle, Order. O "valor atual" é
   all_sequences.last_number (o próximo número reservado em cache), um acréscimo
   local ao editor. */
export function startWithOf(ddl: string): string | null {
  // O DDL do DBMS_METADATA vem em uma linha (CREATE SEQUENCE ... START WITH n),
  // então "START WITH" não está no início da linha.
  const m = /\bstart\s+with\s+(-?\d+)/i.exec(ddl);
  return m ? m[1] : null;
}

export async function sequenceProperties(session: OracleSession, owner: string, name: string): Promise<CatalogSection> {
  try {
    // TO_CHAR preserva os 28 dígitos de MINVALUE/MAXVALUE/LAST_NUMBER no IPC.
    const r = await session.conn.execute(
      `select s.sequence_owner, s.sequence_name,
              to_char(s.min_value) as min_value,
              to_char(s.max_value) as max_value,
              to_char(s.increment_by) as increment_by,
              to_char(s.cache_size) as cache_size,
              to_char(s.last_number) as last_number,
              s.cycle_flag, s.order_flag
         from all_sequences s
        where s.sequence_owner = :o and s.sequence_name = :n`,
      { o: owner, n: name },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = (r.rows as any[])?.[0];
    if (!row) return { ...propertySection([]), error: 'Sequence não encontrada em all_sequences.' };
    return propertySection([
      ['Owner', row.SEQUENCE_OWNER],
      ['Sequence', row.SEQUENCE_NAME],
      ['Valor mínimo', row.MIN_VALUE],
      ['Valor máximo', row.MAX_VALUE],
      ['Valor atual (LAST_NUMBER)', row.LAST_NUMBER],
      ['Incremento', row.INCREMENT_BY],
      ['Cache', row.CACHE_SIZE],
      ['Cycle', row.CYCLE_FLAG === 'Y' ? 'SIM' : 'NÃO'],
      ['Order', row.ORDER_FLAG === 'Y' ? 'SIM' : 'NÃO'],
    ]);
  } catch (e: any) {
    return { columns: ['Propriedade', 'Valor'], rows: [], error: sectionError(e) };
  }
}

export async function sequenceDetails(session: OracleSession, owner: string, name: string) {
  const [properties, ddl] = await Promise.all([
    sequenceProperties(session, owner, name),
    objectDdl(session, 'SEQUENCE', owner, name),
  ]);
  const start = ddl.text ? startWithOf(ddl.text) : null;
  if (start) {
    // docs/GUIDELINES.md lista "Initial value"; all_sequences não expõe START WITH,
    // então ele vem do DDL canônico quando disponível.
    const rows = properties.rows;
    const seqAt = rows.findIndex(row => row.Propriedade === 'Sequence');
    rows.splice(seqAt >= 0 ? seqAt + 1 : rows.length, 0, { Propriedade: 'Valor inicial', Valor: start });
  }
  return { properties, ddl };
}

/* Detalhe de INDEX — o script vem de DBMS_METADATA e a tabela afetada de
   ALL_INDEXES.TABLE_OWNER/TABLE_NAME (além das colunas de ALL_IND_COLUMNS). */
export async function indexProperties(session: OracleSession, owner: string, name: string): Promise<CatalogSection> {
  const columns = ['Propriedade', 'Valor'];
  try {
    const [meta, cols] = await Promise.all([
      session.conn.execute(
        `select i.owner, i.index_name, i.table_owner, i.table_name,
                i.uniqueness, i.index_type, i.status, i.tablespace_name
           from all_indexes i
          where i.owner = :o and i.index_name = :n`,
        { o: owner, n: name },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      ),
      session.conn.execute(
        `select c.column_position, c.column_name, c.descend, e.column_expression
           from all_ind_columns c
           left join all_ind_expressions e
             on e.index_owner = c.index_owner
            and e.index_name = c.index_name
            and e.column_position = c.column_position
          where c.index_owner = :o and c.index_name = :n
          order by c.column_position`,
        { o: owner, n: name },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      ),
    ]);
    const row = (meta.rows as any[])?.[0];
    if (!row) return { columns, rows: [], error: 'Índice não encontrado em all_indexes.' };
    let allSimple = true;
    const indexCols = ((cols.rows as any[]) ?? []).map(c => {
      const expr = c.COLUMN_EXPRESSION == null ? '' : String(c.COLUMN_EXPRESSION).trim();
      const raw = expr || String(c.COLUMN_NAME ?? '');
      const inner = expr.replace(/^"([^"]+)"$/, '$1');
      const simple = !expr || /^"[^"]+"$/.test(expr);
      if (!simple) allSimple = false;
      const display = simple && /^[A-Z][A-Z0-9_$#]*$/.test(inner) ? inner : raw;
      return `${display}${c.DESCEND === 'DESC' ? ' DESC' : ''}`;
    });
    const rawType = String(row.INDEX_TYPE ?? '');
    // Mesma normalização da aba Índices da tabela: índice descendente aparece
    // como FUNCTION-BASED NORMAL porque o Oracle o implementa assim.
    const indexType = rawType === 'FUNCTION-BASED NORMAL' && allSimple ? 'NORMAL' : rawType;
    const tableOwner = String(row.TABLE_OWNER ?? owner);
    const affected = row.TABLE_NAME
      ? `${tableOwner && tableOwner !== owner ? `${tableOwner}.` : ''}${row.TABLE_NAME}`
      : null;
    return propertySection([
      ['Owner', row.OWNER],
      ['Índice', row.INDEX_NAME],
      ['Tabela afetada', affected],
      ['Único', row.UNIQUENESS === 'UNIQUE' ? 'SIM' : 'NÃO'],
      ['Tipo', indexType],
      ['Colunas', indexCols.join(', ')],
      ['Status', row.STATUS],
      ['Tablespace', row.TABLESPACE_NAME],
    ]);
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

export async function indexDetails(session: OracleSession, owner: string, name: string) {
  const [properties, ddl] = await Promise.all([
    indexProperties(session, owner, name),
    objectDdl(session, 'INDEX', owner, name),
  ]);
  return { properties, ddl };
}

/* Fonte de um objeto em all_source; reaproveitado pelo popup Package, que
   abre cabeçalho + corpo juntos ("Cabeçalho e Corpo" no popup). */
export async function objectSource(
  conn: any,
  owner: string,
  name: string,
  type: string,
): Promise<string> {
  const r = await conn.execute(
    `select text from sys.all_source where owner=:o and name=:n and type=:t order by line`,
    { o: owner.trim(), n: name.trim(), t: type.toUpperCase() },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  return (r.rows as any[]).map(row => row[0]).join('');
}

export async function packageDetails(session: OracleSession, owner: string, name: string) {
  const [spec, body] = await Promise.all([
    objectSource(session.conn, owner, name, 'PACKAGE'),
    objectSource(session.conn, owner, name, 'PACKAGE BODY'),
  ]);
  return { spec, body };
}
