/** Testes do cliente DBMS_DEBUG puro (PRD-002, Etapa 1 / FR-1).
 *  Rodar via: npm run test:debug-client (compila electron/debug em .tmp/debugclient).
 *  Sem banco: a conexão fake registra SQL/binds e devolve outBinds roteirizados. */
'use strict';

const assert = require('assert');
const oracledb = require('oracledb');

const shared = require('../../.tmp/debugclient/shared.js');
const { DebugClient } = require('../../.tmp/debugclient/debugClient.js');

const {
  DEBUG_INFO_DEFAULT,
  DEBUG_INFO_OER,
  DEBUG_NAMESPACE,
  DEBUG_BREAKFLAGS,
  DEBUG_TIMEOUT_BEHAVIOUR,
  DEBUG_REASONS,
  DEBUG_ERRORS,
  DEBUG_BREAKPOINT_STATUS,
  isValidOracleIdentifier,
  quoteOracleIdentifier,
  reasonName,
  errorName,
  breakpointStatusName,
  sqlcodeForOer,
  runInfoOutBinds,
  runInfoInBinds,
  runInfoOutAssignments,
  runInfoInAssignments,
  runInfoFromOut,
} = shared;

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------
const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

function fakeConn(responder = () => ({ outBinds: {} })) {
  const calls = [];
  return {
    calls,
    async execute(sql, binds) {
      calls.push({ sql, binds: binds || {} });
      return responder(sql, binds, calls.length - 1);
    },
  };
}

const RUN_INFO = {
  line: 11,
  terminated: 0,
  breakpoint: 1,
  stackDepth: 2,
  interpreterDepth: 1,
  reason: 3,
  oer: null,
  program: {
    namespace: 1,
    name: 'DBG_POC_PROC',
    owner: 'QC_DEBUG_TEST',
    dblink: null,
    line: 11,
    libunittype: 1,
    entrypoint: null,
  },
};

