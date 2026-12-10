'use strict';
const assert = require('assert');
const {
  buildSchemaDiagramQueries,
  buildSchemaDiagram,
  readSchemaDiagram,
} = require('../../.tmp/schemadiagram/schemaDiagram.js');

/* Consultas do dicionário para o DER: uma única bind (owner) e o escopo
   literal de ALL_TABLES (sem heurística por nome). */
const q = buildSchemaDiagramQueries('SCOTT');
assert.deepStrictEqual(q.binds, { owner: 'SCOTT' });
for (const sql of [q.tables, q.columns, q.constraints]) {
  assert.match(sql, /owner = :owner/);
  assert.match(sql, /from all_tables|join all_tables/);
  assert.match(sql, /nested = 'NO'/);
  assert.match(sql, /dropped is null or .*dropped = 'NO'/);
  assert.match(sql, /secondary/);
  assert.match(sql, /iot_type/);
  assert.match(sql, /not like 'BIN\$%'/);
  assert.deepStrictEqual(sql.match(/:[A-Za-z_][A-Za-z0-9_]*/g), [':owner']);
}
assert.match(q.tables, /table_type in \('TABLE', 'MATERIALIZED VIEW'\)/);
assert.match(q.tables, /order by t\.table_name/);
assert.match(q.columns, /hidden_column = 'NO'/);
assert.match(q.columns, /order by c\.table_name, c\.column_id/);
assert.match(q.constraints, /constraint_type in \('P', 'R'\)/);
assert.match(q.constraints, /c\.status/);
assert.match(q.constraints, /c\.validated/);
assert.match(q.constraints, /order by c\.table_name, c\.constraint_name, cc\.position/);

/* O owner nunca é interpolado no SQL. */
const evil = buildSchemaDiagramQueries("x' or '1'='1");
assert.deepStrictEqual(evil.binds, { owner: "x' or '1'='1" });
for (const sql of [evil.tables, evil.columns, evil.constraints]) {
  assert.ok(!sql.includes("x' or '1'='1"));
}

/* ---------- Fixtures ---------- */

function table(name, comment = null) {
  return { TABLE_NAME: name, TABLE_COMMENT: comment };
}

function col(tableName, columnName, columnId, dataType, options = {}) {
  return {
    TABLE_NAME: tableName,
    COLUMN_NAME: columnName,
    DATA_TYPE: dataType,
    DATA_LENGTH: options.dataLength ?? null,
    CHAR_LENGTH: options.charLength ?? options.dataLength ?? null,
    DATA_PRECISION: options.precision ?? null,
    DATA_SCALE: options.scale ?? null,
    NULLABLE: options.nullable ?? 'Y',
    COLUMN_ID: columnId,
    VIRTUAL_COLUMN: options.virtual ? 'YES' : 'NO',
  };
}

function pk(tableName, constraintName, entries) {
  return entries.map(([columnName, position]) => ({
    TABLE_NAME: tableName,
    CONSTRAINT_NAME: constraintName,
    CONSTRAINT_TYPE: 'P',
    R_OWNER: null,
    R_CONSTRAINT_NAME: null,
    REF_TABLE: null,
    STATUS: 'ENABLED',
    VALIDATED: 'VALIDATED',
    COLUMN_NAME: columnName,
    POSITION: position,
    REF_COLUMN: null,
  }));
}

function fk(tableName, constraintName, options) {
  const status = options.status ?? 'ENABLED';
  const validated = options.validated ?? 'VALIDATED';
  return options.columns.map(([columnName, position, refColumn]) => ({
    TABLE_NAME: tableName,
    CONSTRAINT_NAME: constraintName,
    CONSTRAINT_TYPE: 'R',
    R_OWNER: options.refOwner ?? 'SCOTT',
    R_CONSTRAINT_NAME: options.refConstraint ?? null,
    REF_TABLE: options.refTable ?? null,
    STATUS: status,
    VALIDATED: validated,
    COLUMN_NAME: columnName,
    POSITION: position,
    REF_COLUMN: refColumn ?? null,
  }));
}

const tables = [
  table('TASK'),
  table('EMP', 'Funcionários'),
  table('DEPT'),
  table('MLOG$_EMP'),
  table('MixedCase'),
];

