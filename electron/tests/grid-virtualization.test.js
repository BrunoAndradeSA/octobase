/** Testes de src/results/gridVirtualization.ts (janela virtual e gatilho de scroll).
 *  Rodar via: npm run test:grid-virtualization. */
'use strict';

const assert = require('assert');
const {
  pageScrollTarget,
  shouldLoadMore,
  virtualWindow,
} = require('../../.tmp/gridvirt/results/gridVirtualization.js');

let passed = 0;

/* Topo: janela começa em 0 e reserva espaço só embaixo. */
{
  const w = virtualWindow(1000, 0, 300, 30, 2);
  assert.strictEqual(w.start, 0);
  assert.strictEqual(w.end, 13); // 10 visíveis + 2 overscan + 1 parcial
  assert.strictEqual(w.topPad, 0);
  assert.strictEqual(w.bottomPad, (1000 - 13) * 30);
  passed++;
}

/* Meio: overscan antes e depois da janela visível. */
{
  const w = virtualWindow(1000, 300, 300, 30, 2);
  assert.strictEqual(w.start, 8); // primeira visível 10 - 2
  assert.strictEqual(w.end, 23); // 10 + 2 + 1
  assert.strictEqual(w.topPad, 8 * 30);
  assert.strictEqual(w.bottomPad, (1000 - 23) * 30);
  passed++;
}

/* Fim: não passa do total nem deixa padding negativo. */
{
  const w = virtualWindow(1000, 29700, 300, 30, 2);
  assert.strictEqual(w.start, 988);
  assert.strictEqual(w.end, 1000);
  assert.strictEqual(w.bottomPad, 0);
  passed++;
}

/* Lista vazia. */
{
  assert.deepStrictEqual(virtualWindow(0, 500, 300, 30, 2), {
    start: 0,
    end: 0,
    topPad: 0,
    bottomPad: 0,
  });
  passed++;
}

/* Entradas inválidas caem em defaults seguros. */
{
  const w = virtualWindow(-5, -10, -1, 0, -3);
  assert.strictEqual(w.start, 0);
  assert.strictEqual(w.end, 0);
  assert.strictEqual(w.topPad, 0);
  passed++;
}

/* Overscan 0 ainda inclui a linha parcial no fim da viewport. */
{
  const w = virtualWindow(100, 0, 30, 30, 0);
  assert.strictEqual(w.start, 0);
  assert.strictEqual(w.end, 2);
  passed++;
}

/* Gatilho: perto do fim carrega; longe não; loading/no-more bloqueiam. */
{
  const atBottom = { scrollTop: 4700, clientHeight: 300, scrollHeight: 5000 };
  const near = { scrollTop: 4400, clientHeight: 300, scrollHeight: 5000 };
  const far = { scrollTop: 1000, clientHeight: 300, scrollHeight: 5000 };
  assert.strictEqual(shouldLoadMore(atBottom, true, false), true);
  assert.strictEqual(shouldLoadMore(near, true, false), true);
  assert.strictEqual(shouldLoadMore(far, true, false), false);
  assert.strictEqual(shouldLoadMore(atBottom, false, false), false);
  assert.strictEqual(shouldLoadMore(atBottom, true, true), false);
  passed++;
}

/* Threshold 0 só dispara exatamente no fim. */
{
  const almost = { scrollTop: 4699, clientHeight: 300, scrollHeight: 5000 };
  const exact = { scrollTop: 4700, clientHeight: 300, scrollHeight: 5000 };
  assert.strictEqual(shouldLoadMore(almost, true, false, 0), false);
  assert.strictEqual(shouldLoadMore(exact, true, false, 0), true);
  passed++;
}

/* Page Down/Up: 200 linhas por acionamento, com clamp no topo/fim. */
{
  assert.strictEqual(pageScrollTarget(0, 'down', 30, 10000), 6000);
  assert.strictEqual(pageScrollTarget(6000, 'up', 30, 10000), 0);
  assert.strictEqual(pageScrollTarget(9000, 'down', 30, 10000), 10000);
  assert.strictEqual(pageScrollTarget(100, 'up', 30, 10000), 0);
  assert.strictEqual(pageScrollTarget(0, 'down', 30, 10000, 10), 300);
  passed++;
}

/* Page Down/Up com altura inválida usa a altura default; maxTop 0 fica em 0. */
{
  assert.strictEqual(pageScrollTarget(0, 'down', 0, 10000), 200 * 26);
  assert.strictEqual(pageScrollTarget(0, 'down', 30, 0), 0);
  assert.strictEqual(pageScrollTarget(Number.NaN, 'down', 30, 10000), 6000);
  passed++;
}

/* Métricas inválidas não disparam. */
{
  assert.strictEqual(
    shouldLoadMore({ scrollTop: Number.NaN, clientHeight: 0, scrollHeight: 0 }, true, false),
    false,
  );
  passed++;
}

console.log(`${passed} passed`);
