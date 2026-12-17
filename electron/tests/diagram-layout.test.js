'use strict';
const assert = require('assert');
const {
  visibleColumns,
  buildAnchorColumns,
  buildSchemaDiagramLayout,
  applySchemaDiagramPositions,
  MAX_VISIBLE_COLUMNS,
  CARD_W,
  HEADER_H,
  ROW_H,
  PAD_Y,
} = require('../../.tmp/diagramlayout/diagram/layout.js');

/* ---------- Contrato de colunas visíveis ---------- */

const table = {
  name: 'WIDE',
  primaryKey: ['C59'],
  columns: Array.from({ length: 60 }, (_, i) => ({
    name: `C${String(i).padStart(2, '0')}`,
    type: 'NUMBER',
    nullable: true,
    virtual: false,
    pk: i === 59,
    fk: false,
  })),
  comment: null,
  externalFkCount: 0,
};
const relations = [{
  id: 'FK_WIDE', name: 'FK_WIDE', source: 'WIDE', target: 'OTHER',
  sourceColumns: ['C00'], targetColumns: ['ID'], disabled: false, validated: true,
}];
const visible = visibleColumns(table, relations, new Set());
assert.strictEqual(MAX_VISIBLE_COLUMNS, 48);
assert.strictEqual(CARD_W, 236);
assert.strictEqual(HEADER_H, 30);
assert.strictEqual(ROW_H, 18);
assert.strictEqual(PAD_Y, 6);
assert.strictEqual(visible.columns.length, 48);
assert.strictEqual(visible.columns[0].name, 'C59');  // PK primeiro
assert.strictEqual(visible.columns[1].name, 'C00');  // FK de origem
assert.strictEqual(visible.hidden, 12);
const expanded = visibleColumns(table, relations, new Set(['WIDE']));
assert.strictEqual(expanded.hidden, 0);
assert.strictEqual(expanded.columns.length, 60);
assert.strictEqual(expanded.columns[0].name, 'C59');

/* Colunas referenciadas por FKs de entrada também são chave. */
const parentTable = {
  name: 'PARENT',
  primaryKey: ['A'],
  columns: [
    { name: 'A', type: 'NUMBER', nullable: false, virtual: false, pk: true, fk: false },
    { name: 'B', type: 'NUMBER', nullable: true, virtual: false, pk: false, fk: false },
    { name: 'C', type: 'NUMBER', nullable: true, virtual: false, pk: false, fk: false },
  ],
  comment: null,
  externalFkCount: 0,
};
const incoming = [{
  id: 'FK_CHILD_PARENT', name: 'FK_CHILD_PARENT', source: 'CHILD', target: 'PARENT',
  sourceColumns: ['B'], targetColumns: ['C'], disabled: false, validated: true,
}];
assert.deepStrictEqual(
  visibleColumns(parentTable, incoming, new Set()).columns.map(column => column.name),
  ['A', 'C', 'B'],
);
const limited = visibleColumns(table, relations, new Set(), 10);
assert.strictEqual(limited.columns.length, 10);
assert.strictEqual(limited.columns[0].name, 'C59');
assert.strictEqual(limited.columns[1].name, 'C00');
assert.strictEqual(limited.hidden, 50);

/* Se as chaves passarem do limite, todas entram. */
const manyKeysTable = {
  name: 'KEYS',
  primaryKey: Array.from({ length: 50 }, (_, i) => `K${String(i).padStart(2, '0')}`),
  columns: [
    ...Array.from({ length: 50 }, (_, i) => ({
      name: `K${String(i).padStart(2, '0')}`,
      type: 'NUMBER',
      nullable: false,
      virtual: false,
      pk: true,
      fk: false,
    })),
    { name: 'EXTRA', type: 'DATE', nullable: true, virtual: false, pk: false, fk: false },
  ],
  comment: null,
  externalFkCount: 0,
};
const manyKeys = visibleColumns(manyKeysTable, [], new Set());
assert.strictEqual(manyKeys.columns.length, 50);
assert.strictEqual(manyKeys.hidden, 1);

/* Tabela que é fonte E alvo: âncoras de origem vêm antes das referenciadas
   (pins a ordem exata de visibleColumns, preservada pela otimização O(N+M)). */
