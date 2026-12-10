'use strict';
/* Tokenizer/parser do Modelo de joins de views. Sem banco: entradas SQL e
   expectativas de nós/arestas; a leitura Oracle é testada com executor fake. */
const assert = require('assert');
const {
  tokenize,
} = require('../../.tmp/viewjoin/viewJoinGraph/index.js');

function values(sql) {
  return tokenize(sql)
    .filter(token => token.type !== 'comment')
    .map(token => token.value);
}

assert.deepStrictEqual(values('select a, b from t'), [
  'select', 'a', ',', 'b', 'from', 't',
]);

assert.deepStrictEqual(values(`select q'[from join where]' from dual`), [
  'select', 'from join where', 'from', 'dual',
]);

assert.deepStrictEqual(values(`select q'{it''s}' from dual`), [
  'select', "it''s", 'from', 'dual',
]);

assert.deepStrictEqual(values(`select nq'<a b>' from dual`), [
  'select', 'a b', 'from', 'dual',
]);

assert.deepStrictEqual(values(`select q'!a!' , c from dual`), [
  'select', 'a', ',', 'c', 'from', 'dual',
]);

assert.deepStrictEqual(values(`select "Mixed Case" from t`), [
  'select', 'Mixed Case', 'from', 't',
]);

assert.deepStrictEqual(values(`select 'it''s' from t`), [
  'select', "it's", 'from', 't',
]);

assert.deepStrictEqual(values('select a.id = b.id(+) from t a, t b'), [
  'select', 'a', '.', 'id', '=', 'b', '.', 'id', '(+)', 'from', 't', 'a', ',', 't', 'b',
]);

assert.deepStrictEqual(values('select :name, :"X" from dual'), [
  'select', ':name', ',', ':"X"', 'from', 'dual',
]);

assert.deepStrictEqual(values('-- c\nselect /*+ hint */ 1 from dual'), [
  'select', '1', 'from', 'dual',
]);

assert.deepStrictEqual(values('select 0x1F, 1.5e-3 from dual'), [
  'select', '0x1F', ',', '1.5e-3', 'from', 'dual',
]);

/* Comentário fica disponível para quem quiser spans; o parser o filtra. */
const withComments = tokenize('select -- c\n1 from dual');
assert.ok(withComments.some(token => token.type === 'comment' && token.value.includes('-- c')));

/* `(+)` é um operador único; `( + )` com espaços são tokens separados. */
assert.deepStrictEqual(values('select ( + ) from dual'), [
  'select', '(', '+', ')', 'from', 'dual',
]);

console.log('view-join-graph: tokenizer ok');

/* ------------------------- parser core ------------------------- */
const { parseJoinGraph } = require('../../.tmp/viewjoin/viewJoinGraph/index.js');

function nodeByName(graph, name) {
  return graph.nodes.find(n => n.name.toUpperCase() === name.toUpperCase());
}

{
  const g = parseJoinGraph('select * from emp e join dept d on e.deptno = d.deptno');
  assert.deepStrictEqual(g.nodes.map(n => [n.name, n.alias, n.order]), [['emp', 'e', 1], ['dept', 'd', 2]]);
  assert.strictEqual(g.edges.length, 1);
  assert.strictEqual(g.edges[0].joinType, 'INNER');
  assert.match(g.edges[0].condition, /e\.deptno\s*=\s*d\.deptno/);
  assert.strictEqual(g.edges[0].implicit, false);
}

