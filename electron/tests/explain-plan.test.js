/** Modelo puro do plano de execução (Explain Plan).
 *  Rodar via: npm run test:explain-plan. */
'use strict';
const assert = require('assert');
const {
  buildExplainTree,
  criticalPath,
  formatCost,
  formatCardinality,
} = require('../../.tmp/explainplan/results/explainPlanModel.js');

const row = (over = {}) => ({
  id: 0,
  parentId: null,
  position: 1,
  depth: 0,
  operation: 'SELECT STATEMENT',
  options: null,
  objectOwner: null,
  objectName: null,
  objectType: null,
  cost: 10,
  cardinality: 1,
  bytes: null,
  accessPredicates: null,
  filterPredicates: null,
  qblockName: null,
  ...over,
});

/* Filho listado antes do pai: a árvore é montada por id/parentId, não pela
   ordem das linhas; a profundidade vem da estrutura, não da coluna DEPTH. */
const tree = buildExplainTree([
  row({
    id: 2,
    parentId: 1,
    position: 1,
    operation: 'TABLE ACCESS',
    options: 'FULL',
    objectOwner: 'SCOTT',
    objectName: 'EMP',
    cost: 8,
  }),
  row({ id: 1, parentId: 0, position: 1, operation: 'SORT', options: 'ORDER BY', cost: 8 }),
  row({ id: 0, parentId: null, position: 1, cost: 20, cardinality: 100 }),
]);
assert.strictEqual(tree.root.row.id, 0);
assert.strictEqual(tree.root.depth, 0);
assert.strictEqual(tree.root.children.length, 1);
assert.strictEqual(tree.root.children[0].row.id, 1);
assert.strictEqual(tree.root.children[0].depth, 1);
assert.strictEqual(tree.root.children[0].children[0].row.id, 2);
assert.strictEqual(tree.root.children[0].children[0].depth, 2);
assert.strictEqual(tree.nodes.length, 3);
assert.deepStrictEqual(tree.warnings, []);

/* Filhos ordenados por POSITION (empate por id). */
const ordered = buildExplainTree([
  row({ id: 0 }),
  row({ id: 2, parentId: 0, position: 2, operation: 'B' }),
  row({ id: 1, parentId: 0, position: 1, operation: 'A' }),
]);
assert.deepStrictEqual(
  ordered.root.children.map(n => n.row.operation),
  ['A', 'B'],
);

/* Pai inexistente: linha ignorada com aviso. */
const orphan = buildExplainTree([row({ id: 5, parentId: 99, operation: 'ORPHAN' })]);
assert.strictEqual(orphan.root, null);
assert.ok(orphan.warnings.some(w => /pai #99/.test(w)));

/* Caminho crítico: maior custo acumulado; custo null conta como 0. */
const cpTree = buildExplainTree([
  row({ id: 0, parentId: null, cost: 1 }),
  row({ id: 1, parentId: 0, position: 1, cost: 3 }),
  row({ id: 2, parentId: 0, position: 2, cost: 10 }),
  row({ id: 3, parentId: 2, position: 1, cost: 7 }),
  row({ id: 4, parentId: 0, position: 3, cost: null }),
]);
assert.deepStrictEqual(
  criticalPath(cpTree.root).map(n => n.row.id),
  [0, 2, 3],
);

/* Empate decide pelo primeiro filho. */
const tie = buildExplainTree([
  row({ id: 0, parentId: null, cost: 1 }),
  row({ id: 1, parentId: 0, position: 1, cost: 5 }),
  row({ id: 2, parentId: 0, position: 2, cost: 5 }),
]);
assert.deepStrictEqual(
  criticalPath(tie.root).map(n => n.row.id),
  [0, 1],
);
assert.deepStrictEqual(criticalPath(null), []);

/* Plano vazio. */
const empty = buildExplainTree([]);
assert.strictEqual(empty.root, null);
assert.deepStrictEqual(empty.nodes, []);
assert.ok(empty.warnings.some(w => /plano vazio/i.test(w)));

/* Formatadores. */
assert.strictEqual(formatCost(null), '—');
assert.strictEqual(formatCost(Number.NaN), '—');
assert.strictEqual(formatCost(1234.5), '1.234,5');
assert.strictEqual(formatCardinality(null), '—');
assert.strictEqual(formatCardinality(1200), '1.200');

console.log('explain-plan: ok');
