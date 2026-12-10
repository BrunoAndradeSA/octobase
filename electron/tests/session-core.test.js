/** Testes do core puro do modal de conexões ativas (src/sessions/sessionCore.ts).
 *  Rodar via: npm run test:session-core (compila em .tmp/sessions). */
'use strict';
const assert = require('assert');
const {
  DEFAULT_STUCK_SECONDS,
  canKillSession,
  classifySession,
  formatElapsed,
  isOctoBaseSession,
  matchesSessionFilters,
  nextSessionSort,
  sortSessions,
} = require('../../.tmp/sessions/sessions/sessionCore.js');

const base = {
  sid: 10, serial: 20, username: 'APP', osuser: 'bruno', program: 'electron',
  module: 'OctoBase', action: 'SQL Window', status: 'ACTIVE', state: 'WAITING',
  lastCallEt: 0, blockingSession: null, blockingSessionStatus: 'NOT IN WAIT',
  blockingCount: 0, event: 'SQL*Net message to client', waitClass: 'Network',
  secondsInWait: 0, machine: 'host', clientIdentifier: 'octobase:s-1',
  clientInfo: 'Oracle Docker SYSDBA', logonTime: '2026-11-16 10:00:00', isCurrent: false,
};

assert.strictEqual(DEFAULT_STUCK_SECONDS, 60);
assert.strictEqual(classifySession(base), 'active');
assert.strictEqual(classifySession({ ...base, lastCallEt: 59 }), 'active');
assert.strictEqual(classifySession({ ...base, lastCallEt: 60 }), 'possible-stuck');
assert.strictEqual(classifySession({ ...base, lastCallEt: 61 }), 'possible-stuck');
assert.strictEqual(classifySession({ ...base, lastCallEt: 600 }), 'possible-stuck');
assert.strictEqual(classifySession({ ...base, status: 'INACTIVE', lastCallEt: 600 }), 'inactive');
assert.strictEqual(classifySession({ ...base, blockingSession: 9, blockingCount: 4 }), 'blocked');
assert.strictEqual(classifySession({ ...base, status: 'KILLED' }), 'ending');
assert.strictEqual(classifySession({ ...base, status: 'SNIPED' }), 'ending');

assert.strictEqual(matchesSessionFilters(base, { program: 'electron', user: '', minSeconds: 0 }), true);
assert.strictEqual(matchesSessionFilters(base, { program: 'sql window', user: '', minSeconds: 0 }), true);
assert.strictEqual(matchesSessionFilters(base, { program: 'octobase', user: '', minSeconds: 0 }), true);
assert.strictEqual(matchesSessionFilters(base, { program: 'nao-existe', user: '', minSeconds: 0 }), false);
assert.strictEqual(matchesSessionFilters(base, { program: '', user: 'app', minSeconds: 0 }), true);
assert.strictEqual(matchesSessionFilters(base, { program: '', user: 'bruno', minSeconds: 0 }), true);
assert.strictEqual(matchesSessionFilters(base, { program: '', user: 'BRUNO', minSeconds: 0 }), true);
assert.strictEqual(matchesSessionFilters(base, { program: '', user: 'run', minSeconds: 0 }), true);
assert.strictEqual(matchesSessionFilters(base, { program: '', user: 'outro', minSeconds: 0 }), false);
assert.strictEqual(
  matchesSessionFilters({ ...base, username: null, osuser: null }, { program: '', user: 'bruno', minSeconds: 0 }),
  false,
);
assert.strictEqual(matchesSessionFilters({ ...base, lastCallEt: 60 }, { program: '', user: '', minSeconds: 60 }), true);
assert.strictEqual(matchesSessionFilters({ ...base, lastCallEt: 59 }, { program: '', user: '', minSeconds: 60 }), false);
assert.strictEqual(
  matchesSessionFilters(
    { ...base, program: null, module: null, action: null, username: null },
    { program: '', user: '', minSeconds: 0 },
  ),
  true,
);
assert.strictEqual(
  matchesSessionFilters(base, { program: '   ', user: '  ', minSeconds: -10 }),
  true,
);
assert.strictEqual(
  matchesSessionFilters(base, { program: '', user: '', minSeconds: Number.NaN }),
  true,
);

/* Ordenação local em 3 estados (asc → desc → original). */
assert.deepStrictEqual(nextSessionSort(null, 'sid'), { key: 'sid', dir: 'asc' });
assert.deepStrictEqual(nextSessionSort({ key: 'sid', dir: 'asc' }, 'sid'), { key: 'sid', dir: 'desc' });
assert.strictEqual(nextSessionSort({ key: 'sid', dir: 'desc' }, 'sid'), null);
assert.deepStrictEqual(nextSessionSort({ key: 'sid', dir: 'desc' }, 'time'), { key: 'time', dir: 'asc' });

const byNameRows = [
  { ...base, sid: 1, username: 'beta', osuser: 'zeca' },
  { ...base, sid: 2, username: null, osuser: 'ana' },
  { ...base, sid: 3, username: 'Alpha', osuser: 'bruno' },
];
assert.deepStrictEqual(
  sortSessions(byNameRows, { key: 'username', dir: 'asc' }).map(s => s.sid),
  [3, 1, 2],
);
assert.deepStrictEqual(
  sortSessions(byNameRows, { key: 'username', dir: 'desc' }).map(s => s.sid),
  [2, 1, 3],
);
assert.deepStrictEqual(
  sortSessions(
    [
      { ...base, sid: 1, username: 'APP', osuser: 'zeca' },
      { ...base, sid: 2, username: 'app', osuser: 'bruno' },
    ],
    { key: 'username', dir: 'asc' },
  ).map(s => s.sid),
  [2, 1],
);

