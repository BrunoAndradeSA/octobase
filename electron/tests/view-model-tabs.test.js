'use strict';
/* Contrato das abas de detalhe: VIEW ganha Modelo entre Tabelas e Script;
   TABLE/PACKAGE/INDEX não mudam. */
const assert = require('assert');
const {
  detailTabs,
  firstDetailTab,
  isDetailTab,
} = require('../../.tmp/viewmodeltabs/results/detailTabs.js');

assert.deepStrictEqual(
  detailTabs('VIEW').map(tab => tab.key),
  ['structure', 'data', 'constraints', 'tables', 'model', 'ddl'],
);
assert.strictEqual(firstDetailTab('VIEW'), 'structure');
assert.strictEqual(isDetailTab('model'), true);
assert.strictEqual(isDetailTab('results'), false);
assert.deepStrictEqual(
  detailTabs('TABLE').map(tab => tab.key),
  ['structure', 'data', 'constraints', 'indexes', 'ddl'],
);
assert.deepStrictEqual(
  detailTabs('PACKAGE').map(tab => tab.key),
  ['spec', 'body', 'model'],
  );
assert.deepStrictEqual(
  detailTabs('JOB').map(tab => tab.key),
  ['properties', 'ddl'],
);
assert.strictEqual(firstDetailTab('JOB'), 'properties');
assert.strictEqual(isDetailTab('properties'), true);

console.log('view-model-tabs: ok');

/* Helpers de pré-carga: a aba nunca fica em `…` depois que a seção chega. */
const { isPending, pendingAfter } = require('../../.tmp/viewmodeltabs/results/viewPreload.js');
assert.strictEqual(isPending(['data', 'model'], 'model'), true);
assert.strictEqual(isPending(undefined, 'model'), false);
assert.strictEqual(isPending(['data'], 'model'), false);
assert.deepStrictEqual(pendingAfter(['structure', 'data', 'model'], ['structure']), ['data', 'model']);
assert.deepStrictEqual(pendingAfter(['data'], ['data']), []);
assert.deepStrictEqual(pendingAfter(undefined, ['data']), []);

console.log('view-model-tabs: preload helpers ok');

const { isCurrentSequence } = require('../../.tmp/viewmodeltabs/results/viewPreload.js');
assert.strictEqual(isCurrentSequence({ s1: 2 }, 's1', 2), true);
assert.strictEqual(isCurrentSequence({ s1: 2 }, 's1', 1), false);
assert.strictEqual(isCurrentSequence({}, 's1', 2), false);
console.log('view-model-tabs: sequência ok');
