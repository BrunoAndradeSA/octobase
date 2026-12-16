#!/usr/bin/env node
/* Smoke E2E de cenários (opt-in, app real + Oracle de testes).
 *
 * Cobertura:
 *  - paginação por cursor de 10k linhas + orçamento de tempo por página (M3)
 *  - ordenação local 3 estados (asc/desc/original) sobre linhas carregadas
 *  - DBMS_OUTPUT
 *  - DDL CREATE/DROP com refresh de contagem do Explorer
 *  - transação por aba: INSERT -> Rollback/Commit com diálogo de confirmação
 *    (confirmCommitRollback=true, M5) e COUNT na mesma sessão
 *  - Command Window
 *  - instrumentação contínua (G4): boot/query/página dentro dos orçamentos de
 *    `window.__octobasePerf` e `renderProbe` ativo no build de produção
 *
 * Entrada de SQL determinística pelo Recall (histórico semeado em localStorage),
 * com oráculo de tamanho pelo contador "N car" do painel.
 *
 * Uso:
 *   xvfb-run -a npm run test:g3-ui
 *   OCTOBASE_G3_UI_CONNECTION="Oracle Docker" OCTOBASE_G3_UI_PORT=9346 \
 *   OCTOBASE_G3_UI_PAGES=10 xvfb-run -a npm run test:g3-ui
 */
'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const ELECTRON_BIN = require('electron');
const PORT = Number(process.env.OCTOBASE_G3_UI_PORT || 9346);
const CONNECTION = process.env.OCTOBASE_G3_UI_CONNECTION || 'Oracle Docker';
const TABLE = process.env.OCTOBASE_G3_UI_TABLE || 'QC_G3_SMOKE';
const PAGES = Math.max(2, Number(process.env.OCTOBASE_G3_UI_PAGES || 10));
const PAGE_BUDGET_MS = Number(process.env.OCTOBASE_G3_UI_PAGE_BUDGET_MS || 1500);
const SORT_BUDGET_MS = Number(process.env.OCTOBASE_G3_UI_SORT_BUDGET_MS || 1500);
const PREFS_KEY = 'octobase.preferences';
const HISTORY_KEY = 'octobase.sqlHistory.v1';