function outBinds(overrides = {}) {
  return {
    out_ret: 0,
    out_line: 11,
    out_terminated: 0,
    out_breakpoint: 1,
    out_stackdepth: 2,
    out_interp: 1,
    out_reason: 3,
    out_oer: null,
    out_p_ns: 1,
    out_p_name: 'DBG_POC_PROC',
    out_p_owner: 'QC_DEBUG_TEST',
    out_p_dblink: null,
    out_p_line: 11,
    out_p_libunit: 1,
    out_p_entry: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// constantes e utilidades (B2/B3)
// ---------------------------------------------------------------------------
test('máscaras 14/46 e constantes do Probe', () => {
  assert.strictEqual(DEBUG_INFO_DEFAULT, 14);
  assert.strictEqual(DEBUG_INFO_OER, 46);
  assert.deepStrictEqual(DEBUG_NAMESPACE, {
    pkgspecOrToplevel: 1,
    pkgBody: 2,
    trigger: 3,
    none: 255,
  });
  assert.deepStrictEqual(DEBUG_BREAKFLAGS, {
    exception: 2,
    anyCall: 12,
    return: 16,
    nextLine: 32,
    /* Step Out (break_any_return): retorna do entrypoint atual ao chamador. */
    breakAnyReturn: 512,
    abortExecution: 8192,
  });
  assert.deepStrictEqual(DEBUG_TIMEOUT_BEHAVIOUR, {
    retry: 0,
    continue: 1,
    nodebug: 2,
    abort: 3,
  });
  assert.strictEqual(DEBUG_REASONS[3], 'reason_breakpoint');
  assert.strictEqual(DEBUG_ERRORS[31], 'error_timeout');
  assert.strictEqual(DEBUG_BREAKPOINT_STATUS[1], 'active');
});

test('nomes de reason/error/status e sqlcode do OER', () => {
  assert.strictEqual(reasonName(25), 'reason_knl_exit');
  assert.strictEqual(reasonName(99), 'reason_99');
  assert.strictEqual(reasonName(null), null);
  assert.strictEqual(errorName(32), 'error_nullvalue');
  assert.strictEqual(errorName(99), 'error_99');
  assert.strictEqual(breakpointStatusName(4), 'disabled');
  assert.strictEqual(breakpointStatusName(9), 'status_9');
  assert.strictEqual(sqlcodeForOer(1403), 100);
  assert.strictEqual(sqlcodeForOer(6510), 1);
  assert.strictEqual(sqlcodeForOer(1234), -1234);
  assert.strictEqual(sqlcodeForOer(null), null);
});

test('valida identificador Oracle simples e citado', () => {
  assert.strictEqual(isValidOracleIdentifier('DBG_POC_PROC'), true);
  assert.strictEqual(isValidOracleIdentifier('A$B#1'), true);
  assert.strictEqual(isValidOracleIdentifier('a'.repeat(128)), true);
  assert.strictEqual(isValidOracleIdentifier('a'.repeat(129)), false);
  assert.strictEqual(isValidOracleIdentifier('"nome com espaço"'), true);
  assert.strictEqual(isValidOracleIdentifier('"A""B"'), true);
  assert.strictEqual(isValidOracleIdentifier('1BAD'), false);
  assert.strictEqual(isValidOracleIdentifier('A-B'), false);
  assert.strictEqual(isValidOracleIdentifier('A B'), false);
  assert.strictEqual(isValidOracleIdentifier(''), false);
  assert.strictEqual(isValidOracleIdentifier(null), false);
});

test('cita identificador com escape de aspas duplas', () => {
  assert.strictEqual(quoteOracleIdentifier('DBG_POC_PROC'), '"DBG_POC_PROC"');
  assert.strictEqual(quoteOracleIdentifier('A"B'), '"A""B"');
  assert.throws(() => quoteOracleIdentifier(''), /identificador/i);
});

// ---------------------------------------------------------------------------
// run_info serializado (B2)
// ---------------------------------------------------------------------------
test('runInfoOutBinds declara todos os OUT com tipos do driver', () => {
  const b = runInfoOutBinds();
  for (const key of [
    'out_ret', 'out_line', 'out_terminated', 'out_breakpoint', 'out_stackdepth',
    'out_interp', 'out_reason', 'out_oer', 'out_p_ns', 'out_p_name', 'out_p_owner',
    'out_p_dblink', 'out_p_line', 'out_p_libunit', 'out_p_entry',
  ]) {
    assert.ok(b[key], `bind ausente: ${key}`);
    assert.strictEqual(b[key].dir, oracledb.BIND_OUT, `${key} deve ser BIND_OUT`);
  }
  assert.strictEqual(b.out_line.type, oracledb.NUMBER);
  assert.strictEqual(b.out_p_name.type, oracledb.STRING);
  assert.strictEqual(b.out_p_name.maxSize, 128);
  assert.strictEqual(b.out_p_entry.maxSize, 512);
});

test('runInfoInBinds reconstrói o record a partir dos campos', () => {
  const b = runInfoInBinds(RUN_INFO);
  assert.strictEqual(b.in_line.val, 11);
  assert.strictEqual(b.in_terminated.val, 0);
  assert.strictEqual(b.in_breakpoint.val, 1);
  assert.strictEqual(b.in_stackdepth.val, 2);
  assert.strictEqual(b.in_interp.val, 1);
  assert.strictEqual(b.in_reason.val, 3);
  assert.strictEqual(b.in_oer.val, null);
  assert.strictEqual(b.in_p_ns.val, 1);
  assert.strictEqual(b.in_p_name.val, 'DBG_POC_PROC');
  assert.strictEqual(b.in_p_name.maxSize, 512);
  assert.strictEqual(b.in_p_owner.val, 'QC_DEBUG_TEST');
  assert.strictEqual(b.in_p_dblink.val, null);
  assert.strictEqual(b.in_p_line.val, 11);
  assert.strictEqual(b.in_p_libunit.val, 1);
  assert.strictEqual(b.in_p_entry.val, null);
});

test('atribuições PL/SQL do run_info cobrem entrada e saída', () => {
  const out = runInfoOutAssignments();
  assert.match(out, /:out_ret := l_ret;/);
  assert.match(out, /:out_line := l_ri\.line#;/);
  assert.match(out, /:out_p_entry := l_ri\.program\.entrypointname;/);
  const input = runInfoInAssignments();
  assert.match(input, /l_ri\.line# := :in_line;/);
  assert.match(input, /l_ri\.program\.entrypointname := :in_p_entry;/);
});

test('runInfoFromOut converte terminated e preserva nulos', () => {
  const ri = runInfoFromOut(outBinds({ out_terminated: 1, out_line: null, out_oer: null }));
  assert.strictEqual(ri.terminated, 1);
  assert.strictEqual(ri.line, null);
  assert.strictEqual(ri.oer, null);
  assert.strictEqual(ri.program.name, 'DBG_POC_PROC');
  assert.strictEqual(ri.program.owner, 'QC_DEBUG_TEST');
});

// ---------------------------------------------------------------------------
// ciclo de vida (B1)
// ---------------------------------------------------------------------------
test('probeVersion devolve major/minor e usa binds OUT', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_major: 2, out_minor: 5 } }));
  const c = new DebugClient(conn);
  const v = await c.probeVersion();
  assert.deepStrictEqual(v, { major: 2, minor: 5, version: '2.5' });
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.probe_version/);
  assert.strictEqual(conn.calls[0].binds.out_major.dir, oracledb.BIND_OUT);
  assert.strictEqual(conn.calls[0].binds.out_minor.dir, oracledb.BIND_OUT);
});

