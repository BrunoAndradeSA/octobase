'use strict';
/* Mapeamento do ViewJoinGraph para o SchemaDiagram e layout da variante join.
   Puro: sem React/DOM/banco. */
const assert = require('assert');
const { joinGraphToSchemaDiagram } = require('../../.tmp/joindiagram/diagram/joinModel.js');
const { buildSchemaDiagramLayout } = require('../../.tmp/joindiagram/diagram/layout.js');

const graph = {
  view: { owner: 'DES', name: 'V' },
  nodes: [
    {
      key: 'n1', label: 'EMP e', name: 'EMP', owner: 'DES', alias: 'e',
      kind: 'TABLE', order: 1, link: null,
    },
    {
      key: 'n2', label: 'DEPT d', name: 'DEPT', owner: 'DES', alias: 'd',
      kind: 'TABLE', order: 2, link: null,
    },
    {
      key: 'n3', label: 'VW_X', name: 'VW_X', owner: 'DES', alias: null,
      kind: 'VIEW', order: 3, link: { owner: 'DES', name: 'VW_X' },
    },
  ],
  edges: [
    {
      id: 'e1', source: 'n1', target: 'n2', joinType: 'LEFT',
      condition: 'e.deptno = d.deptno',
      label: 'LEFT JOIN · e.deptno = d.deptno', implicit: false, outer: false,
    },
    {
      id: 'e2', source: 'n2', target: 'n3', joinType: 'WHERE',
      condition: 'd.id = VW_X.id',
      label: 'WHERE · d.id = VW_X.id', implicit: true, outer: false,
    },
  ],
  warnings: ['aviso de teste'],
  parsed: true,
  truncated: false,
  fetchedAt: 123,
  textLength: 10,
};

const diagram = joinGraphToSchemaDiagram(graph);
assert.strictEqual(diagram.variant, 'join');
assert.strictEqual(diagram.owner, 'DES');
assert.strictEqual(diagram.view.name, 'V');
assert.strictEqual(diagram.tables.length, 3);
assert.strictEqual(diagram.tables[0].name, 'n1');
assert.strictEqual(diagram.tables[0].label, 'EMP e');
assert.strictEqual(diagram.tables[0].order, 1);
assert.deepStrictEqual(diagram.tables[2].link, { owner: 'DES', name: 'VW_X' });
assert.strictEqual(diagram.relations[0].kind, 'join');
assert.strictEqual(diagram.relations[0].joinType, 'LEFT');
assert.strictEqual(diagram.relations[0].label, 'LEFT JOIN · e.deptno = d.deptno');
assert.strictEqual(diagram.relations[1].implicit, true);
assert.deepStrictEqual(diagram.warnings, ['aviso de teste']);
assert.strictEqual(diagram.fetchedAt, 123);

const layout = buildSchemaDiagramLayout(diagram);
assert.strictEqual(layout.tables.size, 3);
assert.strictEqual(layout.edges.length, 2);
for (const edge of layout.edges) {
  assert.ok(Number.isFinite(edge.labelPoint.x), 'labelPoint.x');
  assert.ok(Number.isFinite(edge.labelPoint.y), 'labelPoint.y');
  assert.strictEqual(edge.crowFootPath, '');
  assert.strictEqual(edge.parentTickPath, '');
  assert.ok(edge.path.startsWith('M '));
}
const bounds = layout.bounds;
assert.ok(bounds.w > 0 && bounds.h > 0);

/* Relações ER continuam com notação de pé de galinha. */
const er = {
  owner: 'SCOTT',
  tables: [
    { name: 'EMP', comment: null, columns: [], primaryKey: [], externalFkCount: 0 },
    { name: 'DEPT', comment: null, columns: [], primaryKey: [], externalFkCount: 0 },
  ],
  relations: [{
    id: 'FK', name: 'FK', source: 'EMP', target: 'DEPT',
    sourceColumns: [], targetColumns: [], disabled: false, validated: true,
  }],
  warnings: [],
  fetchedAt: 1,
};
const erLayout = buildSchemaDiagramLayout(er);
assert.ok(erLayout.edges[0].labelPoint);
assert.ok(erLayout.edges[0].crowFootPath.length > 0);
assert.ok(erLayout.edges[0].parentTickPath.length > 0);

