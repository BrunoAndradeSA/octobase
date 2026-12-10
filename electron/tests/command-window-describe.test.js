/** Testes puros do DESCRIBE da Command Window, com executor injetado.
 *  Rodar via: npm run test:command-window. */
'use strict';
const assert = require('assert');
const {
  describeObject,
} = require('../../.tmp/commandwindow/src/commandWindow/commandDescribe.js');

const calls = [];
const executor = responses => async (sql, binds) => {
  calls.push({ sql, binds });
  for (const [needle, rows] of responses) {
    if (sql.includes(needle)) return rows;
  }
  return [];
};

(async () => {
  /* Tabela: resolve ALL_OBJECTS, descreve colunas com o mesmo rótulo do catálogo. */
  calls.length = 0;
  const tableLines = await describeObject(
    executor([
      ['from all_objects', [{ OBJECT_TYPE: 'TABLE' }]],
      [
        'from all_tab_columns',
        [
          { COLUMN_NAME: 'EMPNO', DATA_TYPE: 'NUMBER', DATA_PRECISION: 4, DATA_SCALE: 0, NULLABLE: 'N' },
          { COLUMN_NAME: 'ENAME', DATA_TYPE: 'VARCHAR2', CHAR_LENGTH: 10, NULLABLE: 'Y' },
        ],
      ],
    ]),
    { owner: 'SCOTT', name: 'EMP' },
    'SCOTT',
  );
  assert.deepStrictEqual(calls[0].binds, { owner: 'SCOTT', name: 'EMP' });
  assert.deepStrictEqual(calls[1].binds, { owner: 'SCOTT', name: 'EMP' });
  assert.ok(tableLines.some(line => line.text.includes('DESCRIBE SCOTT.EMP — TABLE')));
  assert.ok(tableLines.some(line => /EMPNO\s+NUMBER\(4\)\s+SIM/.test(line.text)));
  assert.ok(tableLines.some(line => /ENAME\s+VARCHAR2\(10\)\s+NÃO/.test(line.text)));

  /* Owner omitido usa o usuário da sessão. */
  calls.length = 0;
  await describeObject(
    executor([
      ['from all_objects', [{ OBJECT_TYPE: 'VIEW' }]],
      ['from all_tab_columns', []],
    ]),
    { owner: '', name: 'V' },
    'scott',
  );
  assert.deepStrictEqual(calls[0].binds, { owner: 'SCOTT', name: 'V' });

  /* Objeto inexistente: erro claro, sem segunda consulta. */
  calls.length = 0;
  const missing = await describeObject(executor([]), { owner: 'SCOTT', name: 'NOPE' }, 'SCOTT');
  assert.deepStrictEqual(missing, [
    { tone: 'error', text: 'Objeto SCOTT.NOPE não encontrado.' },
  ]);
  assert.strictEqual(calls.length, 1);

  /* Membro de package: filtra all_arguments pelo subprogram_id do membro. */
  calls.length = 0;
  const memberLines = await describeObject(
    executor([
      ['from all_objects', [{ OBJECT_TYPE: 'PACKAGE' }]],
      [
        'from all_arguments',
        [
          { OVERLOAD: '1', SUBPROGRAM_ID: 10, ARGUMENT_NAME: 'P_ID', DATA_TYPE: 'NUMBER', IN_OUT: 'IN', POSITION: 1 },
          { OVERLOAD: '1', SUBPROGRAM_ID: 10, ARGUMENT_NAME: null, DATA_TYPE: 'NUMBER', IN_OUT: 'OUT', POSITION: 2 },
          { OVERLOAD: '2', SUBPROGRAM_ID: 11, ARGUMENT_NAME: 'P_ID', DATA_TYPE: 'VARCHAR2', IN_OUT: 'IN', POSITION: 1 },
        ],
      ],
    ]),
    { owner: 'APP', name: 'PKG', subname: 'RUN' },
    'APP',
  );
  const argsCall = calls.find(call => call.sql.includes('from all_arguments'));
  assert.strictEqual(argsCall.binds.subname, 'RUN');
  assert.ok(!/rownum\s*=\s*1/i.test(argsCall.sql), 'não pode escolher uma única sobrecarga');
  assert.ok(/a\.overload/i.test(argsCall.sql), 'deve projetar a sobrecarga');
  assert.ok(memberLines.some(line => line.text.includes('APP.PKG.RUN')));
  assert.ok(memberLines.some(line => /P_ID\s+NUMBER\s+IN\s+1/.test(line.text)));
  assert.ok(memberLines.some(line => /\(retorno\)\s+NUMBER\s+OUT\s+2/.test(line.text)));
  assert.ok(memberLines.some(line => /P_ID\s+VARCHAR2\s+IN\s+1/.test(line.text)), 'segunda sobrecarga');
  assert.ok(memberLines.some(line => /SOBRECARGA/.test(line.text)));

  /* Owner citado preserva a caixa; não força maiúsculas no dicionário. */
  calls.length = 0;
  await describeObject(
    executor([
      ['from all_objects', [{ OBJECT_TYPE: 'TABLE' }]],
      ['from all_tab_columns', []],
    ]),
    { owner: 'Mixed', name: 'Tab' },
    'SCOTT',
  );
  assert.deepStrictEqual(calls[0].binds, { owner: 'Mixed', name: 'Tab' });

  /* Package inteiro sem membro: lista os subprogramas via ALL_PROCEDURES. */
  calls.length = 0;
  const packageLines = await describeObject(
    executor([
      ['from all_objects', [{ OBJECT_TYPE: 'PACKAGE' }]],
      [
        'from all_procedures',
        [{ PROCEDURE_NAME: 'RUN' }, { PROCEDURE_NAME: 'STOP' }],
      ],
    ]),
    { owner: 'APP', name: 'PKG' },
    'APP',
  );
  assert.ok(packageLines.some(line => line.text.includes('APP.PKG — PACKAGE')));
  assert.ok(packageLines.some(line => /RUN/.test(line.text)));
  assert.ok(packageLines.some(line => /STOP/.test(line.text)));

  console.log('command-window describe: ok');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