test('initialize devolve o debug_session_id do alvo', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_id: 'debug-id-56' } }));
  const c = new DebugClient(conn);
  const id = await c.initialize();
  assert.strictEqual(id, 'debug-id-56');
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.initialize/);
  assert.strictEqual(conn.calls[0].binds.out_id.dir, oracledb.BIND_OUT);
  assert.strictEqual(conn.calls[0].binds.out_id.maxSize, 32767);
});

test('attach usa bind (nunca concatena) e escapa a injeção', async () => {
  const conn = fakeConn();
  const c = new DebugClient(conn);
  const evil = "x'; drop table t; --";
  await c.attach(evil);
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.attach_session\(:id, 0\)/);
  assert.strictEqual(conn.calls[0].binds.id, evil);
  assert.ok(!conn.calls[0].sql.includes('drop table'));
});

test('detach, debugOn e debugOff usam os procedures do Probe', async () => {
  const conn = fakeConn();
  const c = new DebugClient(conn);
  await c.detach();
  await c.debugOn();
  await c.debugOff();
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.detach_session/);
  assert.match(conn.calls[1].sql, /sys\.dbms_debug\.debug_on\(true, false\)/);
  assert.match(conn.calls[2].sql, /sys\.dbms_debug\.debug_off/);
});

test('setTimeoutBehavior e setTimeout usam binds numéricos', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_ret: 0 } }));
  const c = new DebugClient(conn);
  await c.setTimeoutBehaviour(DEBUG_TIMEOUT_BEHAVIOUR.nodebug);
  const ret = await c.setTimeout(300);
  assert.match(conn.calls[0].sql, /set_timeout_behaviour\(:behaviour\)/);
  assert.strictEqual(conn.calls[0].binds.behaviour.val, 2);
  assert.match(conn.calls[1].sql, /set_timeout\(:seconds\)/);
  assert.strictEqual(conn.calls[1].binds.seconds.val, 300);
  assert.strictEqual(ret, 0);
});

// ---------------------------------------------------------------------------
// SYNCHRONIZE / CONTINUE (B2)
// ---------------------------------------------------------------------------
test('synchronize usa máscara 14 e devolve run_info parseado', async () => {
  const conn = fakeConn(() => ({ outBinds: outBinds() }));
  const c = new DebugClient(conn);
  const stop = await c.synchronize();
  assert.strictEqual(stop.ret, 0);
  assert.strictEqual(stop.retName, 'success');
  assert.strictEqual(stop.reasonName, 'reason_breakpoint');
  assert.strictEqual(stop.runInfo.line, 11);
  assert.strictEqual(stop.runInfo.stackDepth, 2);
  assert.strictEqual(stop.runInfo.breakpoint, 1);
  assert.strictEqual(stop.runInfo.program.name, 'DBG_POC_PROC');
  assert.strictEqual(conn.calls[0].binds.info_requested.val, 14);
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.synchronize\(l_ri, :info_requested\)/);
  assert.match(conn.calls[0].sql, /:out_ret := l_ret;/);
});

