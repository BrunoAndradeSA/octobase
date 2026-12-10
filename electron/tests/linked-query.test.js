/** Testes de linkedQuery (src/results/linkedQuery.ts).
 *  Rodar via: npm run test:linked-query (compila em .tmp/linkedquery). */
'use strict';

const assert = require('assert');
const {
  buildLinkedQuery,
  cachedLinkedQuery,
  quoteOracleIdent,
  sqlLiteral,
} = require('../../.tmp/linkedquery/results/linkedQuery.js');

let passed = 0;

function check(name, actual, expected) {
  assert.deepStrictEqual(actual, expected, name);
  passed++;
}

check('literal numérico', sqlLiteral(10, 'NUMBER(2)'), '10');
check('literal numérico em texto', sqlLiteral('10', 'NUMBER(2)'), '10');
check('literal numérico zero', sqlLiteral(0, 'NUMBER'), '0');
check('NUMBER grande preserva o texto', sqlLiteral('1234567890123456789', 'NUMBER(19)'), '1234567890123456789');
check('literal de texto', sqlLiteral("O'Brien", 'VARCHAR2(20)'), "'O''Brien'");
check('literal NCHAR', sqlLiteral("O'Brien", 'NCHAR(20)'), "N'O''Brien'");
check('literal BINARY_FLOAT', sqlLiteral('1.5', 'BINARY_FLOAT'), '1.5');
check('literal RAW', sqlLiteral('a1b2', 'RAW(2)'), "hextoraw('A1B2')");
check('literal RAW vazio não navega', sqlLiteral('', 'RAW(2)'), null);
check('literal RAW ímpar não navega', sqlLiteral('A', 'RAW(2)'), null);
check('literal RAW não-hex não navega', sqlLiteral('ZZ', 'RAW(2)'), null);
check('literal CHAR', sqlLiteral('abc', 'CHAR(3)'), "'abc'");
check('literal NVARCHAR2', sqlLiteral('abc', 'NVARCHAR2(3)'), "N'abc'");
check('literal com quebra de linha', sqlLiteral('a\nb', 'VARCHAR2(10)'), "'a\nb'");
check('texto vazio não navega', sqlLiteral('', 'VARCHAR2(10)'), null);
check('número inválido não navega', sqlLiteral('10 OR 1=1', 'NUMBER'), null);
check('DATE não navega', sqlLiteral('2026-11-15T00:00:00Z', 'DATE'), null);
check('TIMESTAMP não navega', sqlLiteral('2026-11-15T00:00:00Z', 'TIMESTAMP(6)'), null);
check('nulo não navega', sqlLiteral(null, 'NUMBER'), null);
check('identificador citado', quoteOracleIdent('MY"TABLE'), '"MY""TABLE"');

const fk = {
  constraint: 'FK_DEPTNO',
  refOwner: 'SCOTT',
  refTable: 'DEPT',
  columns: ['DEPTNO'],
  refColumns: ['DEPTNO'],
};
const types = { DEPTNO: 'NUMBER(2)', A: 'NUMBER', B: 'VARCHAR2(10)' };
const typeOf = column => types[column];

check(
  'SELECT do pai',
  buildLinkedQuery(fk, { DEPTNO: 10 }, typeOf),
  {
    sql: 'select * from "SCOTT"."DEPT" where "DEPTNO" = 10',
    label: 'SCOTT.DEPT (FK_DEPTNO)',
  },
);

check(
  'FK com nomes diferentes na origem e no destino',
  buildLinkedQuery(
    {
      constraint: 'FK_DEPT_ID',
      refOwner: 'SCOTT',
      refTable: 'DEPT',
      columns: ['DEPT_ID'],
      refColumns: ['ID'],
    },
    { DEPT_ID: 10 },
    () => 'NUMBER',
  ),
  {
    sql: 'select * from "SCOTT"."DEPT" where "ID" = 10',
    label: 'SCOTT.DEPT (FK_DEPT_ID)',
  },
);

check(
  'FK composta',
  buildLinkedQuery(
    {
      constraint: 'FK_COMP',
      refOwner: 'APP',
      refTable: 'PARENT',
      columns: ['A', 'B'],
      refColumns: ['C', 'D'],
    },
    { A: 1, B: 'x' },
    typeOf,
  ),
  {
    sql: 'select * from "APP"."PARENT" where "C" = 1 and "D" = \'x\'',
    label: 'APP.PARENT (FK_COMP)',
  },
);

check(
  'FK composta com nulo',
  buildLinkedQuery(
    {
      constraint: 'FK_COMP',
      refOwner: 'APP',
      refTable: 'PARENT',
      columns: ['A', 'B'],
      refColumns: ['C', 'D'],
    },
    { A: 1, B: null },
    typeOf,
  ),
  null,
);

check(
  'FK composta com coluna ausente',
  buildLinkedQuery(
    {
      constraint: 'FK_COMP',
      refOwner: 'APP',
      refTable: 'PARENT',
      columns: ['A', 'B'],
      refColumns: ['C', 'D'],
    },
    { A: 1 },
    typeOf,
  ),
  null,
);

check('FK com DATE', buildLinkedQuery(fk, { DEPTNO: '2026-11-15T00:00:00Z' }, () => 'DATE'), null);

check(
  'identificadores citados no destino',
  buildLinkedQuery(
    {
      constraint: 'FK_QUOTED',
      refOwner: 'My Schema',
      refTable: 'My Table',
      columns: ['Col"X'],
      refColumns: ['Col"Y'],
    },
    { 'Col"X': 1 },
    () => 'NUMBER',
  ),
  {
    sql: 'select * from "My Schema"."My Table" where "Col""Y" = 1',
    label: 'My Schema.My Table (FK_QUOTED)',
  },
);

check(
  'tamanho de colunas divergente',
  buildLinkedQuery({ ...fk, refColumns: [] }, { DEPTNO: 10 }, typeOf),
  null,
);
{
  /* Cache por identidade da linha: re-render do grid não remonta o SELECT;
     editar a linha cria um objeto novo e refaz a query. `null` também fica
     memorizado (célula sem link não recalcula a elegibilidade). */
  const row = { DEPTNO: 10 };
  const first = cachedLinkedQuery(fk, row, typeOf);
  assert.strictEqual(cachedLinkedQuery(fk, row, typeOf), first, 'mesma linha reusa');
  const edited = { ...row, DEPTNO: 20 };
  assert.strictEqual(
    cachedLinkedQuery(fk, edited, typeOf).sql,
    'select * from "SCOTT"."DEPT" where "DEPTNO" = 20',
  );
  const nullRow = { DEPTNO: null };
  assert.strictEqual(cachedLinkedQuery(fk, nullRow, typeOf), null);
  assert.strictEqual(cachedLinkedQuery(fk, nullRow, typeOf), null);
  passed += 4;
}

console.log(`${passed} passed`);
