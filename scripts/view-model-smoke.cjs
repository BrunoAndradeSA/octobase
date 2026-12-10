/* ============================================================================
   Matriz viva do Modelo de joins de views.

   Roda dentro do Electron para usar a conexão salva "Oracle Docker" (a senha é
   cifrada com safeStorage). Cria objetos QC_VGM_* no schema do usuário, chama
   readViewJoinGraph (somente dicionário) e remove tudo no fim.

   Uso:
     npm run build:electron
     ./node_modules/.bin/electron scripts/view-model-smoke.cjs --no-sandbox
   ========================================================================== */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const assert = require('node:assert');

const root = path.join(__dirname, '..');
const libDir = path.join(root, 'vendor', 'instantclient', `${process.platform}-${process.arch}`);

if (
  process.platform === 'linux' &&
  fs.existsSync(path.join(libDir, 'libclntsh.so')) &&
  !String(process.env.LD_LIBRARY_PATH || '').split(':').includes(libDir) &&
  process.env.OB_VG_SMOKE_REEXEC !== '1'
) {
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: {
      ...process.env,
      LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
      OB_VG_SMOKE_REEXEC: '1',
    },
  });
  process.exit(result.status ?? 1);
}

const { app, safeStorage } = require('electron');
const oracledb = require('oracledb');
const { readViewJoinGraph } = require(path.join(root, 'dist-electron', 'viewJoinGraph', 'index.js'));

app.setName('octobase');
app.setPath('userData', path.join(app.getPath('appData'), 'octobase'));

function obfKey(userDataPath) {
  return crypto
    .createHash('sha256')
    .update(`octobase::v1::${os.hostname()}::${userDataPath}`)
    .digest();
}

function deobfuscate(payload, userDataPath) {
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const dec = crypto.createDecipheriv('aes-256-gcm', obfKey(userDataPath), iv);
  dec.setAuthTag(tag);
  return Buffer.concat([dec.update(data), dec.final()]).toString('utf8');
}

function openPassword(rec, userDataPath) {
  if (rec.passwordScheme === 'enc' && rec.passwordEnc) {
    return safeStorage.decryptString(Buffer.from(rec.passwordEnc, 'base64'));
  }
  if (rec.passwordScheme === 'obf' && rec.passwordObf) {
    return deobfuscate(rec.passwordObf, userDataPath);
  }
  return null;
}

const U = value => String(value ?? '').toUpperCase();
const nodeOf = (graph, name) => graph.nodes.find(n => U(n.name) === U(name));
const edgeOf = (graph, type) => graph.edges.find(e => e.joinType === type);

let conn;
let currentUser;

async function run(sql, binds = {}) {
  return conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
}

async function runQuery(sql, binds) {
  const result = await conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
  return { rows: result.rows || [] };
}

async function tryRun(sql, binds = {}) {
  try {
    await run(sql, binds);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error.message || error).split('\n')[0] };
  }
}

async function cleanup() {
  const types = [
    ['VIEW', 'drop view'],
    ['MATERIALIZED VIEW', 'drop materialized view'],
    ['SYNONYM', 'drop synonym'],
    ['FUNCTION', 'drop function'],
    ['PROCEDURE', 'drop procedure'],
    ['PACKAGE', 'drop package'],
    ['TYPE', 'drop type'],
    ['TABLE', 'drop table'],
  ];
  for (const [objectType, dropPrefix] of types) {
    let rows = [];
    try {
      const result = await run(
        `select object_name from all_objects
          where owner = user and object_name like 'QC_VGM_%'
            and object_type = :type
          order by object_name`,
        { type: objectType },
      );
      rows = result.rows || [];
    } catch {
      rows = [];
    }
    for (const row of rows) {
      const suffix = objectType === 'TABLE'
        ? ' cascade constraints purge'
        : objectType === 'TYPE'
          ? ' force'
          : '';
      const res = await tryRun(`${dropPrefix} "${row.OBJECT_NAME}"${suffix}`);
      if (!res.ok) {
        /* Dependência (view/MV) pode ter ficado; a próxima rodada tenta de novo. */
        await tryRun(`${dropPrefix} "${row.OBJECT_NAME}"${suffix}`);
      }
    }
  }
}

async function readGraph(name) {
  const started = performance.now();
  const res = await readViewJoinGraph(runQuery, currentUser, name, Date.now());
  return { res, ms: Math.round(performance.now() - started) };
}

