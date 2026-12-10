/** DDL de recompilação do Explorer (ALTER ... COMPILE), sem tocar no fonte.
 *  Rodar via: npm run test:compile-ddl. */
'use strict';
const assert = require('assert');
const { buildCompileDdl } = require('../../.tmp/compileddl/compileDdl.js');

assert.strictEqual(
  buildCompileDdl('PACKAGE', 'HR', 'MY_PKG'),
  'alter package "HR"."MY_PKG" compile',
);
assert.strictEqual(
  buildCompileDdl('PACKAGE BODY', 'HR', 'MY_PKG'),
  'alter package "HR"."MY_PKG" compile body',
);
assert.strictEqual(
  buildCompileDdl('PROCEDURE', 'HR', 'Do_It'),
  'alter procedure "HR"."Do_It" compile',
);
assert.strictEqual(
  buildCompileDdl('TYPE BODY', 'HR', 'MyType'),
  'alter type "HR"."MyType" compile body',
);
assert.strictEqual(
  buildCompileDdl('TRIGGER', 'HR', 'TRG'),
  'alter trigger "HR"."TRG" compile',
);
assert.throws(() => buildCompileDdl('TABLE', 'HR', 'T'), /não compilável/i);
console.log('compile-ddl: ok');
