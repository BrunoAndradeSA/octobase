/** Smoke SSR da árvore do plano de execução (src/results/ExplainPlanView.tsx).
 *  Rodar via: npm run test:explain-plan-ui. */
'use strict';
const assert = require('assert');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { ExplainPlanView } = require('../../.tmp/explainui/results/ExplainPlanView.js');
const {
  buildExplainTree,
} = require('../../.tmp/explainui/results/explainPlanModel.js');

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
  cardinality: 100,
  bytes: null,
  accessPredicates: null,
  filterPredicates: null,
  qblockName: null,
  ...over,
});

const tree = buildExplainTree([
  row({ id: 0, parentId: null, cost: 10, cardinality: 100 }),
  row({ id: 1, parentId: 0, position: 1, operation: 'SORT', options: 'ORDER BY', cost: 8 }),
  row({
    id: 2,
    parentId: 1,
    position: 1,
    operation: 'TABLE ACCESS',
    options: 'FULL',
    objectOwner: 'SCOTT',
    objectName: 'EMP',
    objectType: 'TABLE',
    cost: 8,
    cardinality: 14,
    accessPredicates: '"DEPTNO"=10',
  }),
]);

const html = renderToStaticMarkup(
  React.createElement(ExplainPlanView, { tree, text: null, warnings: [] }),
);
assert.match(html, /Plano de execução/);
assert.match(html, /SELECT STATEMENT/);
assert.match(html, /TABLE ACCESS/);
assert.match(html, /FULL/);
assert.match(html, /SCOTT\.EMP/);
assert.match(html, /is-critical/);
assert.match(html, /custo 10/);
assert.match(html, /&quot;DEPTNO&quot;=10/);
assert.match(html, /caminho crítico/);
assert.match(html, /explain-row__critical/);
assert.match(html, /explain-children/);
assert.match(html, /aria-expanded="true"/);
assert.match(html, /Recolher operações de #1 SORT/);
assert.match(html, /--cost-pct:100%/);
assert.match(html, /aria-label="Caminho crítico \d+"/);
assert.match(html, /Recolher tudo/);
assert.doesNotMatch(html, /Copiar/);
assert.doesNotMatch(html, /Plano em texto/);
assert.doesNotMatch(html, /Transação aberta/);

const withText = renderToStaticMarkup(
  React.createElement(ExplainPlanView, {
    tree,
    text: 'PLAN TABLE OUTPUT',
    warnings: ['Texto do plano indisponível: sem privilégio'],
    txPending: true,
    onCopyText: () => {},
  }),
);
assert.match(withText, /Plano em texto/);
assert.match(withText, /<details class="explain-text">/);
assert.match(withText, /<summary class="explain-text__head">/);
assert.match(withText, /PLAN TABLE OUTPUT/);
assert.match(withText, /Copiar/);
assert.match(withText, /Texto do plano indisponível/);
assert.match(withText, /Transação aberta/);

/* Custo total cai no somatório do caminho crítico quando o COST da raiz é NULL. */
const fallbackTree = buildExplainTree([
  row({ id: 0, parentId: null, cost: null }),
  row({ id: 1, parentId: 0, position: 1, cost: 5, cardinality: 1 }),
]);
const fallbackHtml = renderToStaticMarkup(
  React.createElement(ExplainPlanView, { tree: fallbackTree, text: null, warnings: [] }),
);
assert.match(fallbackHtml, /Custo total 5/);

/* Cor por custo relativo ao maior custo do plano: >= 2/3 alto (danger),
   >= 1/3 médio (warn), abaixo baixo (ok). O número e o aria-label carregam o
   valor; a cor não é o único indicador. */
const levelTree = buildExplainTree([
  row({ id: 0, parentId: null, cost: 90 }),
  row({ id: 1, parentId: 0, position: 1, cost: 45 }),
  row({ id: 2, parentId: 1, position: 1, cost: 10 }),
]);
const levelHtml = renderToStaticMarkup(
  React.createElement(ExplainPlanView, { tree: levelTree, text: null, warnings: [] }),
);
assert.match(levelHtml, /is-cost-high/);
assert.match(levelHtml, /is-cost-medium/);
assert.match(levelHtml, /is-cost-low/);
assert.match(levelHtml, /data-cost-level="high"/);
assert.match(levelHtml, /data-cost-level="medium"/);
assert.match(levelHtml, /data-cost-level="low"/);
assert.match(levelHtml, /custo 90 \(alto\)/);
assert.match(levelHtml, /custo 45 \(médio\)/);
assert.match(levelHtml, /custo 10 \(baixo\)/);

/* Contexto do SQL explicado aparece truncado no cabeçalho. */
const withSql = renderToStaticMarkup(
  React.createElement(ExplainPlanView, {
    tree,
    text: null,
    warnings: [],
    sql: '  select *\n  from emp  ',
  }),
);
assert.match(withSql, /explain__sql/);
assert.match(withSql, /select \* from emp/);

const nullCost = buildExplainTree([row({ id: 0, cost: null, cardinality: null })]);
const nullHtml = renderToStaticMarkup(
  React.createElement(ExplainPlanView, { tree: nullCost, text: null, warnings: [] }),
);
assert.match(nullHtml, /custo —/);
assert.match(nullHtml, /cardinalidade —/);
assert.match(nullHtml, /Custo total —/);
assert.match(nullHtml, /Caminho crítico —/);

const empty = buildExplainTree([]);
const emptyHtml = renderToStaticMarkup(
  React.createElement(ExplainPlanView, { tree: empty, text: null, warnings: empty.warnings }),
);
assert.match(emptyHtml, /Plano vazio/);
assert.match(emptyHtml, /plano vazio/);

console.log('explain-plan-ui: ok');
