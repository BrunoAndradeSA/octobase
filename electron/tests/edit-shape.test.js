/** Testes de electron/editShape.ts (forma editável, injeção de ROWID e mapeamento).
 *  Rodar via: npm run test:edit-shape (compila em .tmp/editshape). */
'use strict';

const assert = require('assert');
const {
  editShapeFor,
  mapEditColumns,
  extractRowIdentity,
  ROW_ID_ALIAS,
  ROW_ID_PROPERTY,
} = require('../../.tmp/editshape/editShape.js');

let passed = 0;

function editable(sql) {
  const result = editShapeFor(sql);
  assert.strictEqual(result.kind, 'editable', `esperava editável: ${sql} (${result.reason ?? ''})`);
  return result.shape;
}

function readOnly(sql, reason) {
  const result = editShapeFor(sql);
  assert.strictEqual(result.kind, 'read-only', `esperava read-only: ${sql}`);
  assert.ok(result.reason && result.reason.length > 0, `motivo vazio: ${sql}`);
  if (reason) assert.match(result.reason, reason, `motivo: ${sql}`);
}

/* ------------------------------ forma editável ------------------------------ */

{
  const shape = editable('select * from emp for update');
  assert.strictEqual(shape.table.table, 'EMP');
  assert.strictEqual(shape.rowIdAlias, ROW_ID_ALIAS);
  assert.match(
    shape.sql,
    /^select emp\.\*, emp\.rowid as "__qc_rowid__" from emp for update$/i,
  );
  passed++;
}

{
  const shape = editable('select * from scott.emp for update');
  assert.strictEqual(shape.table.owner, 'SCOTT');
  assert.strictEqual(shape.table.table, 'EMP');
  assert.match(shape.sql, /emp\.\*, emp\.rowid as "__qc_rowid__"/i);
  passed++;
}

{
  const shape = editable('select e.ename, e.sal from emp e for update nowait');
  assert.strictEqual(shape.table.table, 'EMP');
  assert.match(
    shape.sql,
    /e\.ename, e\.sal, e\.rowid as "__qc_rowid__" from emp e for update nowait/i,
  );
  passed++;
}

{
  const shape = editable('select /*+ index(e) */ e.ename from emp e for update');
  assert.match(
    shape.sql,
    /select \/\*\+ index\(e\) \*\/ e\.ename, e\.rowid as "__qc_rowid__" from emp e for update/i,
  );
  passed++;
}

{
  const shape = editable('select * from emp order by 1 for update');
  assert.match(shape.sql, /order by 1 for update/i);
  assert.match(shape.sql, /emp\.\*, emp\.rowid as "__qc_rowid__" from emp/i);
  passed++;
}

{
  const shape = editable('select * from emp for update of emp.sal skip locked');
  assert.match(shape.sql, /for update of emp\.sal skip locked/i);
  passed++;
}

{
  const shape = editable('select * from emp for update of emp.sal wait 5');
  assert.match(shape.sql, /for update of emp\.sal wait 5/i);
  passed++;
}

{
  const shape = editable('select rowid, e.* from emp e for update');
  assert.strictEqual(shape.suppliedRowId, 'ROWID');
  assert.doesNotMatch(shape.sql, /__qc_rowid__/i);
  assert.match(shape.sql, /select rowid, e\.\* from emp e for update/i);
  passed++;
}

{
  const shape = editable('select * from "My Table" for update');
  assert.strictEqual(shape.table.table, 'My Table');
  assert.strictEqual(shape.table.qualifier, '"My Table"');
  assert.match(shape.sql, /"My Table"\.\*, "My Table"\.rowid as "__qc_rowid__"/i);
  passed++;
}

{
  const shape = editable('select * from emp for update;');
  assert.strictEqual(shape.sql.endsWith('for update'), true);
  passed++;
}

{
  /* Anexar depois de comentário de linha exige quebra de linha antes da vírgula. */
  const shape = editable('select empno -- nota\nfrom emp for update');
  assert.match(shape.sql, /empno\s*-- nota\n\s*, emp\.rowid as "__qc_rowid__"/i);
  passed++;
}

{
  const shape = editable("select * from emp where ename = 'for update' for update");
  assert.match(shape.sql, /__qc_rowid__/i);
  passed++;
}

