/** Testes de compileForDebug (FR-9), transação aberta (B6/FR-12) e mapeamento
 *  de erros Oracle (FR-11). Rodar via: npm run test:debug-compile (compila
 *  electron/debug em .tmp/debugcompile). Sem banco: conexão fake roteirizada. */
'use strict';

const assert = require('assert');

const {
  compileForDebug,
  debugCompileDdl,
  findDebugDependencies,
  compileDependenciesForDebug,
} = require('../../.tmp/debugcompile/compileForDebug.js');
const { readTransactionOpen } = require('../../.tmp/debugcompile/transaction.js');
const { withDebugSessionSettings } = require('../../.tmp/debugcompile/sessionCompile.js');
const { mapOracleDebugError } = require('../../.tmp/debugcompile/shared.js');

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------
const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

function fakeConn(responder = () => ({})) {
  const calls = [];
  return {
    calls,
    async execute(sql, binds, opts) {
      const call = { sql, binds: binds || {}, opts };
      calls.push(call);
      return responder(sql, call.binds, calls.length - 1, opts) ?? {};
    },
  };
}

function callsMatching(conn, pattern) {
  return conn.calls.filter((c) => pattern.test(c.sql));
}

function oracleError(errorNum, message) {
  const err = new Error(message ?? `ORA-${String(errorNum).padStart(5, '0')}: falha`);
  err.errorNum = errorNum;
  return err;
}

const SETTINGS_ROWS = [{ PLSQL_DEBUG: 'TRUE', PLSQL_OPTIMIZE_LEVEL: 1 }];

function compileResponder(overrides = {}) {
  return (sql) => {
    if (/all_plsql_object_settings/i.test(sql)) {
      return { rows: overrides.settings ?? SETTINGS_ROWS };
    }
    if (/all_errors/i.test(sql)) {
      return { rows: overrides.errors ?? [] };
    }
    if (overrides.onDdl) return overrides.onDdl(sql);
    return {};
  };
}

// ---------------------------------------------------------------------------
// DDL por tipo (FR-9)
// ---------------------------------------------------------------------------
test('DDL de PROCEDURE usa COMPILE DEBUG PLSQL_OPTIMIZE_LEVEL = 1', () => {
  assert.strictEqual(
    debugCompileDdl('PROCEDURE', 'QC_DEBUG_TEST', 'DBG_POC_PROC'),
    'alter procedure "QC_DEBUG_TEST"."DBG_POC_PROC" compile debug plsql_optimize_level = 1',
  );
});

test('DDL de FUNCTION usa ALTER FUNCTION', () => {
  assert.strictEqual(
    debugCompileDdl('FUNCTION', 'QC_DEBUG_TEST', 'DBG_POC_FUNC'),
    'alter function "QC_DEBUG_TEST"."DBG_POC_FUNC" compile debug plsql_optimize_level = 1',
  );
});

test('DDL de PACKAGE (spec) usa COMPILE DEBUG', () => {
  assert.strictEqual(
    debugCompileDdl('PACKAGE', 'QC_DEBUG_TEST', 'PKG'),
    'alter package "QC_DEBUG_TEST"."PKG" compile debug plsql_optimize_level = 1',
  );
});

test('DDL de PACKAGE BODY usa COMPILE BODY PLSQL_DEBUG=TRUE (nunca BODY DEBUG)', () => {
  const ddl = debugCompileDdl('PACKAGE BODY', 'QC_DEBUG_TEST', 'PKG');
  assert.strictEqual(
    ddl,
    'alter package "QC_DEBUG_TEST"."PKG" compile body plsql_debug=true plsql_optimize_level = 1',
  );
  assert.ok(!/compile body debug/i.test(ddl));
});

test('tipo fora do debug v1 (TRIGGER/TYPE BODY) é recusado com E_DEBUG_WRAPPED', () => {
  for (const type of ['TRIGGER', 'TYPE', 'TYPE BODY', 'TABLE']) {
    assert.throws(
      () => debugCompileDdl(type, 'QC', 'X'),
      (e) => e.code === 'E_DEBUG_WRAPPED' && /TRIGGER|TYPE|TABLE|não/.test(e.message),
      `tipo ${type}`,
    );
  }
});

test('identificador inválido não é interpolado no DDL', () => {
  assert.throws(
    () => debugCompileDdl('PROCEDURE', 'QC', 'X"; drop table t; --'),
    (e) => e.code === 'E_DEBUG_WRAPPED',
  );
});

