/** Seleção e serialização do clipboard do grid. Rodar via: npm run test:grid-selection. */
'use strict';
const assert = require('assert');
const {
  clampGridSelection,
  extendGridSelection,
  gridSelectionRange,
  isGridCellSelected,
  selectAllGrid,
  selectionDelimitedText,
  startGridSelection,
} = require('../../.tmp/gridselection/results/gridSelection.js');

assert.deepStrictEqual(startGridSelection({ row: 2, col: 1 }), {
  anchor: { row: 2, col: 1 },
  focus: { row: 2, col: 1 },
});
assert.deepStrictEqual(extendGridSelection(null, { row: 1, col: 2 }), {
  anchor: { row: 1, col: 2 },
  focus: { row: 1, col: 2 },
});
assert.deepStrictEqual(
  extendGridSelection({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }, { row: 3, col: 2 }),
  { anchor: { row: 0, col: 0 }, focus: { row: 3, col: 2 } },
);
assert.deepStrictEqual(selectAllGrid(3, 2), {
  anchor: { row: 0, col: 0 },
  focus: { row: 2, col: 1 },
});
assert.strictEqual(selectAllGrid(0, 2), null);

const reversed = gridSelectionRange({
  anchor: { row: 3, col: 2 },
  focus: { row: 1, col: 0 },
});
assert.deepStrictEqual(reversed, { top: 1, bottom: 3, left: 0, right: 2 });
assert.strictEqual(isGridCellSelected(reversed, 1, 0), true);
assert.strictEqual(isGridCellSelected(reversed, 3, 2), true);
assert.strictEqual(isGridCellSelected(reversed, 0, 0), false);
assert.strictEqual(isGridCellSelected(reversed, 2, 3), false);
assert.strictEqual(isGridCellSelected(null, 0, 0), false);

assert.deepStrictEqual(
  clampGridSelection({ anchor: { row: 9, col: 8 }, focus: { row: -2, col: 0 } }, 4, 3),
  { anchor: { row: 3, col: 2 }, focus: { row: 0, col: 0 } },
);
assert.strictEqual(clampGridSelection(null, 4, 3), null);
assert.strictEqual(clampGridSelection({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }, 0, 3), null);

const rows = [
  { ID: 1, NAME: 'Alice' },
  { ID: 2, NAME: null },
  { ID: 3, NAME: 'A\tB' },
  { ID: 4, NAME: 'A\nB' },
];
const columns = ['ID', 'NAME'];
assert.strictEqual(
  selectionDelimitedText(rows, columns, { top: 0, bottom: 3, left: 0, right: 1 }, {
    format: 'tsv',
    header: true,
  }),
  'ID\tNAME\n1\tAlice\n2\t\n3\tA B\n4\tA B',
);
assert.strictEqual(
  selectionDelimitedText(rows, columns, { top: 1, bottom: 2, left: 1, right: 1 }, {
    format: 'tsv',
    header: false,
  }),
  '\nA B',
);

const csvRows = [
  { A: 'plain', B: 'x,y' },
  { A: 'say "hi"', B: null },
  { A: 'line\nbreak', B: 'tab\tok' },
];
assert.strictEqual(
  selectionDelimitedText(csvRows, ['A', 'B'], { top: 0, bottom: 2, left: 0, right: 1 }, {
    format: 'csv',
    header: true,
  }),
  'A,B\nplain,"x,y"\n"say ""hi""",\n"line\nbreak",tab\tok',
);
assert.strictEqual(
  selectionDelimitedText(rows, columns, { top: 0, bottom: 9, left: 0, right: 9 }, {
    format: 'tsv',
    header: false,
  }),
  '1\tAlice\n2\t\n3\tA B\n4\tA B',
);
assert.strictEqual(
  selectionDelimitedText([], columns, { top: 0, bottom: 0, left: 0, right: 1 }, {
    format: 'tsv',
    header: false,
  }),
  '',
);

console.log('grid-selection: ok');
