/** Listagem, contagem e mapeadores puros da categoria Jobs do Explorer.
 *
 *  Jobs do scheduler (`USER_SCHEDULER_JOBS`) e legados (`USER_JOBS`) formam
 *  uma lista única: o nome do legado é o número (`to_char(job)`) e o estado
 *  vem de `broken` ('N' = habilitado). O owner é o usuário do schema corrente
 *  (`user`), já filtrado pelas views `USER_*`. O filtro de nome usa `instr`
 *  literal, como em explorerObjects.ts; nome vazio não gera predicado.
 */
export type ExplorerBindValue = string | number;

export type ExplorerJobsQuery = {
  sql: string;
  binds: Record<string, ExplorerBindValue>;
  usesUserObjects: true;
};

export const JOB_GROUP_KEY = 'JOB';

export type ExplorerJobRow = {
  owner: string;
  name: string;
  type: 'JOB';
  enabled: boolean;
  running: boolean;
  kind: 'scheduler' | 'legacy';
};

/** Linha crua do banco (OUT_FORMAT_OBJECT) -> linha do Explorer. */
export function mapJobRow(row: any): ExplorerJobRow {
  const kind =
    String(row?.JOB_KIND ?? '').trim().toLowerCase() === 'legacy' ? 'legacy' : 'scheduler';
  return {
    owner: String(row?.OWNER ?? '').trim().toUpperCase(),
    name: String(row?.NAME ?? ''),
    type: 'JOB',
    enabled: String(row?.ENABLED ?? '').trim().toUpperCase() === 'TRUE',
    running: String(row?.STATE ?? '').trim().toUpperCase() === 'RUNNING',
    kind,
  };
}

/* Nome de job Oracle tem no máximo 128 bytes; 1000 chars é folga para
   substrings e evita um bind VARCHAR2 acima do limite do SQL. */
function nameFilter(name: unknown): string {
  return String(name ?? '').trim().slice(0, 1000);
}

/** Página da categoria Jobs (scheduler + legados), com limite opcional via
 *  wrapper ROWNUM (compatível com Oracle 11.2). */
export function buildExplorerJobsQuery(
  args: { name?: string; limit?: number } = {},
): ExplorerJobsQuery {
  const binds: Record<string, ExplorerBindValue> = {};
  const name = nameFilter(args.name);
  if (name) binds.name = name;

  const schedWhere = name
    ? '\n   where instr(upper(j.job_name), upper(:name)) > 0'
    : '';
  const legacyWhere = name
    ? '\n   where instr(to_char(j.job), upper(:name)) > 0'
    : '';

  const base = `select user as owner,
       j.job_name as name,
       'JOB' as object_type,
       case when j.enabled = 'TRUE' then 'ENABLED' else 'DISABLED' end as status,
       j.enabled as enabled,
       j.state as state,
       'scheduler' as job_kind
  from user_scheduler_jobs j${schedWhere}
union all
select user as owner,
       to_char(j.job) as name,
       'JOB' as object_type,
       case when j.broken = 'N' then 'ENABLED' else 'DISABLED' end as status,
       case when j.broken = 'N' then 'TRUE' else 'FALSE' end as enabled,
       case when j.this_date is null then null else 'RUNNING' end as state,
       'legacy' as job_kind
  from user_jobs j${legacyWhere}
order by name`;

  const requestedLimit = Number(args.limit);
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.max(1, Math.trunc(requestedLimit))
    : null;

  const sql = limit == null
    ? base
    : `select owner, name, object_type, status, enabled, state, job_kind
from (
  ${base.replace(/\n/g, '\n  ')}
)
where rownum <= :limit
order by name`;

  if (limit != null) binds.limit = limit;

  return { sql, binds, usesUserObjects: true };
}

/** Contagem total da categoria Jobs (scheduler + legados) respeitando o
 *  filtro de nome, para o contador do grupo e o combobox de tipos. */
export function buildExplorerJobsCountQuery(
  args: { name?: string } = {},
): ExplorerJobsQuery {
  const binds: Record<string, ExplorerBindValue> = {};
  const name = nameFilter(args.name);
  if (name) binds.name = name;

  const schedWhere = name
    ? ' where instr(upper(j.job_name), upper(:name)) > 0'
    : '';
  const legacyWhere = name
    ? ' where instr(to_char(j.job), upper(:name)) > 0'
    : '';

  const sql = `select (select count(*) from user_scheduler_jobs j${schedWhere}) +
       (select count(*) from user_jobs j${legacyWhere}) as total
  from dual`;

  return { sql, binds, usesUserObjects: true };
}