const cases = [];
function addCase(name, sql, check, options = {}) {
  cases.push({ name, sql, check, optional: !!options.optional });
}

/* ---------- objetos-base ---------- */
const DDL = [
  `create table QC_VGM_A (id number primary key, parent_id number, status varchar2(10), x number, y number)`,
  `create table QC_VGM_B (id number primary key, parent_id number, status varchar2(10), x number, y number)`,
  `create table QC_VGM_C (id number primary key, parent_id number, status varchar2(10), x number, y number)`,
  `create table QC_VGM_D (id number primary key, parent_id number, status varchar2(10), x number, y number)`,
  `create or replace function QC_VGM_FN(p number) return number is begin return p + 1; end;`,
  `create or replace type QC_VGM_NUM_TAB as table of number`,
  `create or replace function QC_VGM_NUMS return QC_VGM_NUM_TAB pipelined is
     begin
       for i in 1..3 loop pipe row(i); end loop;
       return;
     end;`,
  `create or replace synonym QC_VGM_SYN for QC_VGM_A`,
];

/* ---------- casos ---------- */
addCase('QC_VGM_SIMPLE',
  `create or replace view QC_VGM_SIMPLE as select id, status from QC_VGM_A`, graph => {
    assert.strictEqual(graph.parsed, true);
    assert.strictEqual(graph.nodes.length, 1);
    assert.strictEqual(graph.edges.length, 0);
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
  });

addCase('QC_VGM_INNER',
  `create or replace view QC_VGM_INNER as
     select a.id from QC_VGM_A a join QC_VGM_B b on b.id = a.id`, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'INNER');
    assert.match(graph.edges[0].condition, /b\.id\s*=\s*a\.id/i);
  });

addCase('QC_VGM_LEFT',
  `create or replace view QC_VGM_LEFT as
     select a.id from QC_VGM_A a left join QC_VGM_B b on b.id = a.id`, graph => {
    assert.strictEqual(graph.edges[0].joinType, 'LEFT');
  });

addCase('QC_VGM_RIGHT',
  `create or replace view QC_VGM_RIGHT as
     select a.id from QC_VGM_A a right join QC_VGM_B b on b.id = a.id`, graph => {
    assert.strictEqual(graph.edges[0].joinType, 'RIGHT');
  });

addCase('QC_VGM_FULL',
  `create or replace view QC_VGM_FULL as
     select a.id from QC_VGM_A a full outer join QC_VGM_B b on b.id = a.id`, graph => {
    assert.strictEqual(graph.edges[0].joinType, 'FULL');
  });

addCase('QC_VGM_CROSS',
  `create or replace view QC_VGM_CROSS as
     select a.id from QC_VGM_A a cross join QC_VGM_B b`, graph => {
    assert.strictEqual(graph.edges[0].joinType, 'CROSS');
  });

addCase('QC_VGM_NATURAL',
  `create or replace view QC_VGM_NATURAL as
     select * from QC_VGM_A natural join QC_VGM_B`, graph => {
    assert.strictEqual(graph.edges[0].joinType, 'NATURAL');
  });

addCase('QC_VGM_USING',
  `create or replace view QC_VGM_USING as
     select id, a.status from QC_VGM_A a join QC_VGM_B b using (id)`, graph => {
    assert.strictEqual(graph.edges[0].joinType, 'USING');
    assert.match(graph.edges[0].condition, /USING \(id\)/i);
  });

addCase('QC_VGM_COMMA',
  `create or replace view QC_VGM_COMMA as
     select a.id from QC_VGM_A a, QC_VGM_B b where a.id = b.id`, graph => {
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'WHERE');
    assert.strictEqual(graph.edges[0].implicit, true);
  });

addCase('QC_VGM_ORACLE_OUTER',
  `create or replace view QC_VGM_ORACLE_OUTER as
     select a.id from QC_VGM_A a, QC_VGM_B b where a.id = b.id(+)`, graph => {
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'LEFT');
    assert.strictEqual(graph.edges[0].outer, true);
  });

addCase('QC_VGM_SELF',
  `create or replace view QC_VGM_SELF as
     select e1.id from QC_VGM_A e1 join QC_VGM_A e2 on e1.parent_id = e2.id`, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
    assert.notStrictEqual(graph.nodes[0].label, graph.nodes[1].label);
  });

