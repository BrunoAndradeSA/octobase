/** Testes dos guards de robustez do debug (PRD-006).
 *  Rodar via: npm run test:debug-robustness.
 *  Sem Electron/Oracle: helpers puros usados pelo main. */
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');

const {
  shutdownSequence,
  installDebugReloadGuard,
  debugLeakWarning,
  isCommunicationError,
  lineIsExecutable,
  shouldSkipExternal,
} = require('../../.tmp/debugrobustness/robustness.js');

const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

// ---------------------------------------------------------------------------
// shutdown
// ---------------------------------------------------------------------------
test('shutdownSequence aborta debugs antes de fechar sessões e loga o total', async () => {
  const order = [];
  const result = await shutdownSequence({
    abortDebugs: async () => {
      order.push('debugs');
      return 2;
    },
    closeSessions: async () => {
      order.push('sessions');
      return 3;
    },
    timeoutMs: 100,
    log: (line) => order.push(line),
  });
  assert.deepStrictEqual(order.slice(0, 2), ['debugs', 'sessions']);
  assert.match(order[2], /3 sessões fechadas, 2 debugs abortados/);
  assert.deepStrictEqual(result, { debugs: 2, sessions: 3, timedOut: false });
});

test('shutdownSequence não deixa falha de debug impedir o fechamento das sessões', async () => {
  let sessionsClosed = 0;
  const result = await shutdownSequence({
    abortDebugs: async () => {
      throw new Error('debug boom');
    },
    closeSessions: async () => {
      sessionsClosed++;
      return 1;
    },
    timeoutMs: 100,
    log: () => {},
  });
  assert.strictEqual(sessionsClosed, 1);
  assert.strictEqual(result.debugs, 0);
  assert.strictEqual(result.sessions, 1);
});

test('shutdownSequence respeita o teto e segue para as sessões', async () => {
  let sessionsClosed = 0;
  const result = await shutdownSequence({
    abortDebugs: () => new Promise(() => {}),
    closeSessions: async () => {
      sessionsClosed++;
      return 1;
    },
    timeoutMs: 10,
    log: () => {},
  });
  assert.strictEqual(sessionsClosed, 1);
  assert.strictEqual(result.timedOut, true);
});

// ---------------------------------------------------------------------------
// reload / crash do renderer
// ---------------------------------------------------------------------------
test('installDebugReloadGuard ignora o load inicial e aborta no reload', () => {
  const wc = new EventEmitter();
  const calls = [];
  const dispose = installDebugReloadGuard(wc, (reason) => calls.push(reason));

  wc.emit('did-start-loading');
  assert.deepStrictEqual(calls, [], 'load inicial não aborta');
  wc.emit('did-finish-load');
  wc.emit('did-start-loading');
  assert.deepStrictEqual(calls, ['reload']);

  dispose();
  wc.emit('did-start-loading');
  assert.deepStrictEqual(calls, ['reload'], 'dispose remove os listeners');
});

test('installDebugReloadGuard aborta uma vez em render-process-gone/destroyed', () => {
  const wc = new EventEmitter();
  const calls = [];
  installDebugReloadGuard(wc, (reason) => calls.push(reason));
  wc.emit('did-finish-load');
  wc.emit('render-process-gone', {}, { reason: 'crashed' });
  wc.emit('destroyed');
  assert.deepStrictEqual(calls, ['render-process-gone']);
});

test('installDebugReloadGuard volta a abortar após um novo load completo', () => {
  const wc = new EventEmitter();
  const calls = [];
  installDebugReloadGuard(wc, (reason) => calls.push(reason));
  wc.emit('did-finish-load');
  wc.emit('did-start-loading');
  wc.emit('did-finish-load');
  wc.emit('did-start-loading');
  assert.deepStrictEqual(calls, ['reload', 'reload']);
});

// ---------------------------------------------------------------------------
// vazamento / comunicação
// ---------------------------------------------------------------------------
test('debugLeakWarning só avisa quando sobra sessão octobase:debug-%', () => {
  assert.strictEqual(debugLeakWarning(0, 'dbg_1'), null);
  const warning = debugLeakWarning(2, 'dbg_1');
  assert.match(warning, /octobase:debug-%/);
  assert.match(warning, /2/);
  assert.match(warning, /dbg_1/);
});

test('isCommunicationError reconhece timeout e quedas ORA de rede', () => {
  assert.strictEqual(isCommunicationError({ code: 'E_DEBUG_TIMEOUT' }), true);
  assert.strictEqual(
    isCommunicationError({ message: 'ORA-03113: end-of-file on communication channel' }),
    true,
  );
  assert.strictEqual(
    isCommunicationError({ message: 'ORA-03114: not connected to ORACLE' }),
    true,
  );
  assert.strictEqual(
    isCommunicationError({ message: 'ORA-12537: TNS:connection closed' }),
    true,
  );
  assert.strictEqual(isCommunicationError({ code: 'E_DEBUG_WRAPPED' }), false);
  assert.strictEqual(isCommunicationError(new Error('linha inválida')), false);
});

// ---------------------------------------------------------------------------
// skip externo / line map
// ---------------------------------------------------------------------------
test('shouldSkipExternal compara owner com o schema e nunca pula NULL/OER', () => {
  assert.strictEqual(shouldSkipExternal('SYS', 'QC', 3), true);
  assert.strictEqual(shouldSkipExternal('QC', 'QC', 3), false);
  assert.strictEqual(shouldSkipExternal('qc', 'QC', 3), false);
  assert.strictEqual(shouldSkipExternal(null, 'QC', 3), false);
  assert.strictEqual(shouldSkipExternal('SYS', 'QC', 26), false);
  assert.strictEqual(shouldSkipExternal('SYS', 'QC', 11), false);
  assert.strictEqual(shouldSkipExternal('SYS', 'QC', 16), false);
});

test('lineIsExecutable lê o bitmap do GET_LINE_MAP (MSB primeiro)', () => {
  const map = Buffer.from([0b10000000, 0b01000000]);
  assert.strictEqual(lineIsExecutable(map, 1), true);
  assert.strictEqual(lineIsExecutable(map, 2), false);
  assert.strictEqual(lineIsExecutable(map, 9), false);
  assert.strictEqual(lineIsExecutable(map, 10), true);
  assert.strictEqual(lineIsExecutable(map, 17), null);
  assert.strictEqual(lineIsExecutable(null, 1), null);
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
