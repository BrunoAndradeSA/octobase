/** Testes de DebugRegistry e DebugSession (PRD-002, Etapa 4 / FR-2/3/4/6/10).
 *  Rodar via: npm run test:debug-session (compila electron/debug em
 *  .tmp/debugsession). Sem banco: aberturas e conexões são fakes roteirizados. */
'use strict';

const assert = require('assert');
const oracledb = require('oracledb');

const { DebugRegistry, DEBUG_MAX_SESSIONS, createDebugId } = require('../../.tmp/debugsession/debugRegistry.js');
const {
  startDebugSession,
  stopDebugSession,
  continueDebugSession,
  debugBreakpoint,
  debugVariables,
  debugBacktrace,
  debugOerBreakpoint,
  continueDebugSessionWithSkip,
  closeAllDebugSessions,
} = require('../../.tmp/debugsession/debugSession.js');
const { DEBUG_BREAKFLAGS, DEBUG_INFO_OER, breakflagsForDebugCommand } = require('../../.tmp/debugsession/shared.js');
const { buildTargetCall } = require('../../.tmp/debugsession/target.js');

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------
const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

function withTestTimeout(promise, ms = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('test timeout')), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

function fakeConn(responder, events, label) {
  return {
    async execute(sql, binds) {
      events.push(`${label}:sql:${sql.replace(/\s+/g, ' ').trim()}`);
      return responder(sql, binds || {}, events) ?? { outBinds: {} };
    },
    async break() {
      events.push(`${label}:break`);
    },
  };
}

