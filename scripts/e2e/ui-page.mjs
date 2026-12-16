/* Page objects da suíte E2E de UI (G1 da rodada de auditoria).
 *
 * Encapsula os seletores/gestos reais do renderer (conectar, Explorer, SQL
 * Window/grid, edição in-cell, visualizador de LOB e debug pelo Program
 * Window) para que os cenários versionados em fixtures/ui.json fiquem
 * declarativos e reportáveis no mesmo runner do test:e2e. */
import { sleep, waitFor } from '../lib/cdp-harness.mjs';

export class UiPage {
  constructor(cdp) {
    this.cdp = cdp;
  }

  async eval(expression) {
    return this.cdp.evaluate(expression);
  }

  async until(label, fn, timeoutMs = 20000, intervalMs = 100) {
    const ok = await waitFor(fn, timeoutMs, intervalMs);
    if (!ok) throw new Error(`UI timeout: ${label}`);
    return ok;
  }

  async clickButton(text, { exact = false, root = 'document' } = {}) {
    return this.eval(`(() => {
      const roots = ${root === 'document' ? "document" : `document.querySelector(${JSON.stringify(root)})`};
      if (!roots) return false;
      const labelOf = item => {
        const aria = item.getAttribute('aria-label') ?? '';
        return (
          item.querySelector('.btn__label')?.innerText.trim() ||
          (aria ? aria.split(' (')[0] : '') ||
          item.innerText.trim()
        );
      };
      const button = [...roots.querySelectorAll('button')].find(item => {
        if (item.disabled) return false;
        const label = labelOf(item);
        return ${exact ? `label === ${JSON.stringify(text)}` : `label === ${JSON.stringify(text)} || label.includes(${JSON.stringify(text)})`};
      });
      if (!button) return false;
      button.click();
      return true;
    })()`);
  }

