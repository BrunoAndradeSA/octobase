/* ============================================================================
   Matriz viva do Modelo de chamadas PL/SQL.

   Cria packages/procedures/functions QC_CG_* no schema da conexão salva
   "Oracle Docker", chama readCallGraph/readCallExpansion e remove tudo no fim.
   Uso:
     npm run build:electron
     ./node_modules/.bin/electron scripts/call-graph-smoke.cjs --no-sandbox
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
  process.env.OB_CG_SMOKE_REEXEC !== '1'
) {
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: {
      ...process.env,
      LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
      OB_CG_SMOKE_REEXEC: '1',
    },
  });
  process.exit(result.status ?? 1);
}

const { app, safeStorage } = require('electron');
const oracledb = require('oracledb');
const {
  readCallGraph,
  readCallExpansion,
} = require(path.join(root, 'dist-electron', 'plsqlCallGraph', 'index.js'));

app.setName('octobase');
app.setPath('userData', path.join(app.getPath('appData'), 'octobase'));

function obfKey(p) {
  return crypto.createHash('sha256').update(`octobase::v1::${os.hostname()}::${p}`).digest();
}
function deobfuscate(payload, p) {
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const dec = crypto.createDecipheriv('aes-256-gcm', obfKey(p), iv);
  dec.setAuthTag(tag);
  return Buffer.concat([dec.update(data), dec.final()]).toString('utf8');
}
function openPassword(rec, p) {
  if (rec.passwordScheme === 'enc' && rec.passwordEnc) {
    return safeStorage.decryptString(Buffer.from(rec.passwordEnc, 'base64'));
  }
  if (rec.passwordScheme === 'obf' && rec.passwordObf) return deobfuscate(rec.passwordObf, p);
  return null;
}

const U = value => String(value ?? '').toUpperCase();
const nodeOf = (graph, name, packageName = null) => graph.nodes.find(node =>
  U(node.name) === U(name) &&
  (packageName == null ? node.packageName == null : U(node.packageName) === U(packageName)));
const edgeOf = (graph, source, target, type = 'CALLS') =>
  graph.edges.find(edge => edge.source === source.key && edge.target === target.key && edge.type === type);

let conn;
let user;

async function run(sql, binds = {}) {
  return conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
}
async function runQuery(sql, binds) {
  const result = await conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
  return { rows: result.rows || [] };
}
async function tryRun(sql, binds = {}) {
  try { await run(sql, binds); return { ok: true }; }
  catch (error) { return { ok: false, error: String(error.message || error).split('\n')[0] }; }
}

async function cleanup() {
  const types = [
    ['PACKAGE', 'drop package'],
    ['PROCEDURE', 'drop procedure'],
    ['FUNCTION', 'drop function'],
  ];
  for (const [objectType, drop] of types) {
    const result = await tryRun(
      `select object_name from all_objects
        where owner = user and object_name like 'QC_CG_%' and object_type = :type
        order by object_name`,
      { type: objectType },
    );
    if (!result.ok) continue;
    for (const row of result.rows || []) {
      await tryRun(`${drop} "${row.OBJECT_NAME}"`);
    }
  }
}

const DDL = [
  `create or replace package QC_CG_PKG_C as procedure C1; end;`,
  `create or replace package body QC_CG_PKG_C as
     procedure C1 is begin null; end;
   end;`,
  `create or replace package QC_CG_PKG_B as
     procedure B1;
     procedure B2;
   end;`,
  `create or replace package body QC_CG_PKG_B as
     procedure P_B is begin QC_CG_PKG_C.C1; end;
     procedure B1 is begin QC_CG_PKG_C.C1; P_B; end;
     procedure B2 is begin QC_CG_PKG_C.C1; end;
   begin
     QC_CG_PKG_C.C1;
   end;`,
  `create or replace package QC_CG_PKG_A as
     function A1 return number;
     procedure A2;
   end;`,
  `create or replace package body QC_CG_PKG_A as
     procedure P1 is begin QC_CG_PKG_B.B2; end;
     function LOCAL_F(x number) return number is begin return x + 1; end;
     function A1 return number is
       v number;
     begin
       QC_CG_PKG_B.B1;
       P1;
       select LOCAL_F(1) into v from dual;
       return v;
     end;
     procedure A2 is
     begin
       execute immediate 'begin QC_CG_PKG_C.C1; end;';
       DBMS_OUTPUT.PUT_LINE('x');
     end;
   end;`,
  `create or replace package QC_CG_OV as procedure O(x number); procedure O(x varchar2); end;`,
  `create or replace package body QC_CG_OV as
     procedure O(x number) is begin QC_CG_PKG_C.C1; end;
     procedure O(x varchar2) is begin QC_CG_PKG_C.C1; end;
   end;`,
  `create or replace function QC_CG_F return number is begin return QC_CG_PKG_A.A1; end;`,
  `create or replace procedure QC_CG_PROC is begin QC_CG_F; end;`,
];

async function readRoot(owner, name, type) {
  const started = performance.now();
  const result = await readCallGraph(runQuery, owner, name, type, Date.now());
  return { result, ms: Math.round(performance.now() - started) };
}

async function expand(owner, packageName, name, kind) {
  const started = performance.now();
  const result = await readCallExpansion(runQuery, { owner, packageName, name, kind }, Date.now());
  return { result, ms: Math.round(performance.now() - started) };
}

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
  user = U(rec.user);
  const keep = process.argv.includes('--keep');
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
    if (!result.ok) {
      throw new Error(`Falha ao criar fixture: ${result.error}\n${ddl.slice(0, 100)}`);
    }
  }

  const results = [];
  const record = (name, check) => {
    try {
      check();
      results.push({ name, status: 'PASS' });
      console.log(`PASS ${name}`);
    } catch (error) {
      results.push({ name, status: 'FAIL', error: String(error.message || error) });
      console.log(`FAIL ${name}: ${error.message || error}`);
    }
  };

  const times = [];
  const f = await readRoot(user, 'QC_CG_F', 'FUNCTION');
  times.push(f.ms);
  record('function root first level', () => {
    assert.strictEqual(f.result.ok, true);
    const graph = f.result.graph;
    const fn = nodeOf(graph, 'QC_CG_F');
    const a1 = nodeOf(graph, 'A1', 'QC_CG_PKG_A');
    assert.ok(fn && fn.expanded);
    assert.ok(a1 && !a1.expanded);
    assert.ok(edgeOf(graph, fn, a1));
    assert.ok(!nodeOf(graph, 'QC_CG_PKG_A'));
  });

  const a1Exp = await expand(user, 'QC_CG_PKG_A', 'A1', 'FUNCTION');
  times.push(a1Exp.ms);
  record('expand A1', () => {
    assert.strictEqual(a1Exp.result.ok, true);
    const exp = a1Exp.result.expansion;
    const a1 = nodeOf(exp, 'A1', 'QC_CG_PKG_A');
    const p1 = nodeOf(exp, 'P1', 'QC_CG_PKG_A');
    const b1 = nodeOf(exp, 'B1', 'QC_CG_PKG_B');
    assert.ok(a1 && a1.expanded);
    assert.ok(p1 && p1.visibility === 'PRIVATE');
    assert.ok(b1 && !b1.expanded);
    assert.ok(edgeOf(exp, a1, p1));
    assert.ok(edgeOf(exp, a1, b1));
    assert.ok(!nodeOf(exp, 'A2', 'QC_CG_PKG_A'), 'expansão focada não deve declarar A2');
    assert.strictEqual(exp.edges.filter(edge => edge.type === 'DECLARES').length, 1);
  });

  const a = await readRoot(user, 'QC_CG_PKG_A', 'PACKAGE');
  times.push(a.ms);
  record('package A first level', () => {
    assert.strictEqual(a.result.ok, true);
    const graph = a.result.graph;
    const pkg = nodeOf(graph, 'QC_CG_PKG_A');
    const a1 = nodeOf(graph, 'A1', 'QC_CG_PKG_A');
    const p1 = nodeOf(graph, 'P1', 'QC_CG_PKG_A');
    assert.ok(pkg && pkg.expanded);
    assert.ok(a1 && a1.expanded);
    assert.ok(p1 && p1.visibility === 'PRIVATE' && p1.expanded);
    assert.ok(nodeOf(graph, 'B1', 'QC_CG_PKG_B') && !nodeOf(graph, 'B1', 'QC_CG_PKG_B').expanded);
    assert.ok(!graph.nodes.some(node =>
      U(node.packageName ?? '') === 'DBMS_OUTPUT' ||
      U(node.name) === 'DBMS_OUTPUT' ||
      U(node.name).startsWith('DBMS_') ||
      U(node.name).startsWith('UTL_')));
    assert.match(graph.warnings.join(' '), /SQL dinâmico/i);
  });

  const b = await readRoot(user, 'QC_CG_PKG_B', 'PACKAGE');
  times.push(b.ms);
  record('package B init/private/no-arg', () => {
    assert.strictEqual(b.result.ok, true);
    const graph = b.result.graph;
    const pkg = nodeOf(graph, 'QC_CG_PKG_B');
    const c1 = nodeOf(graph, 'C1', 'QC_CG_PKG_C');
    const pb = nodeOf(graph, 'P_B', 'QC_CG_PKG_B');
    assert.ok(pkg && pkg.expanded);
    assert.ok(c1 && !c1.expanded);
    assert.ok(pb && pb.visibility === 'PRIVATE');
    assert.ok(edgeOf(graph, pkg, c1), 'chamada da inicialização do package ausente');
  });

  const b1Exp = await expand(user, 'QC_CG_PKG_B', 'B1', 'PROCEDURE');
  times.push(b1Exp.ms);
  record('expand B1 to C1', () => {
    assert.strictEqual(b1Exp.result.ok, true);
    const exp = b1Exp.result.expansion;
    const b1 = nodeOf(exp, 'B1', 'QC_CG_PKG_B');
    const c1 = nodeOf(exp, 'C1', 'QC_CG_PKG_C');
    const pb = nodeOf(exp, 'P_B', 'QC_CG_PKG_B');
    assert.ok(b1 && b1.expanded);
    assert.ok(c1 && !c1.expanded);
    assert.ok(pb && pb.visibility === 'PRIVATE' && !pb.expanded);
    assert.ok(!nodeOf(exp, 'B2', 'QC_CG_PKG_B'), 'expansão focada não deve declarar B2');
    assert.ok(edgeOf(exp, b1, c1));
    assert.strictEqual(exp.edges.filter(edge => edge.type === 'DECLARES').length, 1);
  });

  const procRoot = await readRoot(user, 'QC_CG_PROC', 'PROCEDURE');
  times.push(procRoot.ms);
  record('standalone procedure', () => {
    assert.strictEqual(procRoot.result.ok, true);
    const graph = procRoot.result.graph;
    const proc = nodeOf(graph, 'QC_CG_PROC');
    const fn = nodeOf(graph, 'QC_CG_F');
    assert.ok(proc && proc.expanded);
    assert.ok(fn && !fn.expanded);
    assert.ok(edgeOf(graph, proc, fn));
  });

  const ov = await readRoot(user, 'QC_CG_OV', 'PACKAGE');
  times.push(ov.ms);
  record('overload collapses', () => {
    assert.strictEqual(ov.result.ok, true);
    const graph = ov.result.graph;
    const members = graph.nodes.filter(node => U(node.name) === 'O');
    assert.strictEqual(members.length, 1);
    assert.ok(nodeOf(graph, 'C1', 'QC_CG_PKG_C'));
    assert.ok(graph.warnings.some(warning => /overload/i.test(warning)));
  });

  if (!keep) await cleanup();
  await conn.close();

  const pass = results.filter(result => result.status === 'PASS');
  const fail = results.filter(result => result.status === 'FAIL');
  const sorted = times.sort((left, right) => left - right);
  const p = q => sorted.length === 0
    ? 0
    : sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
  console.log(`\nPASS ${pass.length} · FAIL ${fail.length}`);
  console.log(`read/expand ms p50=${p(0.5)} p95=${p(0.95)} max=${sorted[sorted.length - 1] ?? 0}`);
  if (keep) console.log('KEEP fixtures: QC_CG_* permanecem no schema para E2E.');
  app.quit();
  process.exitCode = fail.length === 0 ? 0 : 1;
}

main().catch(async error => {
  console.error(error);
  if (conn) {
    try { await cleanup(); } catch { /* best effort */ }
    void conn.close().catch(() => {});
  }
  app.quit();
  process.exitCode = 1;
});
