/** Testes de buildTableMeta/columnKeyInfo (electron/fkMeta.ts).
 *  Rodar via: npm run test:fk-meta (compila em .tmp/fkmeta). */
'use strict';

const assert = require('assert');
const { buildTableMeta, columnKeyInfo, metadataKey, normalizeFkNumbers, isNumericDbType, uniqueTableRefs } = require('../../.tmp/fkmeta/fkMeta.js');

const EMP = { owner: 'SCOTT', table: 'EMP' };
const DEPT = { owner: 'SCOTT', table: 'DEPT' };

function col(owner, table, name) {
  return { OWNER: owner, TABLE_NAME: table, COLUMN_NAME: name };
}

function con(
  owner,
  table,
  name,
  type,
  column,
  position,
  refColumn,
  refOwner = null,
  refName = null,
  refTable = null,
) {
  return {
    OWNER: owner,
    TABLE_NAME: table,
    CONSTRAINT_NAME: name,
    CONSTRAINT_TYPE: type,
    R_OWNER: refOwner,
    R_CONSTRAINT_NAME: refName,
    REF_TABLE: refTable,
    COLUMN_NAME: column,
    POSITION: position,
    REF_COLUMN: refColumn,
  };
}

const COLUMNS = [
  col('SCOTT', 'EMP', 'EMPNO'),
  col('SCOTT', 'EMP', 'ENAME'),
  col('SCOTT', 'EMP', 'DEPTNO'),
  col('SCOTT', 'DEPT', 'DEPTNO'),
  col('SCOTT', 'DEPT', 'DNAME'),
];

const CONSTRAINTS = [
  con('SCOTT', 'EMP', 'PK_EMP', 'P', 'EMPNO', 1, null),
  con('SCOTT', 'EMP', 'FK_DEPTNO', 'R', 'DEPTNO', 1, 'DEPTNO', 'SCOTT', 'PK_DEPT', 'DEPT'),
];

let passed = 0;

{
  const meta = buildTableMeta(COLUMNS, CONSTRAINTS);
  const emp = meta.get(metadataKey('SCOTT', 'EMP'));
  assert.ok(emp, 'EMP existe');
  assert.deepStrictEqual(emp.pk, new Set(['EMPNO']));
  assert.deepStrictEqual(emp.fk, new Set(['DEPTNO']));
  assert.deepStrictEqual(emp.columns, new Set(['EMPNO', 'ENAME', 'DEPTNO']));
  const fk = emp.fksByColumn.get('DEPTNO');
  assert.strictEqual(fk.length, 1);
  assert.deepStrictEqual(fk[0], {
    constraint: 'FK_DEPTNO',
    refOwner: 'SCOTT',
    refTable: 'DEPT',
    columns: ['DEPTNO'],
    refColumns: ['DEPTNO'],
  });
  passed++;
}

{
  const info = columnKeyInfo(['EMPNO', 'DEPTNO', 'ENAME'], [EMP], buildTableMeta(COLUMNS, CONSTRAINTS), 'SCOTT', EMP);
  assert.deepStrictEqual(info.get('EMPNO'), { pk: true, fk: false });
  assert.strictEqual(info.get('DEPTNO').fk, true);
  assert.deepStrictEqual(info.get('DEPTNO').fkRef, {
    constraint: 'FK_DEPTNO',
    refOwner: 'SCOTT',
    refTable: 'DEPT',
    columns: ['DEPTNO'],
    refColumns: ['DEPTNO'],
  });
  assert.deepStrictEqual(info.get('ENAME'), { pk: false, fk: false });
  passed++;
}

