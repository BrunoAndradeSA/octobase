/* ============================================================================
   Smoke E2E do Modelo de joins (CDP, app real).

   Usa a conexão salva "Oracle Docker" no userData padrão. Abre a view indicada
   (default VW_ESTOQUE_BAIXO), confere a pré-carga das seis abas, a aba Modelo e
   o popup da view referenciada. Opt-in: não roda no CI.

   Cenário aninhado com fixtures próprias (recomendado):
     ./node_modules/.bin/electron scripts/view-model-smoke.cjs --no-sandbox --keep
     QC_VG_UI_VIEW=QC_VGM_NESTED2 QC_VG_UI_INNER=QC_VGM_NESTED \
       QC_VG_UI_DEEPER=QC_VGM_INNER node scripts/view-model-ui-smoke.cjs
     ./node_modules/.bin/electron scripts/view-model-smoke.cjs --no-sandbox --drop-only

   O owner é derivado do texto da conexão; não é fixo em DES.
   ========================================================================== */
'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const ELECTRON_BIN = require('electron');
const PORT = Number(process.env.QC_VG_UI_PORT || 9341);
const CLIENT_DIR = path.join(ROOT, 'vendor', 'instantclient', `${process.platform}-${process.arch}`);
const VIEW = process.env.QC_VG_UI_VIEW || 'VW_ESTOQUE_BAIXO';
const INNER_VIEW = process.env.QC_VG_UI_INNER || 'VW_PRODUTO_CATEGORIA';
const DEEPER_VIEW = process.env.QC_VG_UI_DEEPER || '';
const CONNECTION = process.env.QC_VG_UI_CONNECTION || 'Oracle Docker';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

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
        const page = targets.find(target =>
          target.type === 'page' && /index\.html|file:/.test(target.url));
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
        const text = message.params?.exceptionDetails?.exception?.description
          ?? message.params?.exceptionDetails?.text
          ?? 'exception';
        this.errors.push(String(text));
      }
      if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
        this.errors.push(String(message.params.entry.text));
      }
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

  async evaluate(expression, awaitPromise = true) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'evaluate exception');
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

function isBenignError(text) {
  return /message channel closed|listener indicated|Fontconfig|Gtk-WARNING/i.test(text);
}

