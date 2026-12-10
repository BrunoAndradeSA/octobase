/** Testes do módulo puro src/editor/programSource.ts — texto vivo e id de commit
 *  do Program Window (estado throttled ~150ms; o modelo do Monaco é a fonte de
 *  verdade e o id composto aba|unit garante o flush na troca de unit/aba).
 *  Rodar via: npm run test:program-source (compila em .tmp/programsource). */
'use strict';
const assert = require('assert');
const {
  programModelPath,
  makeProgramCommitId,
  parseProgramCommitId,
  resolveProgramUnitText,
} = require('../../.tmp/programsource/editor/programSource.js');

// Cenário 1 — caminho do modelo: espelha o path do ProgramEditor (aba + unit).
assert.strictEqual(programModelPath('t1', 'spec'), 'program-t1-spec.plsql');
assert.strictEqual(programModelPath('t2', 'body'), 'program-t2-body.plsql');
assert.strictEqual(programModelPath('t3', 'main'), 'program-t3-main.plsql');

// Cenário 2 — id composto aba|unit capturado na tecla: parse devolve os dois.
assert.deepStrictEqual(makeProgramCommitId('t1', 0), 't1|0');
assert.deepStrictEqual(parseProgramCommitId(makeProgramCommitId('sess-9', 1)), {
  tabId: 'sess-9',
  unitIdx: 1,
});
assert.deepStrictEqual(parseProgramCommitId('a|12'), { tabId: 'a', unitIdx: 12 });
assert.strictEqual(parseProgramCommitId(null), null);
assert.strictEqual(parseProgramCommitId(''), null);
assert.strictEqual(parseProgramCommitId('sem-pipe'), null);
assert.strictEqual(parseProgramCommitId('a|b'), null); // unitIdx não numérico
assert.strictEqual(parseProgramCommitId('|0'), null); // aba vazia

// Cenário 3 — texto vivo do modelo vence o estado; sem modelo, vale o estado.
const live = { getValue: () => 'begin null; end;' };
assert.strictEqual(resolveProgramUnitText(live, 'texto velho'), 'begin null; end;');
assert.strictEqual(resolveProgramUnitText(null, 'estado'), 'estado');
assert.strictEqual(resolveProgramUnitText(undefined, 'estado'), 'estado');

console.log('program-source: todos os cenários passaram');