console.log('join-diagram: mapping/layout ok');

/* ------------------------- SSR da variante join ------------------------- */
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { SchemaDiagram } = require('../../.tmp/joindiagram/diagram/SchemaDiagram.js');

const joinHtml = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram,
  selected: null,
  onSelect() {},
  focusToken: 0,
  query: '',
  viewport: { width: 1200, height: 800 },
  variant: 'join',
  onOpenLink() {},
}));

assert.match(joinHtml, /class="der-stage"/);
assert.match(joinHtml, /aria-label="Diagrama de joins da view DES\.V"/);
assert.match(joinHtml, /data-table="n1"/);
assert.match(joinHtml, /data-kind="TABLE"/);
assert.match(joinHtml, /data-order="1"/);
assert.match(joinHtml, /EMP e/);
assert.match(joinHtml, /class="der-card__link"/);
assert.match(joinHtml, /aria-label="Abrir diagrama de DES\.VW_X"/);
assert.match(joinHtml, /class="der-edge[^"]*der-edge--join/);
assert.match(joinHtml, /der-edge--left/);
assert.match(joinHtml, /LEFT JOIN/);
assert.match(joinHtml, /WHERE/);
assert.doesNotMatch(joinHtml, /der-edge__foot/);
assert.doesNotMatch(joinHtml, /der-edge__tick/);
assert.doesNotMatch(joinHtml, /foreignObject/);
assert.doesNotMatch(joinHtml, /innerHTML/);

/* Default ER: a variante não pode mudar o comportamento existente. */
const erDiagram = {
  owner: 'SCOTT',
  tables: [
    { name: 'EMP', comment: null, columns: [], primaryKey: [], externalFkCount: 0 },
    { name: 'DEPT', comment: null, columns: [], primaryKey: [], externalFkCount: 0 },
  ],
  relations: [{
    id: 'FK', name: 'FK', source: 'EMP', target: 'DEPT',
    sourceColumns: [], targetColumns: [], disabled: false, validated: true,
  }],
  warnings: [],
  fetchedAt: 1,
};
const erHtml = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram: erDiagram,
  selected: null,
  onSelect() {},
  focusToken: 0,
  query: '',
  viewport: { width: 1200, height: 800 },
}));
assert.match(erHtml, /aria-label="Diagrama ER do schema SCOTT"/);
assert.match(erHtml, /der-edge__foot/);
assert.doesNotMatch(erHtml, /der-card__link/);

console.log('join-diagram: SSR ok');

/* ------------------------- navegação do popup ------------------------- */
const { pushView, popView, currentView, viewKey } = require('../../.tmp/joindiagram/diagram/viewJoinNav.js');

{
  let s = { stack: [{ owner: 'DES', name: 'A' }], index: 0 };
  s = pushView(s, { owner: 'DES', name: 'B' });
  assert.strictEqual(currentView(s).name, 'B');
  assert.strictEqual(s.stack.length, 2);
  s = pushView(s, { owner: 'DES', name: 'A' });
  assert.strictEqual(s.blocked, 'cycle');
  assert.strictEqual(s.stack.length, 2);
  s = popView(s);
  assert.strictEqual(currentView(s).name, 'A');
  assert.strictEqual(s.blocked, undefined);
  assert.strictEqual(viewKey({ owner: 'des', name: 'a' }), 'DES.A');
}
{
  let s = { stack: [{ owner: 'DES', name: 'V0' }], index: 0 };
  for (let i = 1; i < 16; i += 1) s = pushView(s, { owner: 'DES', name: `V${i}` });
  assert.strictEqual(s.stack.length, 16);
  const blocked = pushView(s, { owner: 'DES', name: 'V16' });
  assert.strictEqual(blocked.blocked, 'limit');
  assert.strictEqual(blocked.stack.length, 16);
}

/* ------------------------- painel da aba ------------------------- */
const { JoinModelPanel } = require('../../.tmp/joindiagram/results/JoinModelPanel.js');