function outBinds(overrides = {}) {
  return {
    out_ret: 0,
    out_line: 11,
    out_terminated: 0,
    out_breakpoint: null,
    out_stackdepth: 1,
    out_interp: 1,
    out_reason: 2,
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

const TARGET_SQL = 'begin "QC_DEBUG_TEST"."DBG_POC_PROC"(:p1); end;';
const BREAKPOINT = { namespace: 1, name: 'DBG_POC_PROC', owner: 'QC_DEBUG_TEST', line: 11 };

function makeHarness(opts = {}) {
  const events = [];
  const registry = new DebugRegistry();
  const openCalls = [];
  const closes = [];

  const targetHandler = (sql) => {
    if (/CURRENT_SCHEMA/i.test(sql)) {
      return { rows: [[opts.targetSchema ?? 'QC_DEBUG_TEST']] };
    }
    if (/dbms_debug\.initialize/i.test(sql)) return { outBinds: { out_id: 'oracle-debug-id' } };
    if (/dbms_debug\.debug_off/i.test(sql)) {
      return opts.debugOff?.(sql, events) ?? { outBinds: {} };
    }
    if (/dbms_debug\.debug_on|set_timeout_behaviour|dbms_debug\.set_timeout\(/i.test(sql)) {
      return { outBinds: { out_ret: 0 } };
    }
    if (sql === TARGET_SQL) {
      if (opts.targetRun) return opts.targetRun;
      return new Promise(() => {});
    }
    return { outBinds: {} };
  };

  const supervisorHandler = (sql, binds) => {
    if (/attach_session|detach_session/i.test(sql)) return { outBinds: {} };
    if (/dbms_debug\.synchronize/i.test(sql)) {
      if (typeof opts.sync === 'function') return opts.sync(binds);
      return opts.sync ?? { outBinds: outBinds() };
    }
    if (/dbms_debug\.set_breakpoint/i.test(sql)) {
      const bp = opts.breakpointNumber === undefined ? 7 : opts.breakpointNumber;
      return { outBinds: { out_bp: bp, out_ret: opts.breakpointRet ?? 0 } };
    }
    if (/dbms_debug\.show_breakpoints/i.test(sql)) {
      return (
        opts.showBreakpoints ?? {
          outBinds: { out_count: 0, out_listing: null },
        }
      );
    }
    if (/dbms_debug\.get_value/i.test(sql)) {
      return opts.getValue?.(sql, binds) ?? { outBinds: { out_ret: 0, out_val: 'x' } };
    }
    if (/dbms_debug\.(delete|enable|disable)_breakpoint/i.test(sql)) {
      const op = /delete_breakpoint/i.test(sql)
        ? 'delete'
        : /enable_breakpoint/i.test(sql)
          ? 'enable'
          : 'disable';
      opts.onBreakpointOp?.(op, binds);
      return { outBinds: { out_ret: opts.breakpointOpRet ?? 0 } };
    }
    if (/dbms_debug\.get_line_map/i.test(sql)) {
      return opts.lineMap ?? { outBinds: { out_ret: 0, out_maxline: 0, out_n: 0, out_map: null } };
    }
    if (/dbms_debug\.print_backtrace/i.test(sql)) {
      return opts.backtrace ?? { outBinds: { out_listing: 'frame 1' } };
    }
    if (/dbms_debug\.(set|delete)_oer_breakpoint/i.test(sql)) {
      return opts.oer?.(sql, binds) ?? { outBinds: { out_ret: opts.oerRet ?? 0 } };
    }
    if (/dbms_debug\.continue/i.test(sql)) {
      opts.onContinue?.(binds);
      if (typeof opts.continue === 'function') return opts.continue(binds);
      return opts.continue ?? { outBinds: outBinds({ out_reason: 25, out_terminated: 1 }) };
    }
    return { outBinds: {} };
  };

  const targetConn = fakeConn(targetHandler, events, 'target');
  const supervisorConn = fakeConn(supervisorHandler, events, 'supervisor');

  const deps = {
    registry,
    synchronizeTimeoutMs: opts.synchronizeTimeoutMs ?? 200,
    teardownTimeoutMs: opts.teardownTimeoutMs ?? 200,
    log: () => {},
    openSession: async (kind, debugId, input) => {
      if (opts.openDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, opts.openDelayMs));
      }
      openCalls.push({ kind, debugId, input });
      events.push(`open:${kind}`);
      if (kind === 'target') {
        return {
          sessionId: 'target-session', sid: 101, serial: 201, conn: targetConn,
          async close() {
            closes.push('target'); events.push('close:target');
            if (opts.closeHangs) return new Promise(() => {});
          },
        };
      }
      return {
        sessionId: 'supervisor-session', sid: 102, serial: 202, conn: supervisorConn,
        async close() {
          closes.push('supervisor'); events.push('close:supervisor');
          if (opts.closeHangs) return new Promise(() => {});
        },
      };
    },
  };

  return { deps, registry, events, openCalls, closes };
}

function startInput(extra = {}) {
  return {
    tabId: 'tab-1',
    connectionId: 'conn-1',
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_PROC',
    type: 'PROCEDURE',
    targetSql: TARGET_SQL,
    targetBinds: { p1: 1 },
    breakpoints: [BREAKPOINT],
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------
test('registry chaveia por debugId e impõe teto de 3', () => {
  const registry = new DebugRegistry();
  assert.strictEqual(DEBUG_MAX_SESSIONS, 3);
  for (let i = 0; i < 3; i++) {
    registry.add({ debugId: `d${i}`, tabId: `t${i}`, connectionId: 'c' });
  }
  assert.strictEqual(registry.size, 3);
  assert.strictEqual(registry.findByTab('t1').debugId, 'd1');
  assert.deepStrictEqual(registry.listByConnection('c').map((e) => e.debugId), ['d0', 'd1', 'd2']);
  assert.throws(
    () => registry.add({ debugId: 'd4', tabId: 't4', connectionId: 'c' }),
    (e) => e.code === 'E_DEBUG_LIMIT' && /3 debugs/i.test(e.message),
  );
  assert.ok(createDebugId().startsWith('dbg_'));
});

// ---------------------------------------------------------------------------
// start
// ---------------------------------------------------------------------------
test('start orquestra alvo/supervisora, SYNCHRONIZE e flush de breakpoints', async () => {
  const h = makeHarness({ breakpointNumber: 7 });
  const res = await startDebugSession(h.deps, startInput());
  assert.strictEqual(res.oracleDebugSessionId, 'oracle-debug-id');
  assert.strictEqual(res.target.sessionId, 'target-session');
  assert.strictEqual(res.target.sid, 101);
  assert.strictEqual(res.supervisor.sid, 102);
  assert.strictEqual(res.runInfo.reason, 2);
  assert.strictEqual(res.runInfo.line, 11);
  assert.strictEqual(h.registry.size, 1);

  const entry = h.registry.get(res.debugId);
  assert.strictEqual(entry.state, 'suspended');
  assert.strictEqual(entry.runInfo.reason, 2);
  assert.deepStrictEqual(entry.breakpoints, [
    { spec: BREAKPOINT, breakpoint: 7, verified: true },
  ]);

  const targetOrder = h.events.filter((e) => e.startsWith('target:sql:'));
  assert.ok(targetOrder[0].includes('initialize'));
  assert.ok(targetOrder[1].includes('set_timeout_behaviour'));
  assert.ok(targetOrder[2].includes('set_timeout('));
  assert.ok(targetOrder[3].includes('debug_on'));
  assert.ok(targetOrder[4].includes('CURRENT_SCHEMA'));
  assert.ok(targetOrder[5].includes('"DBG_POC_PROC"(:p1)'));
  assert.ok(h.events.includes('supervisor:sql:begin sys.dbms_debug.attach_session(:id, 0); end;'));
  assert.ok(
    h.events.some((e) => e.startsWith('supervisor:sql:') && e.includes('set_timeout(')),
    'SET_TIMEOUT também na supervisora',
  );
  assert.ok(h.events.some((e) => e.includes('synchronize(l_ri, :info_requested)')));
  assert.ok(h.events.some((e) => e.includes('set_breakpoint')));
});

test('start rejeita SYNCHRONIZE com ret != 0 e faz teardown (B1)', async () => {
  const h = makeHarness({
    sync: { outBinds: outBinds({ out_ret: 31, out_reason: null }) },
  });
  await assert.rejects(
    () => startDebugSession(h.deps, startInput()),
    (e) => e.code === 'E_DEBUG_TIMEOUT',
  );
  assert.strictEqual(h.registry.size, 0);
  assert.deepStrictEqual(h.closes, ['target', 'supervisor']);
});

test('start sem debug info no breakpoint não aborta e marca verified=false', async () => {
  const h = makeHarness({ breakpointRet: 2, breakpointNumber: null });
  const res = await startDebugSession(h.deps, startInput());
  const entry = h.registry.get(res.debugId);
  assert.deepStrictEqual(entry.breakpoints, [
    { spec: BREAKPOINT, breakpoint: null, verified: false },
  ]);
  assert.strictEqual(entry.state, 'suspended');
});

test('start rejeita com ORA do alvo e limpa as sessões (corrida)', async () => {
  const targetError = new Error('ORA-06502: PL/SQL: numeric or value error');
  targetError.errorNum = 6502;
  const h = makeHarness({
    targetRun: Promise.reject(targetError),
    sync: new Promise(() => {}),
  });
  await assert.rejects(
    () => startDebugSession(h.deps, startInput()),
    /ORA-06502/,
  );
  assert.strictEqual(h.registry.size, 0);
  assert.ok(h.events.includes('target:sql:begin sys.dbms_debug.debug_off(); end;'));
  assert.ok(h.events.includes('supervisor:sql:begin sys.dbms_debug.detach_session(); end;'));
  assert.deepStrictEqual(h.closes, ['target', 'supervisor']);
});

test('start rejeita por timeout do SYNCHRONIZE e limpa as sessões', async () => {
  const h = makeHarness({ sync: new Promise(() => {}), synchronizeTimeoutMs: 30 });
  await assert.rejects(
    () => startDebugSession(h.deps, startInput()),
    (e) => e.code === 'E_DEBUG_TIMEOUT',
  );
  assert.strictEqual(h.registry.size, 0);
  assert.deepStrictEqual(h.closes, ['target', 'supervisor']);
});

test('start detecta alvo que terminou antes do entry', async () => {
  const h = makeHarness({
    targetRun: Promise.resolve({ rowsAffected: 1 }),
    sync: new Promise(() => {}),
  });
  await assert.rejects(
    () => startDebugSession(h.deps, startInput()),
    (e) => e.code === 'E_DEBUG_TARGET_GONE',
  );
  assert.strictEqual(h.registry.size, 0);
});

test('start recusa o quarto debug antes de abrir sessões', async () => {
  const h = makeHarness();
  for (let i = 0; i < 3; i++) {
    h.registry.add({ debugId: `d${i}`, tabId: `t${i}`, connectionId: 'c' });
  }
  await assert.rejects(
    () => startDebugSession(h.deps, startInput()),
    (e) => e.code === 'E_DEBUG_LIMIT',
  );
  assert.deepStrictEqual(h.openCalls, []);
});

// ---------------------------------------------------------------------------
// stop / teardown (B5)
// ---------------------------------------------------------------------------
test('stop suspenso faz CONTINUE(abort) e teardown na ordem B5', async () => {
  const h = makeHarness();
  const res = await startDebugSession(h.deps, startInput());
  const continueCallsBefore = h.events.filter((e) => e.includes('dbms_debug.continue')).length;
  const stop = await stopDebugSession(h.deps, res.debugId);
  assert.strictEqual(stop.ok, true);
  assert.strictEqual(stop.aborted, true);
  assert.strictEqual(stop.targetClosed, true);
  assert.strictEqual(stop.supervisorClosed, true);
  assert.strictEqual(h.registry.size, 0);

  const continueEvents = h.events.filter((e) => e.includes('dbms_debug.continue'));
  /* abort + CONTINUE(0) que retoma o evento do DEBUG_OFF drenado. */
  assert.strictEqual(continueEvents.length, continueCallsBefore + 2);
  const off = h.events.findIndex((e) => e.includes('debug_off'));
  const detach = h.events.findIndex((e) => e.includes('detach_session'));
  const closeTarget = h.events.findIndex((e) => e === 'close:target');
  const closeSup = h.events.findIndex((e) => e === 'close:supervisor');
  assert.ok(off >= 0 && detach > off && closeTarget > detach && closeSup > closeTarget);
});

function captureContinueBinds(h) {
  h.continueBindsList = [];
  h.deps.openSession = (orig => async (kind, debugId, input) => {
    const handle = await orig(kind, debugId, input);
    if (kind === 'supervisor') {
      const exec = handle.conn.execute;
      handle.conn.execute = async (sql, binds) => {
        if (/dbms_debug\.continue/i.test(sql)) {
          h.continueBinds = binds;
          h.continueBindsList.push(binds);
        }
        return exec(sql, binds);
      };
    }
    return handle;
  })(h.deps.openSession);
}

test('stop suspenso envia abort_execution=8192 com o run_info do registry', async () => {
  const h = makeHarness();
  captureContinueBinds(h);
  const res = await startDebugSession(h.deps, startInput());
  await stopDebugSession(h.deps, res.debugId);
  const abortBinds = h.continueBindsList.find(
    (binds) => binds.breakflags?.val === DEBUG_BREAKFLAGS.abortExecution,
  );
  assert.ok(abortBinds, 'CONTINUE(abort) não enviado');
  assert.strictEqual(abortBinds.info_requested.val, 14);
  assert.strictEqual(abortBinds.in_line.val, 11);
  assert.strictEqual(abortBinds.in_p_name.val, 'DBG_POC_PROC');
});

test('stop drena o DEBUG_OFF no supervisor antes do detach (B5/POC)', async () => {
  let releaseOff;
  let offStarted = false;
  let syncAfterOff = 0;
  let drained = false;
  const off = new Promise((resolve) => {
    releaseOff = () => resolve({ outBinds: {} });
  });
  const h = makeHarness({
    debugOff: () => {
      offStarted = true;
      return off;
    },
    sync: () => {
      if (!offStarted) return { outBinds: outBinds() };
      syncAfterOff += 1;
      return { outBinds: outBinds({ out_terminated: 0, out_reason: 9, out_line: 1 }) };
    },
    onContinue: (binds) => {
      if (offStarted && binds.breakflags?.val === 0) {
        drained = true;
        releaseOff();
      }
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const stop = await stopDebugSession(h.deps, res.debugId);
  assert.strictEqual(offStarted, true, 'DEBUG_OFF não foi iniciado');
  assert.strictEqual(syncAfterOff, 1, 'DEBUG_OFF não foi drenado com SYNCHRONIZE');
  assert.strictEqual(drained, true, 'evento do DEBUG_OFF não foi retomado com CONTINUE(0)');
  assert.strictEqual(stop.ok, true);
  assert.strictEqual(h.registry.size, 0);

  const offIndex = h.events.findIndex((e) => e.includes('dbms_debug.debug_off'));
  const syncIndex = h.events.findIndex(
    (e, i) => i > offIndex && e.includes('dbms_debug.synchronize'),
  );
  const detachIndex = h.events.findIndex((e) => e.includes('detach_session'));
  const closeIndex = h.events.findIndex((e) => e === 'close:target');
  assert.ok(offIndex >= 0 && syncIndex > offIndex, 'SYNCHRONIZE deve vir depois do DEBUG_OFF');
  assert.ok(detachIndex > syncIndex, 'DETACH só depois de drenar o DEBUG_OFF');
  assert.ok(closeIndex > detachIndex, 'close do alvo depois do DETACH');
});

test('stop rodando quebra as duas conexões e não usa CONTINUE(abort)', async () => {
  const h = makeHarness();
  captureContinueBinds(h);
  const res = await startDebugSession(h.deps, startInput());
  const entry = h.registry.get(res.debugId);
  entry.state = 'running';
  const stop = await stopDebugSession(h.deps, res.debugId);
  assert.strictEqual(stop.aborted, false);
  assert.ok(h.events.includes('target:break'));
  assert.ok(h.events.includes('supervisor:break'));
  const abortCalls = h.continueBindsList.filter(
    (binds) => binds.breakflags?.val === DEBUG_BREAKFLAGS.abortExecution,
  );
  assert.strictEqual(abortCalls.length, 0);
  assert.strictEqual(h.registry.size, 0);
});

test('stop é idempotente: segunda chamada não repete teardown', async () => {
  const h = makeHarness();
  const res = await startDebugSession(h.deps, startInput());
  const first = await stopDebugSession(h.deps, res.debugId);
  const eventCount = h.events.length;
  const second = await stopDebugSession(h.deps, res.debugId);
  assert.deepStrictEqual(second, first);
  assert.strictEqual(h.events.length, eventCount);
});

test('stop inexistente devolve ok sem abrir nada', async () => {
  const h = makeHarness();
  const stop = await stopDebugSession(h.deps, 'dbg_missing');
  assert.strictEqual(stop.ok, true);
  assert.strictEqual(h.closes.length, 0);
});

test('closeAllDebugSessions encerra todas as entradas', async () => {
  const h = makeHarness();
  const a = await startDebugSession(h.deps, startInput({ tabId: 'tab-a' }));
  const b = await startDebugSession(h.deps, startInput({ tabId: 'tab-b' }));
  const closed = await closeAllDebugSessions(h.deps);
  assert.strictEqual(closed, 2);
  assert.strictEqual(h.registry.size, 0);
  assert.ok(a.debugId && b.debugId);
});

// ---------------------------------------------------------------------------
// continue / stepping (FR-3)
// ---------------------------------------------------------------------------
test('continue usa o run_info do registry, atualiza linha e breakflags', async () => {
  const h = makeHarness({
    continue: {
      outBinds: outBinds({ out_ret: 0, out_reason: 3, out_line: 12, out_terminated: 0 }),
    },
  });
  captureContinueBinds(h);
  const res = await startDebugSession(h.deps, startInput());
  const cont = await continueDebugSession(
    h.deps,
    res.debugId,
    DEBUG_BREAKFLAGS.nextLine,
  );
  assert.strictEqual(cont.state, 'suspended');
  assert.strictEqual(cont.stop.reasonName, 'reason_breakpoint');
  const entry = h.registry.get(res.debugId);
  assert.strictEqual(entry.state, 'suspended');
  assert.strictEqual(entry.runInfo.line, 12);
  assert.strictEqual(entry.lastBreakflags, DEBUG_BREAKFLAGS.nextLine);
  assert.strictEqual(h.continueBinds.breakflags.val, DEBUG_BREAKFLAGS.nextLine);
  assert.strictEqual(h.continueBinds.info_requested.val, 14);
  assert.strictEqual(h.continueBinds.in_line.val, 11);
});

test('continue com reason_knl_exit marca a sessão como ended', async () => {
  const h = makeHarness({
    continue: {
      outBinds: outBinds({ out_ret: 0, out_reason: 25, out_terminated: 1 }),
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const cont = await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(cont.state, 'ended');
  assert.strictEqual(cont.stop.runInfo.terminated, 1);
  assert.strictEqual(h.registry.size, 0, 'teardown natural remove o registry');
  assert.deepStrictEqual(h.closes, ['target', 'supervisor']);
});

test('continue com reason_finish (8) e terminated=0 para no chamador (Step Out)', async () => {
  const h = makeHarness({
    continue: {
      outBinds: outBinds({
        out_ret: 0,
        out_reason: 8,
        out_line: 6,
        out_terminated: 0,
        out_p_name: 'DBG_SMOKE_CALLER',
      }),
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const cont = await continueDebugSession(
    h.deps,
    res.debugId,
    DEBUG_BREAKFLAGS.breakAnyReturn,
  );
  assert.strictEqual(cont.state, 'suspended');
  assert.strictEqual(cont.stop.reasonName, 'reason_finish');
  assert.strictEqual(cont.stop.runInfo.line, 6);
  assert.strictEqual(cont.stop.runInfo.program.name, 'DBG_SMOKE_CALLER');
  assert.strictEqual(h.registry.size, 1, 'Step Out não pode encerrar a sessão');
  assert.strictEqual(h.registry.get(res.debugId).state, 'suspended');
});

test('continue com reason_finish (8) e terminated=1 encerra e faz teardown', async () => {
  const h = makeHarness({
    continue: {
      outBinds: outBinds({ out_ret: 0, out_reason: 8, out_terminated: 1 }),
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const cont = await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(cont.state, 'ended');
  assert.strictEqual(h.registry.size, 0);
});

test('comandos de stepping mapeiam Step Out para break_any_return=512', () => {
  assert.strictEqual(DEBUG_BREAKFLAGS.breakAnyReturn, 512);
  assert.strictEqual(breakflagsForDebugCommand('continue'), 0);
  assert.strictEqual(
    breakflagsForDebugCommand('stepOver'),
    DEBUG_BREAKFLAGS.nextLine,
  );
  assert.strictEqual(
    breakflagsForDebugCommand('stepInto'),
    DEBUG_BREAKFLAGS.anyCall,
  );
  assert.strictEqual(
    breakflagsForDebugCommand('stepOut'),
    DEBUG_BREAKFLAGS.breakAnyReturn,
  );
  assert.notStrictEqual(
    breakflagsForDebugCommand('stepOut'),
    DEBUG_BREAKFLAGS.return,
  );
});

test('continue ended devolve qc_ret do alvo (function)', async () => {
  let resolveTarget;
  const targetRun = new Promise(resolve => {
    resolveTarget = resolve;
  });
  const h = makeHarness({
    targetRun,
    continue: {
      outBinds: outBinds({ out_ret: 0, out_reason: 25, out_terminated: 1 }),
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  resolveTarget({ outBinds: { qc_ret: 42 } });
  const cont = await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(cont.state, 'ended');
  assert.strictEqual(cont.returnValue, 42);
});

test('returnValue BOOLEAN normaliza 0/1 para false/true', async () => {
  let resolveTarget;
  const targetRun = new Promise(resolve => {
    resolveTarget = resolve;
  });
  const h = makeHarness({
    targetRun,
    continue: {
      outBinds: outBinds({ out_ret: 0, out_reason: 25, out_terminated: 1 }),
    },
  });
  const res = await startDebugSession(
    h.deps,
    startInput({ returnType: 'BOOLEAN' }),
  );
  resolveTarget({ outBinds: { qc_ret: 0 } });
  const cont = await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(cont.returnValue, false);
});

test('continue recusa sessão não pausada e nunca envia CONTINUE(0)', async () => {
  const h = makeHarness();
  const res = await startDebugSession(h.deps, startInput());
  h.registry.get(res.debugId).state = 'running';
  const before = h.events.filter((e) => e.includes('dbms_debug.continue')).length;
  await assert.rejects(
    () => continueDebugSession(h.deps, res.debugId),
    (e) => e.code === 'E_DEBUG_NOT_SUSPENDED',
  );
  assert.strictEqual(
    h.events.filter((e) => e.includes('dbms_debug.continue')).length,
    before,
  );
});

test('continue inexistente devolve E_DEBUG_NOT_FOUND sem abrir conexão', async () => {
  const h = makeHarness();
  await assert.rejects(
    () => continueDebugSession(h.deps, 'dbg_missing'),
    (e) => e.code === 'E_DEBUG_NOT_FOUND',
  );
  assert.deepStrictEqual(h.openCalls, []);
});

// ---------------------------------------------------------------------------
// abort sem resposta (B4)
// ---------------------------------------------------------------------------
test('stop suspenso com CONTINUE(abort) em error_timeout quebra as duas conexões', async () => {
  const h = makeHarness({
    continue: { outBinds: outBinds({ out_ret: 31, out_reason: 17 }) },
  });
  const res = await startDebugSession(h.deps, startInput());
  const stop = await stopDebugSession(h.deps, res.debugId);
  assert.strictEqual(stop.aborted, true);
  assert.ok(h.events.includes('target:break'));
  assert.ok(h.events.includes('supervisor:break'));
  assert.strictEqual(h.registry.size, 0);
});

test('stop suspenso com CONTINUE(abort) sem resposta quebra as duas conexões', async () => {
  const h = makeHarness({
    continue: new Promise(() => {}),
    teardownTimeoutMs: 30,
  });
  const res = await startDebugSession(h.deps, startInput());
  const stop = await stopDebugSession(h.deps, res.debugId);
  assert.strictEqual(stop.aborted, true);
  assert.ok(h.events.includes('target:break'));
  assert.ok(h.events.includes('supervisor:break'));
  assert.ok(h.events.includes('target:sql:begin sys.dbms_debug.debug_off(); end;'));
  assert.deepStrictEqual(h.closes, ['target', 'supervisor']);
});

// ---------------------------------------------------------------------------
// bloco do alvo (FR-3/FR-8, PRD-004)
// ---------------------------------------------------------------------------
test('target monta procedure standalone com citação e binds tipados', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_PROC',
    type: 'PROCEDURE',
    values: [
      { name: 'P_A', dataType: 'NUMBER', mode: 'IN', value: 7 },
      { name: 'P_B', dataType: 'VARCHAR2(30)', mode: 'IN', value: 'hi' },
    ],
  });
  assert.strictEqual(
    call.sql,
    'begin "QC_DEBUG_TEST"."DBG_POC_PROC"(:p1, :p2); end;',
  );
  assert.strictEqual(call.binds.p1.dir, oracledb.BIND_IN);
  assert.strictEqual(call.binds.p1.type, oracledb.STRING);
  assert.strictEqual(call.binds.p1.val, '7');
  assert.strictEqual(call.binds.p2.type, oracledb.STRING);
  assert.strictEqual(call.binds.p2.maxSize, 32767);
  assert.strictEqual(call.binds.p2.val, 'hi');
});

test('NUMBER grande vira string para não perder precisão no bind', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'P_BIG',
    type: 'PROCEDURE',
    values: [
      { name: 'P_ID', dataType: 'NUMBER', mode: 'IN', value: '12345678901234567890' },
    ],
  });
  /* O valor numérico viaja como texto (38 dígitos); o bind é STRING para o
     driver não rejeitar `type: NUMBER` com string (NJS-011). */
  assert.strictEqual(call.binds.p1.type, oracledb.STRING);
  assert.strictEqual(call.binds.p1.val, '12345678901234567890');
});

test('DATE sem hora é interpretada no fuso local, sem deslocar o dia', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'P_DATE',
    type: 'PROCEDURE',
    values: [{ name: 'P_D', dataType: 'DATE', mode: 'IN', value: '2026-01-02' }],
  });
  const value = call.binds.p1.val;
  assert.ok(value instanceof Date, 'bind DATE deve ser Date');
  assert.strictEqual(value.getFullYear(), 2026);
  assert.strictEqual(value.getMonth(), 0);
  assert.strictEqual(value.getDate(), 2);
});

test('target sem parâmetros não gera parênteses', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'P_NO_ARGS',
    type: 'PROCEDURE',
  });
  assert.strictEqual(call.sql, 'begin "QC_DEBUG_TEST"."P_NO_ARGS"; end;');
  assert.deepStrictEqual(Object.keys(call.binds), []);
});

test('target de function usa :qc_ret BIND_OUT com o tipo de retorno', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_FUNC',
    type: 'FUNCTION',
    returnType: 'NUMBER',
    values: [{ name: 'P_A', dataType: 'NUMBER', mode: 'IN', value: 2 }],
  });
  assert.strictEqual(
    call.sql,
    'begin :qc_ret := "QC_DEBUG_TEST"."DBG_POC_FUNC"(:p1); end;',
  );
  assert.strictEqual(call.binds.qc_ret.dir, oracledb.BIND_OUT);
  assert.strictEqual(call.binds.qc_ret.type, oracledb.NUMBER);
});

test('BOOLEAN OUT usa DIUTIL bool_to_int e bind NUMBER', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_PROC',
    type: 'PROCEDURE',
    values: [{ name: 'P_B', dataType: 'BOOLEAN', mode: 'OUT' }],
  });
  assert.match(call.sql, /^declare/);
  assert.match(call.sql, /l_p1 boolean;/);
  assert.match(call.sql, /:p1 := sys\.diutil\.bool_to_int\(l_p1\)/);
  assert.strictEqual(call.binds.p1.dir, oracledb.BIND_OUT);
  assert.strictEqual(call.binds.p1.type, oracledb.NUMBER);
});

