/** Testes de paramDescriptors (B7/FR-7) e preflight (R1/FR-13).
 *  Rodar via: npm run test:params (compila electron/debug em .tmp/debugparams).
 *  Sem banco: a conexão fake roteiriza por SQL e devolve rows/outBinds. */
'use strict';

const assert = require('assert');
const oracledb = require('oracledb');

const { paramDescriptors } = require('../../.tmp/debugparams/params.js');
const { preflight } = require('../../.tmp/debugparams/preflight.js');

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------
const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

function fakeConn(responder = () => ({ rows: [] })) {
  const calls = [];
  return {
    calls,
    async execute(sql, binds, opts) {
      const call = { sql, binds: binds || {}, opts };
      calls.push(call);
      return responder(sql, call.binds, calls.length - 1, opts) ?? { rows: [] };
    },
  };
}

function callsMatching(conn, pattern) {
  return conn.calls.filter((c) => pattern.test(c.sql));
}

// ---------------------------------------------------------------------------
// params — lista de subprogramas (ALL_PROCEDURES)
// ---------------------------------------------------------------------------
test('package lista subprogramas com parâmetros numa única consulta a ALL_ARGUMENTS', async () => {
  const conn = fakeConn((sql) => {
    if (/all_procedures/i.test(sql)) {
      return {
        rows: [
          { PROCEDURE_NAME: 'P1', SUBPROGRAM_ID: 10, OVERLOAD: null },
          { PROCEDURE_NAME: 'P2', SUBPROGRAM_ID: 20, OVERLOAD: '1' },
        ],
      };
    }
    return {
      rows: [
        {
          OBJECT_NAME: 'P1', SUBPROGRAM_ID: 99, POSITION: 1, ARGUMENT_NAME: 'P_A',
          DATA_TYPE: 'NUMBER', IN_OUT: 'IN', OVERLOAD: null,
        },
        /* Cópia spec × body do mesmo subprograma: o fallback não pode duplicar. */
        {
          OBJECT_NAME: 'P1', SUBPROGRAM_ID: 100, POSITION: 1, ARGUMENT_NAME: 'P_A',
          DATA_TYPE: 'NUMBER', IN_OUT: 'IN', OVERLOAD: null,
        },
        {
          OBJECT_NAME: 'P2', SUBPROGRAM_ID: 20, POSITION: 1, ARGUMENT_NAME: 'P_B',
          DATA_TYPE: 'VARCHAR2', CHAR_LENGTH: 30, IN_OUT: 'OUT', OVERLOAD: '1',
        },
      ],
    };
  });
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST',
    name: 'PKG',
    type: 'PACKAGE',
  });
  assert.strictEqual(payload.kind, 'subprograms');
  assert.strictEqual(payload.subprograms.length, 2);
  assert.strictEqual(payload.subprograms[0].name, 'P1');
  assert.strictEqual(payload.subprograms[0].subprogramId, 10);
  assert.strictEqual(payload.subprograms[0].overload, null);
  assert.deepStrictEqual(payload.subprograms[0].parameters.map((p) => p.name), ['P_A']);
  assert.strictEqual(payload.subprograms[0].parameters[0].dataType, 'NUMBER');
  assert.strictEqual(payload.subprograms[1].name, 'P2');
  assert.deepStrictEqual(payload.subprograms[1].parameters.map((p) => p.name), ['P_B']);
  assert.strictEqual(payload.subprograms[1].parameters[0].mode, 'OUT');
  assert.strictEqual(conn.calls.length, 2);
  assert.match(conn.calls[0].sql, /all_procedures/i);
  assert.match(conn.calls[0].sql, /procedure_name is not null/);
  assert.strictEqual(conn.calls[0].binds.owner, 'QC_DEBUG_TEST');
  assert.strictEqual(conn.calls[0].binds.name, 'PKG');
  assert.match(conn.calls[1].sql, /all_arguments/i);
  assert.match(conn.calls[1].sql, /package_name = :pkg/);
  assert.match(conn.calls[1].sql, /data_level = 0/);
  assert.ok(!/package_name is null/i.test(conn.calls[1].sql));
  assert.strictEqual(conn.calls[1].binds.pkg, 'PKG');
});

