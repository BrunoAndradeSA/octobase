/** Testes do núcleo puro de ordenação/numeração das abas de execução.
 *  Rodar via: npm run test:tab-order (compila em .tmp/taborder). */
'use strict';
const assert = require('assert');
const {
  insertionIndex,
  lastSqlTabForConnection,
  localReorderToGlobal,
  moveTab,
  nextOpenSeq,
  sqlOrdinals,
} = require('../../.tmp/taborder/sessions/tabOrder.js');

const sql = (id, connectionId, openSeq) => ({ id, connectionId, program: null, openSeq });
const program = (id, connectionId) => ({ id, connectionId, program: { name: id } });
const diagram = (id, connectionId, openSeq) => ({
  id,
  connectionId,
  program: null,
  diagram: {},
  openSeq,
});

// moveTab: desce, sobe, no-op, clamped e imutável.
const list = ['a', 'b', 'c', 'd'];
assert.deepStrictEqual(moveTab(list, 0, 2), ['b', 'a', 'c', 'd']);
assert.deepStrictEqual(moveTab(list, 3, 0), ['d', 'a', 'b', 'c']);
assert.deepStrictEqual(moveTab(list, 1, 3), ['a', 'c', 'b', 'd']);
assert.deepStrictEqual(moveTab(list, 1, 1), list);
assert.deepStrictEqual(moveTab(list, 1, 2), list);
assert.deepStrictEqual(moveTab(list, 0, 99), ['b', 'c', 'd', 'a']);
assert.deepStrictEqual(moveTab(list, -1, 2), list);
assert.deepStrictEqual(list, ['a', 'b', 'c', 'd']);

// insertionIndex: pontos de inserção 0..n pela metade de cada aba.
const mids = [50, 150, 250];
assert.strictEqual(insertionIndex(mids, 0), 0);
assert.strictEqual(insertionIndex(mids, 49), 0);
assert.strictEqual(insertionIndex(mids, 51), 1);
assert.strictEqual(insertionIndex(mids, 150), 2);
assert.strictEqual(insertionIndex(mids, 999), 3);
assert.strictEqual(insertionIndex([], 10), 0);

// nextOpenSeq: monotônica por conexão; Program Windows não contam.
assert.strictEqual(nextOpenSeq([], 'A'), 1);
assert.strictEqual(nextOpenSeq([sql('1', 'A', 1), sql('2', 'A', 2)], 'A'), 3);
assert.strictEqual(nextOpenSeq([sql('1', 'A', 7), sql('2', 'B', 2)], 'B'), 3);
assert.strictEqual(nextOpenSeq([program('p', 'A')], 'A'), 1);

// DER: a aba não é SQL Window; não entra na numeração #N nem na contagem de abertura.
assert.strictEqual(sqlOrdinals([sql('a', 'A', 1), diagram('d', 'A', 9)]).get('d'), undefined);
assert.strictEqual(nextOpenSeq([sql('a', 'A', 1), diagram('d', 'A', 9)], 'A'), 2);

// sqlOrdinals: número preso à abertura, independente da posição na barra.
const tabs = [
  sql('a', 'A', 3),
  program('p', 'A'),
  sql('b', 'A', 1),
  sql('c', 'A', 2),
  sql('d', 'B', 1),
];
const ord = sqlOrdinals(tabs);
assert.strictEqual(ord.get('b'), 1);
assert.strictEqual(ord.get('c'), 2);
assert.strictEqual(ord.get('a'), 3);
assert.strictEqual(ord.get('d'), 1);
assert.strictEqual(ord.has('p'), false);

const shuffled = [tabs[3], tabs[4], tabs[0], tabs[2], tabs[1]];
assert.strictEqual(sqlOrdinals(shuffled).get('b'), 1);
assert.strictEqual(sqlOrdinals(shuffled).get('c'), 2);
assert.strictEqual(sqlOrdinals(shuffled).get('a'), 3);

