#!/usr/bin/env node
/* Suíte E2E estruturada do OctoBase (bloco G3).
 *
 * Sobe o app real (build em `dist/` + `dist-electron/`), usa o `window.api`
 * exposto pelo preload (renderer → preload → IPC → main → Oracle) e executa
 * fixtures JSON versionados em `scripts/e2e/fixtures/` para os domínios
 * DML, DDL, compile e debug. Serve para execução manual ou agendada contra o
 * Oracle de testes; gera relatório JSON e sai com código != 0 em falha.
 *
 * Uso:
 *   npm run build
 *   node scripts/e2e-suite.mjs [opções]
 *
 * Opções:
 *   --help                     mostra esta ajuda
 *   --list                     lista fixtures/cenários sem subir o app
 *   --domain dml,ddl           filtra domínios
 *   --scenario id1,id2         filtra cenários
 *   --connection NOME          conexão salva (padrão: Oracle Docker)
 *   --report CAMINHO           relatório JSON (padrão: .tmp/e2e/report.json)
 *   --port N                   porta CDP (padrão: 9355)
 *   --fixtures DIR             diretório de fixtures
 *   --timeout-ms N             timeout de boot/CDP (padrão: 60000)
 *
 * Modo credenciais (opcional, para host agendado/CI sem perfil salvo):
 *   OCTOBASE_E2E_USER=... OCTOBASE_E2E_PASSWORD=... OCTOBASE_E2E_CONNECT=host:porta/servico
 *   usa perfil temporário em `.tmp/e2e/userdata` e salva a conexão via IPC.
 *   Sem OCTOBASE_E2E_PASSWORD, usa a conexão salva do perfil atual do app.
 *   A senha nunca é impressa nem gravada no relatório.
 */
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Cdp,
  assertClientPresent,
  spawnElectron,
  stopElectron,
  waitFor,
  waitForTarget,
} from './lib/cdp-harness.mjs';
import {
  FIXTURE_VERSION,
  loadFixtures,
  selectScenarios,
  interpolate,
  buildConnectionDraft,
} from './lib/e2e-fixtures.mjs';
import { UiPage, runUiStep } from './e2e/ui-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ELECTRON_BIN = require('electron');
const DEFAULT_FIXTURES = path.join(ROOT, 'scripts', 'e2e', 'fixtures');
const DEFAULT_REPORT = path.join(ROOT, '.tmp', 'e2e', 'report.json');
const DEFAULT_PORT = 9355;
const TEMP_PROFILE = path.join(ROOT, '.tmp', 'e2e', 'userdata');

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function parseArgs(argv) {
  const envPassword = process.env.OCTOBASE_E2E_PASSWORD || '';
  const opts = {
    help: false,
    list: false,
    domains: [],
    scenarios: [],
    connection:
      process.env.OCTOBASE_E2E_CONNECTION || (envPassword ? 'E2E Oracle' : 'Oracle Docker'),
    report: process.env.OCTOBASE_E2E_REPORT || DEFAULT_REPORT,
    port: envInt('OCTOBASE_E2E_PORT', DEFAULT_PORT),
    fixturesDir: process.env.OCTOBASE_E2E_FIXTURES || DEFAULT_FIXTURES,
    timeoutMs: envInt('OCTOBASE_E2E_TIMEOUT_MS', 60000),
    mode: envPassword ? 'env' : 'saved',
    user: process.env.OCTOBASE_E2E_USER || 'QC_DEBUG_TEST',
    password: envPassword,
    connect: process.env.OCTOBASE_E2E_CONNECT || 'localhost:1521/XEPDB1',
  };
  const takeValue = (index, flag) => {
    const value = argv[index + 1];
    if (value == null || value.startsWith('--')) throw new Error(`${flag} exige valor`);
    return value;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--list') opts.list = true;
    else if (arg === '--domain') {
      opts.domains.push(...takeValue(i, arg).split(',').map(v => v.trim()).filter(Boolean));
      i++;
    } else if (arg === '--scenario') {
      opts.scenarios.push(...takeValue(i, arg).split(',').map(v => v.trim()).filter(Boolean));
      i++;
    } else if (arg === '--connection') {
      opts.connection = takeValue(i, arg);
      i++;
    } else if (arg === '--report') {
      opts.report = takeValue(i, arg);
      i++;
    } else if (arg === '--port') {
      opts.port = Number(takeValue(i, arg));
      i++;
    } else if (arg === '--fixtures') {
      opts.fixturesDir = path.resolve(takeValue(i, arg));
      i++;
    } else if (arg === '--timeout-ms') {
      opts.timeoutMs = Number(takeValue(i, arg));
      i++;
    } else {
      throw new Error(`opção desconhecida: ${arg}`);
    }
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
    throw new Error(`porta inválida: ${String(opts.port)}`);
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) {
    throw new Error(`timeout inválido: ${String(opts.timeoutMs)}`);
  }
  return opts;
}

