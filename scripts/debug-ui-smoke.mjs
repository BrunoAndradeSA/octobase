#!/usr/bin/env node
/**
 * scripts/debug-ui-smoke.mjs — smoke E2E da janela Electron + IPC de debug.
 *
 * Opt-in: sobe o app real (`dist-electron/main.js` + `dist/index.html`) com
 * `--remote-debugging-port`, usa o `window.api` exposto pelo preload e executa
 * o fluxo de debug pelos handlers `debug:*` do main. Também clica via DOM/CDP
 * (Explorer → Debug → Iniciar → diálogo → Step Into → modal → Stop) para provar
 * o Step Into em dependência sem debug info. Não valida pixels/hover/tema;
 * valida o caminho renderer → preload → IPC → motor DBMS_DEBUG.
 *
 * Requisitos: `npm run build` antes, Oracle de teste e QC_TEST_* no ambiente.
 * Nenhuma senha é impressa nem gravada no relatório.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import oracledb from 'oracledb';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
/* `node_modules/.bin/electron` é um wrapper Node: matá-lo deixa o binário
   Electron órfão e as sessões Oracle abertas. Use o binário real. */
const ELECTRON_BIN = require('electron');
const CONFIG = {
  user: process.env.QC_TEST_USER || 'qc_debug_test',
  password: process.env.QC_TEST_PASSWORD || '',
  connectString: process.env.QC_TEST_CONNECT || 'localhost:1521/XEPDB1',
  port: Number(process.env.QC_UI_SMOKE_PORT || 9333),
  reportPath:
    process.env.QC_UI_SMOKE_REPORT ||
    'docs/plsql-debugger/functional/debugger-plsql-ui-smoke.json',
  timeoutMs: Number(process.env.QC_UI_SMOKE_TIMEOUT_MS || 60000),
};

if (!CONFIG.password) {
  console.error('QC_TEST_PASSWORD não definido. Exporte QC_TEST_USER/QC_TEST_PASSWORD/QC_TEST_CONNECT.');
  process.exit(2);
}

const checks = [];
const startedAt = new Date().toISOString();
const runId = `ui-smoke-${Date.now()}`;
const userDataDir = path.join(ROOT, '.tmp', runId);
const electronLog = [];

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
    checks.push({
      name,
      status: 'fail',
      error: String(error?.message ?? error),
      elapsedMs: Date.now() - t0,
    });
    console.log(`[FAIL] ${name}: ${error?.message ?? error}`);
    throw error;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs = 15000, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await fn();
    } catch {
      last = null;
    }
    if (last) return last;
    await sleep(intervalMs);
  }
  return last;
}

async function debugSessionCount(conn) {
  const result = await conn.execute(
    `select count(*) as n from v$session
      where client_identifier like 'octobase:debug-%'
        and username = user`,
  );
  return Number(result.rows?.[0]?.N ?? 0);
}

async function waitForTarget(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find(
          (target) => target.type === 'page' && /index\.html|file:/.test(target.url),
        );
        if (page?.webSocketDebuggerUrl) return page;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  throw new Error(`CDP não ficou pronto em ${timeoutMs} ms (${lastError?.message ?? 'sem alvo'})`);
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (event) => reject(new Error(`WebSocket: ${event?.message ?? 'erro'}`)));
    });
    this.ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!message.id) return;
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message || 'CDP error'));
      else entry.resolve(message.result);
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.ws.send(JSON.stringify({ id, method, params }));
    return result;
  }

  async evaluate(expression, { awaitPromise = true } = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const detail =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'erro de avaliação';
      throw new Error(detail);
    }
    return result.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* já fechado */
    }
  }
}

