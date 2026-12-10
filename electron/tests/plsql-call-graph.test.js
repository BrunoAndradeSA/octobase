'use strict';
/* Parser/modelo do call graph PL/SQL. Sem banco: fontes e dependências fake. */
const assert = require('assert');
const {
  parsePlsqlObject,
  buildCallRoot,
  buildCallExpansion,
  readCallGraph,
  readCallExpansion,
  CALL_SOURCE_SQL,
  CALL_DEPENDENCIES_SQL,
  MAX_CALL_NODES,
} = require('../../.tmp/plsqlcall/plsqlCallGraph/index.js');

const PACKAGE_SPEC = `CREATE OR REPLACE PACKAGE QC_CG_A AS
  PROCEDURE P1;
  FUNCTION F1 RETURN NUMBER;
  PROCEDURE G1;
END QC_CG_A;`;

const PACKAGE_BODY = `CREATE OR REPLACE PACKAGE BODY QC_CG_A AS
  PROCEDURE LOCAL_PROC(x IN OUT NOCOPY NUMBER) IS
    v NUMBER;
  BEGIN
    -- QC_CG_C.C1 em comentário não é chamada
    v := x + 1 + LENGTH(q'[QC_CG_C.C1]');
    DBMS_OUTPUT.PUT_LINE('local');
  END;
  PROCEDURE P1 AUTHID CURRENT_USER IS
  BEGIN
    QC_CG_B.B1;
    LOCAL_PROC(1);
    IF 1 = 1 THEN
      QC_CG_C.C1;
    END IF;
  END;
  FUNCTION F1 RETURN NUMBER DETERMINISTIC IS
    v NUMBER;
  BEGIN
    v := QC_CG_C.C1;
    RETURN v;
  END;
  PROCEDURE G1 IS
    v NUMBER;
    PROCEDURE INNER_G IS BEGIN NULL; END;
  BEGIN
    INNER_G;
    QC_CG_C.C1;
    DES.QC_CG_C.C1;
  END;
BEGIN
  LOCAL_PROC(0);
END QC_CG_A;`;

const parsed = parsePlsqlObject({
  owner: 'DES',
  name: 'QC_CG_A',
  type: 'PACKAGE',
  source: PACKAGE_SPEC,
  bodySource: PACKAGE_BODY,
});
assert.ok(parsed.package);
const members = [...parsed.package.spec, ...parsed.package.body];
assert.ok(members.some(m => m.name === 'P1'));
assert.ok(members.some(m => m.name === 'F1'));
assert.ok(members.some(m => m.name === 'LOCAL_PROC'));
const localProc = parsed.package.body.find(m => m.name === 'LOCAL_PROC');
assert.deepStrictEqual(localProc.params, [
  { name: 'x', type: 'NUMBER', mode: 'IN OUT' },
]);
const p1 = parsed.package.body.find(m => m.name === 'P1');
assert.ok(p1);
const p1calls = p1.calls.map(c => c.parts.join('.'));
assert.ok(p1calls.includes('QC_CG_B.B1'));
assert.ok(p1calls.includes('LOCAL_PROC'));
assert.ok(p1calls.includes('QC_CG_C.C1'));
const f1 = parsed.package.body.find(m => m.name === 'F1');
assert.strictEqual(f1.returnType, 'NUMBER');
assert.ok(f1.calls.some(c => c.parts.join('.') === 'QC_CG_C.C1'));
assert.ok(!f1.calls.some(c => c.parts.join('.') === 'LENGTH'));
const g1 = parsed.package.body.find(m => m.name === 'G1');
assert.ok(g1.calls.some(c => c.parts.join('.') === 'QC_CG_C.C1'));
assert.ok(g1.calls.some(c => c.parts.join('.') === 'DES.QC_CG_C.C1'));
assert.ok(parsed.package.initCalls.some(c => c.parts.join('.') === 'LOCAL_PROC'));

