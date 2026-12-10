/** Navegação por teclado do grid (cursor de célula). Rodar via: npm run test:grid-cursor. */
'use strict';
const assert = require('assert');
const { moveGridCursor, clampGridCursor } = require('../../.tmp/gridcursor/results/gridCursor.js');

assert.deepStrictEqual(moveGridCursor(null, 1, 0, 10, 4, 2), { row: 3, col: 0 });
assert.deepStrictEqual(moveGridCursor({ row: 0, col: 0 }, -1, -1, 10, 4), { row: 0, col: 0 });
assert.deepStrictEqual(moveGridCursor({ row: 9, col: 3 }, 1, 1, 10, 4), { row: 9, col: 3 });
assert.deepStrictEqual(moveGridCursor({ row: 2, col: 1 }, 0, 1, 10, 4), { row: 2, col: 2 });
assert.deepStrictEqual(clampGridCursor({ row: 99, col: 9 }, 10, 4), { row: 9, col: 3 });
assert.strictEqual(clampGridCursor({ row: 1, col: 1 }, 0, 4), null);
console.log('grid-cursor: ok');