// ---------------------------------------------------------------------------
// compileForDebug (FR-9)
// ---------------------------------------------------------------------------
test('compileForDebug executa o DDL e confirma debug info em ALL_PLSQL_OBJECT_SETTINGS', async () => {
  const conn = fakeConn(compileResponder());
  const res = await compileForDebug(conn, {
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_PROC',
    type: 'PROCEDURE',
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.executed, true);
  assert.deepStrictEqual(res.errors, []);
  assert.deepStrictEqual(res.debugInfo, { plsqlDebug: 'TRUE', optimizeLevel: 1 });
  const ddlCalls = callsMatching(conn, /^alter /i);
  assert.strictEqual(ddlCalls.length, 1);
  assert.strictEqual(
    ddlCalls[0].sql,
    'alter procedure "QC_DEBUG_TEST"."DBG_POC_PROC" compile debug plsql_optimize_level = 1',
  );
  // A DDL por objeto não muda parâmetros de sessão (nada de ALTER SESSION).
  assert.strictEqual(callsMatching(conn, /alter session/i).length, 0);
});

test('compileForDebug de package body usa o DDL medido', async () => {
  const conn = fakeConn(compileResponder());
  const res = await compileForDebug(conn, {
    owner: 'QC_DEBUG_TEST',
    name: 'PKG',
    type: 'PACKAGE BODY',
  });
  assert.strictEqual(res.ok, true);
  assert.match(
    callsMatching(conn, /^alter /i)[0].sql,
    /compile body plsql_debug=true plsql_optimize_level = 1$/,
  );
});

test('compileForDebug devolve errors quando o DDL compila com erro (ORA-24344)', async () => {
  const conn = fakeConn(
    compileResponder({
      onDdl: () => {
        throw oracleError(24344, 'ORA-24344: success with compilation error');
      },
      errors: [
        { LINE: 7, POSITION: 3, TEXT: 'PLS-00201: identifier must be declared', TYPE: 'PROCEDURE', SEQUENCE: 1 },
      ],
    }),
  );
  const res = await compileForDebug(conn, {
    owner: 'QC',
    name: 'P',
    type: 'PROCEDURE',
  });
  assert.strictEqual(res.executed, true);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.errors.length, 1);
  assert.strictEqual(res.errors[0].line, 7);
  assert.match(res.error, /ORA-24344/);
});

test('compileForDebug mapeia ORA-04063 para E_DEBUG_NO_DEBUG_INFO', async () => {
  const conn = fakeConn(
    compileResponder({
      onDdl: () => {
        throw oracleError(4063, 'ORA-04063: PROCEDURE "QC"."P" has errors');
      },
    }),
  );
  const res = await compileForDebug(conn, { owner: 'QC', name: 'P', type: 'PROCEDURE' });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.executed, false);
  assert.strictEqual(res.code, 'E_DEBUG_NO_DEBUG_INFO');
  assert.match(res.error, /ORA-04063/);
});

test('compileForDebug de PACKAGE confirma debug info pelo body', async () => {
  const conn = fakeConn(
    compileResponder({
      settings: [
        { TYPE: 'PACKAGE', PLSQL_DEBUG: 'FALSE', PLSQL_OPTIMIZE_LEVEL: 2 },
        { TYPE: 'PACKAGE BODY', PLSQL_DEBUG: 'TRUE', PLSQL_OPTIMIZE_LEVEL: 1 },
      ],
    }),
  );
  const res = await compileForDebug(conn, { owner: 'QC', name: 'PKG', type: 'PACKAGE' });
  assert.deepStrictEqual(res.debugInfo, { plsqlDebug: 'TRUE', optimizeLevel: 1 });
});

test('compileForDebug tolera ALL_PLSQL_OBJECT_SETTINGS indisponível (debugInfo unknown)', async () => {
  const conn = fakeConn(
    compileResponder({
      settings: null,
    }),
  );
  const original = conn.execute;
  conn.execute = (sql, binds, opts) => {
    if (/all_plsql_object_settings/i.test(sql)) throw oracleError(942, 'ORA-00942: table or view does not exist');
    return original(sql, binds, opts);
  };
  const res = await compileForDebug(conn, { owner: 'QC', name: 'P', type: 'PROCEDURE' });
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.debugInfo, { plsqlDebug: 'unknown', optimizeLevel: null });
});

