'use strict';
/* Mapeamento/merge/cache e SSR do Modelo de chamadas PL/SQL. */
const assert = require('assert');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { callGraphToSchemaDiagram, mergeCallExpansion } = require('../../.tmp/calldiagram/diagram/callModel.js');
const { buildSchemaDiagramLayout } = require('../../.tmp/calldiagram/diagram/layout.js');
const { SchemaDiagram } = require('../../.tmp/calldiagram/diagram/SchemaDiagram.js');
const {
  callGraphKey,
  clearAllCallGraphCache,
  clearCallGraphTab,
  clearCachedCallGraph,
  loadCachedCallGraph,
  saveCachedCallGraph,
  CALL_GRAPH_TTL_MS,
} = require('../../.tmp/calldiagram/diagram/callGraphCache.js');
const { CallModelPanel } = require('../../.tmp/calldiagram/results/CallModelPanel.js');

const graph = {
  root: { owner: 'DES', name: 'PKG_A', type: 'PACKAGE' },
  nodes: [
    { key: 'DES.PKG_A', owner: 'DES', packageName: null, name: 'PKG_A', kind: 'PACKAGE', visibility: null, params: [], returnType: null, expandable: true, expanded: true, external: false, order: 1 },
    { key: 'DES.PKG_A.P1', owner: 'DES', packageName: 'PKG_A', name: 'P1', kind: 'PROCEDURE', visibility: 'PUBLIC', params: [{ name: 'X', type: 'NUMBER', mode: 'IN' }], returnType: null, expandable: true, expanded: true, external: false, order: 2 },
    { key: 'DES.PKG_B.B1', owner: 'DES', packageName: 'PKG_B', name: 'B1', kind: 'ROUTINE', visibility: null, params: [], returnType: null, expandable: true, expanded: false, external: false, order: 3 },
  ],
  edges: [
    { id: 'ce1', source: 'DES.PKG_A', target: 'DES.PKG_A.P1', type: 'DECLARES' },
    { id: 'ce2', source: 'DES.PKG_A.P1', target: 'DES.PKG_B.B1', type: 'CALLS' },
  ],
  warnings: ['aviso'],
  truncated: false,
  fetchedAt: 10,
};

const diagram = callGraphToSchemaDiagram(graph);
assert.strictEqual(diagram.variant, 'call');
assert.deepStrictEqual(diagram.call, graph.root);
assert.strictEqual(diagram.tables[0].kind, 'PACKAGE');
assert.strictEqual(diagram.tables[1].label, 'PKG_A.P1');
assert.deepStrictEqual(diagram.tables[1].columns.map(c => [c.name, c.type]), [['X', 'IN NUMBER']]);
assert.strictEqual(diagram.tables[1].expandable, true);
assert.strictEqual(diagram.tables[1].expanded, true);
assert.strictEqual(diagram.relations[0].kind, 'declares');
assert.strictEqual(diagram.relations[1].kind, 'call');
assert.strictEqual(diagram.relations[1].label, 'calls');
const layered = buildSchemaDiagramLayout(diagram, { layout: 'layered' });
const pkgRect = layered.tables.get('DES.PKG_A');
const memberRect = layered.tables.get('DES.PKG_A.P1');
assert.ok(pkgRect && memberRect && pkgRect.rect.y < memberRect.rect.y, 'chamador deveria ficar acima do membro');
const callEdge = layered.edges.find(item => item.relation.kind === 'call');
const declaresEdge = layered.edges.find(item => item.relation.kind === 'declares');
assert.ok(callEdge?.arrowPath && callEdge.originPoint, 'aresta CALLS sem seta/origem');
assert.ok(declaresEdge?.arrowPath && declaresEdge.originPoint, 'aresta DECLARES sem seta/origem');