test('synchronize aceita máscara OER 46', async () => {
  const conn = fakeConn(() => ({ outBinds: outBinds({ out_reason: 26, out_oer: 1403 }) }));
  const c = new DebugClient(conn);
  const stop = await c.synchronize(DEBUG_INFO_OER);
  assert.strictEqual(conn.calls[0].binds.info_requested.val, 46);
  assert.strictEqual(stop.runInfo.oer, 1403);
  assert.strictEqual(stop.sqlcode, 100);
  assert.strictEqual(stop.reasonName, 'reason_oer_breakpoint');
});

test('synchronize devolve error_timeout sem lançar', async () => {
  const conn = fakeConn(() => ({ outBinds: outBinds({ out_ret: 31 }) }));
  const c = new DebugClient(conn);
  const stop = await c.synchronize();
  assert.strictEqual(stop.ret, 31);
  assert.strictEqual(stop.retName, 'error_timeout');
});

test('continue reconstrói o run_info e envia breakflags em bind', async () => {
  const conn = fakeConn(() => ({ outBinds: outBinds({ out_reason: 25, out_terminated: 1 }) }));
  const c = new DebugClient(conn);
  const stop = await c.continue(RUN_INFO, DEBUG_BREAKFLAGS.nextLine);
  const call = conn.calls[0];
  assert.match(call.sql, /sys\.dbms_debug\.continue\(l_ri, :breakflags, :info_requested\)/);
  assert.match(call.sql, /l_ri\.line# := :in_line;/);
  assert.strictEqual(call.binds.in_line.val, 11);
  assert.strictEqual(call.binds.in_p_name.val, 'DBG_POC_PROC');
  assert.strictEqual(call.binds.breakflags.val, 32);
  assert.strictEqual(call.binds.info_requested.val, 14);
  assert.strictEqual(stop.ret, 0);
  assert.strictEqual(stop.runInfo.terminated, 1);
  assert.strictEqual(stop.reasonName, 'reason_knl_exit');
});

test('continue nunca aceita run_info nulo (nunca CONTINUE(0))', async () => {
  const conn = fakeConn();
  const c = new DebugClient(conn);
  await assert.rejects(() => c.continue(null, 0), /run_info/i);
  await assert.rejects(() => c.continue(undefined, 0), /run_info/i);
  assert.strictEqual(conn.calls.length, 0);
});

test('continue não interpola strings do run_info no SQL', async () => {
  const ri = {
    ...RUN_INFO,
    program: { ...RUN_INFO.program, name: "P'--", owner: 'O"W' },
  };
  const conn = fakeConn(() => ({ outBinds: outBinds() }));
  const c = new DebugClient(conn);
  await c.continue(ri, 0);
  assert.ok(!conn.calls[0].sql.includes("P'--"));
  assert.ok(!conn.calls[0].sql.includes('O"W'));
  assert.strictEqual(conn.calls[0].binds.in_p_name.val, "P'--");
  assert.strictEqual(conn.calls[0].binds.in_p_owner.val, 'O"W');
});

test('erro de execução do driver é propagado', async () => {
  const conn = fakeConn(() => {
    const e = new Error('ORA-01031: insufficient privileges');
    e.errorNum = 1031;
    throw e;
  });
  const c = new DebugClient(conn);
  await assert.rejects(() => c.initialize(), /ORA-01031/);
});

// ---------------------------------------------------------------------------
// breakpoints (B3) — Etapa 2
// ---------------------------------------------------------------------------
test('setBreakpoint monta program_info sem libunittype e com fuzzy/iterations 0', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_bp: 42, out_ret: 0 } }));
  const c = new DebugClient(conn);
  const bp = await c.setBreakpoint({
    namespace: 2,
    name: 'PKG',
    owner: 'QC_DEBUG_TEST',
    dblink: 'REMOTE',
    line: 7,
  });
  const call = conn.calls[0];
  assert.match(
    call.sql,
    /sys\.dbms_debug\.set_breakpoint\(l_prog, :line, l_bp, :fuzzy, :iterations\)/,
  );
  assert.match(call.sql, /l_prog\.namespace := :ns;/);
  assert.match(call.sql, /l_prog\.name := :name;/);
  assert.match(call.sql, /l_prog\.owner := :owner;/);
  assert.match(call.sql, /l_prog\.dblink := :dblink;/);
  assert.ok(!/libunittype/i.test(call.sql), 'libunittype é read-only e não deve ser enviado');
  assert.ok(!/entrypointname/i.test(call.sql), 'entrypoint é read-only e não deve ser enviado');
  assert.strictEqual(call.binds.ns, 2);
  assert.strictEqual(call.binds.name, 'PKG');
  assert.strictEqual(call.binds.owner, 'QC_DEBUG_TEST');
  assert.strictEqual(call.binds.dblink, 'REMOTE');
  assert.strictEqual(call.binds.line, 7);
  assert.strictEqual(call.binds.fuzzy, 0);
  assert.strictEqual(call.binds.iterations, 0);
  assert.strictEqual(bp.ret, 0);
  assert.strictEqual(bp.retName, 'success');
  assert.strictEqual(bp.breakpoint, 42);
  assert.strictEqual(bp.line, 7);
  assert.strictEqual(bp.name, 'PKG');
});

