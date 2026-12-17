/** Testes dos helpers puros de `electron/objectCatalog.ts` usados pelo detalhe
 *  de objeto (Tabela/View/Sequence): rótulo de tipo, extração de tabelas do
 *  FROM/JOIN, colunas FK numéricas, info de colunas, seção de propriedades e
 *  START WITH. As funções testadas não tocam sessão Oracle.
 *  Rodar via: npm run test:object-catalog (compila em .tmp/objectcatalog). */
'use strict';
const assert = require('node:assert/strict');

const {
  columnTypeLabel,
  tablesIn,
  numericFkColumns,
  fkNumberFetcher,
  columnInfo,
  sectionError,
  quoteIdent,
  propertySection,
  startWithOf,
  CONSTRAINT_TYPE_LABEL,
  jobProperties,
  jobDdl,
} = require('../../.tmp/objectcatalog/electron/objectCatalog.js');

let passed = 0;

/* columnTypeLabel: NUMBER(precision,scale) e tamanhos de VARCHAR2/CHAR/RAW. */
{
  assert.strictEqual(columnTypeLabel({ dbType: { columnTypeName: 'NUMBER' }, precision: 10, scale: 2 }), 'NUMBER(10,2)');
  assert.strictEqual(columnTypeLabel({ dbType: { columnTypeName: 'NUMBER' }, precision: 10, scale: 0 }), 'NUMBER(10)');
  assert.strictEqual(columnTypeLabel({ dbType: { columnTypeName: 'NUMBER' } }), 'NUMBER');
  assert.strictEqual(columnTypeLabel({ dbType: { columnTypeName: 'VARCHAR2' }, byteSize: 60 }), 'VARCHAR2(60)');
  assert.strictEqual(columnTypeLabel({ dbType: { columnTypeName: 'TIMESTAMP' }, precision: 6 }), 'TIMESTAMP(6)');
  assert.strictEqual(columnTypeLabel({ dbType: { name: 'DATE' } }), 'DATE');
  assert.strictEqual(columnTypeLabel({}), 'UNKNOWN');
  passed++;
}

/* tablesIn: FROM/JOIN com owner opcional, aspas, dedupe e DUAL fora. */
{
  assert.deepStrictEqual(tablesIn('select * from EMP'), [{ table: 'EMP' }]);
  assert.deepStrictEqual(tablesIn('select * from HR.EMP e'), [{ owner: 'HR', table: 'EMP' }]);
  assert.deepStrictEqual(tablesIn('select a.* from A join B on a.id = b.id'), [
    { table: 'A' }, { table: 'B' },
  ]);
  assert.deepStrictEqual(tablesIn('select 1 from dual'), []);
  assert.deepStrictEqual(tablesIn('select * from "Quoted"'), [{ table: 'Quoted' }]);
  /* comma-join fica de fora de propósito (vírgula no select list vira falso positivo). */
  assert.deepStrictEqual(tablesIn('select * from a, b'), [{ table: 'A' }]);
  /* dedupe por owner.table. */
  assert.deepStrictEqual(tablesIn('select * from a join a on 1=1'), [{ table: 'A' }]);
  /* comentários e strings mascarados. */
  assert.deepStrictEqual(tablesIn('select * from t -- from ghost'), [{ table: 'T' }]);
  assert.deepStrictEqual(tablesIn("select * from t where x = 'from fake'"), [{ table: 'T' }]);
  passed++;
}

/* numericFkColumns: só colunas FK presentes e numéricas. */
{
  const meta = [
    { name: 'ID', dbType: { name: 'NUMBER' } },
    { name: 'NAME', dbType: { name: 'VARCHAR2' } },
  ];
  assert.deepStrictEqual(numericFkColumns(meta, ['ID', 'NAME', 'MISSING']), ['ID']);
  assert.deepStrictEqual(numericFkColumns([], ['ID']), []);
  passed++;
}

