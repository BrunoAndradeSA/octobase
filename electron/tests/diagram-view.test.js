'use strict';
const assert = require('assert');
const {
  MIN_ZOOM,
  MAX_ZOOM,
  clampZoom,
  screenToWorld,
  worldToScreen,
  zoomAt,
  panBy,
  fitView,
  visibleWorldRect,
  intersects,
} = require('../../.tmp/diagramview/diagram/viewport.js');

function assertClose(actual, expected, label) {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${label}: esperado ${expected}, obtido ${actual}`,
  );
}

/* ---------- Contrato do viewport ---------- */

assert.strictEqual(MIN_ZOOM, 0.02);
assert.strictEqual(MAX_ZOOM, 2.5);
assert.strictEqual(clampZoom(0.001), MIN_ZOOM);
assert.strictEqual(clampZoom(10), MAX_ZOOM);
assert.strictEqual(clampZoom(1.25), 1.25);

const view = { x: 100, y: 50, k: 2 };
assert.deepStrictEqual(screenToWorld({ x: 100, y: 50 }, view), { x: 0, y: 0 });
assert.deepStrictEqual(worldToScreen({ x: 0, y: 0 }, view), { x: 100, y: 50 });

const zoomed = zoomAt(view, { x: 100, y: 50 }, 2);
assert.strictEqual(zoomed.k, 2.5); // clamp
assert.deepStrictEqual(zoomed, { x: 100, y: 50, k: 2.5 });

assert.deepStrictEqual(fitView({ x: 0, y: 0, w: 1000, h: 500 }, { width: 500, height: 500 }, 0), { x: 0, y: 125, k: 0.5 });
assert.deepStrictEqual(
  visibleWorldRect({ x: 0, y: 0, k: 2 }, { width: 100, height: 100 }, 0),
  { x: 0, y: 0, w: 50, h: 50 },
);
assert.strictEqual(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }), true);
assert.strictEqual(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 20, w: 10, h: 10 }), false);

/* ---------- zoom centrado no cursor ---------- */

const baseView = { x: 100, y: 50, k: 1 };
const cursor = { x: 175, y: 125 };
const beforeWorld = screenToWorld(cursor, baseView);
const anchored = zoomAt(baseView, cursor, 2);
assert.strictEqual(anchored.k, 2);
assert.deepStrictEqual(anchored, { x: 25, y: -25, k: 2 });
assert.deepStrictEqual(screenToWorld(cursor, anchored), beforeWorld);

const tiny = zoomAt({ x: 10, y: 20, k: 1 }, { x: 60, y: 70 }, 0.0001);
assert.strictEqual(tiny.k, MIN_ZOOM);
const tinyWorld = screenToWorld({ x: 60, y: 70 }, tiny);
assertClose(tinyWorld.x, 50, 'zoom mínimo mantém x do cursor');
assertClose(tinyWorld.y, 50, 'zoom mínimo mantém y do cursor');

const huge = zoomAt({ x: 10, y: 20, k: 1 }, { x: 60, y: 70 }, 100);
assert.strictEqual(huge.k, MAX_ZOOM);
const hugeWorld = screenToWorld({ x: 60, y: 70 }, huge);
assertClose(hugeWorld.x, 50, 'zoom máximo mantém x do cursor');
assertClose(hugeWorld.y, 50, 'zoom máximo mantém y do cursor');

const pristine = { x: 100, y: 50, k: 2 };
zoomAt(pristine, { x: 0, y: 0 }, 0.5);
assert.deepStrictEqual(pristine, { x: 100, y: 50, k: 2 });

/* ---------- pan ---------- */

assert.deepStrictEqual(panBy({ x: 10, y: 20, k: 1.5 }, -5, 7), { x: 5, y: 27, k: 1.5 });
assert.deepStrictEqual(panBy({ x: 0, y: 0, k: 1 }, 0, 0), { x: 0, y: 0, k: 1 });

/* ---------- fit ---------- */

// Viewport muito maior que o diagrama: o fit padrão não passa de 100%.
assert.deepStrictEqual(
  fitView({ x: 0, y: 0, w: 100, h: 100 }, { width: 1000, height: 1000 }, 0),
  { x: 450, y: 450, k: 1 },
);
// maxZoom explícito permite ampliar até o limite.
assert.deepStrictEqual(
  fitView({ x: 0, y: 0, w: 100, h: 100 }, { width: 1000, height: 1000 }, 0, 2),
  { x: 400, y: 400, k: 2 },
);
assert.strictEqual(
  fitView({ x: 0, y: 0, w: 100, h: 100 }, { width: 1000, height: 1000 }, 0, 10).k,
  MAX_ZOOM,
);
// Diagrama enorme: o fit não desce abaixo de MIN_ZOOM.
assert.deepStrictEqual(
  fitView({ x: 0, y: 0, w: 100000, h: 100000 }, { width: 500, height: 500 }, 0),
  { x: -750, y: -750, k: MIN_ZOOM },
);
// Schema real de ~300 tabelas (2324×16640) precisa caber abaixo do antigo 0,08.
assert.ok(
  fitView({ x: 0, y: 0, w: 2324, h: 16640 }, { width: 1100, height: 760 }, 32).k < 0.08,
  'fit de schema grande deve descer abaixo de 0,08',
);
// Centralização com bounds de origem não nula.
assert.deepStrictEqual(
  fitView({ x: -100, y: 200, w: 400, h: 100 }, { width: 800, height: 600 }, 0),
  { x: 300, y: 50, k: 1 },
);
// Bounds degenerados (uma tabela isolada) usam o maxZoom e centralizam o ponto.
assert.deepStrictEqual(
  fitView({ x: 10, y: 20, w: 0, h: 0 }, { width: 100, height: 100 }, 0),
  { x: 40, y: 30, k: 1 },
);
// Padding padrão de 32px por lado, conforme §8.2 (w-64/h-64).
const padded = fitView({ x: 0, y: 0, w: 1000, h: 500 }, { width: 500, height: 500 });
assertClose(padded.k, 0.436, 'padding padrão');
assertClose(padded.x, 32, 'padding centraliza em x');
assertClose(padded.y, 141, 'padding centraliza em y');

/* ---------- retângulo visível e culling ---------- */

assert.deepStrictEqual(
  visibleWorldRect({ x: -100, y: 50, k: 0.5 }, { width: 200, height: 100 }, 0),
  { x: 200, y: -100, w: 400, h: 200 },
);
// Margem padrão de 200px de tela.
assert.deepStrictEqual(
  visibleWorldRect({ x: 0, y: 0, k: 1 }, { width: 100, height: 100 }),
  { x: -200, y: -200, w: 500, h: 500 },
);
assert.deepStrictEqual(
  visibleWorldRect({ x: 0, y: 0, k: 1 }, { width: 100, height: 100 }, 50),
  { x: -50, y: -50, w: 200, h: 200 },
);

assert.strictEqual(intersects({ x: 0, y: 0, w: 100, h: 100 }, { x: 10, y: 10, w: 10, h: 10 }), true);
assert.strictEqual(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }), false);
assert.strictEqual(intersects({ x: -20, y: -20, w: 10, h: 10 }, { x: -15, y: -15, w: 10, h: 10 }), true);

/* ---------- Fixture do DER (EMP/DEPT) para o índice da sidebar ---------- */

const {
  buildTableIndex,
  filterTableIndex,
  relationsForTable,
  relationText,
} = require('../../.tmp/diagramview/diagram/info.js');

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

function dgm(tables, relations = []) {
  return { owner: 'SCOTT', tables, relations, warnings: [], fetchedAt: 1 };
}

const diagram = dgm(
  [
    tbl('DEPT', [
      col('DEPTNO', { type: 'NUMBER(2)', nullable: false, pk: true }),
      col('DNAME', { type: 'VARCHAR2(14)' }),
    ], { primaryKey: ['DEPTNO'] }),
    tbl('EMP', [
      col('EMPNO', { type: 'NUMBER(4)', nullable: false, pk: true }),
      col('ENAME', { type: 'VARCHAR2(10)' }),
      col('DEPTNO', { type: 'NUMBER(2)', fk: true }),
      col('MGR', { type: 'NUMBER(4)', fk: true }),
    ], { primaryKey: ['EMPNO'] }),
  ],
  [
    rel('FK_EMP_DEPT', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO']),
    rel('FK_EMP_MGR', 'EMP', 'EMP', ['MGR'], ['EMPNO']),
  ],
);

/* ---------- Índice de tabelas ---------- */

const index = buildTableIndex(diagram);
assert.deepStrictEqual(index.find(e => e.name === 'EMP'), { name: 'EMP', columns: 4, relations: 2 });
assert.deepStrictEqual(index.find(e => e.name === 'DEPT'), { name: 'DEPT', columns: 2, relations: 1 });
assert.deepStrictEqual(index.map(e => e.name), ['DEPT', 'EMP']);
assert.deepStrictEqual(buildTableIndex(dgm([])), []);
// Auto-FK conta como uma relação interna, não como duas pontas.
const selfCount = buildTableIndex(dgm(
  [tbl('SELF', [col('ID', { pk: true }), col('PARENT_ID', { fk: true })], { primaryKey: ['ID'] })],
  [rel('FK_SELF', 'SELF', 'SELF', ['PARENT_ID'], ['ID'], { disabled: true })],
));
assert.deepStrictEqual(selfCount, [{ name: 'SELF', columns: 2, relations: 1 }]);
// Relação para tabela fora do conjunto não inventa entrada.
const orphanCount = buildTableIndex(dgm(
  [tbl('LOCAL', [col('ID')])],
  [rel('FK_LOCAL_EXT', 'LOCAL', 'EXT', ['ID'], ['ID'])],
));
assert.deepStrictEqual(orphanCount, [{ name: 'LOCAL', columns: 1, relations: 1 }]);
assert.strictEqual(diagram.tables.length, 2);
assert.strictEqual(diagram.relations.length, 2);

/* ---------- Filtro do índice ---------- */

assert.deepStrictEqual(filterTableIndex(index, 'emp').map(e => e.name), ['EMP']);
assert.deepStrictEqual(filterTableIndex(index, 'EMP').map(e => e.name), ['EMP']);
assert.deepStrictEqual(filterTableIndex(index, '  eMp  ').map(e => e.name), ['EMP']);
assert.deepStrictEqual(filterTableIndex(index, 'de').map(e => e.name), ['DEPT']);
assert.deepStrictEqual(filterTableIndex(index, 'zzz'), []);
assert.deepStrictEqual(filterTableIndex(index, '').map(e => e.name), ['DEPT', 'EMP']);
assert.deepStrictEqual(filterTableIndex(index, '', 1).map(e => e.name), ['DEPT']);
assert.deepStrictEqual(filterTableIndex(index, '', 0), []);

const manyEntries = Array.from({ length: 250 }, (_, i) => ({
  name: `T${String(i).padStart(3, '0')}`,
  columns: 1,
  relations: 0,
}));
assert.strictEqual(filterTableIndex(manyEntries, '').length, 200);
assert.strictEqual(filterTableIndex(manyEntries, '')[199].name, 'T199');
assert.strictEqual(filterTableIndex(manyEntries, '', 500).length, 250);
assert.deepStrictEqual(
  filterTableIndex(manyEntries, 'T24').map(e => e.name),
  ['T240', 'T241', 'T242', 'T243', 'T244', 'T245', 'T246', 'T247', 'T248', 'T249'],
);

/* ---------- Relações por tabela ---------- */

const empRelations = relationsForTable(diagram, 'EMP');
assert.deepStrictEqual(empRelations.outgoing.map(r => r.id), ['FK_EMP_DEPT']);
assert.deepStrictEqual(empRelations.incoming.map(r => r.id), ['FK_EMP_MGR']);
const deptRelations = relationsForTable(diagram, 'DEPT');
assert.deepStrictEqual(deptRelations.outgoing, []);
assert.deepStrictEqual(deptRelations.incoming.map(r => r.id), ['FK_EMP_DEPT']);
const unknownRelations = relationsForTable(diagram, 'NOPE');
assert.deepStrictEqual(unknownRelations, { outgoing: [], incoming: [] });
// Auto-FK é listada como entrada (§5.8: FK_EMP_MGR em EMPNO ← EMP.MGR).
assert.deepStrictEqual(empRelations.incoming.map(r => r.id), ['FK_EMP_MGR']);
assert.deepStrictEqual(empRelations.outgoing.map(r => r.id), ['FK_EMP_DEPT']);

/* ---------- Texto das relações ---------- */

assert.strictEqual(relationText(diagram.relations[0], 'out'), 'FK_EMP_DEPT  DEPTNO → DEPT.DEPTNO');
assert.strictEqual(relationText(diagram.relations[1], 'in'), 'FK_EMP_MGR  EMP.MGR → EMPNO');
const composite = rel('FK_X', 'X', 'Y', ['A', 'B'], ['C', 'D']);
assert.strictEqual(relationText(composite, 'out'), 'FK_X  A,B → Y.C,D');
assert.strictEqual(relationText(composite, 'in'), 'FK_X  X.A,B → C,D');

console.log('diagram-view: ok');