/* Colunas fora da ordem de COLUMN_ID de propósito: o modelo ordena. */
const columns = [
  col('EMP', 'ENAME', 2, 'VARCHAR2', { dataLength: 10 }),
  col('DEPT', 'DNAME', 2, 'VARCHAR2', { dataLength: 14 }),
  col('EMP', 'MGR', 4, 'NUMBER', { precision: 4, scale: 0 }),
  col('MLOG$_EMP', 'DMLTYPE$$', 2, 'VARCHAR2', { dataLength: 1 }),
  col('DEPT', 'DEPTNO', 1, 'NUMBER', { precision: 2, scale: 0, nullable: 'N' }),
  col('TASK', 'TASK_NO', 2, 'NUMBER', { precision: 6, scale: 0, nullable: 'N' }),
  col('EMP', 'EMPNO', 1, 'NUMBER', { precision: 4, scale: 0, nullable: 'N' }),
  col('MixedCase', 'ThisIsAVeryLongColumnNameForDer', 2, 'VARCHAR2', {
    dataLength: 120,
    virtual: true,
  }),
  col('EMP', 'DEPTNO', 3, 'NUMBER', { precision: 2, scale: 0 }),
  col('MLOG$_EMP', 'SNAPTIME$$', 1, 'DATE'),
  col('MixedCase', 'Id', 1, 'NUMBER', { precision: 6, scale: 0, nullable: 'N' }),
  col('TASK', 'PROJECT_ID', 1, 'NUMBER', { precision: 6, scale: 0, nullable: 'N' }),
];

const constraints = [
  ...fk('EMP', 'FK_EMP_DEPT', {
    refTable: 'DEPT',
    columns: [['DEPTNO', 1, 'DEPTNO']],
  }),
  ...pk('EMP', 'PK_EMP', [['EMPNO', 1]]),
  ...pk('DEPT', 'PK_DEPT', [['DEPTNO', 1]]),
  ...fk('EMP', 'FK_EMP_MGR', {
    refTable: 'EMP',
    columns: [['MGR', 1, 'EMPNO']],
  }),
  /* FK para outro owner sem privilégio: destino não resolvido. */
  ...fk('EMP', 'FK_EMP_EXT', {
    refOwner: 'OTHER',
    refTable: null,
    validated: 'NOT VALIDATED',
    columns: [['MGR', 1, null]],
  }),
  /* PK/FK compostas com posições fora de ordem no fixture. */
  ...pk('TASK', 'PK_TASK', [
    ['TASK_NO', 2],
    ['PROJECT_ID', 1],
  ]),
  ...fk('TASK', 'FK_TASK_PROJECT', {
    refTable: 'PROJECT',
    columns: [
      ['TASK_NO', 2, 'SEQ_NO'],
      ['PROJECT_ID', 1, 'PROJECT_ID'],
    ],
  }),
  ...fk('MixedCase', 'FK_DISABLED', {
    refTable: 'DEPT',
    status: 'DISABLED',
    validated: 'NOT VALIDATED',
    columns: [['Id', 1, 'DEPTNO']],
  }),
];

/* ---------- Modelo ---------- */

const diagram = buildSchemaDiagram({ owner: 'SCOTT', tables, columns, constraints, fetchedAt: 7 });
assert.deepStrictEqual(diagram.tables.map(t => t.name), ['DEPT', 'EMP', 'MLOG$_EMP', 'MixedCase', 'TASK']);
assert.deepStrictEqual(diagram.tables.find(t => t.name === 'EMP').primaryKey, ['EMPNO']);
assert.deepStrictEqual(diagram.tables.find(t => t.name === 'EMP').columns.map(c => c.name), ['EMPNO', 'ENAME', 'DEPTNO', 'MGR']);
assert.strictEqual(diagram.tables.find(t => t.name === 'EMP').columns.find(c => c.name === 'DEPTNO').fk, true);
assert.deepStrictEqual(diagram.relations.find(r => r.id === 'FK_EMP_DEPT').sourceColumns, ['DEPTNO']);
assert.deepStrictEqual(diagram.relations.find(r => r.id === 'FK_EMP_DEPT').targetColumns, ['DEPTNO']);
assert.strictEqual(diagram.relations.find(r => r.id === 'FK_EMP_MGR').source, 'EMP');
assert.strictEqual(diagram.relations.find(r => r.id === 'FK_EMP_MGR').target, 'EMP');
assert.strictEqual(diagram.relations.find(r => r.id === 'FK_DISABLED').disabled, true);
assert.strictEqual(diagram.tables.find(t => t.name === 'EMP').externalFkCount, 1);
assert.ok(diagram.warnings.some(w => /não resolvida/i.test(w)));
assert.strictEqual(diagram.tables.find(t => t.name === 'MixedCase').name, 'MixedCase');

