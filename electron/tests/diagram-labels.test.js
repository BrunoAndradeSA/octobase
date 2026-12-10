/** Plano de labels das arestas do diagrama (M17).
 *  Rodar via: npm run test:diagram-labels. */
'use strict';
const assert = require('assert');
const {
  LABEL_STEP,
  LABEL_RINGS,
  placeEdgeLabels,
} = require('../../.tmp/diagramlabels/diagram/labelLayout.js');

function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function rectOf(box, placement) {
  return {
    x: placement.x - box.w / 2,
    y: placement.y - box.h / 2,
    w: box.w,
    h: box.h,
  };
}

assert.strictEqual(LABEL_STEP, 18);
assert.strictEqual(LABEL_RINGS, 4);

/* Um label isolado fica no ponto original. */
const single = placeEdgeLabels([{ id: 'a', x: 100, y: 100, w: 40, h: 14 }]);
assert.deepStrictEqual(single.get('a'), { x: 100, y: 100, hidden: false });

/* Dois labels no mesmo ponto: o segundo desloca no eixo preferido (y). */
const pair = [
  { id: 'a', x: 100, y: 100, w: 40, h: 14, axis: 'y' },
  { id: 'b', x: 100, y: 100, w: 40, h: 14, axis: 'y' },
];
const placedPair = placeEdgeLabels(pair);
assert.strictEqual(placedPair.get('a').hidden, false);
assert.strictEqual(placedPair.get('b').hidden, false);
assert.strictEqual(placedPair.get('a').x, 100);
assert.strictEqual(placedPair.get('a').y, 100);
assert.notStrictEqual(placedPair.get('b').y, 100);
assert.strictEqual(placedPair.get('b').x, 100);
assert.strictEqual(overlaps(rectOf(pair[0], placedPair.get('a')), rectOf(pair[1], placedPair.get('b'))), false);

/* Eixo x: labels de arestas verticais deslocam na horizontal. */
const pairX = placeEdgeLabels([
  { id: 'a', x: 100, y: 100, w: 40, h: 14, axis: 'x' },
  { id: 'b', x: 100, y: 100, w: 40, h: 14, axis: 'x' },
]);
assert.strictEqual(pairX.get('b').hidden, false);
assert.notDeepStrictEqual(pairX.get('b'), { x: 100, y: 100, hidden: false });
assert.strictEqual(
  overlaps(
    rectOf({ x: 100, y: 100, w: 40, h: 14 }, pairX.get('a')),
    rectOf({ x: 100, y: 100, w: 40, h: 14 }, pairX.get('b')),
  ),
  false,
);

/* Obstáculo (card) empurra o label para fora. */
const obstacle = { x: 80, y: 90, w: 60, h: 30 };
const away = placeEdgeLabels(
  [{ id: 'a', x: 110, y: 105, w: 40, h: 14 }],
  { obstacles: [obstacle] },
);
assert.strictEqual(away.get('a').hidden, false);
assert.strictEqual(overlaps(rectOf({ x: 110, y: 105, w: 40, h: 14 }, away.get('a')), obstacle), false);

/* Aresta priorizada escolhe o ponto ideal mesmo chegando depois. */
const priority = placeEdgeLabels(
  [
    { id: 'normal', x: 100, y: 100, w: 40, h: 14 },
    { id: 'active', x: 100, y: 100, w: 40, h: 14 },
  ],
  { priority: new Set(['active']) },
);
assert.deepStrictEqual(priority.get('active'), { x: 100, y: 100, hidden: false });
assert.notDeepStrictEqual(priority.get('normal'), { x: 100, y: 100, hidden: false });

/* Sem espaço dentro dos anéis: normal oculta; priorizado continua visível. */
const packed = { x: 0, y: 0, w: 200, h: 200 };
const noRoom = placeEdgeLabels(
  [
    { id: 'normal', x: 100, y: 100, w: 40, h: 14 },
    { id: 'active', x: 100, y: 100, w: 40, h: 14 },
  ],
  { obstacles: [packed], priority: new Set(['active']), rings: 0 },
);
assert.strictEqual(noRoom.get('normal').hidden, true);
assert.deepStrictEqual(noRoom.get('active'), { x: 100, y: 100, hidden: false });

/* Espaço apertado sem obstáculo: só o primeiro cabe; o resto é ocultado. */
const stack = placeEdgeLabels(
  [
    { id: 'a', x: 50, y: 50, w: 40, h: 14 },
    { id: 'b', x: 50, y: 50, w: 40, h: 14 },
  ],
  { rings: 0 },
);
assert.strictEqual(stack.get('a').hidden, false);
assert.strictEqual(stack.get('b').hidden, true);

/* Determinismo: mesma entrada → mesmas posições. */
const deterministic = placeEdgeLabels(pair);
assert.deepStrictEqual([...deterministic.entries()], [...placedPair.entries()]);

/* Grade densa: labels visíveis nunca se sobrepõem. */
const dense = [];
for (let i = 0; i < 400; i += 1) {
  dense.push({
    id: `e${i}`,
    x: (i % 20) * 12,
    y: Math.floor(i / 20) * 12,
    w: 60,
    h: 14,
    axis: i % 2 === 0 ? 'x' : 'y',
  });
}
const densePlaced = placeEdgeLabels(dense);
let visible = 0;
const visibleBoxes = [];
for (const box of dense) {
  const placement = densePlaced.get(box.id);
  assert(placement, `sem plano para ${box.id}`);
  if (placement.hidden) continue;
  visible += 1;
  visibleBoxes.push({ box, placement });
}
for (let i = 0; i < visibleBoxes.length; i += 1) {
  for (let j = i + 1; j < visibleBoxes.length; j += 1) {
    assert.strictEqual(
      overlaps(
        rectOf(visibleBoxes[i].box, visibleBoxes[i].placement),
        rectOf(visibleBoxes[j].box, visibleBoxes[j].placement),
      ),
      false,
      `labels ${visibleBoxes[i].box.id}/${visibleBoxes[j].box.id} sobrepostos`,
    );
  }
}
assert.ok(visible > 0, 'grade densa sem nenhum label visível');
assert.deepStrictEqual([...densePlaced.keys()].sort(), dense.map(box => box.id).sort());

/* Lista vazia e opções inválidas não explodem. */
assert.strictEqual(placeEdgeLabels([]).size, 0);
const fallback = placeEdgeLabels(
  [{ id: 'a', x: 10, y: 10, w: 20, h: 14 }],
  { step: 0, rings: -4, cellSize: 0 },
);
assert.deepStrictEqual(fallback.get('a'), { x: 10, y: 10, hidden: false });

console.log('diagram-labels: ok');
