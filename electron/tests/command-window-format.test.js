/** Testes de formatação textual e ajuda da Command Window (módulos puros).
 *  Rodar via: npm run test:command-window. */
'use strict';
const assert = require('assert');
const {
  formatCommandTable,
  formatStatementOutput,
} = require('../../.tmp/commandwindow/src/commandWindow/commandFormat.js');
const {
  commandWindowHelp,
} = require('../../.tmp/commandwindow/src/commandWindow/commandRegistry.js');

/* Tabela alinhada em texto: NULL distinto, largura estável e nota de corte. */
const lines = formatCommandTable(
  ['ID', 'NAME'],
  [
    [1, 'A'],
    [null, 'texto longo'],
  ],
);
assert.deepStrictEqual(lines, [
  'ID   NAME',
  '---- -----------',
  '1    A',
  'NULL texto longo',
]);

/* Statement com erro não esconde a mensagem do Oracle. */
assert.deepStrictEqual(
  formatStatementOutput({ ok: false, error: 'ORA-00942: table or view does not exist' }),
  [{ tone: 'error', text: 'Erro: ORA-00942: table or view does not exist' }],
);

/* Consulta com rows: tabela + contagem; mais páginas viram nota. */
assert.deepStrictEqual(
  formatStatementOutput({
    ok: true,
    columns: ['X'],
    rows: [{ X: 1 }],
    outcome: { kind: 'query', verb: 'SELECT' },
    more: true,
  }),
  [
    { tone: 'output', text: 'X' },
    { tone: 'output', text: '-' },
    { tone: 'output', text: '1' },
    { tone: 'meta', text: '1 linha(s) retornada(s) — (mais linhas; abra a SQL Window para paginar).' },
  ],
);

/* DBMS_OUTPUT respeita SET SERVEROUTPUT OFF. */
const plsql = {
  ok: true,
  outcome: { kind: 'plsql', verb: 'BEGIN' },
  output: { lines: ['linha 1', 'linha 2'], capped: false },
};
assert.deepStrictEqual(
  formatStatementOutput(plsql, { serverOutput: false }).map(line => line.text),
  ['PL/SQL concluído com sucesso', 'Bloco anônimo executado.'],
);
assert.deepStrictEqual(
  formatStatementOutput(plsql, { serverOutput: true }).map(line => line.text),
  ['linha 1', 'linha 2', 'PL/SQL concluído com sucesso', 'Bloco anônimo executado.'],
);

/* DML usa o mesmo vocabulário da aba Resultados. */
assert.deepStrictEqual(
  formatStatementOutput({
    ok: true,
    rowsAffected: 2,
    outcome: { kind: 'dml', verb: 'UPDATE', objectName: 'EMP' },
  }).map(line => line.text),
  ['2 linha(s) afetada(s).', '2 linhas atualizadas em EMP'],
);

/* HELP usa o registro compartilhado e detalha um comando/alias. */
const help = commandWindowHelp(null);
assert.ok(help.some(line => line.includes('DESCRIBE')));
assert.ok(help.some(line => line.includes('COMMIT')));
const describeHelp = commandWindowHelp('desc');
assert.ok(describeHelp[0].includes('DESCRIBE'));
assert.ok(describeHelp.some(line => line.includes('DESCRIBE [owner.]objeto[.membro]')));
assert.ok(describeHelp.some(line => line.includes('Aliases')));

console.log('command-window format: ok');
