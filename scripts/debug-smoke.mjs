#!/usr/bin/env node
/**
 * scripts/debug-smoke.mjs — smoke E2E do debugger (PRD-007).
 *
 * Opt-in: não roda em `npm test`. Exige o schema/objetos de
 * `scripts/setup-debug-test.sql` e as variáveis:
 *
 *   QC_TEST_USER=qc_debug_test \
 *   QC_TEST_PASSWORD=... \
 *   QC_TEST_CONNECT=localhost:1521/XEPDB1 \
 *   node scripts/debug-smoke.mjs
 *
 * Usa os módulos de produção em `dist-electron/debug` (rode `npm run
 * build:electron` antes) — não é um segundo POC com SQL paralelo.
 *
 * Sequência: setup check → preflight → compile debug → start → breakpoint em
 * 2 linhas → Continue → Step Over → Step Into → variáveis → backtrace →
 * finish/rollback → OER 1403 → remover OER → stop → 0 sessões debug.
 * Cobre também package: overload, SET a quente com breakpoint#=0 resolvido por
 * SHOW_BREAKPOINTS e DELETE sem fantasma.
 * Nenhuma senha/bind/valor de variável é impressa.
 */
import oracledb from 'oracledb';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DebugRegistry,
} = require('../dist-electron/debug/debugRegistry.js');
const {
  startDebugSession,
  continueDebugSession,
  continueDebugSessionWithSkip,
  stopDebugSession,
  debugBreakpoint,
  debugVariables,
  debugBacktrace,
  debugOerBreakpoint,
  closeAllDebugSessions,
} = require('../dist-electron/debug/debugSession.js');
const { preflight } = require('../dist-electron/debug/preflight.js');
const { paramDescriptors } = require('../dist-electron/debug/params.js');
const {
  compileDependenciesForDebug,
  compileForDebug,
} = require('../dist-electron/debug/compileForDebug.js');
const { buildTargetCall } = require('../dist-electron/debug/target.js');
const { DEBUG_BREAKFLAGS, breakflagsForDebugCommand } = require('../dist-electron/debug/shared.js');

const CONFIG = {
  user: process.env.QC_TEST_USER || 'qc_debug_test',
  password: process.env.QC_TEST_PASSWORD || '',
  connectString: process.env.QC_TEST_CONNECT || 'localhost:1521/XEPDB1',
  reportPath:
    process.env.QC_SMOKE_REPORT ||
    'docs/plsql-debugger/functional/debugger-plsql-smoke.json',
  timeoutMs: Number(process.env.QC_SMOKE_TIMEOUT_MS || 30000),
};

/* Configuração primeiro: sem senha não faz sentido re-executar o processo. */
if (!CONFIG.password) {
  console.error(
    'QC_TEST_PASSWORD não definido. Exporte QC_TEST_USER/QC_TEST_PASSWORD/QC_TEST_CONNECT (ver scripts/setup-debug-test.sql).',
  );
  process.exit(2);
}

/* O produto é thick obrigatório (PRD-003): um smoke que conectasse em thin daria
   falsa confiança. Reaproveita o caminho do app e recusa rodar sem o cliente. */
const { initThickClient, planLinuxReexec, resolveClientDir } = require('../dist-electron/oracleClient.js');
const { prepareOracleConfigDir } = require('../dist-electron/oracleConfig.js');

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CLIENT_DIR = resolveClientDir({
  isPackaged: false,
  resourcesPath: '',
  appPath: REPO_ROOT,
  platform: process.platform,
  arch: process.arch,
  env: process.env,
}).libDir;

/* Mesmo re-exec do app: no Linux o loader só enxerga a pasta do cliente se ela
   estiver em LD_LIBRARY_PATH antes de o processo iniciar. */
const plan = planLinuxReexec({
  platform: process.platform,
  env: process.env,
  libDir: CLIENT_DIR,
  isPackaged: false,
  execPath: process.execPath,
  marker: 'QC_DEBUG_SMOKE_REEXEC',
});
if (plan.reexec) {
  const child = spawnSync(plan.execPath, [process.argv[1], ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...plan.env, QC_DEBUG_SMOKE_REEXEC: '1' },
  });
  process.exit(child.status ?? 1);
}

function startThickClient() {
  const config = prepareOracleConfigDir({
    userDataPath: path.join(REPO_ROOT, '.tmp', 'debug-smoke-userdata'),
    env: process.env,
  });
  const init = initThickClient(oracledb, CLIENT_DIR, config.configDir);
  if (!init.ok) {
    console.error(
      `[debug-smoke] cliente thick indisponível (${init.code}) em ${CLIENT_DIR}.\n` +
      'Rode `npm run vendor:instantclient` ou defina OCTOBASE_CLIENT_LIB_DIR. ' +
      'No Linux, exporte LD_LIBRARY_PATH começando com essa pasta e repita ' +
      '(o loader não aceita mudança depois do processo iniciado).',
    );
    process.exit(2);
  }
  if (oracledb.thin !== false) {
    console.error('[debug-smoke] oracledb.thin !== false; abortando (thin não é suportado).');
    process.exit(2);
  }
  console.log(`[debug-smoke] thick mode: ${init.version} (${CLIENT_DIR})`);
}

startThickClient();

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;

const RUN_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const startedAt = new Date().toISOString();
const checks = [];
const log = [];

function note(line) {
  log.push(line);
  if (process.env.QC_SMOKE_VERBOSE) console.log(`   · ${line}`);
}