{
  const g = parseJoinGraph('select * from a left join b on a.id = b.id');
  assert.strictEqual(g.edges[0].joinType, 'LEFT');
}
{
  const g = parseJoinGraph('select * from a right outer join b on a.id = b.id');
  assert.strictEqual(g.edges[0].joinType, 'RIGHT');
}
{
  const g = parseJoinGraph('select * from a full outer join b on a.id = b.id');
  assert.strictEqual(g.edges[0].joinType, 'FULL');
}
{
  const g = parseJoinGraph('select * from a cross join b');
  assert.strictEqual(g.edges[0].joinType, 'CROSS');
  assert.strictEqual(g.edges[0].condition, null);
}
{
  const g = parseJoinGraph('select * from a join b using (id)');
  assert.strictEqual(g.edges[0].joinType, 'USING');
  assert.match(g.edges[0].condition, /USING \(id\)/);
}
{
  const g = parseJoinGraph('select * from a natural join b');
  assert.strictEqual(g.edges[0].joinType, 'NATURAL');
}
{
  const g = parseJoinGraph('select * from a, b where a.id = b.id');
  assert.strictEqual(g.edges.length, 1);
  assert.strictEqual(g.edges[0].joinType, 'WHERE');
  assert.strictEqual(g.edges[0].implicit, true);
  assert.match(g.edges[0].condition, /a\.id\s*=\s*b\.id/);
}
{
  const g = parseJoinGraph('select * from a, b');
  assert.strictEqual(g.edges.length, 1);
  assert.strictEqual(g.edges[0].joinType, 'CROSS');
}
{
  const g = parseJoinGraph('select * from emp e1 join emp e2 on e1.mgr = e2.empno');
  assert.strictEqual(g.nodes.length, 2);
  assert.notStrictEqual(g.nodes[0].key, g.nodes[1].key);
  assert.strictEqual(g.edges.length, 1);
}
{
  const g = parseJoinGraph('select * from a join b on a.id = b.id and a.status = b.status');
  assert.strictEqual(g.edges.length, 1);
  assert.match(g.edges[0].condition, /a\.id\s*=\s*b\.id/);
  assert.match(g.edges[0].condition, /a\.status\s*=\s*b\.status/);
}
{
  const g = parseJoinGraph('select * from a, b where a.id = b.id(+)');
  assert.strictEqual(g.edges.length, 1);
  assert.strictEqual(g.edges[0].joinType, 'LEFT');
  assert.strictEqual(g.edges[0].outer, true);
}
{
  const g = parseJoinGraph('select * from hr.emp e');
  assert.strictEqual(g.nodes[0].owner, 'hr');
  assert.strictEqual(g.nodes[0].name, 'emp');
}
{
  const g = parseJoinGraph('select * from t "Mixed Alias"');
  assert.strictEqual(g.nodes[0].alias, 'Mixed Alias');
}
{
  const g = parseJoinGraph('select * from a join b on a.id = b.id join c on c.id = b.id');
  assert.strictEqual(g.edges.length, 2);
  assert.deepStrictEqual(g.edges.map(e => e.joinType), ['INNER', 'INNER']);
}

console.log('view-join-graph: parser core ok');