test('setBreakpoint nunca interpola nome/owner e aceita dblink ausente', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_bp: 1, out_ret: 0 } }));
  const c = new DebugClient(conn);
  await c.setBreakpoint({
    namespace: 1,
    name: "P'--",
    owner: 'O"W',
    line: 3,
  });
  const call = conn.calls[0];
  assert.ok(!call.sql.includes("P'--"));
  assert.ok(!call.sql.includes('O"W'));
  assert.strictEqual(call.binds.name, "P'--");
  assert.strictEqual(call.binds.owner, 'O"W');
  assert.strictEqual(call.binds.dblink, null);
});

test('delete/enable/disable breakpoint usam o número em bind e devolvem status', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_ret: 13 } }));
  const c = new DebugClient(conn);
  const del = await c.deleteBreakpoint(42);
  const dis = await c.disableBreakpoint(42);
  const ena = await c.enableBreakpoint(42);
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.delete_breakpoint\(:bp\)/);
  assert.match(conn.calls[1].sql, /sys\.dbms_debug\.disable_breakpoint\(:bp\)/);
  assert.match(conn.calls[2].sql, /sys\.dbms_debug\.enable_breakpoint\(:bp\)/);
  for (const call of conn.calls) assert.strictEqual(call.binds.bp, 42);
  assert.strictEqual(del.breakpoint, 42);
  assert.strictEqual(del.ret, 13);
  assert.strictEqual(del.retName, 'error_no_such_breakpt');
  assert.strictEqual(dis.ret, 13);
  assert.strictEqual(ena.ret, 13);
});

test('showBreakpoints lê breakpoint_table e devolve linhas verificáveis', async () => {
  const listing = '1|QC_DEBUG_TEST|DBG_POC_PROC|7|1|\n2|QC_DEBUG_TEST|DBG_POC_FUNC|9|4|REMOTE\n';
  const conn = fakeConn(() => ({ outBinds: { out_count: 2, out_listing: listing } }));
  const c = new DebugClient(conn);
  const res = await c.showBreakpoints();
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.show_breakpoints\(l_bt\)/);
  assert.strictEqual(res.count, 2);
  assert.strictEqual(res.listing, listing);
  assert.deepStrictEqual(res.breakpoints, [
    {
      index: 1,
      owner: 'QC_DEBUG_TEST',
      name: 'DBG_POC_PROC',
      line: 7,
      status: 1,
      statusName: 'active',
      dblink: null,
    },
    {
      index: 2,
      owner: 'QC_DEBUG_TEST',
      name: 'DBG_POC_FUNC',
      line: 9,
      status: 4,
      statusName: 'disabled',
      dblink: 'REMOTE',
    },
  ]);
});

