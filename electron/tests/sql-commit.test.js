/** Testes do scheduler puro do commit throttled do SQL Editor.
 *  Rodar via: npm run test:sql-commit (compila em .tmp/sqlcommit). */
'use strict';
const assert = require('assert');
const { createSqlCommitScheduler } = require('../../.tmp/sqlcommit/editor/sqlCommit.js');

/** Relógio determinístico: agenda em fila, dispara com advance(ms). */
function makeClock() {
  const queue = [];
  let now = 0;
  let seq = 0;
  const schedule = (fn, ms) => {
    const handle = { id: ++seq, at: now + ms, fn };
    queue.push(handle);
    return handle;
  };
  const cancel = handle => {
    const i = queue.indexOf(handle);
    if (i >= 0) queue.splice(i, 1);
  };
  const advance = ms => {
    now += ms;
    queue.sort((a, b) => a.at - b.at);
    for (const h of queue.splice(0)) {
      if (h.at <= now) h.fn();
      else queue.push(h);
    }
  };
  return { schedule, cancel, advance, get now() { return now; } };
}

// Cenário 1 — digitação contínua numa aba: só o último valor é aplicado, uma vez.
{
  const applied = [];
  const s = createSqlCommitScheduler({
    apply: c => applied.push(c),
    schedule: (fn, ms) => setTimeout(fn, ms),
    cancel: h => clearTimeout(h),
  });
  s.commit({ id: 'a', value: 'S' });
  s.commit({ id: 'a', value: 'SE' });
  s.commit({ id: 'a', value: 'SEL' });
  assert.strictEqual(applied.length, 0); // janela em curso: nada aplicado a cada tecla
  setTimeout(() => {
    assert.deepStrictEqual(applied, [{ id: 'a', value: 'SEL' }]);
  }, 160);
  setTimeout(() => {
    assert.deepStrictEqual(applied, [{ id: 'a', value: 'SEL' }]);
    runScenario2();
  }, 170);
}

// Cenário 2 — troca de aba <150ms: pendente da aba anterior é aplicado antes do novo.
function runScenario2() {
  const applied = [];
  const s = createSqlCommitScheduler({ apply: c => applied.push(c) });
  s.commit({ id: 'a', value: 'SELECT 1' });
  s.commit({ id: 'b', value: 'SELECT 2' }); // flush imediato do pendente de 'a'
  assert.deepStrictEqual(applied, [{ id: 'a', value: 'SELECT 1' }]);
  runScenario3(s);
}

// Cenário 3 — flush vazio e descarte: nenhum commit órfão aplicado.
function runScenario3(prev) {
  const applied = [];
  const clock = makeClock();
  const s = createSqlCommitScheduler({ apply: c => applied.push(c), schedule: clock.schedule, cancel: clock.cancel });
  s.flush(); // sem pendente: no-op
  s.commit({ id: null, value: 'rascunho' });
  s.discard(); // fecha a última aba: pendente descartado
  clock.advance(200);
  assert.deepStrictEqual(applied, []); // discard vence o timer armado
  runScenario4(s, clock);
}

// Cenário 4 — flush aplicado ao vivo e dispose cancela timer armado.
function runScenario4(prev, clock) {
  const applied = [];
  const s = createSqlCommitScheduler({ apply: c => applied.push(c), schedule: clock.schedule, cancel: clock.cancel });
  s.commit({ id: 'x', value: 'SELECT 1' });
  s.flush(); // troca de aba ou fechar: aplica na hora
  assert.deepStrictEqual(applied, [{ id: 'x', value: 'SELECT 1' }]);
  s.commit({ id: 'x', value: 'SELECT 2' });
  s.dispose(); // desmontagem do componente: cancela a janela
  clock.advance(200);
  assert.deepStrictEqual(applied, [{ id: 'x', value: 'SELECT 1' }]);
  runScenario5();
}

// Cenário 5 — janela única do trailing: rearmar não reinicia a cada tecla.
function runScenario5() {
  const applied = [];
  const clock = makeClock();
  const s = createSqlCommitScheduler({ apply: c => applied.push(c), schedule: clock.schedule, cancel: clock.cancel });
  s.commit({ id: 'a', value: '1' });
  clock.advance(100);
  s.commit({ id: 'a', value: '12' }); // dentro da janela: não rearma
  clock.advance(60); // total 160ms desde a primeira tecla
  assert.deepStrictEqual(applied, [{ id: 'a', value: '12' }]);
  runScenario6();
}

// Cenário 6 — mesmo id após flush: pendente novo aplicado na janela própria.
function runScenario6() {
  const applied = [];
  const clock = makeClock();
  const s = createSqlCommitScheduler({ apply: c => applied.push(c), schedule: clock.schedule, cancel: clock.cancel });
  s.commit({ id: 'a', value: 'A' });
  s.commit({ id: 'b', value: 'B' }); // flush de 'a'
  assert.deepStrictEqual(applied, [{ id: 'a', value: 'A' }]);
  clock.advance(150);
  assert.deepStrictEqual(applied, [{ id: 'a', value: 'A' }, { id: 'b', value: 'B' }]);
  console.log('sql-commit: todos os cenários passaram');
}