/* ------------------------- parser avançado ------------------------- */
{
  const g = parseJoinGraph(`
    with x as (select * from a join b on a.id = b.id)
    select * from x join c on c.id = x.id
  `);
  assert.ok(g.nodes.some(n => n.kind === 'CTE' && n.name === 'x'));
  assert.ok(g.nodes.some(n => n.name === 'a'));
  assert.ok(g.nodes.some(n => n.name === 'b'));
  assert.ok(g.nodes.some(n => n.name === 'c'));
  assert.strictEqual(g.edges.length, 2);
  assert.ok(g.edges.every(e => e.joinType !== 'CONTAINS'));
}
{
  const g = parseJoinGraph(`
    with x (n) as (
      select 1 n from dual
      union all
      select n + 1 from x where n < 3
    )
    select * from x
  `);
  assert.ok(g.nodes.some(n => n.kind === 'CTE' && n.name === 'x'));
  assert.ok(g.nodes.some(n => n.name === 'dual'));
  assert.ok(Array.isArray(g.warnings));
}
{
  const g = parseJoinGraph('select * from (select * from a join b on a.id = b.id) s');
  assert.ok(g.nodes.some(n => n.kind === 'SUBQUERY' && n.name === 's'));
  assert.ok(g.nodes.some(n => n.name === 'a'));
  assert.ok(g.nodes.some(n => n.name === 'b'));
  assert.strictEqual(g.edges.length, 1);
}
{
  const g = parseJoinGraph('select * from a union all select * from b');
  assert.deepStrictEqual(g.nodes.map(n => n.name).sort(), ['a', 'b']);
  assert.strictEqual(g.edges.length, 0);
}
{
  const g = parseJoinGraph('select * from a minus select * from b');
  assert.deepStrictEqual(g.nodes.map(n => n.name).sort(), ['a', 'b']);
}
{
  const g = parseJoinGraph('select * from t pivot (sum(x) for y in (1, 2)) p');
  assert.strictEqual(g.nodes.length, 1);
  assert.match(g.warnings.join(' '), /PIVOT/i);
}
{
  const g = parseJoinGraph('select * from t start with id = 1 connect by prior id = parent_id');
  assert.strictEqual(g.nodes.length, 1);
  assert.match(g.warnings.join(' '), /CONNECT BY|hierárquico/i);
}
{
  const g = parseJoinGraph('select * from a cross apply (select * from b where b.id = a.id) x');
  assert.ok(g.nodes.some(n => n.kind === 'SUBQUERY' && n.name === 'x'));
  /* A correlação b.id = a.id dentro do APPLY também é uma aresta. */
  assert.strictEqual(g.edges.length, 2);
  assert.ok(g.edges.some(e => e.joinType === 'CROSS'));
  assert.ok(g.edges.some(e => e.joinType === 'WHERE'));
}
{
  const g = parseJoinGraph('select * from table(qc_fn(1)) f');
  assert.strictEqual(g.nodes.length, 1);
  assert.strictEqual(g.nodes[0].kind, 'FUNCTION');
  assert.strictEqual(g.nodes[0].alias, 'f');
}
{
  const g = parseJoinGraph(`select * from xmltable('/a' passing x columns id number path 'id') x`);
  assert.strictEqual(g.nodes.length, 1);
  assert.strictEqual(g.nodes[0].kind, 'DERIVED');
}
{
  const g = parseJoinGraph(`
    with function f(x number) return number is
    begin
      return x + 1;
    end;
    select * from a join b on a.id = b.id
  `);
  assert.strictEqual(g.nodes.length, 2);
  assert.strictEqual(g.edges.length, 1);
}
{
  const g = parseJoinGraph('create or replace force view v as select * from a join b on a.id = b.id');
  assert.strictEqual(g.nodes.length, 2);
  assert.strictEqual(g.edges.length, 1);
}
{
  const g = parseJoinGraph(`select q'[from join where]' from a join b on a.id = b.id`);
  assert.deepStrictEqual(g.nodes.map(n => n.name).sort(), ['a', 'b']);
  assert.strictEqual(g.edges.length, 1);
}
{
  const g = parseJoinGraph('select (select max(x) from b) m from a');
  assert.deepStrictEqual(g.nodes.map(n => n.name), ['a']);
  assert.match(g.warnings.join(' '), /subquer|escalar/i);
}
{
  const g = parseJoinGraph('select * from a model dimension by (id) measures (x)');
  assert.strictEqual(g.nodes.length, 1);
  assert.match(g.warnings.join(' '), /MODEL/i);
}
{
  const g = parseJoinGraph('select * from t where id in (select id from u) order by id fetch first 10 rows only');
  assert.ok(g.nodes.some(n => n.name === 't'));
  assert.ok(g.nodes.every(n => n.name !== 'u'));
}
{
  const g = parseJoinGraph('select * from t group by x having count(*) > 1');
  assert.strictEqual(g.nodes.length, 1);
  assert.strictEqual(g.nodes[0].alias, null);
}
{
  const g1 = parseJoinGraph('select * from a join b on a.id = b.id');
  const g2 = parseJoinGraph('select * from a join b on a.id = b.id');
  assert.deepStrictEqual(g1, g2);
}