test('ALL_ARGUMENTS usa DEFAULT_VALUE, nunca DATA_DEFAULT', async () => {
  const scenarios = [
    {
      label: 'lista de package',
      input: { owner: 'QC_DEBUG_TEST', name: 'PKG', type: 'PACKAGE' },
      responder: (sql) =>
        /all_procedures/i.test(sql)
          ? { rows: [{ PROCEDURE_NAME: 'P1', SUBPROGRAM_ID: 1, OVERLOAD: null }] }
          : { rows: [{ OBJECT_NAME: 'P1', SUBPROGRAM_ID: 1, POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'NUMBER', DEFAULT_VALUE: '7' }] },
    },
    {
      label: 'subprograma de package',
      input: { owner: 'QC_DEBUG_TEST', name: 'PKG', type: 'PACKAGE', subprogram: 'P1' },
      responder: () => ({ rows: [{ SUBPROGRAM_ID: 1, POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'NUMBER', DEFAULT_VALUE: '7' }] }),
    },
    {
      label: 'standalone',
      input: { owner: 'QC_DEBUG_TEST', name: 'PRC', type: 'PROCEDURE' },
      responder: () => ({ rows: [{ POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'NUMBER', DEFAULT_VALUE: '7' }] }),
    },
  ];

  for (const scenario of scenarios) {
    const conn = fakeConn(scenario.responder);
    await paramDescriptors(conn, scenario.input);
    const sql = callsMatching(conn, /all_arguments/i)[0]?.sql ?? '';
    assert.match(sql, /default_value/i, scenario.label);
    assert.doesNotMatch(sql, /data_default/i, scenario.label);
  }
});

test('package mantém a lista quando ALL_ARGUMENTS falha (parametersUnavailable)', async () => {
  const conn = fakeConn((sql) => {
    if (/all_procedures/i.test(sql)) {
      return { rows: [{ PROCEDURE_NAME: 'P1', SUBPROGRAM_ID: 1, OVERLOAD: null }] };
    }
    throw Object.assign(new Error('ORA-00942: table or view does not exist'), {
      errorNum: 942,
    });
  });
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST',
    name: 'PKG',
    type: 'PACKAGE',
  });
  assert.strictEqual(payload.kind, 'subprograms');
  assert.strictEqual(payload.subprograms.length, 1);
  assert.deepStrictEqual(payload.subprograms[0].parameters, []);
  assert.strictEqual(payload.parametersUnavailable, true);
});

// ---------------------------------------------------------------------------
// params — parâmetros de package (B7)
// ---------------------------------------------------------------------------
test('package com subprograma filtra package_name exato e agrupa overloads', async () => {
  const conn = fakeConn(() => ({
    rows: [
      { SUBPROGRAM_ID: 1, POSITION: 0, ARGUMENT_NAME: null, DATA_TYPE: 'NUMBER', OVERLOAD: '1' },
      {
        SUBPROGRAM_ID: 1, POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'NUMBER',
        DATA_PRECISION: 10, DATA_SCALE: 2, IN_OUT: 'IN', OVERLOAD: '1', DEFAULT_VALUE: null,
      },
      {
        SUBPROGRAM_ID: 1, POSITION: 2, ARGUMENT_NAME: 'P_B', DATA_TYPE: 'VARCHAR2',
        CHAR_LENGTH: 30, IN_OUT: 'IN/OUT', OVERLOAD: '1', DEFAULT_VALUE: "'x'",
      },
      {
        SUBPROGRAM_ID: 2, POSITION: 1, ARGUMENT_NAME: 'P_C', DATA_TYPE: 'DATE',
        IN_OUT: 'OUT', OVERLOAD: '2', DEFAULT_VALUE: null,
      },
    ],
  }));
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST',
    name: 'PKG',
    type: 'PACKAGE',
    subprogram: 'DO_IT',
    overload: '2',
  });
  const sql = conn.calls[0].sql;
  assert.match(sql, /all_arguments/i);
  assert.match(sql, /package_name = :pkg/);
  assert.match(sql, /object_name = :sub/);
  assert.match(sql, /data_level = 0/);
  assert.ok(!/package_name is null or/i.test(sql), 'package nunca usa "or null"');
  assert.strictEqual(conn.calls[0].binds.pkg, 'PKG');
  assert.strictEqual(conn.calls[0].binds.sub, 'DO_IT');
  assert.strictEqual(conn.calls[0].binds.owner, 'QC_DEBUG_TEST');
  assert.strictEqual(payload.kind, 'parameters');
  assert.strictEqual(payload.subprogram, 'DO_IT');
  assert.deepStrictEqual(payload.overloads, [
    { subprogramId: 1, overload: '1' },
    { subprogramId: 2, overload: '2' },
  ]);
  assert.strictEqual(payload.parameters.length, 1);
  assert.strictEqual(payload.parameters[0].name, 'P_C');
  assert.strictEqual(payload.parameters[0].mode, 'OUT');
});