{
  const columns = [
    col('APP', 'CHILD', 'A'),
    col('APP', 'CHILD', 'B'),
    col('APP', 'PARENT', 'C'),
    col('APP', 'PARENT', 'D'),
  ];
  const constraints = [
    con('APP', 'CHILD', 'FK_COMP', 'R', 'A', 1, 'C', 'APP', 'PK_PARENT', 'PARENT'),
    con('APP', 'CHILD', 'FK_COMP', 'R', 'B', 2, 'D', 'APP', 'PK_PARENT', 'PARENT'),
    con('APP', 'PARENT', 'PK_PARENT', 'P', 'C', 1, null),
    con('APP', 'PARENT', 'PK_PARENT', 'P', 'D', 2, null),
  ];
  const meta = buildTableMeta(columns, constraints);
  const child = { owner: 'APP', table: 'CHILD' };
  assert.deepStrictEqual(meta.get(metadataKey('APP', 'CHILD')).fksByColumn.get('A')[0].columns, ['A', 'B']);
  assert.deepStrictEqual(meta.get(metadataKey('APP', 'CHILD')).fksByColumn.get('A')[0].refColumns, ['C', 'D']);

  const onlyA = columnKeyInfo(['A'], [child], meta, 'APP', child);
  assert.strictEqual(onlyA.get('A').fkRef, undefined);

  const both = columnKeyInfo(['A', 'B'], [child], meta, 'APP', child);
  assert.deepStrictEqual(both.get('A').fkRef, {
    constraint: 'FK_COMP',
    refOwner: 'APP',
    refTable: 'PARENT',
    columns: ['A', 'B'],
    refColumns: ['C', 'D'],
  });
  passed++;
}

{
  const columns = [col('APP', 'CHILD', 'A'), col('APP', 'PARENT', 'C')];
  const constraints = [
    con('APP', 'CHILD', 'FK_BAD', 'R', 'A', 1, null, 'APP', 'PK_PARENT', 'PARENT'),
    con('APP', 'PARENT', 'PK_PARENT', 'P', 'C', 1, null),
  ];
  const meta = buildTableMeta(columns, constraints);
  const child = { owner: 'APP', table: 'CHILD' };
  assert.deepStrictEqual(meta.get(metadataKey('APP', 'CHILD')).fk, new Set(['A']));
  assert.strictEqual(meta.get(metadataKey('APP', 'CHILD')).fksByColumn.get('A'), undefined);
  assert.strictEqual(columnKeyInfo(['A'], [child], meta, 'APP', child).get('A').fkRef, undefined);
  passed++;
}

{
  const columns = [col('APP', 'CHILD', 'A'), col('APP', 'P1', 'C'), col('APP', 'P2', 'D')];
  const constraints = [
    con('APP', 'CHILD', 'FK_1', 'R', 'A', 1, 'C', 'APP', 'PK_1', 'P1'),
    con('APP', 'CHILD', 'FK_2', 'R', 'A', 1, 'D', 'APP', 'PK_2', 'P2'),
    con('APP', 'P1', 'PK_1', 'P', 'C', 1, null),
    con('APP', 'P2', 'PK_2', 'P', 'D', 1, null),
  ];
  const meta = buildTableMeta(columns, constraints);
  const child = { owner: 'APP', table: 'CHILD' };
  assert.strictEqual(meta.get(metadataKey('APP', 'CHILD')).fksByColumn.get('A').length, 2);
  assert.strictEqual(columnKeyInfo(['A'], [child], meta, 'APP', child).get('A').fkRef, undefined);
  passed++;
}

{
  const meta = buildTableMeta(COLUMNS, CONSTRAINTS);
  const noLink = columnKeyInfo(['DEPTNO'], [EMP], meta, 'SCOTT', null);
  assert.strictEqual(noLink.get('DEPTNO').fkRef, undefined);
  const defaultOwner = columnKeyInfo(['DEPTNO'], [{ table: 'EMP' }], meta, 'SCOTT', { table: 'EMP' });
  assert.strictEqual(defaultOwner.get('DEPTNO').fkRef.constraint, 'FK_DEPTNO');
  passed++;
}

{
  const rows = [
    { ID: '1234567890123456789' },
    { ID: '42' },
    { ID: '1.5' },
    { ID: null },
  ];
  normalizeFkNumbers(rows, ['ID']);
  assert.strictEqual(rows[0].ID, '1234567890123456789');
  assert.strictEqual(rows[1].ID, 42);
  assert.strictEqual(rows[2].ID, '1.5');
  assert.strictEqual(rows[3].ID, null);
  passed++;
}

{
  const meta = buildTableMeta(
    [col('A', 'B.C', 'X'), col('A.B', 'C', 'Y')],
    [],
  );
  assert.strictEqual(meta.size, 2);
  assert.deepStrictEqual(meta.get(metadataKey('A', 'B.C')).columns, new Set(['X']));
  assert.deepStrictEqual(meta.get(metadataKey('A.B', 'C')).columns, new Set(['Y']));
  passed++;
}

