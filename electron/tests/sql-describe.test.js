/** Testes puros do DESCRIBE compartilhado entre SQL Window e Command Window.
 *  Rodar via: npm run test:sql-describe. */
'use strict';
const assert = require('assert');
const {
  parseDescribeCommand,
  parseObjectTarget,
  describeTarget,
} = require('../../.tmp/sqldescribe/sqlDescribe.js');

/* Parser: só DESC/DESCRIBE no início do statement vira comando. */
assert.deepStrictEqual(parseDescribeCommand('select 1 from dual'), { kind: 'none' });
assert.deepStrictEqual(parseDescribeCommand('DESCRIPTION de algo'), { kind: 'none' });
assert.deepStrictEqual(parseDescribeCommand('DESC pedido;'), {
  kind: 'describe',
  target: { owner: '', name: 'PEDIDO' },
});
assert.deepStrictEqual(parseDescribeCommand('desc scott.emp'), {
  kind: 'describe',
  target: { owner: 'SCOTT', name: 'EMP' },
});
assert.deepStrictEqual(parseDescribeCommand('DESCRIBE APP.PKG.RUN;'), {
  kind: 'describe',
  target: { owner: 'APP', name: 'PKG', subname: 'RUN' },
});
assert.deepStrictEqual(parseDescribeCommand('describe "Mixed"."Tab"'), {
  kind: 'describe',
  target: { owner: 'Mixed', name: 'Tab' },
});
assert.deepStrictEqual(parseDescribeCommand('-- nota\nDESC pedido;'), {
  kind: 'describe',
  target: { owner: '', name: 'PEDIDO' },
});
assert.match(parseDescribeCommand('desc').message, /DESCRIBE/);
assert.match(parseDescribeCommand('desc scott.emp.extra.part').message, /DESCRIBE/);
assert.strictEqual(parseObjectTarget('scott.emp').name, 'EMP');

/* Execução: executor injetado devolve as linhas estruturadas do grid. */
const calls = [];
const executor = responses => async (sql, binds) => {
  calls.push({ sql, binds });
  for (const [needle, rows] of responses) {
    if (sql.includes(needle)) return rows;
  }
  return [];
};

(async () => {
  calls.length = 0;
  const table = await describeTarget(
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
    { owner: '', name: 'EMP' },
    'scott',
  );
  assert.strictEqual(table.missing, false);
  assert.strictEqual(table.label, 'SCOTT.EMP');
  assert.strictEqual(table.objectType, 'TABLE');
  assert.strictEqual(calls[0].binds.owner, 'SCOTT');
  assert.strictEqual(calls[0].binds.name, 'EMP');
  assert.deepStrictEqual(table.columns, ['COLUNA', 'TIPO', 'OBRIGATÓRIO']);
  assert.deepStrictEqual(table.rows, [
    { COLUNA: 'EMPNO', TIPO: 'NUMBER(4)', OBRIGATÓRIO: 'SIM' },
    { COLUNA: 'ENAME', TIPO: 'VARCHAR2(10)', OBRIGATÓRIO: 'NÃO' },
  ]);

  calls.length = 0;
  const missing = await describeTarget(
    executor([]),
    { owner: 'SCOTT', name: 'NOPE' },
    'SCOTT',
  );
  assert.strictEqual(missing.missing, true);
  assert.strictEqual(missing.label, 'SCOTT.NOPE');
  assert.strictEqual(calls.length, 1);

  /* Membro de package preserva as sobrecargas e a ordem das colunas. */
  calls.length = 0;
  const member = await describeTarget(
    executor([
      ['from all_objects', [{ OBJECT_TYPE: 'PACKAGE' }]],
      [
        'from all_arguments',
        [
          { OVERLOAD: '1', SUBPROGRAM_ID: 10, ARGUMENT_NAME: 'P_ID', DATA_TYPE: 'NUMBER', IN_OUT: 'IN', POSITION: 1 },
          { OVERLOAD: '1', SUBPROGRAM_ID: 10, ARGUMENT_NAME: null, DATA_TYPE: 'NUMBER', IN_OUT: 'OUT', POSITION: 2 },
        ],
      ],
    ]),
    { owner: 'APP', name: 'PKG', subname: 'RUN' },
    'APP',
  );
  assert.deepStrictEqual(member.columns, ['SOBRECARGA', 'ARGUMENTO', 'TIPO', 'MODO', 'POSIÇÃO']);
  assert.deepStrictEqual(member.rows, [
    { SOBRECARGA: '1', ARGUMENTO: 'P_ID', TIPO: 'NUMBER', MODO: 'IN', POSIÇÃO: '1' },
    { SOBRECARGA: '1', ARGUMENTO: '(retorno)', TIPO: 'NUMBER', MODO: 'OUT', POSIÇÃO: '2' },
  ]);

  console.log('sql-describe: ok');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