test('function devolve returnType da posição 0 para o Start (PRD-004)', async () => {
  const conn = fakeConn(() => ({
    rows: [
      { POSITION: 0, ARGUMENT_NAME: null, DATA_TYPE: 'NUMBER' },
      {
        POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'VARCHAR2',
        CHAR_LENGTH: 20, IN_OUT: 'IN',
      },
    ],
  }));
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST', name: 'DBG_POC_FUNC', type: 'FUNCTION',
  });
  assert.strictEqual(payload.kind, 'parameters');
  assert.strictEqual(payload.returnType, 'NUMBER');
  assert.strictEqual(payload.parameters.length, 1);
  assert.strictEqual(payload.parameters[0].name, 'P_A');
});

test('parâmetros deduplicam cópias spec×body do mesmo overload', async () => {
  const conn = fakeConn(() => ({
    rows: [
      { SUBPROGRAM_ID: 1, POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'NUMBER', IN_OUT: 'IN' },
      { SUBPROGRAM_ID: 2, POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'NUMBER', IN_OUT: 'IN' },
      { SUBPROGRAM_ID: 2, POSITION: 2, ARGUMENT_NAME: 'P_B', DATA_TYPE: 'VARCHAR2', CHAR_LENGTH: 10, IN_OUT: 'OUT' },
    ],
  }));
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST', name: 'PKG', type: 'PACKAGE', subprogram: 'PRC',
  });
  assert.strictEqual(payload.kind, 'parameters');
  assert.strictEqual(payload.overloads.length, 1);
  assert.deepStrictEqual(payload.parameters.map((p) => p.name), ['P_A', 'P_B']);
});

test('parâmetros normalizam tipo/modo, default e exclusão do retorno', async () => {
  const conn = fakeConn(() => ({
    rows: [
      { SUBPROGRAM_ID: 1, POSITION: 0, ARGUMENT_NAME: null, DATA_TYPE: 'NUMBER' },
      {
        SUBPROGRAM_ID: 1, POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'NUMBER',
        DATA_PRECISION: 10, DATA_SCALE: 2, IN_OUT: 'IN/OUT', DEFAULT_VALUE: '42',
      },
      {
        SUBPROGRAM_ID: 1, POSITION: 2, ARGUMENT_NAME: 'P_B', DATA_TYPE: 'VARCHAR2',
        CHAR_LENGTH: 30, IN_OUT: 'IN', DEFAULT_VALUE: null,
      },
    ],
  }));
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST', name: 'DO_IT', type: 'PROCEDURE',
  });
  assert.strictEqual(payload.parameters.length, 2);
  assert.deepStrictEqual(payload.parameters[0], {
    name: 'P_A',
    dataType: 'NUMBER(10,2)',
    mode: 'IN OUT',
    position: 1,
    default: '42',
    supported: true,
  });
  assert.deepStrictEqual(payload.parameters[1], {
    name: 'P_B',
    dataType: 'VARCHAR2(30)',
    mode: 'IN',
    position: 2,
    default: null,
    supported: true,
  });
});

// ---------------------------------------------------------------------------
// params — standalone (package_name is null)
// ---------------------------------------------------------------------------
test('standalone usa package_name is null e object_name = :name', async () => {
  const conn = fakeConn(() => ({
    rows: [
      { POSITION: 1, ARGUMENT_NAME: 'P_A', DATA_TYPE: 'VARCHAR2', CHAR_LENGTH: 50, IN_OUT: 'IN' },
    ],
  }));
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST', name: 'DBG_POC_PROC', type: 'PROCEDURE',
  });
  const sql = conn.calls[0].sql;
  assert.match(sql, /package_name is null/i);
  assert.match(sql, /object_name = :name/);
  assert.ok(!/object_name = :sub/i.test(sql));
  assert.strictEqual(conn.calls[0].binds.name, 'DBG_POC_PROC');
  assert.strictEqual(payload.kind, 'parameters');
  assert.strictEqual(payload.parameters[0].dataType, 'VARCHAR2(50)');
});