test('BOOLEAN IN OUT usa DIUTIL nos dois sentidos', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_PROC',
    type: 'PROCEDURE',
    values: [{ name: 'P_B', dataType: 'BOOLEAN', mode: 'IN OUT', value: true }],
  });
  assert.match(call.sql, /l_p1 boolean := sys\.diutil\.int_to_bool\(:p1\)/);
  assert.match(call.sql, /:p1 := sys\.diutil\.bool_to_int\(l_p1\)/);
  assert.strictEqual(call.binds.p1.dir, oracledb.BIND_INOUT);
  assert.strictEqual(call.binds.p1.type, oracledb.NUMBER);
});

test('retorno BOOLEAN usa DIUTIL bool_to_int', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_FUNC',
    type: 'FUNCTION',
    returnType: 'BOOLEAN',
    values: [],
  });
  assert.match(call.sql, /l_qc_ret boolean;/);
  assert.match(call.sql, /:qc_ret := sys\.diutil\.bool_to_int\(l_qc_ret\)/);
  assert.strictEqual(call.binds.qc_ret.type, oracledb.NUMBER);
});

test('CLOB OUT usa oracledb.CLOB (não STRING de 32 KB)', () => {
  const call = buildTargetCall({
    owner: 'QC',
    name: 'P',
    type: 'PROCEDURE',
    values: [{ name: 'P_C', dataType: 'CLOB', mode: 'OUT' }],
  });
  assert.strictEqual(call.binds.p1.dir, oracledb.BIND_OUT);
  assert.strictEqual(call.binds.p1.type, oracledb.CLOB);
});