test('showBreakpoints devolve lista vazia sem quebrar', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_count: 0, out_listing: null } }));
  const c = new DebugClient(conn);
  const res = await c.showBreakpoints();
  assert.strictEqual(res.count, 0);
  assert.deepStrictEqual(res.breakpoints, []);
});

// ---------------------------------------------------------------------------
// inspeção (B2/GET_VALUE/PRINT_BACKTRACE) — Etapa 2
// ---------------------------------------------------------------------------
test('getValue devolve valor, preserva NULL e não lança error_nullvalue', async () => {
  const conn = fakeConn((sql, binds, i) => {
    if (i === 0) return { outBinds: { out_ret: 0, out_val: 'abc' } };
    return { outBinds: { out_ret: 32, out_val: null } };
  });
  const c = new DebugClient(conn);
  const v = await c.getValue('v_var');
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.get_value\(:name, :frame, l_val, :format\)/);
  assert.strictEqual(conn.calls[0].binds.name, 'v_var');
  assert.strictEqual(conn.calls[0].binds.frame, 0);
  assert.strictEqual(conn.calls[0].binds.format.val, null);
  assert.strictEqual(conn.calls[0].binds.format.type, oracledb.STRING);
  assert.strictEqual(conn.calls[0].binds.format.maxSize, 128);
  assert.strictEqual(v.ret, 0);
  assert.strictEqual(v.retName, 'success');
  assert.strictEqual(v.value, 'abc');
  assert.strictEqual(v.length, 3);

  const nul = await c.getValue('v_var', 2);
  assert.strictEqual(nul.frame, 2);
  assert.strictEqual(nul.ret, 32);
  assert.strictEqual(nul.retName, 'error_nullvalue');
  assert.strictEqual(nul.value, null);
  assert.strictEqual(nul.length, null);
  assert.strictEqual(conn.calls[1].binds.frame, 2);
});

test('getValue não interpola o nome da variável no SQL', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_ret: 0, out_val: 'x' } }));
  const c = new DebugClient(conn);
  await c.getValue("v'; drop table t; --");
  assert.ok(!conn.calls[0].sql.includes('drop table'));
  assert.strictEqual(conn.calls[0].binds.name, "v'; drop table t; --");
});

test('printBacktrace devolve o listing cru do Probe', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_listing: 'frame 1\nframe 2' } }));
  const c = new DebugClient(conn);
  const listing = await c.printBacktrace();
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.print_backtrace\(l_listing\)/);
  assert.strictEqual(conn.calls[0].binds.out_listing.maxSize, 32767);
  assert.strictEqual(listing, 'frame 1\nframe 2');
});

test('getRuntimeInfo usa a máscara 14 e devolve run_info', async () => {
  const conn = fakeConn(() => ({ outBinds: outBinds() }));
  const c = new DebugClient(conn);
  const info = await c.getRuntimeInfo();
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.get_runtime_info\(:info_requested, l_ri\)/);
  assert.strictEqual(conn.calls[0].binds.info_requested.val, 14);
  assert.strictEqual(info.ret, 0);
  assert.strictEqual(info.runInfo.program.owner, 'QC_DEBUG_TEST');
});