const expansion = {
  nodes: [
    { key: 'DES.PKG_B', owner: 'DES', packageName: null, name: 'PKG_B', kind: 'PACKAGE', visibility: null, params: [], returnType: null, expandable: true, expanded: false, external: false, order: 4 },
    { key: 'DES.PKG_B.B1', owner: 'DES', packageName: 'PKG_B', name: 'B1', kind: 'PROCEDURE', visibility: 'PUBLIC', params: [], returnType: null, expandable: true, expanded: true, external: false, order: 5 },
    { key: 'DES.PKG_C.C1', owner: 'DES', packageName: 'PKG_C', name: 'C1', kind: 'ROUTINE', visibility: null, params: [], returnType: null, expandable: true, expanded: false, external: false, order: 6 },
  ],
  edges: [
    { id: 'ce1', source: 'DES.PKG_B', target: 'DES.PKG_B.B1', type: 'DECLARES' },
    { id: 'ce2', source: 'DES.PKG_B.B1', target: 'DES.PKG_C.C1', type: 'CALLS' },
  ],
  warnings: ['expansao'],
  truncated: false,
  fetchedAt: 11,
};
const merged = mergeCallExpansion(graph, expansion, 'DES.PKG_B.B1');
assert.strictEqual(merged.nodes.length, 5);
const b1 = merged.nodes.find(n => n.key === 'DES.PKG_B.B1');
assert.strictEqual(b1.kind, 'PROCEDURE');
assert.strictEqual(b1.expanded, true);
assert.strictEqual(merged.edges.length, 4);
assert.strictEqual(new Set(merged.edges.map(edge => edge.id)).size, 4);
assert.deepStrictEqual(
  merged.nodes.map(node => node.key),
  [
    'DES.PKG_A',
    'DES.PKG_A.P1',
    'DES.PKG_B.B1',
    'DES.PKG_B',
    'DES.PKG_C.C1',
  ],
);
assert.ok(merged.nodes.slice(3).every(node => node.order > 3));
assert.ok(merged.warnings.includes('expansao'));
assert.strictEqual(mergeCallExpansion(merged, expansion).nodes.length, 5);

clearAllCallGraphCache();
const key = callGraphKey('s1', 'des', 'pkg_a', 'package');
assert.strictEqual(key, 's1|DES.PKG_A.PACKAGE');
clearAllCallGraphCache();
saveCachedCallGraph(key, graph, 1000);
assert.strictEqual(loadCachedCallGraph(key, 1001), graph);
assert.strictEqual(loadCachedCallGraph(key, 1000 + CALL_GRAPH_TTL_MS + 1), null);
saveCachedCallGraph(key, graph, 2000);
clearCachedCallGraph(key);
assert.strictEqual(loadCachedCallGraph(key, 2001), null);
clearAllCallGraphCache();
saveCachedCallGraph('s1|A', graph, 3000);
saveCachedCallGraph('s10|B', graph, 3000);
saveCachedCallGraph('s2|C', graph, 3000);
clearCallGraphTab('s1');
assert.strictEqual(loadCachedCallGraph('s1|A', 3001), null);
assert.strictEqual(loadCachedCallGraph('s10|B', 3001), graph);
assert.strictEqual(loadCachedCallGraph('s2|C', 3001), graph);

const html = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram,
  selected: 'DES.PKG_A.P1',
  onSelect() {},
  focusToken: 0,
  query: '',
  viewport: { width: 1200, height: 800 },
  variant: 'call',
  layoutMode: 'layered',
}));
assert.match(html, /aria-label="Diagrama de chamadas de DES\.PKG_A"/);
assert.match(html, /data-kind="PACKAGE"/);
assert.match(html, /data-kind="PROCEDURE"/);
assert.match(html, /data-expandable="true"/);
assert.match(html, /class="der-card__expand"/);
assert.match(html, /class="der-edge[^"]*der-edge--call/);
assert.match(html, /class="der-edge__arrow"/);
assert.match(html, /class="der-edge__origin"/);
assert.match(html, /class="der-edge[^"]*der-edge--declares/);
assert.match(html, /calls/);
assert.match(html, /declares/);
assert.match(html, /IN NUMBER/);
assert.match(html, /data-layout="layered"/);
assert.doesNotMatch(html, /foreignObject/);

const loading = renderToStaticMarkup(React.createElement(CallModelPanel, {
  tabId: 's1',
  owner: 'DES',
  name: 'PKG_A',
  type: 'PACKAGE',
  loadGraph: () => new Promise(() => {}),
  loadExpand: () => new Promise(() => {}),
}));
assert.match(loading, /join-skeleton/);
assert.match(loading, /aria-busy="true"/);

console.log('call-diagram: mapping/merge/cache/SSR ok');