const loadingHtml = renderToStaticMarkup(React.createElement(JoinModelPanel, {
  owner: 'DES', name: 'V', graph: null, loading: true, error: null,
}));
assert.match(loadingHtml, /join-skeleton/);
assert.match(loadingHtml, /aria-busy="true"/);

const errorHtml = renderToStaticMarkup(React.createElement(JoinModelPanel, {
  owner: 'DES', name: 'V', graph: null, loading: false, error: 'boom',
}));
assert.match(errorHtml, /notice notice--danger/);
assert.match(errorHtml, /boom/);

const panelHtml = renderToStaticMarkup(React.createElement(JoinModelPanel, {
  owner: 'DES', name: 'V', graph, loading: false, error: null, onOpenView() {},
}));
assert.match(panelHtml, /class="join-panel"/);
assert.match(panelHtml, /class="der-stage"/);
assert.match(panelHtml, /3 nós · 2 joins/);
assert.match(panelHtml, /INNER/);
assert.match(panelHtml, /LEFT/);
assert.match(panelHtml, /WHERE/);
assert.match(panelHtml, /LEFT JOIN/);
assert.match(panelHtml, /Abrir diagrama de DES\.VW_X/);

const fallbackGraph = {
  ...graph,
  parsed: false,
  edges: [],
  warnings: ['Não foi possível interpretar.'],
};
const fallbackHtml = renderToStaticMarkup(React.createElement(JoinModelPanel, {
  owner: 'DES', name: 'V', graph: fallbackGraph, loading: false, error: null,
}));
assert.match(fallbackHtml, /parcial/);
assert.match(fallbackHtml, /notice notice--warn/);
assert.match(fallbackHtml, /Não foi possível interpretar/);

const emptyHtml = renderToStaticMarkup(React.createElement(JoinModelPanel, {
  owner: 'DES', name: 'V',
  graph: { ...graph, nodes: [], edges: [], warnings: [] },
  loading: false, error: null,
}));
assert.match(emptyHtml, /Nenhum join nesta view/);

console.log('join-diagram: painel/nav ok');

/* ------------------------- popup SSR ------------------------- */
const { ViewJoinDialog } = require('../../.tmp/joindiagram/diagram/ViewJoinDialog.js');
const dialogHtml = renderToStaticMarkup(React.createElement(ViewJoinDialog, {
  tabId: 's1',
  initial: { owner: 'DES', name: 'A' },
  loadGraph: () => new Promise(() => {}),
  onClose() {},
}));
assert.match(dialogHtml, /class="overlay"/);
assert.match(dialogHtml, /dialog--join-model/);
assert.match(dialogHtml, /Modelo — DES\.A/);
assert.match(dialogHtml, /join-skeleton/);
assert.doesNotMatch(dialogHtml, />Voltar</);

console.log('join-diagram: popup ok');

/* ------------------------- cache do popup ------------------------- */
const { discardLoading } = require('../../.tmp/joindiagram/diagram/viewJoinCache.js');
{
  const cache = {
    'DES.A': { loading: true },
    'DES.B': { loading: false, graph },
  };
  const next = discardLoading(cache, 'DES.A');
  assert.strictEqual(next['DES.A'], undefined);
  assert.strictEqual(next['DES.B'], cache['DES.B']);
  assert.strictEqual(cache['DES.A'].loading, true);
  assert.strictEqual(discardLoading(cache, 'DES.B'), cache);
}

console.log('join-diagram: cache ok');

{
  /* Voltar deixa entradas à frente; elas não são "ciclo" para um novo push. */
  let s = {
    stack: [{ owner: 'DES', name: 'A' }, { owner: 'DES', name: 'B' }],
    index: 1,
  };
  s = popView(s);
  s = pushView(s, { owner: 'DES', name: 'B' });
  assert.strictEqual(currentView(s).name, 'B');
  assert.strictEqual(s.stack.length, 2);
  assert.strictEqual(s.blocked, undefined);
}

console.log('join-diagram: voltar/frente ok');

/* ------------------------- layouts e destaque ------------------------- */
const gridLayout = buildSchemaDiagramLayout(diagram, { layout: 'grid' });
assert.strictEqual(gridLayout.tables.size, 3);
assert.strictEqual(gridLayout.edges.length, 2);
assert.ok(gridLayout.edges.every(edge => Number.isFinite(edge.labelPoint.x)));
assert.ok(gridLayout.bounds.w > 0 && gridLayout.bounds.h > 0);