const bridge = {
  name: 'BRIDGE',
  primaryKey: ['ID'],
  columns: [
    { name: 'ID', type: 'NUMBER', nullable: false, virtual: false, pk: true, fk: false },
    { name: 'SRC', type: 'NUMBER', nullable: true, virtual: false, pk: false, fk: true },
    { name: 'REF', type: 'NUMBER', nullable: true, virtual: false, pk: false, fk: false },
    { name: 'Z', type: 'NUMBER', nullable: true, virtual: false, pk: false, fk: false },
  ],
  comment: null,
  externalFkCount: 0,
};
const bridgeRelations = [
  { id: 'FK_OUT', name: 'FK_OUT', source: 'BRIDGE', target: 'OTHER1', sourceColumns: ['SRC'], targetColumns: ['OTHER1_ID'], disabled: false, validated: true },
  { id: 'FK_IN', name: 'FK_IN', source: 'OTHER2', target: 'BRIDGE', sourceColumns: ['OTHER2_ID'], targetColumns: ['REF'], disabled: false, validated: true },
];
assert.deepStrictEqual(
  visibleColumns(bridge, bridgeRelations, new Set()).columns.map(column => column.name),
  ['ID', 'SRC', 'REF', 'Z'],
);

/* buildAnchorColumns separa source/target por tabela em uma passada. */
const anchors = buildAnchorColumns(['BRIDGE', 'OTHER1'], bridgeRelations);
assert.deepStrictEqual(anchors.source.get('BRIDGE'), ['SRC']);
assert.deepStrictEqual(anchors.target.get('BRIDGE'), ['REF']);
assert.deepStrictEqual(anchors.target.get('OTHER1'), ['OTHER1_ID']);
assert.deepStrictEqual(anchors.source.get('OTHER1'), []);

/* Ordem inversa das relações (alvo vem antes da fonte na lista): a ordem das
   colunas continua fonte → alvo (agrupada por direção, não pela ordem das
   relações). Sela o contrato de agrupamento — pega qualquer versão que
   intercalasse por ordem de relação em vez de agrupar por direção. */
const bridgeReverse = [
  bridgeRelations[1], // FK_IN (alvo REF) primeiro
  bridgeRelations[0], // FK_OUT (fonte SRC) depois
];
assert.deepStrictEqual(
  visibleColumns(bridge, bridgeReverse, new Set()).columns.map(column => column.name),
  ['ID', 'SRC', 'REF', 'Z'],
);

/* ---------- Fixtures do layout ---------- */

function col(name, options = {}) {
  return {
    name,
    type: options.type ?? 'NUMBER',
    nullable: options.nullable ?? true,
    virtual: options.virtual ?? false,
    pk: options.pk ?? false,
    fk: options.fk ?? false,
  };
}

function tbl(name, columns, options = {}) {
  return {
    name,
    comment: options.comment ?? null,
    columns,
    primaryKey: options.primaryKey ?? [],
    externalFkCount: options.externalFkCount ?? 0,
  };
}

function rel(id, source, target, sourceColumns, targetColumns, options = {}) {
  return {
    id,
    name: options.name ?? id,
    source,
    target,
    sourceColumns,
    targetColumns,
    disabled: options.disabled ?? false,
    validated: options.validated ?? true,
  };
}

function dgm(tables, relationsList = []) {
  return { owner: 'SCOTT', tables, relations: relationsList, warnings: [], fetchedAt: 1 };
}

function assertNoOverlap(layout, label) {
  const rects = [...layout.tables.values()].map(entry => ({ name: entry.name, rect: entry.rect }));
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i].rect;
      const b = rects[j].rect;
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.strictEqual(overlap, false, `${label}: ${rects[i].name} sobrepõe ${rects[j].name}`);
    }
  }
}

function assertInsideBounds(layout, label) {
  for (const entry of layout.tables.values()) {
    const rect = entry.rect;
    assert.ok(rect.x >= layout.bounds.x, `${label}: ${entry.name} à esquerda de bounds`);
    assert.ok(rect.y >= layout.bounds.y, `${label}: ${entry.name} acima de bounds`);
    assert.ok(
      rect.x + rect.w <= layout.bounds.x + layout.bounds.w,
      `${label}: ${entry.name} à direita de bounds`,
    );
    assert.ok(
      rect.y + rect.h <= layout.bounds.y + layout.bounds.h,
      `${label}: ${entry.name} abaixo de bounds`,
    );
  }
}