function printHelp() {
  console.log(`Uso: node scripts/e2e-suite.mjs [--help] [--list] [opções]

Suíte E2E estruturada com fixtures versionadas (DML/DDL/compile/debug) contra
o Oracle de testes, via app Electron real + preload IPC.

Opções:
  --help                 esta ajuda
  --list                 lista cenários versionados sem iniciar o app
  --domain a,b           filtra domínios (dml, ddl, compile, debug)
  --scenario a,b         filtra ids de cenário
  --connection NOME      conexão salva (padrão: Oracle Docker; env OCTOBASE_E2E_CONNECTION)
  --report CAMINHO       relatório JSON (padrão: .tmp/e2e/report.json; env OCTOBASE_E2E_REPORT)
  --port N               porta CDP (padrão: ${DEFAULT_PORT}; env OCTOBASE_E2E_PORT)
  --fixtures DIR         diretório de fixtures (padrão: scripts/e2e/fixtures)
  --timeout-ms N         timeout de boot/CDP (padrão: 60000; env OCTOBASE_E2E_TIMEOUT_MS)

Credenciais para host agendado/CI (opcional):
  OCTOBASE_E2E_USER, OCTOBASE_E2E_PASSWORD, OCTOBASE_E2E_CONNECT=host:porta/servico
  Sem OCTOBASE_E2E_PASSWORD, usa a conexão salva do perfil atual do app.
  Requer build pronto (npm run build) e Instant Client em vendor/instantclient.
`);
}

function printList(fixtures) {
  for (const fixture of fixtures) {
    console.log(`${fixture.domain} (${path.basename(fixture.file)}):`);
    for (const scenario of fixture.scenarios) {
      console.log(`  - ${scenario.id} — ${scenario.description}`);
    }
  }
}

function startElectron(opts) {
  if (!fs.existsSync(path.join(ROOT, 'dist-electron', 'main.js')) ||
      !fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('build ausente (dist/profile); rode npm run build antes da suíte E2E');
  }
  const dir = assertClientPresent(ROOT);
  if (opts.mode === 'env') {
    fs.rmSync(TEMP_PROFILE, { recursive: true, force: true });
  }
  return spawnElectron({
    root: ROOT,
    electronBin: ELECTRON_BIN,
    port: opts.port,
    userDataDir: opts.mode === 'env' ? TEMP_PROFILE : null,
    clientDir: dir,
    logLimit: 400,
  }).child;
}

function jsonArg(value) {
  return JSON.stringify(value);
}

function safeText(value, max = 200) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function assertEqual(label, actual, expected) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `${label}: esperado ${safeText(jsonArg(expected), 240)}; recebido ${safeText(jsonArg(actual), 240)}`,
    );
  }
}

function assertContains(label, actual, expected) {
  const haystack = String(actual ?? '');
  const needle = String(expected ?? '');
  if (!haystack.includes(needle)) {
    throw new Error(`${label}: esperado conter ${jsonArg(needle)}; recebido ${jsonArg(safeText(haystack, 240))}`);
  }
}

async function resolveConnection(cdp, opts) {
  if (opts.mode === 'env') {
    const draft = buildConnectionDraft({
      connection: opts.connection,
      user: opts.user,
      password: opts.password,
      connect: opts.connect,
    });
    const saved = await cdp.evaluate(`(async () => {
      const draft = ${jsonArg(draft)};
      return window.api.connectionsSave(draft);
    })()`);
    if (!saved?.id) throw new Error('connectionsSave não devolveu id');
    if (saved.hasPassword === false) throw new Error('conexão temporária não guardou a senha');
    return { id: saved.id, mode: 'env', name: saved.name };
  }
  const list = await cdp.evaluate(`window.api.connectionsList()`);
  const conn = (list?.connections ?? []).find(item => item.name === opts.connection);
  if (!conn) {
    throw new Error(
      `conexão salva "${opts.connection}" não encontrada; salve-a no app ou defina OCTOBASE_E2E_USER/PASSWORD/CONNECT`,
    );
  }
  if (conn.hasPassword === false) {
    throw new Error(
      `conexão "${opts.connection}" não tem senha guardada; salve a senha ou use OCTOBASE_E2E_PASSWORD`,
    );
  }
  return { id: conn.id, mode: 'saved', name: conn.name };
}