assert.strictEqual(isNumericDbType({ dbType: { name: 'NUMBER' } }), true);
assert.strictEqual(isNumericDbType({ dbType: { name: 'BINARY_FLOAT' } }), true);
assert.strictEqual(isNumericDbType({ dbType: { name: 'VARCHAR2' } }), false);
assert.strictEqual(isNumericDbType({ dbType: { name: 'DATE' } }), false);
assert.strictEqual(isNumericDbType({ dbType: { name: 'RAW' } }), false);
passed++;

{
  const columns = [
    col('APP', 'CHILD', 'A'),
    col('APP', 'CHILD', 'B'),
    col('APP', 'PARENT', 'C'),
    col('APP', 'PARENT', 'D'),
  ];
  const constraints = [
    con('APP', 'CHILD', 'FK_OUT', 'R', 'B', 2, 'D', 'APP', 'PK_OUT', 'PARENT'),
    con('APP', 'CHILD', 'FK_OUT', 'R', 'A', 1, 'C', 'APP', 'PK_OUT', 'PARENT'),
    con('APP', 'PARENT', 'PK_OUT', 'P', 'C', 1, null),
    con('APP', 'PARENT', 'PK_OUT', 'P', 'D', 2, null),
  ];
  const meta = buildTableMeta(columns, constraints);
  const fk = meta.get(metadataKey('APP', 'CHILD')).fksByColumn.get('A')[0];
  assert.deepStrictEqual(fk.columns, ['A', 'B']);
  assert.deepStrictEqual(fk.refColumns, ['C', 'D']);
  passed++;
}

assert.deepStrictEqual(
  uniqueTableRefs([{ table: 'EMP' }], 'OTHER'),
  [{ owner: 'OTHER', table: 'EMP' }],
);
assert.deepStrictEqual(
  uniqueTableRefs([{ owner: 'SCOTT', table: 'EMP' }, { table: 'DEPT' }], 'OTHER'),
  [{ owner: 'SCOTT', table: 'EMP' }, { owner: 'OTHER', table: 'DEPT' }],
);
passed++;


/* --------------------- ColumnDef (edição in-cell) --------------------- */

function defCol(owner, table, name, over = {}) {
  return {
    OWNER: owner,
    TABLE_NAME: table,
    COLUMN_NAME: name,
    DATA_TYPE: 'VARCHAR2',
    DATA_LENGTH: 40,
    CHAR_LENGTH: 10,
    DATA_PRECISION: null,
    DATA_SCALE: null,
    NULLABLE: 'Y',
    VIRTUAL_COLUMN: 'NO',
    COLUMN_ID: 1,
    ...over,
  };
}

{
  const columns = [
    defCol('SCOTT', 'EMP', 'EMPNO', {
      DATA_TYPE: 'NUMBER',
      DATA_LENGTH: 22,
      CHAR_LENGTH: 0,
      DATA_PRECISION: 4,
      DATA_SCALE: 0,
      NULLABLE: 'N',
      COLUMN_ID: 1,
    }),
    defCol('SCOTT', 'EMP', 'ENAME', { COLUMN_ID: 2 }),
    defCol('SCOTT', 'EMP', 'TOTAL', {
      DATA_TYPE: 'NUMBER',
      VIRTUAL_COLUMN: 'YES',
      VIRTUAL: true,
      COLUMN_ID: 3,
    }),
  ];
  const meta = buildTableMeta(columns, []);
  const emp = meta.get(metadataKey('SCOTT', 'EMP'));
  assert.deepStrictEqual(emp.columnDefs.get('EMPNO'), {
    name: 'EMPNO',
    dataType: 'NUMBER',
    dataLength: 22,
    charLength: 0,
    precision: 4,
    scale: 0,
    nullable: false,
    virtual: false,
    columnId: 1,
  });
  assert.strictEqual(emp.columnDefs.get('ENAME').nullable, true);
  assert.strictEqual(emp.columnDefs.get('TOTAL').virtual, true);
  passed++;

  const old = buildTableMeta([col('SCOTT', 'DEPT', 'DNAME')], []);
  assert.strictEqual(old.get(metadataKey('SCOTT', 'DEPT')).columnDefs.size, 0);
  passed++;
}

console.log(`${passed} passed`);
