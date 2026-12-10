/* ============================================================================
   Smoke E2E do Modelo de chamadas PL/SQL (CDP, app real).

   Usa a conexão salva "Oracle Docker" no userData padrão. Exige as fixtures
   QC_CG_* criadas pelo smoke de leitura:

     ./node_modules/.bin/electron scripts/call-graph-smoke.cjs --no-sandbox --keep
     node scripts/call-graph-ui-smoke.cjs
     ./node_modules/.bin/electron scripts/call-graph-smoke.cjs --no-sandbox --drop-only

   O owner é derivado do texto da conexão; não é fixo em DES.
   ========================================================================== */
'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const ELECTRON_BIN = require('electron');
const PORT = Number(process.env.QC_CG_UI_PORT || 9342);
const CLIENT_DIR = path.join(ROOT, 'vendor', 'instantclient', `${process.platform}-${process.arch}`);
const CONNECTION = process.env.QC_CG_UI_CONNECTION || 'Oracle Docker';
const PACKAGE_NAME = 'QC_CG_PKG_A';
const FUNCTION_NAME = 'QC_CG_F';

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

function cardSelector(key) {
  return `.call-panel .der-card[data-der-card=${JSON.stringify(key)}]`;
}

async function filterAndOpen(cdp, name) {
  await waitFor(() => cdp.evaluate(`!!document.querySelector('input[aria-label="Filtrar objetos pelo nome"]')`), 20000);
  await cdp.evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Filtrar objetos pelo nome"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(name)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  const ready = await waitFor(
    () => cdp.evaluate(`!![...document.querySelectorAll('button.obj')]
      .find(item => item.textContent.includes(${JSON.stringify(name)}))`),
    20000,
  );
  assert(ready, `objeto ${name} não apareceu no Explorer`);
  await cdp.evaluate(`(() => {
    const object = [...document.querySelectorAll('button.obj')]
      .find(item => item.textContent.includes(${JSON.stringify(name)}));
    object.click();
    return true;
  })()`);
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

    /* Fase 1: package, primeiro nível automático e uma expansão por clique. */
    await filterAndOpen(cdp, PACKAGE_NAME);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('#tab-model')`), 30000);
    await cdp.evaluate(`document.querySelector('#tab-model').click()`);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('.call-panel .der-stage')`), 30000);
    const rootReady = await waitFor(
      () => cdp.evaluate(`document.querySelectorAll('.call-panel .der-card').length === 7`),
      20000,
    );
    assert(rootReady, 'primeiro nível não desenhou os 7 nós esperados');

    const meta = await cdp.evaluate(`document.querySelector('.call-panel .join-panel__meta')?.textContent ?? ''`);
    assert(meta.includes('7 nós'), `meta inesperada: ${meta}`);
    assert(meta.includes('chamada'), `meta sem contagem de chamadas: ${meta}`);
    const legend = await cdp.evaluate(`[...document.querySelectorAll('.call-panel .join-legend__chip')].map(el => el.textContent)`);
    assert(legend.includes('CALLS') && legend.includes('DECLARES'), `legenda inesperada: ${legend.join(',')}`);

    const kinds = await cdp.evaluate(`(() => {
      const card = key => document.querySelector(${JSON.stringify('.call-panel .der-card[data-der-card="')} + key + '"]');
      const read = key => card(key)?.getAttribute('data-kind') ?? null;
      return {
        pkg: read(${JSON.stringify(`${owner}.QC_CG_PKG_A`)}),
        a1: read(${JSON.stringify(`${owner}.QC_CG_PKG_A.A1`)}),
        a2: read(${JSON.stringify(`${owner}.QC_CG_PKG_A.A2`)}),
        p1: read(${JSON.stringify(`${owner}.QC_CG_PKG_A.P1`)}),
        local: read(${JSON.stringify(`${owner}.QC_CG_PKG_A.LOCAL_F`)}),
        b1: read(${JSON.stringify(`${owner}.QC_CG_PKG_B.B1`)}),
        b2: read(${JSON.stringify(`${owner}.QC_CG_PKG_B.B2`)}),
      };
    })()`);
    assert.deepStrictEqual(kinds, {
      pkg: 'PACKAGE',
      a1: 'FUNCTION',
      a2: 'PROCEDURE',
      p1: 'PROCEDURE',
      local: 'FUNCTION',
      b1: 'ROUTINE',
      b2: 'ROUTINE',
    }, `tipos inesperados: ${JSON.stringify(kinds)}`);

    const privateP1 = await cdp.evaluate(`document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.P1`))})?.getAttribute('data-private')`);
    assert.strictEqual(privateP1, 'true', 'P1 deveria ser privada (só no corpo)');
    const expandedA1 = await cdp.evaluate(`document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.A1`))})?.getAttribute('data-expanded')`);
    assert.strictEqual(expandedA1, 'true', 'A1 deveria estar expandida no primeiro nível');
    const expandableB1 = await cdp.evaluate(`document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_B.B1`))})?.getAttribute('data-expandable')`);
    assert.strictEqual(expandableB1, 'true', 'B1 deveria ser expansível');

    const noSystem = await cdp.evaluate(`!document.querySelector('.call-panel .der-card[data-kind="EXTERNAL"], .call-panel .der-card[data-kind="UNRESOLVED"]')`);
    assert(noSystem, 'nós externos/não resolvidos não deveriam aparecer no primeiro nível');
    const text = await cdp.evaluate(`document.querySelector('.call-panel .der-stage')?.textContent ?? ''`);
    assert(!/DBMS_OUTPUT|SYS\.|UTL_/.test(text), 'objetos de sistema não deveriam aparecer');

    await cdp.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_B.B1`))});
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    const expandedReady = await waitFor(
      () => cdp.evaluate(`document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_B.B1`))})?.getAttribute('data-expanded') === 'true'`),
      20000,
    );
    assert(expandedReady, 'clique em B1 não marcou o nó como expandido');
    const growth = await waitFor(
      () => cdp.evaluate(`document.querySelectorAll('.call-panel .der-card').length === 10`),
      20000,
    );
    assert(growth, 'expansão de B1 não adicionou package B, P_B e C1');
    const allVisible = await waitFor(
      () => cdp.evaluate(`(() => {
        const stage = document.querySelector('.call-panel .der-stage')?.getBoundingClientRect();
        const cards = [...document.querySelectorAll('.call-panel .der-card')];
        if (!stage || cards.length !== 10) return false;
        return cards.every(card => {
          const rect = card.getBoundingClientRect();
          return rect.left >= stage.left - 1 && rect.right <= stage.right + 1
            && rect.top >= stage.top - 1 && rect.bottom <= stage.bottom + 1;
        });
      })()`),
      10000,
    );
    assert(allVisible, 'expansão não reenquadrou todos os nós na viewport');

    const expansion = await cdp.evaluate(`(() => {
      const read = key => {
        const card = document.querySelector(${JSON.stringify('.call-panel .der-card[data-der-card="')} + key + '"]');
        return card ? {
          kind: card.getAttribute('data-kind'),
          private: card.getAttribute('data-private'),
          expanded: card.getAttribute('data-expanded'),
        } : null;
      };
      return {
        pkgB: read(${JSON.stringify(`${owner}.QC_CG_PKG_B`)}),
        b1: read(${JSON.stringify(`${owner}.QC_CG_PKG_B.B1`)}),
        pB: read(${JSON.stringify(`${owner}.QC_CG_PKG_B.P_B`)}),
        c1: read(${JSON.stringify(`${owner}.QC_CG_PKG_C.C1`)}),
      };
    })()`);
    assert.strictEqual(expansion.pkgB?.kind, 'PACKAGE', 'package B ausente na expansão');
    assert.strictEqual(expansion.b1?.kind, 'PROCEDURE', 'B1 deveria assumir PROCEDURE na expansão');
    assert.strictEqual(expansion.b1?.expanded, 'true', 'B1 não ficou expandida');
    assert.strictEqual(expansion.pB?.private, 'true', 'P_B deveria ser privada');
    assert.strictEqual(expansion.c1?.kind, 'ROUTINE', 'C1 deveria entrar como folha ROUTINE');
    assert.strictEqual(expansion.c1?.expanded, null, 'C1 não deveria expandir automaticamente');

    const edgeKinds = await cdp.evaluate(`(() => ({
      call: document.querySelectorAll('.call-panel .der-edge--call').length,
      declares: document.querySelectorAll('.call-panel .der-edge--declares').length,
    }))()`);
    assert(edgeKinds.call >= 6, `arestas CALLS insuficientes: ${edgeKinds.call}`);
    assert.strictEqual(edgeKinds.declares, 5, `arestas DECLARES inesperadas: ${edgeKinds.declares}`);
    const arrows = await cdp.evaluate(`(() => ({
      arrows: document.querySelectorAll('.call-panel .der-edge__arrow').length,
      origins: document.querySelectorAll('.call-panel .der-edge__origin').length,
      calls: document.querySelectorAll('.call-panel .der-edge--call .der-edge__arrow').length,
      declares: document.querySelectorAll('.call-panel .der-edge--declares .der-edge__arrow').length,
    }))()`);
    assert.strictEqual(arrows.arrows, edgeKinds.call + edgeKinds.declares, 'setas ausentes');
    assert.strictEqual(arrows.origins, edgeKinds.call + edgeKinds.declares, 'origens ausentes');
    assert.strictEqual(arrows.calls, edgeKinds.call);
    assert.strictEqual(arrows.declares, edgeKinds.declares);

    /* Seleção destaca arestas incidentes sem expandir de novo. */
    await cdp.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.A1`))});
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    const selection = await waitFor(
      () => cdp.evaluate(`(() => {
        const active = document.querySelectorAll('.call-panel .der-edge--active').length;
        const dimmed = document.querySelectorAll('.call-panel .der-edge--dimmed').length;
        const selected = document.querySelector('.call-panel .der-card[data-selected="true"]');
        return active > 0 && dimmed > 0 && selected
          ? {
              active,
              dimmed,
              key: selected.getAttribute('data-der-card'),
              all: document.querySelectorAll('.call-panel .der-edge').length,
              activeIds: [...document.querySelectorAll('.call-panel .der-edge--active')]
                .map(edge => edge.getAttribute('data-relation')),
              activeLabels: [...document.querySelectorAll('.call-panel .der-edge--active .der-edge__label-text')]
                .map(edge => edge.textContent),
            }
          : null;
      })()`),
      10000,
    );
    assert(selection, 'seleção não destacou arestas incidentes');
    assert.strictEqual(selection.key, `${owner}.QC_CG_PKG_A.A1`, `card selecionado inesperado: ${selection.key}`);
    assert.strictEqual(selection.active, 4, `A1 deveria ter 4 arestas ativas: ${selection.active}`);

    /* Layout e arraste livre persistem na troca de aba. */
    const before = await cdp.evaluate(`(() => {
      const bg = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.P1`))})?.querySelector('.der-card__bg');
      return bg ? { x: Number(bg.getAttribute('x')), y: Number(bg.getAttribute('y')) } : null;
    })()`);
    assert(before, 'card P1 não encontrado para arrastar');
    await cdp.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.P1`))});
      const rect = card.getBoundingClientRect();
      const opts = {
        bubbles: true, cancelable: true, pointerId: 77, pointerType: 'mouse',
        button: 0, buttons: 1, clientX: rect.left + 24, clientY: rect.top + 12,
      };
      card.dispatchEvent(new PointerEvent('pointerdown', opts));
      card.dispatchEvent(new PointerEvent('pointermove', {
        ...opts, clientX: opts.clientX + 120, clientY: opts.clientY + 50,
      }));
      card.dispatchEvent(new PointerEvent('pointerup', {
        ...opts, buttons: 0, clientX: opts.clientX + 120, clientY: opts.clientY + 50,
      }));
      return true;
    })()`);
    const after = await waitFor(
      () => cdp.evaluate(`(() => {
        const bg = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.P1`))})?.querySelector('.der-card__bg');
        if (!bg) return null;
        const x = Number(bg.getAttribute('x'));
        const y = Number(bg.getAttribute('y'));
        return (Math.abs(x - ${before.x}) > 1 || Math.abs(y - ${before.y}) > 1) ? { x, y } : null;
      })()`),
      10000,
    );
    assert(after, 'arrastar P1 não mudou a posição');
    await cdp.evaluate(`document.querySelector('#tab-spec').click()`);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('#tab-model')`), 10000);
    await cdp.evaluate(`document.querySelector('#tab-model').click()`);
    const persisted = await waitFor(
      () => cdp.evaluate(`(() => {
        const bg = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.P1`))})?.querySelector('.der-card__bg');
        if (!bg) return false;
        return Math.abs(Number(bg.getAttribute('x')) - ${after.x}) <= 1
          && Math.abs(Number(bg.getAttribute('y')) - ${after.y}) <= 1;
      })()`),
      20000,
    );
    assert(persisted, 'posição arrastada não persistiu ao voltar para o Modelo');

    /* Expansão não pode limpar posições livres já arrastadas. */
    await cdp.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_C.C1`))});
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    const c1Expanded = await waitFor(
      () => cdp.evaluate(`document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_C.C1`))})?.getAttribute('data-expanded') === 'true'`),
      20000,
    );
    assert(c1Expanded, 'expansão de C1 falhou');
    const keptPosition = await waitFor(
      () => cdp.evaluate(`(() => {
        const bg = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.P1`))})?.querySelector('.der-card__bg');
        if (!bg) return false;
        return Math.abs(Number(bg.getAttribute('x')) - ${after.x}) <= 1
          && Math.abs(Number(bg.getAttribute('y')) - ${after.y}) <= 1;
      })()`),
      10000,
    );
    assert(keptPosition, 'expansão limpou a posição arrastada de P1');

    await cdp.evaluate(`(() => {
      const select = document.querySelector('.call-panel .join-layout__select');
      select.value = 'grid';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const grid = await waitFor(
      () => cdp.evaluate(`document.querySelector('.call-panel .der-stage')?.dataset.layout === 'grid'`),
      10000,
    );
    assert(grid, 'layout grade não aplicado');

    const packageShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(
      path.join(ROOT, '.tmp', 'call-graph-package.png'),
      Buffer.from(packageShot.data, 'base64'),
    );
    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('.call-panel .join-layout__cycle')]
        .find(item => item.textContent.trim() === 'Reorganizar');
      button.click();
      return true;
    })()`);
    const circle = await waitFor(
      () => cdp.evaluate(`document.querySelector('.call-panel .der-stage')?.dataset.layout === 'circle'`),
      10000,
    );
    assert(circle, 'Reorganizar não ciclou para o layout círculo');
    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('.call-panel button')]
        .find(item => item.textContent.trim() === 'Atualizar');
      button.click();
      return true;
    })()`);
    const refreshed = await waitFor(
      () => cdp.evaluate(`(() => {
        const cards = document.querySelectorAll('.call-panel .der-card');
        const meta = document.querySelector('.call-panel .join-panel__meta')?.textContent ?? '';
        const b1 = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_B.B1`))});
        return cards.length === 7 && meta.includes('7 nós') && b1?.getAttribute('data-expanded') === null;
      })()`),
      20000,
    );
    assert(refreshed, 'Atualizar não descartou a expansão/cache');

    /* Fase 2: function standalone ganha Modelo ao lado de Fonte. */
    await filterAndOpen(cdp, FUNCTION_NAME);
    const callsTab = await waitFor(() => cdp.evaluate(`!!document.querySelector('#tab-calls')`), 20000);
    assert(callsTab, 'aba Modelo não apareceu para a function standalone');
    await cdp.evaluate(`document.querySelector('#tab-calls').click()`);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('.call-panel .der-stage')`), 30000);
    const functionReady = await waitFor(
      () => cdp.evaluate(`document.querySelectorAll('.call-panel .der-card').length >= 2`),
      20000,
    );
    assert(functionReady, 'Modelo da function não desenhou a raiz e a chamada');
    const functionState = await cdp.evaluate(`(() => {
      const read = key => {
        const card = document.querySelector(${JSON.stringify('.call-panel .der-card[data-der-card="')} + key + '"]');
        return card ? {
          kind: card.getAttribute('data-kind'),
          expanded: card.getAttribute('data-expanded'),
          expandable: card.getAttribute('data-expandable'),
        } : null;
      };
      return {
        root: read(${JSON.stringify(`${owner}.QC_CG_F`)}),
        a1: read(${JSON.stringify(`${owner}.QC_CG_PKG_A.A1`)}),
        panelMeta: document.querySelector('.call-panel .join-panel__meta')?.textContent ?? '',
      };
    })()`);
    assert.strictEqual(functionState.root?.kind, 'FUNCTION', 'raiz da function ausente');
    assert.strictEqual(functionState.root?.expanded, 'true', 'raiz da function deveria estar expandida');
    assert.strictEqual(functionState.a1?.kind, 'ROUTINE', 'chamada A1 deveria entrar como folha ROUTINE');
    assert.strictEqual(functionState.a1?.expandable, 'true', 'A1 deveria ser expansível');

    await cdp.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.A1`))});
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    const a1Expanded = await waitFor(
      () => cdp.evaluate(`document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.A1`))})?.getAttribute('data-expanded') === 'true'`),
      20000,
    );
    assert(a1Expanded, 'expansão de A1 a partir da function falhou');
    const b1FromFunction = await waitFor(
      () => cdp.evaluate(`!!document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_B.B1`))})`),
      20000,
    );
    assert(b1FromFunction, 'B1 não apareceu após expandir A1 pela function');
    const focusedA1 = await cdp.evaluate(`(() => {
      const a2 = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A.A2`))});
      const pkgA = document.querySelector(${JSON.stringify(cardSelector(`${owner}.QC_CG_PKG_A`))});
      return {
        a2Absent: !a2,
        pkgCollapsed: pkgA?.getAttribute('data-expanded') === null,
      };
    })()`);
    assert(focusedA1.a2Absent, 'expansão focada de A1 não deveria declarar A2');
    assert(focusedA1.pkgCollapsed, 'package A deveria entrar colapsado na expansão focada');

    const functionShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(
      path.join(ROOT, '.tmp', 'call-graph-function.png'),
      Buffer.from(functionShot.data, 'base64'),
    );

    const errors = cdp.errors.filter(text => !isBenignError(text));
    assert.strictEqual(errors.length, 0, `erros no console: ${errors.join(' | ')}`);

    console.log('call-graph-ui-smoke: PASS');
    console.log(JSON.stringify({
      owner,
      packageName: PACKAGE_NAME,
      functionName: FUNCTION_NAME,
      meta,
      kinds,
      expansion,
      edgeKinds,
      selection,
      before,
      after,
      functionState,
    }, null, 2));
  } catch (error) {
    console.error('call-graph-ui-smoke: FAIL', error?.message ?? error);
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
