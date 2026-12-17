/** Helpers puros do modal de objetos inválidos (src/invalid/invalidCore.ts).
 *  Rodar via: npm run test:invalid-core. */
'use strict';
const assert = require('node:assert/strict');
const core = require('../../.tmp/invalidcore/invalid/invalidCore.js');

assert.equal(core.formatOracleDateTime('2026-12-17 14:32:05'), '17/12/2026 14:32:05');
assert.equal(core.formatOracleDateTime('2026-12-17 14:32'), '17/12/2026 14:32');
assert.equal(core.formatOracleDateTime('2026-12-17T14:32:05'), '17/12/2026 14:32:05');
assert.equal(core.formatOracleDateTime(''), '—');
assert.equal(core.formatOracleDateTime(null), '—');
assert.equal(core.formatOracleDateTime(undefined), '—');
assert.equal(core.formatOracleDateTime('texto qualquer'), 'texto qualquer');

assert.equal(core.invalidObjectKey({ name: 'MY_PKG', type: 'package body' }), 'PACKAGE BODY|MY_PKG');
assert.equal(core.invalidObjectKey({ name: 'V_EMP', type: 'VIEW' }), 'VIEW|V_EMP');

assert.deepEqual(core.invalidCounts([]), { total: 0, compilable: 0, nonCompilable: 0 });
assert.deepEqual(
  core.invalidCounts([
    { compilable: true },
    { compilable: false },
    { compilable: true },
  ]),
  { total: 3, compilable: 2, nonCompilable: 1 },
);

assert.equal(
  core.formatInvalidRowError({ errorLine: 4, errorText: 'PLS-00201: identifier "X" must be declared' }),
  'linha 4: PLS-00201: identifier "X" must be declared',
);
assert.equal(core.formatInvalidRowError({ errorLine: 0, errorText: 'ORA-00942: tabela' }), 'ORA-00942: tabela');
assert.equal(core.formatInvalidRowError({ errorLine: null, errorText: null }), core.MISSING_ERROR_TEXT);
assert.equal(core.formatInvalidRowError({ errorLine: 1, errorText: '   ' }), core.MISSING_ERROR_TEXT);

assert.equal(
  core.formatCompileAllSummary({ compiled: 3, remaining: 0, failures: [] }),
  '3 objeto(s) compilado(s) · nenhum objeto inválido restante',
);
assert.equal(
  core.formatCompileAllSummary({ compiled: 2, remaining: 4, failures: [] }),
  '2 objeto(s) compilado(s) · 4 ainda inválido(s)',
);
assert.equal(
  core.formatCompileAllSummary({ compiled: 1, remaining: 2, failures: [{ name: 'V' }] }),
  '1 objeto(s) compilado(s) · 2 ainda inválido(s) · 1 com erro de compilação',
);

console.log('invalid-core: ok');