addCase('QC_VGM_SUBQ',
  `create or replace view QC_VGM_SUBQ as
     select s.id from (
       select a.id from QC_VGM_A a join QC_VGM_B b on b.id = a.id
     ) s`, graph => {
    assert.ok(graph.nodes.some(n => n.kind === 'SUBQUERY' && n.name === 's'));
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SCALAR',
  `create or replace view QC_VGM_SCALAR as
     select (select max(id) from QC_VGM_B) as m from QC_VGM_A`, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(!nodeOf(graph, 'QC_VGM_B'));
    assert.match(graph.warnings.join(' '), /escalar|subquer/i);
  });

addCase('QC_VGM_EXISTS',
  `create or replace view QC_VGM_EXISTS as
     select * from QC_VGM_A a
      where exists (select 1 from QC_VGM_B b where b.id = a.id)`, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(!nodeOf(graph, 'QC_VGM_B'));
  });

addCase('QC_VGM_CTE',
  `create or replace view QC_VGM_CTE as
     with x as (select a.id from QC_VGM_A a join QC_VGM_B b on b.id = a.id)
     select x.id from x join QC_VGM_C c on c.id = x.id`, graph => {
    assert.ok(graph.nodes.some(n => n.kind === 'CTE' && n.name === 'x'));
    assert.strictEqual(graph.edges.length, 2);
  });

addCase('QC_VGM_CTE_REC',
  `create or replace view QC_VGM_CTE_REC as
     with x (n) as (
       select 1 from dual
       union all
       select n + 1 from x where n < 3
     )
     select * from x`, graph => {
    assert.ok(graph.nodes.some(n => n.kind === 'CTE' && n.name === 'x'));
    assert.ok(nodeOf(graph, 'dual'));
  });

addCase('QC_VGM_UNION',
  `create or replace view QC_VGM_UNION as
     select id from QC_VGM_A union all select id from QC_VGM_B`, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 0);
  });

addCase('QC_VGM_MINUS',
  `create or replace view QC_VGM_MINUS as
     select id from QC_VGM_A minus select id from QC_VGM_B`, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
  });

addCase('QC_VGM_GROUP',
  `create or replace view QC_VGM_GROUP as
     select status, count(*) as n from QC_VGM_A group by status having count(*) > 1`, graph => {
    assert.strictEqual(graph.nodes.length, 1);
    assert.strictEqual(graph.edges.length, 0);
  });

addCase('QC_VGM_ANALYTIC',
  `create or replace view QC_VGM_ANALYTIC as
     select id, row_number() over (partition by status order by id) as rn
       from QC_VGM_A`, graph => {
    assert.strictEqual(graph.nodes.length, 1);
  });

addCase('QC_VGM_FUNCTION',
  `create or replace view QC_VGM_FUNCTION as
     select QC_VGM_FN(id) as x from QC_VGM_A`, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(!graph.nodes.some(n => U(n.name) === 'QC_VGM_FN'));
  });

addCase('QC_VGM_TABLE_FN',
  `create or replace view QC_VGM_TABLE_FN as
     select * from table(QC_VGM_NUMS()) t`, graph => {
    assert.ok(graph.nodes.some(n => n.kind === 'FUNCTION'));
  });

addCase('QC_VGM_LATERAL',
  `create or replace view QC_VGM_LATERAL as
     select a.id as aid, x.id as bid from QC_VGM_A a
      cross apply (select b.id from QC_VGM_B b where b.id = a.id) x`, graph => {
    assert.ok(graph.nodes.some(n => n.kind === 'SUBQUERY' && n.name === 'x'));
    assert.ok(graph.edges.some(e => e.joinType === 'CROSS'));
    assert.ok(graph.edges.some(e => e.joinType === 'WHERE'));
  });

addCase('QC_VGM_PIVOT',
  `create or replace view QC_VGM_PIVOT as
     select * from QC_VGM_A pivot (count(*) for status in ('A', 'B')) p`, graph => {
    assert.strictEqual(graph.nodes.length, 1);
    assert.match(graph.warnings.join(' '), /PIVOT/i);
  });

addCase('QC_VGM_UNPIVOT',
  `create or replace view QC_VGM_UNPIVOT as
     select * from QC_VGM_A unpivot (val for col in (x, y)) u`, graph => {
    assert.strictEqual(graph.nodes.length, 1);
    assert.match(graph.warnings.join(' '), /UNPIVOT/i);
  });

addCase('QC_VGM_CONNECT',
  `create or replace view QC_VGM_CONNECT as
     select * from QC_VGM_A start with parent_id is null
      connect by prior id = parent_id`, graph => {
    assert.strictEqual(graph.nodes.length, 1);
    assert.match(graph.warnings.join(' '), /CONNECT BY|hierárquico/i);
  });

