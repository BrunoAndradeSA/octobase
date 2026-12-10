/** Testes da substituição de células LOB por descritores (electron/lobRows.ts).
 *  Rodar via: npm run test:lob-rows. */
'use strict';

const assert = require('assert');
const { lobKindOf, replaceLobCells } = require('../../.tmp/lobrows/lobRows.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  void name;
}

check('lobKindOf reconhece BLOB', () => {
  assert.strictEqual(lobKindOf({ dbType: { name: 'BLOB' } }), 'BLOB');
});

check('lobKindOf aceita o nome DB_TYPE_* do driver', () => {
  assert.strictEqual(lobKindOf({ dbType: { name: 'DB_TYPE_BLOB' } }), 'BLOB');
  assert.strictEqual(lobKindOf({ dbType: { name: 'DB_TYPE_CLOB' } }), 'CLOB');
});

check('lobKindOf reconhece CLOB por columnTypeName', () => {
  assert.strictEqual(lobKindOf({ dbType: { columnTypeName: 'CLOB' } }), 'CLOB');
});

check('lobKindOf reconhece NCLOB', () => {
  assert.strictEqual(lobKindOf({ dbType: { name: 'nclob' } }), 'NCLOB');
});

check('lobKindOf ignora tipos comuns', () => {
  assert.strictEqual(lobKindOf({ dbType: { name: 'VARCHAR2' } }), null);
  assert.strictEqual(lobKindOf(null), null);
  assert.strictEqual(lobKindOf({}), null);
});

check('replaceLobCells substitui só colunas LOB e não muta a origem', () => {
  const ref = { __qcLob: 'token', kind: 'BLOB', size: 4 };
  const calls = [];
  const rows = [{ B: 'blob', X: 1, N: null }];
  const meta = [
    { name: 'B', dbType: { name: 'BLOB' } },
    { name: 'X', dbType: { name: 'VARCHAR2' } },
    { name: 'N', dbType: { name: 'CLOB' } },
  ];
  const out = replaceLobCells(rows, meta, (kind, value) => {
    calls.push([kind, value]);
    return value === 'blob' ? ref : null;
  });
  assert.deepStrictEqual(out, [{ B: ref, X: 1, N: null }]);
  assert.strictEqual(rows[0].B, 'blob');
  assert.deepStrictEqual(calls, [['BLOB', 'blob']]);
});

check('replaceLobCells nunca deixa LOB cru quando register recusa', () => {
  const out = replaceLobCells(
    [{ B: { getData() {} } }],
    [{ name: 'B', dbType: { name: 'BLOB' } }],
    () => null,
  );
  assert.deepStrictEqual(out, [{ B: '<BLOB>' }]);
});

check('replaceLobCells não chama register para null', () => {
  let calls = 0;
  const out = replaceLobCells(
    [{ B: null }],
    [{ name: 'B', dbType: { name: 'BLOB' } }],
    () => {
      calls++;
      return null;
    },
  );
  assert.deepStrictEqual(out, [{ B: null }]);
  assert.strictEqual(calls, 0);
});

check('replaceLobCells mantém linhas sem colunas LOB', () => {
  const rows = [{ A: 1 }, { A: 2 }];
  const out = replaceLobCells(rows, [{ name: 'A', dbType: { name: 'NUMBER' } }], () => null);
  assert.deepStrictEqual(out, rows);
});

check('replaceLobCells aceita meta sem nome ou sem dbType', () => {
  const rows = [{ A: 1 }];
  const out = replaceLobCells(rows, [{ dbType: { name: 'BLOB' } }, { name: 'A' }], () => ({
    __qcLob: 'x',
    kind: 'BLOB',
    size: 0,
  }));
  assert.deepStrictEqual(out, rows);
});

check('replaceLobCells respeita orçamento cumulativo de LOBs', () => {
  const budget = { remaining: 2 };
  const meta = [{ name: 'B', dbType: { name: 'BLOB' } }];
  const makeRef = value => ({ __qcLob: value, kind: 'BLOB', size: 1 });
  const first = replaceLobCells(
    [{ B: 'a' }, { B: 'b' }, { B: 'c' }],
    meta,
    (kind, value) => makeRef(value),
    budget,
  );
  assert.deepStrictEqual(first[0].B, makeRef('a'));
  assert.deepStrictEqual(first[1].B, makeRef('b'));
  assert.strictEqual(first[2].B, '<BLOB>');
  assert.strictEqual(budget.remaining, 0);

  const second = replaceLobCells(
    [{ B: 'd' }],
    meta,
    (kind, value) => makeRef(value),
    budget,
  );
  assert.strictEqual(second[0].B, '<BLOB>');
  assert.strictEqual(budget.remaining, 0);
});

check('replaceLobCells descarta locators quando o orçamento acaba', () => {
  const discarded = [];
  const lob = { destroy: () => Promise.resolve() };
  const out = replaceLobCells(
    [{ B: lob }],
    [{ name: 'B', dbType: { name: 'BLOB' } }],
    () => null,
    { remaining: 0 },
    value => discarded.push(value),
  );
  assert.strictEqual(out[0].B, '<BLOB>');
  assert.deepStrictEqual(discarded, [lob]);
});
console.log(`lob-rows: ${passed} checks passed`);