console.log('view-join-graph: parser avançado ok');

{
  const g = parseJoinGraph('select * from t unpivot (x for y in (a, b)) p');
  assert.strictEqual(g.nodes.length, 1);
  assert.match(g.warnings.join(' '), /UNPIVOT/i);
}
{
  const g = parseJoinGraph(`select * from json_table('{"a":1}', '$' columns (a number path '$.a')) j`);
  assert.strictEqual(g.nodes.length, 1);
  assert.strictEqual(g.nodes[0].kind, 'DERIVED');
}
{
  const g = parseJoinGraph(`select * from t match_recognize (partition by id order by x measures 1 as m pattern (a+)) mr`);
  assert.strictEqual(g.nodes.length, 1);
  assert.match(g.warnings.join(' '), /MATCH_RECOGNIZE/i);
}
{
  const g = parseJoinGraph('select * from t with read only');
  assert.strictEqual(g.nodes.length, 1);
}
{
  const g = parseJoinGraph('select * from a where exists (select 1 from b where b.id = a.id)');
  assert.deepStrictEqual(g.nodes.map(n => n.name), ['a']);
}
{
  const sql = `select * from ${'('.repeat(70)}t${')'.repeat(70)}`;
  const g = parseJoinGraph(sql);
  assert.match(g.warnings.join(' '), /profundidade/i);
}
{
  const g = parseJoinGraph('/*+ hint */ select -- c\n * from a /* x */ join b on a.id = b.id');
  assert.deepStrictEqual(g.nodes.map(n => n.name).sort(), ['a', 'b']);
  assert.strictEqual(g.edges.length, 1);
}

console.log('view-join-graph: parser extra ok');

/* ------------------------- modelo/fallback ------------------------- */
const { buildViewJoinGraph, fallbackViewJoinGraph } = require('../../.tmp/viewjoin/viewJoinGraph/index.js');

