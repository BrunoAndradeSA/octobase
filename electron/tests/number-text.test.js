/** Comparação exata de NUMBER-como-texto (sem passar por double).
 *  Rodar via: npm run test:number-text. */
'use strict';
const assert = require('assert');
const { compareNumberText } = require('../../.tmp/numbertext/results/numberText.js');

const cases = [
  ['12345678901234567890', '12345678901234567891', -1],
  ['12345678901234567891', '12345678901234567890', 1],
  ['12345678901234567890', '12345678901234567890', 0],
  ['-2', '-10', 1],
  ['-10', '2', -1],
  ['0.5', '0.50', 0],
  ['1e3', '1000', 0],
  ['1.5', '1.25', 1],
];
for (const [a, b, expected] of cases) {
  assert.strictEqual(compareNumberText(a, b), expected, `${a} vs ${b}`);
}
assert.strictEqual(compareNumberText('abc', '1'), null, 'não numérico devolve null');
console.log(`number-text: ${cases.length + 1} passed`);