assert.strictEqual(diagram.owner, 'SCOTT');
assert.strictEqual(diagram.fetchedAt, 7);

/* Comentários, tipos, nulabilidade e flags. */
const dept = diagram.tables.find(t => t.name === 'DEPT');
const emp = diagram.tables.find(t => t.name === 'EMP');
const ml = diagram.tables.find(t => t.name === 'MLOG$_EMP');
const mixed = diagram.tables.find(t => t.name === 'MixedCase');
const task = diagram.tables.find(t => t.name === 'TASK');
assert.strictEqual(dept.comment, null);
assert.strictEqual(emp.comment, 'Funcionários');
assert.deepStrictEqual(dept.primaryKey, ['DEPTNO']);
assert.deepStrictEqual(ml.primaryKey, []);
assert.deepStrictEqual(mixed.primaryKey, []);
assert.deepStrictEqual(task.primaryKey, ['PROJECT_ID', 'TASK_NO']);
assert.deepStrictEqual(ml.columns.map(c => c.name), ['SNAPTIME$$', 'DMLTYPE$$']);
assert.deepStrictEqual(mixed.columns.map(c => c.name), ['Id', 'ThisIsAVeryLongColumnNameForDer']);

const empNo = emp.columns.find(c => c.name === 'EMPNO');
const empName = emp.columns.find(c => c.name === 'ENAME');
const deptNo = emp.columns.find(c => c.name === 'DEPTNO');
const mgr = emp.columns.find(c => c.name === 'MGR');
assert.deepStrictEqual(empNo, {
  name: 'EMPNO',
  type: 'NUMBER(4)',
  nullable: false,
  virtual: false,
  pk: true,
  fk: false,
});
assert.strictEqual(empName.type, 'VARCHAR2(10)');
assert.strictEqual(empName.nullable, true);
assert.strictEqual(deptNo.type, 'NUMBER(2)');
assert.strictEqual(deptNo.nullable, true);
assert.strictEqual(mgr.fk, true);
assert.strictEqual(dept.columns.find(c => c.name === 'DNAME').type, 'VARCHAR2(14)');
assert.strictEqual(dept.columns.find(c => c.name === 'DEPTNO').pk, true);

const longColumn = mixed.columns.find(c => c.name === 'ThisIsAVeryLongColumnNameForDer');
assert.strictEqual(longColumn.type, 'VARCHAR2(120)');
assert.strictEqual(longColumn.virtual, true);
assert.strictEqual(longColumn.pk, false);
assert.strictEqual(longColumn.fk, false);
assert.strictEqual(mixed.columns.find(c => c.name === 'Id').fk, true);

