/** Testes do probe contínuo de performance (src/debug/renderMetrics.ts) —
 *  contagem de renders (G1) + timings/marcos/orçamentos de boot/query/página
 *  (G4). Rodar via: npm run test:render-metrics (compila em .tmp/rendermetrics). */
'use strict';
const assert = require('assert');
const {
  createRenderProbe,
  createPerfProbe,
  PERF_BUDGETS,
  METRIC_BUDGETS,
} = require('../../.tmp/rendermetrics/debug/renderMetrics.js');

// Cenário 1 — bump soma por rótulo; rótulo novo começa em 0.
{
  const p = createRenderProbe();
  assert.strictEqual(p.count('App'), 0);
  p.bump('App');
  p.bump('App');
  p.bump('App');
  p.bump('Explorer');
  assert.strictEqual(p.count('App'), 3);
  assert.strictEqual(p.count('Explorer'), 1);
  assert.strictEqual(p.count('Inexistente'), 0);
}

// Cenário 2 — reset() zera tudo; reset(label) zera só um rótulo.
{
  const p = createRenderProbe();
  p.bump('App');
  p.bump('App');
  p.bump('Grid');
  p.reset('App');
  assert.strictEqual(p.count('App'), 0);
  assert.strictEqual(p.count('Grid'), 1);
  p.bump('App');
  p.reset();
  assert.strictEqual(p.count('App'), 0);
  assert.strictEqual(p.count('Grid'), 0);
}

// Cenário 3 — orçamentos centrais existem e são positivos.
{
  assert.ok(PERF_BUDGETS.bootMs > 0);
  assert.ok(PERF_BUDGETS.queryMs > 0);
  assert.ok(PERF_BUDGETS.pageMs > 0);
  assert.ok(PERF_BUDGETS.sortMs > 0);
  assert.strictEqual(METRIC_BUDGETS['boot.ready'], PERF_BUDGETS.bootMs);
  assert.strictEqual(METRIC_BUDGETS['query.execute'], PERF_BUDGETS.queryMs);
  assert.strictEqual(METRIC_BUDGETS['query.page'], PERF_BUDGETS.pageMs);
  assert.strictEqual(METRIC_BUDGETS['query.sort'], PERF_BUDGETS.sortMs);
}

// Cenário 4 — record agrega count/last/total/max e detecta overBudget.
{
  const p = createPerfProbe(() => 0);
  const first = p.record('query.execute', 100);
  assert.strictEqual(first.count, 1);
  assert.strictEqual(first.last, 100);
  assert.strictEqual(first.max, 100);
  assert.strictEqual(first.total, 100);
  assert.strictEqual(first.budgetMs, PERF_BUDGETS.queryMs);
  assert.strictEqual(first.overBudget, 0);
  const second = p.record('query.execute', 900);
  assert.strictEqual(second.count, 2);
  assert.strictEqual(second.last, 900);
  assert.strictEqual(second.max, 900);
  assert.strictEqual(second.total, 1000);
  assert.strictEqual(second.overBudget, 0);
  const over = p.record('query.execute', PERF_BUDGETS.queryMs + 1);
  assert.strictEqual(over.overBudget, 1);
  assert.strictEqual(over.lastOverBudget, true);
  const snap = p.snapshot();
  assert.strictEqual(snap.timings['query.execute'].count, 3);
  assert.deepStrictEqual(snap.violations, [
    {
      name: 'query.execute',
      count: 3,
      overBudget: 1,
      max: PERF_BUDGETS.queryMs + 1,
      budgetMs: PERF_BUDGETS.queryMs,
    },
  ]);
  assert.strictEqual(snap.timings['query.execute'].lastOverBudget, true);
}

// Cenário 5 — métrica sem orçamento não gera violação; boot/page têm budget.
{
  const p = createPerfProbe(() => 0);
  p.record('custom.metric', 999999);
  assert.strictEqual(p.snapshot().timings['custom.metric'].budgetMs, null);
  assert.strictEqual(p.snapshot().violations.length, 0);
  p.record('query.page', 10);
  assert.strictEqual(p.snapshot().timings['query.page'].budgetMs, PERF_BUDGETS.pageMs);
  p.record('boot.ready', 10);
  assert.strictEqual(p.snapshot().timings['boot.ready'].budgetMs, PERF_BUDGETS.bootMs);
  p.record('query.sort', 10);
  assert.strictEqual(p.snapshot().timings['query.sort'].budgetMs, PERF_BUDGETS.sortMs);
}

// Cenário 6 — marcos e elapsedSince usam o relógio injetado.
{
  let clock = 1000;
  const p = createPerfProbe(() => clock);
  assert.strictEqual(p.elapsedSince('boot.start'), null);
  assert.strictEqual(p.mark('boot.start'), 1000);
  clock = 1240;
  assert.strictEqual(p.elapsedSince('boot.start'), 240);
  p.mark('boot.store-ready');
  clock = 1300;
  assert.strictEqual(p.elapsedSince('boot.start'), 300);
  const snap = p.snapshot();
  assert.strictEqual(snap.marks['boot.start'], 1000);
  assert.strictEqual(snap.marks['boot.store-ready'], 1240);
}

// Cenário 7 — start() mede uma vez e registra; segunda parada é idempotente.
{
  let clock = 50;
  const p = createPerfProbe(() => clock);
  const stop = p.start('query.execute');
  clock = 80;
  clock = 130;
  const elapsed = stop();
  assert.strictEqual(elapsed, 80);
  const snap = p.snapshot();
  assert.strictEqual(snap.timings['query.execute'].count, 1);
  assert.strictEqual(snap.timings['query.execute'].last, 80);
  clock = 999;
  assert.strictEqual(stop(), 80, 'segunda chamada devolve o último valor sem registrar');
  assert.strictEqual(p.snapshot().timings['query.execute'].count, 1);
}

// Cenário 7b — start() desestruturado não depende de `this` (P2).
{
  let clock = 10;
  const p = createPerfProbe(() => clock);
  const { start } = p;
  const stop = start('query.page');
  clock = 34;
  assert.strictEqual(stop(), 24);
  assert.strictEqual(p.snapshot().timings['query.page'].last, 24);
}

// Cenário 8 — reset sem rótulo limpa timings/marcos/renders; com rótulo só render.
{
  let clock = 0;
  const p = createPerfProbe(() => clock);
  p.bump('App');
  p.mark('boot.start');
  p.record('query.execute', 10);
  p.reset('App');
  assert.strictEqual(p.count('App'), 0);
  assert.ok(p.snapshot().timings['query.execute']);
  p.bump('App');
  p.reset();
  assert.strictEqual(p.count('App'), 0);
  assert.deepStrictEqual(p.snapshot().timings, {});
  assert.deepStrictEqual(p.snapshot().marks, {});
}

console.log('render-metrics: todos os cenários passaram');