{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a join v on a.id = v.id',
    dependencies: [
      { owner: 'DES', name: 'A', type: 'TABLE' },
      { owner: 'DES', name: 'V', type: 'VIEW' },
    ],
    fetchedAt: 1,
  });
  assert.strictEqual(g.parsed, true);
  assert.strictEqual(g.textLength, 37);
  const v = g.nodes.find(n => n.name.toUpperCase() === 'V');
  assert.strictEqual(v.kind, 'VIEW');
  assert.deepStrictEqual(v.link, { owner: 'DES', name: 'V' });
  assert.match(g.edges[0].label, /INNER JOIN · a\.id = v\.id/);
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from s join m on s.id = m.id join t on t.id = m.id',
    dependencies: [
      { owner: 'DES', name: 'S', type: 'SYNONYM' },
      { owner: 'DES', name: 'M', type: 'MATERIALIZED VIEW' },
      { owner: 'DES', name: 'T', type: 'TABLE' },
    ],
    fetchedAt: 1,
  });
  const s = g.nodes.find(n => n.name.toUpperCase() === 'S');
  const m = g.nodes.find(n => n.name.toUpperCase() === 'M');
  assert.strictEqual(s.kind, 'SYNONYM');
  assert.strictEqual(s.link, null);
  assert.strictEqual(s.linkReason, 'SYNONYM');
  assert.strictEqual(m.kind, 'MATERIALIZED VIEW');
  assert.strictEqual(m.linkReason, 'MATERIALIZED VIEW');
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from emp e',
    dependencies: [{ owner: 'HR', name: 'EMP', type: 'TABLE' }],
    fetchedAt: 1,
  });
  assert.strictEqual(g.nodes[0].owner, 'HR');
  assert.strictEqual(g.nodes[0].label, 'emp e');
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from emp',
    dependencies: [],
    fetchedAt: 1,
  });
  assert.strictEqual(g.nodes[0].owner, 'DES');
  assert.strictEqual(g.nodes[0].kind, 'TABLE');
  assert.match(g.warnings.join(' '), /dependência|owner/i);
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from table(fn(1)) f',
    dependencies: [{ owner: 'DES', name: 'FN', type: 'FUNCTION' }],
    fetchedAt: 1,
  });
  assert.strictEqual(g.nodes.length, 1);
  assert.strictEqual(g.nodes[0].kind, 'FUNCTION');
  assert.strictEqual(g.nodes[0].link, null);
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a join b on a.id = b.id',
    dependencies: [
      { owner: 'DES', name: 'A', type: 'TABLE' },
      { owner: 'DES', name: 'B', type: 'TABLE' },
    ],
    fetchedAt: 1,
  });
  assert.strictEqual(g.edges[0].label, 'INNER JOIN · a.id = b.id');
  assert.strictEqual(g.edges[0].implicit, false);
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a, b where a.id = b.id',
    dependencies: [
      { owner: 'DES', name: 'A', type: 'TABLE' },
      { owner: 'DES', name: 'B', type: 'TABLE' },
    ],
    fetchedAt: 1,
  });
  assert.strictEqual(g.edges[0].label, 'WHERE · a.id = b.id');
  assert.strictEqual(g.edges[0].implicit, true);
}
{
  const g = fallbackViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    dependencies: [
      { owner: 'DES', name: 'Z', type: 'VIEW' },
      { owner: 'DES', name: 'A', type: 'TABLE' },
      { owner: 'DES', name: 'F', type: 'FUNCTION' },
    ],
    fetchedAt: 1,
    warning: 'Não foi possível interpretar.',
  });
  assert.strictEqual(g.parsed, false);
  assert.deepStrictEqual(g.nodes.map(n => n.name), ['A', 'Z']);
  assert.strictEqual(g.edges.length, 0);
  assert.ok(g.nodes.find(n => n.name === 'Z').link);
  assert.match(g.warnings.join(' '), /interpretar/i);
}
{
  const g = fallbackViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    dependencies: [],
    fetchedAt: 1,
  });
  assert.deepStrictEqual(g.nodes, []);
  assert.strictEqual(g.parsed, false);
}
{
  const deps = Array.from({ length: 350 }, (_, i) => ({
    owner: 'DES', name: `T${String(i).padStart(3, '0')}`, type: 'TABLE',
  }));
  const g = fallbackViewJoinGraph({ view: { owner: 'DES', name: 'V' }, dependencies: deps, fetchedAt: 1 });
  assert.strictEqual(g.nodes.length, 300);
  assert.strictEqual(g.truncated, true);
  assert.match(g.warnings.join(' '), /truncad|limitad/i);
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a join b on a.id = b.id',
    dependencies: [],
    fetchedAt: 1,
    limits: { maxText: 10 },
  });
  assert.strictEqual(g.truncated, true);
  assert.match(g.warnings.join(' '), /truncad/i);
}
{
  const input = {
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a join b on a.id = b.id',
    dependencies: [
      { owner: 'DES', name: 'A', type: 'TABLE' },
      { owner: 'DES', name: 'B', type: 'TABLE' },
    ],
    fetchedAt: 7,
  };
  assert.deepStrictEqual(buildViewJoinGraph(input), buildViewJoinGraph(input));
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a cross join b',
    dependencies: [],
    fetchedAt: 1,
  });
  assert.strictEqual(g.edges[0].label, 'CROSS JOIN');
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a join b using (id)',
    dependencies: [],
    fetchedAt: 1,
  });
  assert.strictEqual(g.edges[0].label, 'USING (id)');
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select * from a natural join b',
    dependencies: [],
    fetchedAt: 1,
  });
  assert.strictEqual(g.edges[0].label, 'NATURAL JOIN');
}