{
  const shape = editable("select * from emp where ename = q'[for update]' for update");
  assert.match(shape.sql, /__qc_rowid__/i);
  passed++;
}

/* ------------------------------- read-only --------------------------------- */

readOnly('select * from emp', /FOR UPDATE/);
readOnly('select rowid, e.* from emp e', /ROWID sem FOR UPDATE/);
readOnly('select * from emp, dept for update', /uma tabela/);
readOnly('select * from emp e join dept d on e.deptno = d.deptno for update', /uma tabela/);
readOnly('select * from (select * from emp) for update', /uma tabela/);
readOnly('select distinct deptno from emp for update', /projeção/);
readOnly('select deptno, count(*) from emp group by deptno for update', /projeção|colunas simples/);
readOnly('with x as (select * from emp) select * from x for update', /WITH/);
readOnly('select * from emp union select * from emp for update', /projeção/);
readOnly('select * from emp fetch first 10 rows only for update', /projeção/);
readOnly('select upper(ename) from emp for update', /projeção|colunas simples/);
readOnly('select ename, 1 from emp for update', /projeção|colunas simples/);
readOnly('select * from emp@remote for update', /uma tabela/);
readOnly('select * from emp -- for update', /FOR UPDATE/);
readOnly('select * from __qc_rowid__ for update', /alias técnico/);

{
  const result = editShapeFor('update emp set sal = 1');
  assert.strictEqual(result.kind, 'not-a-query');
  passed++;
}

/* --------------------------- mapeamento de colunas -------------------------- */

const tableColumns = [
  { name: 'EMPNO', dataType: 'NUMBER', dataLength: 22, charLength: 0, precision: 4, scale: 0, nullable: false, virtual: false, columnId: 1 },
  { name: 'ENAME', dataType: 'VARCHAR2', dataLength: 40, charLength: 10, precision: null, scale: null, nullable: true, virtual: false, columnId: 2 },
  { name: 'SAL', dataType: 'NUMBER', dataLength: 22, charLength: 0, precision: 7, scale: 2, nullable: true, virtual: false, columnId: 3 },
  { name: 'HIREDATE', dataType: 'DATE', dataLength: 7, charLength: 0, precision: null, scale: null, nullable: true, virtual: false, columnId: 4 },
  { name: 'TOTAL', dataType: 'NUMBER', dataLength: 22, charLength: 0, precision: 10, scale: 2, nullable: true, virtual: true, columnId: 5 },
  { name: 'CLOB_DATA', dataType: 'CLOB', dataLength: 4000, charLength: 4000, precision: null, scale: null, nullable: true, virtual: false, columnId: 6 },
  { name: 'BLOB_DATA', dataType: 'BLOB', dataLength: 4000, charLength: 0, precision: null, scale: null, nullable: true, virtual: false, columnId: 7 },
  { name: 'RAW_DATA', dataType: 'RAW', dataLength: 16, charLength: 0, precision: null, scale: null, nullable: true, virtual: false, columnId: 8 },
];

{
  const shape = editable('select * from emp for update');
  const mapped = mapEditColumns(
    shape,
    ['EMPNO', 'ENAME', 'SAL', 'HIREDATE', 'TOTAL', 'CLOB_DATA', 'BLOB_DATA', 'RAW_DATA'],
    tableColumns,
  );
  assert.strictEqual(mapped.reason, undefined);
  assert.strictEqual(mapped.columns.EMPNO.kind, 'number');
  assert.strictEqual(mapped.columns.EMPNO.editable, true);
  assert.strictEqual(mapped.columns.EMPNO.precision, 4);
  assert.strictEqual(mapped.columns.ENAME.kind, 'text');
  assert.strictEqual(mapped.columns.ENAME.maxChars, 10);
  assert.strictEqual(mapped.columns.ENAME.maxBytes, 40);
  assert.strictEqual(mapped.columns.HIREDATE.kind, 'date');
  assert.strictEqual(mapped.columns.TOTAL.editable, false);
  assert.match(mapped.columns.TOTAL.reason, /virtual/i);
  assert.strictEqual(mapped.columns.CLOB_DATA.kind, 'clob');
  assert.strictEqual(mapped.columns.BLOB_DATA.kind, 'blob');
  assert.strictEqual(mapped.columns.RAW_DATA.kind, 'raw');
  passed++;
}