/* Relações ordenadas por source + name; externas ficam de fora. */
assert.deepStrictEqual(diagram.relations.map(r => r.id), [
  'FK_EMP_DEPT',
  'FK_EMP_MGR',
  'FK_DISABLED',
]);
const empDept = diagram.relations.find(r => r.id === 'FK_EMP_DEPT');
assert.deepStrictEqual(empDept, {
  id: 'FK_EMP_DEPT',
  name: 'FK_EMP_DEPT',
  source: 'EMP',
  target: 'DEPT',
  sourceColumns: ['DEPTNO'],
  targetColumns: ['DEPTNO'],
  disabled: false,
  validated: true,
});
const empMgr = diagram.relations.find(r => r.id === 'FK_EMP_MGR');
assert.deepStrictEqual(empMgr.sourceColumns, ['MGR']);
assert.deepStrictEqual(empMgr.targetColumns, ['EMPNO']);
const disabled = diagram.relations.find(r => r.id === 'FK_DISABLED');
assert.strictEqual(disabled.source, 'MixedCase');
assert.strictEqual(disabled.target, 'DEPT');
assert.strictEqual(disabled.disabled, true);
assert.strictEqual(disabled.validated, false);
assert.strictEqual(task.externalFkCount, 1);
assert.strictEqual(dept.externalFkCount, 0);
assert.strictEqual(diagram.warnings.length, 2);
assert.strictEqual(diagram.relations.some(r => r.id === 'FK_EMP_EXT'), false);
assert.strictEqual(diagram.relations.some(r => r.id === 'FK_TASK_PROJECT'), false);
assert.strictEqual(task.columns.find(c => c.name === 'PROJECT_ID').pk, true);
assert.strictEqual(task.columns.find(c => c.name === 'TASK_NO').pk, true);
assert.strictEqual(task.columns.find(c => c.name === 'TASK_NO').fk, true);
assert.strictEqual(deptNo.pk, false);

/* Com PROJECT no conjunto, a FK composta vira uma única aresta com as duas
   pontas ordenadas por POSITION (o fixture veio fora de ordem). */
const projectTables = [...tables, table('PROJECT')];
const projectColumns = [
  ...columns,
  col('PROJECT', 'PROJECT_ID', 1, 'NUMBER', { precision: 6, scale: 0, nullable: 'N' }),
  col('PROJECT', 'SEQ_NO', 2, 'NUMBER', { precision: 6, scale: 0, nullable: 'N' }),
];
const projectConstraints = [
  ...constraints,
  ...pk('PROJECT', 'PK_PROJECT', [
    ['PROJECT_ID', 1],
    ['SEQ_NO', 2],
  ]),
];
const composite = buildSchemaDiagram({
  owner: 'SCOTT',
  tables: projectTables,
  columns: projectColumns,
  constraints: projectConstraints,
  fetchedAt: 8,
});
const compositeFk = composite.relations.find(r => r.id === 'FK_TASK_PROJECT');
assert.ok(compositeFk);
assert.strictEqual(compositeFk.source, 'TASK');
assert.strictEqual(compositeFk.target, 'PROJECT');
assert.deepStrictEqual(compositeFk.sourceColumns, ['PROJECT_ID', 'TASK_NO']);
assert.deepStrictEqual(compositeFk.targetColumns, ['PROJECT_ID', 'SEQ_NO']);
assert.strictEqual(composite.tables.find(t => t.name === 'TASK').externalFkCount, 0);
assert.deepStrictEqual(composite.tables.find(t => t.name === 'PROJECT').primaryKey, [
  'PROJECT_ID',
  'SEQ_NO',
]);

/* Posições duplicadas numa FK composta: warning e nenhuma aresta. */
const mismatch = buildSchemaDiagram({
  owner: 'SCOTT',
  tables: [table('DEPT'), table('EMP')],
  columns: [
    col('DEPT', 'DEPTNO', 1, 'NUMBER', { precision: 2, scale: 0, nullable: 'N' }),
    col('EMP', 'DEPTNO', 1, 'NUMBER', { precision: 2, scale: 0 }),
    col('EMP', 'ENAME', 2, 'VARCHAR2', { dataLength: 10 }),
  ],
  constraints: [
    ...pk('DEPT', 'PK_DEPT', [['DEPTNO', 1]]),
    ...fk('EMP', 'FK_BROKEN', {
      refTable: 'DEPT',
      columns: [
        ['DEPTNO', 1, 'DEPTNO'],
        ['ENAME', 1, 'DEPTNO'],
      ],
    }),
  ],
  fetchedAt: 9,
});
assert.deepStrictEqual(mismatch.relations, []);
assert.ok(mismatch.warnings.some(w => /posições/i.test(w)));
assert.strictEqual(mismatch.tables.find(t => t.name === 'EMP').externalFkCount, 0);
assert.strictEqual(mismatch.tables.find(t => t.name === 'EMP').columns.find(c => c.name === 'ENAME').fk, true);