const deps = [
  { owner: 'DES', name: 'QC_CG_B', type: 'PACKAGE' },
  { owner: 'DES', name: 'QC_CG_C', type: 'PACKAGE' },
  { owner: 'SYS', name: 'STANDARD', type: 'PACKAGE' },
  { owner: 'SYS', name: 'DBMS_OUTPUT', type: 'PACKAGE' },
];
const graph = buildCallRoot(parsed, deps, 'DES', 1);
assert.strictEqual(graph.root.name, 'QC_CG_A');
assert.ok(graph.nodes.some(n => n.kind === 'PACKAGE' && n.name === 'QC_CG_A'));
const local = graph.nodes.find(n => n.name === 'LOCAL_PROC');
assert.ok(local);
assert.strictEqual(local.visibility, 'PRIVATE');
const p1Node = graph.nodes.find(n => n.name === 'P1');
assert.ok(p1Node);
assert.strictEqual(p1Node.visibility, 'PUBLIC');
assert.ok(graph.edges.some(e => e.source === p1Node.key && e.target === local.key && e.type === 'CALLS'));
assert.ok(graph.nodes.some(n => n.packageName === 'QC_CG_B' && n.name === 'B1'));
assert.ok(!graph.nodes.some(n =>
  (n.packageName ?? '').toUpperCase() === 'DBMS_OUTPUT' ||
  (n.name ?? '').toUpperCase() === 'DBMS_OUTPUT'));
assert.ok(graph.warnings.some(warning => /sistema/i.test(warning)));

const overloadParsed = parsePlsqlObject({
  owner: 'DES',
  name: 'QC_OV',
  type: 'PACKAGE',
  source: `CREATE OR REPLACE PACKAGE QC_OV AS PROCEDURE O; END;`,
  bodySource: `CREATE OR REPLACE PACKAGE BODY QC_OV AS
    PROCEDURE O(x NUMBER) IS BEGIN NULL; END;
    PROCEDURE O(x VARCHAR2) IS BEGIN NULL; END;
    END;`,
});
const overloadGraph = buildCallRoot(overloadParsed, [], 'DES', 9);
assert.strictEqual(
  overloadGraph.nodes.filter(node => node.name === 'O').length,
  1,
);
assert.ok(overloadGraph.warnings.some(warning => /Overload de QC_OV\.O/i.test(warning)));

const manyMembers = Array.from({ length: MAX_CALL_NODES + 10 }, (_, index) => ({
  name: `M${index}`,
  kind: 'PROCEDURE',
  visibility: 'PUBLIC',
  params: [],
  returnType: null,
  calls: [],
  dynamicSql: false,
}));
const cappedGraph = buildCallRoot({
  type: 'PACKAGE',
  owner: 'DES',
  name: 'QC_MANY',
  package: {
    owner: 'DES',
    name: 'QC_MANY',
    spec: manyMembers,
    body: [],
    initCalls: [],
    initDynamicSql: false,
    warnings: [],
  },
  warnings: [],
}, [], 'DES', 8);
assert.strictEqual(cappedGraph.nodes.length, MAX_CALL_NODES);
assert.strictEqual(cappedGraph.truncated, true);
assert.ok(cappedGraph.warnings.some(warning => /truncado/i.test(warning)));
assert.strictEqual(cappedGraph.edges.length, MAX_CALL_NODES - 1);

const expanded = buildCallExpansion(
  { owner: 'DES', packageName: 'QC_CG_B', name: 'B1', kind: 'ROUTINE' },
  parsePlsqlObject({
    owner: 'DES',
    name: 'QC_CG_B',
    type: 'PACKAGE',
    source: `CREATE OR REPLACE PACKAGE QC_CG_B AS
      PROCEDURE B1;
      PROCEDURE B2;
    END;`,
    bodySource: `CREATE OR REPLACE PACKAGE BODY QC_CG_B AS
      PROCEDURE B1 IS BEGIN QC_CG_C.C1; END;
      PROCEDURE B2 IS BEGIN QC_CG_C.C1; END;
      END;`,
  }),
  [{ owner: 'DES', name: 'QC_CG_C', type: 'PACKAGE' }],
  'DES',
  2,
);
assert.ok(expanded.nodes.some(n => n.kind === 'PACKAGE' && n.name === 'QC_CG_B'));
assert.ok(expanded.nodes.some(n => n.name === 'B1' && n.expanded));
assert.ok(expanded.nodes.some(n => n.packageName === 'QC_CG_C' && n.name === 'C1'));
assert.ok(!expanded.nodes.some(n => n.name === 'B2'), 'expansão focada não deve declarar irmãos');
assert.strictEqual(expanded.edges.filter(edge => edge.type === 'DECLARES').length, 1);
assert.ok(expanded.nodes.some(n => n.kind === 'PACKAGE' && n.name === 'QC_CG_B' && !n.expanded));

