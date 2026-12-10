/** Scanner/substituição de parâmetros do SQL Window (M4).
 *  Rodar via: npm run test:sql-parameters. */
'use strict';
const assert = require('assert');
const {
  scanSqlParameters,
  substituteSql,
  bindNamesInSql,
} = require('../../.tmp/sqlparams/services/sqlParameters.js');

const sql = [
  "select * from emp where id = :id and name = '&name' -- &ignored",
  '/* :alsoIgnored */ and dept = &dept and note = q\'[&q]\'',
  'and x = :id',
].join('\n');
const params = scanSqlParameters(sql);
assert.deepStrictEqual(
  params.map(p => [p.kind, p.name]),
  [['bind', 'id'], ['substitution', 'dept']],
);

assert.deepStrictEqual(
  scanSqlParameters('begin x := :a; y := 1; end;').map(p => p.name),
  ['a'],
);
assert.deepStrictEqual(scanSqlParameters('select 1::int from dual').map(p => p.name), []);
assert.deepStrictEqual(scanSqlParameters('begin x := 1; end;').map(p => p.name), []);

assert.deepStrictEqual(bindNamesInSql('select :b, :a, :b from dual'), ['b', 'a']);

assert.strictEqual(
  substituteSql('select &n from dual', { n: 'O\'Brien' }),
  "select 'O''Brien' from dual",
);
assert.strictEqual(substituteSql('select &n from dual', { n: 'NULL' }), 'select NULL from dual');
assert.strictEqual(
  substituteSql('select &&n from dual', { n: '42' }),
  "select '42' from dual",
);
assert.throws(() => substituteSql('select &n from dual', {}), /não informado/i);

const masked = substituteSql("select '&n', q'[&n]', -- &n\n&n from dual", { n: 'x' });
assert.strictEqual(masked, "select '&n', q'[&n]', -- &n\n'x' from dual");
console.log('sql-parameters: ok');