function errorInfo(error) {
  return {
    message: String(error?.message ?? error),
    code: error?.code ?? null,
    errorNum: error?.errorNum ?? null,
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const evidence = (await fn()) ?? {};
    checks.push({ name, status: 'pass', evidence, elapsedMs: Date.now() - t0 });
    console.log(`[PASS] ${name} (${Date.now() - t0} ms)`);
    return evidence;
  } catch (error) {
    const info = errorInfo(error);
    checks.push({
      name,
      status: 'fail',
      error: info,
      elapsedMs: Date.now() - t0,
    });
    console.error(`[FAIL] ${name}: ${info.message}`);
    throw error;
  }
}

async function connect(label, clientId) {
  const conn = await oracledb.getConnection({
    user: CONFIG.user,
    password: CONFIG.password,
    connectString: CONFIG.connectString,
  });
  conn.callTimeout = 0;
  await conn.execute(
    `begin
       dbms_application_info.set_module('OctoBase', 'Smoke');
       dbms_session.set_identifier(:id);
     end;`,
    { id: clientId },
  );
  const r = await conn.execute(
    `select sid, serial# from v$session
      where sid = sys_context('USERENV','SID')`,
  );
  const row = r.rows?.[0] ?? {};
  return {
    label,
    conn,
    sid: Number(row.SID ?? 0),
    serial: Number(row['SERIAL#'] ?? 0),
  };
}

async function closeConn(session) {
  if (!session?.conn) return;
  try {
    await session.conn.close();
  } catch {
    /* já caiu */
  }
}

/** openSession do motor de produção: duas conexões por debug, com o mesmo
    CLIENT_IDENTIFIER do app. Duplicação consciente: `electron/main.ts` importa
    Electron e não é carregável pelo smoke; o contrato de sessão é validado por
    este script e pelos testes de `debugSession`. */
async function openDebugSession(kind, debugId, input) {
  const label = kind === 'target' ? 'debug-target' : 'debug-sup';
  const conn = await oracledb.getConnection({
    user: CONFIG.user,
    password: CONFIG.password,
    connectString: CONFIG.connectString,
  });
  conn.callTimeout = 0;
  const clientId = `octobase:${label}:${debugId}`;
  await conn.execute(
    `begin
       dbms_application_info.set_module('OctoBase', 'DBMS_DEBUG');
       dbms_session.set_identifier(:id);
     end;`,
    { id: clientId },
  );
  const r = await conn.execute(
    `select sid, serial# from v$session
      where sid = sys_context('USERENV','SID')`,
  );
  const row = r.rows?.[0] ?? {};
  return {
    sessionId: clientId,
    sid: Number(row.SID ?? 0),
    serial: Number(row['SERIAL#'] ?? 0),
    conn,
    close: async () => {
      try {
        await conn.close();
      } catch {
        /* já caiu */
      }
    },
  };
}

function makeDeps() {
  const registry = new DebugRegistry();
  return {
    registry,
    openSession: openDebugSession,
    synchronizeTimeoutMs: CONFIG.timeoutMs,
    teardownTimeoutMs: 5000,
    log: (line) => note(line),
  };
}

async function findLine(observer, name, type, marker) {
  const r = await observer.conn.execute(
    `select line
       from all_source
      where owner = :owner and name = :name and type = :type
        and text like :marker
      order by line`,
    {
      owner: CONFIG.user.toUpperCase(),
      name,
      type,
      marker: `%${marker}%`,
    },
  );
  const line = Number(r.rows?.[0]?.LINE ?? 0);
  assert(line > 0, `marcador "${marker}" não encontrado em ${name} (${type})`);
  return line;
}

async function objectExists(observer, name, type) {
  const r = await observer.conn.execute(
    `select count(*) as n from all_objects
      where owner = :owner and object_name = :name and object_type = :type`,
    { owner: CONFIG.user.toUpperCase(), name, type },
  );
  return Number(r.rows?.[0]?.N ?? 0) > 0;
}

async function debugSessionCount(observer) {
  const r = await observer.conn.execute(
    `select count(*) as n from v$session
      where client_identifier like 'octobase:debug-%'
        and username = user`,
  );
  return Number(r.rows?.[0]?.N ?? 0);
}

async function targetTaddr(observer, sid) {
  const r = await observer.conn.execute(
    `select taddr from v$session where sid = :sid`,
    { sid },
  );
  const raw = r.rows?.[0]?.TADDR;
  if (raw == null) return null;
  return Buffer.isBuffer(raw) ? raw.toString('hex') : String(raw);
}

async function waitDebugSessionsGone(observer, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let count = await debugSessionCount(observer);
  while (count > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    count = await debugSessionCount(observer);
  }
  return count;
}

async function smokeLogCount(observer) {
  const r = await observer.conn.execute(`select count(*) as n from dbg_smoke_log`);
  return Number(r.rows?.[0]?.N ?? 0);
}

async function ensureSetup(observer) {
  const required = [
    ['DBG_SMOKE_PROC', 'PROCEDURE'],
    ['DBG_SMOKE_PKG', 'PACKAGE'],
    ['DBG_SMOKE_PKG', 'PACKAGE BODY'],
    ['DBG_SMOKE_ERR', 'PROCEDURE'],
    ['DBG_SMOKE_FUNC', 'FUNCTION'],
    ['DBG_SMOKE_EXTERNAL', 'PROCEDURE'],
    ['DBG_SMOKE_CALLER', 'PROCEDURE'],
    ['DBG_SMOKE_PARENT_NODEBUG', 'PROCEDURE'],
    ['DBG_SMOKE_CHILD_NODEBUG', 'PROCEDURE'],
    ['DBG_SMOKE_TYPES', 'PROCEDURE'],
    ['DBG_SMOKE_TYPES_IN', 'PROCEDURE'],
    ['DBG_SMOKE_LOG', 'TABLE'],
  ];
  for (const [name, type] of required) {
    assert(
      await objectExists(observer, name, type),
      `${name} (${type}) ausente — rode scripts/setup-debug-test.sql como DBA`,
    );
  }
  const external = await observer.conn.execute(
    `select count(*) as n
       from all_objects
      where owner = 'QC_DEBUG_EXT' and object_name = 'EXT_PROC'
        and object_type = 'PROCEDURE'`,
  );
  assert(
    Number(external.rows?.[0]?.N ?? 0) > 0,
    'QC_DEBUG_EXT.EXT_PROC ausente — rode scripts/setup-debug-test.sql como DBA',
  );
  return required.length + 1;
}