/* fkNumberFetcher: como numberFetchers, só para as colunas da lista. */
{
  const fetcher = fkNumberFetcher(['ID']);
  assert.ok(fetcher({ name: 'ID', dbType: { name: 'NUMBER' } }));
  assert.strictEqual(fetcher({ name: 'NAME', dbType: { name: 'NUMBER' } }), undefined);
  assert.strictEqual(fetcher({ name: 'ID', dbType: { name: 'VARCHAR2' } }), undefined);
  assert.strictEqual(fkNumberFetcher([]), undefined);
  passed++;
}

/* columnInfo: junta nome, rótulo de tipo, pk/fk e nullable. */
{
  const info = columnInfo(
    [
      { name: 'ID', dbType: { name: 'NUMBER' }, nullable: true },
      { name: 'NAME', dbType: { name: 'VARCHAR2' }, byteSize: 20 },
    ],
    [{ table: 'T' }],
    new Map(),
    'SCHEMA',
    null,
  );
  assert.strictEqual(info.length, 2);
  assert.strictEqual(info[0].name, 'ID');
  assert.strictEqual(info[0].type, 'NUMBER');
  assert.strictEqual(info[0].nullable, true);
  assert.strictEqual(typeof info[0].pk, 'boolean');
  assert.strictEqual(typeof info[0].fk, 'boolean');
  assert.strictEqual(info[1].type, 'VARCHAR2(20)');
  assert.strictEqual(info[1].nullable, false);
  passed++;
}

/* sectionError/quoteIdent/propertySection/startWithOf. */
{
  assert.strictEqual(sectionError(new Error('boom')), 'boom');
  assert.strictEqual(sectionError('boom'), 'boom');

  assert.strictEqual(quoteIdent('a'), '"a"');
  assert.strictEqual(quoteIdent('a"b'), '"a""b"');

  assert.deepStrictEqual(propertySection([['X', 'v1'], ['Y', null], ['Z', '']]), {
    columns: ['Propriedade', 'Valor'],
    rows: [
      { Propriedade: 'X', Valor: 'v1' },
      { Propriedade: 'Y', Valor: null },
      { Propriedade: 'Z', Valor: null },
    ],
  });

  assert.strictEqual(startWithOf('CREATE SEQUENCE s START WITH 100 INCREMENT BY 1'), '100');
  assert.strictEqual(startWithOf('CREATE SEQUENCE s START WITH -5'), '-5');
  assert.strictEqual(startWithOf('CREATE SEQUENCE s INCREMENT BY 1'), null);
  passed++;
}

/* Rótulos de constraint (vocabulário do dicionário ALL_CONSTRAINTS). */
{
  assert.strictEqual(CONSTRAINT_TYPE_LABEL.P, 'PRIMARY KEY');
  assert.strictEqual(CONSTRAINT_TYPE_LABEL.R, 'FOREIGN KEY');
  assert.strictEqual(CONSTRAINT_TYPE_LABEL.C, 'CHECK');
  assert.strictEqual(CONSTRAINT_TYPE_LABEL.U, 'UNIQUE');
  passed++;
}

