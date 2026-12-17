/** Testes de electron/explorerJobs.ts (queries puras da categoria Jobs).
 *  Rodar via: npm run test:explorer-jobs (compila em .tmp/explorerjobs). */
'use strict';

const assert = require('assert');
const {
  JOB_GROUP_KEY,
  buildExplorerJobsCountQuery,
  buildExplorerJobsQuery,
  buildLegacyJobDdl,
  jobActionPlSql,
  jobPropertiesFromRow,
  mapJobRow,
  runJobActionOnConnection,
} = require('../../.tmp/explorerjobs/explorerJobs.js');
const {
  buildExplorerGroupBatchQuery,
  buildExplorerObjectCountsQuery,
  buildExplorerObjectsQuery,
  explorerPatternMatchesType,
} = require('../../.tmp/explorerjobs/explorerObjects.js');

const WRAPPER_FILTER = "j.job_name not like 'DBMS\\_JOB$\\_%' escape '\\'";

let passed = 0;

/* Chave do grupo sintético. */
{
  assert.strictEqual(JOB_GROUP_KEY, 'JOB');
  passed++;
}

/* Listagem: une scheduler e legados, normaliza nome/estado e ordena. */
{
  const q = buildExplorerJobsQuery({});
  assert.match(q.sql, /from user_scheduler_jobs/, 'fonte scheduler');
  assert.match(q.sql, /from user_jobs/, 'fonte legados');
  assert.match(q.sql, /union all/i, 'lista única');
  assert.match(q.sql, /to_char\(j\.job\)/, 'nome do legado é o número');
  assert.match(q.sql, /broken/, 'estado do legado vem de broken');
  assert.match(q.sql, /job_kind/, 'discrimina scheduler/legado');
  assert.match(q.sql, /user as owner/, 'owner vem do schema corrente');
  assert.match(q.sql, /order by name/, 'ordena por nome');
  assert.ok(q.sql.includes(WRAPPER_FILTER), 'exclui wrappers DBMS_JOB$ do scheduler (19c+)');
  assert.doesNotMatch(q.sql, /instr\(/, 'sem filtro de nome quando não informado');
  assert.strictEqual(q.binds.name, undefined);
  assert.strictEqual(q.binds.limit, undefined);
  assert.strictEqual(q.usesUserObjects, true);
  passed++;
}

/* Filtro de nome: INSTR literal nas duas fontes (sem LIKE). */
{
  const q = buildExplorerJobsQuery({ name: '  Emp  ' });
  assert.match(q.sql, /instr\(upper\(j\.job_name\), upper\(:name\)\) > 0/);
  assert.match(q.sql, /instr\(to_char\(j\.job\), upper\(:name\)\) > 0/);
  assert.ok(q.sql.includes(WRAPPER_FILTER), 'wrapper excluído também com filtro de nome');
  assert.doesNotMatch(q.sql, /like :name/i);
  assert.strictEqual(q.binds.name, 'Emp');
  passed++;
}

/* Nome é bind (%, _ literais, sem interpolação) e limitado a 1000 chars. */
{
  const q = buildExplorerJobsQuery({ name: "a%b_c'd" });
  assert.strictEqual(q.binds.name, "a%b_c'd");
  assert.doesNotMatch(q.sql, /a%b_c/);
  const long = buildExplorerJobsQuery({ name: 'x'.repeat(2000) });
  assert.strictEqual(long.binds.name.length, 1000);
  passed++;
}

/* Paginação: wrapper ROWNUM com order by externo, compatível com 11.2. */
{
  const q = buildExplorerJobsQuery({ limit: 150 });
  assert.match(q.sql, /from \(/);
  assert.match(q.sql, /where rownum <= :limit/);
  assert.strictEqual(q.binds.limit, 150);
  assert.match(q.sql, /order by name/);
  passed++;
}

/* Contagem: scheduler + legados somados; sem filtro de nome. */
{
  const q = buildExplorerJobsCountQuery({});
  assert.match(q.sql, /select count\(\*\) from user_scheduler_jobs/);
  assert.match(q.sql, /select count\(\*\) from user_jobs/);
  assert.match(q.sql, /as total/);
  assert.match(q.sql, /from dual/);
  assert.strictEqual(q.sql.split(WRAPPER_FILTER).length - 1, 1, 'contagem do scheduler ignora wrappers');
  assert.doesNotMatch(q.sql, /instr\(/);
  assert.strictEqual(q.binds.name, undefined);
  passed++;
}

/* Contagem com filtro de nome respeita as duas fontes. */
{
  const q = buildExplorerJobsCountQuery({ name: 'EMP' });
  assert.match(q.sql, /instr\(upper\(j\.job_name\), upper\(:name\)\) > 0/);
  assert.match(q.sql, /instr\(to_char\(j\.job\), upper\(:name\)\) > 0/);
  assert.ok(q.sql.includes(WRAPPER_FILTER), 'contagem com nome também ignora wrappers');
  assert.strictEqual(q.binds.name, 'EMP');
  passed++;
}

/* Padrões de tipo que incluem a categoria JOB (usados na busca por nome). */
{
  assert.strictEqual(explorerPatternMatchesType('JOB', '%'), true);
  assert.strictEqual(explorerPatternMatchesType('JOB', 'JOB'), true);
  assert.strictEqual(explorerPatternMatchesType('JOB', 'jo%'), true);
  assert.strictEqual(explorerPatternMatchesType('JOB', 'J_B'), true);
  assert.strictEqual(explorerPatternMatchesType('JOB', 'TABLE'), false);
  assert.strictEqual(explorerPatternMatchesType('JOB', 'JOB%'), true);
  assert.strictEqual(explorerPatternMatchesType('TABLE', '%'), true);
  passed++;
}

/* *OBJECTS não lista mais JOB/SCHEDULER JOB: a categoria Jobs é a única fonte. */
{
  const list = buildExplorerObjectsQuery({ owner: 'APP', type: '%', userObjects: false });
  assert.match(list.sql, /object_type not in \('JOB',\s*'SCHEDULER JOB'\)/);
  const counts = buildExplorerObjectCountsQuery({ owner: 'APP', userObjects: false });
  assert.match(counts.sql, /object_type not in \('JOB',\s*'SCHEDULER JOB'\)/);
  const batch = buildExplorerGroupBatchQuery({ owner: 'APP', types: ['TABLE'], userObjects: false });
  assert.match(batch.sql, /object_type not in \('JOB',\s*'SCHEDULER JOB'\)/);
  passed++;
}

/* Linha crua do banco -> linha do Explorer (booleanos + kind). */
{
  const sched = mapJobRow({
    OWNER: 'app',
    NAME: 'J1',
    ENABLED: 'TRUE',
    STATE: 'RUNNING',
    JOB_KIND: 'scheduler',
  });
  assert.deepStrictEqual(sched, {
    owner: 'APP',
    name: 'J1',
    type: 'JOB',
    enabled: true,
    running: true,
    kind: 'scheduler',
  });
  const legacy = mapJobRow({
    OWNER: 'APP',
    NAME: '10',
    ENABLED: 'FALSE',
    STATE: null,
    JOB_KIND: 'legacy',
  });
  assert.deepStrictEqual(legacy, {
    owner: 'APP',
    name: '10',
    type: 'JOB',
    enabled: false,
    running: false,
    kind: 'legacy',
  });
  passed++;
}

/* Propriedades do scheduler: conjunto completo e estado textual. */
{
  const pairs = jobPropertiesFromRow('scheduler', {
    JOB_NAME: 'MY_JOB',
    JOB_TYPE: 'PLSQL_BLOCK',
    JOB_ACTION: 'begin null; end;',
    PROGRAM_NAME: null,
    SCHEDULE_NAME: null,
    SCHEDULE_TYPE: 'CALENDAR',
    REPEAT_INTERVAL: 'FREQ=DAILY',
    ENABLED: 'TRUE',
    STATE: 'SCHEDULED',
    LAST_START_DATE: '2026-12-16 01:00:00',
    NEXT_RUN_DATE: '2026-12-18 01:00:00',
    LAST_RUN_DURATION: '0 00:00:01',
    RUN_COUNT: 3,
    FAILURE_COUNT: 0,
    COMMENTS: 'ok',
  });
  assert.deepStrictEqual(pairs, [
    ['Nome', 'MY_JOB'],
    ['Tipo de job', 'PLSQL_BLOCK'],
    ['Script', 'begin null; end;'],
    ['Program', null],
    ['Agenda', 'FREQ=DAILY'],
    ['Estado', 'habilitado · SCHEDULED'],
    ['Última execução', '2026-12-16 01:00:00'],
    ['Próxima execução', '2026-12-18 01:00:00'],
    ['Duração', '0 00:00:01'],
    ['Execuções', 3],
    ['Falhas', 0],
    ['Comentários', 'ok'],
  ]);
  const disabled = jobPropertiesFromRow('scheduler', {
    JOB_NAME: 'M2',
    ENABLED: 'FALSE',
    STATE: null,
    SCHEDULE_NAME: 'DAILY',
  });
  const byProp = new Map(disabled);
  assert.strictEqual(byProp.get('Estado'), 'desabilitado');
  assert.strictEqual(byProp.get('Agenda'), 'DAILY');
  passed++;
}

/* Propriedades do legado: broken mapeia estado e campos disponíveis. */
{
  const pairs = jobPropertiesFromRow('legacy', {
    JOB: '42',
    WHAT: 'pkg.run;',
    INTERVAL: 'sysdate + 1',
    LAST_DATE: '2026-12-16 01:00:00',
    NEXT_DATE: '2026-12-18 03:00:00',
    TOTAL_TIME: 120,
    FAILURES: 1,
    BROKEN: 'N',
  });
  assert.deepStrictEqual(pairs, [
    ['Nome', '42'],
    ['Script', 'pkg.run;'],
    ['Agenda', 'sysdate + 1'],
    ['Estado', 'habilitado'],
    ['Última execução', '2026-12-16 01:00:00'],
    ['Próxima execução', '2026-12-18 03:00:00'],
    ['Duração', 120],
    ['Falhas', 1],
  ]);
  const broken = new Map(jobPropertiesFromRow('legacy', { JOB: '7', BROKEN: 'Y' }));
  assert.strictEqual(broken.get('Estado'), 'quebrado');
  passed++;
}

/* DDL legado reconstruído: isubmit com aspas escapadas e próxima data. */
{
  const ddl = buildLegacyJobDdl({
    JOB: 42,
    WHAT: "begin pkg.run('x'); end;",
    NEXT_DATE: '2026-12-18 03:00:00',
    INTERVAL: 'sysdate + 1',
  });
  assert.ok(
    ddl.includes(
      "dbms_job.isubmit(42, 'begin pkg.run(''x''); end;', to_date('2026-12-18 03:00:00', 'YYYY-MM-DD HH24:MI:SS'), 'sysdate + 1');",
    ),
  );
  const noDate = buildLegacyJobDdl({ JOB: 7, WHAT: 'null;', NEXT_DATE: null, INTERVAL: 'null' });
  assert.ok(noDate.includes('dbms_job.isubmit(7, \'null;\', sysdate, \'null\');'));
  passed++;
}

/* Ações por tipo: scheduler usa DBMS_SCHEDULER (run assíncrono); legado usa
   DBMS_JOB (broken para habilitar/desabilitar e run síncrono). */
{
  const cases = [
    ['scheduler', 'enable', /dbms_scheduler\.enable\(:name\)/],
    ['scheduler', 'disable', /dbms_scheduler\.disable\(:name\)/],
    ['scheduler', 'run', /dbms_scheduler\.run_job\(:name, use_current_session => false\)/],
    ['legacy', 'enable', /dbms_job\.broken\(:job, false\)/],
    ['legacy', 'disable', /dbms_job\.broken\(:job, true\)/],
    ['legacy', 'run', /dbms_job\.run\(:job\)/],
  ];
  for (const [kind, action, pattern] of cases) {
    const sql = jobActionPlSql(kind, action);
    assert.match(sql, /^begin\b/, `${kind}/${action} é bloco PL/SQL`);
    assert.match(sql, pattern, `${kind}/${action}`);
    assert.match(sql, /end;\s*$/, `${kind}/${action} termina o bloco`);
  }
  assert.throws(() => jobActionPlSql('scheduler', 'bogus'), /inválida/i);
  passed++;
}

/* Executor das ações numa conexão própria (transitória): pré-checa estado no
   banco para run, commita BROKEN e preserva NEXT_DATE no legado. */
(async () => {
  let asyncPassed = 0;

  /* Scheduler run habilitado: valida estado, executa run_job assíncrono e commita. */
  {
    const calls = [];
    const conn = {
      async execute(sql, binds) {
        calls.push({ kind: 'execute', sql, binds });
        if (/select enabled from user_scheduler_jobs/i.test(sql)) return { rows: [['TRUE']] };
        return { rows: [] };
      },
      async commit() {
        calls.push({ kind: 'commit' });
      },
    };
    const res = await runJobActionOnConnection(conn, { name: 'J1', kind: 'scheduler', action: 'run' });
    assert.deepStrictEqual(res, { ok: true, action: 'run', pendingTx: false });
    assert.strictEqual(calls.length, 3);
    assert.match(calls[0].sql, /select enabled from user_scheduler_jobs where job_name = :name/i);
    assert.deepStrictEqual(calls[0].binds, { name: 'J1' });
    assert.match(calls[1].sql, /dbms_scheduler\.run_job\(:name, use_current_session => false\)/);
    assert.deepStrictEqual(calls[1].binds, { name: 'J1' });
    assert.strictEqual(calls[2].kind, 'commit');
    asyncPassed++;
  }

  /* Scheduler run desabilitado: recusa no backend e não executa nem commita. */
  {
    const calls = [];
    const conn = {
      async execute(sql, binds) {
        calls.push({ kind: 'execute', sql, binds });
        return { rows: [['FALSE']] };
      },
      async commit() {
        calls.push({ kind: 'commit' });
      },
    };
    const res = await runJobActionOnConnection(conn, { name: 'J1', kind: 'scheduler', action: 'run' });
    assert.strictEqual(res.ok, false);
    assert.match(res.error, /desabilitado — habilite antes/i);
    assert.strictEqual(calls.length, 1);
    asyncPassed++;
  }

  /* Scheduler run inexistente: erro claro sem executar. */
  {
    let executed = 0;
    const conn = {
      async execute(sql) {
        executed++;
        return { rows: [] };
      },
      async commit() {
        executed++;
      },
    };
    const res = await runJobActionOnConnection(conn, { name: 'NOPE', kind: 'scheduler', action: 'run' });
    assert.strictEqual(res.ok, false);
    assert.match(res.error, /não encontrado em USER_SCHEDULER_JOBS/i);
    assert.strictEqual(executed, 1);
    asyncPassed++;
  }

  /* Legacy run habilitado (broken='N'): bind numérico e commit. */
  {
    const calls = [];
    const conn = {
      async execute(sql, binds) {
        calls.push({ kind: 'execute', sql, binds });
        if (/select broken from user_jobs/i.test(sql)) return { rows: [['N']] };
        return { rows: [] };
      },
      async commit() {
        calls.push({ kind: 'commit' });
      },
    };
    const res = await runJobActionOnConnection(conn, { name: '42', kind: 'legacy', action: 'run' });
    assert.deepStrictEqual(res, { ok: true, action: 'run', pendingTx: false });
    assert.match(calls[0].sql, /select broken from user_jobs where job = :job/i);
    assert.deepStrictEqual(calls[0].binds, { job: 42 });
    assert.match(calls[1].sql, /dbms_job\.run\(:job\)/);
    assert.deepStrictEqual(calls[1].binds, { job: 42 });
    assert.strictEqual(calls[2].kind, 'commit');
    asyncPassed++;
  }

  /* Legacy run quebrado (broken='Y'): recusa no backend. */
  {
    let executed = 0;
    const conn = {
      async execute() {
        executed++;
        return { rows: [['Y']] };
      },
      async commit() {
        executed++;
      },
    };
    const res = await runJobActionOnConnection(conn, { name: '42', kind: 'legacy', action: 'run' });
    assert.strictEqual(res.ok, false);
    assert.match(res.error, /desabilitado — habilite antes/i);
    assert.strictEqual(executed, 1);
    asyncPassed++;
  }

  /* Legacy enable/disable preservam NEXT_DATE (não resetam para SYSDATE). */
  for (const action of ['enable', 'disable']) {
    const calls = [];
    const conn = {
      async execute(sql, binds) {
        calls.push({ kind: 'execute', sql, binds });
        if (/select to_char\(next_date/i.test(sql)) return { rows: [['2026-12-18 03:00:00']] };
        return { rows: [] };
      },
      async commit() {
        calls.push({ kind: 'commit' });
      },
    };
    const res = await runJobActionOnConnection(conn, { name: '42', kind: 'legacy', action });
    assert.deepStrictEqual(res, { ok: true, action, pendingTx: false });
    assert.match(calls[0].sql, /select to_char\(next_date, 'YYYY-MM-DD HH24:MI:SS'\) as next_date from user_jobs/i);
    assert.deepStrictEqual(calls[0].binds, { job: 42 });
    const brokenLiteral = action === 'enable' ? 'false' : 'true';
    assert.match(
      calls[1].sql,
      new RegExp(`dbms_job\\.broken\\(:job, ${brokenLiteral}, to_date\\(:next_date, 'YYYY-MM-DD HH24:MI:SS'\\)\\)`),
    );
    assert.deepStrictEqual(calls[1].binds, { job: 42, next_date: '2026-12-18 03:00:00' });
    assert.strictEqual(calls[2].kind, 'commit');
    asyncPassed++;
  }

  /* Legacy enable sem next_date cai na forma simples; job ausente falha. */
  {
    const calls = [];
    const conn = {
      async execute(sql, binds) {
        calls.push({ kind: 'execute', sql, binds });
        if (/select to_char\(next_date/i.test(sql)) return { rows: [[null]] };
        return { rows: [] };
      },
      async commit() {
        calls.push({ kind: 'commit' });
      },
    };
    const res = await runJobActionOnConnection(conn, { name: '7', kind: 'legacy', action: 'enable' });
    assert.strictEqual(res.ok, true);
    assert.match(calls[1].sql, /dbms_job\.broken\(:job, false\)/);
    assert.deepStrictEqual(calls[1].binds, { job: 7 });
    assert.strictEqual(calls[2].kind, 'commit');
    const missingConn = {
      async execute() {
        return { rows: [] };
      },
      async commit() {
        throw new Error('commit não deveria ser chamado');
      },
    };
    const missing = await runJobActionOnConnection(missingConn, {
      name: '99',
      kind: 'legacy',
      action: 'enable',
    });
    assert.strictEqual(missing.ok, false);
    assert.match(missing.error, /não encontrado em USER_JOBS/i);
    asyncPassed++;
  }

  /* Scheduler enable/disable não têm pré-checagem e commitam. */
  for (const [action, pattern] of [
    ['enable', /dbms_scheduler\.enable\(:name\)/],
    ['disable', /dbms_scheduler\.disable\(:name\)/],
  ]) {
    const calls = [];
    const conn = {
      async execute(sql, binds) {
        calls.push({ kind: 'execute', sql, binds });
        return { rows: [] };
      },
      async commit() {
        calls.push({ kind: 'commit' });
      },
    };
    const res = await runJobActionOnConnection(conn, { name: 'J1', kind: 'scheduler', action });
    assert.deepStrictEqual(res, { ok: true, action, pendingTx: false });
    assert.strictEqual(calls.length, 2);
    assert.match(calls[0].sql, pattern);
    assert.deepStrictEqual(calls[0].binds, { name: 'J1' });
    assert.strictEqual(calls[1].kind, 'commit');
    asyncPassed++;
  }

  /* Erro do banco vira { ok:false, error } comum, sem commit. */
  {
    let committed = 0;
    const conn = {
      async execute() {
        throw new Error('ORA-27468: "APP"."J1" is locked by another process');
      },
      async commit() {
        committed++;
      },
    };
    const res = await runJobActionOnConnection(conn, { name: 'J1', kind: 'scheduler', action: 'run' });
    assert.strictEqual(res.ok, false);
    assert.match(res.error, /ORA-27468/);
    assert.strictEqual(committed, 0);
    asyncPassed++;
  }

  /* Validação de entrada: nada toca a conexão. */
  {
    let touched = 0;
    const conn = {
      async execute() {
        touched++;
        return { rows: [] };
      },
      async commit() {
        touched++;
      },
    };
    const cases = [
      [{ name: '', kind: 'scheduler', action: 'enable' }, /Nome do job/],
      [{ name: 'J1', kind: 'other', action: 'enable' }, /Tipo de job inválido/],
      [{ name: 'J1', kind: 'scheduler', action: 'drop' }, /Ação de job inválida/],
      [{ name: 'abc', kind: 'legacy', action: 'enable' }, /Job legado inválido/],
    ];
    for (const [req, pattern] of cases) {
      const res = await runJobActionOnConnection(conn, req);
      assert.strictEqual(res.ok, false);
      assert.match(res.error, pattern);
    }
    assert.strictEqual(touched, 0);
    asyncPassed++;
  }

  /* jobActionPlSql com next_date usa bind :next_date (nunca interpola data). */
  {
    const sql = jobActionPlSql('legacy', 'enable', { nextDate: '2026-12-18 03:00:00' });
    assert.match(sql, /dbms_job\.broken\(:job, false, to_date\(:next_date, 'YYYY-MM-DD HH24:MI:SS'\)\)/);
    assert.ok(!sql.includes('2026-12-18'), 'data vai por bind, não interpolada');
    asyncPassed++;
  }

  console.log(`explorer-jobs: ${passed} sync, ${asyncPassed} async passed`);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