addCase('QC_VGM_WITH_FN',
  `create or replace view QC_VGM_WITH_FN as
     with function f(x number) return number is
     begin
       return x + 1;
     end;
     select f(a.id) as id from QC_VGM_A a join QC_VGM_B b on b.id = a.id`, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_XMLTABLE',
  `create or replace view QC_VGM_XMLTABLE as
     select * from xmltable('/a/b' passing xmltype('<a><b>1</b></a>')
       columns id number path '.') x`, graph => {
    assert.ok(graph.nodes.some(n => n.kind === 'DERIVED'));
  });

addCase('QC_VGM_JSON_TABLE',
  `create or replace view QC_VGM_JSON_TABLE as
     select * from json_table('{"a":1}', '$'
       columns (a number path '$.a')) j`, graph => {
    assert.ok(graph.nodes.some(n => n.kind === 'DERIVED'));
  });

addCase('QC_VGM_QUOTED',
  `create or replace view QC_VGM_QUOTED as
     select "A".id from "QC_VGM_A" "A" join "QC_VGM_B" "B" on "B".id = "A".id`, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_COMMENTS',
  `create or replace view QC_VGM_COMMENTS as
     select /*+ full(a) */ q'[from join where]' as txt
       from QC_VGM_A a join QC_VGM_B b on b.id = a.id`, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
  });

const largeSelect = Array.from({ length: 800 }, (_, i) =>
  `'prefixo_extremamente_longo_para_gerar_texto_grande_${i}' as coluna_com_nome_longo_${i}`,
).join(', ');
addCase('QC_VGM_LARGE',
  `create or replace view QC_VGM_LARGE as select ${largeSelect} from dual`, graph => {
    assert.strictEqual(graph.parsed, true);
    assert.ok(graph.textLength > 32768, `textLength=${graph.textLength}`);
    assert.ok(nodeOf(graph, 'dual'));
  });

addCase('QC_VGM_NESTED',
  `create or replace view QC_VGM_NESTED as
     select i.id from QC_VGM_INNER i join QC_VGM_C c on c.id = i.id`, graph => {
    const inner = nodeOf(graph, 'QC_VGM_INNER');
    assert.ok(inner);
    assert.strictEqual(inner.kind, 'VIEW');
    assert.deepStrictEqual(inner.link, { owner: currentUser, name: 'QC_VGM_INNER' });
  });

addCase('QC_VGM_NESTED2',
  `create or replace view QC_VGM_NESTED2 as
     select n.id from QC_VGM_NESTED n join QC_VGM_D d on d.id = n.id`, graph => {
    const nested = nodeOf(graph, 'QC_VGM_NESTED');
    assert.ok(nested);
    assert.strictEqual(nested.kind, 'VIEW');
    assert.ok(nested.link);
  });

addCase('QC_VGM_SYNONYM',
  `create or replace view QC_VGM_SYNONYM as
     select s.id from QC_VGM_SYN s join QC_VGM_B b on b.id = s.id`, graph => {
    const syn = nodeOf(graph, 'QC_VGM_SYN');
    assert.ok(syn);
    assert.strictEqual(syn.kind, 'SYNONYM');
    assert.strictEqual(syn.link, null);
    assert.strictEqual(syn.linkReason, 'SYNONYM');
  });

addCase('QC_VGM_MVIEW',
  `create or replace view QC_VGM_MVIEW as
     select m.id from QC_VGM_MV m join QC_VGM_C c on c.id = m.id`, graph => {
    const mv = nodeOf(graph, 'QC_VGM_MV');
    assert.ok(mv);
    assert.strictEqual(mv.kind, 'MATERIALIZED VIEW');
    assert.strictEqual(mv.link, null);
  }, { optional: true });

addCase('QC_VGM_FORCE',
  `create or replace force view QC_VGM_FORCE as
     select * from QC_VGM_MISSING`, graph => {
    assert.strictEqual(graph.parsed, true);
    assert.ok(graph.nodes.some(n => U(n.name) === 'QC_VGM_MISSING'));
    assert.match(graph.warnings.join(' '), /dependência|owner/i);
  });

addCase('QC_VGM_MODEL',
  `create or replace view QC_VGM_MODEL as
     select id, status from QC_VGM_A
      model dimension by (id) measures (status)
      rules (status[1] = 'X')`, graph => {
    assert.strictEqual(graph.nodes.length, 1);
    assert.match(graph.warnings.join(' '), /MODEL/i);
  });