test('subprograma de package sem argumentos devolve parameters vazio', async () => {
  const conn = fakeConn(() => ({ rows: [] }));
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST', name: 'PKG', type: 'PACKAGE', subprogram: 'NO_ARGS',
  });
  assert.strictEqual(payload.kind, 'parameters');
  assert.strictEqual(payload.subprogram, 'NO_ARGS');
  assert.deepStrictEqual(payload.overloads, []);
  assert.deepStrictEqual(payload.parameters, []);
});

// ---------------------------------------------------------------------------
// params — matriz P5 (tipos não suportados)
// ---------------------------------------------------------------------------
test('marca RECORD/%ROWTYPE, coleções e REF CURSOR como não suportados', async () => {
  const conn = fakeConn(() => ({
    rows: [
      {
        POSITION: 1, ARGUMENT_NAME: 'R', DATA_TYPE: 'PL/SQL RECORD',
        TYPE_OWNER: 'QC_DEBUG_TEST', TYPE_NAME: 'EMP',
      },
      {
        POSITION: 2, ARGUMENT_NAME: 'T', DATA_TYPE: 'PL/SQL TABLE',
        TYPE_SUBNAME: 'NUM_TAB',
      },
      {
        POSITION: 3, ARGUMENT_NAME: 'C', DATA_TYPE: 'REF CURSOR',
      },
      {
        POSITION: 4, ARGUMENT_NAME: 'V', DATA_TYPE: 'VARRAY', TYPE_SUBNAME: 'VC_TAB',
      },
    ],
  }));
  const payload = await paramDescriptors(conn, {
    owner: 'QC_DEBUG_TEST', name: 'DBG_POC_PROC', type: 'PROCEDURE',
  });
  const byName = Object.fromEntries(payload.parameters.map((p) => [p.name, p]));
  assert.strictEqual(byName.R.dataType, 'EMP%ROWTYPE');
  assert.strictEqual(byName.R.supported, false);
  assert.match(byName.R.unsupportedReason, /%ROWTYPE/);
  assert.strictEqual(byName.T.supported, false);
  assert.match(byName.T.unsupportedReason, /coleç/i);
  assert.strictEqual(byName.C.dataType, 'SYS_REFCURSOR');
  assert.strictEqual(byName.C.supported, false);
  assert.match(byName.C.unsupportedReason, /REF CURSOR/);
  assert.strictEqual(byName.V.supported, false);
});

// ---------------------------------------------------------------------------
// preflight
// ---------------------------------------------------------------------------
function probeOk(extra = {}) {
  return (sql) => {
    if (/probe_version/i.test(sql)) return { outBinds: { out_major: 2, out_minor: 5 } };
    if (/session_privs/i.test(sql)) return { rows: [{ PRIVILEGE: 'DEBUG CONNECT SESSION' }] };
    if (/all_plsql_object_settings/i.test(sql)) {
      return { rows: [{ PLSQL_DEBUG: 'TRUE', PLSQL_OPTIMIZE_LEVEL: 1 }] };
    }
    return extra(sql) ?? { rows: [] };
  };
}

test('preflight sem Probe retorna E_DEBUG_PROBE_MISSING com @pbload', async () => {
  const conn = fakeConn((sql) => {
    if (/probe_version/i.test(sql)) {
      const e = new Error('ORA-06550: PLS-00201: identifier SYS.DBMS_DEBUG must be declared');
      e.errorNum = 6550;
      throw e;
    }
    return { rows: [] };
  });
  const res = await preflight(conn, { owner: 'QC', name: 'P', type: 'PROCEDURE' });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'E_DEBUG_PROBE_MISSING');
  assert.match(res.message, /pbload/i);
  assert.strictEqual(callsMatching(conn, /session_privs/i).length, 0);
});