async function runCleanup(cdp, sessionId, cleanupSqls, vars) {
  for (const raw of cleanupSqls ?? []) {
    try {
      const sql = interpolate(raw, vars);
      await cdp.evaluate(`window.api.executeScript(${jsonArg(sessionId)}, ${jsonArg(sql)})`);
    } catch {
      /* cleanup é best-effort: o cenário ainda falha se o setup não ficou limpo */
    }
  }
}

function evidenceFromSql(res) {
  const statements = Array.isArray(res?.statements) ? res.statements : [];
  const last = statements[statements.length - 1] ?? {};
  return {
    statementCount: statements.length,
    ok: Boolean(last.ok),
    columns: last.columns ?? [],
    rowCount: (last.rows ?? []).length,
    rows: (last.rows ?? []).slice(0, 5),
    rowsAffected: last.rowsAffected ?? null,
    outcome: last.outcome ?? null,
    outputLines: last.output?.lines ?? [],
    error: last.error ? safeText(last.error, 180) : undefined,
    pendingTx: Boolean(res?.pendingTx),
    txClosed: Boolean(res?.txClosed),
  };
}

async function runSqlStep(cdp, step, ctx) {
  const sql = interpolate(step.sql, ctx.vars);
  const res = await cdp.evaluate(
    `window.api.executeScript(${jsonArg(ctx.sessionId)}, ${jsonArg(sql)})`,
  );
  const statements = Array.isArray(res?.statements) ? res.statements : [];
  if (!statements.length) throw new Error('executeScript não devolveu statements');
  const last = statements[statements.length - 1];
  const expect = step.expect ?? { ok: true };
  if (Object.prototype.hasOwnProperty.call(expect, 'ok')) {
    assertEqual('ok', Boolean(last.ok), Boolean(expect.ok));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'statementCount')) {
    assertEqual('statementCount', statements.length, expect.statementCount);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'columns')) {
    assertEqual('columns', last.columns ?? [], expect.columns);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'rows')) {
    assertEqual('rows', last.rows ?? [], expect.rows);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'rowCount')) {
    assertEqual('rowCount', (last.rows ?? []).length, expect.rowCount);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'rowsAffected')) {
    assertEqual('rowsAffected', last.rowsAffected ?? null, expect.rowsAffected);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'pendingTx')) {
    assertEqual('pendingTx', Boolean(res?.pendingTx), Boolean(expect.pendingTx));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'txClosed')) {
    assertEqual('txClosed', Boolean(res?.txClosed), Boolean(expect.txClosed));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'outcomeKind')) {
    assertEqual('outcomeKind', last.outcome?.kind ?? null, expect.outcomeKind);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'outcomeVerb')) {
    assertEqual('outcomeVerb', last.outcome?.verb ?? null, expect.outcomeVerb);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'errorIncludes')) {
    assertContains('errorIncludes', last.error, expect.errorIncludes);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'outputContains')) {
    assertContains('outputContains', (last.output?.lines ?? []).join('\n'), expect.outputContains);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'editEditable')) {
    assertEqual('editEditable', Boolean(last.edit?.editable), Boolean(expect.editEditable));
  }
  return evidenceFromSql(res);
}

async function runCompileStep(cdp, step, ctx) {
  const owner = interpolate(step.owner ?? '{{owner}}', ctx.vars);
  const request = {
    owner,
    name: interpolate(step.name, ctx.vars),
    type: interpolate(step.type, ctx.vars),
    source: interpolate(step.source, ctx.vars),
  };
  if (step.forDebug === true) request.forDebug = true;
  const res = await cdp.evaluate(
    `window.api.compile(${jsonArg(ctx.sessionId)}, ${jsonArg(request)})`,
  );
  const errors = Array.isArray(res?.errors) ? res.errors : [];
  const first = errors[0];
  const expect = step.expect ?? { ok: true };
  if (Object.prototype.hasOwnProperty.call(expect, 'ok')) {
    assertEqual('ok', Boolean(res?.ok), Boolean(expect.ok));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'executed')) {
    assertEqual('executed', Boolean(res?.executed), Boolean(expect.executed));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'errorCount')) {
    assertEqual('errorCount', errors.length, expect.errorCount);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'errorsAtLeast')) {
    if (errors.length < Number(expect.errorsAtLeast)) {
      throw new Error(`errorsAtLeast: esperado >= ${expect.errorsAtLeast}; recebido ${errors.length}`);
    }
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'firstErrorLine')) {
    assertEqual('firstErrorLine', Number(first?.line ?? 0), Number(expect.firstErrorLine));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'firstErrorTextIncludes')) {
    assertContains('firstErrorTextIncludes', first?.text, expect.firstErrorTextIncludes);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'errorIncludes')) {
    assertContains('errorIncludes', res?.error, expect.errorIncludes);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'pendingTx')) {
    assertEqual('pendingTx', Boolean(res?.pendingTx), Boolean(expect.pendingTx));
  }
  return {
    ok: Boolean(res?.ok),
    executed: Boolean(res?.executed),
    errorCount: errors.length,
    firstErrorLine: first?.line ?? null,
    firstErrorText: first?.text ? safeText(first.text, 160) : undefined,
    error: res?.error ? safeText(res.error, 200) : undefined,
    pendingTx: Boolean(res?.pendingTx),
  };
}