addCase('QC_VGM_MATCH',
  `create or replace view QC_VGM_MATCH as
     select * from QC_VGM_A
      match_recognize (
        partition by status order by id
        measures first(id) as first_id
        pattern (a+)
        define a as id is not null
      ) mr`, graph => {
    assert.strictEqual(graph.nodes.length, 1);
    assert.match(graph.warnings.join(' '), /MATCH_RECOGNIZE/i);
  }, { optional: true });


/* ---------- sintaxe ANSI/não-ANSI, comentários, CTE e subqueries ---------- */

addCase('QC_VGM_SYNTAX_HEADER_BLOCK',
  `create or replace view QC_VGM_SYNTAX_HEADER_BLOCK as
   /* Cabeçalho de teste
      com SELECT, FROM, JOIN e WHERE dentro do comentário */
   select /*+ ordered */ a.id
     from QC_VGM_A a -- tabela A
     join QC_VGM_B b -- tabela B
       on b.id = a.id /* condição */
    where a.status = 'A' -- filtro
  `, graph => {
    assert.strictEqual(graph.parsed, true);
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'INNER');
  });

addCase('QC_VGM_SYNTAX_HEADER_LINE',
  `create or replace view QC_VGM_SYNTAX_HEADER_LINE as
   -- cabeçalho
   -- select * from fake join fake2
   select a.id from QC_VGM_A a join QC_VGM_B b on b.id = a.id
  `, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SYNTAX_ANSI_MIX',
  `create or replace view QC_VGM_SYNTAX_ANSI_MIX as
   select a.id
     from QC_VGM_A a
     inner join QC_VGM_B b
       on b.id = a.id and b.status = a.status
     left join QC_VGM_C c
       on c.id = b.id
     right join QC_VGM_D d
       on d.id = c.id
  `, graph => {
    assert.strictEqual(graph.nodes.length, 4);
    assert.strictEqual(graph.edges.length, 3);
    assert.deepStrictEqual(
      graph.edges.map(edge => edge.joinType).sort(),
      ['INNER', 'LEFT', 'RIGHT'],
    );
    const inner = graph.edges.find(edge => edge.joinType === 'INNER');
    assert.match(inner.condition, /b\.id\s*=\s*a\.id/i);
    assert.match(inner.condition, /b\.status\s*=\s*a\.status/i);
  });

addCase('QC_VGM_SYNTAX_ANSI_USING',
  `create or replace view QC_VGM_SYNTAX_ANSI_USING as
   select id from QC_VGM_A
     join QC_VGM_B using (id)
     join QC_VGM_C using (id)
  `, graph => {
    assert.strictEqual(graph.nodes.length, 3);
    assert.strictEqual(graph.edges.length, 2);
    assert.ok(graph.edges.every(edge => edge.joinType === 'USING'));
    assert.ok(graph.edges.every(edge => /USING \(id\)/i.test(edge.condition)));
  });

addCase('QC_VGM_SYNTAX_ANSI_NATURAL',
  `create or replace view QC_VGM_SYNTAX_ANSI_NATURAL as
   select id from QC_VGM_A
     natural join QC_VGM_B
     natural join QC_VGM_C
  `, graph => {
    assert.strictEqual(graph.nodes.length, 3);
    assert.strictEqual(graph.edges.length, 2);
    assert.ok(graph.edges.every(edge => edge.joinType === 'NATURAL'));
  });

addCase('QC_VGM_SYNTAX_ANSI_FULL_CROSS',
  `create or replace view QC_VGM_SYNTAX_ANSI_FULL_CROSS as
   select a.id from QC_VGM_A a
     full outer join QC_VGM_B b on b.id = a.id
     cross join QC_VGM_C c
  `, graph => {
    assert.strictEqual(graph.nodes.length, 3);
    assert.strictEqual(graph.edges.length, 2);
    assert.ok(graph.edges.some(edge => edge.joinType === 'FULL'));
    assert.ok(graph.edges.some(edge => edge.joinType === 'CROSS'));
  });

addCase('QC_VGM_SYNTAX_NONANSI_MIX',
  `create or replace view QC_VGM_SYNTAX_NONANSI_MIX as
   select a.id from QC_VGM_A a, QC_VGM_B b, QC_VGM_C c
    where a.id = b.id(+)
      and b.id = c.id
  `, graph => {
    assert.strictEqual(graph.nodes.length, 3);
    assert.strictEqual(graph.edges.length, 2);
    assert.ok(graph.edges.some(edge => edge.joinType === 'LEFT' && edge.outer));
    assert.ok(graph.edges.some(edge => edge.joinType === 'WHERE'));
  });

