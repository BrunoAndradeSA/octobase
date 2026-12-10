/** Filtro de binds por statement (M4). Rodar via: npm run test:sql-binds. */
'use strict';
const assert = require('assert');
const { bindNamesInStatement, pickBinds } = require('../../.tmp/sqlbinds/sqlBinds.js');

assert.deepStrictEqual(
  bindNamesInStatement("select :b, ':x', :a, :b, q'[:q]' from dual -- :c"),
  ['b', 'a'],
);
assert.deepStrictEqual(bindNamesInStatement('begin :new.x := 1; end;'), []);
assert.deepStrictEqual(bindNamesInStatement('select 1::int from dual'), []);

assert.deepStrictEqual(
  pickBinds('select :b, :a from dual', { A: '1', b: '2', c: '3' }),
  { b: '2', a: '1' },
);
assert.deepStrictEqual(pickBinds('select 1 from dual', { a: '1' }), {});
console.log('sql-binds: ok');