function assertEdgePaths(layout) {
  for (const edge of layout.edges) {
    assert.ok(edge.path.startsWith('M '), `${edge.relationId}: path deve começar com M`);
    assert.ok(edge.crowFootPath.startsWith('M '), `${edge.relationId}: pé de galinha inválido`);
    assert.ok(edge.parentTickPath.startsWith('M '), `${edge.relationId}: tick do pai inválido`);
    assert.ok(
      edge.labelAxis === 'x' || edge.labelAxis === 'y',
      `${edge.relationId}: eixo de label inválido (${edge.labelAxis})`,
    );
  }
}

function canonical(layout) {
  return {
    bounds: layout.bounds,
    sections: layout.sections,
    tables: [...layout.tables.entries()].map(([name, entry]) => ({
      name,
      rect: entry.rect,
      columns: entry.columns.map(column => column.name),
      hiddenColumns: entry.hiddenColumns,
    })),
    edges: layout.edges.map(edge => ({
      relationId: edge.relationId,
      path: edge.path,
      crowFootPath: edge.crowFootPath,
      parentTickPath: edge.parentTickPath,
    })),
  };
}

/* ---------- Cadeia pai → filho e isoladas ---------- */

const chainDiagram = dgm(
  [
    tbl('DEPT', [
      col('DEPTNO', { type: 'NUMBER(2)', nullable: false, pk: true }),
      col('DNAME', { type: 'VARCHAR2(14)' }),
    ], { primaryKey: ['DEPTNO'] }),
    tbl('EMP', [
      col('EMPNO', { type: 'NUMBER(4)', nullable: false, pk: true }),
      col('DEPTNO', { type: 'NUMBER(2)', fk: true }),
    ], { primaryKey: ['EMPNO'] }),
    tbl('ISOLATED', [col('X', { type: 'DATE' })]),
  ],
  [rel('FK_EMP_DEPT', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO'])],
);
const layout = buildSchemaDiagramLayout(chainDiagram);
assert.strictEqual(layout.tables.size, 3);
assert.ok(layout.tables.get('EMP').rect.y > layout.tables.get('DEPT').rect.y);
assert.strictEqual(layout.edges.length, 1);
assert.ok(layout.edges[0].path.startsWith('M '));
assert.ok(layout.edges[0].path.includes(' C '));
assert.ok(layout.sections.some(section => /SEM RELACIONAMENTOS/.test(section.title)));
assert.ok(layout.bounds.w > 0 && layout.bounds.h > 0);
assert.strictEqual(layout.tables.get('DEPT').hiddenColumns, 0);
assertEdgePaths(layout);
assertInsideBounds(layout, 'cadeia');
assertNoOverlap(layout, 'cadeia');
assert.ok(layout.tables.get('ISOLATED').rect.y > layout.tables.get('EMP').rect.y);
const isolatedSection = layout.sections.find(section => /SEM RELACIONAMENTOS/.test(section.title));
assertInsideBounds(
  { bounds: isolatedSection.rect, tables: new Map([['ISOLATED', layout.tables.get('ISOLATED')]]) },
  'seção de isoladas',
);

/* ---------- Auto-FK: laço à direita e âncora na coluna-chave ---------- */

const selfDiagram = dgm([
  tbl('WIDE', [
    ...Array.from({ length: 59 }, (_, i) => col(`C${String(i).padStart(2, '0')}`)),
    col('C59', { pk: true }),
  ], { primaryKey: ['C59'] }),
], [rel('FK_WIDE_SELF', 'WIDE', 'WIDE', ['C00'], ['C59'])]);
const selfLayout = buildSchemaDiagramLayout(selfDiagram);
const wideLayout = selfLayout.tables.get('WIDE');
assert.strictEqual(selfLayout.tables.size, 1);
assert.strictEqual(selfLayout.edges.length, 1);
assert.strictEqual(selfLayout.sections.length, 0);  // auto-FK não é tabela isolada
assert.strictEqual(wideLayout.columns.length, 48);
assert.strictEqual(wideLayout.columns[0].name, 'C59');
assert.strictEqual(wideLayout.columns[1].name, 'C00');
assert.strictEqual(wideLayout.hiddenColumns, 12);
assert.strictEqual((selfLayout.edges[0].path.match(/ L /g) || []).length, 3);
assertEdgePaths(selfLayout);
const selfStart = /^M ([\d.-]+) ([\d.-]+) L /.exec(selfLayout.edges[0].path);
assert.ok(selfStart, 'auto-FK deve começar em M x y L');
const expectedAnchorY = wideLayout.rect.y + HEADER_H + PAD_Y + ROW_H + ROW_H / 2;
assert.strictEqual(Number(selfStart[2]), expectedAnchorY);

const expandedSelf = buildSchemaDiagramLayout(selfDiagram, { expandedTables: new Set(['WIDE']) });
assert.strictEqual(expandedSelf.tables.get('WIDE').hiddenColumns, 0);
assert.strictEqual(expandedSelf.tables.get('WIDE').columns.length, 60);
assert.ok(expandedSelf.tables.get('WIDE').rect.h > wideLayout.rect.h);
assert.ok(wideLayout.rect.h >= HEADER_H + PAD_Y * 2 + 48 * ROW_H);
assertNoOverlap(expandedSelf, 'auto-FK expandido');

const limitedLayout = buildSchemaDiagramLayout(selfDiagram, { maxVisibleColumns: 10 });
assert.strictEqual(limitedLayout.tables.get('WIDE').columns.length, 10);
assert.strictEqual(limitedLayout.tables.get('WIDE').hiddenColumns, 50);
assertNoOverlap(limitedLayout, 'limite de colunas');

/* ---------- Ciclos ---------- */

const cycleDiagram = dgm(
  [
    tbl('A', [col('ID', { pk: true }), col('B_ID', { fk: true })], { primaryKey: ['ID'] }),
    tbl('B', [col('ID', { pk: true }), col('A_ID', { fk: true })], { primaryKey: ['ID'] }),
  ],
  [
    rel('FK_A_B', 'A', 'B', ['B_ID'], ['ID']),
    rel('FK_B_A', 'B', 'A', ['A_ID'], ['ID']),
  ],
);
const cycleLayout = buildSchemaDiagramLayout(cycleDiagram);
assert.strictEqual(cycleLayout.tables.size, 2);
assert.strictEqual(cycleLayout.edges.length, 2);
assert.ok(Number.isFinite(cycleLayout.tables.get('A').rect.x));
assert.ok(Number.isFinite(cycleLayout.tables.get('B').rect.x));
assert.strictEqual(cycleLayout.sections.length, 0);
assert.notStrictEqual(cycleLayout.edges[0].path, cycleLayout.edges[1].path);
assertEdgePaths(cycleLayout);
assertNoOverlap(cycleLayout, 'ciclo A-B');

const threeCycle = dgm(
  [
    tbl('A', [col('ID', { pk: true }), col('NEXT_ID', { fk: true })], { primaryKey: ['ID'] }),
    tbl('B', [col('ID', { pk: true }), col('NEXT_ID', { fk: true })], { primaryKey: ['ID'] }),
    tbl('C', [col('ID', { pk: true }), col('NEXT_ID', { fk: true })], { primaryKey: ['ID'] }),
  ],
  [
    rel('FK_A_B', 'A', 'B', ['NEXT_ID'], ['ID']),
    rel('FK_B_C', 'B', 'C', ['NEXT_ID'], ['ID']),
    rel('FK_C_A', 'C', 'A', ['NEXT_ID'], ['ID']),
  ],
);
const threeCycleLayout = buildSchemaDiagramLayout(threeCycle);
assert.strictEqual(threeCycleLayout.tables.size, 3);
assert.strictEqual(threeCycleLayout.edges.length, 3);
assertEdgePaths(threeCycleLayout);
assertNoOverlap(threeCycleLayout, 'ciclo A-B-C');
assertInsideBounds(threeCycleLayout, 'ciclo A-B-C');

/* ---------- Duas FKs entre o mesmo par usam lanes diferentes ---------- */

const laneDiagram = dgm(
  [
    tbl('DEPT', [col('DEPTNO', { pk: true })], { primaryKey: ['DEPTNO'] }),
    tbl('EMP', [
      col('EMPNO', { pk: true }),
      col('DEPTNO', { fk: true }),
    ], { primaryKey: ['EMPNO'] }),
  ],
  [
    rel('FK_EMP_DEPT_A', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO']),
    rel('FK_EMP_DEPT_B', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO']),
  ],
);
const laneLayout = buildSchemaDiagramLayout(laneDiagram);
assert.strictEqual(laneLayout.edges.length, 2);
assert.notStrictEqual(laneLayout.edges[0].path, laneLayout.edges[1].path);
assertEdgePaths(laneLayout);
assertNoOverlap(laneLayout, 'lanes');

const selfLaneDiagram = dgm([
  tbl('EMP', [
    col('EMPNO', { pk: true }),
    col('MGR', { fk: true }),
  ], { primaryKey: ['EMPNO'] }),
], [
  rel('FK_EMP_MGR_A', 'EMP', 'EMP', ['MGR'], ['EMPNO']),
  rel('FK_EMP_MGR_B', 'EMP', 'EMP', ['MGR'], ['EMPNO']),
]);
const selfLaneLayout = buildSchemaDiagramLayout(selfLaneDiagram);
assert.strictEqual(selfLaneLayout.edges.length, 2);
assert.notStrictEqual(selfLaneLayout.edges[0].path, selfLaneLayout.edges[1].path);
assert.strictEqual((selfLaneLayout.edges[0].path.match(/ L /g) || []).length, 3);
assert.strictEqual((selfLaneLayout.edges[1].path.match(/ L /g) || []).length, 3);

/* Modelo parcial: coluna ausente ancora no centro do header. */
const partialDiagram = dgm([
  tbl('EMP', [col('EMPNO', { pk: true })], { primaryKey: ['EMPNO'] }),
], [
  rel('FK_EMP_MISSING', 'EMP', 'EMP', ['NAO_EXISTE'], ['EMPNO']),
]);
const partialLayout = buildSchemaDiagramLayout(partialDiagram);
const partialStart = /^M ([\d.-]+) ([\d.-]+) L /.exec(partialLayout.edges[0].path);
assert.ok(partialStart, 'âncora de fallback deve gerar path');
assert.strictEqual(
  Number(partialStart[2]),
  partialLayout.tables.get('EMP').rect.y + HEADER_H / 2,
);

/* ---------- Sem relações: grid de isoladas sem título ---------- */

const isolatedOnly = buildSchemaDiagramLayout(dgm([
  tbl('ONE', [col('X')]),
  tbl('TWO', [col('X')]),
  tbl('THREE', [col('X')]),
]));
assert.strictEqual(isolatedOnly.tables.size, 3);
assert.strictEqual(isolatedOnly.edges.length, 0);
assert.strictEqual(isolatedOnly.sections.length, 0);
assertNoOverlap(isolatedOnly, 'somente isoladas');
assertInsideBounds(isolatedOnly, 'somente isoladas');

const narrowDiagram = dgm(Array.from({ length: 5 }, (_, i) => tbl(`N${i}`, [col('X')])));
const narrowLayout = buildSchemaDiagramLayout(narrowDiagram, { bandWidth: 400 });
const wideGridLayout = buildSchemaDiagramLayout(narrowDiagram);
assert.strictEqual(narrowLayout.tables.size, 5);
assertNoOverlap(narrowLayout, 'bandWidth estreito');
assertInsideBounds(narrowLayout, 'bandWidth estreito');
assert.ok(narrowLayout.bounds.w < wideGridLayout.bounds.w);
assert.ok(narrowLayout.bounds.h > wideGridLayout.bounds.h);

/* ---------- Determinismo ---------- */

const richDiagram = dgm(
  [
    tbl('DEPT', [col('DEPTNO', { pk: true }), col('DNAME')], { primaryKey: ['DEPTNO'] }),
    tbl('EMP', [
      col('EMPNO', { pk: true }),
      col('DEPTNO', { fk: true }),
      col('MGR', { fk: true }),
      col('HIREDATE', { type: 'DATE' }),
    ], { primaryKey: ['EMPNO'] }),
    tbl('ISOLATED_A', [col('X')]),
    tbl('ISOLATED_B', [col('X')]),
    tbl('PROJECT', [col('PROJ_ID', { pk: true }), col('DEPTNO', { fk: true })], { primaryKey: ['PROJ_ID'] }),
  ],
  [
    rel('FK_EMP_DEPT', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO']),
    rel('FK_EMP_MGR', 'EMP', 'EMP', ['MGR'], ['EMPNO']),
    rel('FK_PROJECT_DEPT', 'PROJECT', 'DEPT', ['DEPTNO'], ['DEPTNO']),
  ],
);
const richBefore = JSON.stringify(richDiagram);
const richA = buildSchemaDiagramLayout(richDiagram);
const richB = buildSchemaDiagramLayout(richDiagram);
assert.strictEqual(JSON.stringify(richA), JSON.stringify(richB));
assert.deepStrictEqual(canonical(richA), canonical(richB));
assert.strictEqual(JSON.stringify(richDiagram), richBefore);  // entrada não é mutada
assertNoOverlap(richA, 'determinismo');
assertInsideBounds(richA, 'determinismo');

/* ---------- 100+ tabelas: todas posicionadas, sem sobreposição ---------- */

const bigTables = [];
const bigRelations = [];
for (let chain = 0; chain < 12; chain += 1) {
  for (let index = 0; index < 10; index += 1) {
    const number = chain * 10 + index;
    const name = `T${String(number).padStart(3, '0')}`;
    bigTables.push(tbl(name, [
      col('ID', { pk: true, nullable: false }),
      col('PARENT_ID', { fk: index > 0 }),
    ], { primaryKey: ['ID'] }));
    if (index > 0) {
      const parent = `T${String(number - 1).padStart(3, '0')}`;
      bigRelations.push(rel(`FK_${name}`, name, parent, ['PARENT_ID'], ['ID']));
    }
  }
}
for (let index = 0; index < 15; index += 1) {
  bigTables.push(tbl(`ISOLATED_${String(index).padStart(3, '0')}`, [col('X')]));
}
const bigDiagram = dgm(bigTables, bigRelations);
const bigLayout = buildSchemaDiagramLayout(bigDiagram);
assert.strictEqual(bigLayout.tables.size, 135);
assert.strictEqual(bigLayout.edges.length, 108);
assertNoOverlap(bigLayout, '100+ tabelas');
assertInsideBounds(bigLayout, '100+ tabelas');
assertEdgePaths(bigLayout);
assert.ok(bigLayout.sections.some(section => /SEM RELACIONAMENTOS/.test(section.title)));
for (const table of bigTables) {
  const placed = bigLayout.tables.get(table.name);
  assert.ok(placed, `${table.name} não foi posicionada`);
  assert.ok(Number.isFinite(placed.rect.x) && Number.isFinite(placed.rect.y));
}

/* Equivalência: o caminho hoisted do layout (buildAnchorColumns sobre todas as
   tabelas) produz as MESMAS colunas visíveis/hidden que a chamada pública
   visibleColumns por tabela (que reconstrói as âncoras a partir das relações).
   Guarda contra divergência entre os dois caminhos. */
function assertEquivalence(diagram, expanded, maxVisible) {
  const layout = buildSchemaDiagramLayout(diagram, { expandedTables: expanded, maxVisibleColumns: maxVisible });
  for (const table of diagram.tables) {
    const expected = visibleColumns(table, diagram.relations, expanded, maxVisible);
    const actual = layout.tables.get(table.name);
    assert.ok(actual, `${table.name} presente no layout`);
    assert.deepStrictEqual(
      actual.columns.map(column => column.name),
      expected.columns.map(column => column.name),
      `colunas visíveis de ${table.name} (hoisted vs per-table)`,
    );
    assert.strictEqual(actual.hiddenColumns, expected.hidden, `hidden de ${table.name}`);
  }
}
assertEquivalence(bigDiagram, new Set(), undefined);
assertEquivalence(bigDiagram, new Set(), 10);

/* ---------- Eixo preferido do label (colisão do M17) ---------- */

const orientationTables = [
  tbl('A', [col('ID', { pk: true })], { primaryKey: ['ID'] }),
  tbl('B', [col('A_ID', { fk: true })]),
];
const orientationRelations = [rel('FK_B_A', 'B', 'A', ['A_ID'], ['ID'])];
const horizontal = buildSchemaDiagramLayout(
  dgm(orientationTables, orientationRelations),
  { positions: new Map([['A', { x: 0, y: 0 }], ['B', { x: 500, y: 0 }]]) },
);
assert.strictEqual(horizontal.edges.length, 1);
assert.strictEqual(horizontal.edges[0].labelAxis, 'y');
const vertical = buildSchemaDiagramLayout(
  dgm(orientationTables, orientationRelations),
  { positions: new Map([['A', { x: 0, y: 0 }], ['B', { x: 0, y: 500 }]]) },
);
assert.strictEqual(vertical.edges.length, 1);
assert.strictEqual(vertical.edges[0].labelAxis, 'x');

/* ---------- Posições manuais sem refazer o layout base (G2) ---------- */

const positionBase = buildSchemaDiagramLayout(dgm(
  [
    tbl('A', [col('ID', { pk: true })], { primaryKey: ['ID'] }),
    tbl('B', [col('A_ID', { fk: true })]),
  ],
  [rel('FK_B_A', 'B', 'A', ['A_ID'], ['ID'])],
));
const positionRelations = [rel('FK_B_A', 'B', 'A', ['A_ID'], ['ID'])];
const movedA = applySchemaDiagramPositions(
  positionBase,
  positionRelations,
  new Map([['A', { x: 500, y: 120 }]]),
);
assert.strictEqual(movedA.tables.get('A').rect.x, 500);
assert.strictEqual(movedA.tables.get('A').rect.y, 120);
assert.strictEqual(movedA.tables.get('B'), positionBase.tables.get('B'));
assert.notStrictEqual(movedA.tables.get('A'), positionBase.tables.get('A'));
assert.notStrictEqual(positionBase.tables.get('A').rect.x, 500);
assert.strictEqual(movedA.sections.length, 0);
assert.strictEqual(movedA.edges.length, 1);
assert.notStrictEqual(movedA.edges[0].path, positionBase.edges[0].path);
const unchangedPositions = applySchemaDiagramPositions(positionBase, [], new Map());
assert.strictEqual(unchangedPositions, positionBase);

/* Arrasto incremental: só arestas incidentes à tabela movida são reconstruídas;
   a aresta não incidente mantém a identidade do layout base. */
const incrementalRelations = [
  rel('FK_B_A', 'B', 'A', ['A_ID'], ['ID']),
  rel('FK_C_B', 'C', 'B', ['B_ID'], ['ID']),
];
const incrementalBase = buildSchemaDiagramLayout(dgm(
  [
    tbl('A', [col('ID', { pk: true })], { primaryKey: ['ID'] }),
    tbl('B', [col('A_ID', { fk: true }), col('ID', { pk: true })], { primaryKey: ['ID'] }),
    tbl('C', [col('B_ID', { fk: true })]),
  ],
  incrementalRelations,
));
const incrementalMoved = applySchemaDiagramPositions(
  incrementalBase,
  incrementalRelations,
  new Map([['A', { x: 640, y: 180 }]]),
);
const baseIncident = incrementalBase.edges.find(edge => edge.relationId === 'FK_B_A');
const baseUnaffected = incrementalBase.edges.find(edge => edge.relationId === 'FK_C_B');
const movedIncident = incrementalMoved.edges.find(edge => edge.relationId === 'FK_B_A');
const movedUnaffected = incrementalMoved.edges.find(edge => edge.relationId === 'FK_C_B');
assert.notStrictEqual(movedIncident, baseIncident, 'aresta incidente é reconstruída');
assert.notStrictEqual(movedIncident.path, baseIncident.path, 'aresta incidente acompanha o card');
assert.strictEqual(movedUnaffected, baseUnaffected, 'aresta não incidente é reutilizada');

console.log('diagram-layout: ok');