addCase('QC_VGM_SYNTAX_NONANSI_RIGHT',
  `create or replace view QC_VGM_SYNTAX_NONANSI_RIGHT as
   select b.id from QC_VGM_A a, QC_VGM_B b
    where a.id(+) = b.id
  `, graph => {
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'LEFT');
    assert.strictEqual(graph.edges[0].outer, true);
    const a = graph.nodes.find(node => node.name === 'QC_VGM_A');
    const b = graph.nodes.find(node => node.name === 'QC_VGM_B');
    assert.strictEqual(graph.edges[0].source, b.key);
    assert.strictEqual(graph.edges[0].target, a.key);
  });

addCase('QC_VGM_SYNTAX_OR',
  `create or replace view QC_VGM_SYNTAX_OR as
   select a.id from QC_VGM_A a, QC_VGM_B b
    where a.id = b.id or a.x = b.x
  `, graph => {
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'WHERE');
    assert.match(graph.edges[0].condition, /OR/i);
    assert.doesNotMatch(graph.edges[0].condition, / AND /i);
  });

addCase('QC_VGM_SYNTAX_JOIN_OR',
  `create or replace view QC_VGM_SYNTAX_JOIN_OR as
   select a.id from QC_VGM_A a
    join QC_VGM_B b on b.id = a.id or b.x = a.x
  `, graph => {
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'INNER');
    assert.match(graph.edges[0].condition, /OR/i);
  });

addCase('QC_VGM_SYNTAX_MULTI_COND',
  `create or replace view QC_VGM_SYNTAX_MULTI_COND as
   select a.id from QC_VGM_A a
    join QC_VGM_B b
      on b.id = a.id
     and b.status = a.status
     and b.x = a.x
  `, graph => {
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].joinType, 'INNER');
    assert.match(graph.edges[0].condition, /b\.id\s*=\s*a\.id/i);
    assert.match(graph.edges[0].condition, /b\.status\s*=\s*a\.status/i);
    assert.match(graph.edges[0].condition, /b\.x\s*=\s*a\.x/i);
  });

addCase('QC_VGM_SYNTAX_MULTI_CTE',
  `create or replace view QC_VGM_SYNTAX_MULTI_CTE as
   with base as (select id from QC_VGM_A),
        enriched as (
          select b.id from base b join QC_VGM_B x on x.id = b.id
        )
   select e.id from enriched e join QC_VGM_C c on c.id = e.id
  `, graph => {
    assert.ok(graph.nodes.some(node => node.kind === 'CTE' && node.name === 'base'));
    assert.ok(graph.nodes.some(node => node.kind === 'CTE' && node.name === 'enriched'));
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.ok(nodeOf(graph, 'QC_VGM_C'));
    assert.strictEqual(graph.edges.length, 2);
  });

addCase('QC_VGM_SYNTAX_CTE_SELF',
  `create or replace view QC_VGM_SYNTAX_CTE_SELF as
   with x as (select id from QC_VGM_A)
   select a.id from x a join x b on a.id = b.id
  `, graph => {
    const ctes = graph.nodes.filter(node => node.kind === 'CTE');
    assert.ok(ctes.some(node => node.alias === 'a'));
    assert.ok(ctes.some(node => node.alias === 'b'));
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SYNTAX_CTE_UNION',
  `create or replace view QC_VGM_SYNTAX_CTE_UNION as
   with x as (select id from QC_VGM_A)
   select id from x union all select id from QC_VGM_B
  `, graph => {
    assert.ok(graph.nodes.some(node => node.kind === 'CTE' && node.name === 'x'));
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 0);
  });

addCase('QC_VGM_SYNTAX_SUBQ_JOIN',
  `create or replace view QC_VGM_SYNTAX_SUBQ_JOIN as
   select s.id from (
     select QC_VGM_A.id from QC_VGM_A join QC_VGM_B on QC_VGM_B.id = QC_VGM_A.id
   ) s
   join QC_VGM_C c on c.id = s.id
  `, graph => {
    assert.ok(graph.nodes.some(node => node.kind === 'SUBQUERY' && node.name === 's'));
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.ok(nodeOf(graph, 'QC_VGM_C'));
    assert.strictEqual(graph.edges.length, 2);
  });

