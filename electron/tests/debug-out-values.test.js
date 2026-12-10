/** Slots OUT/IN OUT do debug (M16). Rodar via: npm run test:debug-out-values. */
'use strict';
const assert = require('assert');
const { outParameterSlots } = require('../../.tmp/debugout/outValues.js');

const slots = outParameterSlots([
  { name: 'P_IN', dataType: 'NUMBER', mode: 'IN' },
  { name: 'P_OUT', dataType: 'VARCHAR2(10)', mode: 'OUT' },
  { name: 'P_INOUT', dataType: 'NUMBER', mode: 'IN/OUT' },
]);
assert.deepStrictEqual(
  slots.map(slot => [slot.name, slot.mode, slot.bindName]),
  [
    ['P_OUT', 'OUT', 'p2'],
    ['P_INOUT', 'IN OUT', 'p3'],
  ],
);
assert.deepStrictEqual(outParameterSlots([]), []);
console.log('debug-out-values: ok');