/* Job scheduler: propriedades via USER_SCHEDULER_JOBS e DDL via GET_DDL('PROCOBJ'). */
(async () => {
  {
    const calls = [];
    const session = {
      conn: {
        async execute(sql, binds) {
          calls.push({ sql, binds });
          if (/user_scheduler_jobs/.test(sql)) {
            return { rows: [{ JOB_NAME: 'J1', ENABLED: 'TRUE', STATE: 'SCHEDULED' }] };
          }
          return { rows: [] };
        },
      },
    };
    const section = await jobProperties(session, 'APP', 'J1');
    assert.deepStrictEqual(section.columns, ['Propriedade', 'Valor']);
    const byProp = new Map(section.rows.map(row => [row.Propriedade, row.Valor]));
    assert.strictEqual(byProp.get('Nome'), 'J1');
    assert.strictEqual(byProp.get('Estado'), 'habilitado · SCHEDULED');
    assert.strictEqual(section.error, undefined);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].binds.name, 'J1');
    passed++;
  }

  /* Job legado: fallback numérico para USER_JOBS com bind numérico. */
  {
    const calls = [];
    const session = {
      conn: {
        async execute(sql, binds) {
          calls.push({ sql, binds });
          if (/user_scheduler_jobs/.test(sql)) return { rows: [] };
          if (/user_jobs/.test(sql)) {
            return {
              rows: [{ JOB: '42', WHAT: 'pkg.run;', INTERVAL: 'sysdate + 1', BROKEN: 'Y' }],
            };
          }
          return { rows: [] };
        },
      },
    };
    const section = await jobProperties(session, 'APP', '42');
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(calls[1].binds.job, 42);
    const byProp = new Map(section.rows.map(row => [row.Propriedade, row.Valor]));
    assert.strictEqual(byProp.get('Estado'), 'quebrado');
    assert.strictEqual(byProp.get('Script'), 'pkg.run;');
    passed++;
  }

  /* Nome não numérico inexistente: erro claro sem tentar USER_JOBS. */
  {
    const calls = [];
    const session = {
      conn: {
        async execute(sql, binds) {
          calls.push({ sql, binds });
          return { rows: [] };
        },
      },
    };
    const section = await jobProperties(session, 'APP', 'NO_SUCH');
    assert.match(section.error, /não encontrado/i);
    assert.strictEqual(calls.length, 1);
    passed++;
  }

  /* Falha de dicionário vira seção de erro, nunca exceção. */
  {
    const session = {
      conn: {
        async execute() {
          throw new Error('ORA-00942');
        },
      },
    };
    const section = await jobProperties(session, 'APP', 'X');
    assert.match(section.error, /ORA-00942/);
    const ddl = await jobDdl(session, 'APP', 'X');
    assert.match(ddl.error, /ORA-00942/);
    assert.strictEqual(ddl.text, '');
    passed++;
  }

  /* DDL do scheduler usa DBMS_METADATA com tipo PROCOBJ. */
  {
    const calls = [];
    const session = {
      conn: {
        async execute(sql, binds) {
          calls.push({ sql, binds });
          if (/user_scheduler_jobs/.test(sql)) return { rows: [{ JOB_NAME: 'J1' }] };
          if (/dbms_metadata\.get_ddl/.test(sql)) return { rows: [{ DDL: 'BEGIN NULL; END;' }] };
          return { rows: [] };
        },
      },
    };
    const ddl = await jobDdl(session, 'APP', 'J1');
    assert.strictEqual(ddl.text, 'BEGIN NULL; END;');
    assert.strictEqual(calls[1].binds.ty, 'PROCOBJ');
    assert.strictEqual(calls[1].binds.o, 'APP');
    passed++;
  }

  /* DDL do legado reconstruído a partir de USER_JOBS. */
  {
    const calls = [];
    const session = {
      conn: {
        async execute(sql, binds) {
          calls.push({ sql, binds });
          if (/user_scheduler_jobs/.test(sql)) return { rows: [] };
          if (/user_jobs/.test(sql)) {
            return {
              rows: [
                {
                  JOB: '42',
                  WHAT: 'pkg.run;',
                  INTERVAL: 'sysdate + 1',
                  NEXT_DATE: '2026-12-18 03:00:00',
                },
              ],
            };
          }
          return { rows: [] };
        },
      },
    };
    const ddl = await jobDdl(session, 'APP', '42');
    assert.ok(
      ddl.text.includes(
        "dbms_job.isubmit(42, 'pkg.run;', to_date('2026-12-18 03:00:00', 'YYYY-MM-DD HH24:MI:SS'), 'sysdate + 1');",
      ),
    );
    passed++;
  }

  console.log(`object-catalog: ${passed} passed`);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