test('retorno CLOB usa oracledb.CLOB (não STRING truncado)', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'DBG_POC_FUNC',
    type: 'FUNCTION',
    returnType: 'CLOB',
    values: [],
  });
  assert.strictEqual(call.binds.qc_ret.dir, oracledb.BIND_OUT);
  assert.strictEqual(call.binds.qc_ret.type, oracledb.CLOB);
});

test('target de package usa owner.package.subprogram', () => {
  const call = buildTargetCall({
    owner: 'QC_DEBUG_TEST',
    name: 'PKG',
    type: 'PACKAGE',
    subprogram: 'DO_IT',
    values: [{ name: 'P_A', dataType: 'NUMBER', mode: 'IN', value: 1 }],
  });
  assert.strictEqual(
    call.sql,
    'begin "QC_DEBUG_TEST"."PKG"."DO_IT"(:p1); end;',
  );
});

test('target distingue BIND_OUT e BIND_INOUT pelo valor inicial', () => {
  const call = buildTargetCall({
    owner: 'QC',
    name: 'P',
    type: 'PROCEDURE',
    values: [
      { name: 'P_OUT', dataType: 'VARCHAR2(10)', mode: 'OUT' },
      { name: 'P_INOUT', dataType: 'NUMBER', mode: 'IN OUT', value: 2 },
    ],
  });
  assert.strictEqual(call.binds.p1.dir, oracledb.BIND_OUT);
  assert.ok(!('val' in call.binds.p1));
  assert.strictEqual(call.binds.p2.dir, oracledb.BIND_INOUT);
  assert.strictEqual(call.binds.p2.type, oracledb.STRING);
  assert.strictEqual(call.binds.p2.maxSize, 128);
  assert.strictEqual(call.binds.p2.val, '2');
});