{
  const shape = editable('select ename as nome from emp for update');
  const mapped = mapEditColumns(shape, ['NOME'], tableColumns);
  assert.strictEqual(mapped.columns.NOME.editable, false);
  assert.match(mapped.columns.NOME.reason, /alias/i);
  passed++;
}

{
  const shape = editable('select rowid, e.* from emp e for update');
  const mapped = mapEditColumns(
    shape,
    ['ROWID', 'EMPNO', 'ENAME', 'SAL', 'HIREDATE', 'TOTAL', 'CLOB_DATA', 'BLOB_DATA', 'RAW_DATA'],
    tableColumns,
  );
  assert.strictEqual(mapped.columns.ROWID.editable, false);
  assert.match(mapped.columns.ROWID.reason, /chave|ROWID/i);
  assert.strictEqual(mapped.columns.EMPNO.editable, true);
  passed++;
}

{
  const shape = editable('select e.* from emp e for update');
  /* Ordem do dicionário diferente da ordem do select: o mapeamento é por columnId. */
  const shuffled = [...tableColumns].sort((a, b) => b.columnId - a.columnId);
  const mapped = mapEditColumns(
    shape,
    ['EMPNO', 'ENAME', 'SAL', 'HIREDATE', 'TOTAL', 'CLOB_DATA', 'BLOB_DATA', 'RAW_DATA'],
    shuffled,
  );
  assert.strictEqual(mapped.columns.EMPNO.editable, true);
  assert.strictEqual(mapped.columns.RAW_DATA.editable, true);
  passed++;
}

{
  const shape = editable('select * from emp for update');
  const mapped = mapEditColumns(shape, ['EMPNO'], tableColumns);
  assert.ok(mapped.reason, 'contagem divergente deve gerar motivo');
  passed++;
}

{
  /* Identificadores citados são case-sensitive: "Name" e NAME são colunas
     distintas e não podem colidir no mapeamento. */
  const nameCols = [
    { name: 'Name', dataType: 'VARCHAR2', dataLength: 40, charLength: 10, precision: null, scale: null, nullable: true, virtual: false, columnId: 1 },
    { name: 'NAME', dataType: 'VARCHAR2', dataLength: 40, charLength: 10, precision: null, scale: null, nullable: true, virtual: false, columnId: 2 },
  ];
  const quoted = editable('select "Name" from emp for update');
  assert.strictEqual(mapEditColumns(quoted, ['Name'], nameCols).columns.Name.base, 'Name');
  const unquoted = editable('select name from emp for update');
  assert.strictEqual(mapEditColumns(unquoted, ['NAME'], nameCols).columns.NAME.base, 'NAME');
  passed++;
}

{
  const shape = editable('select * from emp for update');
  const mapped = mapEditColumns(
    shape,
    ['EMPNO', 'XML_DATA'],
    [...tableColumns.slice(0, 1), { name: 'XML_DATA', dataType: 'XMLTYPE', dataLength: 0, charLength: 0, precision: null, scale: null, nullable: true, virtual: false, columnId: 2 }],
  );
  assert.strictEqual(mapped.columns.XML_DATA.editable, false);
  assert.match(mapped.columns.XML_DATA.reason, /tipo/i);
  passed++;
}

/* -------------------------- extração da identidade ------------------------- */

{
  const rows = [
    { EMPNO: 1, __qc_rowid__: 'AAA' },
    { EMPNO: 2, __qc_rowid__: 'BBB' },
  ];
  extractRowIdentity(rows, '__qc_rowid__');
  assert.strictEqual(rows[0][ROW_ID_PROPERTY], 'AAA');
  assert.strictEqual(rows[1][ROW_ID_PROPERTY], 'BBB');
  assert.strictEqual(rows[0].__qc_rowid__, undefined);
  passed++;
}

{
  const rows = [{ EMPNO: 1, ROWID: 'CCC' }];
  extractRowIdentity(rows, 'ROWID', false);
  assert.strictEqual(rows[0][ROW_ID_PROPERTY], 'CCC');
  assert.strictEqual(rows[0].ROWID, 'CCC', 'ROWID explícito continua visível');
  passed++;
}

console.log(`${passed} passed`);