  async actionButtonExists(label) {
    return this.eval(`(() => {
      const button = [...document.querySelectorAll('button.btn--action')].find(item => {
        const aria = item.getAttribute('aria-label') ?? '';
        const text = item.querySelector('.btn__label')?.innerText.trim() ?? item.innerText.trim();
        return (aria === ${JSON.stringify(label)} || aria.startsWith(${JSON.stringify(`${label} (`)}) || text === ${JSON.stringify(label)}) && !item.disabled;
      });
      return Boolean(button);
    })()`);
  }

  async clickAction(label) {
    const clicked = await this.eval(`(() => {
      const button = [...document.querySelectorAll('button.btn--action')].find(item => {
        const aria = item.getAttribute('aria-label') ?? '';
        const text = item.querySelector('.btn__label')?.innerText.trim() ?? item.innerText.trim();
        return (aria === ${JSON.stringify(label)} || aria.startsWith(${JSON.stringify(`${label} (`)}) || text === ${JSON.stringify(label)}) && !item.disabled;
      });
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`botão de ação "${label}" ausente/desabilitado`);
    return true;
  }

  async connect(connectionName) {
    const name = String(connectionName ?? '');
    await this.until(
      `conexão "${name}" no painel`,
      () =>
        this.eval(
          `!![...document.querySelectorAll('.conn')].find(el => el.textContent.includes(${JSON.stringify(name)}))`,
        ),
      20000,
    );
    const doubled = await this.eval(`(() => {
      const el = [...document.querySelectorAll('.conn')].find(item => item.textContent.includes(${JSON.stringify(name)}));
      if (!el) return false;
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    if (!doubled) throw new Error(`conexão "${name}" não clicável`);
    await this.until('editor Monaco montou', () =>
      this.eval(`!!document.querySelector('.workspace__sql .monaco-editor textarea')`),
    25000);
    await this.until('Explorer carregou grupos', () =>
      this.eval(`document.querySelectorAll('.obj-group__head').length > 0`),
    25000);
    return { connection: name, explorerGroups: await this.eval(`document.querySelectorAll('.obj-group').length`) };
  }

  async selectAllEditor() {
    await this.eval(`document.querySelector('.workspace__sql .monaco-editor textarea')?.focus(); true`);
    await sleep(60);
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      nativeVirtualKeyCode: 65,
      modifiers: 2,
    });
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      nativeVirtualKeyCode: 65,
      modifiers: 2,
    });
    await sleep(60);
  }

  async setEditorSql(sql) {
    await this.until('editor da SQL Window pronto', () =>
      this.eval(`!!document.querySelector('.workspace__sql .monaco-editor textarea')`),
    25000);
    await this.selectAllEditor();
    await this.cdp.send('Input.insertText', { text: sql });
    const wanted = `${sql.length} car`;
    await this.until(
      `SQL no editor (${wanted})`,
      () =>
        this.eval(
          `(document.querySelector('.workspace__sql .panel__meta')?.textContent ?? '').includes(${JSON.stringify(wanted)})`,
        ),
      10000,
    );
  }

  async gridState() {
    return this.eval(`(() => {
      const cols = [...document.querySelectorAll('.grid thead .grid__col')].map(el => el.textContent.trim());
      const rows = [...document.querySelectorAll('.grid tbody tr[data-row]')].map(tr => ({
        row: tr.dataset.row,
        cells: [...tr.querySelectorAll('td')].slice(1).map(td => td.innerText.trim()),
      }));
      return {
        columns: cols,
        rows,
        meta: document.querySelector('.grid-toolbar__meta')?.textContent?.trim() ?? '',
        editable: Boolean(document.querySelector('.grid-edit-state.is-editable')),
        readonly: Boolean(document.querySelector('.grid-edit-state.is-readonly')),
        /* A barra de abas só aparece com mais de uma janela; o indicador
           consistente de transação pendente é o Commit pendente na topbar. */
        txChip: Boolean(
          document.querySelector('.sessiontab.is-active .sessiontab__tx') ||
            document.querySelector('.btn--ok.is-pending'),
        ),
        tabs: [...document.querySelectorAll('.sessiontab')].map(el => ({
          cls: el.className,
          tx: Boolean(el.querySelector('.sessiontab__tx')),
        })),
      };
    })()`);
  }

  async runSql(sql) {
    await this.setEditorSql(sql);
    const clicked = await this.clickButton('Executar');
    if (!clicked) throw new Error('botão Executar não encontrado');
    await this.until(
      'grid renderizado',
      () => this.eval(`!!document.querySelector('.grid tbody tr[data-row]')`),
      30000,
    );
    await sleep(120);
    return this.gridState();
  }

  async expandExplorer(type, minObjects = 1) {
    const key = String(type ?? '').trim().toUpperCase();
    const clicked = await this.eval(`(() => {
      const group = [...document.querySelectorAll('.obj-group')].find(g =>
        (g.querySelector('.obj-group__name')?.textContent ?? '').trim().toUpperCase() === ${JSON.stringify(key)});
      if (!group) return false;
      const head = group.querySelector('.obj-group__head');
      if (head?.getAttribute('aria-expanded') !== 'true') head?.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`grupo "${key}" não encontrado no Explorer`);
    await this.until(
      `objetos de ${key} carregados`,
      () =>
        this.eval(`(() => {
          const group = [...document.querySelectorAll('.obj-group')].find(g =>
            (g.querySelector('.obj-group__name')?.textContent ?? '').trim().toUpperCase() === ${JSON.stringify(key)});
          if (!group) return false;
          if (/consultando/.test(group.textContent ?? '')) return false;
          return group.querySelectorAll('button.obj').length >= ${Number(minObjects)};
        })()`),
      25000,
    );
    return this.eval(`(() => {
      const group = [...document.querySelectorAll('.obj-group')].find(g =>
        (g.querySelector('.obj-group__name')?.textContent ?? '').trim().toUpperCase() === ${JSON.stringify(key)});
      return {
        count: group?.querySelectorAll('button.obj').length ?? 0,
        names: [...(group?.querySelectorAll('button.obj') ?? [])].slice(0, 10).map(b => b.querySelector('.obj__name')?.textContent ?? b.innerText.trim()),
      };
    })()`);
  }

  async filterExplorer(name) {
    await this.until('filtro do Explorer', () =>
      this.eval(`!!document.querySelector('input[aria-label="Filtrar objetos pelo nome"]')`),
    20000);
    await this.eval(`(() => {
      const input = document.querySelector('input[aria-label="Filtrar objetos pelo nome"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(name)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    /* O filtro por nome é client-side sobre o que já está carregado; Enter
       reconsulta o dicionário com o nome (debounce de 150 ms aplica antes). */
    await sleep(260);
    await this.eval(`(() => {
      const input = document.querySelector('input[aria-label="Filtrar objetos pelo nome"]');
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      }));
      return true;
    })()`);
    await this.until(
      `objeto "${name}" no Explorer`,
      () =>
        this.eval(
          `!![...document.querySelectorAll('button.obj')].find(item => (item.querySelector('.obj__name')?.textContent ?? item.textContent).includes(${JSON.stringify(name)}))`,
        ),
      20000,
    );
  }

  async cellLocator(row, column) {
    return this.eval(`(() => {
      const cols = [...document.querySelectorAll('.grid thead .grid__col')].map(el => el.textContent.trim());
      const idx = cols.indexOf(${JSON.stringify(column)});
      const tr = document.querySelector('.grid tbody tr[data-row="' + ${Number(row)} + '"]');
      if (idx < 0 || !tr) return { idx, text: null };
      const td = tr.querySelectorAll('td')[idx + 1];
      return { idx, text: td?.innerText.trim() ?? null };
    })()`);
  }

  async editCell(row, column, value) {
    const loc = await this.cellLocator(row, column);
    if (loc.idx < 0 || loc.text == null) throw new Error(`célula ${column} linha ${row} não encontrada`);
    const started = await this.eval(`(() => {
      const cols = [...document.querySelectorAll('.grid thead .grid__col')].map(el => el.textContent.trim());
      const idx = cols.indexOf(${JSON.stringify(column)});
      const tr = document.querySelector('.grid tbody tr[data-row="' + ${Number(row)} + '"]');
      const td = tr?.querySelectorAll('td')[idx + 1];
      if (!td) return false;
      td.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    if (!started) throw new Error(`não foi possível clicar na célula ${column}`);
    await this.until('input de edição in-cell', () =>
      this.eval(`!!document.querySelector('.cell-editor__input')`),
    10000);
    await this.eval(`(() => {
      const input = document.querySelector('.cell-editor__input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(String(value))});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(80);
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
    await this.until(
      `célula ${column} atualizada`,
      async () => {
        const state = await this.eval(`(() => ({
          editing: Boolean(document.querySelector('.cell-editor__input')),
          error: document.querySelector('.cell-editor__error')?.textContent ?? null,
        }))()`);
        if (state.error) throw new Error(`edição in-cell recusada: ${state.error}`);
        if (state.editing) return false;
        const after = await this.cellLocator(row, column);
        return after.text != null && after.text.includes(String(value));
      },
      15000,
    );
    return { row, column, value: String(value), grid: await this.gridState() };
  }

  async openLob(row, column, textContains) {
    const loc = await this.cellLocator(row, column);
    if (loc.idx < 0) throw new Error(`coluna ${column} não encontrada no grid`);
    const clicked = await this.eval(`(() => {
      const cols = [...document.querySelectorAll('.grid thead .grid__col')].map(el => el.textContent.trim());
      const idx = cols.indexOf(${JSON.stringify(column)});
      const tr = document.querySelector('.grid tbody tr[data-row="' + ${Number(row)} + '"]');
      const btn = tr?.querySelectorAll('td')[idx + 1]?.querySelector('button.cell-link--lob');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`botão de LOB não encontrado em ${column} linha ${row}`);
    await this.until('visualizador de LOB abriu', () =>
      this.eval(`!!document.querySelector('.dialog--lob')`),
    15000);
    if (textContains) {
      await this.until(
        `preview do LOB contém "${textContains}"`,
        () =>
          this.eval(
            `(document.querySelector('.dialog--lob')?.innerText ?? '').includes(${JSON.stringify(textContains)})`,
          ),
        15000,
      );
    }
    const info = await this.eval(`(() => ({
      title: document.querySelector('.dialog--lob .dialog__title')?.textContent ?? null,
      text: document.querySelector('.dialog--lob')?.innerText?.slice(0, 600) ?? null,
      meta: document.querySelector('.dialog--lob .lob-meta')?.innerText ?? null,
    }))()`);
    const closed = await this.clickButton('Fechar', { root: '.dialog--lob .dialog__foot' });
    if (!closed) throw new Error('botão Fechar do visualizador de LOB não encontrado');
    await this.until('visualizador de LOB fechado', () =>
      this.eval(`!document.querySelector('.dialog--lob')`),
    5000);
    return info;
  }

  async startDebugProcedure(name) {
    await this.filterExplorer(name);
    const opened = await this.eval(`(() => {
      const object = [...document.querySelectorAll('button.obj')]
        .find(item => (item.querySelector('.obj__name')?.textContent ?? item.textContent).includes(${JSON.stringify(name)}));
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
    if (!opened) throw new Error(`objeto ${name} não clicável para menu`);
    await this.until('popmenu do Explorer', () =>
      this.eval(`!!document.querySelector('.popmenu__item')`),
    5000);
    const debugClicked = await this.eval(`(() => {
      const item = [...document.querySelectorAll('.popmenu__item')]
        .find(button => button.innerText.trim() === 'Debug');
      if (!item) return false;
      item.click();
      return true;
    })()`);
    if (!debugClicked) throw new Error('item Debug do popmenu não encontrado');
    await this.until('toolbar de debug no Program Window', () =>
      this.eval(`!!document.querySelector('.debug-toolbar')`),
    15000);
    await this.until('botão Iniciar habilitado', () => this.actionButtonExists('Iniciar'), 15000);
    await this.clickAction('Iniciar');
    await this.until('diálogo de parâmetros do debug', () =>
      this.eval(`!!document.querySelector('.dialog--debug-params')`),
    10000);
    await this.until('botão Iniciar debug habilitado', () =>
      this.eval(`(() => {
        const button = [...document.querySelectorAll('.dialog--debug-params button')]
          .find(item => item.innerText.trim() === 'Iniciar debug' && !item.disabled);
        return Boolean(button);
      })()`),
    10000);
    const started = await this.eval(`(() => {
      const button = [...document.querySelectorAll('.dialog--debug-params button')]
        .find(item => item.innerText.trim() === 'Iniciar debug' && !item.disabled);
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!started) throw new Error('não foi possível clicar em Iniciar debug');
    await this.until('debug suspenso (botão Continuar)', () => this.actionButtonExists('Continuar'), 30000);
    await this.until('status pausado', () =>
      this.eval(`(document.querySelector('.debug-toolbar__status')?.textContent ?? '').includes('pausado')`),
    10000);
    return this.eval(`(() => ({
      status: document.querySelector('.debug-toolbar__status')?.textContent?.trim() ?? null,
      toolbar: document.querySelector('.debug-toolbar')?.innerText?.slice(0, 400) ?? null,
      target: document.querySelector('.debug-inspector__target-name')?.textContent ?? null,
    }))()`);
  }

  async stopDebug() {
    if (!(await this.actionButtonExists('Stop'))) return { stopped: true, alreadyStopped: true };
    await this.clickAction('Stop');
    await sleep(400);
    const confirmed = await this.eval(`(() => {
      const button = [...document.querySelectorAll('.dialog__foot button')]
        .find(item => /Confirmar|Encerrar|Sim/.test(item.innerText.trim()) && !item.disabled);
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (confirmed) await sleep(300);
    await this.until(
      'debug encerrado',
      () =>
        this.eval(`(() => {
          const status = document.querySelector('.debug-toolbar__status')?.textContent ?? '';
          const stop = [...document.querySelectorAll('button.btn--action')]
            .find(item => (item.getAttribute('aria-label') ?? '').startsWith('Stop ('));
          const start = [...document.querySelectorAll('button.btn--action')]
            .find(item => (item.getAttribute('aria-label') ?? 'Iniciar (F9)').startsWith('Iniciar ('));
          return /encerrado|erro/.test(status) || (Boolean(start) && !start.disabled && (!stop || stop.disabled));
        })()`),
      15000,
    );
    return this.eval(`(() => ({
      stopped: true,
      status: document.querySelector('.debug-toolbar__status')?.textContent?.trim() ?? null,
    }))()`);
  }
}

export async function runUiStep(page, step, vars, interpolate) {
  const action = step.action;
  const render = value => (typeof value === 'string' ? interpolate(value, vars) : value);
  if (action === 'connect') {
    const result = await page.connect(render(step.connection ?? '{{connectionName}}'));
    return { action, ...result };
  }
  if (action === 'expandExplorer') {
    const result = await page.expandExplorer(render(step.type), step.minObjects ?? step.expect?.objectMin ?? 1);
    return { action, type: render(step.type), ...result };
  }
  if (action === 'runSql') {
    const sql = render(step.sql);
    const grid = await page.runSql(sql);
    const expect = step.expect ?? {};
    if (Array.isArray(expect.gridContains)) {
      const haystack = `${grid.columns.join('\n')}\n${JSON.stringify(grid.rows)}`;
      for (const needle of expect.gridContains) {
        if (!haystack.includes(String(needle))) {
          throw new Error(`grid não contém "${needle}": ${haystack.slice(0, 240)}`);
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(expect, 'editable')) {
      if (Boolean(grid.editable) !== Boolean(expect.editable)) {
        throw new Error(`grid.editable esperado ${expect.editable}, recebido ${grid.editable}`);
      }
    }
    if (Object.prototype.hasOwnProperty.call(expect, 'rowCount')) {
      if (grid.rows.length !== expect.rowCount) {
        throw new Error(`grid.rowCount esperado ${expect.rowCount}, recebido ${grid.rows.length}`);
      }
    }
    return { action, columns: grid.columns, rowCount: grid.rows.length, editable: grid.editable, meta: grid.meta };
  }
  if (action === 'editCell') {
    const result = await page.editCell(step.row ?? 0, render(step.column), render(step.value));
    const expect = step.expect ?? {};
    let grid = result.grid;
    if (Object.prototype.hasOwnProperty.call(expect, 'txChip')) {
      if (Boolean(grid.txChip) !== Boolean(expect.txChip)) {
        try {
          await page.until(
            `txChip=${Boolean(expect.txChip)}`,
            async () => {
              grid = await page.gridState();
              return Boolean(grid.txChip) === Boolean(expect.txChip);
            },
            5000,
          );
        } catch (error) {
          throw new Error(`${error.message}: ${JSON.stringify({ txChip: grid.txChip, tabs: grid.tabs })}`);
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(expect, 'cellText')) {
      const loc = await page.cellLocator(step.row ?? 0, render(step.column));
      if (!String(loc.text ?? '').includes(String(expect.cellText))) {
        throw new Error(`cellText esperado "${expect.cellText}", recebido "${loc.text}"`);
      }
    }
    return { action, row: result.row, column: result.column, value: result.value, txChip: grid.txChip, tabs: grid.tabs };
  }
  if (action === 'openLob') {
    const textContains = render(step.textContains ?? step.expect?.textContains ?? '');
    const info = await page.openLob(step.row ?? 0, render(step.column), textContains || null);
    const expect = step.expect ?? {};
    if (expect.titleIncludes && !String(info.title ?? '').includes(String(expect.titleIncludes))) {
      throw new Error(`título do LOB "${info.title}" não contém "${expect.titleIncludes}"`);
    }
    return { action, ...info };
  }
  if (action === 'startDebugProcedure') {
    const result = await page.startDebugProcedure(render(step.name));
    const expect = step.expect ?? {};
    if (Object.prototype.hasOwnProperty.call(expect, 'suspended') && Boolean(expect.suspended)) {
      if (!/pausado/.test(String(result.status ?? ''))) {
        throw new Error(`debug não ficou pausado: ${JSON.stringify(result)}`);
      }
    }
    if (expect.statusIncludes && !String(result.status ?? '').includes(String(expect.statusIncludes))) {
      throw new Error(`status "${result.status}" não contém "${expect.statusIncludes}"`);
    }
    return { action, ...result };
  }
  if (action === 'stopDebug') {
    const result = await page.stopDebug();
    const expect = step.expect ?? {};
    if (Object.prototype.hasOwnProperty.call(expect, 'stopped') && Boolean(result.stopped) !== Boolean(expect.stopped)) {
      throw new Error(`stopDebug esperado ${expect.stopped}, recebido ${result.stopped}`);
    }
    return { action, ...result };
  }
  throw new Error(`ação de UI desconhecida: ${action}`);
}
