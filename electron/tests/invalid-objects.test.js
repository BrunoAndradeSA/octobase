/** Core de objetos inválidos (electron/invalidObjects.ts): consultas, merge
 *  de USER_ERRORS/DBA_AUDIT_TRAIL, ordenação, compilação individual e passadas
 *  de ALTER ... COMPILE num conn falso.
 *  Rodar via: npm run test:invalid-objects. */
'use strict';
const assert = require('node:assert/strict');
const invalid = require('../../.tmp/invalidobjects/invalidObjects.js');

/* ------------------------------ Consultas -------------------------------- */
assert.match(invalid.INVALID_OBJECTS_QUERY, /from user_objects/i);
assert.match(invalid.INVALID_OBJECTS_QUERY, /status = 'INVALID'/);
assert.match(invalid.INVALID_OBJECTS_QUERY, /last_ddl_time/i);
assert.doesNotMatch(invalid.INVALID_OBJECTS_QUERY, /all_objects/i);
assert.match(invalid.INVALID_ERRORS_QUERY, /from user_errors/i);
assert.match(invalid.INVALID_COMPILED_BY_QUERY, /dba_audit_trail/i);
assert.match(invalid.INVALID_COMPILED_BY_QUERY, /os_username/i);
assert.match(invalid.INVALID_COMPILED_BY_QUERY, /returncode = 0/);
assert.match(invalid.ALL_ERRORS_QUERY, /from all_errors/i);
assert.match(invalid.ALL_ERRORS_QUERY, /owner = :owner/i);
assert.equal(invalid.INVALID_COMPILE_PASSES, 3);

/* --------------------------- Puro: mapeamento ---------------------------- */
assert.equal(invalid.normalizeInvalidType(' package   body '), 'PACKAGE BODY');
assert.equal(invalid.isCompilableInvalidType('VIEW'), true);
assert.equal(invalid.isCompilableInvalidType('MATERIALIZED VIEW'), true);
assert.equal(invalid.isCompilableInvalidType('SYNONYM'), false);
assert.equal(invalid.isCompilableInvalidType('package body'), true);
assert.equal(invalid.isCompilableInvalidType(''), false);

assert.deepEqual(
  invalid.mapInvalidObjectRow(
    { OBJECT_NAME: 'V_EMP', OBJECT_TYPE: 'VIEW', LAST_DDL_TIME: '2026-12-10 09:00:00' },
    'HR',
  ),
  {
    owner: 'HR',
    name: 'V_EMP',
    type: 'VIEW',
    lastDdlTime: '2026-12-10 09:00:00',
    compiledBy: null,
    errorLine: null,
    errorText: null,
    compilable: true,
  },
);
assert.equal(
  invalid.mapInvalidObjectRow({ OBJECT_NAME: 'SYN', OBJECT_TYPE: 'SYNONYM' }, 'HR').compilable,
  false,
);
assert.equal(
  invalid.mapInvalidObjectRow({ OBJECT_NAME: 'S', OBJECT_TYPE: 'SYNONYM' }, 'HR').lastDdlTime,
  null,
);

/* Erro: primeiro por (name, type), linha 0 vira null, texto vazio vira null. */
const objects = [
  invalid.mapInvalidObjectRow({ OBJECT_NAME: 'MY_PKG', OBJECT_TYPE: 'PACKAGE', LAST_DDL_TIME: '2026-12-11 10:00:00' }, 'HR'),
  invalid.mapInvalidObjectRow({ OBJECT_NAME: 'MY_PKG', OBJECT_TYPE: 'PACKAGE BODY', LAST_DDL_TIME: '2026-12-11 10:05:00' }, 'HR'),
  invalid.mapInvalidObjectRow({ OBJECT_NAME: 'V_EMP', OBJECT_TYPE: 'VIEW', LAST_DDL_TIME: '2026-12-10 09:00:00' }, 'HR'),
  invalid.mapInvalidObjectRow({ OBJECT_NAME: 'MY_SYN', OBJECT_TYPE: 'SYNONYM', LAST_DDL_TIME: '2026-12-01 08:00:00' }, 'HR'),
];
const errorRows = [
  invalid.mapInvalidErrorRow({ NAME: 'MY_PKG', TYPE: 'PACKAGE', LINE: 4, POSITION: 3, TEXT: 'PLS-00201: identifier "X" must be declared' }),
  invalid.mapInvalidErrorRow({ NAME: 'MY_PKG', TYPE: 'PACKAGE', LINE: 9, POSITION: 1, TEXT: 'PLS-00302: segundo erro' }),
  invalid.mapInvalidErrorRow({ NAME: 'MY_PKG', TYPE: 'PACKAGE BODY', LINE: 12, POSITION: 5, TEXT: 'PLS-00306: wrong number or types of arguments' }),
  invalid.mapInvalidErrorRow({ NAME: 'V_EMP', TYPE: 'VIEW', LINE: 1, POSITION: 8, TEXT: 'ORA-00904: "C": invalid identifier' }),
  invalid.mapInvalidErrorRow({ NAME: 'ORPHAN', TYPE: 'PROCEDURE', LINE: 1, POSITION: 1, TEXT: 'ignorado' }),
];
const auditRows = [
  invalid.mapInvalidAuditRow({ OBJ_NAME: 'MY_PKG', OS_USERNAME: 'bruno', USERNAME: 'HR' }),
  invalid.mapInvalidAuditRow({ OBJ_NAME: 'V_EMP', OS_USERNAME: null, USERNAME: 'APP_USER' }),
];
const merged = invalid.mergeInvalidObjects(objects, errorRows, auditRows);