addCase('QC_VGM_SYNTAX_CTE_SUBQ',
  `create or replace view QC_VGM_SYNTAX_CTE_SUBQ as
   with c as (select id from QC_VGM_A)
   select c.id from c
     join (select id from QC_VGM_B) s on s.id = c.id
  `, graph => {
    assert.ok(graph.nodes.some(node => node.kind === 'CTE' && node.name === 'c'));
    assert.ok(graph.nodes.some(node => node.kind === 'SUBQUERY' && node.name === 's'));
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SYNTAX_SCALAR',
  `create or replace view QC_VGM_SYNTAX_SCALAR as
   select (select max(id) from QC_VGM_B) as m from QC_VGM_A
  `, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(!nodeOf(graph, 'QC_VGM_B'));
    assert.match(graph.warnings.join(' '), /escalar|subquer/i);
  });

addCase('QC_VGM_SYNTAX_IN',
  `create or replace view QC_VGM_SYNTAX_IN as
   select * from QC_VGM_A where id in (select id from QC_VGM_B)
  `, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(!nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 0);
  });

addCase('QC_VGM_SYNTAX_EXISTS',
  `create or replace view QC_VGM_SYNTAX_EXISTS as
   select * from QC_VGM_A a
    where exists (select 1 from QC_VGM_B b where b.id = a.id)
  `, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(!nodeOf(graph, 'QC_VGM_B'));
    assert.ok(!graph.edges.some(edge => edge.joinType === 'WHERE'));
  });

addCase('QC_VGM_SYNTAX_QQUOTE',
  `create or replace view QC_VGM_SYNTAX_QQUOTE as
   select q'[-- from join /* where */]' as txt
     from QC_VGM_A a join QC_VGM_B b on b.id = a.id
  `, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SYNTAX_PIVOT_JOIN',
  `create or replace view QC_VGM_SYNTAX_PIVOT_JOIN as
   select pv.id from QC_VGM_A p
     pivot (sum(x) for status in ('A', 'B')) pv
     join QC_VGM_B b on b.id = pv.id
  `, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 1);
    assert.match(graph.warnings.join(' '), /PIVOT/i);
  });

addCase('QC_VGM_SYNTAX_UNPIVOT_JOIN',
  `create or replace view QC_VGM_SYNTAX_UNPIVOT_JOIN as
   select u.id, u.val from QC_VGM_A p
     unpivot (val for col in (x, y)) u
     join QC_VGM_B b on b.id = u.id
  `, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 1);
    assert.match(graph.warnings.join(' '), /UNPIVOT/i);
  });