test('target converte BOOLEAN IN/IN OUT via DIUTIL nos dois sentidos', () => {
  const call = buildTargetCall({
    owner: 'QC',
    name: 'P',
    type: 'PROCEDURE',
    values: [
      { name: 'P_TRUE', dataType: 'BOOLEAN', mode: 'IN', value: true },
      { name: 'P_FALSE', dataType: 'BOOLEAN', mode: 'IN', value: false },
      { name: 'P_OUT', dataType: 'BOOLEAN', mode: 'IN OUT', value: true },
    ],
  });
  assert.strictEqual(call.binds.p1.type, oracledb.NUMBER);
  assert.strictEqual(call.binds.p1.val, 1);
  assert.strictEqual(call.binds.p2.val, 0);
  assert.strictEqual(call.binds.p3.type, oracledb.NUMBER);
  assert.strictEqual(call.binds.p3.dir, oracledb.BIND_INOUT);
  assert.strictEqual(call.binds.p3.val, 1);
  assert.match(
    call.sql,
    /sys\.diutil\.int_to_bool\(:p1\), sys\.diutil\.int_to_bool\(:p2\), l_p3/,
  );
  assert.match(call.sql, /l_p3 boolean := sys\.diutil\.int_to_bool\(:p3\)/);
  assert.match(call.sql, /:p3 := sys\.diutil\.bool_to_int\(l_p3\)/);
});

test('target recusa tipo não suportado com E_DEBUG_UNSUPPORTED_TYPE', () => {
  assert.throws(
    () =>
      buildTargetCall({
        owner: 'QC',
        name: 'P',
        type: 'PROCEDURE',
        values: [{ name: 'R', dataType: 'EMP%ROWTYPE', mode: 'IN' }],
      }),
    (e) => e.code === 'E_DEBUG_UNSUPPORTED_TYPE' && /%ROWTYPE/.test(e.message),
  );
});

test('target valida identificadores e não interpola SQL', () => {
  assert.throws(
    () =>
      buildTargetCall({
        owner: 'QC',
        name: 'X"; drop table t; --',
        type: 'PROCEDURE',
      }),
    (e) => e.code === 'E_DEBUG_WRAPPED',
  );
  assert.throws(
    () =>
      buildTargetCall({
        owner: 'QC',
        name: 'PKG',
        type: 'PACKAGE',
        subprogram: 'A B',
      }),
    (e) => e.code === 'E_DEBUG_WRAPPED',
  );
});

test('target exige valor para parâmetro IN', () => {
  assert.throws(
    () =>
      buildTargetCall({
        owner: 'QC',
        name: 'P',
        type: 'PROCEDURE',
        values: [{ name: 'P_A', dataType: 'NUMBER', mode: 'IN' }],
      }),
    (e) => e.code === 'E_DEBUG_ILLEGAL_VALUE',
  );
});

test('target aceita identificador já citado com escape de aspas (FR-8)', () => {
  const call = buildTargetCall({
    owner: 'QC',
    name: '"Proc X"',
    type: 'PROCEDURE',
    values: [],
  });
  assert.strictEqual(call.sql, 'begin "QC"."Proc X"; end;');
  assert.throws(
    () => buildTargetCall({ owner: 'QC', name: '"sem fim', type: 'PROCEDURE' }),
    (e) => e.code === 'E_DEBUG_WRAPPED',
  );
});

// ---------------------------------------------------------------------------
// operações de sessão (FR-14): breakpoints, variáveis, backtrace
// ---------------------------------------------------------------------------
const PROGRAM = { namespace: 1, name: 'DBG_POC_PROC', owner: 'QC_DEBUG_TEST' };

test('debugBreakpoint set suspenso aplica e devolve breakpoint verificado', async () => {
  const h = makeHarness();
  const res = await startDebugSession(h.deps, startInput({ breakpoints: [] }));
  const r = await debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 20);
  assert.deepStrictEqual(r, { breakpoint: 7, verified: true, reason: 'success' });
  const entry = h.registry.get(res.debugId);
  assert.strictEqual(entry.breakpoints.length, 1);
  assert.strictEqual(entry.breakpoints[0].spec.line, 20);
  assert.strictEqual(entry.breakpoints[0].breakpoint, 7);
  assert.strictEqual(entry.breakpoints[0].pending, undefined);
});

test('debugBreakpoint set rodando bufferiza e aplica no próximo stop', async () => {
  const h = makeHarness({
    continue: {
      outBinds: outBinds({ out_ret: 0, out_reason: 3, out_line: 12 }),
    },
  });
  const res = await startDebugSession(h.deps, startInput({ breakpoints: [] }));
  const entry = h.registry.get(res.debugId);
  entry.state = 'running';
  const buffered = await debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 21);
  assert.deepStrictEqual(buffered, {
    breakpoint: null,
    verified: false,
    reason: 'buffered',
  });
  assert.strictEqual(entry.breakpoints[0].pending, true);
  assert.strictEqual(
    h.events.filter((e) => e.includes('dbms_debug.set_breakpoint')).length,
    0,
  );

  entry.state = 'suspended';
  await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(entry.breakpoints[0].pending, false);
  assert.strictEqual(entry.breakpoints[0].breakpoint, 7);
  assert.strictEqual(entry.breakpoints[0].verified, true);
  assert.strictEqual(
    h.events.filter((e) => e.includes('dbms_debug.set_breakpoint')).length,
    1,
  );
});