function targetCall(name, extra = {}) {
  return buildTargetCall({
    owner: CONFIG.user,
    name,
    type: extra.type ?? 'PROCEDURE',
    subprogram: extra.subprogram,
    returnType: extra.returnType,
    values: extra.values,
  });
}

async function startSmokeDebug(deps, name, extra = {}) {
  const type = extra.type ?? 'PROCEDURE';
  const call = targetCall(name, extra);
  return startDebugSession(deps, {
    tabId: extra.tabId ?? `smoke-${name.toLowerCase()}`,
    connectionId: 'smoke',
    owner: CONFIG.user.toUpperCase(),
    name,
    type,
    subprogram: extra.subprogram,
    returnType: extra.returnType,
    targetSql: call.sql,
    targetBinds: call.binds,
    breakpoints: extra.breakpoints ?? [],
    oerBreakpoints: extra.oerBreakpoints ?? [],
  });
}

function stopInfo(stop) {
  const ri = stop?.runInfo ?? {};
  return {
    reason: ri.reason,
    reasonName: ri.reasonName,
    owner: ri.program?.owner ?? null,
    unit: ri.program?.name ?? null,
    line: ri.line ?? ri.program?.line ?? null,
    terminated: ri.terminated,
    oer: ri.oer,
  };
}

function variableStatuses(results) {
  const out = {};
  for (const item of results ?? []) {
    out[item.name] = { status: item.status, present: item.value != null };
  }
  return out;
}