// Fechar compacta: sem a aba de seq 2, a de seq 3 vira #2.
const afterClose = [tabs[0], tabs[2], tabs[4]];
assert.strictEqual(sqlOrdinals(afterClose).get('b'), 1);
assert.strictEqual(sqlOrdinals(afterClose).get('a'), 2);

// Abas antigas sem openSeq (hot reload) mantêm a ordem do array como fallback.
assert.deepStrictEqual(
  [...sqlOrdinals([sql('x', 'A'), sql('y', 'A')])],
  [['x', 1], ['y', 2]],
);

// lastSqlTabForConnection: última SQL Window viva da conexão (§5.8).
// Usa openSeq, não a posição na barra (drag-reorder não muda a última aberta).
const withDer = [
  sql('a', 'A', 3),
  program('p', 'A'),
  sql('b', 'A', 1),
  diagram('d', 'A', 9),
  sql('c', 'A', 2),
  sql('x', 'B', 1),
  { ...sql('k', 'A', 4), serverKilled: true },
];
assert.strictEqual(lastSqlTabForConnection(withDer, 'A').id, 'a');
assert.strictEqual(lastSqlTabForConnection([withDer[2], withDer[4], withDer[0]], 'A').id, 'a');
assert.strictEqual(lastSqlTabForConnection(withDer, 'C'), null);
assert.strictEqual(lastSqlTabForConnection([diagram('d', 'A', 9)], 'A'), null);
// Sem nenhuma aberta com openSeq, o fallback é a última do array.
assert.strictEqual(lastSqlTabForConnection([sql('x', 'A'), sql('y', 'A')], 'A').id, 'y');

// Command Window é sessão própria, mas não é SQL Window: não recebe #N nem
// rouba o "voltar para a última SQL Window" do DER.
const command = (id, connectionId) => ({
  id,
  connectionId,
  program: null,
  command: {},
});
assert.strictEqual(sqlOrdinals([sql('a', 'A', 1), command('c', 'A')]).get('c'), undefined);
assert.strictEqual(lastSqlTabForConnection([sql('a', 'A', 1), command('c', 'A')], 'A').id, 'a');
assert.strictEqual(lastSqlTabForConnection([command('c', 'A')], 'A'), null);
assert.strictEqual(nextOpenSeq([command('c', 'A')], 'A'), 1);

console.log('tab-order: ok');

// localReorderToGlobal: a árvore agrupa por conexão; mover dentro do grupo
// precisa devolver o índice global certo mesmo com abas de outras conexões
// intercaladas no array.
const mixed = [
  { id: 'a1', connectionId: 'A' },
  { id: 'b1', connectionId: 'B' },
  { id: 'a2', connectionId: 'A' },
  { id: 'b2', connectionId: 'B' },
  { id: 'a3', connectionId: 'A' },
];
const movedMixed = (id, toLocal) => {
  const toGlobal = localReorderToGlobal(mixed, 'A', id, toLocal);
  return toGlobal === null ? null : moveTab(mixed, mixed.findIndex(t => t.id === id), toGlobal).filter(t => t.connectionId === 'A').map(t => t.id);
};
assert.deepStrictEqual(movedMixed('a3', 0), ['a3', 'a1', 'a2']);
assert.deepStrictEqual(movedMixed('a1', 3), ['a2', 'a3', 'a1']);
assert.deepStrictEqual(movedMixed('a2', 3), ['a1', 'a3', 'a2']);
assert.deepStrictEqual(movedMixed('a2', 1), null);
assert.deepStrictEqual(movedMixed('a2', 2), null);
assert.strictEqual(localReorderToGlobal(mixed, 'A', 'missing', 0), null);
const onlyB = [
  { id: 'b1', connectionId: 'B' },
  { id: 'b2', connectionId: 'B' },
  { id: 'b3', connectionId: 'B' },
];
const toGlobalB = localReorderToGlobal(onlyB, 'B', 'b1', 3);
assert.deepStrictEqual(moveTab(onlyB, 0, toGlobalB).map(t => t.id), ['b2', 'b3', 'b1']);
console.log('tab-order reorder: ok');