async function runObjectDropStep(cdp, step, ctx) {
  const request = {
    connectionId: ctx.connectionId,
    owner: interpolate(step.owner ?? '{{owner}}', ctx.vars),
    name: interpolate(step.name, ctx.vars),
    type: interpolate(step.type, ctx.vars),
  };
  if (step.cascade) request.cascade = interpolate(step.cascade, ctx.vars);
  const res = await cdp.evaluate(`window.api.objectDrop(${jsonArg(request)})`);
  const expect = step.expect ?? { ok: true };
  if (Object.prototype.hasOwnProperty.call(expect, 'ok')) {
    assertEqual('ok', Boolean(res?.ok), Boolean(expect.ok));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'executed')) {
    assertEqual('executed', Boolean(res?.executed), Boolean(expect.executed));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'status')) {
    assertEqual('status', res?.status ?? null, expect.status);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'ddlIncludes')) {
    assertContains('ddlIncludes', res?.ddl, expect.ddlIncludes);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'errorIncludes')) {
    assertContains('errorIncludes', res?.error, expect.errorIncludes);
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'pendingTx')) {
    assertEqual('pendingTx', Boolean(res?.pendingTx), Boolean(expect.pendingTx));
  }
  return {
    ok: Boolean(res?.ok),
    executed: Boolean(res?.executed),
    status: res?.status ?? null,
    ddl: res?.ddl ? safeText(res.ddl, 180) : undefined,
    error: res?.error ? safeText(res.error, 180) : undefined,
    pendingTx: res?.pendingTx,
  };
}

function lineOfMarker(lines, marker) {
  const index = lines.findIndex(line => line.includes(marker));
  if (index < 0) throw new Error(`marcador "${marker}" não encontrado no fonte do objeto`);
  return index + 1;
}