async function main() {
  const observer = await connect('observer', `octobase:smoke:${RUN_ID}`);
  const deps = makeDeps();
  let started = null;
  let lastStop = null;
  try {
    await check('setup: objetos dbg_smoke_*', async () => {
      const objects = await ensureSetup(observer);
      return { objects };
    });

    await check('setup: log limpo', async () => {
      await observer.conn.execute(`delete from dbg_smoke_log`);
      await observer.conn.execute(`commit`);
      return { rows: await smokeLogCount(observer) };
    });

    await check('preflight DBMS_DEBUG', async () => {
      const pre = await preflight(observer.conn, {
        owner: CONFIG.user.toUpperCase(),
        name: 'DBG_SMOKE_PROC',
        type: 'PROCEDURE',
      });
      assert(pre.ok, pre.message || 'preflight falhou');
      assert(pre.probe?.major != null, 'PROBE_VERSION ausente');
      return {
        probe: pre.probe?.version,
        debugInfo: pre.debugInfo,
        optimizeLevel: pre.optimizeLevel,
      };
    });

    await check('compile debug (proc/pkg/err/types)', async () => {
      const targets = [
        ['DBG_SMOKE_PROC', 'PROCEDURE'],
        ['DBG_SMOKE_PKG', 'PACKAGE BODY'],
        ['DBG_SMOKE_PKG', 'PACKAGE'],
        ['DBG_SMOKE_ERR', 'PROCEDURE'],
        ['DBG_SMOKE_FUNC', 'FUNCTION'],
        ['DBG_SMOKE_EXTERNAL', 'PROCEDURE'],
        ['DBG_SMOKE_CALLER', 'PROCEDURE'],
        ['DBG_SMOKE_PARENT_NODEBUG', 'PROCEDURE'],
        ['DBG_SMOKE_TYPES', 'PROCEDURE'],
        ['DBG_SMOKE_TYPES_IN', 'PROCEDURE'],
      ];
      for (const [name, type] of targets) {
        const res = await compileForDebug(observer.conn, {
          owner: CONFIG.user.toUpperCase(),
          name,
          type,
        });
        assert(res.ok, `${name} (${type}): ${res.error || 'compilação falhou'}`);
      }
      return { targets: targets.length };
    });

    const procLine = await findLine(
      observer,
      'DBG_SMOKE_PROC',
      'PROCEDURE',
      'SMOKE: proc',
    );
    const innerLine = await findLine(
      observer,
      'DBG_SMOKE_PKG',
      'PACKAGE BODY',
      'SMOKE: pkg_inner',
    );
    const typesLine = await findLine(
      observer,
      'DBG_SMOKE_TYPES',
      'PROCEDURE',
      'SMOKE: types',
    );
    const typesInLine = await findLine(
      observer,
      'DBG_SMOKE_TYPES_IN',
      'PROCEDURE',
      'SMOKE: types_in',
    );
    const funcLine = await findLine(
      observer,
      'DBG_SMOKE_FUNC',
      'FUNCTION',
      'SMOKE: func',
    );
    const innerVarcharLine = await findLine(
      observer,
      'DBG_SMOKE_PKG',
      'PACKAGE BODY',
      'SMOKE: pkg_inner_varchar',
    );
    const boolLine = await findLine(
      observer,
      'DBG_SMOKE_PKG',
      'PACKAGE BODY',
      'SMOKE: pkg_bool',
    );
    const callerCallLine = await findLine(
      observer,
      'DBG_SMOKE_CALLER',
      'PROCEDURE',
      'SMOKE: caller_call',
    );
    const callerAfterLine = await findLine(
      observer,
      'DBG_SMOKE_CALLER',
      'PROCEDURE',
      'SMOKE: caller_after',
    );
    const externalCallLine = await findLine(
      observer,
      'DBG_SMOKE_EXTERNAL',
      'PROCEDURE',
      'SMOKE: external_call',
    );
    const externalAfterLine = await findLine(
      observer,
      'DBG_SMOKE_EXTERNAL',
      'PROCEDURE',
      'SMOKE: external_after',
    );
    const parentNodebugCallLine = await findLine(
      observer,
      'DBG_SMOKE_PARENT_NODEBUG',
      'PROCEDURE',
      'SMOKE: parent_nodebug_call',
    );

    await check('start/continue/stepOver/stepInto + variáveis + pilha', async () => {
      started = await startSmokeDebug(deps, 'DBG_SMOKE_PROC', {
        values: [
          { name: 'P1', dataType: 'NUMBER', mode: 'IN', value: 7 },
          {
            name: 'P2',
            dataType: 'VARCHAR2(100)',
            mode: 'IN OUT',
            value: 'abc',
            hasValue: true,
          },
          { name: 'P3', dataType: 'NUMBER', mode: 'OUT' },
        ],
        breakpoints: [
          {
            namespace: 1,
            name: 'DBG_SMOKE_PROC',
            owner: CONFIG.user.toUpperCase(),
            line: procLine,
          },
          {
            namespace: 2,
            name: 'DBG_SMOKE_PKG',
            owner: CONFIG.user.toUpperCase(),
            line: innerLine,
          },
        ],
      });
      lastStop = await continueDebugSession(deps, started.debugId, 0, 14);
      assert(lastStop.stop.runInfo.reason === 3, 'não parou no breakpoint da proc');
      assert(Number(lastStop.stop.runInfo.line) === procLine, 'linha da proc divergente');

      lastStop = await continueDebugSession(
        deps,
        started.debugId,
        DEBUG_BREAKFLAGS.nextLine,
        14,
      );
      assert(Number(lastStop.stop.runInfo.line) > procLine, 'stepOver não avançou');

      lastStop = await continueDebugSession(
        deps,
        started.debugId,
        DEBUG_BREAKFLAGS.anyCall,
        14,
      );
      const into = stopInfo(lastStop.stop);
      assert(into.unit === 'DBG_SMOKE_PKG', `stepInto não entrou no package (${into.unit})`);
      /* reason_enter (6) para na declaração do subprograma, antes da primeira
         instrução executável (linha 2). O breakpoint da linha 5 é atingido no
         CONTINUE seguinte. */
      assert(into.reason === 6, `stepInto reason=${into.reasonName}, esperado reason_enter`);

      lastStop = await continueDebugSession(deps, started.debugId, 0, 14);
      const atBreakpoint = stopInfo(lastStop.stop);
      assert(
        atBreakpoint.reason === 3 && atBreakpoint.line === innerLine,
        `continue pós-stepInto linha ${atBreakpoint.line}, esperado ${innerLine}`,
      );

      const vars = await debugVariables(
        deps,
        started.debugId,
        ['P_VALUE', 'L_TOTAL'],
        0,
      );
      const statuses = variableStatuses(vars);
      assert(statuses.P_VALUE?.status === 'success', 'P_VALUE indisponível');
      assert(statuses.L_TOTAL?.status === 'success', 'L_TOTAL indisponível');

      const bt = await debugBacktrace(deps, started.debugId);
      const names = (bt.frames ?? []).map((frame) => frame.name);
      assert(names.includes('DBG_SMOKE_PROC'), 'pilha sem DBG_SMOKE_PROC');
      assert(names.includes('DBG_SMOKE_PKG'), 'pilha sem DBG_SMOKE_PKG');

      return {
        procLine,
        innerLine,
        stepInto: into,
        variables: statuses,
        backtrace: { source: bt.source, frames: names },
      };
    });

    await check('stop suspenso: TADDR aberto, rollback e 0 sessões', async () => {
      const taddr = await targetTaddr(observer, started.target.sid);
      assert(taddr, 'TADDR nulo — a transação do alvo não foi observada');
      const stopped = await stopDebugSession(deps, started.debugId);
      assert(stopped.ok, 'Stop não confirmou o close das duas sessões');
      started = null;
      const rows = await smokeLogCount(observer);
      assert(rows === 0, `dbg_smoke_log tem ${rows} linha(s) — rollback falhou`);
      const sessions = await waitDebugSessionsGone(observer);
      assert(sessions === 0, `${sessions} sessão(ões) octobase:debug-% viva(s)`);
      return { taddr: true, stopped, rows, sessions };
    });

    await check('params: overloads reais via ALL_ARGUMENTS (INNER NUMBER/VARCHAR2)', async () => {
      const owner = CONFIG.user.toUpperCase();
      const list = await paramDescriptors(observer.conn, {
        owner,
        name: 'DBG_SMOKE_PKG',
        type: 'PACKAGE',
      });
      assert(list.kind === 'subprograms', `payload=${list.kind}`);
      const inners = new Map(
        list.subprograms
          .filter((item) => item.name === 'INNER')
          .map((item) => [item.overload ?? '', item]),
      );
      assert(inners.size === 2, `overloads de INNER=${inners.size}`);
      const types = [];
      for (const [overload] of inners) {
        const payload = await paramDescriptors(observer.conn, {
          owner,
          name: 'DBG_SMOKE_PKG',
          type: 'PACKAGE',
          subprogram: 'INNER',
          overload,
        });
        assert(payload.kind === 'parameters', `INNER/${overload} payload=${payload.kind}`);
        assert(
          (payload.overloads ?? []).length === 2,
          `overloads descritos=${(payload.overloads ?? []).length}`,
        );
        const parameter = (payload.parameters ?? []).find(
          (item) => item.name === 'P_VALUE',
        );
        assert(parameter, `INNER/${overload} sem P_VALUE`);
        types.push(String(parameter.dataType).toUpperCase());
      }
      assert(
        types.some((type) => type.startsWith('NUMBER')),
        `sem overload NUMBER (${types.join(', ')})`,
      );
      assert(
        types.some((type) => type.startsWith('VARCHAR2')),
        `sem overload VARCHAR2 (${types.join(', ')})`,
      );
      return { overloads: inners.size, types };
    });

    await check('function: breakpoint no corpo e returnValue', async () => {
      const fnStarted = await startSmokeDebug(deps, 'DBG_SMOKE_FUNC', {
        type: 'FUNCTION',
        returnType: 'NUMBER',
        tabId: 'smoke-func',
        values: [
          { name: 'P_VALUE', dataType: 'NUMBER', mode: 'IN', value: 7 },
        ],
        breakpoints: [
          {
            namespace: 1,
            name: 'DBG_SMOKE_FUNC',
            owner: CONFIG.user.toUpperCase(),
            line: funcLine,
          },
        ],
      });
      const hit = await continueDebugSession(deps, fnStarted.debugId, 0, 14);
      assert(hit.stop.runInfo.reason === 3, 'function não parou no breakpoint');
      assert(Number(hit.stop.runInfo.line) === funcLine, 'linha da function divergente');
      const vars = await debugVariables(deps, fnStarted.debugId, ['P_VALUE'], 0);
      assert(variableStatuses(vars).P_VALUE?.status === 'success', 'P_VALUE indisponível');
      const finish = await continueDebugSession(deps, fnStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `function não terminou (${finish.state})`);
      assert(Number(finish.returnValue) === 21, `returnValue=${finish.returnValue}`);
      return {
        hit: stopInfo(hit.stop),
        returnValue: finish.returnValue,
      };
    });

    await check('package: overload VARCHAR2 executa e para no corpo', async () => {
      const pkgStarted = await startSmokeDebug(deps, 'DBG_SMOKE_PKG', {
        type: 'PACKAGE',
        subprogram: 'INNER',
        tabId: 'smoke-pkg-varchar',
        values: [
          {
            name: 'P_VALUE',
            dataType: 'VARCHAR2(100)',
            mode: 'IN',
            value: 'abc',
          },
        ],
        breakpoints: [
          {
            namespace: 2,
            name: 'DBG_SMOKE_PKG',
            owner: CONFIG.user.toUpperCase(),
            line: innerVarcharLine,
          },
        ],
      });
      const hit = await continueDebugSession(deps, pkgStarted.debugId, 0, 14);
      assert(hit.stop.runInfo.reason === 3, 'package não parou no breakpoint');
      assert(
        Number(hit.stop.runInfo.line) === innerVarcharLine,
        `linha do overload VARCHAR2=${hit.stop.runInfo.line}`,
      );
      const vars = await debugVariables(
        deps,
        pkgStarted.debugId,
        ['P_VALUE', 'L_TEXT'],
        0,
      );
      const statuses = variableStatuses(vars);
      assert(statuses.P_VALUE?.status === 'success', 'P_VALUE indisponível');
      assert(statuses.L_TEXT?.status === 'success', 'L_TEXT indisponível');
      const finish = await continueDebugSession(deps, pkgStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `package não terminou (${finish.state})`);
      return {
        hit: stopInfo(hit.stop),
        variables: statuses,
      };
    });

    await check('package body: SET a quente resolve slot, DELETE limpa e não para', async () => {
      const started = await startSmokeDebug(deps, 'DBG_SMOKE_PKG', {
        type: 'PACKAGE',
        subprogram: 'INNER',
        tabId: 'smoke-pkg-slot',
        values: [
          {
            name: 'P_VALUE',
            dataType: 'VARCHAR2(100)',
            mode: 'IN',
            value: 'slot',
          },
        ],
      });
      const program = {
        namespace: 2,
        name: 'DBG_SMOKE_PKG',
        owner: CONFIG.user.toUpperCase(),
      };
      /* B3/POC: SET pode devolver breakpoint#=0; o slot efetivo é o índice de
         SHOW_BREAKPOINTS e precisa ser positivo para DELETE funcionar. */
      const set = await debugBreakpoint(
        deps,
        started.debugId,
        'set',
        program,
        innerVarcharLine,
      );
      assert(set.verified, `SET não verificado (${set.reason ?? 'sem motivo'})`);
      assert(
        set.breakpoint != null && set.breakpoint > 0,
        `slot efetivo inválido: ${set.breakpoint}`,
      );
      const deleted = await debugBreakpoint(
        deps,
        started.debugId,
        'delete',
        program,
        innerVarcharLine,
      );
      assert(deleted.verified, `DELETE não confirmado (${deleted.reason ?? 'sem motivo'})`);
      const finish = await continueDebugSession(deps, started.debugId, 0, 14);
      assert(
        finish.state === 'ended',
        `sessão não encerrou após DELETE (${finish.state}); breakpoint fantasma?`,
      );
      return {
        slot: set.breakpoint,
        deleted: deleted.breakpoint,
        state: finish.state,
      };
    });

    await check('BOOLEAN IN/OUT via DIUTIL: TRUE -> FALSE', async () => {
      const boolStarted = await startSmokeDebug(deps, 'DBG_SMOKE_PKG', {
        type: 'PACKAGE',
        subprogram: 'BOOL_ROUNDTRIP',
        tabId: 'smoke-bool',
        values: [
          { name: 'P_IN', dataType: 'BOOLEAN', mode: 'IN', value: true },
          { name: 'P_OUT', dataType: 'BOOLEAN', mode: 'OUT' },
        ],
        breakpoints: [
          {
            namespace: 2,
            name: 'DBG_SMOKE_PKG',
            owner: CONFIG.user.toUpperCase(),
            line: boolLine,
          },
        ],
      });
      const hit = await continueDebugSession(deps, boolStarted.debugId, 0, 14);
      assert(hit.stop.runInfo.reason === 3, 'BOOLEAN não parou no breakpoint');
      assert(Number(hit.stop.runInfo.line) === boolLine, 'linha do BOOLEAN divergente');
      const before = await debugVariables(
        deps,
        boolStarted.debugId,
        ['P_IN', 'P_OUT'],
        0,
      );
      const beforeByName = Object.fromEntries(before.map((item) => [item.name, item]));
      assert(beforeByName.P_IN?.status === 'success', 'P_IN indisponível');
      assert(
        /^(TRUE|1)$/i.test(String(beforeByName.P_IN?.value)),
        `P_IN=${beforeByName.P_IN?.value}`,
      );
      const step = await continueDebugSession(
        deps,
        boolStarted.debugId,
        DEBUG_BREAKFLAGS.nextLine,
        14,
      );
      assert(step.state === 'suspended', `stepOver BOOLEAN=${step.state}`);
      assert(Number(step.stop.runInfo.line) > boolLine, 'stepOver BOOLEAN não avançou');
      const after = await debugVariables(
        deps,
        boolStarted.debugId,
        ['P_OUT'],
        0,
      );
      const afterOut = after.find((item) => item.name === 'P_OUT');
      assert(afterOut?.status === 'success', `P_OUT status=${afterOut?.status}`);
      assert(
        /^(FALSE|0)$/i.test(String(afterOut?.value)),
        `P_OUT=${afterOut?.value}`,
      );
      const finish = await continueDebugSession(deps, boolStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `BOOLEAN não terminou (${finish.state})`);
      return {
        hit: stopInfo(hit.stop),
        before: variableStatuses(before),
        after: variableStatuses(after),
      };
    });

    await check('stepOut: volta ao chamador na linha seguinte à chamada', async () => {
      const owner = CONFIG.user.toUpperCase();
      const soStarted = await startSmokeDebug(deps, 'DBG_SMOKE_CALLER', {
        tabId: 'smoke-stepout',
        breakpoints: [
          {
            namespace: 1,
            name: 'DBG_SMOKE_CALLER',
            owner,
            line: callerCallLine,
          },
          {
            namespace: 2,
            name: 'DBG_SMOKE_PKG',
            owner,
            line: innerLine,
          },
        ],
      });
      let stop = await continueDebugSession(deps, soStarted.debugId, 0, 14);
      assert(Number(stop.stop.runInfo.line) === callerCallLine, 'não parou na chamada');
      stop = await continueDebugSession(
        deps,
        soStarted.debugId,
        DEBUG_BREAKFLAGS.anyCall,
        14,
      );
      const entered = stopInfo(stop.stop);
      assert(
        entered.unit === 'DBG_SMOKE_PKG' && entered.reason === 6,
        `stepInto=${entered.unit}/${entered.reasonName}`,
      );
      stop = await continueDebugSession(deps, soStarted.debugId, 0, 14);
      assert(Number(stop.stop.runInfo.line) === innerLine, 'não parou no corpo do package');
      stop = await continueDebugSession(
        deps,
        soStarted.debugId,
        breakflagsForDebugCommand('stepOut'),
        14,
      );
      const out = stopInfo(stop.stop);
      assert(
        stop.state === 'suspended',
        `stepOut encerrou a sessão (${stop.state}/${out.reasonName})`,
      );
      assert(
        out.unit === 'DBG_SMOKE_CALLER' && out.line === callerAfterLine,
        `stepOut parou em ${out.unit}:${out.line}, esperado DBG_SMOKE_CALLER:${callerAfterLine}`,
      );
      assert(out.reason === 8, `stepOut reason=${out.reasonName}, esperado reason_finish`);
      const finish = await continueDebugSession(deps, soStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `stepOut não terminou (${finish.state})`);
      return {
        entered,
        stepOut: out,
        callerAfterLine,
      };
    });

    await check('stepInto dependência sem debug info: Start compila com debug', async () => {
      const owner = CONFIG.user.toUpperCase();
      /* Garante o cenário “filho sem debug info” mesmo após um smoke anterior
         que o tenha compilado. */
      await observer.conn.execute(
        `alter procedure dbg_smoke_child_nodebug compile plsql_debug=false plsql_optimize_level=2`,
      );
      const settings = async () => {
        const r = await observer.conn.execute(
          `select plsql_debug, plsql_optimize_level
             from all_plsql_object_settings
            where owner = :owner and name = 'DBG_SMOKE_CHILD_NODEBUG'
              and type = 'PROCEDURE'`,
          { owner },
        );
        const row = r.rows?.[0] ?? {};
        return {
          debug: String(row.PLSQL_DEBUG ?? '').toUpperCase(),
          optimize: Number(row.PLSQL_OPTIMIZE_LEVEL),
        };
      };
      const before = await settings();
      assert(before.debug === 'FALSE' && before.optimize === 2, `filho já estava debug (${JSON.stringify(before)})`);

      const dependencies = await compileDependenciesForDebug(observer.conn, {
        owner,
        name: 'DBG_SMOKE_PARENT_NODEBUG',
        type: 'PROCEDURE',
      });
      assert(dependencies.ok, `dependências falharam: ${JSON.stringify(dependencies.failed)}`);
      assert(
        dependencies.compiled.some((dep) => dep.name === 'DBG_SMOKE_CHILD_NODEBUG'),
        `filho não compilado: ${JSON.stringify(dependencies)}`,
      );
      const after = await settings();
      assert(after.debug === 'TRUE' && after.optimize === 1, `filho sem debug após compilar (${JSON.stringify(after)})`);

      const startedChild = await startSmokeDebug(deps, 'DBG_SMOKE_PARENT_NODEBUG', {
        tabId: 'smoke-nodebug-dependency',
        breakpoints: [
          {
            namespace: 1,
            name: 'DBG_SMOKE_PARENT_NODEBUG',
            owner,
            line: parentNodebugCallLine,
          },
        ],
      });
      let stop = await continueDebugSession(deps, startedChild.debugId, 0, 14);
      assert(Number(stop.stop.runInfo.line) === parentNodebugCallLine, 'não parou na chamada');
      stop = await continueDebugSession(
        deps,
        startedChild.debugId,
        breakflagsForDebugCommand('stepInto'),
        14,
      );
      const into = stopInfo(stop.stop);
      assert(
        stop.state === 'suspended' &&
          into.reason === 6 &&
          into.unit === 'DBG_SMOKE_CHILD_NODEBUG',
        `stepInto não entrou no filho (${into.unit}/${into.reasonName})`,
      );
      const finish = await continueDebugSession(deps, startedChild.debugId, 0, 14);
      assert(finish.state === 'ended', `filho não terminou (${finish.state})`);
      return {
        before,
        after,
        compiled: dependencies.compiled,
        stepInto: into,
      };
    });

    await check('skip externo real: Step Into em QC_DEBUG_EXT é ignorado', async () => {
      const extStarted = await startSmokeDebug(deps, 'DBG_SMOKE_EXTERNAL', {
        tabId: 'smoke-external',
        breakpoints: [
          {
            namespace: 1,
            name: 'DBG_SMOKE_EXTERNAL',
            owner: CONFIG.user.toUpperCase(),
            line: externalCallLine,
          },
        ],
      });
      let stop = await continueDebugSession(deps, extStarted.debugId, 0, 14);
      assert(
        Number(stop.stop.runInfo.line) === externalCallLine,
        'não parou na chamada externa',
      );
      stop = await continueDebugSessionWithSkip(
        deps,
        extStarted.debugId,
        breakflagsForDebugCommand('stepInto'),
        14,
        true,
      );
      assert(stop.skippedExternal, 'skip externo não foi registrado');
      assert(
        String(stop.skippedExternal.owner).toUpperCase() === 'QC_DEBUG_EXT',
        `owner pulado=${stop.skippedExternal.owner}`,
      );
      assert(
        String(stop.skippedExternal.unit).toUpperCase() === 'EXT_PROC',
        `unit pulada=${stop.skippedExternal.unit}`,
      );
      const resumed = stopInfo(stop.stop);
      assert(
        resumed.unit === 'DBG_SMOKE_EXTERNAL' &&
          resumed.line === externalAfterLine,
        `skip parou em ${resumed.unit}:${resumed.line}`,
      );
      const finish = await continueDebugSession(deps, extStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `skip externo não terminou (${finish.state})`);
      return {
        skippedExternal: stop.skippedExternal,
        resumed,
      };
    });

    await check('OER 1403: reason 26 + máscara 46 + remoção', async () => {
      const errStarted = await startSmokeDebug(deps, 'DBG_SMOKE_ERR', {
        oerBreakpoints: [1403],
      });
      const hit = await continueDebugSession(deps, errStarted.debugId, 0, 14);
      assert(hit.stop.runInfo.reason === 26, `reason=${hit.stop.runInfo.reasonName}`);
      assert(Number(hit.stop.runInfo.oer) === 1403, `oer=${hit.stop.runInfo.oer}`);

      const removed = await debugOerBreakpoint(
        deps,
        errStarted.debugId,
        'remove',
        1403,
      );
      assert((removed.oers ?? []).length === 0, 'OER não removido');
      const finish = await continueDebugSession(deps, errStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `OER não terminou (${finish.state})`);
      return {
        hit: stopInfo(hit.stop),
        removed: removed.oers,
        finish: finish.state,
      };
    });

    await check('matriz P5: BOOLEAN/RAW/CLOB/BLOB/TIMESTAMP', async () => {
      const typesStarted = await startSmokeDebug(deps, 'DBG_SMOKE_TYPES', {
        breakpoints: [
          {
            namespace: 1,
            name: 'DBG_SMOKE_TYPES',
            owner: CONFIG.user.toUpperCase(),
            line: typesLine,
          },
        ],
      });
      const hit = await continueDebugSession(deps, typesStarted.debugId, 0, 14);
      assert(Number(hit.stop.runInfo.line) === typesLine, 'não parou no breakpoint de types');

      const results = await debugVariables(
        deps,
        typesStarted.debugId,
        [
          'V_NUMBER',
          'V_VARCHAR',
          'V_DATE',
          'V_TIMESTAMP',
          'V_INTERVAL',
          'V_ROWID',
          'V_CLOB',
          'V_BLOB',
          'V_RAW',
          'V_BOOL',
          'V_NULL',
        ],
        0,
      );
      const byName = Object.fromEntries(results.map((item) => [item.name, item]));
      for (const name of [
        'V_NUMBER',
        'V_VARCHAR',
        'V_TIMESTAMP',
        'V_INTERVAL',
        'V_ROWID',
        'V_CLOB',
        'V_BLOB',
        'V_RAW',
      ]) {
        assert(byName[name]?.status === 'success', `${name} indisponível`);
      }
      assert(
        ['1', 'TRUE', 'true'].includes(String(byName.V_BOOL?.value)),
        `V_BOOL inesperado (${byName.V_BOOL?.status})`,
      );
      assert(
        String(byName.V_CLOB?.value).includes('length='),
        'V_CLOB sem descritor de tamanho',
      );
      assert(
        /deadbeef/i.test(String(byName.V_RAW?.value)),
        'V_RAW não contém DEADBEEF',
      );
      const finish = await continueDebugSession(deps, typesStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `types não terminou (${finish.state})`);
      return {
        statuses: variableStatuses(results),
        matrix: ['BOOLEAN', 'RAW', 'CLOB', 'BLOB', 'TIMESTAMP', 'INTERVAL', 'ROWID', 'NULL'],
      };
    });

    await check('entrada RAW/BLOB em hex (X\'...\'/0x...)', async () => {
      const inStarted = await startSmokeDebug(deps, 'DBG_SMOKE_TYPES_IN', {
        values: [
          { name: 'P_RAW', dataType: 'RAW(8)', mode: 'IN', value: "X'DEADBEEF'" },
          { name: 'P_BLOB', dataType: 'BLOB', mode: 'IN', value: '0xABAB' },
          { name: 'P_OUT', dataType: 'VARCHAR2(100)', mode: 'OUT' },
        ],
        breakpoints: [
          {
            namespace: 1,
            name: 'DBG_SMOKE_TYPES_IN',
            owner: CONFIG.user.toUpperCase(),
            line: typesInLine,
          },
        ],
      });
      const hit = await continueDebugSession(deps, inStarted.debugId, 0, 14);
      assert(Number(hit.stop.runInfo.line) === typesInLine, 'não parou em types_in');
      const results = await debugVariables(
        deps,
        inStarted.debugId,
        ['P_RAW', 'P_BLOB'],
        0,
      );
      const byName = Object.fromEntries(results.map((item) => [item.name, item]));
      assert(byName.P_RAW?.status === 'success', 'P_RAW indisponível');
      assert(byName.P_BLOB?.status === 'success', 'P_BLOB indisponível');
      assert(/deadbeef/i.test(String(byName.P_RAW?.value)), 'P_RAW não é DEADBEEF');
      assert(
        /abab/i.test(String(byName.P_BLOB?.value)),
        'P_BLOB não contém ABAB',
      );
      const finish = await continueDebugSession(deps, inStarted.debugId, 0, 14);
      assert(finish.state === 'ended', `types_in não terminou (${finish.state})`);
      return {
        statuses: variableStatuses(results),
        matrix: ['RAW IN', 'BLOB IN'],
      };
    });

    await check('teto de 3 debugs: 4º start devolve E_DEBUG_LIMIT', async () => {
      const capStarted = [];
      const capValues = [
        { name: 'P1', dataType: 'NUMBER', mode: 'IN', value: 7 },
        {
          name: 'P2',
          dataType: 'VARCHAR2(100)',
          mode: 'IN OUT',
          value: 'abc',
          hasValue: true,
        },
        { name: 'P3', dataType: 'NUMBER', mode: 'OUT' },
      ];
      for (let index = 0; index < 3; index++) {
        capStarted.push(
          await startSmokeDebug(deps, 'DBG_SMOKE_PROC', {
            tabId: `smoke-cap-${index}`,
            values: capValues,
            breakpoints: [],
          }),
        );
      }
      let limit = null;
      try {
        await startSmokeDebug(deps, 'DBG_SMOKE_PROC', {
          tabId: 'smoke-cap-limit',
          values: capValues,
          breakpoints: [],
        });
      } catch (error) {
        limit = error;
      }
      assert(limit, '4º debug foi aceito');
      assert(limit.code === 'E_DEBUG_LIMIT', `code=${limit.code}`);
      const active = deps.registry.values().length;
      assert(active === 3, `registry=${active}, esperado 3`);
      for (const item of capStarted) {
        const stopped = await stopDebugSession(deps, item.debugId);
        assert(stopped.ok, `Stop do debug ${item.debugId} falhou`);
      }
      assert(deps.registry.size === 0, 'teto não liberou as vagas');
      return { code: limit.code, active };
    });

    await check('0 sessões octobase:debug-% no fim', async () => {
      const sessions = await waitDebugSessionsGone(observer);
      assert(sessions === 0, `${sessions} sessão(ões) remanescente(s)`);
      return { sessions };
    });
  } finally {
    try {
      if (started) await stopDebugSession(deps, started.debugId);
    } catch {
      /* já encerrado */
    }
    await closeAllDebugSessions(deps).catch(() => undefined);
    await closeConn(observer);
  }
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  exitCode = 1;
  console.error(`Smoke falhou: ${error?.message ?? error}`);
}

const report = {
  runId: RUN_ID,
  startedAt,
  finishedAt: new Date().toISOString(),
  config: {
    user: CONFIG.user,
    connectString: CONFIG.connectString,
  },
  environment: {
    node: process.version,
    oracledb: oracledb.versionString,
    thin: oracledb.thin,
  },
  checks,
  log,
  ok: exitCode === 0,
};
try {
  fs.mkdirSync(path.dirname(CONFIG.reportPath), { recursive: true });
  fs.writeFileSync(CONFIG.reportPath, JSON.stringify(report, null, 2));
  console.log(`Relatório: ${CONFIG.reportPath}`);
} catch (error) {
  console.error(`Não foi possível gravar o relatório: ${error?.message ?? error}`);
  exitCode = 1;
}
process.exit(exitCode);
