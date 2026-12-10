/** Testes de src/results/cellEdit.ts (journal e overlay por ROWID).
 *  Rodar via: npm run test:cell-edit (compila em .tmp/celledit). */
'use strict';

const assert = require('assert');
const {
  editKey,
  captureOriginal,
  setCellValue,
  restoreJournal,
  journalSize,
  journalForResult,
  journaledRowIds,
  ROW_ID_PROPERTY,
} = require('../../.tmp/celledit/src/results/cellEdit.js');
const { ROW_ID_PROPERTY: ELECTRON_ROW_ID } = require('../../.tmp/celledit/electron/editTypes.js');

let passed = 0;

assert.strictEqual(ROW_ID_PROPERTY, ELECTRON_ROW_ID);
assert.strictEqual(editKey('AAA', 'ENAME'), 'AAA\u0000ENAME');
passed += 2;

{
  let journal = {};
  journal = captureOriginal(journal, { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'ENAME', original: 'SMITH' });
  journal = captureOriginal(journal, { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'ENAME', original: 'ALTERADO' });
  assert.strictEqual(journalSize(journal), 1);
  assert.strictEqual(journal[editKey('AAA', 'ENAME')].original, 'SMITH');
  journal = captureOriginal(journal, { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'SAL', original: 100 });
  assert.strictEqual(journalSize(journal), 2);
  passed++;
}

{
  const rows = [
    { __qc_row_id__: 'AAA', ENAME: 'SMITH' },
    { __qc_row_id__: 'BBB', ENAME: 'JONES' },
  ];
  const next = setCellValue(rows, 'AAA', 'ENAME', 'SMITH JR');
  assert.strictEqual(next[0].ENAME, 'SMITH JR');
  assert.strictEqual(next[1], rows[1], 'linha não afetada preserva referência');
  assert.strictEqual(rows[0].ENAME, 'SMITH', 'não muta o estado anterior');
  const same = setCellValue(next, 'ZZZ', 'ENAME', 'X');
  assert.strictEqual(same, next, 'linha ausente devolve o mesmo array');
  passed++;
}

{
  /* Reexecução: novo array/objetos com os mesmos ROWIDs; o journal sobrevive. */
  let journal = {};
  const before = [{ __qc_row_id__: 'AAA', ENAME: 'SMITH' }];
  journal = captureOriginal(journal, { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'ENAME', original: before[0].ENAME });
  const posted = [{ __qc_row_id__: 'AAA', ENAME: 'SMITH JR' }];
  const rerun = [{ __qc_row_id__: 'AAA', ENAME: 'SMITH JR' }];
  const restored = restoreJournal(rerun, journal);
  assert.strictEqual(restored[0].ENAME, 'SMITH');
  assert.strictEqual(posted[0].ENAME, 'SMITH JR');
  passed++;
}

{
  const rows = [
    { __qc_row_id__: 'AAA', ENAME: 'A', SAL: 1 },
    { __qc_row_id__: 'BBB', ENAME: 'B', SAL: 2 },
  ];
  const journal = {
    [editKey('AAA', 'ENAME')]: { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'ENAME', original: 'A' },
    [editKey('AAA', 'SAL')]: { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'SAL', original: 1 },
    [editKey('ZZZ', 'X')]: { resultKey: 'SCOTT.EMP#0', rowId: 'ZZZ', column: 'X', original: 'nada' },
  };
  const restored = restoreJournal(rows, journal);
  assert.strictEqual(restored[0].ENAME, 'A');
  assert.strictEqual(restored[0].SAL, 1);
  assert.strictEqual(restored[1], rows[1]);
  assert.strictEqual(rows[0].ENAME, 'A', 'não muta o array original');
  passed++;
}

{
  const rows = [{ __qc_row_id__: null, ENAME: 'X' }];
  const journal = { [editKey('AAA', 'ENAME')]: { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'ENAME', original: 'Y' } };
  assert.strictEqual(restoreJournal(rows, journal), rows);
  assert.strictEqual(restoreJournal(rows, {}), rows);
  passed++;
}

{
  const base = {
    resultKey: 'SCOTT.EMP#0',
    rowId: 'AAA',
    column: 'ENAME',
    original: 'A',
  };
  const journal = {
    [editKey('AAA', 'ENAME')]: base,
    [editKey('BBB', 'ENAME')]: { ...base, resultKey: 'SCOTT.DEPT#1', rowId: 'BBB' },
  };
  assert.strictEqual(journalSize(journalForResult(journal, 'SCOTT.EMP#0')), 1);
  assert.strictEqual(journalSize(journalForResult(journal, 'SCOTT.DEPT#1')), 1);
  assert.strictEqual(journalSize(journalForResult(journal, 'OUTRO')), 0);
  passed++;
}

{
  /* Regressão de complexidade: restoreJournal é O(linhas + entradas). Com
     50k linhas e 5k entradas a versão antiga (varredura do journal por linha)
     faria ~250M comparações; aqui deve ficar na casa de dezenas de ms. Teto
     generoso (1500ms) para não oscilar em máquina carregada, mas ainda muito
     abaixo do custo quadrático. */
  const rows = [];
  for (let i = 0; i < 50_000; i++) rows.push({ __qc_row_id__: `R${i}`, V: i });
  const journal = {};
  for (let i = 0; i < 5_000; i++) {
    journal[editKey(`R${i * 10}`, 'V')] = {
      resultKey: 'SCOTT.T#0', rowId: `R${i * 10}`, column: 'V', original: -1,
    };
  }
  const started = process.hrtime.bigint();
  const restored = restoreJournal(rows, journal);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  assert.strictEqual(restored[0].V, -1, 'original reaplicado');
  assert.strictEqual(restored[1].V, 1, 'linha sem entrada preservada');
  assert.strictEqual(restored[49_990].V, -1, 'última entrada do journal aplicada');
  assert.ok(elapsedMs < 1500, `restoreJournal levou ${elapsedMs.toFixed(0)}ms (esperado < 1500ms)`);
  assert.strictEqual(rows[0].V, 0, 'não muta as linhas originais');
  passed++;
}
{
  /* journaledRowIds: o grid pergunta por linha a cada render; o Set devolve
     os ROWIDs distintos numa passada (antes: varredura por linha). */
  const entry = { resultKey: 'SCOTT.EMP#0', rowId: 'AAA', column: 'X', original: 1 };
  const journal = {
    [editKey('AAA', 'X')]: entry,
    [editKey('AAA', 'Y')]: { ...entry, column: 'Y' },
    [editKey('BBB', 'X')]: { ...entry, rowId: 'BBB' },
  };
  assert.deepStrictEqual([...journaledRowIds(journal)].sort(), ['AAA', 'BBB']);
  assert.strictEqual(journaledRowIds({}).size, 0);
  passed += 2;
}

console.log(`${passed} passed`);