// ---------------------------------------------------------------------------
// transação aberta (B6/FR-12)
// ---------------------------------------------------------------------------
test('readTransactionOpen devolve open quando TADDR não é nulo', async () => {
  const conn = fakeConn(() => ({ rows: [{ TADDR: '0A1B' }] }));
  const res = await readTransactionOpen(conn, 42, 7, () => undefined);
  assert.deepStrictEqual(res, { available: true, open: true, taddr: '0A1B' });
  const q = callsMatching(conn, /taddr/i)[0];
  assert.match(q.sql, /from v\$session/i);
  assert.match(q.sql, /sid = :sid/i);
  assert.match(q.sql, /serial# = :serial/i);
  assert.deepStrictEqual(q.binds, { sid: 42, serial: 7 });
});

test('readTransactionOpen devolve open=false quando TADDR é nulo', async () => {
  const conn = fakeConn(() => ({ rows: [{ TADDR: null }] }));
  const res = await readTransactionOpen(conn, 1, 2);
  assert.deepStrictEqual(res, { available: true, open: false, taddr: null });
});

test('readTransactionOpen é best-effort: sem SELECT em V$SESSION não lança', async () => {
  const logs = [];
  const conn = fakeConn(() => {
    throw oracleError(942, 'ORA-00942: table or view does not exist');
  });
  const res = await readTransactionOpen(conn, 1, 2, (line) => logs.push(line));
  assert.deepStrictEqual(res, { available: false, open: null, taddr: null });
  assert.strictEqual(logs.length, 1);
  assert.match(logs[0], /\[debug\]/);
});

test('readTransactionOpen sem sid/serial não consulta e marca indisponível', async () => {
  const conn = fakeConn(() => ({ rows: [{ TADDR: 'AA' }] }));
  const res = await readTransactionOpen(conn, null, null);
  assert.deepStrictEqual(res, { available: false, open: null, taddr: null });
  assert.strictEqual(conn.calls.length, 0);
});

// ---------------------------------------------------------------------------
// parâmetros de sessão para compilar com debug info (FR-1/PRD-004)
// ---------------------------------------------------------------------------
const SESSION_SETTINGS_ROWS = [
  { NAME: 'plsql_debug', VALUE: 'FALSE' },
  { NAME: 'plsql_optimize_level', VALUE: '2' },
];

function settingsConn(overrides = {}) {
  const calls = [];
  return {
    calls,
    async execute(sql, binds, opts) {
      calls.push({ sql, binds, opts });
      if (/v\$parameter/i.test(sql)) {
        if (overrides.captureError) throw overrides.captureError;
        return { rows: overrides.rows ?? SESSION_SETTINGS_ROWS };
      }
      if (overrides.onRun) return overrides.onRun(sql);
      return {};
    },
  };
}

test('withDebugSessionSettings liga PLSQL_DEBUG/OPTIMIZE e restaura no finally', async () => {
  const conn = settingsConn();
  const result = await withDebugSessionSettings(conn, async () => {
    await conn.execute('create or replace procedure p is begin null; end;');
    return 'ok';
  });
  assert.strictEqual(result, 'ok');
  const sqls = conn.calls.map((c) => c.sql.toLowerCase());
  assert.match(sqls[0], /v\$parameter/);
  assert.ok(sqls.includes('alter session set plsql_debug = true'));
  assert.ok(sqls.includes('alter session set plsql_optimize_level = 1'));
  assert.ok(sqls.includes('alter session set plsql_debug = false'));
  assert.ok(sqls.includes('alter session set plsql_optimize_level = 2'));
  const setTrue = sqls.indexOf('alter session set plsql_debug = true');
  const restoreFalse = sqls.indexOf('alter session set plsql_debug = false');
  assert.ok(setTrue < restoreFalse, 'restore depois do compile');
});

test('withDebugSessionSettings restaura mesmo quando o compile lança', async () => {
  const conn = settingsConn();
  await assert.rejects(
    () =>
      withDebugSessionSettings(conn, async () => {
        throw new Error('ORA-24344');
      }),
    /ORA-24344/,
  );
  const sqls = conn.calls.map((c) => c.sql.toLowerCase());
  assert.ok(sqls.includes('alter session set plsql_debug = false'));
  assert.ok(sqls.includes('alter session set plsql_optimize_level = 2'));
});

test('withDebugSessionSettings não muta a sessão se não conseguir capturar', async () => {
  const conn = settingsConn({
    captureError: oracleError(942, 'ORA-00942: table or view does not exist'),
  });
  await assert.rejects(
    () => withDebugSessionSettings(conn, async () => 'nunca'),
    (e) => e.code === 'E_DEBUG_SESSION_SETTINGS',
  );
  assert.strictEqual(
    callsMatching(conn, /alter session/i).length,
    0,
    'nada de ALTER SESSION sem captura',
  );
});

test('withDebugSessionSettings valida valores capturados antes de interpolar', async () => {
  const conn = settingsConn({
    rows: [
      { NAME: 'plsql_debug', VALUE: 'TRUE; drop table t' },
      { NAME: 'plsql_optimize_level', VALUE: '2' },
    ],
  });
  await assert.rejects(
    () => withDebugSessionSettings(conn, async () => 'nunca'),
    (e) => e.code === 'E_DEBUG_SESSION_SETTINGS',
  );
  assert.strictEqual(callsMatching(conn, /alter session/i).length, 0);
});

// ---------------------------------------------------------------------------
// erros Oracle → pt-BR (FR-11)
// ---------------------------------------------------------------------------
test('ORA-01031 vira E_DEBUG_NO_PRIV com o GRANT sugerido', () => {
  const err = mapOracleDebugError(oracleError(1031, 'ORA-01031: insufficient privileges'));
  assert.strictEqual(err.code, 'E_DEBUG_NO_PRIV');
  assert.match(err.message, /GRANT DEBUG CONNECT SESSION/);
  assert.match(err.message, /ORA-01031/);
});

test('ORA-30677 vira E_DEBUG_ALREADY_DEBUG com "já em debug"', () => {
  const err = mapOracleDebugError(oracleError(30677, 'ORA-30677: session is already in debug mode'));
  assert.strictEqual(err.code, 'E_DEBUG_ALREADY_DEBUG');
  assert.match(err.message, /já (está )?em debug/i);
});

test('ORA-04063 e ORA-06508 viram E_DEBUG_NO_DEBUG_INFO', () => {
  for (const num of [4063, 6508]) {
    const err = mapOracleDebugError(oracleError(num));
    assert.strictEqual(err.code, 'E_DEBUG_NO_DEBUG_INFO', `ORA-${num}`);
    assert.match(err.message, /debug info|inválid/i);
  }
});

test('erro Oracle desconhecido preserva o código ORA', () => {
  const err = mapOracleDebugError(oracleError(904, 'ORA-00904: invalid identifier'));
  assert.strictEqual(err.code, 'E_DEBUG_ORACLE');
  assert.match(err.message, /ORA-00904/);
});

test('erro não-Oracle não é mapeado', () => {
  assert.strictEqual(mapOracleDebugError(new Error('boom')), null);
  assert.strictEqual(mapOracleDebugError(null), null);
});

// ---------------------------------------------------------------------------
// dependências do alvo (PRD-007: Step Into em outro objeto)
// ---------------------------------------------------------------------------

test('findDebugDependencies segue deps do mesmo schema, mapeia package body e ignora SYS', async () => {
  const conn = fakeConn((sql, binds) => {
    if (/from all_dependencies/i.test(sql)) {
      if (binds.name === 'PARENT') {
        return {
          rows: [
            { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'CHILD', REFERENCED_TYPE: 'PROCEDURE' },
            { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'CHILD', REFERENCED_TYPE: 'PROCEDURE' },
            { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'PKG', REFERENCED_TYPE: 'PACKAGE' },
            { REFERENCED_OWNER: 'SYS', REFERENCED_NAME: 'STANDARD', REFERENCED_TYPE: 'PACKAGE' },
          ],
        };
      }
      if (binds.name === 'CHILD') {
        return {
          rows: [
            { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'GRANDCHILD', REFERENCED_TYPE: 'FUNCTION' },
          ],
        };
      }
      return { rows: [] };
    }
    if (/from all_objects/i.test(sql)) {
      return { rows: binds.name === 'PKG' ? [{ FOUND: 1 }] : [] };
    }
    return {};
  });
  const deps = await findDebugDependencies(conn, {
    owner: 'QC',
    name: 'PARENT',
    type: 'PROCEDURE',
  });
  assert.deepStrictEqual(
    deps.map((dep) => `${dep.owner}.${dep.name}:${dep.type}`),
    ['QC.CHILD:PROCEDURE', 'QC.PKG:PACKAGE BODY', 'QC.GRANDCHILD:FUNCTION'],
  );
});

test('compileDependenciesForDebug compila só quem não tem debug info e não toca em SYS', async () => {
  const settings = new Map([
    ['CHILD', { debug: 'FALSE', optimize: 2 }],
    ['GRANDCHILD', { debug: 'TRUE', optimize: 1 }],
  ]);
  const conn = fakeConn((sql, binds) => {
    if (/from all_dependencies/i.test(sql)) {
      return {
        rows:
          binds.name === 'PARENT'
            ? [
                { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'CHILD', REFERENCED_TYPE: 'PROCEDURE' },
                { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'GRANDCHILD', REFERENCED_TYPE: 'FUNCTION' },
                { REFERENCED_OWNER: 'SYS', REFERENCED_NAME: 'STANDARD', REFERENCED_TYPE: 'PACKAGE' },
              ]
            : [],
      };
    }
    if (/from all_plsql_object_settings/i.test(sql)) {
      const row = settings.get(binds.name);
      return {
        rows: row
          ? [{ PLSQL_DEBUG: row.debug, PLSQL_OPTIMIZE_LEVEL: row.optimize }]
          : [],
      };
    }
    if (/from all_errors/i.test(sql)) return { rows: [] };
    if (/^alter /i.test(sql)) {
      const name = binds?.name ?? String(sql).match(/"([^"]+)"\s+compile/i)?.[1];
      if (name) settings.set(name, { debug: 'TRUE', optimize: 1 });
      return {};
    }
    return {};
  });
  const res = await compileDependenciesForDebug(conn, {
    owner: 'QC',
    name: 'PARENT',
    type: 'PROCEDURE',
  });
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.compiled.map((dep) => dep.name), ['CHILD']);
  assert.deepStrictEqual(res.skipped.map((dep) => dep.name), ['GRANDCHILD']);
  assert.deepStrictEqual(res.failed, []);
  const ddl = callsMatching(conn, /^alter /i);
  assert.strictEqual(ddl.length, 1);
  assert.match(ddl[0].sql, /"QC"\."CHILD" compile debug/);
  assert.ok(!ddl.some((call) => /"SYS"|"STANDARD"/i.test(call.sql)));
});