addCase('QC_VGM_SYNTAX_WITH_FUNCTION',
  `create or replace view QC_VGM_SYNTAX_WITH_FUNCTION as
   with function f(x number) return number is
     v number;
   begin
     -- SELECT interno do corpo, não é a consulta principal
     select max(id) into v from QC_VGM_B;
     return v + x;
   end;
   select a.id from QC_VGM_A a join QC_VGM_C c on c.id = a.id
  `, graph => {
    assert.ok(nodeOf(graph, 'QC_VGM_A'));
    assert.ok(nodeOf(graph, 'QC_VGM_C'));
    assert.ok(!nodeOf(graph, 'QC_VGM_B'));
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SYNTAX_SET_OPS',
  `create or replace view QC_VGM_SYNTAX_SET_OPS as
   select a.id from QC_VGM_A a join QC_VGM_B b on b.id = a.id
   intersect
   select c.id from QC_VGM_C c join QC_VGM_D d on d.id = c.id
  `, graph => {
    assert.strictEqual(graph.nodes.length, 4);
    assert.strictEqual(graph.edges.length, 2);
    assert.ok(graph.edges.every(edge => edge.joinType === 'INNER'));
  });

addCase('QC_VGM_SYNTAX_ORDER_FETCH',
  `create or replace view QC_VGM_SYNTAX_ORDER_FETCH as
   select a.id from QC_VGM_A a join QC_VGM_B b on b.id = a.id
    order by a.id fetch first 10 rows only
  `, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SYNTAX_READ_ONLY',
  `create or replace view QC_VGM_SYNTAX_READ_ONLY as
   select a.id from QC_VGM_A a join QC_VGM_B b on b.id = a.id
   with read only
  `, graph => {
    assert.strictEqual(graph.nodes.length, 2);
    assert.strictEqual(graph.edges.length, 1);
  });

addCase('QC_VGM_SYNTAX_TABLE_FN_SCHEMA',
  `create or replace view QC_VGM_SYNTAX_TABLE_FN_SCHEMA as
   select * from table(DES.QC_VGM_NUMS()) t
  `, graph => {
    assert.strictEqual(graph.nodes.length, 1);
    assert.strictEqual(graph.nodes[0].kind, 'FUNCTION');
    assert.strictEqual(graph.nodes[0].name, 'QC_VGM_NUMS');
  });

async function main() {
  await app.whenReady();
  const userDataPath = app.getPath('userData');
  const store = JSON.parse(fs.readFileSync(path.join(userDataPath, 'connections.json'), 'utf8'));
  const rec = (store.connections || []).find(item => item.name === 'Oracle Docker');
  if (!rec) throw new Error('Conexão salva "Oracle Docker" não encontrada.');
  oracledb.initOracleClient({ libDir });
  conn = await oracledb.getConnection({
    user: rec.user,
    password: openPassword(rec, userDataPath),
    connectString: rec.connectString,
  });
  currentUser = U(rec.user);
  const keepFixtures = process.argv.includes('--keep');
  const dropOnly = process.argv.includes('--drop-only');

  if (dropOnly) {
    await cleanup();
    await conn.close();
    app.quit();
    return;
  }

  await cleanup();
  for (const ddl of DDL) {
    const result = await tryRun(ddl);
    if (!result.ok) throw new Error(`Falha ao criar fixture: ${result.error}\n${ddl}`);
  }
  let mviewAvailable = true;
  const mv = await tryRun(`create materialized view QC_VGM_MV as select * from QC_VGM_A`);
  if (!mv.ok) {
    mviewAvailable = false;
    console.log(`SKIP materialized view: ${mv.error}`);
  }

  const results = [];
  for (const item of cases) {
    if (item.name === 'QC_VGM_MVIEW' && !mviewAvailable) {
      results.push({ name: item.name, status: 'SKIP', ms: 0, nodes: 0, edges: 0, error: 'MV indisponível' });
      continue;
    }
    const created = await tryRun(item.sql);
    if (!created.ok) {
      results.push({
        name: item.name,
        status: item.optional ? 'SKIP' : 'FAIL',
        ms: 0,
        nodes: 0,
        edges: 0,
        error: created.error,
      });
      continue;
    }
    const { res, ms } = await readGraph(item.name);
    if (!res.ok) {
      results.push({ name: item.name, status: 'FAIL', ms, nodes: 0, edges: 0, error: res.error });
      continue;
    }
    try {
      item.check(res.graph);
      results.push({
        name: item.name,
        status: 'PASS',
        ms,
        nodes: res.graph.nodes.length,
        edges: res.graph.edges.length,
        warnings: res.graph.warnings.length,
      });
    } catch (error) {
      results.push({
        name: item.name,
        status: 'FAIL',
        ms,
        nodes: res.graph.nodes.length,
        edges: res.graph.edges.length,
        error: String(error.message || error),
      });
    }
  }

  if (keepFixtures) {
    console.log('KEEP fixtures: QC_VGM_* permanecem no schema para E2E.');
  } else {
    await cleanup();
  }
  await conn.close();

  const pass = results.filter(r => r.status === 'PASS');
  const fail = results.filter(r => r.status === 'FAIL');
  const skip = results.filter(r => r.status === 'SKIP');
  const times = pass.map(r => r.ms).sort((a, b) => a - b);
  const p = q => times.length === 0 ? 0 : times[Math.min(times.length - 1, Math.floor(q * (times.length - 1)))];
  console.log('\ncase                          status   ms  nodes edges');
  for (const r of results) {
    console.log(
      `${r.name.padEnd(29)} ${r.status.padEnd(6)} ${String(r.ms).padStart(4)}  ${String(r.nodes).padStart(4)} ${String(r.edges).padStart(4)}`
      + (r.error ? `  ${r.error}` : ''),
    );
  }
  console.log(`\nPASS ${pass.length} · FAIL ${fail.length} · SKIP ${skip.length}`);
  console.log(`graph ms p50=${p(0.5)} p95=${p(0.95)} max=${times[times.length - 1] ?? 0}`);

  app.quit();
  process.exitCode = fail.length === 0 ? 0 : 1;
}

main().catch(async error => {
  console.error(error);
  if (conn) {
    try {
      await cleanup();
    } catch {
      /* melhor esforço */
    }
    void conn.close().catch(() => {});
  }
  app.quit();
  process.exitCode = 1;
});