function startElectron() {
  const args = [
    path.join(ROOT, 'dist-electron', 'main.js'),
    `--remote-debugging-port=${CONFIG.port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
  ];
  /* Em Linux o app re-executa a si mesmo para colocar o Instant Client em
     `LD_LIBRARY_PATH` antes do loader. Num smoke isso é venenoso: o processo
     original morre, o detached neto fica dono da porta CDP e o `stopElectron`
     não o alcança. Preparamos o ambiente aqui para o app não precisar
     reiniciar, e marcamos como já reiniciado por segurança. */
  const env = {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    OCTOBASE_CLIENT_REEXEC: '1',
  };
  const clientDir = smokeClientDir();
  if (clientDir) {
    const current = String(env.LD_LIBRARY_PATH ?? '').split(':').filter(Boolean);
    env.LD_LIBRARY_PATH = [clientDir, ...current.filter(entry => entry !== clientDir)].join(':');
  }
  const child = spawn(ELECTRON_BIN, args, {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk) => {
      const line = String(chunk).trim();
      if (!line) return;
      electronLog.push(line);
      if (electronLog.length > 400) electronLog.shift();
    });
  }
  return child;
}

/** Pasta do Instant Client que o app usaria neste host (vendor/<platform>-<arch>). */
function smokeClientDir() {
  const override = String(process.env.OCTOBASE_CLIENT_LIB_DIR ?? process.env.ORACLE_CLIENT_LIB_DIR ?? '').trim();
  if (override) return override;
  if (process.platform !== 'linux') return null;
  const dir = path.join(ROOT, 'vendor', 'instantclient', `${process.platform}-${process.arch}`);
  return fs.existsSync(path.join(dir, 'libclntsh.so')) ? dir : null;
}

async function stopElectron(child) {
  if (!child || child.exitCode != null) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 5000;
  while (child.exitCode == null && Date.now() < deadline) await sleep(100);
  if (child.exitCode == null) child.kill('SIGKILL');
}

async function findLine(conn, name, type, marker) {
  const result = await conn.execute(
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
  const line = Number(result.rows?.[0]?.LINE ?? 0);
  assert(line > 0, `marcador "${marker}" não encontrado em ${name} (${type})`);
  return line;
}

async function main() {
  oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
  const observer = await oracledb.getConnection({
    user: CONFIG.user,
    password: CONFIG.password,
    connectString: CONFIG.connectString,
  });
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
  const innerLine = await findLine(
    observer,
    'DBG_SMOKE_PKG',
    'PACKAGE BODY',
    'SMOKE: pkg_inner',
  );
  const parentNodebugCallLine = await findLine(
    observer,
    'DBG_SMOKE_PARENT_NODEBUG',
    'PROCEDURE',
    'SMOKE: parent_nodebug_call',
  );

  fs.mkdirSync(userDataDir, { recursive: true });
  const child = startElectron();
  let cdp = null;
  try {
    const target = await waitForTarget(CONFIG.port, CONFIG.timeoutMs);
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Runtime.enable');

    const page = await check('janela Electron + preload api', async () => {
      const deadline = Date.now() + CONFIG.timeoutMs;
      let state = null;
      while (Date.now() < deadline) {
        state = await cdp.evaluate(`({
          ready: document.readyState,
          title: document.title,
          rootChildren: document.querySelector('#root')?.childElementCount ?? 0,
          hasApi: typeof window.api === 'object' && typeof window.api.debugStart === 'function',
          hasSampleSql: document.body
            ? document.body.innerText.includes('select user as u from dual')
            : false,
          bodyText: document.body ? document.body.innerText.slice(0, 160) : ''
        })`);
        if (state.ready === 'complete' && state.hasApi && state.rootChildren > 0) break;
        await sleep(250);
      }
      assert(state?.hasApi, 'window.api.debugStart ausente');
      assert(state?.rootChildren > 0, 'React não renderizou');
      assert(!state?.hasSampleSql, 'editor abriu com o SQL de exemplo');
      return state;
    });

    const setup = await check('connections:save + debug:preflight via IPC', async () => {
      const name = `UI Smoke ${Date.now()}`;
      const result = await cdp.evaluate(`(async () => {
        const saved = await window.api.connectionsSave({
          name: ${JSON.stringify(name)},
          user: ${JSON.stringify(CONFIG.user.toUpperCase())},
          connectionType: 'serviceName',
          host: 'localhost',
          port: 1521,
          serviceName: 'xepdb1',
          privilege: 'normal',
          savePassword: false
        });
        const preflight = await window.api.debugPreflight({
          connectionId: saved.id,
          password: ${JSON.stringify(CONFIG.password)},
          owner: ${JSON.stringify(CONFIG.user.toUpperCase())},
          name: 'DBG_SMOKE_CALLER',
          type: 'PROCEDURE'
        });
        return { connectionId: saved.id, name: saved.name, preflight };
      })()`);
      assert(result?.connectionId, 'connectionsSave não devolveu id');
      assert(result.preflight?.ok, `preflight: ${result.preflight?.message ?? 'falhou'}`);
      return {
        connectionId: result.connectionId,
        name: result.name,
        probe: result.preflight.probe?.version,
        debugInfo: result.preflight.debugInfo,
      };
    });

    const flow = await check('debug:* via IPC: start/continue/stepInto/stepOut/stop', async () => {
      const result = await cdp.evaluate(`(async () => {
        const owner = ${JSON.stringify(CONFIG.user.toUpperCase())};
        const start = await window.api.debugStart({
          tabId: ${JSON.stringify(runId)},
          connectionId: ${JSON.stringify(setup.connectionId)},
          password: ${JSON.stringify(CONFIG.password)},
          owner,
          name: 'DBG_SMOKE_CALLER',
          type: 'PROCEDURE',
          values: [],
          breakpoints: [
            { namespace: 1, name: 'DBG_SMOKE_CALLER', owner, line: ${callerCallLine} },
            { namespace: 2, name: 'DBG_SMOKE_PKG', owner, line: ${innerLine} }
          ]
        });
        if (!start.ok) return { start };
        const debugId = start.debugId;
        const atCall = await window.api.debugContinue({ debugId });
        const entered = await window.api.debugStepInto({ debugId });
        const atInner = await window.api.debugContinue({ debugId });
        const variables = await window.api.debugVariables({
          debugId,
          names: ['P_VALUE', 'L_TOTAL'],
          frame: 0
        });
        const backtrace = await window.api.debugBacktrace({ debugId });
        const stepOut = await window.api.debugStepOut({ debugId });
        const finished = await window.api.debugContinue({ debugId });
        const stopped = await window.api.debugStop({ debugId, confirmTx: true });
        return {
          start,
          atCall,
          entered,
          atInner,
          variables,
          backtrace: {
            source: backtrace?.source,
            frames: (backtrace?.frames ?? []).map((frame) => frame.name)
          },
          stepOut,
          finished,
          stopped
        };
      })()`);
      assert(result?.start?.ok, `start: ${result?.start?.code ?? 'falhou'}`);
      assert(result.atCall?.reason === 3, `continue reason=${result.atCall?.reasonName}`);
      assert(Number(result.atCall?.line) === callerCallLine, `continue line=${result.atCall?.line}`);
      assert(
        result.entered?.reason === 6 && result.entered?.unit === 'DBG_SMOKE_PKG',
        `stepInto=${result.entered?.unit}/${result.entered?.reasonName}`,
      );
      assert(Number(result.atInner?.line) === innerLine, `inner line=${result.atInner?.line}`);
      assert(Array.isArray(result.variables), 'debugVariables não devolveu lista');
      assert(
        result.variables.some((item) => item.name === 'P_VALUE' && item.status === 'success'),
        'P_VALUE indisponível',
      );
      assert(
        (result.backtrace?.frames ?? []).includes('DBG_SMOKE_CALLER'),
        'backtrace sem DBG_SMOKE_CALLER',
      );
      assert(
        result.stepOut?.reason === 8 &&
          result.stepOut?.unit === 'DBG_SMOKE_CALLER' &&
          Number(result.stepOut?.line) === callerAfterLine,
        `stepOut=${result.stepOut?.unit}:${result.stepOut?.line}/${result.stepOut?.reasonName}`,
      );
      assert(result.finished?.ended === true, `continue final ended=${result.finished?.ended}`);
      assert(result.stopped?.ok === true, `stop: ${result.stopped?.code ?? 'falhou'}`);
      return {
        debugId: result.start.debugId,
        atCall: { unit: result.atCall.unit, line: result.atCall.line, reason: result.atCall.reason },
        entered: { unit: result.entered.unit, line: result.entered.line, reason: result.entered.reason },
        atInner: { unit: result.atInner.unit, line: result.atInner.line, reason: result.atInner.reason },
        stepOut: {
          unit: result.stepOut.unit,
          line: result.stepOut.line,
          reason: result.stepOut.reason,
        },
        finished: result.finished.ended,
        stopped: result.stopped,
      };
    });

    const uiStepInto = await check(
      'UI real: Step Into compila dependência e abre unit externa',
      async () => {
        const childSettings = async () => {
          const result = await observer.execute(
            `select plsql_debug, plsql_optimize_level
               from all_plsql_object_settings
              where owner = :owner and name = 'DBG_SMOKE_CHILD_NODEBUG'
                and type = 'PROCEDURE'`,
            { owner: CONFIG.user.toUpperCase() },
          );
          const row = result.rows?.[0] ?? {};
          return {
            debug: String(row.PLSQL_DEBUG ?? '').toUpperCase(),
            optimize: Number(row.PLSQL_OPTIMIZE_LEVEL),
          };
        };
        const fillPasswordAndConnect = () =>
          cdp.evaluate(`(() => {
            const input = document.querySelector('input[type=password]');
            if (!input) return false;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(input, ${JSON.stringify(CONFIG.password)});
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            const button = [...document.querySelectorAll('button')]
              .find((item) => item.innerText.trim() === 'Conectar' && !item.disabled);
            if (button) button.click();
            return true;
          })()`);
        const clickButtonExists = (text) =>
          cdp.evaluate(`(() => {
            const labelOf = (item) => {
              const aria = item.getAttribute('aria-label') ?? '';
              return (
                item.querySelector('.btn__label')?.innerText.trim() ||
                (aria ? aria.split(' (')[0] : '') ||
                item.innerText.trim()
              );
            };
            return !![...document.querySelectorAll('button')]
              .find((item) => labelOf(item) === ${JSON.stringify(text)} && !item.disabled);
          })()`);
        const clickButton = (text) =>
          cdp.evaluate(`(() => {
            const labelOf = (item) => {
              const aria = item.getAttribute('aria-label') ?? '';
              return (
                item.querySelector('.btn__label')?.innerText.trim() ||
                (aria ? aria.split(' (')[0] : '') ||
                item.innerText.trim()
              );
            };
            const button = [...document.querySelectorAll('button')]
              .find((item) => labelOf(item) === ${JSON.stringify(text)} && !item.disabled);
            if (!button) return false;
            button.click();
            return true;
          })()`);
        const clickObjectMenu = (name) =>
          cdp.evaluate(`(() => {
            const object = [...document.querySelectorAll('button.obj')]
              .find((item) => item.textContent.includes(${JSON.stringify(name)}));
            if (!object) return false;
            const rect = object.getBoundingClientRect();
            object.dispatchEvent(new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              view: window,
              clientX: rect.left + 10,
              clientY: rect.top + 10,
            }));
            return true;
          })()`);
        const clickPopmenu = (text) =>
          cdp.evaluate(`(() => {
            const item = [...document.querySelectorAll('.popmenu__item')]
              .find((button) => button.innerText.trim() === ${JSON.stringify(text)});
            if (!item) return false;
            item.click();
            return true;
          })()`);
        const stepInto = () =>
          cdp.evaluate(`(() => {
            const labelOf = (item) => {
              const aria = item.getAttribute('aria-label') ?? '';
              return (
                item.querySelector('.btn__label')?.innerText.trim() ||
                (aria ? aria.split(' (')[0] : '') ||
                item.innerText.trim()
              );
            };
            const button = [...document.querySelectorAll('button')]
              .find((item) => labelOf(item) === 'Step Into' && !item.disabled);
            if (!button) return false;
            button.click();
            return true;
          })()`);
        const state = () =>
          cdp.evaluate(`({
            modal: document.querySelector('.dialog--debug-external')?.innerText ?? null,
            status: document.body.innerText.match(/Debug pausado[^\\n]*/)?.[0] ?? null,
          })`);

        /* Cenário: filho sem debug info. O Start (prepareDebug) deve compilá-lo
           antes do alvo; sem isso, o Step Into apenas avança a linha. */
        await observer.execute(
          `alter procedure dbg_smoke_child_nodebug compile plsql_debug=false plsql_optimize_level=2`,
        );
        const before = await childSettings();
        assert(
          before.debug === 'FALSE' && before.optimize === 2,
          `filho já estava debug (${JSON.stringify(before)})`,
        );

        await cdp.evaluate(`location.reload()`);
        await waitFor(
          () =>
            cdp.evaluate(
              `document.readyState === 'complete' && typeof window.api === 'object'`,
            ),
          15000,
        );
        await sleep(500);

        const connectionFound = await cdp.evaluate(`(() => {
          const connection = [...document.querySelectorAll('.conn')]
            .find((item) => item.textContent.includes(${JSON.stringify(setup.name)}));
          if (!connection) return false;
          connection.dispatchEvent(new MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            view: window,
          }));
          return true;
        })()`);
        assert(connectionFound, 'conexão salva não apareceu após reload');
        await sleep(600);
        await fillPasswordAndConnect();

        const objectReady = await waitFor(
          () =>
            cdp.evaluate(
              `!![...document.querySelectorAll('button.obj')]
                 .find((item) => item.textContent.includes('DBG_SMOKE_PARENT_NODEBUG'))`,
            ),
          15000,
        );
        assert(objectReady, 'DBG_SMOKE_PARENT_NODEBUG não apareceu no Explorer');

        /* Abre a Fonte do objeto para conferir o par Editar/Debug com o mesmo
           tamanho e o padrão .btn--action. */
        const objectClicked = await cdp.evaluate(`(() => {
          const object = [...document.querySelectorAll('button.obj')]
            .find((item) => item.textContent.includes('DBG_SMOKE_PARENT_NODEBUG'));
          if (!object) return false;
          object.click();
          return true;
        })()`);
        assert(objectClicked, 'objeto do Explorer não clicável');
        await sleep(1200);
        const sourceActions = await cdp.evaluate(`(() => {
          const buttons = [...document.querySelectorAll('.panel__head-side button')];
          const find = (text) => buttons.find((item) => item.innerText.trim() === text);
          const edit = find('Editar');
          const debug = find('Debug');
          const info = (button) =>
            button
              ? {
                  height: button.getBoundingClientRect().height,
                  classes: button.className,
                  hasIcon: Boolean(button.querySelector('.btn__icon svg')),
                }
              : null;
          return { edit: info(edit), debug: info(debug) };
        })()`);
        assert(sourceActions.edit, 'botão Editar não apareceu na Fonte');
        assert(sourceActions.debug, 'botão Debug não apareceu na Fonte');
        assert(
          sourceActions.edit.height === sourceActions.debug.height,
          `Editar/Debug com alturas diferentes: ${JSON.stringify(sourceActions)}`,
        );
        assert(
          sourceActions.edit.classes.includes('btn--action') &&
            sourceActions.debug.classes.includes('btn--action') &&
            sourceActions.edit.hasIcon &&
            sourceActions.debug.hasIcon,
          `Editar/Debug fora do padrão .btn--action: ${JSON.stringify(sourceActions)}`,
        );

        assert(
          await clickObjectMenu('DBG_SMOKE_PARENT_NODEBUG'),
          'objeto do Explorer não encontrado',
        );
        await sleep(500);
        assert(await clickPopmenu('Debug'), 'item Debug do popmenu não encontrado');
        await sleep(1200);
        await fillPasswordAndConnect();

        const startReady = await waitFor(
          () => clickButtonExists('Iniciar'),
          15000,
        );
        if (!startReady) {
          const snapshot = await cdp.evaluate(`({
            text: document.body.innerText.slice(-1600),
            buttons: [...document.querySelectorAll('button')].map((item) => ({
              label: item.querySelector('.btn__label')?.innerText.trim()
                ?? item.getAttribute('aria-label')
                ?? item.innerText.trim(),
              disabled: item.disabled,
              cls: item.className,
            })),
          })`);
          assert(false, `botão Iniciar não apareceu: ${JSON.stringify(snapshot)}`);
        }
        assert(await clickButton('Iniciar'), 'Iniciar não clicável');
        const dialogReady = await waitFor(
          () => clickButtonExists('Iniciar debug'),
          10000,
        );
        assert(dialogReady, 'diálogo de parâmetros não abriu');
        assert(await clickButton('Iniciar debug'), 'Iniciar debug não clicável');
        /* A conexão não salva senha: o main pede a senha para abrir as duas
           sessões do debug; o renderer reenvia o Start com ela. */
        await waitFor(
          () => cdp.evaluate(`!!document.querySelector('input[type=password]')`),
          4000,
        );
        await fillPasswordAndConnect();

        const suspended = await waitFor(
          () => clickButtonExists('Continuar'),
          30000,
        );
        assert(suspended, 'debug não pausou após o Start');
        const toolbarActions = await cdp.evaluate(`(() => {
          const buttons = [...document.querySelectorAll('.debug-toolbar .btn--action')];
          return {
            count: buttons.length,
            withIcon: buttons.filter((item) => item.querySelector('.btn__icon svg')).length,
            labels: buttons.map((item) => item.getAttribute('aria-label')).filter(Boolean),
          };
        })()`);
        assert(toolbarActions.count >= 9, `toolbar com ${toolbarActions.count} ações`);
        assert(
          toolbarActions.withIcon === toolbarActions.count,
          `ações sem ícone: ${JSON.stringify(toolbarActions)}`,
        );
        for (const shortcut of ['F9', 'F10', 'F11', 'Shift+F11', 'Shift+F5']) {
          assert(
            toolbarActions.labels.some((label) => label.includes(shortcut)),
            `atalho ${shortcut} ausente na toolbar (${toolbarActions.labels.join(', ')})`,
          );
        }
        /* O banner "MODO DEBUG" foi removido do Program Window (2026-11-15): o
           cabeçalho já sinaliza o modo pelo ícone 🐞 e pela toolbar. */
        const after = await childSettings();
        assert(
          after.debug === 'TRUE' && after.optimize === 1,
          `Start não compilou o filho com debug (${JSON.stringify(after)})`,
        );

        let modal = null;
        let steps = 0;
        for (let index = 0; index < 10; index++) {
          if (!(await stepInto())) break;
          steps++;
          await sleep(900);
          const current = await state();
          if (current.modal?.includes('DBG_SMOKE_CHILD_NODEBUG')) {
            modal = current.modal;
            break;
          }
        }
        assert(
          modal,
          'Step Into não abriu a unit externa DBG_SMOKE_CHILD_NODEBUG',
        );

        const popupActions = await cdp.evaluate(`(() => {
          const buttons = [
            ...document.querySelectorAll('.dialog--debug-external .btn--action'),
          ];
          return {
            count: buttons.length,
            withIcon: buttons.filter((item) => item.querySelector('.btn__icon svg')).length,
            labels: buttons.map((item) => item.getAttribute('aria-label')).filter(Boolean),
          };
        })()`);
        assert(popupActions.count === 5, `popup com ${popupActions.count} ações`);
        assert(
          popupActions.withIcon === popupActions.count,
          `ações do popup sem ícone: ${JSON.stringify(popupActions)}`,
        );
        for (const shortcut of ['F9', 'F10', 'F11', 'Shift+F11', 'Shift+F5']) {
          assert(
            popupActions.labels.some((label) => label.includes(shortcut)),
            `atalho ${shortcut} ausente no popup (${popupActions.labels.join(', ')})`,
          );
        }

        /* Avança até a linha 4 (atribuição) para o local `l_value` já ter
           valor, então dispara o hover real no editor do popup. */
        for (let index = 0; index < 3; index++) {
          assert(await stepInto(), 'Step Into do modal não clicável');
          await sleep(800);
        }
        const hoverTarget = await cdp.evaluate(`(() => {
          const spans = [...document.querySelectorAll('.debug-external__editor .view-line span')];
          const span = spans.find((item) => item.textContent.trim() === 'l_value');
          if (!span) return { found: false, text: document.querySelector('.debug-external__editor')?.innerText?.slice(0, 500) ?? null };
          const rect = span.getBoundingClientRect();
          return {
            found: true,
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          };
        })()`);
        assert(hoverTarget.found, `variável l_value não visível no popup (${hoverTarget.text})`);
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: hoverTarget.x,
          y: hoverTarget.y,
        });
        await sleep(1200);
        const hoverText = await cdp.evaluate(
          `document.querySelector('.monaco-hover')?.innerText ?? null`,
        );
        assert(
          hoverText && /l_value/i.test(hoverText) && /\b7\b/.test(hoverText),
          `hover sem valor de l_value: ${hoverText}`,
        );
        const hoverGeometry = await cdp.evaluate(`(() => {
          const hover = document.querySelector('.monaco-hover');
          const rect = hover?.getBoundingClientRect() ?? null;
          const chain = [];
          let node = hover;
          while (node && chain.length < 14) {
            const style = getComputedStyle(node);
            chain.push({
              tag: node.tagName,
              cls: typeof node.className === 'string' ? node.className : '',
              position: style.position,
              transform: style.transform,
              filter: style.filter,
              backdropFilter: style.backdropFilter,
              contain: style.contain,
              willChange: style.willChange,
            });
            node = node.parentElement;
          }
          return {
            point: ${JSON.stringify({ x: hoverTarget.x, y: hoverTarget.y })},
            rect: rect
              ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
              : null,
            chain,
          };
        })()`);
        const hoverDistance = (() => {
          if (!hoverGeometry.rect) return Number.POSITIVE_INFINITY;
          const rect = hoverGeometry.rect;
          const dx = Math.max(rect.x - hoverGeometry.point.x, hoverGeometry.point.x - (rect.x + rect.width), 0);
          const dy = Math.max(rect.y - hoverGeometry.point.y, hoverGeometry.point.y - (rect.y + rect.height), 0);
          return Math.hypot(dx, dy);
        })();
        assert(
          hoverDistance < 80,
          `tooltip do hover longe do mouse (${Math.round(hoverDistance)}px): ${JSON.stringify(hoverGeometry)}`,
        );

        assert(await clickButton('Stop'), 'Stop não clicável');
        await sleep(500);
        const confirm = await cdp.evaluate(`(() => {
          const button = [...document.querySelectorAll('button')]
            .find((item) => /Confirmar|Encerrar|Sim/.test(item.innerText.trim()) && !item.disabled);
          if (!button) return false;
          button.click();
          return true;
        })()`);
        if (confirm) await sleep(500);
        const sessionsGone = await waitFor(
          async () => (await debugSessionCount(observer)) === 0,
          8000,
          250,
        );
        assert(sessionsGone, 'sessões de debug remanescentes após o Stop da UI');

        return {
          before,
          after,
          steps,
          sourceActions,
          toolbarActions,
          popupActions,
          modal: modal.slice(0, 220),
          hover: hoverText,
          hoverGeometry,
          hoverDistance,
          sessions: 0,
          parentNodebugCallLine,
        };
      },
    );

    return { page: { title: page.title }, setup, flow, uiStepInto };
  } finally {
    cdp?.close();
    await stopElectron(child);
    try {
      await observer.close();
    } catch {
      /* já fechada */
    }
  }
}

let exitCode = 0;
let result = null;
try {
  result = await main();
} catch (error) {
  exitCode = 1;
  console.error(`UI smoke falhou: ${error?.message ?? error}`);
}

fs.mkdirSync(path.dirname(CONFIG.reportPath), { recursive: true });
fs.writeFileSync(
  CONFIG.reportPath,
  JSON.stringify(
    {
      runId,
      startedAt,
      finishedAt: new Date().toISOString(),
      config: { user: CONFIG.user, connectString: CONFIG.connectString },
      environment: { node: process.version, electron: '33.x' },
      checks,
      result,
      electronLog,
      ok: exitCode === 0,
    },
    null,
    2,
  ),
);
console.log(`Relatório: ${CONFIG.reportPath}`);
process.exit(exitCode);