async function main() {
  if (!fs.existsSync(path.join(CLIENT_DIR, 'libclntsh.so'))) {
    throw new Error(`Instant Client não encontrado em ${CLIENT_DIR}`);
  }
  const env = {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    OCTOBASE_CLIENT_REEXEC: '1',
    LD_LIBRARY_PATH: [CLIENT_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
  };
  const child = spawn(ELECTRON_BIN, [
    '.',
    `--remote-debugging-port=${PORT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
  ], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', chunk => {
      const text = String(chunk);
      log.push(text);
      if (log.length > 200) log.shift();
    });
  }

  let cdp = null;
  try {
    const target = await waitForTarget();
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    await waitFor(() => cdp.evaluate(`document.readyState === 'complete' && typeof window.api === 'object'`), 20000);

    const connectionReady = await waitFor(
      () => cdp.evaluate(`!![...document.querySelectorAll('.conn')]
        .find(item => item.textContent.includes(${JSON.stringify(CONNECTION)}))`),
      20000,
    );
    assert(connectionReady, `conexão "${CONNECTION}" não encontrada`);
    const connected = await cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll('.conn')]
        .find(item => item.textContent.includes(${JSON.stringify(CONNECTION)}));
      if (!el) return false;
      el.dispatchEvent(new MouseEvent('dblclick', {
        bubbles: true, cancelable: true, view: window,
      }));
      return true;
    })()`);
    assert(connected, `conexão "${CONNECTION}" não clicável`);

    const owner = await cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll('.conn')]
        .find(item => item.textContent.includes(${JSON.stringify(CONNECTION)}));
      const sub = el?.querySelector('.conn__sub')?.textContent ?? '';
      const match = /^([^@\s]+)@/.exec(sub);
      return (match ? match[1] : 'DES').toUpperCase();
    })()`);

    await waitFor(() => cdp.evaluate(`!!document.querySelector('input[aria-label="Filtrar objetos pelo nome"]')`), 20000);
    await cdp.evaluate(`(() => {
      const input = document.querySelector('input[aria-label="Filtrar objetos pelo nome"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(VIEW)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);

    const objectReady = await waitFor(
      () => cdp.evaluate(`!![...document.querySelectorAll('button.obj')]
        .find(item => item.textContent.includes(${JSON.stringify(VIEW)}))`),
      20000,
    );
    assert(objectReady, `view ${VIEW} não apareceu no Explorer`);
    await cdp.evaluate(`(() => {
      const object = [...document.querySelectorAll('button.obj')]
        .find(item => item.textContent.includes(${JSON.stringify(VIEW)}));
      object.click();
      return true;
    })()`);

    await waitFor(() => cdp.evaluate(`!!document.querySelector('#tab-model')`), 20000);
    const preloadDone = await waitFor(
      () => cdp.evaluate(`(() => {
        const count = id => document.querySelector(id + ' .tab__count')?.textContent?.trim() ?? '';
        return /^\\d+$/.test(count('#tab-structure'))
          && count('#tab-data') !== '…'
          && count('#tab-constraints') !== '…'
          && count('#tab-tables') !== '…'
          && count('#tab-model') !== '…'
          && count('#tab-ddl') !== '…'
          && count('#tab-model') !== '·';
      })()`),
      30000,
    );
    assert(preloadDone, 'pré-carga das seis abas não terminou (contagens presas em ·/…)');

    const tabs = await cdp.evaluate(`[...document.querySelectorAll('.tabs button')].map(button => ({
      id: button.id,
      text: button.textContent.trim(),
      count: button.querySelector('.tab__count')?.textContent ?? null,
    }))`);
    assert(tabs.some(tab => tab.id === 'tab-model'), 'aba Modelo não existe');
    assert(tabs.some(tab => tab.id === 'tab-data'), 'aba Dados não existe');
    assert(tabs.some(tab => tab.id === 'tab-ddl'), 'aba Script não existe');

    await cdp.evaluate(`document.querySelector('#tab-model').click()`);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('.join-panel')`), 20000);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('.join-panel .der-stage')`), 20000);
    const legend = await cdp.evaluate(`[...document.querySelectorAll('.join-legend__chip')].map(el => el.textContent)`);
    assert(legend.includes('INNER') && legend.includes('LEFT') && legend.includes('WHERE'), `legenda inesperada: ${legend.join(',')}`);
    const linkLabel = `Abrir diagrama de ${owner}.${INNER_VIEW}`;
    const hasLink = await cdp.evaluate(`!!document.querySelector('.join-panel .der-card__link[aria-label=${JSON.stringify(linkLabel)}]')`);
    assert(hasLink, `nó-link ${INNER_VIEW} não encontrado`);

    const linkFocused = await cdp.evaluate(`(() => {
      const link = document.querySelector('.join-panel .der-card__link[aria-label=${JSON.stringify(linkLabel)}]');
      if (!link) return false;
      link.focus();
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return document.activeElement === link;
    })()`);
    assert(linkFocused, 'ícone de link não recebeu foco antes do popup');
    await waitFor(() => cdp.evaluate(`!!document.querySelector('.dialog--join-model')`), 20000);
    const popupReady = await waitFor(
      () => cdp.evaluate(`document.querySelectorAll('.dialog--join-model .der-card').length >= 2`),
      20000,
    );
    if (!popupReady) {
      const diag = await cdp.evaluate(`(() => {
        const dialog = document.querySelector('.dialog--join-model');
        return {
          text: dialog?.innerText ?? null,
          cards: document.querySelectorAll('.dialog--join-model .der-card').length,
          html: dialog?.innerHTML.slice(0, 2500) ?? null,
        };
      })()`);
      console.error('DIAG popup:', JSON.stringify(diag, null, 2));
      const apiType = await cdp.evaluate(`typeof window.api.viewJoinGraph`);
      const tabId = await cdp.evaluate(`document.querySelector('.join-popup__nav')?.getAttribute('data-tab') ?? ''`);
      const direct = await Promise.race([
        cdp.evaluate(`window.api.viewJoinGraph(${JSON.stringify(tabId)}, ${JSON.stringify(owner)}, ${JSON.stringify(INNER_VIEW)})`),
        sleep(6000).then(() => 'TIMEOUT'),
      ]);
      console.error('DIAG api:', JSON.stringify({ apiType, tabId, direct }, null, 2));
    }
    assert(popupReady, 'popup não desenhou o grafo da view referenciada');
    const popupTitle = await cdp.evaluate(`document.querySelector('.dialog--join-model .dialog__title')?.textContent ?? ''`);
    assert(popupTitle.includes(INNER_VIEW), `título do popup inesperado: ${popupTitle}`);
    let deeperTitle = null;
    if (DEEPER_VIEW) {
      const deeperLabel = `Abrir diagrama de ${owner}.${DEEPER_VIEW}`;
      const deeperReady = await waitFor(
        () => cdp.evaluate(`!!document.querySelector('.dialog--join-model .der-card__link[aria-label=${JSON.stringify(deeperLabel)}]')`),
        20000,
      );
      assert(deeperReady, `link profundo ${DEEPER_VIEW} ausente`);
      await cdp.evaluate(`(() => {
        const link = document.querySelector('.dialog--join-model .der-card__link[aria-label=${JSON.stringify(deeperLabel)}]');
        link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        return true;
      })()`);
      await waitFor(
        () => cdp.evaluate(`document.querySelector('.dialog--join-model .dialog__title')?.textContent.includes(${JSON.stringify(DEEPER_VIEW)})`),
        20000,
      );
      deeperTitle = await cdp.evaluate(`document.querySelector('.dialog--join-model .dialog__title')?.textContent ?? ''`);
      const voltar = await cdp.evaluate(`!![...document.querySelectorAll('.dialog--join-model button')]
        .find(button => button.textContent.trim() === 'Voltar')`);
      assert(voltar, 'botão Voltar ausente no popup profundo');
      await cdp.evaluate(`(() => {
        const button = [...document.querySelectorAll('.dialog--join-model button')]
          .find(item => item.textContent.trim() === 'Voltar');
        button.click();
        return true;
      })()`);
      await waitFor(
        () => cdp.evaluate(`document.querySelector('.dialog--join-model .dialog__title')?.textContent.includes(${JSON.stringify(INNER_VIEW)})`),
        10000,
      );
    }
    const popupShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(
      path.join(ROOT, '.tmp', 'view-model-popup.png'),
      Buffer.from(popupShot.data, 'base64'),
    );

    await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitFor(() => cdp.evaluate(`!document.querySelector('.dialog--join-model')`), 10000);
    const restoredFocus = await cdp.evaluate(`document.activeElement?.getAttribute('aria-label') ?? ''`);
    assert.strictEqual(restoredFocus, linkLabel, `foco não voltou ao link: ${restoredFocus}`);

    /* Segunda view: grafo com joins reais na própria aba. */
    const secondView = process.env.QC_VG_UI_JOIN_VIEW || 'VW_PEDIDO_RESUMO';
    await cdp.evaluate(`(() => {
      const input = document.querySelector('input[aria-label="Filtrar objetos pelo nome"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(secondView)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    const secondReady = await waitFor(
      () => cdp.evaluate(`!![...document.querySelectorAll('button.obj')]
        .find(item => item.textContent.includes(${JSON.stringify(secondView)}))`),
      20000,
    );
    assert(secondReady, `view ${secondView} não apareceu no Explorer`);
    await cdp.evaluate(`(() => {
      const object = [...document.querySelectorAll('button.obj')]
        .find(item => item.textContent.includes(${JSON.stringify(secondView)}));
      object.click();
      return true;
    })()`);
    await waitFor(() => cdp.evaluate(`(() => {
      const count = document.querySelector('#tab-model .tab__count')?.textContent?.trim() ?? '';
      return count !== '…' && count !== '·' && count !== '';
    })()`), 30000);
    await cdp.evaluate(`document.querySelector('#tab-model').click()`);
    const secondGraph = await waitFor(
      () => cdp.evaluate(`document.querySelectorAll('.join-panel .der-card').length >= 3`),
      20000,
    );
    assert(secondGraph, 'grafo da segunda view não desenhou 3 nós');
    const secondMeta = await cdp.evaluate(`document.querySelector('.join-panel__meta')?.textContent ?? ''`);
    assert(secondMeta.includes('3 nós') && secondMeta.includes('2 joins'), `meta inesperada: ${secondMeta}`);
    const secondEdges = await cdp.evaluate(`document.querySelectorAll('.join-panel .der-edge').length`);
    assert.strictEqual(secondEdges, 2, `arestas da segunda view: ${secondEdges}`);
    const secondLabels = await cdp.evaluate(`[...document.querySelectorAll('.join-panel .der-edge__label-text')].map(el => el.textContent)`);
    assert(secondLabels.some(text => text.includes('INNER JOIN')), `sem INNER: ${secondLabels.join(' | ')}`);
    assert(secondLabels.some(text => text.includes('LEFT JOIN')), `sem LEFT: ${secondLabels.join(' | ')}`);

    /* Seleção destaca as relações incidentes e atenua as demais. */
    const selected = await cdp.evaluate(`(() => {
      const card = [...document.querySelectorAll('.join-panel .der-card')]
        .find(item => item.textContent.includes('CLIENTE'));
      if (!card) return false;
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    assert(selected, 'card CLIENTE não clicável');
    await waitFor(() => cdp.evaluate(`document.querySelectorAll('.join-panel .der-edge--active').length === 1`), 10000);
    const selectionEdges = await cdp.evaluate(`({
      active: document.querySelectorAll('.join-panel .der-edge--active').length,
      dimmed: document.querySelectorAll('.join-panel .der-edge--dimmed').length,
      selected: document.querySelectorAll('.join-panel .der-card[data-selected="true"]').length,
      connected: document.querySelectorAll('.join-panel .der-card[data-connected="true"]').length,
      dimCards: document.querySelectorAll('.join-panel .der-card[data-dimmed="true"]').length,
    })`);
    assert.strictEqual(selectionEdges.active, 1);
    assert.strictEqual(selectionEdges.dimmed, 1);
    assert.strictEqual(selectionEdges.selected, 1);
    assert.strictEqual(selectionEdges.connected, 2);
    assert.strictEqual(selectionEdges.dimCards, 1);

    /* Re-layout: o seletor troca hierárquico → grade; Reorganizar cicla. */
    await cdp.evaluate(`(() => {
      const select = document.querySelector('.join-layout__select');
      select.value = 'grid';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const gridMode = await waitFor(
      () => cdp.evaluate(`document.querySelector('.join-panel .der-stage')?.dataset.layout === 'grid'`),
      10000,
    );
    assert(gridMode, 'layout grade não aplicado');
    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('.join-layout__cycle')]
        .find(item => item.textContent.trim() === 'Reorganizar');
      button.click();
      return true;
    })()`);
    const circleMode = await waitFor(
      () => cdp.evaluate(`document.querySelector('.join-panel .der-stage')?.dataset.layout === 'circle'`),
      10000,
    );
    assert(circleMode, 'Reorganizar não ciclou para círculo');

    /* Arrastar livre: move CLIENTE e confere que a posição persiste ao voltar
       para a aba Modelo (cache em memória por view). */
    const dragBefore = await cdp.evaluate(`(() => {
      const card = [...document.querySelectorAll('.join-panel .der-card')]
        .find(item => item.textContent.includes('CLIENTE'));
      if (!card) return null;
      const bg = card.querySelector('.der-card__bg');
      return { x: Number(bg.getAttribute('x')), y: Number(bg.getAttribute('y')) };
    })()`);
    assert(dragBefore, 'card CLIENTE não encontrado para arrastar');
    await cdp.evaluate(`(() => {
      const card = [...document.querySelectorAll('.join-panel .der-card')]
        .find(item => item.textContent.includes('CLIENTE'));
      const rect = card.getBoundingClientRect();
      const opts = {
        bubbles: true, cancelable: true, pointerId: 42, pointerType: 'mouse',
        button: 0, buttons: 1, clientX: rect.left + 24, clientY: rect.top + 12,
      };
      card.dispatchEvent(new PointerEvent('pointerdown', opts));
      card.dispatchEvent(new PointerEvent('pointermove', {
        ...opts, clientX: opts.clientX + 140, clientY: opts.clientY + 60,
      }));
      card.dispatchEvent(new PointerEvent('pointerup', {
        ...opts, buttons: 0, clientX: opts.clientX + 140, clientY: opts.clientY + 60,
      }));
      return true;
    })()`);
    const dragAfter = await waitFor(
      () => cdp.evaluate(`(() => {
        const card = [...document.querySelectorAll('.join-panel .der-card')]
          .find(item => item.textContent.includes('CLIENTE'));
        const bg = card?.querySelector('.der-card__bg');
        if (!bg) return null;
        const x = Number(bg.getAttribute('x'));
        const y = Number(bg.getAttribute('y'));
        return (Math.abs(x - ${dragBefore.x}) > 1 || Math.abs(y - ${dragBefore.y}) > 1)
          ? { x, y }
          : null;
      })()`),
      10000,
    );
    assert(dragAfter, 'arrastar o card não mudou a posição');
    await cdp.evaluate(`document.querySelector('#tab-structure').click()`);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('#tab-model')`), 10000);
    await cdp.evaluate(`document.querySelector('#tab-model').click()`);
    const dragPersisted = await waitFor(
      () => cdp.evaluate(`(() => {
        const card = [...document.querySelectorAll('.join-panel .der-card')]
          .find(item => item.textContent.includes('CLIENTE'));
        const bg = card?.querySelector('.der-card__bg');
        if (!bg) return null;
        return Math.abs(Number(bg.getAttribute('x')) - ${dragAfter.x}) <= 1
          && Math.abs(Number(bg.getAttribute('y')) - ${dragAfter.y}) <= 1;
      })()`),
      15000,
    );
    assert(dragPersisted, 'posição arrastada não persistiu ao voltar para Modelo');
    const manualChip = await cdp.evaluate(`!![...document.querySelectorAll('.join-panel .chip')]
      .find(item => item.textContent.trim() === 'livre')`);
    assert(manualChip, 'chip livre ausente após arrastar');

    const tabShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await cdp.evaluate(`(() => {
      const select = document.querySelector('.join-layout__select');
      select.value = 'grid';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const resetByLayout = await waitFor(
      () => cdp.evaluate(`(() => {
        const stage = document.querySelector('.join-panel .der-stage');
        const chip = [...document.querySelectorAll('.join-panel .chip')]
          .find(item => item.textContent.trim() === 'livre');
        return stage?.dataset.layout === 'grid' && !chip;
      })()`),
      10000,
    );
    assert(resetByLayout, 'trocar layout não limpou as posições livres');
    fs.writeFileSync(
      path.join(ROOT, '.tmp', 'view-model-tab.png'),
      Buffer.from(tabShot.data, 'base64'),
    );

    const errors = cdp.errors.filter(text => !isBenignError(text));
    assert.strictEqual(errors.length, 0, `erros no console: ${errors.join(' | ')}`);

    console.log('view-model-ui-smoke: PASS');
    console.log(JSON.stringify({
      view: VIEW,
      owner,
      inner: INNER_VIEW,
      deeper: DEEPER_VIEW || null,
      deeperTitle,
      tabs,
      legend,
      popupTitle,
      secondView,
      secondMeta,
      secondEdges,
      secondLabels,
      selectionEdges,
      layoutModes: ['grid', 'circle'],
      dragBefore,
      dragAfter,
    }, null, 2));
  } catch (error) {
    console.error('view-model-ui-smoke: FAIL', error?.message ?? error);
    console.error(log.join('').slice(-4000));
    process.exitCode = 1;
  } finally {
    cdp?.close();
    child.kill('SIGKILL');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