const standalone = parsePlsqlObject({
  owner: 'DES',
  name: 'QC_CG_F',
  type: 'FUNCTION',
  source: `CREATE OR REPLACE FUNCTION QC_CG_F RETURN NUMBER IS
    v NUMBER;
  BEGIN
    v := QC_CG_A.F1;
    RETURN v;
  END;`,
});
const standaloneGraph = buildCallRoot(standalone, [{ owner: 'DES', name: 'QC_CG_A', type: 'PACKAGE' }], 'DES', 3);
assert.ok(standaloneGraph.nodes.some(n => n.name === 'QC_CG_F' && n.kind === 'FUNCTION' && n.expanded));
assert.ok(standaloneGraph.nodes.some(n => n.packageName === 'QC_CG_A' && n.name === 'F1'));

assert.match(CALL_SOURCE_SQL, /from all_source/i);
assert.match(CALL_DEPENDENCIES_SQL, /from all_dependencies/i);

(async () => {
  const calls = [];
  const res = await readCallGraph(async (sql, binds) => {
    calls.push({ sql, binds });
    if (sql.includes('from all_source')) {
      return { rows: [
        { TYPE: 'PACKAGE', LINE: 1, TEXT: PACKAGE_SPEC },
        { TYPE: 'PACKAGE BODY', LINE: 1, TEXT: PACKAGE_BODY },
      ] };
    }
    return { rows: deps.map(d => ({
      REFERENCED_OWNER: d.owner,
      REFERENCED_NAME: d.name,
      REFERENCED_TYPE: d.type,
    })) };
  }, 'DES', 'QC_CG_A', 'PACKAGE', 4);
  assert.strictEqual(res.ok, true);
  assert.ok(res.graph.nodes.some(n => n.name === 'QC_CG_A'));
  assert.ok(calls.every(c => /from all_source|from all_dependencies/i.test(c.sql)));
  assert.ok(calls.every(c => !/select .* from qc_cg_a/i.test(c.sql)));

  const noDeps = await readCallGraph(async (sql) => {
    if (sql.includes('from all_source')) {
      return { rows: [
        { TYPE: 'PACKAGE', LINE: 1, TEXT: PACKAGE_SPEC },
        { TYPE: 'PACKAGE BODY', LINE: 1, TEXT: PACKAGE_BODY },
      ] };
    }
    throw new Error('ORA-00942');
  }, 'DES', 'QC_CG_A', 'PACKAGE', 6);
  assert.strictEqual(noDeps.ok, true);
  assert.ok(noDeps.graph.warnings.some(warning => /ALL_DEPENDENCIES indisponível/.test(warning)));
  assert.ok(noDeps.graph.nodes.length > 1);

  const exp = await readCallExpansion(async (sql) => {
    if (sql.includes('from all_source')) {
      return { rows: [
        { TYPE: 'PACKAGE', LINE: 1, TEXT: `CREATE OR REPLACE PACKAGE QC_CG_B AS PROCEDURE B1; END;` },
        { TYPE: 'PACKAGE BODY', LINE: 1, TEXT: `CREATE OR REPLACE PACKAGE BODY QC_CG_B AS PROCEDURE B1 IS BEGIN QC_CG_C.C1; END; END;` },
      ] };
    }
    return { rows: [{ REFERENCED_OWNER: 'DES', REFERENCED_NAME: 'QC_CG_C', REFERENCED_TYPE: 'PACKAGE' }] };
  }, { owner: 'DES', packageName: 'QC_CG_B', name: 'B1', kind: 'ROUTINE' }, 5);
  assert.strictEqual(exp.ok, true);
  assert.ok(exp.expansion.nodes.some(n => n.name === 'B1' && n.expanded));

  /* Cache de fonte parseada: expandir o mesmo package de novo não relê ALL_SOURCE. */
  let sourceReads = 0;
  const cachedQuery = async (sql) => {
    if (sql.includes('from all_source')) {
      sourceReads++;
      return { rows: [
        { TYPE: 'PACKAGE', LINE: 1, TEXT: `CREATE OR REPLACE PACKAGE QC_CG_B AS PROCEDURE B1; END;` },
        { TYPE: 'PACKAGE BODY', LINE: 1, TEXT: `CREATE OR REPLACE PACKAGE BODY QC_CG_B AS PROCEDURE B1 IS BEGIN QC_CG_C.C1; END; END;` },
      ] };
    }
    return { rows: [] };
  };
  const cachedTarget = { owner: 'DES', packageName: 'QC_CG_B', name: 'B1', kind: 'ROUTINE' };
  await readCallExpansion(cachedQuery, cachedTarget, 10, 'cache-key');
  await readCallExpansion(cachedQuery, cachedTarget, 11, 'cache-key');
  assert.strictEqual(sourceReads, 1, 'fonte deveria vir do cache na segunda expansão');

  console.log('plsql-call-graph: parser/modelo/leitura ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