async function runDebugStep(cdp, step, ctx) {
  const owner = interpolate(step.owner ?? '{{owner}}', ctx.vars);
  const name = interpolate(step.name, ctx.vars);
  const type = interpolate(step.type, ctx.vars);
  const source = await cdp.evaluate(
    `window.api.source(${jsonArg(ctx.sessionId)}, ${jsonArg(owner)}, ${jsonArg(name)}, ${jsonArg(type)})`,
  );
  const lines = String(source ?? '').split(/\r?\n/);
  if (!lines.length || !String(source ?? '').trim()) {
    throw new Error(`fonte de ${owner}.${name} (${type}) não encontrada em ALL_SOURCE`);
  }
  /* Breakpoints por marcador de linha: o marcador pode viver em OUTRO objeto
     (ex.: corpo de um filho no Step Into). `sourceOwner`/`sourceName`/
     `sourceType` apontam o objeto cujo ALL_SOURCE contém o marcador; sem eles,
     usa o objeto do step. `line` explícito dispensa o marcador. */
  const breakpoints = [];
  for (const bp of step.breakpoints ?? []) {
    let line = bp.line;
    if (line == null && bp.marker) {
      const sourceOwner = interpolate(bp.sourceOwner ?? bp.owner ?? owner, ctx.vars);
      const sourceName = interpolate(bp.sourceName ?? bp.name ?? name, ctx.vars);
      const sourceType = interpolate(bp.sourceType ?? bp.type ?? type, ctx.vars);
      const bpSource = await cdp.evaluate(
        `window.api.source(${jsonArg(ctx.sessionId)}, ${jsonArg(sourceOwner)}, ${jsonArg(sourceName)}, ${jsonArg(sourceType)})`,
      );
      line = lineOfMarker(String(bpSource ?? '').split(/\r?\n/), bp.marker);
    }
    breakpoints.push({
      namespace: bp.namespace ?? 1,
      name: interpolate(bp.name ?? name, ctx.vars),
      owner: interpolate(bp.owner ?? owner, ctx.vars),
      line,
    });
  }
  const expect = step.expect ?? {};
  const preflight = await cdp.evaluate(`window.api.debugPreflight(${jsonArg({
    connectionId: ctx.connectionId,
    sessionId: ctx.sessionId,
    owner,
    name,
    type,
  })})`);
  if (Object.prototype.hasOwnProperty.call(expect, 'preflightOk')) {
    assertEqual('preflightOk', Boolean(preflight?.ok), Boolean(expect.preflightOk));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'preflightDebugInfo')) {
    assertEqual('preflightDebugInfo', preflight?.debugInfo ?? null, expect.preflightDebugInfo);
  }
  if (preflight?.ok === false && expect.preflightOk !== false) {
    throw new Error(`debug:preflight falhou: ${safeText(preflight?.message ?? 'sem detalhe', 200)}`);
  }

  /* FUNCTION precisa do tipo de retorno (posição 0 de ALL_ARGUMENTS); resolve
     via debug:params, igual ao diálogo do renderer. PACKAGE também resolve o
     subprograma/overload quando o step pede um. */
  let returnType = step.returnType ?? null;
  let subprogram = step.subprogram ?? null;
  let overload = step.overload ?? null;
  const needParams = (type === 'FUNCTION' && returnType == null) || step.subprogram;
  if (needParams) {
    const params = await cdp.evaluate(`window.api.debugParams(${jsonArg({
      connectionId: ctx.connectionId,
      sessionId: ctx.sessionId,
      owner,
      name,
      type,
      subprogram,
      overload,
    })})`);
    if (params && params.ok === false) {
      throw new Error(
        `debug:params falhou: ${params?.code ?? ''} ${safeText(params?.message ?? 'sem detalhe', 200)}`,
      );
    }
    if (params && typeof params.returnType === 'string') returnType = params.returnType;
    if (params && params.overload != null) overload = params.overload;
  }

  const start = await cdp.evaluate(`window.api.debugStart(${jsonArg({
    tabId: `e2e-${ctx.scenarioId}`,
    connectionId: ctx.connectionId,
    owner,
    name,
    type,
    returnType,
    subprogram,
    overload,
    values: step.values ?? [],
    breakpoints,
  })})`);
  if (!start?.ok || !start.debugId) {
    throw new Error(
      `debug:start falhou: ${start?.code ?? ''} ${safeText(start?.message ?? 'sem debugId', 200)}`,
    );
  }
  const state = { debugId: start.debugId, stopped: false, stopResult: null };
  ctx.activeDebug = state;
  const actionsEvidence = [];
  let failure = null;
  try {
    for (const action of step.actions ?? []) {
      const actionExpect = action.expect ?? {};
      if (['continue', 'stepOver', 'stepInto', 'stepOut'].includes(action.action)) {
        const method = {
          continue: 'debugContinue',
          stepOver: 'debugStepOver',
          stepInto: 'debugStepInto',
          stepOut: 'debugStepOut',
        }[action.action];
        const payload = { debugId: state.debugId };
        if (action.action === 'continue') payload.skipExternal = action.skipExternal ?? true;
        if (action.breakOnException === true) payload.breakOnException = true;
        const result = await cdp.evaluate(`window.api.${method}(${jsonArg(payload)})`);
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'reason')) {
          assertEqual(`${action.action}.reason`, Number(result?.reason), Number(actionExpect.reason));
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'reasonName')) {
          assertEqual(`${action.action}.reasonName`, result?.reasonName ?? null, actionExpect.reasonName);
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'unit')) {
          assertEqual(`${action.action}.unit`, result?.unit ?? null, actionExpect.unit);
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'owner')) {
          assertEqual(`${action.action}.owner`, result?.owner ?? null, actionExpect.owner);
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'ended')) {
          assertEqual(`${action.action}.ended`, Boolean(result?.ended), Boolean(actionExpect.ended));
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'line')) {
          assertEqual(`${action.action}.line`, Number(result?.line ?? 0), Number(actionExpect.line));
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'lineMarker')) {
          const expectedLine = lineOfMarker(lines, actionExpect.lineMarker);
          assertEqual(
            `${action.action}.lineMarker(${actionExpect.lineMarker})`,
            Number(result?.line ?? 0),
            expectedLine,
          );
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'returnValue')) {
          const expected = actionExpect.returnValue;
          const actual = result?.returnValue ?? null;
          const ok =
            typeof expected === 'number' && actual != null
              ? Number(actual) === expected
              : isDeepStrictEqual(actual, expected);
          if (!ok) {
            throw new Error(
              `${action.action}.returnValue: esperado ${jsonArg(expected)}; recebido ${jsonArg(actual)}`,
            );
          }
        }
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'outValues')) {
          const actual = (result?.outValues ?? []).map(v => [String(v?.name ?? ''), v?.value ?? null]);
          const expected = actionExpect.outValues.map(([n, v]) => [String(n), v]);
          for (const [i, pair] of expected.entries()) {
            const actualPair = actual.find(([name]) => name === pair[0]);
            if (!actualPair) {
              throw new Error(`${action.action}.outValues: saída ${pair[0]} ausente em ${jsonArg(actual)}`);
            }
            const a = actualPair[1];
            const e = pair[1];
            const ok = typeof e === 'number' && a != null ? Number(a) === e : isDeepStrictEqual(a, e);
            if (!ok) {
              throw new Error(
                `${action.action}.outValues[${i}] ${pair[0]}: esperado ${jsonArg(e)}; recebido ${jsonArg(a)}`,
              );
            }
          }
        }
        actionsEvidence.push({
          action: action.action,
          reason: result?.reason ?? null,
          reasonName: result?.reasonName ?? null,
          unit: result?.unit ?? null,
          line: result?.line ?? null,
          ended: Boolean(result?.ended),
          ...(result?.returnValue !== undefined ? { returnValue: result.returnValue } : {}),
          ...(result?.outValues?.length ? { outValues: result.outValues } : {}),
        });
      } else if (action.action === 'variables') {
        const names = action.names ?? [];
        const result = await cdp.evaluate(`window.api.debugVariables(${jsonArg({
          debugId: state.debugId,
          names,
          frame: action.frame ?? 0,
        })})`);
        const items = Array.isArray(result) ? result : [];
        const byName = new Map(items.map(item => [item.name, item]));
        if (actionExpect.values && typeof actionExpect.values === 'object') {
          for (const [key, expected] of Object.entries(actionExpect.values)) {
            const item = byName.get(key);
            if (!item) throw new Error(`variables: variável ${key} ausente`);
            assertEqual(`variables.${key}`, item.value ?? null, expected);
          }
        }
        if (actionExpect.statuses && typeof actionExpect.statuses === 'object') {
          for (const [key, expected] of Object.entries(actionExpect.statuses)) {
            const item = byName.get(key);
            if (!item) throw new Error(`variables: variável ${key} ausente`);
            assertEqual(`variables.${key}.status`, item.status ?? null, expected);
          }
        }
        actionsEvidence.push({
          action: 'variables',
          names: items.map(item => `${item.name}:${item.status}`),
        });
      } else if (action.action === 'backtrace') {
        const result = await cdp.evaluate(
          `window.api.debugBacktrace(${jsonArg({ debugId: state.debugId })})`,
        );
        const frames = Array.isArray(result?.frames) ? result.frames : [];
        const frameNames = frames.map(frame => String(frame?.name ?? ''));
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'frameIncludes')) {
          const wanted = String(actionExpect.frameIncludes);
          if (!frameNames.some(name => name.includes(wanted))) {
            throw new Error(
              `backtrace.frameIncludes: esperado ${jsonArg(wanted)}; recebido ${jsonArg(frameNames)}`,
            );
          }
        }
        actionsEvidence.push({ action: 'backtrace', source: result?.source ?? null, frames: frameNames });
      } else if (action.action === 'stop') {
        const result = await cdp.evaluate(`window.api.debugStop(${jsonArg({
          debugId: state.debugId,
          confirmTx: action.confirmTx ?? true,
        })})`);
        state.stopResult = result;
        state.stopped = Boolean(result?.ok);
        if (Object.prototype.hasOwnProperty.call(actionExpect, 'ok')) {
          assertEqual('stop.ok', Boolean(result?.ok), Boolean(actionExpect.ok));
        }
        actionsEvidence.push({
          action: 'stop',
          ok: Boolean(result?.ok),
          aborted: Boolean(result?.aborted),
          targetClosed: Boolean(result?.targetClosed),
          supervisorClosed: Boolean(result?.supervisorClosed),
        });
      } else {
        throw new Error(`ação de debug desconhecida: ${action.action}`);
      }
    }
  } catch (error) {
    failure = error;
  } finally {
    if (!state.stopped) {
      try {
        const result = await cdp.evaluate(`window.api.debugStop(${jsonArg({
          debugId: state.debugId,
          confirmTx: true,
        })})`);
        state.stopResult = result;
        state.stopped = Boolean(result?.ok);
      } catch {
        /* teardown de segurança; o erro original do cenário prevalece */
      }
    }
    if (ctx.activeDebug === state) ctx.activeDebug = null;
  }
  if (failure) throw failure;

  const stop = state.stopResult ?? {};
  const expectedStopOk = Object.prototype.hasOwnProperty.call(expect, 'stopOk')
    ? Boolean(expect.stopOk)
    : true;
  assertEqual('stop.ok', Boolean(stop.ok), expectedStopOk);
  if (Object.prototype.hasOwnProperty.call(expect, 'stopTargetClosed')) {
    assertEqual('stop.targetClosed', Boolean(stop.targetClosed), Boolean(expect.stopTargetClosed));
  }
  if (Object.prototype.hasOwnProperty.call(expect, 'stopSupervisorClosed')) {
    assertEqual(
      'stop.supervisorClosed',
      Boolean(stop.supervisorClosed),
      Boolean(expect.stopSupervisorClosed),
    );
  }
  return {
    preflight: {
      ok: Boolean(preflight?.ok),
      debugInfo: preflight?.debugInfo ?? null,
      optimizeLevel: preflight?.optimizeLevel ?? null,
    },
    breakpoints,
    actions: actionsEvidence,
    stop: {
      ok: Boolean(stop.ok),
      aborted: Boolean(stop.aborted),
      targetClosed: Boolean(stop.targetClosed),
      supervisorClosed: Boolean(stop.supervisorClosed),
    },
  };
}