test('preflight com privilégio habilitado e debug info ligado', async () => {
  const conn = fakeConn(probeOk());
  const res = await preflight(conn, { owner: 'QC', name: 'P', type: 'PROCEDURE' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.canCompile, true);
  assert.strictEqual(res.debugInfo, 'yes');
  assert.strictEqual(res.optimizeLevel, 1);
  assert.deepStrictEqual(res.probe, { major: 2, minor: 5, version: '2.5' });
  assert.strictEqual(callsMatching(conn, /dbms_debug\.initialize/i).length, 0);
  assert.strictEqual(conn.calls[1].opts.outFormat, oracledb.OUT_FORMAT_OBJECT);
});

test('preflight sem SESSION_PRIVS tenta INITIALIZE e faz DEBUG_OFF', async () => {
  const conn = fakeConn((sql) => {
    if (/probe_version/i.test(sql)) return { outBinds: { out_major: 2, out_minor: 5 } };
    if (/session_privs|user_sys_privs/i.test(sql)) return { rows: [] };
    if (/dbms_debug\.initialize/i.test(sql)) return { outBinds: { out_id: 'dbg-id' } };
    if (/all_plsql_object_settings/i.test(sql)) return { rows: [] };
    return { rows: [] };
  });
  const res = await preflight(conn, { owner: 'QC', name: 'PKG', type: 'PACKAGE' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.debugInfo, 'unknown');
  const init = callsMatching(conn, /dbms_debug\.initialize/i);
  const off = callsMatching(conn, /dbms_debug\.debug_off/i);
  assert.strictEqual(init.length, 1);
  assert.strictEqual(off.length, 1);
  assert.ok(conn.calls.indexOf(init[0]) < conn.calls.indexOf(off[0]));
});

test('preflight sem privilégio retorna E_DEBUG_NO_PRIV com o GRANT', async () => {
  const conn = fakeConn((sql) => {
    if (/probe_version/i.test(sql)) return { outBinds: { out_major: 2, out_minor: 5 } };
    if (/session_privs|user_sys_privs/i.test(sql)) return { rows: [] };
    if (/dbms_debug\.initialize/i.test(sql)) {
      const e = new Error('ORA-01031: insufficient privileges');
      e.errorNum = 1031;
      throw e;
    }
    return { rows: [] };
  });
  const res = await preflight(conn, { owner: 'QC', name: 'P', type: 'PROCEDURE' });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'E_DEBUG_NO_PRIV');
  assert.match(res.message, /GRANT DEBUG CONNECT SESSION TO/i);
});

test('preflight tolera ORA-00942 em ALL_PLSQL_OBJECT_SETTINGS', async () => {
  const conn = fakeConn((sql) => {
    if (/probe_version/i.test(sql)) return { outBinds: { out_major: 2, out_minor: 5 } };
    if (/session_privs/i.test(sql)) return { rows: [{ PRIVILEGE: 'DEBUG CONNECT SESSION' }] };
    if (/all_plsql_object_settings/i.test(sql)) {
      const e = new Error('ORA-00942: table or view does not exist');
      e.errorNum = 942;
      throw e;
    }
    return { rows: [] };
  });
  const res = await preflight(conn, { owner: 'QC', name: 'P', type: 'PROCEDURE' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.debugInfo, 'unknown');
});

test('preflight mapeia PLSQL_DEBUG=FALSE e tipo não compilável', async () => {
  const conn = fakeConn((sql) => {
    if (/probe_version/i.test(sql)) return { outBinds: { out_major: 2, out_minor: 5 } };
    if (/session_privs/i.test(sql)) return { rows: [{ PRIVILEGE: 'DEBUG CONNECT SESSION' }] };
    if (/all_plsql_object_settings/i.test(sql)) {
      return { rows: [{ PLSQL_DEBUG: 'FALSE', PLSQL_OPTIMIZE_LEVEL: 2 }] };
    }
    return { rows: [] };
  });
  const res = await preflight(conn, { owner: 'QC', name: 'TRG', type: 'TRIGGER' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.canCompile, false);
  assert.strictEqual(res.debugInfo, 'no');
  assert.strictEqual(res.optimizeLevel, 2);
});

test('preflight de PACKAGE prioriza a linha do PACKAGE BODY', async () => {
  const conn = fakeConn((sql) => {
    if (/probe_version/i.test(sql)) return { outBinds: { out_major: 2, out_minor: 5 } };
    if (/session_privs/i.test(sql)) return { rows: [{ PRIVILEGE: 'DEBUG CONNECT SESSION' }] };
    if (/all_plsql_object_settings/i.test(sql)) {
      return {
        rows: [
          { TYPE: 'PACKAGE', PLSQL_DEBUG: 'TRUE', PLSQL_OPTIMIZE_LEVEL: 2 },
          { TYPE: 'PACKAGE BODY', PLSQL_DEBUG: 'FALSE', PLSQL_OPTIMIZE_LEVEL: 1 },
        ],
      };
    }
    return { rows: [] };
  });
  const res = await preflight(conn, { owner: 'QC', name: 'PKG', type: 'PACKAGE' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.debugInfo, 'no');
  assert.strictEqual(res.optimizeLevel, 1);
  const sql = callsMatching(conn, /all_plsql_object_settings/i)[0].sql;
  assert.match(sql, /package body/i);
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
