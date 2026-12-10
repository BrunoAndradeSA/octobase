/** Estado da leitura sob demanda dos valores do Inspetor (M16/PRD-005).
 *  Rodar via: npm run test:debug-lazy-values. */
'use strict';
const assert = require('assert');
const {
  EAGER_LOCAL_LIMIT,
  LAZY_VALUE_BATCH,
  uniqueVariableNames,
  eagerVariableNames,
  createLazyVariables,
  reconcileVariables,
  markVariablesLoading,
  applyVariableResults,
  markVariablesFailed,
  pendingVariableNames,
  pendingVariableCount,
  nextVariableBatch,
  failedVariableNames,
  loadingVariableCount,
  loadedVariableCount,
} = require('../../.tmp/debuglazy/debug/lazyVariables.js');

assert.strictEqual(EAGER_LOCAL_LIMIT, 24);
assert.strictEqual(LAZY_VALUE_BATCH, 50);

/* Deduplicação preserva a ordem e ignora vazios. */
assert.deepStrictEqual(
  uniqueVariableNames([['B', 'A', ''], ['A', 'C'], null, undefined]),
  ['B', 'A', 'C'],
);

/* Parâmetros e watches nunca ficam de fora; locais entram até o limite. */
const parameters = Array.from({ length: 30 }, (_, i) => `P${i + 1}`);
const watches = ['W1', 'P1'];
const locals = Array.from({ length: 100 }, (_, i) => `L${i + 1}`);
const eager = eagerVariableNames(parameters, watches, locals);
assert.strictEqual(eager.length, parameters.length + 1 + EAGER_LOCAL_LIMIT);
assert.deepStrictEqual(eager.slice(0, 30), parameters, 'todos os parâmetros entram');
assert.strictEqual(eager[30], 'W1', 'watch duplicado de parâmetro não repete');
assert.deepStrictEqual(eager.slice(31), locals.slice(0, EAGER_LOCAL_LIMIT));
assert.deepStrictEqual(eagerVariableNames(['P'], ['W'], ['L1'], 0), ['P', 'W']);
assert.deepStrictEqual(eagerVariableNames([], [], ['L1'], -3), []);

/* Estado inicial: tudo idle. */
let state = createLazyVariables('k1', ['A', 'B', 'C']);
assert.strictEqual(state.key, 'k1');
assert.deepStrictEqual(Object.keys(state.entries), ['A', 'B', 'C']);
assert(state.entries.A.status === 'idle');

/* Carregar marca só idle/error; loaded/loading são preservados. */
state = applyVariableResults(state, [{ name: 'A', value: '10', status: 'success' }]);
assert.deepStrictEqual(state.entries.A, {
  status: 'loaded',
  value: '10',
  probeStatus: 'success',
});
state = markVariablesLoading(state, ['A', 'B', 'C']);
assert.strictEqual(state.entries.A.status, 'loaded');
assert.strictEqual(state.entries.B.status, 'loading');
assert.strictEqual(state.entries.C.status, 'loading');
const countBefore = state;
state = markVariablesLoading(state, ['B']);
assert.strictEqual(state.entries.B.status, 'loading');
assert.strictEqual(countBefore.entries.B.status, 'loading');

/* Resultado por item; um item ruim não invalida os demais. */
state = applyVariableResults(state, [
  { name: 'B', value: '20', status: 'success' },
  { name: 'C', value: null, status: 'no_debug_info' },
]);
assert.strictEqual(state.entries.B.value, '20');
assert.strictEqual(state.entries.C.status, 'loaded');
assert.strictEqual(state.entries.C.probeStatus, 'no_debug_info');
assert.strictEqual(loadedVariableCount(state), 3);
assert.strictEqual(loadingVariableCount(state), 0);

/* Falha de transporte marca as pendentes e mantém o que já foi lido. */
state = createLazyVariables('k2', ['A', 'B', 'C']);
state = markVariablesLoading(state, ['A', 'B']);
state = applyVariableResults(state, [{ name: 'A', value: 'ok', status: 'success' }]);
state = markVariablesFailed(state, ['A', 'B', 'C'], 'Tempo esgotado.');
assert.strictEqual(state.entries.A.status, 'loaded');
assert.strictEqual(state.entries.B.status, 'error');
assert.strictEqual(state.entries.C.status, 'error');
assert.deepStrictEqual(failedVariableNames(state), ['B', 'C']);

/* Pendentes = idle/error; lotes respeitam a ordem e o tamanho. */
assert.deepStrictEqual(pendingVariableNames(state, ['A', 'B', 'C']), ['B', 'C']);
assert.strictEqual(pendingVariableCount(state, ['A', 'B', 'C']), 2);
assert.deepStrictEqual(nextVariableBatch(state, ['A', 'B', 'C'], 1), ['B']);
assert.deepStrictEqual(nextVariableBatch(state, ['A', 'B', 'C'], 0), []);

/* Volume realista: 200 locais, 2 parâmetros e 1 watch. */
const manyLocals = Array.from({ length: 200 }, (_, i) => `L${i + 1}`);
let many = createLazyVariables('stop-7', uniqueVariableNames([['P1', 'P2'], manyLocals, ['W']]));
const manyEager = eagerVariableNames(['P1', 'P2'], ['W'], manyLocals);
many = markVariablesLoading(many, manyEager);
assert.strictEqual(loadingVariableCount(many), 2 + 1 + EAGER_LOCAL_LIMIT);
assert.strictEqual(pendingVariableCount(many, uniqueVariableNames([['P1', 'P2'], manyLocals, ['W']])), 200 - EAGER_LOCAL_LIMIT);
assert.strictEqual(nextVariableBatch(many, uniqueVariableNames([['P1', 'P2'], manyLocals, ['W']])).length, LAZY_VALUE_BATCH);

/* Reconciliar mantém valores e adiciona/remove nomes sem apagar o stop. */
const reconciled = reconcileVariables(many, ['P1', 'P2', 'L1', 'W', 'W2']);
assert.strictEqual(reconciled.key, 'stop-7');
assert.strictEqual(reconciled.entries.L1.status, 'loading');
assert.strictEqual(reconciled.entries.W.status, 'loading');
assert.strictEqual(reconciled.entries.W2.status, 'idle');
assert.strictEqual(reconciled.entries.L2, undefined);

console.log('debug-lazy-values: ok');
