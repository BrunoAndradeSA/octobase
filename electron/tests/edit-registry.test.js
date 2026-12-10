/** Testes de electron/editRegistry.ts e electron/blobFiles.ts.
 *  Rodar via: npm run test:edit-registry (compila em .tmp/editregistry). */
'use strict';

const assert = require('assert');
const {
  EditRegistry,
  EditExpiredError,
  EDIT_EXPIRED_MESSAGE,
} = require('../../.tmp/editregistry/editRegistry.js');
const {
  BlobFileRegistry,
  BLOB_FILE_MAX_BYTES,
  BLOB_FILE_TTL_MS,
} = require('../../.tmp/editregistry/blobFiles.js');

let passed = 0;

function plan(sessionId, table = 'EMP') {
  return {
    sessionId,
    table: { owner: 'SCOTT', table },
    rowIdAlias: '__qc_rowid__',
    rowIdRemove: true,
    columns: {},
  };
}

/* ------------------------------ EditRegistry ------------------------------ */

{
  const registry = new EditRegistry();
  const a = registry.add(plan('s1'));
  const b = registry.add(plan('s1', 'DEPT'));
  assert.notStrictEqual(a, b);
  assert.strictEqual(registry.size, 2);
  assert.strictEqual(registry.get(a, 's1').table.table, 'EMP');
  assert.strictEqual(registry.get(b, 's1').table.table, 'DEPT');
  passed++;
}

{
  const registry = new EditRegistry();
  const id = registry.add(plan('s1'));
  assert.throws(
    () => registry.get(id, 's2'),
    error => error instanceof EditExpiredError && error.message === EDIT_EXPIRED_MESSAGE,
  );
  passed++;
}

{
  const registry = new EditRegistry();
  const id = registry.add(plan('s1'));
  assert.strictEqual(registry.expire(id), true);
  assert.strictEqual(registry.expire(id), false);
  assert.throws(() => registry.get(id, 's1'), EditExpiredError);
  passed++;
}

{
  const registry = new EditRegistry();
  const a = registry.add(plan('s1'));
  const b = registry.add(plan('s1', 'DEPT'));
  const c = registry.add(plan('s2', 'BONUS'));
  assert.strictEqual(registry.expireSession('s1'), 2);
  assert.throws(() => registry.get(a, 's1'), EditExpiredError);
  assert.throws(() => registry.get(b, 's1'), EditExpiredError);
  assert.strictEqual(registry.get(c, 's2').table.table, 'BONUS');
  passed++;
}

{
  const registry = new EditRegistry();
  const a = registry.add(plan('s1'));
  assert.strictEqual(registry.dropSession('s1'), 1);
  assert.throws(() => registry.get(a, 's1'), EditExpiredError);
  assert.strictEqual(registry.size, 0);
  passed++;
}

{
  const registry = new EditRegistry();
  assert.throws(() => registry.get('ed-404', 's1'), EditExpiredError);
  passed++;
}

/* ---------------------------- BlobFileRegistry ---------------------------- */

{
  const registry = new BlobFileRegistry();
  const token = registry.add('s1', { path: '/tmp/a.bin', name: 'a.bin', size: 10 }, 1000);
  assert.deepStrictEqual(registry.take(token, 's1', 1001), {
    path: '/tmp/a.bin',
    name: 'a.bin',
    size: 10,
  });
  assert.throws(() => registry.take(token, 's1', 1002), /não está mais disponível/);
  passed++;
}

{
  const registry = new BlobFileRegistry();
  const token = registry.add('s1', { path: '/tmp/a.bin', name: 'a.bin', size: 10 }, 0);
  assert.throws(() => registry.take(token, 's2', 1), /não está mais disponível/);
  assert.deepStrictEqual(registry.take(token, 's1', 1), {
    path: '/tmp/a.bin',
    name: 'a.bin',
    size: 10,
  });
  passed++;
}

{
  const registry = new BlobFileRegistry();
  const token = registry.add('s1', { path: '/tmp/a.bin', name: 'a.bin', size: 10 }, 0);
  assert.throws(
    () => registry.take(token, 's1', BLOB_FILE_TTL_MS + 1),
    /expirou/,
  );
  assert.throws(() => registry.take(token, 's1', 1), /não está mais disponível/);
  passed++;
}

{
  const registry = new BlobFileRegistry();
  const token = registry.add('s1', { path: '/tmp/a.bin', name: 'a.bin', size: 10 });
  assert.strictEqual(registry.dropSession('s1'), 1);
  assert.throws(() => registry.take(token, 's1'), /não está mais disponível/);
  assert.strictEqual(registry.size, 0);
  passed++;
}

{
  const registry = new BlobFileRegistry();
  assert.throws(
    () => registry.add('s1', { path: '/tmp/huge.bin', name: 'huge.bin', size: BLOB_FILE_MAX_BYTES + 1 }),
    /excede/,
  );
  passed++;
}

{
  const registry = new BlobFileRegistry();
  const old = registry.add('s1', { path: '/tmp/old.bin', name: 'old.bin', size: 1 }, 0);
  registry.add('s1', { path: '/tmp/new.bin', name: 'new.bin', size: 1 }, BLOB_FILE_TTL_MS + 1);
  assert.strictEqual(registry.size, 1);
  assert.throws(() => registry.take(old, 's1', 1), /não está mais disponível/);
  passed++;
}

{
  const registry = new BlobFileRegistry();
  const token = registry.add('s1', { path: '/tmp/a.bin', name: 'a.bin', size: 1 }, 0);
  assert.deepStrictEqual(registry.peek(token, 's1', 1), { path: '/tmp/a.bin', name: 'a.bin', size: 1 });
  assert.strictEqual(registry.size, 1, 'peek não consome');
  registry.consume(token, 's1');
  assert.strictEqual(registry.size, 0);
  assert.throws(() => registry.peek(token, 's1', 1), /não está mais disponível/);
  passed++;
}

console.log(`${passed} passed`);