console.log('view-join-graph: modelo ok');

/* ------------------------- leitura Oracle (fake) ------------------------- */
const { readViewJoinGraph, VIEW_TEXT_SQL, VIEW_DEPENDENCIES_SQL, VIEW_MVIEWS_SQL, VIEW_ACCESSIBLE_SQL } = require('../../.tmp/viewjoin/viewJoinGraph/index.js');

(async () => {
  assert.match(VIEW_TEXT_SQL, /from all_views/i);
  assert.match(VIEW_TEXT_SQL, /owner = :owner/);
  assert.match(VIEW_TEXT_SQL, /view_name = :name/);
  assert.match(VIEW_DEPENDENCIES_SQL, /from all_dependencies/i);
  assert.match(VIEW_DEPENDENCIES_SQL, /referenced_type in/i);
  assert.match(VIEW_DEPENDENCIES_SQL, /PACKAGE/);
  assert.match(VIEW_MVIEWS_SQL, /from all_mviews/i);
  assert.match(VIEW_MVIEWS_SQL, /mview_name/);
  assert.match(VIEW_ACCESSIBLE_SQL, /from all_views/i);
  assert.match(VIEW_ACCESSIBLE_SQL, /view_name/);

  {
    const calls = [];
    const res = await readViewJoinGraph(async (sql, binds) => {
      calls.push({ sql, binds });
      if (/from all_views/i.test(sql)) {
        return { rows: [{ TEXT: 'select * from a join v on a.id = v.id' }] };
      }
      return { rows: [{ REFERENCED_OWNER: 'DES', REFERENCED_NAME: 'V', REFERENCED_TYPE: 'VIEW' }] };
    }, 'DES', 'V', 11);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.graph.parsed, true);
    assert.strictEqual(res.graph.fetchedAt, 11);
    assert.strictEqual(calls.length, 4);
    assert.deepStrictEqual(calls[0].binds, { owner: 'DES', name: 'V' });
    assert.ok(calls.some(c => /from all_views/i.test(c.sql)));
    assert.ok(calls.some(c => /from all_dependencies/i.test(c.sql)));
    assert.ok(calls.some(c => /from all_mviews/i.test(c.sql)));
    assert.ok(calls.some(c => /select owner, view_name/i.test(c.sql)));
    assert.ok(calls.every(c => !/from\s+v\b/i.test(c.sql)));
  }

  {
    const res = await readViewJoinGraph(async (sql) => {
      if (/from all_views/i.test(sql)) return { rows: [] };
      return { rows: [{ REFERENCED_OWNER: 'DES', REFERENCED_NAME: 'A', REFERENCED_TYPE: 'TABLE' }] };
    }, 'DES', 'V', 1);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.graph.parsed, false);
    assert.deepStrictEqual(res.graph.nodes.map(n => n.name), ['A']);
    assert.match(res.graph.warnings.join(' '), /ALL_VIEWS|dependências/i);
  }

  {
    const res = await readViewJoinGraph(async () => ({ rows: [] }), 'DES', 'V', 1);
    assert.strictEqual(res.ok, false);
    assert.match(res.error, /ALL_VIEWS|defini/i);
  }

  {
    const res = await readViewJoinGraph(async (sql) => {
      if (/from all_views/i.test(sql)) throw new Error('boom text');
      return { rows: [{ REFERENCED_OWNER: 'DES', REFERENCED_NAME: 'A', REFERENCED_TYPE: 'TABLE' }] };
    }, 'DES', 'V', 1);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.graph.parsed, false);
    assert.match(res.graph.warnings.join(' '), /ALL_VIEWS|boom/i);
  }

  {
    const res = await readViewJoinGraph(async (sql) => {
      if (/from all_views/i.test(sql)) return { rows: [{ text: 'select * from a' }] };
      throw new Error('boom deps');
    }, 'DES', 'V', 1);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.graph.parsed, true);
    assert.match(res.graph.warnings.join(' '), /depend|boom/i);
  }

  {
    const res = await readViewJoinGraph(async (sql) => {
      if (/from all_views/i.test(sql)) return { rows: [{ TEXT: null }] };
      throw new Error('boom deps');
    }, 'DES', 'V', 1);
    assert.strictEqual(res.ok, false);
  }

  {
    const res = await readViewJoinGraph(async (sql) => {
      if (/from all_views/i.test(sql)) return { rows: [{ TEXT: 'select * from mv' }] };
      if (/from all_mviews/i.test(sql)) return { rows: [{ OWNER: 'DES', MVIEW_NAME: 'MV' }] };
      return { rows: [{ REFERENCED_OWNER: 'DES', REFERENCED_NAME: 'MV', REFERENCED_TYPE: 'TABLE' }] };
    }, 'DES', 'V', 1);
    assert.strictEqual(res.ok, true);
    const mv = res.graph.nodes.find(n => n.name.toUpperCase() === 'MV');
    assert.ok(mv);
    assert.strictEqual(mv.kind, 'MATERIALIZED VIEW');
    assert.strictEqual(mv.link, null);
  }

  console.log('view-join-graph: leitura ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

/* ------------------------- regressões da revisão ------------------------- */
{
  const g = parseJoinGraph(`
    with function f(x number) return number is
      v number;
    begin
      v := 0;
      select max(id) into v from src;
      return v + x;
    end;
    select * from a join b on a.id = b.id
  `);
  assert.ok(g.nodes.some(n => n.name === 'a'), 'a perdido');
  assert.ok(g.nodes.some(n => n.name === 'b'), 'b perdido');
  assert.ok(!g.nodes.some(n => n.name === 'src'), 'SELECT interno virou consulta principal');
  assert.strictEqual(g.edges.length, 1);
}
{
  const g = parseJoinGraph(`
    with function f(x number) return number is
      v number;
    begin
      if x > 0 then
        select max(id) into v from src;
      end if;
      for i in 1..3 loop
        v := v + i;
      end loop;
      return v;
    end;
    select * from a join b on a.id = b.id
  `);
  assert.ok(g.nodes.some(n => n.name === 'a'));
  assert.ok(!g.nodes.some(n => n.name === 'src'));
}
{
  const g = parseJoinGraph(`
    with x as (select * from t)
    select * from x a join x b on a.id = b.id
  `);
  const cteNodes = g.nodes.filter(n => n.kind === 'CTE');
  assert.ok(cteNodes.some(n => n.alias === 'a'), 'alias a da CTE ausente');
  assert.ok(cteNodes.some(n => n.alias === 'b'), 'alias b da CTE ausente');
  assert.strictEqual(g.edges.length, 1, 'self-join da CTE perdeu a aresta');
}
{
  const g = parseJoinGraph('select * from a, c where exists (select 1 from b where a.id = c.id)');
  assert.ok(g.nodes.some(n => n.name === 'a'));
  assert.ok(g.nodes.some(n => n.name === 'c'));
  assert.ok(
    !g.edges.some(e => e.joinType === 'WHERE'),
    'predicado dentro de EXISTS virou aresta WHERE',
  );
}
{
  const g = parseJoinGraph('select * from a, b where a.id = b.id or a.x = b.x');
  assert.strictEqual(g.edges.length, 1);
  assert.match(g.edges[0].condition, /OR/i);
  assert.doesNotMatch(g.edges[0].condition, / AND /i);
}
{
  const g = parseJoinGraph(`
    select * from t p pivot (sum(x) for y in (1)) pv
      join u on pv.id = u.id
  `);
  assert.ok(g.nodes.some(n => n.name === 't'));
  assert.ok(g.nodes.some(n => n.name === 'u'), 'join depois do PIVOT perdido');
  assert.strictEqual(g.edges.length, 1);
  assert.match(g.warnings.join(' '), /PIVOT/i);
}
{
  const g = parseJoinGraph(`
    select * from t p unpivot (val for col in (x, y)) pv
      join u on pv.id = u.id
  `);
  assert.ok(g.nodes.some(n => n.name === 'u'));
  assert.strictEqual(g.edges.length, 1);
  assert.match(g.warnings.join(' '), /UNPIVOT/i);
}
{
  const g = parseJoinGraph('select * from a, b where a.id = b.id(+)');
  assert.strictEqual(g.edges.length, 1);
  assert.strictEqual(g.edges[0].joinType, 'LEFT');
  assert.strictEqual(g.edges[0].outer, true);
  assert.match(g.edges[0].condition, /\(\+\)/);
  const a = g.nodes.find(n => n.name === 'a');
  const b = g.nodes.find(n => n.name === 'b');
  assert.strictEqual(g.edges[0].source, a.key);
  assert.strictEqual(g.edges[0].target, b.key);
}
{
  const g = parseJoinGraph('select * from a, b where a.id(+) = b.id');
  assert.strictEqual(g.edges.length, 1);
  assert.strictEqual(g.edges[0].joinType, 'LEFT');
  const a = g.nodes.find(n => n.name === 'a');
  const b = g.nodes.find(n => n.name === 'b');
  assert.strictEqual(g.edges[0].source, b.key);
  assert.strictEqual(g.edges[0].target, a.key);
}

console.log('view-join-graph: regressões ok');

{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'isto nao e um select',
    dependencies: [{ owner: 'DES', name: 'A', type: 'TABLE' }],
    fetchedAt: 1,
  });
  assert.strictEqual(g.parsed, false);
  assert.deepStrictEqual(g.nodes.map(n => n.name), ['A']);
  assert.match(g.warnings.join(' '), /interpretar|dependências/i);
}
{
  const g = buildViewJoinGraph({
    view: { owner: 'DES', name: 'V' },
    sql: 'select 1',
    dependencies: [],
    fetchedAt: 1,
  });
  assert.strictEqual(g.parsed, true);
  assert.deepStrictEqual(g.nodes, []);
}


