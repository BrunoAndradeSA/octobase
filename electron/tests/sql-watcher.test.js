/** Watcher de alteração externa do .sql (M10).
 *  Rodar via: npm run test:sql-watcher. */
'use strict';
const assert = require('assert');
const { SqlFileWatcher } = require('../../.tmp/sqlwatcher/sqlWatcher.js');

function harness() {
  const watches = [];
  const stats = new Map();
  const timers = new Map();
  const events = [];
  let timerSeq = 0;
  let now = 1_000;
  const adapter = {
    watch(dir, listener) {
      const entry = {
        dir,
        listener,
        closed: false,
        close() {
          this.closed = true;
        },
      };
      watches.push(entry);
      return entry;
    },
    stat(file) {
      return stats.get(file) ?? null;
    },
    now: () => now,
    schedule(callback, ms) {
      timerSeq += 1;
      timers.set(timerSeq, { callback, ms });
      return timerSeq;
    },
    cancel(handle) {
      timers.delete(handle);
    },
  };
  const watcher = new SqlFileWatcher(adapter, (id, notice) => {
    events.push({ id, notice });
  });
  return {
    watcher,
    watches,
    stats,
    timers,
    events,
    advance(ms) {
      now += ms;
    },
    flush() {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, timer] of pending) timer.callback();
    },
    fire(filename) {
      const watch = watches[watches.length - 1];
      watch.listener('change', filename);
    },
  };
}

/* ---------- Registro inicial ---------- */

const h = harness();
h.stats.set('/tmp/octo/a.sql', { mtimeMs: 100, size: 10 });
assert.deepStrictEqual(h.watcher.watch(7, '/tmp/octo/a.sql'), {
  ok: true,
  mtimeMs: 100,
  size: 10,
});
assert.strictEqual(h.watches.length, 1);
assert.strictEqual(h.watches[0].dir, '/tmp/octo');
assert.strictEqual(h.events.length, 0);

/* Arquivo ausente ainda observa o diretório para detectar recriação. */
const missingWatch = h.watcher.watch(7, '/tmp/octo/missing.sql');
assert.strictEqual(missingWatch.ok, false);
assert.strictEqual(missingWatch.missing, true);
assert.strictEqual(h.watches.length, 2);
assert.strictEqual(h.watches[0].closed, true);
assert.strictEqual(h.events.length, 0);

/* ---------- Eventos e debounce ---------- */

const e = harness();
e.stats.set('/tmp/octo/a.sql', { mtimeMs: 100, size: 10 });
e.watcher.watch(1, '/tmp/octo/a.sql');
e.fire('outro.sql');
assert.strictEqual(e.timers.size, 0, 'outro arquivo no diretório é ignorado');
e.fire(Buffer.from('a.sql'));
assert.strictEqual(e.timers.size, 1);
e.stats.set('/tmp/octo/a.sql', { mtimeMs: 200, size: 12 });
e.flush();
assert.deepStrictEqual(e.events, [
  { id: 1, notice: { path: '/tmp/octo/a.sql', mtimeMs: 200, size: 12, removed: false } },
]);

/* Duas notificações próximas: o debounce mantém só a última checagem. */
e.fire('a.sql');
const firstTimer = [...e.timers.keys()][0];
e.fire('a.sql');
assert.strictEqual(e.timers.size, 1);
assert.notStrictEqual([...e.timers.keys()][0], firstTimer);
e.stats.set('/tmp/octo/a.sql', { mtimeMs: 300, size: 13 });
e.flush();
assert.strictEqual(e.events.length, 2);
assert.strictEqual(e.events[1].notice.mtimeMs, 300);

/* Mesmo mtime (jitter do fs) não gera aviso. */
e.fire('a.sql');
e.flush();
assert.strictEqual(e.events.length, 2);

/* ---------- Save do próprio app ---------- */

