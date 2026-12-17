/** Testes de `src/editor/monacoKeymap.ts`: tradução de acordes do keymap
 *  central (Ctrl/Shift/Alt + tecla) para o binding numérico do Monaco e a
 *  instalação/dispose das actions. O módulo não importa nada em runtime
 *  (Monaco/editor entram como objetos falsos), então o teste cobre a regra de
 *  mapeamento e o ciclo de vida sem janela. Rodar via: npm run test:monaco-keymap
 *  (compila em .tmp/monacokeymap). */
'use strict';
const assert = require('node:assert/strict');

const { chordToMonaco, installMonacoKeymap } = require('../../.tmp/monacokeymap/src/editor/monacoKeymap.js');

/* Monaco falso com só o que a tradução consome. */
const fakeMonaco = {
  KeyCode: {
    KeyA: 65, Digit1: 49, F9: 120, Enter: 13, UpArrow: 38, Comma: 188,
  },
  KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
};

let passed = 0;

/* Acordes simples e com modificadores viram o OR de KeyMod + KeyCode. */
{
  assert.strictEqual(chordToMonaco(fakeMonaco, 'A'), 65);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'Ctrl+A'), 65 | 2048);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'Ctrl+Shift+1'), 49 | 2048 | 1024);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'Alt+ArrowUp'), 38 | 512);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'F9'), 120);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'Ctrl+Enter'), 13 | 2048);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'Ctrl+,'), 188 | 2048);
  passed++;
}

/* Acordes inválidos: modificador desconhecido ou tecla ausente → null. */
{
  assert.strictEqual(chordToMonaco(fakeMonaco, ''), null);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'Meta+A'), null);
  assert.strictEqual(chordToMonaco(fakeMonaco, 'Ctrl+Enter+Shift'), null);
  assert.strictEqual(chordToMonaco(fakeMonaco, null), null);
  passed++;
}

/* installMonacoKeymap cria uma action por handler com binding, e o dispose
   desfaz exatamente as actions instaladas. */
{
  const added = [];
  const disposed = [];
  /* Espelha o Monaco real: addAction registra a action (com dispose) e
     getAction devolve a registrada (null antes de instalar). */
  const registry = new Map();
  const fakeEditor = {
    getAction(id) {
      return registry.get(id) ?? null;
    },
    addAction(action) {
      const stored = { ...action, dispose: () => disposed.push(action.id) };
      added.push(stored);
      registry.set(action.id, stored);
    },
  };
  let ran = 0;
  let stepped = 0;
  const run = () => { ran++; };
  const step = () => { stepped++; };

  const dispose = installMonacoKeymap(
    fakeMonaco,
    fakeEditor,
    { 'octobase.run': ['Ctrl+Enter'], 'octobase.step': ['F9'] },
    { 'octobase.run': run, 'octobase.step': step },
  );

  assert.strictEqual(added.length, 2);
  assert.deepStrictEqual(added.map(a => a.id), ['octobase.octobase.run', 'octobase.octobase.step']);
  assert.deepStrictEqual(added[0].keybindings, [13 | 2048]);
  assert.deepStrictEqual(added[1].keybindings, [120]);
  /* A action encapsula o handler; provar a invocação, não a referência. */
  added[0].run();
  added[1].run();
  assert.strictEqual(ran, 1);
  assert.strictEqual(stepped, 1);

  dispose();
  assert.deepStrictEqual(disposed, ['octobase.octobase.run', 'octobase.octobase.step']);
  passed++;
}

/* Regressão: no Monaco real getAction(id) devolve InternalEditorAction, que NÃO
   tem dispose; o descarte deve usar o IDisposable retornado por addAction. */
{
  const disposed = [];
  const fakeEditor = {
    getAction() {
      return { id: 'internal-action-sem-dispose' };
    },
    addAction(action) {
      return { dispose: () => disposed.push(action.id) };
    },
  };
  const dispose = installMonacoKeymap(
    fakeMonaco,
    fakeEditor,
    { 'octobase.run': ['Ctrl+Enter'] },
    { 'octobase.run': () => {} },
  );
  assert.doesNotThrow(() => dispose());
  assert.deepStrictEqual(disposed, ['octobase.octobase.run']);
  passed++;
}

/* Handler ausente ou bindings todos nulos não instalam action alguma. */
{
  const added = [];
  const fakeEditor = { getAction: () => null, addAction: a => added.push(a) };
  const dispose = installMonacoKeymap(
    fakeMonaco,
    fakeEditor,
    { 'octobase.run': ['Meta+X'] },
    { 'octobase.run': () => {} },
  );
  assert.strictEqual(added.length, 0);
  assert.strictEqual(typeof dispose, 'function');
  passed++;
}

console.log(`monaco-keymap: ${passed} passed`);