/* Destino interno sem REF_COLUMN: não inventa destino, avisa e não cria aresta. */
const unresolved = buildSchemaDiagram({
  owner: 'SCOTT',
  tables: [table('DEPT'), table('EMP')],
  columns: [
    col('DEPT', 'DEPTNO', 1, 'NUMBER', { precision: 2, scale: 0, nullable: 'N' }),
    col('EMP', 'DEPTNO', 1, 'NUMBER', { precision: 2, scale: 0 }),
  ],
  constraints: [
    ...pk('DEPT', 'PK_DEPT', [['DEPTNO', 1]]),
    ...fk('EMP', 'FK_NO_REF_COLUMN', {
      refTable: 'DEPT',
      columns: [['DEPTNO', 1, null]],
    }),
  ],
  fetchedAt: 10,
});
assert.deepStrictEqual(unresolved.relations, []);
assert.ok(unresolved.warnings.some(w => /não resolvida/i.test(w)));
assert.strictEqual(unresolved.tables.find(t => t.name === 'EMP').externalFkCount, 0);

/* FK externa resolvida: conta, não vira aresta e não gera warning. */
const external = buildSchemaDiagram({
  owner: 'SCOTT',
  tables: [table('EMP')],
  columns: [col('EMP', 'EXT_ID', 1, 'NUMBER', { precision: 6, scale: 0 })],
  constraints: [
    ...fk('EMP', 'FK_EXT_OK', {
      refOwner: 'OTHER',
      refTable: 'T2',
      columns: [['EXT_ID', 1, 'ID']],
    }),
  ],
  fetchedAt: 11,
});
assert.deepStrictEqual(external.relations, []);
assert.strictEqual(external.tables[0].externalFkCount, 1);
assert.deepStrictEqual(external.warnings, []);

/* Tabela sem colunas continua no modelo. */
const empty = buildSchemaDiagram({
  owner: 'EMPTY',
  tables: [table('T')],
  columns: [],
  constraints: [],
  fetchedAt: 1,
});
assert.deepStrictEqual(empty.tables, [
  { name: 'T', comment: null, columns: [], primaryKey: [], externalFkCount: 0 },
]);
assert.deepStrictEqual(empty.warnings, []);

/* Linhas duplicadas do dicionário não duplicam PK nem aresta. */
const duplicate = buildSchemaDiagram({
  owner: 'SCOTT',
  tables: [table('DEPT'), table('EMP')],
  columns: [
    col('DEPT', 'DEPTNO', 1, 'NUMBER', { precision: 2, scale: 0, nullable: 'N' }),
    col('EMP', 'EMPNO', 1, 'NUMBER', { precision: 4, scale: 0, nullable: 'N' }),
    col('EMP', 'DEPTNO', 2, 'NUMBER', { precision: 2, scale: 0 }),
  ],
  constraints: [
    ...pk('DEPT', 'PK_DEPT', [['DEPTNO', 1]]),
    ...pk('EMP', 'PK_EMP', [['EMPNO', 1]]),
    ...pk('EMP', 'PK_EMP', [['EMPNO', 1]]),
    ...fk('EMP', 'FK_EMP_DEPT', {
      refTable: 'DEPT',
      columns: [['DEPTNO', 1, 'DEPTNO']],
    }),
    ...fk('EMP', 'FK_EMP_DEPT', {
      refTable: 'DEPT',
      columns: [['DEPTNO', 1, 'DEPTNO']],
    }),
  ],
  fetchedAt: 12,
});
assert.deepStrictEqual(duplicate.tables.find(t => t.name === 'EMP').primaryKey, ['EMPNO']);
assert.strictEqual(duplicate.relations.length, 1);
assert.deepStrictEqual(duplicate.relations[0].sourceColumns, ['DEPTNO']);

/* Warnings de seções que falharam são preservados. */
const withWarnings = buildSchemaDiagram({
  owner: 'SCOTT',
  tables: [],
  columns: [],
  constraints: [],
  warnings: ['Colunas: ORA-00942'],
  fetchedAt: 13,
});
assert.deepStrictEqual(withWarnings.warnings, ['Colunas: ORA-00942']);

/* ---------- readSchemaDiagram ---------- */

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