// ---------------------------------------------------------------------------
// GET_LINE_MAP e EXECUTE (gated) — Etapa 2
// ---------------------------------------------------------------------------
test('getLineMap envia só namespace/name/owner e devolve o bitmap cru', async () => {
  const bitmap = Buffer.from([0x01, 0x80]);
  const conn = fakeConn(() => ({
    outBinds: { out_ret: 0, out_maxline: 100, out_n: 3, out_map: bitmap },
  }));
  const c = new DebugClient(conn);
  const map = await c.getLineMap({ namespace: 1, name: 'PKG', owner: 'QC_DEBUG_TEST' });
  const call = conn.calls[0];
  assert.match(
    call.sql,
    /sys\.dbms_debug\.get_line_map\(l_prog, l_maxline, l_n, l_map\)/,
  );
  assert.match(call.sql, /l_prog\.namespace := :ns;/);
  assert.ok(!/libunittype/i.test(call.sql));
  assert.strictEqual(call.binds.ns, 1);
  assert.strictEqual(call.binds.name, 'PKG');
  assert.strictEqual(call.binds.owner, 'QC_DEBUG_TEST');
  assert.strictEqual(call.binds.out_map.dir, oracledb.BIND_OUT);
  assert.strictEqual(call.binds.out_map.type, oracledb.BUFFER);
  assert.strictEqual(call.binds.out_map.maxSize, 32767);
  assert.strictEqual(map.ret, 0);
  assert.strictEqual(map.maxline, 100);
  assert.strictEqual(map.numberOfEntryPoints, 3);
  assert.ok(Buffer.isBuffer(map.linemap));
  assert.deepStrictEqual([...map.linemap], [0x01, 0x80]);
});

test('execute envia what/frame/bindResults em binds e devolve erro cru', async () => {
  const conn = fakeConn(() => ({
    outBinds: { out_err: null, out_count: 1, out_listing: '[1]ok\n' },
  }));
  const c = new DebugClient(conn);
  const ex = await c.execute("select 'x' from dual", -1, 0);
  const call = conn.calls[0];
  assert.match(
    call.sql,
    /sys\.dbms_debug\.execute\(:what, :frame, :bind_results, l_res, l_err\)/,
  );
  assert.strictEqual(call.binds.what, "select 'x' from dual");
  assert.strictEqual(call.binds.frame, -1);
  assert.strictEqual(call.binds.bind_results, 0);
  assert.strictEqual(call.binds.out_err.maxSize, 4000);
  assert.strictEqual(ex.errm, null);
  assert.strictEqual(ex.count, 1);
  assert.strictEqual(ex.listing, '[1]ok\n');
});

test('execute não interpola o código do alvo', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_err: null, out_count: 0, out_listing: '' } }));
  const c = new DebugClient(conn);
  const evil = "begin execute immediate 'drop table t'; end;";
  await c.execute(evil, -1, 0);
  assert.ok(!conn.calls[0].sql.includes('drop table'));
  assert.strictEqual(conn.calls[0].binds.what, evil);
});

// ---------------------------------------------------------------------------
// OER breakpoints e schema alvo (PRD-006 / FR-1/FR-2)
// ---------------------------------------------------------------------------
test('setOerBreakpoint/deleteOerBreakpoint usam bind e devolvem o OER', async () => {
  const conn = fakeConn(() => ({ outBinds: { out_ret: 0 } }));
  const c = new DebugClient(conn);
  const set = await c.setOerBreakpoint(1403);
  assert.match(conn.calls[0].sql, /sys\.dbms_debug\.set_oer_breakpoint\(:oer\)/);
  assert.strictEqual(conn.calls[0].binds.oer, 1403);
  assert.strictEqual(set.ret, 0);
  assert.strictEqual(set.oer, 1403);

  const del = await c.deleteOerBreakpoint(6510);
  assert.match(conn.calls[1].sql, /sys\.dbms_debug\.delete_oer_breakpoint\(:oer\)/);
  assert.strictEqual(conn.calls[1].binds.oer, 6510);
  assert.strictEqual(del.oer, 6510);
});

test('currentSchema lê CURRENT_SCHEMA e aceita rows em objeto ou array', async () => {
  const objectConn = fakeConn(() => ({ rows: [{ SCHEMA: 'QC_DEBUG_TEST' }] }));
  assert.strictEqual(await new DebugClient(objectConn).currentSchema(), 'QC_DEBUG_TEST');
  const arrayConn = fakeConn(() => ({ rows: [['QC_DEBUG_TEST']] }));
  assert.strictEqual(await new DebugClient(arrayConn).currentSchema(), 'QC_DEBUG_TEST');
  const emptyConn = fakeConn(() => ({ rows: [] }));
  assert.strictEqual(await new DebugClient(emptyConn).currentSchema(), null);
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
