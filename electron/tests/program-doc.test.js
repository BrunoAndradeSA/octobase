/** Testes de programDocument (src/services/programDocument.ts) — plano
 *  2026-10-24-package-spec-body. Modelo puro do Program Window multi-unit
 *  (package Spec & Body, docs/GUIDELINES.md). Sem React/monaco/IPC.
 *  Rodar via: npm run test:program-doc (compila em .tmp/progdoc). */
'use strict';
const assert = require('assert');
const {
  createProgramDoc, compileOrder, applyUnitCompile,
  programHasDirtyUnits, programMatchesTarget, normalizeCompileErrors,
  unitPathKey,
} = require('../../.tmp/progdoc/src/services/programDocument.js');

const base = (over = {}) => ({
  connectionId: 'conn1',
  originTabId: 'sql1',
  origin: 'source',
  owner: 'RH',
  name: 'P_CLT',
  type: 'PROCEDURE',
  source: 'create or replace\nprocedure p_clt is\nbegin null; end;',
  ...over,
});

const TESTS = [
  ['createProgramDoc single-unit: procedures mantêm o shape atual', () => {
    const doc = createProgramDoc(base());
    assert.strictEqual(doc.units.length, 1);
    assert.strictEqual(doc.unitIdx, 0);
    assert.strictEqual(doc.units[0].type, 'PROCEDURE');
    assert.strictEqual(doc.units[0].origin, 'source');
    assert.strictEqual(doc.units[0].enabled, true);
    assert.strictEqual(doc.units[0].dirty, false);
    assert.deepStrictEqual(doc.units[0].errors, []);
    assert.strictEqual(doc.originTabId, 'sql1');
    assert.strictEqual(doc.compiling, false);
  }],

  ['createProgramDoc package: duas units spec/body com types e origens exatos', () => {
    const doc = createProgramDoc(
      base({ type: 'PACKAGE', source: 'package p_clt is end;' }),
      { type: 'PACKAGE BODY', source: 'package body p_clt is end;' },
    );
    assert.strictEqual(doc.units.length, 2);
    assert.strictEqual(doc.type, 'PACKAGE');
    assert.strictEqual(doc.units[0].type, 'PACKAGE');
    assert.strictEqual(doc.units[0].origin, 'package-spec');
    assert.strictEqual(doc.units[0].text, 'package p_clt is end;');
    assert.strictEqual(doc.units[1].type, 'PACKAGE BODY');
    assert.strictEqual(doc.units[1].origin, 'package-body');
    assert.strictEqual(doc.units[1].text, 'package body p_clt is end;');
    assert.strictEqual(doc.units[1].enabled, true);
    assert.strictEqual(doc.unitIdx, 0);
  }],

  ['createProgramDoc com origem package-body: foco começa no Corpo', () => {
    const doc = createProgramDoc(
      base({ origin: 'package-body', type: 'PACKAGE BODY', source: 'package body p_clt is end;' }),
      { type: 'PACKAGE BODY', source: 'package body p_clt is end;' },
    );
    assert.strictEqual(doc.unitIdx, 1);
  }],

  ['PACKAGE sem body: aba Corpo desabilitada, fora da ordem de compilação', () => {
    const doc = createProgramDoc(
      base({ type: 'PACKAGE', source: 'package p_clt is end;' }),
      { type: 'PACKAGE BODY', source: '   ' },
    );
    assert.strictEqual(doc.units[1].enabled, false);
    assert.strictEqual(doc.unitIdx, 0);
    assert.deepStrictEqual(compileOrder(doc), [{ idx: 0, unit: doc.units[0] }]);
  }],

  ['compileOrder: ordem do arquivo, spec antes do body', () => {
    const doc = createProgramDoc(
      base({ type: 'PACKAGE', source: 'spec' }),
      { type: 'PACKAGE BODY', source: 'body' },
    );
    assert.deepStrictEqual(compileOrder(doc), [
      { idx: 0, unit: doc.units[0] },
      { idx: 1, unit: doc.units[1] },
    ]);
    const single = createProgramDoc(base());
    assert.deepStrictEqual(compileOrder(single), [{ idx: 0, unit: single.units[0] }]);
  }],

  ['applyUnitCompile ok: reescreve original, limpa erros e dirty', () => {
    const doc = createProgramDoc(base());
    const unit = { ...doc.units[0], dirty: true, errors: [{ line: 2, position: 1, text: 'x' }], errorsAt: 123 };
    const next = applyUnitCompile(unit, { ok: true }, 'RH.P_CLT (PROCEDURE)', 100);
    assert.strictEqual(next.original, unit.text);
    assert.strictEqual(next.dirty, false);
    assert.deepStrictEqual(next.errors, []);
    assert.strictEqual(next.errorsAt, null);
    assert.strictEqual(next.notice.tone, 'ok');
    assert.strictEqual(next.notice.title, 'Compilação concluída com sucesso');
    assert.strictEqual(next.notice.detail, 'RH.P_CLT (PROCEDURE) foi compilado no banco.');
  }],

  ['applyUnitCompile falha executada: original vira o buffer (DDL chegou ao banco)', () => {
    const doc = createProgramDoc(base());
    const unit = doc.units[0];
    const next = applyUnitCompile(unit, { ok: false, executed: true, errors: [{ line: 2, position: 3, text: 'PLS-00103' }] }, 'RH.P_CLT (PROCEDURE)', 96);
    assert.strictEqual(next.original, unit.text);
    assert.strictEqual(next.dirty, false);
    assert.strictEqual(next.errors.length, 1);
    assert.strictEqual(next.errors[0].text, 'PLS-00103');
    assert.strictEqual(next.notice.tone, 'danger');
    assert.strictEqual(next.notice.title, 'Compilação com erros');
    assert.strictEqual(next.errorsAt, 96);
  }],

  ['applyUnitCompile falha de transporte: original e dirty intactos', () => {
    const doc = createProgramDoc(base());
    const unit = { ...doc.units[0], dirty: true };
    const next = applyUnitCompile(unit, { ok: false }, 'RH.P_CLT (PROCEDURE)', 55);
    assert.strictEqual(next.original, unit.original);
    assert.strictEqual(next.dirty, true);
    assert.strictEqual(next.errorsAt, 55);
    assert.strictEqual(next.notice.title, 'Falha na compilação');
    assert.strictEqual(next.errors.length, 0);
  }],

  ['programHasDirtyUnits: true com UMA unit alterada', () => {
    const doc = createProgramDoc(base());
    const dirty = { ...doc, units: [{ ...doc.units[0], dirty: true }] };
    assert.strictEqual(programHasDirtyUnits(dirty), true);
    assert.strictEqual(programHasDirtyUnits(createProgramDoc(base())), false);
  }],

  ['programMatchesTarget: package casa nas duas direções; type exato nas demais', () => {
    const pkg = createProgramDoc(
      base({ type: 'PACKAGE', source: 's' }),
      { type: 'PACKAGE BODY', source: 'b' },
    );
    assert.strictEqual(programMatchesTarget(pkg, base({ type: 'PACKAGE', name: 'P_CLT' })), true);
    assert.strictEqual(programMatchesTarget(pkg, base({ type: 'PACKAGE BODY', name: 'P_CLT' })), true);
    assert.strictEqual(programMatchesTarget(pkg, base({ type: 'PACKAGE', name: 'OUTRO' })), false);
    assert.strictEqual(programMatchesTarget(pkg, base({ type: 'PROCEDURE', name: 'P_CLT' })), false);
    const single = createProgramDoc(base({ type: 'PROCEDURE' }));
    assert.strictEqual(programMatchesTarget(single, base({ type: 'PROCEDURE' })), true);
    assert.strictEqual(programMatchesTarget(single, base({ type: 'FUNCTION' })), false);
  }],

  ['normalizeCompileErrors: linha/posição numéricas e texto aparado, ordem preservada', () => {
    const rows = normalizeCompileErrors([
      { line: '3', position: '7', text: ' PLS-00201 ', TYPE: 'ERROR', SEQUENCE: '4' },
      { LINE: 0, POSITION: 0, TEXT: '' },
    ]);
    assert.strictEqual(rows.length, 1);
    assert.deepStrictEqual(rows[0], {
      line: 3, position: 7, text: 'PLS-00201', type: 'ERROR', sequence: 4,
    });
    assert.deepStrictEqual(normalizeCompileErrors(undefined), []);
    assert.deepStrictEqual(normalizeCompileErrors('nope'), []);
  }],

  ['unitPathKey: sufixo do model de Monaco por unit', () => {
    const pkg = createProgramDoc(
      base({ type: 'PACKAGE', source: 's' }),
      { type: 'PACKAGE BODY', source: 'b' },
    );
    assert.strictEqual(unitPathKey(pkg.units[0]), 'spec');
    assert.strictEqual(unitPathKey(pkg.units[1]), 'body');
    assert.strictEqual(unitPathKey(createProgramDoc(base()).units[0]), 'main');
  }],
];

let passed = 0;
const failed = [];
for (const [name, fn] of TESTS) {
  try { fn(); passed++; }
  catch (e) { failed.push(`${name}\n  ${e.message}`); }
}
assert.strictEqual(failed.length, 0,
  `${failed.length}/${TESTS.length} falharam:\n${failed.join('\n')}`);
console.log(`program-doc: ${passed} passed`);