(async () => {
  const res = await readViewJoinGraph(async (sql) => {
    if (sql.includes('select text')) {
      return { rows: [{ TEXT: 'select * from v' }] };
    }
    if (sql.includes('from all_views')) {
      return { rows: [] }; // view referenciada inacessível
    }
    if (sql.includes('from all_mviews')) return { rows: [] };
    return { rows: [{ REFERENCED_OWNER: 'DES', REFERENCED_NAME: 'V', REFERENCED_TYPE: 'VIEW' }] };
  }, 'DES', 'MAIN', 1);
  assert.strictEqual(res.ok, true);
  const v = res.graph.nodes.find(n => n.name.toUpperCase() === 'V');
  assert.ok(v);
  assert.strictEqual(v.link, null);
  assert.strictEqual(v.linkReason, 'INACCESSIBLE');

  const accessible = await readViewJoinGraph(async (sql) => {
    if (sql.includes('select text')) {
      return { rows: [{ TEXT: 'select * from v' }] };
    }
    if (sql.includes('from all_views')) {
      return { rows: [{ OWNER: 'DES', VIEW_NAME: 'V' }] };
    }
    if (sql.includes('from all_mviews')) return { rows: [] };
    return { rows: [{ REFERENCED_OWNER: 'DES', REFERENCED_NAME: 'V', REFERENCED_TYPE: 'VIEW' }] };
  }, 'DES', 'MAIN', 1);
  const v2 = accessible.graph.nodes.find(n => n.name.toUpperCase() === 'V');
  assert.deepStrictEqual(v2.link, { owner: 'DES', name: 'V' });
  console.log('view-join-graph: acessibilidade ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