test('debugBreakpoint delete usa o número guardado e remove do registry', async () => {
  const h = makeHarness();
  const res = await startDebugSession(h.deps, startInput({ breakpoints: [] }));
  await debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 20);
  const r = await debugBreakpoint(h.deps, res.debugId, 'delete', PROGRAM, 20, 7);
  assert.strictEqual(r.breakpoint, 7);
  assert.strictEqual(r.verified, true);
  assert.strictEqual(h.registry.get(res.debugId).breakpoints.length, 0);
});

// ---------------------------------------------------------------------------
// package body: SET_BREAKPOINT pode devolver breakpoint#=0 (POC/B3). O slot
// efetivo vem de SHOW_BREAKPOINTS(table) e é ele que DELETE/ENABLE usam.
// ---------------------------------------------------------------------------
const PKG_BP = { namespace: 2, name: 'DBG_POC_PKG', owner: 'QC_DEBUG_TEST', line: 5 };
const PKG_PROGRAM = { namespace: 2, name: 'DBG_POC_PKG', owner: 'QC_DEBUG_TEST' };
const SHOW_PKG_BP = {
  outBinds: {
    out_count: 1,
    out_listing: '1|QC_DEBUG_TEST|DBG_POC_PKG|5|1|\n',
  },
};

test('package body: bp#=0 no start resolve o slot por SHOW_BREAKPOINTS (B3)', async () => {
  const h = makeHarness({
    breakpointNumber: 0,
    showBreakpoints: SHOW_PKG_BP,
  });
  const res = await startDebugSession(
    h.deps,
    startInput({ name: 'DBG_POC_PKG', type: 'PACKAGE', breakpoints: [PKG_BP] }),
  );
  const entry = h.registry.get(res.debugId);
  assert.deepStrictEqual(entry.breakpoints, [
    { spec: PKG_BP, breakpoint: 1, verified: true },
  ]);
  assert.ok(
    h.events.some((e) => e.includes('show_breakpoints')),
    'SHOW_BREAKPOINTS deve resolver o slot 0',
  );
});

test('package body: delete resolve o slot guardado 0 por SHOW_BREAKPOINTS', async () => {
  const ops = [];
  const h = makeHarness({
    breakpointNumber: 0,
    showBreakpoints: SHOW_PKG_BP,
    onBreakpointOp: (op, binds) => ops.push({ op, bp: binds.bp }),
  });
  const res = await startDebugSession(
    h.deps,
    startInput({ name: 'DBG_POC_PKG', type: 'PACKAGE', breakpoints: [PKG_BP] }),
  );
  const r = await debugBreakpoint(h.deps, res.debugId, 'delete', PKG_PROGRAM, 5);
  assert.strictEqual(r.breakpoint, 1);
  assert.strictEqual(r.verified, true);
  assert.deepStrictEqual(ops, [{ op: 'delete', bp: 1 }]);
  assert.strictEqual(h.registry.get(res.debugId).breakpoints.length, 0);
});

test('package body: delete recusado mantém o breakpoint no registry', async () => {
  const h = makeHarness({
    breakpointNumber: 0,
    showBreakpoints: SHOW_PKG_BP,
    breakpointOpRet: 8,
  });
  const res = await startDebugSession(
    h.deps,
    startInput({ name: 'DBG_POC_PKG', type: 'PACKAGE', breakpoints: [PKG_BP] }),
  );
  const r = await debugBreakpoint(h.deps, res.debugId, 'delete', PKG_PROGRAM, 5);
  assert.strictEqual(r.verified, false);
  assert.strictEqual(h.registry.get(res.debugId).breakpoints.length, 1);
});

test('package body: primeiro stop reconcilia o slot quando SHOW_BREAKPOINTS falha', async () => {
  const h = makeHarness({
    breakpointNumber: 0,
    showBreakpoints: { outBinds: { out_count: 0, out_listing: null } },
    continue: {
      outBinds: outBinds({
        out_ret: 0,
        out_reason: 3,
        out_line: 5,
        out_breakpoint: 4,
        out_p_ns: 2,
        out_p_name: 'DBG_POC_PKG',
        out_p_entry: 'INNER',
      }),
    },
  });
  const res = await startDebugSession(
    h.deps,
    startInput({ name: 'DBG_POC_PKG', type: 'PACKAGE', breakpoints: [PKG_BP] }),
  );
  const entry = h.registry.get(res.debugId);
  assert.strictEqual(entry.breakpoints[0].breakpoint, 0);
  assert.strictEqual(entry.breakpoints[0].verified, false);
  await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(entry.breakpoints[0].breakpoint, 4);
  assert.strictEqual(entry.breakpoints[0].verified, true);
});

