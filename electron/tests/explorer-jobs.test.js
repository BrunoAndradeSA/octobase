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
} = require('../../.tmp/explorerjobs/explorerJobs.js');
const {
  buildExplorerGroupBatchQuery,
  buildExplorerObjectCountsQuery,
  buildExplorerObjectsQuery,
} = require('../../.tmp/explorerjobs/explorerObjects.js');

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
  assert.doesNotMatch(q.sql, /instr\(/);
  assert.strictEqual(q.binds.name, undefined);
  passed++;
}

/* Contagem com filtro de nome respeita as duas fontes. */
{
  const q = buildExplorerJobsCountQuery({ name: 'EMP' });
  assert.match(q.sql, /instr\(upper\(j\.job_name\), upper\(:name\)\) > 0/);
  assert.match(q.sql, /instr\(to_char\(j\.job\), upper\(:name\)\) > 0/);
  assert.strictEqual(q.binds.name, 'EMP');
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

console.log(`explorer-jobs: ${passed} passed`);
