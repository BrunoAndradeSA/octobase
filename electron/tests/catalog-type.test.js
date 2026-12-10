'use strict';
const assert = require('assert');
const { catalogColumnType } = require('../../.tmp/catalogtype/catalogType.js');

assert.strictEqual(
  catalogColumnType({ DATA_TYPE: 'VARCHAR2', CHAR_LENGTH: 50 }),
  'VARCHAR2(50)',
);
assert.strictEqual(
  catalogColumnType({ DATA_TYPE: 'VARCHAR2', CHAR_LENGTH: 0, DATA_LENGTH: 30 }),
  'VARCHAR2(30)',
);
assert.strictEqual(
  catalogColumnType({ DATA_TYPE: 'NUMBER', DATA_PRECISION: 10, DATA_SCALE: 2 }),
  'NUMBER(10,2)',
);
assert.strictEqual(
  catalogColumnType({ DATA_TYPE: 'NUMBER', DATA_PRECISION: 10, DATA_SCALE: 0 }),
  'NUMBER(10)',
);
assert.strictEqual(catalogColumnType({ DATA_TYPE: 'DATE' }), 'DATE');
assert.strictEqual(
  catalogColumnType({ DATA_TYPE: 'RAW', DATA_LENGTH: 16 }),
  'RAW(16)',
);
assert.strictEqual(
  catalogColumnType({ DATA_TYPE: 'TIMESTAMP(6)', DATA_PRECISION: 6 }),
  'TIMESTAMP(6)',
);
console.log('catalog-type: ok');
