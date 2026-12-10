/** Testes do probe de re-render (src/debug/renderMetrics.ts) — contagem por
 *  rótulo usada nos gates de re-render do plano estado-por-aba.
 *  Rodar via: npm run test:render-metrics (compila em .tmp/rendermetrics). */
'use strict';
const assert = require('assert');
const { createRenderProbe } = require('../../.tmp/rendermetrics/debug/renderMetrics.js');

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

console.log('render-metrics: todos os cenários passaram');
