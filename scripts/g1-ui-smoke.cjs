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

const path = require('node:path');
const assert = require('node:assert');
const {
  Cdp,
  assertClientPresent,
  spawnElectron,
  stopElectron,
  waitFor,
  waitForTarget,
} = require('./lib/cdp-harness.mjs');

const ROOT = path.join(__dirname, '..');
const ELECTRON_BIN = require('electron');
const PORT = Number(process.env.OCTOBASE_G1_UI_PORT || 9342);
const CONNECTION = process.env.OCTOBASE_G1_UI_CONNECTION || 'Oracle Docker';
const SQL = process.env.OCTOBASE_G1_UI_SQL || 'SELECT 42 AS RESPOSTA FROM dual';
const EXPECT = process.env.OCTOBASE_G1_UI_EXPECT || '42';

async function main() {
  assertClientPresent(ROOT);
  const { child, log } = spawnElectron({
    root: ROOT,
    electronBin: ELECTRON_BIN,
    port: PORT,
  });

  let cdp = null;
  try {
    const target = await waitForTarget(PORT);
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
    await stopElectron(child);
  }
}

main();
