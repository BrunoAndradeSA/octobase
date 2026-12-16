#!/usr/bin/env node
/* Smoke E2E do G1 (opt-in, app real + Oracle de testes).
 *
 * Fluxo: abre o app via CDP, conecta pela UI na conexão salva, expande TABLE no
 * Explorer, digita um SELECT no Monaco, clica Executar e confere o grid.
 * Não roda no CI; exige Instant Client e uma conexão salva.
 *
 * Uso:
 *   xvfb-run -a npm run test:g1-ui
 *   OCTOBASE_G1_UI_CONNECTION="Oracle Docker" \
 *   OCTOBASE_G1_UI_SQL="SELECT 42 AS RESPOSTA FROM dual" \
 *   OCTOBASE_G1_UI_EXPECT="42" xvfb-run -a npm run test:g1-ui
 */
'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const ELECTRON_BIN = require('electron');
const PORT = Number(process.env.OCTOBASE_G1_UI_PORT || 9342);
const CONNECTION = process.env.OCTOBASE_G1_UI_CONNECTION || 'Oracle Docker';
const SQL = process.env.OCTOBASE_G1_UI_SQL || 'SELECT 42 AS RESPOSTA FROM dual';
const EXPECT = process.env.OCTOBASE_G1_UI_EXPECT || '42';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(fn, timeoutMs = 20000, intervalMs = 200) {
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

async function waitForTarget() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find(target => target.type === 'page' && /index\.html|file:/.test(target.url));
        if (page?.webSocketDebuggerUrl) return page;
      }
    } catch {
      /* ainda subindo */
    }
    await sleep(250);
  }
  throw new Error(`CDP não ficou pronto na porta ${PORT}`);
}

class Cdp {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', event => reject(new Error(String(event?.message ?? 'ws'))));
    });
    this.ws.addEventListener('message', event => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.id) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message || 'CDP error'));
        else entry.resolve(message.result);
        return;
      }
      if (message.method === 'Runtime.exceptionThrown') {
        this.errors.push(
          String(
            message.params?.exceptionDetails?.exception?.description ??
              message.params?.exceptionDetails?.text ??
              'exception',
          ),
        );
      }
      if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
        this.errors.push(String(message.params.entry.text));
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params }));
    return result;
  }

  async evaluate(expression, awaitPromise = true) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate exception');
    return result.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

async function main() {
  const clientDir = path.join(ROOT, 'vendor', 'instantclient', `${process.platform}-${process.arch}`);
  if (!fs.existsSync(path.join(clientDir, 'libclntsh.so'))) {
    throw new Error(`Instant Client não encontrado em ${clientDir}`);
  }
  const env = {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    OCTOBASE_CLIENT_REEXEC: '1',
    LD_LIBRARY_PATH: [clientDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
  };
  const child = spawn(
    ELECTRON_BIN,
    ['.', `--remote-debugging-port=${PORT}`, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const log = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', chunk => {
      log.push(String(chunk));
      if (log.length > 300) log.shift();
    });
  }

  let cdp = null;
  try {
    const target = await waitForTarget();
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');

    assert(
      await waitFor(() => cdp.evaluate(`document.readyState === 'complete' && typeof window.api === 'object'`)),
      'API do preload não ficou pronta',
    );
    assert(
      await waitFor(() =>
        cdp.evaluate(
          `!![...document.querySelectorAll('.conn')].find(el => el.textContent.includes(${JSON.stringify(CONNECTION)}))`,
        ),
      ),
      `conexão "${CONNECTION}" não encontrada`,
    );

    /* Antes de conectar, o editor existe no modelo scratch: digita o SQL e
       conecta em seguida. Além de preservar o rascunho na primeira aba, isso
       reproduz a troca scratch -> sessão com highlight pendente (P3/Monaco). */
    assert(
      await waitFor(() => cdp.evaluate(`!!document.querySelector('.monaco-editor textarea')`)),
      'editor Monaco (scratch) não montou',
    );
    await cdp.evaluate(`document.querySelector('.monaco-editor textarea').focus()`);
    await cdp.send('Input.insertText', { text: SQL });
    const marker = SQL.split(/\s+/).slice(-1)[0];
    assert(
      await waitFor(
        () => cdp.evaluate(`document.querySelector('.monaco-editor .view-lines')?.textContent.includes(${JSON.stringify(marker)}) ?? false`),
        5000,
      ),
      'SQL não entrou no Monaco',
    );

    const connected = await cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll('.conn')].find(item => item.textContent.includes(${JSON.stringify(CONNECTION)}));
      if (!el) return false;
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    assert(connected, `conexão "${CONNECTION}" não clicável`);

    assert(
      await waitFor(() => cdp.evaluate(`!!document.querySelector('.monaco-editor textarea')`)),
      'editor Monaco não montou',
    );
    assert(
      await waitFor(
        () => cdp.evaluate(`document.querySelector('.monaco-editor .view-lines')?.textContent.includes(${JSON.stringify(marker)}) ?? false`),
        5000,
      ),
      'rascunho SQL não foi preservado na primeira aba',
    );

    /* Explorer: contagens reais e expansão de TABLE (objetos sob demanda). */
    assert(
      await waitFor(() => cdp.evaluate(`document.querySelectorAll('.obj-group__head').length > 0`), 25000),
      'Explorer não carregou grupos',
    );
    const groups = await cdp.evaluate(`[...document.querySelectorAll('.obj-group')].map(g => ({
      name: g.querySelector('.obj-group__name')?.textContent ?? '',
      count: g.querySelector('.obj-group__count')?.textContent ?? '',
    }))`);
    assert(groups.some(g => /TABLE/i.test(g.name)), `grupo TABLE ausente: ${JSON.stringify(groups)}`);
    await cdp.evaluate(`(() => {
      const group = [...document.querySelectorAll('.obj-group')].find(g =>
        /TABLE/i.test(g.querySelector('.obj-group__name')?.textContent ?? ''));
      group?.querySelector('.obj-group__head')?.click();
      return true;
    })()`);
    assert(
      await waitFor(() => cdp.evaluate(`document.querySelectorAll('button.obj').length > 0`), 25000),
      'Explorer não carregou objetos após expandir TABLE',
    );
    const objectCount = await cdp.evaluate(`document.querySelectorAll('button.obj').length`);

    /* Executa o SQL digitado no rascunho pela toolbar. */
    const clicked = await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Executar') && !b.disabled);
      if (!button) return false;
      button.click();
      return true;
    })()`);
    assert(clicked, 'botão Executar não encontrado');
    assert(
      await waitFor(
        () => cdp.evaluate(`document.querySelector('.grid')?.textContent.includes(${JSON.stringify(EXPECT)}) ?? false`),
        25000,
      ),
      `grid não exibiu ${EXPECT}`,
    );
    const gridText = await cdp.evaluate(`document.querySelector('.grid')?.innerText.slice(0, 200) ?? ''`);

    console.log(JSON.stringify({ connection: CONNECTION, objectCount, gridText, errors: cdp.errors }, null, 2));
    assert(!cdp.errors.length, `erros no renderer: ${cdp.errors.join(' | ')}`);
    console.log('g1-ui-smoke: ok');
  } catch (error) {
    console.error(`g1-ui-smoke: FAIL — ${error.message}`);
    console.error(log.join('').slice(-3000));
    process.exitCode = 1;
  } finally {
    cdp?.close();
    child.kill('SIGTERM');
  }
}

main();