test('debugVariables devolve nome/valor/status e repassa o frame', async () => {
  let frames = [];
  const h = makeHarness({
    getValue: (sql, binds) => {
      frames.push(binds.frame);
      if (binds.name === 'V_NULL') return { outBinds: { out_ret: 32, out_val: null } };
      return { outBinds: { out_ret: 0, out_val: 'abc' } };
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const vars = await debugVariables(h.deps, res.debugId, ['V_A', 'V_NULL'], 2);
  assert.deepStrictEqual(vars, [
    { name: 'V_A', value: 'abc', status: 'success' },
    { name: 'V_NULL', value: null, status: 'error_nullvalue' },
  ]);
  assert.deepStrictEqual(frames, [2, 2]);
});

test('debugVariables limita a concorrência a 8 e preserva a ordem', async () => {
  let active = 0;
  let maxActive = 0;
  const h = makeHarness({
    getValue: async (sql, binds) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { outBinds: { out_ret: 0, out_val: binds.name } };
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const names = Array.from({ length: 10 }, (_, i) => `V${i}`);
  const vars = await debugVariables(h.deps, res.debugId, names);
  assert.strictEqual(maxActive, 8);
  assert.deepStrictEqual(vars.map((v) => v.name), names);
});

test('debugBacktrace usa a tabela de frames quando disponível', async () => {
  const h = makeHarness({
    backtrace: {
      outBinds: {
        out_listing:
          '1|||0|0|<hidden>\n2|QC_DEBUG_TEST|DBG_POC_PROC|12|7|\n',
      },
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const bt = await debugBacktrace(h.deps, res.debugId);
  assert.strictEqual(bt.source, 'table');
  assert.strictEqual(bt.frames.length, 2);
  assert.strictEqual(bt.frames[1].name, 'DBG_POC_PROC');
  assert.strictEqual(bt.frames[1].line, 12);
});

test('debugBacktrace degrada para listing quando a tabela vem vazia', async () => {
  const h = makeHarness({
    backtrace: { outBinds: { out_listing: '' } },
  });
  const res = await startDebugSession(h.deps, startInput());
  const bt = await debugBacktrace(h.deps, res.debugId);
  assert.strictEqual(bt.source, 'listing');
  assert.deepStrictEqual(bt.frames, []);
});

test('operações de inspeção recusam sessão não encontrada', async () => {
  const h = makeHarness();
  await assert.rejects(
    () => debugVariables(h.deps, 'dbg_missing', ['V_A']),
    (e) => e.code === 'E_DEBUG_NOT_FOUND',
  );
  await assert.rejects(
    () => debugBacktrace(h.deps, 'dbg_missing'),
    (e) => e.code === 'E_DEBUG_NOT_FOUND',
  );
  await assert.rejects(
    () => debugBreakpoint(h.deps, 'dbg_missing', 'set', PROGRAM, 1),
    (e) => e.code === 'E_DEBUG_NOT_FOUND',
  );
});

test('debugBreakpoint delete rodando bufferiza e aplica no próximo stop', async () => {
  const h = makeHarness({
    continue: { outBinds: outBinds({ out_ret: 0, out_reason: 3, out_line: 12 }) },
  });
  const res = await startDebugSession(h.deps, startInput({ breakpoints: [] }));
  await debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 20);
  const entry = h.registry.get(res.debugId);
  entry.state = 'running';
  const buffered = await debugBreakpoint(h.deps, res.debugId, 'delete', PROGRAM, 20, 7);
  assert.deepStrictEqual(buffered, {
    breakpoint: 7,
    verified: false,
    reason: 'buffered',
  });
  assert.strictEqual(
    h.events.filter((e) => e.includes('dbms_debug.delete_breakpoint')).length,
    0,
  );

  entry.state = 'suspended';
  await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(
    h.events.filter((e) => e.includes('dbms_debug.delete_breakpoint')).length,
    1,
  );
  assert.strictEqual(entry.breakpoints.length, 0);
});

test('debugBreakpoint disable rodando bufferiza e aplica no próximo stop', async () => {
  const h = makeHarness({
    continue: { outBinds: outBinds({ out_ret: 0, out_reason: 3, out_line: 12 }) },
  });
  const res = await startDebugSession(h.deps, startInput({ breakpoints: [] }));
  await debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 20);
  const entry = h.registry.get(res.debugId);
  entry.state = 'running';
  await debugBreakpoint(h.deps, res.debugId, 'disable', PROGRAM, 20, 7);
  assert.strictEqual(
    h.events.filter((e) => e.includes('dbms_debug.disable_breakpoint')).length,
    0,
  );
  entry.state = 'suspended';
  await continueDebugSession(h.deps, res.debugId, 0);
  assert.strictEqual(
    h.events.filter((e) => e.includes('dbms_debug.disable_breakpoint')).length,
    1,
  );
  assert.strictEqual(entry.breakpoints[0].verified, true);
});

test('teardown marca targetClosed=false quando close estoura o teto', async () => {
  const h = makeHarness({ closeHangs: true });
  const res = await startDebugSession(h.deps, startInput());
  const stopped = await stopDebugSession(h.deps, res.debugId);
  assert.strictEqual(stopped.targetClosed, false);
  assert.strictEqual(stopped.supervisorClosed, false);
  assert.strictEqual(stopped.ok, false);
});

test('start reaplica OER breakpoints e devolve a lista efetiva', async () => {
  let calls = 0;
  const h = makeHarness({
    oer: () => {
      calls++;
      return { outBinds: { out_ret: 0 } };
    },
  });
  const res = await startDebugSession(
    h.deps,
    startInput({ oerBreakpoints: [1403, 6510] }),
  );
  assert.strictEqual(calls, 2);
  assert.deepStrictEqual(res.oerBreakpoints, [1403, 6510]);
});

test('Stop durante openSession cancela o Start e fecha os handles', async () => {
  const h = makeHarness({ openDelayMs: 25 });
  const startPromise = startDebugSession(h.deps, startInput());
  await new Promise((resolve) => setTimeout(resolve, 5));
  const entry = h.registry.values()[0];
  assert.ok(entry, 'entrada reservada antes do I/O');
  const stopPromise = stopDebugSession(h.deps, entry.debugId);
  const [startResult, stopResult] = await Promise.allSettled([startPromise, stopPromise]);
  assert.strictEqual(startResult.status, 'rejected');
  assert.strictEqual(startResult.reason.code, 'E_DEBUG_ABORTED');
  assert.strictEqual(stopResult.status, 'fulfilled');
  assert.strictEqual(h.registry.size, 0);
  assert.ok(h.closes.includes('target'), 'alvo aberto durante o Start foi fechado');
});

test('continue converte error_communication=29 em E_DEBUG_COMMUNICATION', async () => {
  const h = makeHarness({
    continue: { outBinds: outBinds({ out_ret: 29, out_reason: null }) },
  });
  const res = await startDebugSession(h.deps, startInput());
  await assert.rejects(
    () => continueDebugSession(h.deps, res.debugId, 0),
    (e) => e.code === 'E_DEBUG_COMMUNICATION',
  );
  assert.strictEqual(h.registry.get(res.debugId).state, 'running');
});

test('debugVariables propaga error_communication=29 em vez de virar item', async () => {
  const h = makeHarness({
    getValue: () => ({ outBinds: { out_ret: 29, out_val: null } }),
  });
  const res = await startDebugSession(h.deps, startInput());
  await assert.rejects(
    () => debugVariables(h.deps, res.debugId, ['V_A']),
    (e) => e.code === 'E_DEBUG_COMMUNICATION',
  );
});

test('debugOerBreakpoint propaga error_communication=29', async () => {
  const h = makeHarness({ oer: () => ({ outBinds: { out_ret: 29 } }) });
  const res = await startDebugSession(h.deps, startInput());
  await assert.rejects(
    () => debugOerBreakpoint(h.deps, res.debugId, 'add', 1403),
    (e) => e.code === 'E_DEBUG_COMMUNICATION',
  );
});

test('debugBreakpoint propaga error_communication=29', async () => {
  const h = makeHarness({ breakpointRet: 29 });
  const res = await startDebugSession(h.deps, startInput({ breakpoints: [] }));
  await assert.rejects(
    () => debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 20),
    (e) => e.code === 'E_DEBUG_COMMUNICATION',
  );
});

// ---------------------------------------------------------------------------
// OER breakpoints (PRD-006 / FR-1)
// ---------------------------------------------------------------------------
test('debugOerBreakpoint adiciona, lista, duplicado é no-op e remove', async () => {
  let setCalls = 0;
  let deleteCalls = 0;
  const h = makeHarness({
    oer: (sql) => {
      if (/set_oer_breakpoint/i.test(sql)) setCalls++;
      else deleteCalls++;
      return { outBinds: { out_ret: 0 } };
    },
  });
  const res = await startDebugSession(h.deps, startInput());

  const added = await debugOerBreakpoint(h.deps, res.debugId, 'add', 1403);
  assert.deepStrictEqual(added.oers, [1403]);
  const duplicate = await debugOerBreakpoint(h.deps, res.debugId, 'add', 1403);
  assert.deepStrictEqual(duplicate.oers, [1403]);
  assert.strictEqual(setCalls, 1, 'duplicado não chama SET_OER_BREAKPOINT de novo');

  const listed = await debugOerBreakpoint(h.deps, res.debugId, 'list');
  assert.deepStrictEqual(listed.oers, [1403]);

  const removed = await debugOerBreakpoint(h.deps, res.debugId, 'remove', 1403);
  assert.deepStrictEqual(removed.oers, []);
  assert.strictEqual(deleteCalls, 1);
});

test('debugOerBreakpoint trata error_no_such_breakpt ao remover OER ausente', async () => {
  const h = makeHarness();
  const res = await startDebugSession(h.deps, startInput());
  const result = await debugOerBreakpoint(h.deps, res.debugId, 'remove', 6510);
  assert.deepStrictEqual(result.oers, []);
  assert.strictEqual(result.message, 'error_no_such_breakpt');
  assert.strictEqual(
    h.events.filter((e) => e.includes('delete_oer_breakpoint')).length,
    0,
  );
});

test('debugOerBreakpoint só aceita operação com a sessão suspensa', async () => {
  const h = makeHarness();
  const res = await startDebugSession(h.deps, startInput());
  h.registry.get(res.debugId).state = 'running';
  await assert.rejects(
    () => debugOerBreakpoint(h.deps, res.debugId, 'add', 1403),
    (e) => e.code === 'E_DEBUG_NOT_SUSPENDED' && /suspens/i.test(e.message),
  );
});

test('continue usa máscara 46 com OER ativo e volta a 14 sem OER', async () => {
  const seen = [];
  const h = makeHarness({
    continue: { outBinds: outBinds({ out_ret: 0, out_reason: 3, out_line: 12 }) },
    onContinue: (binds) => seen.push(binds.info_requested.val),
  });
  const res = await startDebugSession(h.deps, startInput());
  await debugOerBreakpoint(h.deps, res.debugId, 'add', 1403);
  await continueDebugSession(h.deps, res.debugId, 0);
  await debugOerBreakpoint(h.deps, res.debugId, 'remove', 1403);
  await continueDebugSession(h.deps, res.debugId, 0);
  assert.deepStrictEqual(seen, [DEBUG_INFO_OER, 14]);
});

test('debugOerBreakpoint limpa a lista quando o Probe devolve error_no_such_breakpt', async () => {
  const h = makeHarness({
    oer: (sql) =>
      /delete_oer_breakpoint/i.test(sql)
        ? { outBinds: { out_ret: 13 } }
        : { outBinds: { out_ret: 0 } },
  });
  const res = await startDebugSession(h.deps, startInput());
  await debugOerBreakpoint(h.deps, res.debugId, 'add', 1403);
  const removed = await debugOerBreakpoint(h.deps, res.debugId, 'remove', 1403);
  assert.deepStrictEqual(removed.oers, []);
});

test('debugOerBreakpoint não adiciona quando o Probe recusa', async () => {
  const h = makeHarness({
    oer: () => ({ outBinds: { out_ret: 8 } }),
  });
  const res = await startDebugSession(h.deps, startInput());
  const result = await debugOerBreakpoint(h.deps, res.debugId, 'add', 1403);
  assert.deepStrictEqual(result.oers, []);
  assert.strictEqual(result.message, 'error_other');
});

// ---------------------------------------------------------------------------
// ignorar código externo (PRD-006 / FR-2)
// ---------------------------------------------------------------------------
test('continueWithExternalSkip atravessa owner externo e para no schema alvo', async () => {
  let calls = 0;
  const h = makeHarness({
    continue: () => {
      calls++;
      const external = calls === 1;
      return {
        outBinds: outBinds({
          out_ret: 0,
          out_reason: 3,
          out_line: external ? 4 : 12,
          out_p_owner: external ? 'SYS' : 'QC_DEBUG_TEST',
          out_p_name: external ? 'DBMS_OUTPUT' : 'DBG_POC_PROC',
        }),
      };
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const result = await continueDebugSessionWithSkip(
    h.deps,
    res.debugId,
    DEBUG_BREAKFLAGS.anyCall,
    14,
    true,
  );
  assert.strictEqual(calls, 2);
  assert.strictEqual(result.stop.runInfo.program.owner, 'QC_DEBUG_TEST');
  assert.deepStrictEqual(result.skippedExternal, {
    owner: 'SYS',
    unit: 'DBMS_OUTPUT',
  });
});

test('continueWithExternalSkip desligado para no código externo', async () => {
  let calls = 0;
  const h = makeHarness({
    continue: () => {
      calls++;
      return {
        outBinds: outBinds({
          out_ret: 0,
          out_reason: 3,
          out_line: 4,
          out_p_owner: 'SYS',
          out_p_name: 'DBMS_OUTPUT',
        }),
      };
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const result = await continueDebugSessionWithSkip(
    h.deps,
    res.debugId,
    0,
    14,
    false,
  );
  assert.strictEqual(calls, 1);
  assert.strictEqual(result.stop.runInfo.program.owner, 'SYS');
  assert.strictEqual(result.skippedExternal, undefined);
});

test('continueWithExternalSkip nunca pula owner NULL nem OER', async () => {
  let calls = 0;
  const h = makeHarness({
    continue: () => {
      calls++;
      return calls === 1
        ? {
            outBinds: outBinds({
              out_ret: 0,
              out_reason: 3,
              out_line: 1,
              out_p_owner: null,
              out_p_name: null,
            }),
          }
        : {
            outBinds: outBinds({
              out_ret: 0,
              out_reason: 26,
              out_oer: 1403,
              out_line: 4,
              out_p_owner: 'SYS',
              out_p_name: 'DBMS_OUTPUT',
            }),
          };
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const nullOwner = await continueDebugSessionWithSkip(h.deps, res.debugId, 0, 14, true);
  assert.strictEqual(nullOwner.stop.runInfo.program.owner, null);
  assert.strictEqual(calls, 1);
  const oer = await continueDebugSessionWithSkip(h.deps, res.debugId, 0, 14, true);
  assert.strictEqual(oer.stop.runInfo.reason, 26);
  assert.strictEqual(calls, 2);
});

test('continueWithExternalSkip para após 20 iterações e avisa', async () => {
  let calls = 0;
  const h = makeHarness({
    continue: () => {
      calls++;
      return {
        outBinds: outBinds({
          out_ret: 0,
          out_reason: 3,
          out_line: 4,
          out_p_owner: 'SYS',
          out_p_name: 'DBMS_OUTPUT',
        }),
      };
    },
  });
  const res = await startDebugSession(h.deps, startInput());
  const result = await continueDebugSessionWithSkip(h.deps, res.debugId, 0, 14, true);
  assert.strictEqual(calls, 20);
  assert.strictEqual(result.skipLimit, true);
  assert.strictEqual(result.stop.runInfo.program.owner, 'SYS');
});

test('closeAllDebugSessions continua após falha individual de close', async () => {
  const registry = new DebugRegistry();
  const entry = (debugId, close) => ({
    debugId,
    tabId: `tab-${debugId}`,
    connectionId: 'conn-1',
    state: 'running',
    oracleDebugSessionId: null,
    target: null,
    supervisor: null,
    runInfo: null,
    lastBreakflags: null,
    breakpoints: [],
    pendingOps: [],
    targetHandle: {
      sessionId: 'target-session',
      sid: 1,
      serial: 1,
      conn: { async execute() { return { outBinds: {} }; } },
      close,
    },
    supervisorHandle: null,
    targetRun: null,
    targetResult: undefined,
    targetError: undefined,
    returnType: null,
    oerBreakpoints: [],
    targetSchema: 'QC_DEBUG_TEST',
  });
  registry.add(entry('a', async () => {}));
  registry.add(entry('b', () => { throw new Error('close boom'); }));
  const deps = {
    registry,
    teardownTimeoutMs: 50,
    log: () => {},
    openSession: async () => { throw new Error('não usado'); },
  };
  const count = await closeAllDebugSessions(deps);
  assert.strictEqual(count, 1, 'conta apenas o close confirmado');
  assert.strictEqual(registry.has('a'), false);
  assert.strictEqual(registry.has('b'), true, 'falha permanece para retry');
});

test('debugBreakpoint com OCTOBASE_DEBUG_LINE_MAP consulta GET_LINE_MAP e marca fantasma', async () => {
  const h = makeHarness({
    lineMap: {
      outBinds: {
        out_ret: 0,
        out_maxline: 16,
        out_n: 1,
        out_map: Buffer.from([0b10000000, 0]),
      },
    },
  });
  h.deps.lineMapEnabled = true;
  const res = await startDebugSession(h.deps, startInput({ breakpoints: [] }));
  const executable = await debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 1);
  assert.strictEqual(executable.executable, true);
  const ghost = await debugBreakpoint(h.deps, res.debugId, 'set', PROGRAM, 2);
  assert.strictEqual(ghost.executable, false);
  assert.strictEqual(
    h.events.filter((e) => e.includes('get_line_map')).length,
    2,
  );
});

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------
(async () => {
  let passed = 0;
  const failures = [];
  for (const [name, fn] of tests) {
    try {
      await withTestTimeout(Promise.resolve().then(() => fn()));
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