/* Ordem canônica do Explorer: VIEW, SYNONYM, PACKAGE, PACKAGE BODY. */
assert.deepEqual(
  merged.map(o => `${o.name}:${o.type}`),
  ['V_EMP:VIEW', 'MY_SYN:SYNONYM', 'MY_PKG:PACKAGE', 'MY_PKG:PACKAGE BODY'],
);
const view = merged.find(o => o.type === 'VIEW');
assert.equal(view.errorLine, 1);
assert.equal(view.errorText, 'ORA-00904: "C": invalid identifier');
assert.equal(view.compiledBy, 'APP_USER'); // OS_USERNAME ausente → fallback USERNAME
const pkgSpec = merged.find(o => o.type === 'PACKAGE');
assert.equal(pkgSpec.errorLine, 4);
assert.equal(pkgSpec.errorText, 'PLS-00201: identifier "X" must be declared');
assert.equal(pkgSpec.compiledBy, 'bruno');
const pkgBody = merged.find(o => o.type === 'PACKAGE BODY');
assert.equal(pkgBody.errorLine, 12);
assert.equal(pkgBody.errorText, 'PLS-00306: wrong number or types of arguments');
const syn = merged.find(o => o.type === 'SYNONYM');
assert.equal(syn.errorLine, null);
assert.equal(syn.errorText, null);
assert.equal(syn.compiledBy, null);

/* attachInvalidCompiledBy não sobrescreve quem já veio preenchido. */
const withWho = invalid.attachInvalidCompiledBy(
  [{ ...objects[0], compiledBy: 'já-definido' }],
  auditRows,
);
assert.equal(withWho[0].compiledBy, 'já-definido');

/* formatInvalidError: primeira linha com texto; line 0 não prefixa. */
assert.equal(
  invalid.formatInvalidError([{ line: 3, position: 1, text: 'PLS-00201: x', type: 'VIEW', sequence: 1 }]),
  'linha 3: PLS-00201: x',
);
assert.equal(
  invalid.formatInvalidError([{ line: 0, position: 1, text: 'ORA-00942: tabela', type: 'VIEW', sequence: 1 }]),
  'ORA-00942: tabela',
);
assert.equal(
  invalid.formatInvalidError([
    { line: 1, position: 1, text: '  ', type: 'VIEW', sequence: 1 },
    { line: 2, position: 1, text: 'ORA-00904: x', type: 'VIEW', sequence: 2 },
  ]),
  'linha 2: ORA-00904: x',
);
assert.equal(invalid.formatInvalidError([]), null);

/* Ordem de compilação: specs antes dos bodies; views depois do PL/SQL;
   trigger por último; SYNONYM filtrado. */
