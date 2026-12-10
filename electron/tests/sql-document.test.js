/** Helpers do documento SQL (arquivo + baseline/dirty).
 *  Rodar via: npm run test:sql-document. */
'use strict';
const assert = require('assert');
const {
  isSqlDocumentDirty,
  sqlDocumentLabel,
  sqlFileNameFromPath,
} = require('../../.tmp/sqldoc/editor/sqlDocument.js');

const ref = { path: '/tmp/a.sql', name: 'a.sql', baseline: 'select 1 from dual' };
assert.strictEqual(isSqlDocumentDirty('select 1 from dual', ref), false);
assert.strictEqual(isSqlDocumentDirty('select 2 from dual', ref), true);
assert.strictEqual(isSqlDocumentDirty('select 2 from dual', null), false);
assert.strictEqual(sqlDocumentLabel(ref, 'SCOTT@DB'), 'a.sql');
assert.strictEqual(sqlDocumentLabel(null, 'SCOTT@DB'), 'SCOTT@DB');
assert.strictEqual(sqlFileNameFromPath('/tmp/relatorio.SQL'), 'relatorio.SQL');
assert.strictEqual(sqlFileNameFromPath('C:\\work\\q.sql'), 'q.sql');
assert.strictEqual(sqlFileNameFromPath(''), 'SQL Window');
console.log('sql-document: ok');