const bySidRows = [
  { ...base, sid: 10, serial: 1 },
  { ...base, sid: 2, serial: 9 },
  { ...base, sid: 2, serial: 3 },
];
assert.deepStrictEqual(
  sortSessions(bySidRows, { key: 'sid', dir: 'asc' }).map(s => `${s.sid}:${s.serial}`),
  ['2:3', '2:9', '10:1'],
);
assert.deepStrictEqual(
  sortSessions(bySidRows, { key: 'sid', dir: 'desc' }).map(s => `${s.sid}:${s.serial}`),
  ['10:1', '2:9', '2:3'],
);

const byProgramRows = [
  { ...base, sid: 1, program: 'sqlplus' },
  { ...base, sid: 2, program: null },
  { ...base, sid: 3, program: 'Electron' },
];
assert.deepStrictEqual(
  sortSessions(byProgramRows, { key: 'program', dir: 'asc' }).map(s => s.sid),
  [3, 1, 2],
);
assert.deepStrictEqual(
  sortSessions(byProgramRows, { key: 'program', dir: 'desc' }).map(s => s.sid),
  [2, 1, 3],
);

const situationRows = [
  { ...base, sid: 1, status: 'INACTIVE', lastCallEt: 0 },
  { ...base, sid: 2, status: 'ACTIVE', lastCallEt: 5 },
  { ...base, sid: 3, status: 'KILLED' },
  { ...base, sid: 4, status: 'ACTIVE', lastCallEt: 60 },
  { ...base, sid: 5, blockingSession: 9 },
];
assert.deepStrictEqual(
  sortSessions(situationRows, { key: 'situation', dir: 'asc' }).map(s => s.sid),
  [5, 4, 3, 2, 1],
);
assert.deepStrictEqual(
  sortSessions(situationRows, { key: 'situation', dir: 'desc' }).map(s => s.sid),
  [1, 2, 3, 4, 5],
);

const timeRows = [
  { ...base, sid: 1, lastCallEt: 30 },
  { ...base, sid: 2, lastCallEt: 5 },
  { ...base, sid: 3, lastCallEt: 60 },
];
assert.deepStrictEqual(
  sortSessions(timeRows, { key: 'time', dir: 'asc' }).map(s => s.sid),
  [2, 1, 3],
);
assert.deepStrictEqual(
  sortSessions(timeRows, { key: 'time', dir: 'desc' }).map(s => s.sid),
  [3, 1, 2],
);

const waitRows = [
  { ...base, sid: 1, secondsInWait: 5 },
  { ...base, sid: 2, secondsInWait: null },
  { ...base, sid: 3, secondsInWait: 1 },
  { ...base, sid: 4, secondsInWait: 5 },
];
assert.deepStrictEqual(
  sortSessions(waitRows, { key: 'wait', dir: 'asc' }).map(s => s.sid),
  [3, 1, 4, 2],
);
assert.deepStrictEqual(
  sortSessions(waitRows, { key: 'wait', dir: 'desc' }).map(s => s.sid),
  [2, 1, 4, 3],
);

const blockRows = [
  { ...base, sid: 1, blockingSession: 20, blockingCount: 0 },
  { ...base, sid: 2, blockingSession: null, blockingCount: 3 },
  { ...base, sid: 3, blockingSession: 10, blockingCount: 0 },
  { ...base, sid: 4, blockingSession: null, blockingCount: 1 },
];
assert.deepStrictEqual(
  sortSessions(blockRows, { key: 'blocking', dir: 'asc' }).map(s => s.sid),
  [3, 1, 4, 2],
);
assert.deepStrictEqual(
  sortSessions(blockRows, { key: 'blocking', dir: 'desc' }).map(s => s.sid),
  [2, 4, 1, 3],
);

const originalOrder = [
  { ...base, sid: 3 },
  { ...base, sid: 1 },
  { ...base, sid: 2 },
];
assert.strictEqual(sortSessions(originalOrder, null), originalOrder);
sortSessions(originalOrder, { key: 'sid', dir: 'asc' });
assert.deepStrictEqual(originalOrder.map(s => s.sid), [3, 1, 2]);

assert.strictEqual(formatElapsed(0), '0s');
assert.strictEqual(formatElapsed(59), '59s');
assert.strictEqual(formatElapsed(60), '1m 00s');
assert.strictEqual(formatElapsed(3661), '1h 01m');
assert.strictEqual(formatElapsed(90061), '1d 01h');

assert.strictEqual(isOctoBaseSession(base), true);
assert.strictEqual(isOctoBaseSession({ ...base, clientIdentifier: 'querycraft:s-1' }), true);
assert.strictEqual(isOctoBaseSession({ ...base, clientIdentifier: null, module: 'QueryCraft' }), true);
assert.strictEqual(isOctoBaseSession({ ...base, clientIdentifier: null, module: 'sqlplus' }), false);
assert.strictEqual(canKillSession(base), true);
assert.strictEqual(canKillSession({ ...base, isCurrent: true }), false);
assert.strictEqual(canKillSession({ ...base, status: 'KILLED' }), false);
assert.strictEqual(canKillSession({ ...base, status: 'SNIPED' }), false);

console.log('session-core: ok');
