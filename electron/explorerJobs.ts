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

/* Oracle 19c+ implementa jobs legados (DBMS_JOB) como jobs do scheduler
   chamados DBMS_JOB$_<n>. Excluir os wrappers evita duplicar a lista e a
   contagem; o escape torna `_` e `$` literais no LIKE. */
const SCHEDULER_WRAPPER_FILTER = "j.job_name not like 'DBMS\\_JOB$\\_%' escape '\\'";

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
 *  (legado) é bind — nunca interpolar o nome vindo do renderer. No legado,
 *  Habilitar/Desabilitar preservam o NEXT_DATE atual via `:next_date` (o
 *  default de DBMS_JOB.BROKEN é SYSDATE e dispararia o job na hora). */
export function jobActionPlSql(
  kind: 'scheduler' | 'legacy',
  action: 'enable' | 'disable' | 'run',
  opts?: { nextDate?: string | null },
): string {
  const sql = JOB_ACTION_SQL[kind]?.[action];
  if (!sql) throw new Error(`Ação de job inválida: ${kind}/${action}.`);
  const nextDate = String(opts?.nextDate ?? '').trim();
  if (kind === 'legacy' && (action === 'enable' || action === 'disable') && nextDate) {
    const broken = action === 'enable' ? 'false' : 'true';
    return `begin\n  dbms_job.broken(:job, ${broken}, to_date(:next_date, 'YYYY-MM-DD HH24:MI:SS'));\nend;`;
  }
  return sql;
}

export type JobActionRunnerResult =
  | { ok: true; action: 'enable' | 'disable' | 'run'; pendingTx: false }
  | { ok: false; error: string };

/** Primeira coluna da primeira linha (o executor usa OUT_FORMAT_ARRAY default). */
function firstCell(result: any): any {
  const row = (result?.rows as any[])?.[0];
  if (row == null) return undefined;
  if (Array.isArray(row)) return row[0];
  const keys = Object.keys(row);
  return keys.length ? row[keys[0]] : undefined;
}

/** Executa uma ação de job numa conexão própria (transitória). O chamador
 *  passa a conexão — nunca a sessão/transação da aba: DBMS_SCHEDULER e
 *  DBMS_JOB confirmam a transação corrente implicitamente. O commit explícito
 *  ao final persiste o DBMS_JOB.BROKEN (transacional). Forçar execução relê o
 *  estado atual e recusa job desabilitado sem alterar nada. */
export async function runJobActionOnConnection(
  conn: any,
  req: { name?: unknown; kind?: unknown; action?: unknown },
): Promise<JobActionRunnerResult> {
  const name = String(req?.name ?? '').trim();
  const kind = req?.kind;
  const action = req?.action;
  if (!name) return { ok: false, error: 'Nome do job é obrigatório.' };
  if (kind !== 'scheduler' && kind !== 'legacy') {
    return { ok: false, error: `Tipo de job inválido: "${String(kind)}".` };
  }
  if (action !== 'enable' && action !== 'disable' && action !== 'run') {
    return { ok: false, error: `Ação de job inválida: "${String(action)}".` };
  }
  const legacy = kind === 'legacy';
  let jobNumber = 0;
  if (legacy) {
    if (!/^\d+$/.test(name)) return { ok: false, error: `Job legado inválido: "${name}".` };
    jobNumber = Number(name);
  }

  try {
    if (action === 'run') {
      if (legacy) {
        const r = await conn.execute('select broken from user_jobs where job = :job', {
          job: jobNumber,
        });
        if (!(r.rows as any[])?.length) {
          return { ok: false, error: `Job legado ${name} não encontrado em USER_JOBS.` };
        }
        if (String(firstCell(r) ?? '').trim().toUpperCase() !== 'N') {
          return { ok: false, error: 'Job desabilitado — habilite antes de forçar a execução.' };
        }
      } else {
        const r = await conn.execute(
          'select enabled from user_scheduler_jobs where job_name = :name',
          { name },
        );
        if (!(r.rows as any[])?.length) {
          return { ok: false, error: `Job ${name} não encontrado em USER_SCHEDULER_JOBS.` };
        }
        if (String(firstCell(r) ?? '').trim().toUpperCase() !== 'TRUE') {
          return { ok: false, error: 'Job desabilitado — habilite antes de forçar a execução.' };
        }
      }
    }

    const binds: Record<string, string | number> = legacy ? { job: jobNumber } : { name };
    let nextDate: string | null = null;
    if (legacy && (action === 'enable' || action === 'disable')) {
      const r = await conn.execute(
        "select to_char(next_date, 'YYYY-MM-DD HH24:MI:SS') as next_date from user_jobs where job = :job",
        { job: jobNumber },
      );
      if (!(r.rows as any[])?.length) {
        return { ok: false, error: `Job legado ${name} não encontrado em USER_JOBS.` };
      }
      const value = firstCell(r);
      nextDate = value == null ? null : String(value);
      if (nextDate) binds.next_date = nextDate;
    }

    const sql = jobActionPlSql(kind, action, legacy ? { nextDate } : undefined);
    await conn.execute(sql, binds);
    await conn.commit();
    return { ok: true, action, pendingTx: false };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e ?? 'falha desconhecida') };
  }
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

  const schedWhere = `\n   where ${SCHEDULER_WRAPPER_FILTER}${
    name ? '\n     and instr(upper(j.job_name), upper(:name)) > 0' : ''
  }`;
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

  const schedWhere = ` where ${SCHEDULER_WRAPPER_FILTER}${
    name ? ' and instr(upper(j.job_name), upper(:name)) > 0' : ''
  }`;
  const legacyWhere = name
    ? ' where instr(to_char(j.job), upper(:name)) > 0'
    : '';

  const sql = `select (select count(*) from user_scheduler_jobs j${schedWhere}) +
       (select count(*) from user_jobs j${legacyWhere}) as total
  from dual`;

  return { sql, binds, usesUserObjects: true };
}
