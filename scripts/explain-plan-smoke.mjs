#!/usr/bin/env node
/* Smoke E2E opt-in do Plano de execução visual (EXPLAIN PLAN).
 *
 * Abre o Electron real via CDP, conecta numa conexão salva, explica uma query
 * com parâmetro :bind (diálogo de parâmetros → inline literal), confere a
 * árvore, o texto copiável e a transação pendente; depois testa o erro de um
 * statement inválido (bloco de erro acionável).
 *
 * Uso: xvfb-run -a npm run test:explain-plan:ui
 * Env: OCTOBASE_EXPLAIN_CONNECTION (padrão "Oracle Docker")
 *      OCTOBASE_EXPLAIN_PORT (padrão 9368)
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Cdp,
  assertClientPresent,
  spawnElectron,
  stopElectron,
  waitForTarget,
  waitFor,
} from './lib/cdp-harness.mjs';
import { UiPage } from './e2e/ui-page.mjs';

if (process.argv.includes('--help')) {
  console.log('Uso: xvfb-run -a node scripts/explain-plan-smoke.mjs [--help]');
  console.log('Requer Instant Client e uma conexão salva (OCTOBASE_EXPLAIN_CONNECTION).');
  process.exit(0);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ELECTRON_BIN = require('electron');
const PORT = Number(process.env.OCTOBASE_EXPLAIN_PORT || 9368);
const CONNECTION = process.env.OCTOBASE_EXPLAIN_CONNECTION || 'Oracle Docker';

let child = null;
let cdp = null;
try {
  child = spawnElectron({
    root: ROOT,
    electronBin: ELECTRON_BIN,
    port: PORT,
    clientDir: assertClientPresent(ROOT),
  }).child;
  const target = await waitForTarget(PORT, 60000);
  cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  const page = new UiPage(cdp);
  await page.connect(CONNECTION);

  await page.setEditorSql('select * from emp where deptno = :d');
  await page.clickAction('Explicar plano');
  await page.until(
    'diálogo de parâmetros',
    () => page.eval(`!!document.querySelector('.dialog--sql-params input')`),
    15000,
  );
  await page.eval(`(() => {
    const input = document.querySelector('.dialog--sql-params input');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, '10');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const button = [...document.querySelectorAll('.dialog--sql-params button')].find(b =>
      /Explicar|Executar/.test(b.innerText ?? '')) ?? [...document.querySelectorAll('button')].find(b => /Explicar|Executar/.test(b.innerText ?? '') && !b.closest('.workspace__sql .toolbar'));
    button?.click();
    return Boolean(button);
  })()`);
  await page.until(
    'árvore do plano',
    () => page.eval(`!!document.querySelector('.explain .explain-row')`),
    30000,
  );

  const info = await page.eval(`(() => {
    const explain = document.querySelector('.explain');
    return {
      present: Boolean(explain),
      rows: document.querySelectorAll('.explain-row').length,
      critical: document.querySelectorAll('.explain-row.is-critical').length,
      text: explain?.innerText ?? '',
      hasCopy: Boolean(explain?.querySelector('.explain-text button')),
      txPending: Boolean(document.querySelector('.btn--ok.is-pending')),
      error: document.querySelector('.stmt__error')?.innerText ?? '',
    };
  })()`);
  if (!info.present || !info.rows) throw new Error(`plano não renderizou: ${JSON.stringify(info)}`);
  if (!/EMP/i.test(info.text)) throw new Error(`objeto EMP ausente no plano: ${info.text.slice(0, 300)}`);
  if (!/Custo total/.test(info.text)) throw new Error('cabeçalho sem custo total');
  if (!/Copiar/.test(info.text) && !info.hasCopy) throw new Error('texto do plano/copiar ausente');
  if (!info.txPending) throw new Error('EXPLAIN PLAN não acendeu transação pendente');
  if (!/1 operação|operação\(ões\)/.test(info.text) && !/operações/.test(info.text)) {
    /* contagem é informativa; não falha se o rótulo mudar */
  }

  /* Erro acionável: statement inexistente cai no bloco de erro com ORA-00942. */
  await page.setEditorSql('select * from tabela_octobase_inexistente_xyz');
  await page.clickAction('Explicar plano');
  await page.until(
    'erro do explain',
    () => page.eval(`!!document.querySelector('.stmt__error')`),
    30000,
  );
  const failure = await page.eval(`document.querySelector('.stmt__error')?.innerText ?? ''`);
  if (!/ORA-00942|não existe|does not exist/i.test(failure)) {
    throw new Error(`erro inesperado no explain: ${failure}`);
  }

  console.log(`explain-plan-smoke: ok (${info.rows} operações, ${info.critical} no caminho crítico)`);
} finally {
  try {
    cdp?.close();
  } catch {}
  await stopElectron(child);
}