const circleLayout = buildSchemaDiagramLayout(diagram, { layout: 'circle' });
assert.strictEqual(circleLayout.tables.size, 3);
assert.strictEqual(circleLayout.edges.length, 2);
assert.ok(circleLayout.bounds.w > 0 && circleLayout.bounds.h > 0);
assert.notStrictEqual(
  JSON.stringify([...circleLayout.tables.values()].map(table => table.rect)),
  JSON.stringify([...gridLayout.tables.values()].map(table => table.rect)),
);

const selectedHtml = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram,
  selected: 'n1',
  onSelect() {},
  focusToken: 0,
  query: '',
  viewport: { width: 1200, height: 800 },
  variant: 'join',
  layoutMode: 'grid',
  onOpenLink() {},
}));
assert.match(selectedHtml, /data-layout="grid"/);
const edgeClass = id => {
  const match = new RegExp(`<g class="([^"]*)" data-relation="${id}"`).exec(selectedHtml);
  assert.ok(match, `aresta ${id}`);
  return match[1];
};
assert.match(edgeClass('e1'), /der-edge--active/);
assert.doesNotMatch(edgeClass('e1'), /der-edge--dimmed/);
assert.match(edgeClass('e2'), /der-edge--dimmed/);
const cardTag = name => {
  const match = new RegExp(`<g class="der-card[^"]*"[^>]*data-table="${name}"[^>]*>`).exec(selectedHtml);
  assert.ok(match, `card ${name}`);
  return match[0];
};
assert.match(cardTag('n1'), /data-selected="true"/);
assert.match(cardTag('n2'), /data-connected="true"/);
assert.match(cardTag('n3'), /data-dimmed="true"/);

const panelGridHtml = renderToStaticMarkup(React.createElement(JoinModelPanel, {
  owner: 'DES', name: 'V', graph, loading: false, error: null, onOpenView() {},
}));
assert.match(panelGridHtml, /class="join-layout"/);
assert.match(panelGridHtml, /Hierárquico/);
assert.match(panelGridHtml, /Reorganizar/);
assert.match(panelGridHtml, /data-layout="layered"/);

console.log('join-diagram: layouts/destaque ok');

/* ------------------------- posições livres ------------------------- */
const {
  clearAllJoinPositions,
  clearJoinPositions,
  joinPositionKey,
  loadJoinPositions,
  saveJoinPositions,
} = require('../../.tmp/joindiagram/diagram/joinPositions.js');
clearAllJoinPositions();
assert.strictEqual(joinPositionKey('des', 'vw_x'), 'DES.VW_X');
saveJoinPositions('DES.VW_X', new Map([['n1', { x: 10, y: 20 }]]));
const loaded = loadJoinPositions('DES.VW_X');
assert.deepStrictEqual(loaded.get('n1'), { x: 10, y: 20 });
loaded.set('n1', { x: 99, y: 99 });
assert.deepStrictEqual(loadJoinPositions('DES.VW_X').get('n1'), { x: 10, y: 20 });
clearJoinPositions('DES.VW_X');
assert.strictEqual(loadJoinPositions('DES.VW_X').size, 0);

const manualLayout = buildSchemaDiagramLayout(diagram, {
  positions: new Map([
    ['n1', { x: 300, y: 200 }],
    ['n2', { x: 40, y: 20 }],
    ['n3', { x: 600, y: 350 }],
  ]),
});
assert.strictEqual(manualLayout.tables.get('n1').rect.x, 300);
assert.strictEqual(manualLayout.tables.get('n1').rect.y, 200);
assert.strictEqual(manualLayout.tables.get('n2').rect.x, 40);
assert.strictEqual(manualLayout.edges.length, 2);
assert.ok(manualLayout.edges.every(edge => Number.isFinite(edge.labelPoint.x)));
assert.strictEqual(manualLayout.bounds.x, 40);
assert.strictEqual(manualLayout.bounds.y, 20);

assert.match(joinHtml, /der-card--draggable/);

console.log('join-diagram: posições livres ok');
