/** Testes da guarda do atalho global de execução (Ctrl+Enter).
 *  Rodar via: npm run test:run-shortcut-guard.
 *  A guarda impede executar SQL atrás de modal, com auto-repeat ou digitando
 *  em um campo — o handler do App usa exatamente esta decisão. */
'use strict';
const assert = require('assert');
const { shouldBlockRunShortcut } = require('../../.tmp/runshortcut/editor/runShortcutGuard.js');

const tests = [
  ['auto-repeat bloqueia', { repeat: true }, true],
  ['modal aberto bloqueia', { overlayOpen: true }, true],
  ['input bloqueia', { targetTagName: 'INPUT' }, true],
  ['textarea bloqueia', { targetTagName: 'textarea' }, true],
  ['select bloqueia', { targetTagName: 'SELECT' }, true],
  ['contenteditable bloqueia', { isContentEditable: true }, true],
  ['foco normal libera', { targetTagName: 'DIV' }, false],
  ['sem foco libera', {}, false],
];

let passed = 0;
for (const [name, input, expected] of tests) {
  const actual = shouldBlockRunShortcut(input);
  assert.strictEqual(actual, expected, name);
  passed++;
}
console.log(`${passed} passed`);
