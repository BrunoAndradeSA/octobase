/** Testes do TabStore puro (src/state/tabStore.ts) — fonte de verdade de
 *  tabs/activeTabId do plano estado-por-aba.
 *  Rodar via: npm run test:tab-store (compila em .tmp/tabstore). */
'use strict';
const assert = require('assert');
const { createTabStore } = require('../../.tmp/tabstore/state/tabStore.js');

const tab = (id, extra = {}) => ({ id, ...extra });

// Cenário 1 — patch atualiza só a aba alvo; as demais preservam referência.
{
  const s = createTabStore({ tabs: [tab('a', { sql: '1' }), tab('b', { sql: '2' })], activeTabId: null });
  const arr0 = s.getState().tabs;
  const b0 = arr0[1];
  s.patch('a', { sql: 'SELECT 1' });
  const arr1 = s.getState().tabs;
  assert.notStrictEqual(arr1, arr0, 'patch troca o array');
  assert.strictEqual(arr1[0].sql, 'SELECT 1', 'aba alvo atualizada');
  assert.strictEqual(arr1[1], b0, 'aba não alvo preserva referência');
}

// Cenário 2 — atomicidade: o leitor notificado vê o estado novo COMPLETO.
{
  const s = createTabStore({ tabs: [tab('a', { n: 0 }), tab('b', { n: 0 })], activeTabId: null });
  const seen = [];
  s.subscribe(() => {
    const st = s.getState();
    seen.push({ tabsLen: st.tabs.length, a: st.tabs[0].n, active: st.activeTabId });
  });
  s.patch('a', { n: 1 });
  s.setActiveTabId('a');
  assert.deepStrictEqual(seen, [
    { tabsLen: 2, a: 1, active: null },
    { tabsLen: 2, a: 1, active: 'a' },
  ]);
}

// Cenário 3 — setTabs com updater recebe o estado atual; idem valor direto.
{
  const s = createTabStore({ tabs: [tab('a')], activeTabId: null });
  s.setTabs(prev => [...prev, tab('b')]);
  assert.deepStrictEqual(s.getState().tabs.map(t => t.id), ['a', 'b']);
  s.setTabs([tab('z')]);
  assert.deepStrictEqual(s.getState().tabs.map(t => t.id), ['z']);
}

// Cenário 4 — subscribe notifica; unsubscribe para; setTabs com o mesmo array não notifica.
{
  const s = createTabStore({ tabs: [], activeTabId: null });
  let calls = 0;
  const off = s.subscribe(() => calls++);
  s.setActiveTabId('x');
  assert.strictEqual(calls, 1);
  off();
  s.setActiveTabId('y');
  assert.strictEqual(calls, 1, 'unsubscribe removeu o listener');
  let calls2 = 0;
  s.subscribe(() => calls2++);
  const same = s.getState().tabs;
  s.setTabs(same);
  assert.strictEqual(calls2, 0, 'setTabs com o mesmo array não notifica');
}

// Cenário 5 — patch de id inexistente é no-op (sem notificação, sem troca de array).
{
  const s = createTabStore({ tabs: [tab('a')], activeTabId: null });
  let calls = 0;
  s.subscribe(() => calls++);
  const arr0 = s.getState().tabs;
  s.patch('nao-existe', { sql: 'x' });
  assert.strictEqual(calls, 0);
  assert.strictEqual(s.getState().tabs, arr0);
}

// Cenário 6 — setActiveTabId com o mesmo valor não notifica.
{
  const s = createTabStore({ tabs: [], activeTabId: 'a' });
  let calls = 0;
  s.subscribe(() => calls++);
  s.setActiveTabId('a');
  assert.strictEqual(calls, 0);
}

// Cenário 7 — isolamento de campos por aba: patch de status/nameFilter/bottom
// numa aba não vaza para a outra e não mexe na aba ativa.
{
  const base = { status: 'idle', nameFilter: '', bottom: 'results' };
  const s = createTabStore({
    tabs: [tab('a', { ...base }), tab('b', { ...base })],
    activeTabId: 'a',
  });
  s.patch('a', { status: 'running' });
  s.patch('a', { nameFilter: 'EMP' });
  s.patch('a', { bottom: 'source' });
  const [a, b] = s.getState().tabs;
  assert.deepStrictEqual(
    { status: a.status, nameFilter: a.nameFilter, bottom: a.bottom },
    { status: 'running', nameFilter: 'EMP', bottom: 'source' },
    'aba alvo recebe os três campos',
  );
  assert.deepStrictEqual(
    { status: b.status, nameFilter: b.nameFilter, bottom: b.bottom },
    base,
    'aba vizinha não vaza status/nameFilter/bottom',
  );
  assert.strictEqual(s.getState().activeTabId, 'a', 'patch não troca a aba ativa');
}

// Cenário 8 — patch sem mudança efetiva não notifica: updater guard devolve {}
// e patch com os mesmos valores preservam o array e a referência da aba.
{
  const s = createTabStore({ tabs: [tab('a', { status: 'idle' })], activeTabId: 'a' });
  const arr0 = s.getState().tabs;
  let calls = 0;
  s.subscribe(() => calls++);
  s.patch('a', () => ({}));
  s.patch('a', { status: 'idle' });
  assert.strictEqual(calls, 0, 'guard {} e valores iguais não notificam');
  assert.strictEqual(s.getState().tabs, arr0, 'array preservado quando nada muda');
}

// Cenário 9 — índice por id (byId/getTab) acompanha patch/setTabs.
{
  const s = createTabStore({
    tabs: [tab('a', { n: 1 }), tab('b', { n: 2 })],
    activeTabId: 'b',
  });
  assert.strictEqual(s.getTab('a').n, 1);
  assert.strictEqual(s.getState().byId.get('b').n, 2);
  const a0 = s.getTab('a');
  s.patch('b', { n: 3 });
  assert.strictEqual(s.getTab('b').n, 3);
  assert.strictEqual(s.getTab('a'), a0, 'aba não alvo preserva identidade no índice');
  s.setTabs([tab('b', { n: 3 }), tab('c', { n: 4 })]);
  assert.strictEqual(s.getTab('a'), undefined);
  assert.strictEqual(s.getTab('c').n, 4);
}

console.log('tab-store: todos os cenários passaram');
