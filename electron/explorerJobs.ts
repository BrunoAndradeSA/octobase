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

function field(row: any, key: string): any {
  if (!row || typeof row !== 'object') return undefined;
  const upper = key.toUpperCase();
  return row[upper] ?? row[key.toLowerCase()] ?? row[key];
}

function textValue(value: any): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function firstText(...values: any[]): string | null {
  for (const value of values) {
    const text = textValue(value);
    if (text != null) return text;
  }
  return null;
}

function escapeSqlString(value: any): string {
  return String(value ?? '').replace(/'/g, "''");
}

/** Pares de propriedade (rótulo → valor) exibidos na aba Propriedades do job.
 *  Scheduler e legado têm colunas diferentes; o legado não tem tipo/program. */
export function jobPropertiesFromRow(
  kind: 'scheduler' | 'legacy',
  row: any,
): Array<[string, unknown]> {
  if (kind === 'legacy') {
    const habilitado = String(field(row, 'BROKEN') ?? '').trim().toUpperCase() === 'N';
    return [
      ['Nome', field(row, 'JOB')],
      ['Script', field(row, 'WHAT')],
      ['Agenda', field(row, 'INTERVAL')],
      ['Estado', habilitado ? 'habilitado' : 'quebrado'],
      ['Última execução', field(row, 'LAST_DATE')],
      ['Próxima execução', field(row, 'NEXT_DATE')],
      ['Duração', field(row, 'TOTAL_TIME')],
      ['Falhas', field(row, 'FAILURES')],
    ];
  }
  const rawEnabled = field(row, 'ENABLED');
  const enabled = rawEnabled === true || String(rawEnabled ?? '').trim().toUpperCase() === 'TRUE';
  const state = textValue(field(row, 'STATE'));
  const estado = state
    ? `${enabled ? 'habilitado' : 'desabilitado'} · ${state}`
    : enabled
      ? 'habilitado'
      : 'desabilitado';
  return [
    ['Nome', field(row, 'JOB_NAME')],
    ['Tipo de job', field(row, 'JOB_TYPE')],
    ['Script', field(row, 'JOB_ACTION')],
    ['Program', field(row, 'PROGRAM_NAME')],
    ['Agenda', firstText(field(row, 'REPEAT_INTERVAL'), field(row, 'SCHEDULE_NAME'), field(row, 'SCHEDULE_TYPE'))],
    ['Estado', estado],
    ['Última execução', field(row, 'LAST_START_DATE')],
    ['Próxima execução', field(row, 'NEXT_RUN_DATE')],
    ['Duração', field(row, 'LAST_RUN_DURATION')],
    ['Execuções', field(row, 'RUN_COUNT')],
    ['Falhas', field(row, 'FAILURE_COUNT')],
    ['Comentários', field(row, 'COMMENTS')],
  ];
}

const JOB_ACTION_SQL: Record<'scheduler' | 'legacy', Record<'enable' | 'disable' | 'run', string>> = {
  scheduler: {
    enable: 'begin\n  dbms_scheduler.enable(:name);\nend;',
    disable: 'begin\n  dbms_scheduler.disable(:name);\nend;',
    /* Assíncrono: dispara o job sem bloquear a sessão da aba. */
    run: 'begin\n  dbms_scheduler.run_job(:name, use_current_session => false);\nend;',
  },
  legacy: {
    /* broken=false/true = habilitar/desabilitar o job legado. */
    enable: 'begin\n  dbms_job.broken(:job, false);\nend;',
    disable: 'begin\n  dbms_job.broken(:job, true);\nend;',
    /* DBMS_JOB.RUN é síncrono por natureza (bloqueia até o término). */
    run: 'begin\n  dbms_job.run(:job);\nend;',
  },
};

/** Bloco PL/SQL de uma ação de job. `:name` (scheduler) ou `:job` numérico
 *  (legado) é bind — nunca interpolar o nome vindo do renderer. */
export function jobActionPlSql(
  kind: 'scheduler' | 'legacy',
  action: 'enable' | 'disable' | 'run',
): string {
  const sql = JOB_ACTION_SQL[kind]?.[action];
  if (!sql) throw new Error(`Ação de job inválida: ${kind}/${action}.`);
  return sql;
}

/** DDL reconstruído de job legado (DBMS_JOB não tem DDL canônico em
 *  DBMS_METADATA): recria o job com DBMS_JOB.ISUBMIT. */
export function buildLegacyJobDdl(row: any): string {
  const jobNum = Number(field(row, 'JOB'));
  const jobExpr = Number.isFinite(jobNum) ? String(Math.trunc(jobNum)) : 'null';
  const what = escapeSqlString(field(row, 'WHAT'));
  const interval = escapeSqlString(field(row, 'INTERVAL'));
  const nextDate = textValue(field(row, 'NEXT_DATE'));
  const nextExpr = nextDate
    ? `to_date('${escapeSqlString(nextDate)}', 'YYYY-MM-DD HH24:MI:SS')`
    : 'sysdate';
  return `begin
  dbms_job.isubmit(${jobExpr}, '${what}', ${nextExpr}, '${interval}');
end;`;
}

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