test('compileDependenciesForDebug registra falha sem abortar as demais dependências', async () => {
  const compiled = new Set();
  const conn = fakeConn((sql, binds) => {
    if (/from all_dependencies/i.test(sql)) {
      return {
        rows:
          binds.name === 'PARENT'
            ? [
                { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'BROKEN', REFERENCED_TYPE: 'PROCEDURE' },
                { REFERENCED_OWNER: 'QC', REFERENCED_NAME: 'OK', REFERENCED_TYPE: 'PROCEDURE' },
              ]
            : [],
      };
    }
    if (/from all_plsql_object_settings/i.test(sql)) {
      return {
        rows: [
          {
            PLSQL_DEBUG: compiled.has(binds.name) ? 'TRUE' : 'FALSE',
            PLSQL_OPTIMIZE_LEVEL: compiled.has(binds.name) ? 1 : 2,
          },
        ],
      };
    }
    if (/from all_errors/i.test(sql)) {
      return {
        rows:
          binds.name === 'BROKEN'
            ? [{ LINE: 1, POSITION: 1, TEXT: 'PLS-00201: identifier must be declared', TYPE: 'PROCEDURE', SEQUENCE: 1 }]
            : [],
      };
    }
    if (/^alter /i.test(sql)) {
      const name = String(sql).match(/"([^"]+)"\s+compile/i)?.[1];
      if (name) compiled.add(name);
      return {};
    }
    return {};
  });
  const res = await compileDependenciesForDebug(conn, {
    owner: 'QC',
    name: 'PARENT',
    type: 'PROCEDURE',
  });
  assert.strictEqual(res.ok, false);
  assert.deepStrictEqual(res.failed.map((item) => item.dependency.name), ['BROKEN']);
  assert.match(res.failed[0].message, /PLS-00201/);
});

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------
(async () => {
  let passed = 0;
  const failures = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      failures.push(`${name}: ${e && e.message ? e.message : e}`);
    }
  }
  if (failures.length) {
    console.error(`${failures.length} failed, ${passed} passed`);
    for (const f of failures) console.error(`- ${f}`);
    process.exit(1);
  }
  console.log(`${passed} passed`);
})();