const compileInput = [
  { name: 'T', type: 'TRIGGER' },
  { name: 'V', type: 'VIEW' },
  { name: 'TB', type: 'TYPE BODY' },
  { name: 'PB', type: 'PACKAGE BODY' },
  { name: 'PS', type: 'PACKAGE' },
  { name: 'TS', type: 'TYPE' },
  { name: 'PR', type: 'PROCEDURE' },
  { name: 'FN', type: 'FUNCTION' },
  { name: 'MV', type: 'MATERIALIZED VIEW' },
  { name: 'SY', type: 'SYNONYM' },
];
assert.deepEqual(
  invalid.sortObjectsForCompile(compileInput).map(o => `${o.type}:${o.name}`),
  [
    'PACKAGE:PS',
    'TYPE:TS',
    'PACKAGE BODY:PB',
    'TYPE BODY:TB',
    'FUNCTION:FN',
    'PROCEDURE:PR',
    'VIEW:V',
    'MATERIALIZED VIEW:MV',
    'TRIGGER:T',
  ],
);

/* ---------------------- listInvalidObjects (fake conn) ------------------- */
function listConn({ objectRows, errorRows = [], auditRows = [], auditError = false }) {
  const calls = [];
  return {
    calls,
    async execute(sql) {
      calls.push(sql.replace(/\s+/g, ' ').trim().toLowerCase());
      const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      if (q.startsWith('select object_name, object_type')) return { rows: objectRows };
      if (q.startsWith('select name, type, line, position, text')) return { rows: errorRows };
      if (q.includes('dba_audit_trail')) {
        if (auditError) {
          const error = new Error('ORA-00942: table or view does not exist');
          error.errorNum = 942;
          throw error;
        }
        return { rows: auditRows };
      }
      throw new Error(`SQL inesperado: ${sql}`);
    },
  };
}