const s = harness();
s.stats.set('/tmp/octo/a.sql', { mtimeMs: 100, size: 10 });
s.watcher.watch(2, '/tmp/octo/a.sql');
s.advance(5_000);
s.stats.set('/tmp/octo/a.sql', { mtimeMs: 200, size: 20 });
s.watcher.markSaved('/tmp/octo/a.sql', 200);
s.fire('a.sql');
s.flush();
assert.strictEqual(s.events.length, 0, 'save próprio não vira alteração externa');
/* Mudança externa durante a janela de supressão também não avisa, mas o mtime
   avança para que a próxima mudança real seja detectada. */
s.stats.set('/tmp/octo/a.sql', { mtimeMs: 250, size: 21 });
s.fire('a.sql');
s.flush();
assert.strictEqual(s.events.length, 0);
s.advance(2_000);
s.stats.set('/tmp/octo/a.sql', { mtimeMs: 300, size: 22 });
s.fire('a.sql');
s.flush();
assert.strictEqual(s.events.length, 1);
assert.strictEqual(s.events[0].notice.mtimeMs, 300);

/* ---------- Remoção e recriação ---------- */

const d = harness();
d.stats.set('/tmp/octo/a.sql', { mtimeMs: 100, size: 10 });
d.watcher.watch(3, '/tmp/octo/a.sql');
d.stats.delete('/tmp/octo/a.sql');
d.fire('a.sql');
d.flush();
assert.deepStrictEqual(d.events, [
  { id: 3, notice: { path: '/tmp/octo/a.sql', mtimeMs: 0, size: 0, removed: true } },
]);
/* Remoção repetida não repete o aviso. */
d.fire('a.sql');
d.flush();
assert.strictEqual(d.events.length, 1);
/* Recriação avisa como alteração. */
d.stats.set('/tmp/octo/a.sql', { mtimeMs: 400, size: 9 });
d.fire('a.sql');
d.flush();
assert.strictEqual(d.events.length, 2);
assert.deepStrictEqual(d.events[1].notice, {
  path: '/tmp/octo/a.sql',
  mtimeMs: 400,
  size: 9,
  removed: false,
});

/* ---------- Unwatch, troca de arquivo e closeAll ---------- */

const u = harness();
u.stats.set('/tmp/octo/a.sql', { mtimeMs: 100, size: 10 });
u.stats.set('/tmp/octo/b.sql', { mtimeMs: 200, size: 20 });
u.watcher.watch(4, '/tmp/octo/a.sql');
u.watcher.watch(4, '/tmp/octo/b.sql');
assert.strictEqual(u.watches[0].closed, true);
assert.strictEqual(u.watches.length, 2);
u.stats.set('/tmp/octo/b.sql', { mtimeMs: 300, size: 30 });
u.fire('b.sql');
u.flush();
assert.strictEqual(u.events.length, 1);
u.watcher.unwatch(4);
assert.strictEqual(u.watches[1].closed, true);
u.stats.set('/tmp/octo/b.sql', { mtimeMs: 400, size: 40 });
u.fire('b.sql');
u.flush();
assert.strictEqual(u.events.length, 1, 'evento após unwatch é ignorado');

u.stats.set('/tmp/octo/c.sql', { mtimeMs: 1, size: 1 });
u.watcher.watch(5, '/tmp/octo/c.sql');
u.watcher.closeAll();
assert.strictEqual(u.watches[2].closed, true);

/* ---------- Erro ao observar o diretório ---------- */

const badAdapter = {
  watch() {
    throw new Error('ENOENT: diretório sumiu');
  },
  stat() {
    return null;
  },
  now: () => 0,
  schedule: () => 1,
  cancel: () => {},
};
const bad = new SqlFileWatcher(badAdapter, () => {});
const badResult = bad.watch(1, '/nao/existe/a.sql');
assert.strictEqual(badResult.ok, false);
assert.match(badResult.error, /ENOENT/);

console.log('sql-watcher: ok');