async function main() {
  const calls = [];
  const result = await readSchemaDiagram(async (sql, binds) => {
    calls.push({ sql, binds });
    if (/all_tab_cols/.test(sql)) throw new Error('ORA-00942');
    return { rows: [] };
  }, 'SCOTT', 11);
  assert.strictEqual(calls.length, 3);
  assert.ok(result.warnings.some(w => /Colunas: ORA-00942/.test(w)));
  assert.ok(!result.warnings.some(w => /Relações/.test(w)));
  assert.deepStrictEqual(calls.map(c => c.sql), [q.tables, q.columns, q.constraints]);
  assert.deepStrictEqual(calls.map(c => c.binds), [
    { owner: 'SCOTT' },
    { owner: 'SCOTT' },
    { owner: 'SCOTT' },
  ]);
  assert.strictEqual(result.owner, 'SCOTT');
  assert.strictEqual(result.fetchedAt, 11);
  assert.deepStrictEqual(result.tables, []);
  assert.deepStrictEqual(result.relations, []);

  /* Falha só nas constraints: mantém tabelas/colunas e avisa. */
  const partialCalls = [];
  const partial = await readSchemaDiagram(async (sql, binds) => {
    partialCalls.push({ sql, binds });
    if (/from all_tables t/.test(sql)) {
      return { rows: [{ TABLE_NAME: 'EMP', TABLE_COMMENT: null }] };
    }
    if (/all_tab_cols/.test(sql)) {
      return { rows: [col('EMP', 'EMPNO', 1, 'NUMBER', { precision: 4, scale: 0, nullable: 'N' })] };
    }
    throw new Error('ORA-01031');
  }, 'SCOTT', 12);
  assert.strictEqual(partialCalls.length, 3);
  assert.ok(partial.warnings.some(w => /Relações: ORA-01031/.test(w)));
  assert.deepStrictEqual(partial.tables.map(t => t.name), ['EMP']);
  assert.deepStrictEqual(partial.tables[0].columns.map(c => c.name), ['EMPNO']);
  assert.deepStrictEqual(partial.relations, []);

  /* Falha nas tabelas: relança sem tentar as demais consultas. */
  let tableCalls = 0;
  await assert.rejects(
    readSchemaDiagram(async () => {
      tableCalls++;
      throw new Error('ORA-00942');
    }, 'SCOTT', 13),
    /ORA-00942/,
  );
  assert.strictEqual(tableCalls, 1);

  /* Falha nas DUAS (colunas e constraints): warnings na ordem determinística
     (colunas antes de constraints — o allSettled processa na ordem de entrada). */
  const both = await readSchemaDiagram(async (sql) => {
    if (/all_tab_cols/.test(sql)) throw new Error('ORA-1');
    if (/all_constraints/.test(sql)) throw new Error('ORA-2');
    return { rows: [{ TABLE_NAME: 'EMP', TABLE_COMMENT: null }] };
  }, 'SCOTT', 14);
  assert.deepStrictEqual(both.warnings, ['Colunas: ORA-1', 'Relações: ORA-2']);
  assert.deepStrictEqual(both.tables.map(t => t.name), ['EMP']);
  assert.deepStrictEqual(both.tables[0].columns, []);
  assert.deepStrictEqual(both.relations, []);

  /* Colunas e constraints rodam em paralelo após as tabelas (concorrência real):
     uma coluna "lenta" não impede a consulta de constraints de iniciar. */
  let releaseColumns;
  const columnsGate = new Promise(resolve => { releaseColumns = resolve; });
  let constraintsStarted = false;
  const concurrent = readSchemaDiagram(async (sql) => {
    if (/all_tab_cols/.test(sql)) {
      await columnsGate; // colunas ficam pendentes até liberar
      return { rows: [] };
    }
    if (/all_constraints/.test(sql)) {
      constraintsStarted = true;
      return { rows: [] };
    }
    return { rows: [] }; // tables
  }, 'SCOTT', 21);
  await Promise.resolve();
  await Promise.resolve();
  assert.strictEqual(constraintsStarted, true, 'constraints deve iniciar em paralelo com colunas');
  releaseColumns();
  const concurrentResult = await concurrent;
  assert.deepStrictEqual(concurrentResult.warnings, []);

  console.log('schema-diagram: ok');
}