async function runStep(cdp, step, ctx) {
  if (step.op === 'sql') return runSqlStep(cdp, step, ctx);
  if (step.op === 'compile') return runCompileStep(cdp, step, ctx);
  if (step.op === 'objectDrop') return runObjectDropStep(cdp, step, ctx);
  if (step.op === 'debug') return runDebugStep(cdp, step, ctx);
  if (step.op === 'ui') {
    if (!ctx.uiPage) ctx.uiPage = new UiPage(cdp);
    return runUiStep(ctx.uiPage, step, ctx.vars, interpolate);
  }
  throw new Error(`operação desconhecida: ${step.op}`);
}

async function runScenario(cdp, scenario, domain, connectionId, connectionName) {
  const startedAt = Date.now();
  const stepsReport = [];
  let sessionId = null;
  let vars = null;
  let failure = null;
  const ctx = { connectionId, connectionName, scenarioId: scenario.id, sessionId, vars, activeDebug: null, uiPage: null };
  try {
    const opened = await cdp.evaluate(`window.api.connectionsOpen(${jsonArg({ id: connectionId })})`);
    if (!opened || opened.status !== 'connected' || !opened.sessionId) {
      throw new Error(
        `connectionsOpen: ${opened?.status ?? 'sem resposta'}${opened?.message ? ` — ${opened.message}` : ''}`,
      );
    }
    sessionId = String(opened.sessionId);
    const owner = String(opened.user ?? '').trim().toUpperCase();
    if (!owner) throw new Error('connectionsOpen não devolveu usuário');
    vars = {
      owner,
      connection: opened.connectionId ?? connectionId,
      connectionName: String(connectionName ?? ''),
      sessionId,
    };
    ctx.sessionId = sessionId;
    ctx.vars = vars;
    await runCleanup(cdp, sessionId, scenario.cleanup, vars);
    for (let index = 0; index < scenario.steps.length; index++) {
      const step = scenario.steps[index];
      const stepStart = Date.now();
      try {
        const evidence = await runStep(cdp, step, ctx);
        stepsReport.push({
          index,
          op: step.op,
          status: 'pass',
          durationMs: Date.now() - stepStart,
          evidence,
        });
      } catch (error) {
        stepsReport.push({
          index,
          op: step.op,
          status: 'fail',
          durationMs: Date.now() - stepStart,
          error: safeText(error?.message ?? error, 400),
        });
        throw error;
      }
    }
  } catch (error) {
    failure = error;
  } finally {
    const activeDebug = ctx.activeDebug;
    if (activeDebug?.debugId && !activeDebug.stopped) {
      try {
        await cdp.evaluate(`window.api.debugStop(${jsonArg({
          debugId: activeDebug.debugId,
          confirmTx: true,
        })})`);
      } catch {
        /* best-effort */
      }
    }
    if (ctx.uiPage) {
      try {
        await ctx.uiPage.stopDebug();
      } catch {
        /* debug de UI já encerrado ou nunca iniciado */
      }
    }
    if (sessionId) {
      if (vars) await runCleanup(cdp, sessionId, scenario.cleanup, vars);
      try {
        await cdp.evaluate(`window.api.disconnect(${jsonArg(sessionId)}, { force: true })`);
      } catch {
        /* sessão já caiu */
      }
      try {
        await cdp.evaluate(`window.api.connectionsCloseSessions(${jsonArg(connectionId)}, { force: true })`);
      } catch {
        /* limpeza best-effort de metadata/cursores residuais */
      }
    }
    if (domain === 'ui') {
      try {
        await cdp.evaluate(`(() => { window.__e2eUiReload = true; location.reload(); return true; })()`);
        await waitFor(
          () =>
            cdp.evaluate(
              `typeof window.__e2eUiReload === 'undefined' && document.readyState === 'complete' && typeof window.api === 'object'`,
            ),
          30000,
        );
      } catch {
        /* reload de isolamento é best-effort */
      }
    }
  }
  return {
    id: scenario.id,
    domain,
    description: scenario.description,
    status: failure ? 'fail' : 'pass',
    durationMs: Date.now() - startedAt,
    ...(failure ? { error: safeText(failure?.message ?? failure, 500) } : {}),
    steps: stepsReport,
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`e2e-suite: ${error.message}\n`);
    printHelp();
    process.exit(2);
  }
  if (opts.help) {
    printHelp();
    return;
  }
  let fixtures;
  try {
    fixtures = loadFixtures(opts.fixturesDir);
  } catch (error) {
    console.error(`e2e-suite: ${error.message}`);
    process.exitCode = 2;
    return;
  }
  if (opts.list) {
    printList(fixtures);
    return;
  }
  const selected = selectScenarios(fixtures, {
    domains: opts.domains,
    scenarios: opts.scenarios,
  });
  if (!selected.length) {
    console.error('e2e-suite: nenhum cenário selecionado');
    process.exitCode = 2;
    return;
  }
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  let child = null;
  let cdp = null;
  const results = [];
  const report = {
    suite: 'octobase-e2e',
    version: FIXTURE_VERSION,
    startedAt,
    finishedAt: null,
    durationMs: 0,
    connection: opts.connection,
    connectionMode: opts.mode,
    domains: [...new Set(selected.map(fixture => fixture.domain))].sort(),
    fixtures: selected.map(fixture => ({
      file: path.relative(ROOT, fixture.file),
      domain: fixture.domain,
      version: fixture.version,
      scenarios: fixture.scenarios.map(scenario => scenario.id),
    })),
    summary: { total: 0, passed: 0, failed: 0 },
    scenarios: results,
    rendererErrors: [],
  };

  try {
    child = startElectron(opts);
    const target = await waitForTarget(opts.port, opts.timeoutMs);
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    const ready = await waitFor(
      () => cdp.evaluate(`document.readyState === 'complete' && typeof window.api === 'object'`),
      opts.timeoutMs,
    );
    if (!ready) throw new Error('aplicativo não ficou pronto (preload/api ausente)');
    const resolved = await resolveConnection(cdp, opts);
    console.log(
      `e2e-suite: conexão "${resolved.name}" (${resolved.mode}) — ${selected.length} fixture(s)`,
    );
    for (const fixture of selected) {
      for (const scenario of fixture.scenarios) {
        const result = await runScenario(cdp, scenario, fixture.domain, resolved.id, resolved.name);
        results.push(result);
        if (result.status === 'pass') {
          console.log(`[PASS] ${fixture.domain}/${scenario.id} (${result.durationMs} ms)`);
        } else {
          console.log(`[FAIL] ${fixture.domain}/${scenario.id}: ${result.error}`);
        }
      }
    }
    if (cdp.errors.length) {
      console.log(`[FAIL] renderer: ${cdp.errors.length} erro(s) no renderer`);
      for (const error of cdp.errors.slice(0, 10)) console.log(`  - ${safeText(error, 240)}`);
    }
  } catch (error) {
    report.error = safeText(error?.message ?? error, 600);
    console.error(`e2e-suite: FALHA — ${error?.message ?? error}`);
    if (child?.__log?.length) console.error(child.__log.join('').slice(-3000));
    process.exitCode = 1;
  } finally {
    if (cdp) {
      report.rendererErrors = cdp.errors;
      cdp.close();
    }
    await stopElectron(child);
  }

  report.finishedAt = new Date().toISOString();
  report.durationMs = Date.now() - startedMs;
  report.summary = {
    total: results.length,
    passed: results.filter(item => item.status === 'pass').length,
    failed: results.filter(item => item.status === 'fail').length,
  };
  const reportPath = path.resolve(process.cwd(), opts.report);
  try {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`e2e-suite: relatório em ${reportPath}`);
  } catch (error) {
    console.error(`e2e-suite: não foi possível gravar relatório: ${error?.message ?? error}`);
    process.exitCode = 1;
  }
  const rendererErrors = report.rendererErrors?.length ?? 0;
  if (report.error || report.summary.failed > 0 || rendererErrors > 0) {
    process.exitCode = 1;
    console.error(
      `e2e-suite: FALHAS (${report.summary.failed} cenário(s), ${rendererErrors} erro(s) de renderer)` +
        (report.error ? ` — ${report.error}` : ''),
    );
  } else {
    console.log(
      `e2e-suite: ok — ${report.summary.passed} cenário(s) em ${report.domains.join(', ')} (${report.durationMs} ms)`,
    );
  }
}

main().catch(error => {
  console.error(`e2e-suite: erro inesperado — ${error?.stack ?? error}`);
  process.exitCode = 1;
});