const SQL = {
  select10k:
    "SELECT LEVEL N, RPAD(q'[X]', 20, q'[X]') S FROM dual CONNECT BY LEVEL <= 10000",
  dbms: "BEGIN DBMS_OUTPUT.PUT_LINE(q'[G3_OUTPUT_OK]'); END;",
  create: `CREATE TABLE ${TABLE} (ID NUMBER)`,
  insert: `INSERT INTO ${TABLE} VALUES (1)`,
  count: `SELECT COUNT(*) AS CNT FROM ${TABLE}`,
  drop: `DROP TABLE ${TABLE} PURGE`,
};
const SEED_ORDER = ['drop', 'count', 'insert', 'create', 'dbms', 'select10k'];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(fn, timeoutMs = 20000, intervalMs = 100) {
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
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate exception',
      );
    }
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
  let prevStorage = null;
  const result = {};
  const failed = [];
  const check = (cond, name, extra) => {
    if (!cond) failed.push(extra ? `${name} :: ${String(extra).slice(0, 160)}` : name);
    return cond;
  };

  try {
    const target = await waitForTarget();
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');

    const pageReady = () =>
      waitFor(() => cdp.evaluate(`document.readyState === 'complete' && typeof window.api === 'object'`));

    check(await pageReady(), 'API do preload pronta');
    check(
      await waitFor(() =>
        cdp.evaluate(
          `!![...document.querySelectorAll('.conn')].find(el => el.textContent.includes(${JSON.stringify(CONNECTION)}))`,
        ),
      ),
      `conexão "${CONNECTION}" encontrada`,
    );

    /* Semeia histórico (Recall) e preferência de confirmação de COMMIT/ROLLBACK. */
    prevStorage = await cdp.evaluate(`({
      prefs: localStorage.getItem(${JSON.stringify(PREFS_KEY)}),
      history: localStorage.getItem(${JSON.stringify(HISTORY_KEY)}),
    })`);
    const now = Date.now();
    const seeded = SEED_ORDER.map((key, i) => ({
      sql: SQL[key],
      at: now - i,
      connectionName: CONNECTION,
    }));
    await cdp.evaluate(`(() => {
      let prefs = {};
      try { prefs = JSON.parse(localStorage.getItem(${JSON.stringify(PREFS_KEY)}) || '{}') || {}; } catch {}
      prefs = { ...prefs, version: 4, behavior: { ...(prefs.behavior || {}), confirmCommitRollback: true } };
      localStorage.setItem(${JSON.stringify(PREFS_KEY)}, JSON.stringify(prefs));
      localStorage.setItem(${JSON.stringify(HISTORY_KEY)}, ${JSON.stringify(JSON.stringify(seeded))});
      window.__g3ReloadMarker = true;
      location.reload();
      return true;
    })()`);
    check(
      await waitFor(
        () =>
          cdp.evaluate(
            `typeof window.__g3ReloadMarker === 'undefined' && document.readyState === 'complete' && typeof window.api === 'object'`,
          ),
        30000,
      ),
      'app recarregado após semear storage',
    );
    check(
      await waitFor(() =>
        cdp.evaluate(
          `!![...document.querySelectorAll('.conn')].find(el => el.textContent.includes(${JSON.stringify(CONNECTION)}))`,
        ),
      ),
      'conexão visível após reload',
    );
    check(
      await waitFor(
        () =>
          cdp.evaluate(
            `Boolean(window.__octobasePerf && window.__renderProbe && window.__octobasePerf.snapshot().timings['boot.ready'])`,
          ),
        15000,
      ),
      'probe contínuo disponível e boot.ready registrado',
    );

    await cdp.evaluate(`(() => {
      window.__smoke = {
        sqlMeta: () => (document.querySelector('.workspace__sql .panel__meta')?.textContent ?? '').match(/\\d+ car/)?.[0] ?? '',
        gridMeta: () => document.querySelector('.grid-toolbar__meta')?.textContent?.trim() ?? '',
        gridText: () => document.querySelector('.grid')?.textContent ?? '',
        gridRows: () => document.querySelectorAll('.grid tbody tr[data-row]').length,
        cell: col => document.querySelector('.grid tbody tr[data-row="0"]')?.querySelectorAll('td')[col]?.textContent?.trim() ?? '',
        groupCount: () => [...document.querySelectorAll('.obj-group')]
          .find(g => /TABLE/i.test(g.querySelector('.obj-group__name')?.textContent ?? ''))
          ?.querySelector('.obj-group__count')?.textContent ?? null,
        objs: () => document.querySelectorAll('button.obj').length,
        txChip: () => Boolean(document.querySelector('.sessiontab.is-active .sessiontab__tx')),
        tabCount: () => document.querySelectorAll('.sessiontab').length,
        dialogTitle: () => document.querySelector('.dialog__title')?.textContent ?? null,
      };
      return true;
    })()`);

    /* Limpa tabela de fixture de execuções anteriores via API (sessão transitória). */
    const cleanupTable = async () => {
      const ok = await cdp.evaluate(`(async () => {
        const list = await window.api.connectionsList();
        const conn = (list?.connections ?? []).find(c => c.name === ${JSON.stringify(CONNECTION)});
        if (!conn) return false;
        const opened = await window.api.connectionsOpen({ id: conn.id });
        if (!opened || opened.status !== 'connected' || !opened.sessionId) return false;
        await window.api.executeScript(opened.sessionId, ${JSON.stringify(SQL.drop)}).catch(() => {});
        await window.api.connectionsCloseSessions(conn.id, { force: true }).catch(() => {});
        return true;
      })()`);
      return ok;
    };
    await cleanupTable();

    const dblConnection = () =>
      cdp.evaluate(`(() => {
        const el = [...document.querySelectorAll('.conn')].find(i => i.textContent.includes(${JSON.stringify(CONNECTION)}));
        if (!el) return false;
        el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
        return true;
      })()`);

    check(await dblConnection(), 'conectou pela UI');
    check(
      await waitFor(() => cdp.evaluate(`!!document.querySelector('.monaco-editor textarea')`), 25000),
      'editor Monaco montou (lazy)',
    );
    check(
      await waitFor(
        () =>
          cdp.evaluate(
            `typeof window.__smoke.groupCount() === 'string' && /^\\d+$/.test(window.__smoke.groupCount())`,
          ),
        25000,
      ),
      'contagens do Explorer carregadas',
    );
    const baseTableCount = Number(await cdp.evaluate(`window.__smoke.groupCount()`));
    result.baseTableCount = baseTableCount;

    const newTab = async label => {
      const before = await cdp.evaluate(`window.__smoke.tabCount()`);
      check(await dblConnection(), `nova aba (${label})`);
      check(
        await waitFor(() => cdp.evaluate(`window.__smoke.tabCount() > ${before}`), 15000),
        `aba nova abriu (${label})`,
      );
      check(
        await waitFor(() => cdp.evaluate(`window.__smoke.sqlMeta() === '0 car'`), 10000),
        `aba vazia (${label})`,
      );
    };

    const selectAllInEditor = async () => {
      await cdp.evaluate(`document.querySelector('.monaco-editor textarea')?.focus(); true`);
      await sleep(80);
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'a',
        code: 'KeyA',
        windowsVirtualKeyCode: 65,
        nativeVirtualKeyCode: 65,
        modifiers: 2,
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'a',
        code: 'KeyA',
        windowsVirtualKeyCode: 65,
        nativeVirtualKeyCode: 65,
        modifiers: 2,
      });
      await sleep(80);
    };

    const recall = async (key, { replace = false } = {}) => {
      const sql = SQL[key];
      if (replace) await selectAllInEditor();
      check(
        await cdp.evaluate(
          `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Recall') && !b.disabled)?.click(); true`,
        ),
        `abriu Recall (${key})`,
      );
      check(
        await waitFor(() => cdp.evaluate(`!!document.querySelector('.recall-item')`), 5000),
        `diálogo Recall aberto (${key})`,
      );
      check(
        await cdp.evaluate(`(() => {
          const item = [...document.querySelectorAll('.recall-item')].find(i =>
            (i.querySelector('.recall-item__sql')?.textContent ?? '') === ${JSON.stringify(sql)});
          if (!item) return false;
          item.click();
          return true;
        })()`),
        `pick do Recall (${key})`,
      );
      const want = `${sql.length} car`;
      check(
        await waitFor(() => cdp.evaluate(`window.__smoke.sqlMeta() === ${JSON.stringify(want)}`), 5000),
        `SQL no editor (${key})`,
        await cdp.evaluate(`window.__smoke.sqlMeta()`),
      );
    };

    const clickButton = text =>
      cdp.evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(text)}) && !b.disabled);
        if (!button) return false;
        button.click();
        return true;
      })()`);

    const clickTopbar = label =>
      cdp.evaluate(`(() => {
        const button = [...document.querySelectorAll('.topbar__actions button')]
          .find(b => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled);
        if (!button) return false;
        button.click();
        return true;
      })()`);

    const clickDialogConfirm = label =>
      cdp.evaluate(`(() => {
        const button = [...document.querySelectorAll('.dialog__foot button')]
          .find(b => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled);
        if (!button) return false;
        button.click();
        return true;
      })()`);

    const run = () => clickButton('Executar');

    /* 1) 10k: paginação, orçamento por página e sort 3 estados. */
    await recall('select10k');
    const tRun = Date.now();
    check(await run(), 'Executar 10k');
    check(
      await waitFor(() => cdp.evaluate(`window.__smoke.gridMeta().includes('200')`), 30000),
      'primeira página (200 linhas)',
    );
    result.firstPageMs = Date.now() - tRun;
    result.pages = [{ rows: 200, ms: result.firstPageMs }];
    await cdp.evaluate(`document.querySelector('.grid-wrap')?.focus(); true`);
    let maxPageMs = result.firstPageMs;
    for (let page = 2; page <= PAGES; page++) {
      const expected = String(page * 200);
      const t0 = Date.now();
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'PageDown',
        code: 'PageDown',
        windowsVirtualKeyCode: 34,
        nativeVirtualKeyCode: 34,
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'PageDown',
        code: 'PageDown',
        windowsVirtualKeyCode: 34,
        nativeVirtualKeyCode: 34,
      });
      check(
        await waitFor(
          () => cdp.evaluate(`window.__smoke.gridMeta().includes(${JSON.stringify(expected)})`),
          30000,
          50,
        ),
        `página ${page} carregada (${expected} linhas)`,
        await cdp.evaluate(`window.__smoke.gridMeta()`),
      );
      const ms = Date.now() - t0;
      result.pages.push({ rows: page * 200, ms });
      maxPageMs = Math.max(maxPageMs, ms);
      await sleep(50);
    }
    result.maxPageMs = maxPageMs;
    check(maxPageMs <= PAGE_BUDGET_MS, `orçamento de página (max ${maxPageMs}ms <= ${PAGE_BUDGET_MS}ms)`);
    await cdp.evaluate(`document.querySelector('.grid-wrap')?.focus(); true`);
    for (let i = 0; i < PAGES + 2; i++) {
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'PageUp',
        code: 'PageUp',
        windowsVirtualKeyCode: 33,
        nativeVirtualKeyCode: 33,
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'PageUp',
        code: 'PageUp',
        windowsVirtualKeyCode: 33,
        nativeVirtualKeyCode: 33,
      });
      await sleep(25);
    }
    check(
      await waitFor(() => cdp.evaluate(`!!document.querySelector('.grid tbody tr[data-row="0"]')`), 5000),
      'linha 0 visível após voltar ao topo',
    );

    const sortByN = () =>
      cdp.evaluate(`(() => {
        const button = [...document.querySelectorAll('.grid thead th .grid__sort')]
          .find(b => b.closest('th')?.querySelector('.grid__col')?.textContent.trim() === 'N');
        if (!button) return false;
        button.click();
        return true;
      })()`);
    const ascStart = Date.now();
    check(await sortByN(), 'sort asc clique');
    check(
      await waitFor(() => cdp.evaluate(`document.querySelector('.grid thead th[aria-sort="ascending"]') !== null`), 5000, 50),
      'aria-sort ascending',
    );
    result.sortAscMs = Date.now() - ascStart;
    result.sortAscFirst = await cdp.evaluate(`window.__smoke.cell(1)`);
    check(result.sortAscFirst === '1', 'sort asc: primeira linha N=1', result.sortAscFirst);

    const descStart = Date.now();
    check(await sortByN(), 'sort desc clique');
    check(
      await waitFor(() => cdp.evaluate(`document.querySelector('.grid thead th[aria-sort="descending"]') !== null`), 5000, 50),
      'aria-sort descending',
    );
    result.sortDescMs = Date.now() - descStart;
    result.sortDescFirst = await cdp.evaluate(`window.__smoke.cell(1)`);
    const maxLoaded = String(PAGES * 200);
    check(result.sortDescFirst === maxLoaded, `sort desc: primeira linha N=${maxLoaded}`, result.sortDescFirst);
    check(
      Math.max(result.sortAscMs, result.sortDescMs) <= SORT_BUDGET_MS,
      `orçamento de sort (<= ${SORT_BUDGET_MS}ms)`,
    );

    check(await sortByN(), 'sort original clique');
    check(
      await waitFor(() => cdp.evaluate(`document.querySelector('.grid thead th[aria-sort="none"]') !== null`), 5000, 50),
      'aria-sort none (original)',
    );
    result.sortOriginalFirst = await cdp.evaluate(`window.__smoke.cell(1)`);
    check(result.sortOriginalFirst === '1', 'sort original: primeira linha N=1', result.sortOriginalFirst);

    /* 2) DBMS_OUTPUT. */
    await newTab('dbms');
    await recall('dbms');
    check(await run(), 'Executar DBMS_OUTPUT');
    check(
      await waitFor(
        () => cdp.evaluate(`document.querySelector('.exec__output')?.textContent.includes('G3_OUTPUT_OK') ?? false`),
        15000,
      ),
      'DBMS_OUTPUT exibido',
    );

    /* 3) CREATE + refresh da contagem do Explorer. */
    await newTab('create');
    await recall('create');
    check(await run(), 'Executar CREATE');
    check(
      await waitFor(
        () => cdp.evaluate(`Number(window.__smoke.groupCount()) === ${baseTableCount + 1}`),
        15000,
      ),
      'contagem TABLE +1 após CREATE',
      await cdp.evaluate(`window.__smoke.groupCount()`),
    );
    result.tableCountAfterCreate = Number(await cdp.evaluate(`window.__smoke.groupCount()`));

    /* 4) Transação por aba: INSERT -> Rollback (com diálogo) -> COUNT=0. */
    await newTab('insert-rollback');
    await recall('insert');
    check(await run(), 'Executar INSERT (rollback)');
    check(
      await waitFor(() => cdp.evaluate(`window.__smoke.txChip()`), 10000),
      'chip de transação após INSERT',
    );
    check(await clickTopbar('Rollback'), 'clique Rollback');
    const rollbackDialogOk = await waitFor(
      () => cdp.evaluate(`window.__smoke.dialogTitle() === 'Confirmar ROLLBACK?'`),
      5000,
    );
    check(
      rollbackDialogOk,
      'diálogo Confirmar ROLLBACK aberto (confirmCommitRollback=true)',
      await cdp.evaluate(`window.__smoke.dialogTitle()`),
    );
    if (rollbackDialogOk) result.rollbackDialog = true;
    check(await clickDialogConfirm('Rollback'), 'confirmar Rollback no diálogo');
    check(
      await waitFor(() => cdp.evaluate(`!window.__smoke.txChip() && !document.querySelector('.dialog__title')`), 10000),
      'chip de transação removido após Rollback',
    );
    await recall('count', { replace: true });
    check(await run(), 'Executar COUNT após Rollback');
    check(
      await waitFor(() => cdp.evaluate(`window.__smoke.gridText().includes('CNT')`), 15000),
      'grid do COUNT renderizado',
    );
    const countAfterRollback = await cdp.evaluate(`window.__smoke.cell(1)`);
    result.countAfterRollback = countAfterRollback;
    check(countAfterRollback === '0', 'COUNT=0 na mesma sessão após Rollback', countAfterRollback);

    /* 5) Commit com diálogo e COUNT=1 na mesma sessão. */
    await recall('insert', { replace: true });
    check(await run(), 'Executar INSERT (commit)');
    check(await waitFor(() => cdp.evaluate(`window.__smoke.txChip()`), 10000), 'chip após segundo INSERT');
    check(await clickTopbar('Commit'), 'clique Commit');
    check(
      await waitFor(() => cdp.evaluate(`window.__smoke.dialogTitle() === 'Confirmar COMMIT?'`), 5000),
      'diálogo Confirmar COMMIT aberto',
      await cdp.evaluate(`window.__smoke.dialogTitle()`),
    );
    result.commitDialog = true;
    check(await clickDialogConfirm('Commit'), 'confirmar Commit no diálogo');
    check(
      await waitFor(() => cdp.evaluate(`!window.__smoke.txChip() && !document.querySelector('.dialog__title')`), 10000),
      'chip removido após Commit',
    );
    await recall('count', { replace: true });
    check(await run(), 'Executar COUNT após Commit');
    check(await waitFor(() => cdp.evaluate(`window.__smoke.gridText().includes('CNT')`), 15000), 'grid do COUNT pós-Commit');
    const countAfterCommit = await cdp.evaluate(`window.__smoke.cell(1)`);
    result.countAfterCommit = countAfterCommit;
    check(countAfterCommit === '1', 'COUNT=1 após Commit', countAfterCommit);

    /* 6) DROP + contagem volta ao baseline. */
    await newTab('drop');
    await recall('drop');
    check(await run(), 'Executar DROP');
    check(
      await waitFor(() => cdp.evaluate(`Number(window.__smoke.groupCount()) === ${baseTableCount}`), 15000),
      'contagem TABLE de volta ao baseline',
      await cdp.evaluate(`window.__smoke.groupCount()`),
    );
    result.tableCountAfterDrop = Number(await cdp.evaluate(`window.__smoke.groupCount()`));

    /* 7) Command Window. */
    check(await clickButton('Command'), 'abrir Command Window');
    check(
      await waitFor(() => cdp.evaluate(`!!document.querySelector('section.command textarea.command__input')`)),
      'console montado',
    );
    await cdp.evaluate(`document.querySelector('section.command textarea.command__input')?.focus(); true`);
    await cdp.send('Input.insertText', { text: 'SELECT 1 AS CMD FROM dual' });
    check(
      await cdp.evaluate(`document.querySelector('section.command form button[type=submit]')?.click(); true`),
      'executar comando',
    );
    result.commandTranscript = await waitFor(
      () =>
        cdp.evaluate(
          `document.querySelector('.command__output')?.textContent.includes('retornada') ? document.querySelector('.command__output')?.innerText.slice(0, 180) : null`,
        ),
      25000,
    );
    check(result.commandTranscript, 'transcript do comando concluído', result.commandTranscript);
    check(/CMD/.test(result.commandTranscript ?? ''), 'saída do comando contém CMD');

    /* 8) Instrumentação contínua (G4): boot, consulta e páginas dentro do orçamento. */
    const perf = await cdp.evaluate(`window.__octobasePerf.snapshot()`);
    const bootSample = perf?.timings?.['boot.ready'];
    const querySample = perf?.timings?.['query.execute'];
    const pageSample = perf?.timings?.['query.page'];
    result.perf = {
      budgets: perf?.budgets ?? null,
      marks: perf?.marks ?? {},
      bootMs: bootSample?.last ?? null,
      bootBudgetMs: perf?.budgets?.bootMs ?? null,
      queryCount: querySample?.count ?? 0,
      queryMaxMs: querySample?.max ?? null,
      queryBudgetMs: perf?.budgets?.queryMs ?? null,
      pageCount: pageSample?.count ?? 0,
      pageMaxMs: pageSample?.max ?? null,
      pageBudgetMs: perf?.budgets?.pageMs ?? null,
      renderCounts: perf?.renders ?? {},
      violations: perf?.violations ?? [],
    };
    check(Number.isFinite(result.perf.bootMs), 'métrica boot.ready registrada', result.perf.bootMs);
    check(
      result.perf.bootMs <= result.perf.bootBudgetMs,
      `orçamento de boot (${result.perf.bootMs}ms <= ${result.perf.bootBudgetMs}ms)`,
    );
    check(result.perf.queryCount > 0, 'métrica query.execute registrada');
    check(
      result.perf.queryMaxMs <= result.perf.queryBudgetMs,
      `orçamento de query (max ${result.perf.queryMaxMs}ms <= ${result.perf.queryBudgetMs}ms)`,
    );
    check(
      result.perf.pageCount >= PAGES - 1,
      `métrica query.page registrada (${result.perf.pageCount} >= ${PAGES - 1})`,
    );
    check(
      result.perf.pageMaxMs <= result.perf.pageBudgetMs,
      `orçamento contínuo de página (max ${result.perf.pageMaxMs}ms <= ${result.perf.pageBudgetMs}ms)`,
    );
    check(
      Array.isArray(result.perf.violations) && result.perf.violations.length === 0,
      'sem violações de orçamento no probe contínuo',
      JSON.stringify(result.perf.violations),
    );
    check(
      (result.perf.renderCounts?.App ?? 0) > 0,
      'renderProbe ativo também no build de produção',
      JSON.stringify(result.perf.renderCounts),
    );

    result.rendererErrors = cdp.errors.filter(e => !/favicon|Autofill/i.test(e));
    check(!result.rendererErrors.length, 'sem erros no renderer', result.rendererErrors.join(' | '));
  } catch (error) {
    failed.push(`exceção do smoke: ${error.message}`);
  } finally {
    if (cdp) {
      /* Restaura storage e limpa fixture antes de encerrar (best-effort). */
      try {
        if (prevStorage) {
          await cdp.evaluate(`(() => {
            const prev = ${JSON.stringify(prevStorage)};
            const restore = (key, value) => {
              if (value == null) localStorage.removeItem(key);
              else localStorage.setItem(key, value);
            };
            restore(${JSON.stringify(PREFS_KEY)}, prev.prefs);
            restore(${JSON.stringify(HISTORY_KEY)}, prev.history);
            return true;
          })()`);
        }
        const list = await cdp.evaluate(`(async () => {
          const list = await window.api.connectionsList();
          const conn = (list?.connections ?? []).find(c => c.name === ${JSON.stringify(CONNECTION)});
          if (!conn) return false;
          const opened = await window.api.connectionsOpen({ id: conn.id });
          if (!opened || opened.status !== 'connected' || !opened.sessionId) return false;
          await window.api.executeScript(opened.sessionId, ${JSON.stringify(SQL.drop)}).catch(() => {});
          await window.api.connectionsCloseSessions(conn.id, { force: true }).catch(() => {});
          return true;
        })()`);
        void list;
      } catch {
        /* app pode já estar encerrando */
      }
      cdp.close();
    }
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }

  if (failed.length) {
    console.log('parcial: ' + JSON.stringify(result, null, 2));
    console.error(`g3-ui-smoke: FALHAS (${failed.length})\n- ${failed.join('\n- ')}`);
    console.error(log.join('').slice(-1600));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(result, null, 2));
    console.log('g3-ui-smoke: ok');
  }
}

main();