function parseAlter(sql) {
  const m = /^alter\s+(package|type|procedure|function|trigger|view|materialized view)\s+"([^"]+)"\."([^"]+)"\s+compile(\s+body)?$/i.exec(
    String(sql).trim(),
  );
  if (!m) return null;
  const keyword = m[1].toLowerCase();
  const body = Boolean(m[4]);
  let type = keyword.toUpperCase();
  if (keyword === 'package' && body) type = 'PACKAGE BODY';
  if (keyword === 'type' && body) type = 'TYPE BODY';
  return { type, owner: m[2], name: m[3] };
}

(async () => {
  const objectRows = [
    { OBJECT_NAME: 'V_EMP', OBJECT_TYPE: 'VIEW', LAST_DDL_TIME: '2026-12-10 09:00:00' },
    { OBJECT_NAME: 'MY_PKG', OBJECT_TYPE: 'PACKAGE', LAST_DDL_TIME: '2026-12-11 10:00:00' },
    { OBJECT_NAME: 'MY_PKG', OBJECT_TYPE: 'PACKAGE BODY', LAST_DDL_TIME: '2026-12-11 10:05:00' },
    { OBJECT_NAME: 'MY_SYN', OBJECT_TYPE: 'SYNONYM', LAST_DDL_TIME: '2026-12-01 08:00:00' },
  ];
  const rawErrors = [
    { NAME: 'MY_PKG', TYPE: 'PACKAGE', LINE: 4, POSITION: 3, TEXT: 'PLS-00201: identifier "X" must be declared' },
    { NAME: 'MY_PKG', TYPE: 'PACKAGE', LINE: 9, POSITION: 1, TEXT: 'PLS-00302: segundo erro' },
    { NAME: 'MY_PKG', TYPE: 'PACKAGE BODY', LINE: 12, POSITION: 5, TEXT: 'PLS-00306: wrong number or types of arguments' },
    { NAME: 'V_EMP', TYPE: 'VIEW', LINE: 1, POSITION: 8, TEXT: 'ORA-00904: "C": invalid identifier' },
  ];
  const rawAudit = [
    { OBJ_NAME: 'MY_PKG', OS_USERNAME: 'bruno', USERNAME: 'HR' },
    { OBJ_NAME: 'V_EMP', OS_USERNAME: null, USERNAME: 'APP_USER' },
  ];

  const conn = listConn({ objectRows, errorRows: rawErrors, auditRows: rawAudit });
  const listed = await invalid.listInvalidObjects(conn, 'HR');
  assert.deepEqual(
    listed.map(o => `${o.name}:${o.type}`),
    ['V_EMP:VIEW', 'MY_SYN:SYNONYM', 'MY_PKG:PACKAGE', 'MY_PKG:PACKAGE BODY'],
  );
  assert.equal(listed.find(o => o.name === 'MY_PKG' && o.type === 'PACKAGE').errorLine, 4);
  assert.equal(listed.find(o => o.name === 'MY_PKG' && o.type === 'PACKAGE').compiledBy, 'bruno');
  assert.equal(listed.find(o => o.name === 'V_EMP').compiledBy, 'APP_USER');
  assert.equal(listed.find(o => o.name === 'MY_SYN').compiledBy, null);
  assert.equal(conn.calls.length, 3);

  /* Auditoria ilegível (ORA-00942): lista segue sem "compilado por". */
  const noAudit = listConn({ objectRows, errorRows: rawErrors, auditError: true });
  const listedNoAudit = await invalid.listInvalidObjects(noAudit, 'HR');
  assert.equal(listedNoAudit.length, 4);
  assert.ok(listedNoAudit.every(o => o.compiledBy === null));

  /* Lista vazia: não consulta erros nem auditoria. */
  const emptyConn = listConn({ objectRows: [] });
  assert.deepEqual(await invalid.listInvalidObjects(emptyConn, 'HR'), []);
  assert.equal(emptyConn.calls.length, 1);

  /* ------------------------ compileInvalidObject ------------------------- */
  function compileConn({ alterError = null, errorRows = [] } = {}) {
    const calls = [];
    return {
      calls,
      async execute(sql, binds) {
        const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
        calls.push({ sql, binds });
        if (q.startsWith('alter ')) {
          if (alterError) throw alterError;
          return { rowsAffected: 0 };
        }
        if (q.startsWith('select line, position, text, type, sequence from all_errors')) {
          return { rows: errorRows };
        }
        throw new Error(`SQL inesperado: ${sql}`);
      },
    };
  }

  const okConn = compileConn();
  const okResult = await invalid.compileInvalidObject(okConn, { owner: 'HR', name: 'V_EMP', type: 'VIEW' });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.executed, true);
  assert.deepEqual(okResult.errors, []);
  assert.equal(okResult.error, undefined);
  assert.equal(okConn.calls[0].sql, 'alter view "HR"."V_EMP" compile');
  assert.deepEqual(okConn.calls[1].binds, { owner: 'HR', name: 'V_EMP', type: 'VIEW' });

  const compileError = Object.assign(new Error('ORA-24344: success with compilation error'), { errorNum: 24344 });
  const failConn = compileConn({
    alterError: compileError,
    errorRows: [
      { LINE: 3, POSITION: 10, TEXT: 'PLS-00201: identifier "X" must be declared', TYPE: 'VIEW', SEQUENCE: 1 },
    ],
  });
  const failResult = await invalid.compileInvalidObject(failConn, { owner: 'HR', name: 'V_EMP', type: 'VIEW' });
  assert.equal(failResult.ok, false);
  assert.equal(failResult.executed, true);
  assert.equal(failResult.errors.length, 1);
  assert.equal(failResult.error, 'linha 3: PLS-00201: identifier "X" must be declared');

  const lockError = Object.assign(new Error('ORA-04021: timeout occurred while waiting to lock object'), { errorNum: 4021 });
  const lockConn = compileConn({ alterError: lockError });
  const lockResult = await invalid.compileInvalidObject(lockConn, { owner: 'HR', name: 'P', type: 'PROCEDURE' });
  assert.equal(lockResult.ok, false);
  assert.equal(lockResult.executed, false);
  assert.match(lockResult.error, /ORA-04021/);

  const noopConn = compileConn();
  const nonCompilable = await invalid.compileInvalidObject(noopConn, { owner: 'HR', name: 'SYN', type: 'SYNONYM' });
  assert.equal(nonCompilable.ok, false);
  assert.equal(nonCompilable.executed, false);
  assert.match(nonCompilable.error, /não compilável/i);
  assert.equal(noopConn.calls.length, 0);

  /* -------------------------- compileAllInvalidObjects ------------------- */
  function compileAllFake(initial, behavior) {
    const pending = new Map(initial.map(o => [`${o.type}|${o.name}`, { ...o }]));
    const attempts = [];
    const conn = {
      attempts,
      pending,
      async execute(sql, binds) {
        const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
        if (q.startsWith('select object_name, object_type')) {
          return {
            rows: [...pending.values()].map(o => ({
              OBJECT_NAME: o.name,
              OBJECT_TYPE: o.type,
              LAST_DDL_TIME: '2026-12-01 00:00:00',
            })),
          };
        }
        if (q.startsWith('select name, type, line, position, text from user_errors')) return { rows: [] };
        if (q.includes('dba_audit_trail')) {
          const error = new Error('ORA-00942: table or view does not exist');
          error.errorNum = 942;
          throw error;
        }
        if (q.startsWith('select line, position, text, type, sequence from all_errors')) {
          const outcome = behavior.get(`${binds.type}|${binds.name}`);
          return { rows: (outcome && outcome.errors) || [] };
        }
        const parsed = parseAlter(sql);
        if (parsed) {
          const key = `${parsed.type}|${parsed.name}`;
          attempts.push(key);
          const outcome = behavior.get(key);
          const result = typeof outcome === 'function' ? outcome() : outcome;
          if (result && result.errorNum) {
            throw Object.assign(new Error(result.message || 'ORA-error'), { errorNum: result.errorNum });
          }
          if (!result || result.resolves !== false) pending.delete(key);
          return { rowsAffected: 0 };
        }
        throw new Error(`SQL inesperado: ${sql}`);
      },
    };
    return conn;
  }

  /* Passada 1 compila package/body/view; procedure falha com lock transitório
     e é retentado na passada 2 (houve progresso). SYNONYM permanece inválido. */
  let procedureCalls = 0;
  const behavior = new Map([
    ['PACKAGE|MY_PKG', { resolves: true }],
    ['PACKAGE BODY|MY_PKG', { resolves: true }],
    ['VIEW|V_EMP', { resolves: true }],
    [
      'PROCEDURE|P_DO',
      () => {
        procedureCalls += 1;
        return procedureCalls === 1
          ? { errorNum: 4021, message: 'ORA-04021: timeout occurred while waiting to lock object' }
          : { resolves: true };
      },
    ],
  ]);
  const allConn = compileAllFake(
    [
      { owner: 'HR', name: 'MY_PKG', type: 'PACKAGE' },
      { owner: 'HR', name: 'MY_PKG', type: 'PACKAGE BODY' },
      { owner: 'HR', name: 'P_DO', type: 'PROCEDURE' },
      { owner: 'HR', name: 'V_EMP', type: 'VIEW' },
      { owner: 'HR', name: 'MY_SYN', type: 'SYNONYM' },
    ],
    behavior,
  );
  const allResult = await invalid.compileAllInvalidObjects(allConn, 'HR');
  assert.equal(allResult.compiled, 4);
  assert.equal(allResult.remaining, 1);
  assert.deepEqual(allResult.failures, []);
  assert.deepEqual(allConn.attempts, [
    'PACKAGE|MY_PKG',
    'PACKAGE BODY|MY_PKG',
    'PROCEDURE|P_DO',
    'VIEW|V_EMP',
    'PROCEDURE|P_DO',
  ]);
  assert.deepEqual([...allConn.pending.keys()], ['SYNONYM|MY_SYN']);

  /* Falha persistente: sem progresso, para após a 1ª passada e reporta o erro. */
  const badBehavior = new Map([
    [
      'VIEW|V_BAD',
      {
        errorNum: 24344,
        message: 'ORA-24344: success with compilation error',
        errors: [{ LINE: 2, POSITION: 1, TEXT: 'ORA-00942: table or view does not exist', TYPE: 'VIEW', SEQUENCE: 1 }],
      },
    ],
  ]);
  const badConn = compileAllFake([{ owner: 'HR', name: 'V_BAD', type: 'VIEW' }], badBehavior);
  const badResult = await invalid.compileAllInvalidObjects(badConn, 'HR');
  assert.equal(badResult.compiled, 0);
  assert.equal(badResult.remaining, 1);
  assert.equal(badConn.attempts.length, 1);
  assert.deepEqual(badResult.failures, [
    {
      owner: 'HR',
      name: 'V_BAD',
      type: 'VIEW',
      error: 'linha 2: ORA-00942: table or view does not exist',
    },
  ]);

  /* Só objeto não compilável: nenhuma tentativa de ALTER. */
  const synConn = compileAllFake([{ owner: 'HR', name: 'SYN', type: 'SYNONYM' }], new Map());
  const synResult = await invalid.compileAllInvalidObjects(synConn, 'HR');
  assert.equal(synResult.compiled, 0);
  assert.equal(synResult.remaining, 1);
  assert.deepEqual(synResult.failures, []);
  assert.equal(synConn.attempts.length, 0);

  console.log('invalid-objects: ok');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
