/** Testes do filtro client-side do Explorer (src/explorer/nameFilter.ts).
 *  O tipo decide quando reconsultar o dicionário; o nome apenas refina a lista
 *  já carregada a cada tecla (DESIGN.md §Explorer). */
'use strict';
const assert = require('assert');
const { matchesObjectName, typeFilterKey } = require('../../.tmp/namefilter/explorer/nameFilter.js');

assert.strictEqual(matchesObjectName('EMPLOYEES', 'emp'), true);
assert.strictEqual(matchesObjectName('hr_add_job_history', '_j'), true);
assert.strictEqual(matchesObjectName('EMPLOYEES', 'xyz'), false);
assert.strictEqual(matchesObjectName(null, ''), true);

assert.strictEqual(typeFilterKey('TABLE'), 'TABLE');
assert.strictEqual(typeFilterKey(' table '), 'TABLE');
assert.strictEqual(typeFilterKey(''), '%');
console.log('explorer-name-filter: ok');
