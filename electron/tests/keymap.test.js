/** Keymap central `commandId -> chords[]` (M11).
 *  Rodar via: npm run test:keymap. */
'use strict';
const assert = require('assert');
const {
  APP_COMMANDS,
  DEFAULT_KEYMAP,
  normalizeChord,
  eventChord,
  resolveKeymap,
  commandForEvent,
  detectConflicts,
  chordLabel,
} = require('../../.tmp/keymap/src/services/keymap.js');

assert.strictEqual(normalizeChord('ctrl+enter'), 'Ctrl+Enter');
assert.strictEqual(normalizeChord('shift+esc'), 'Shift+Escape');
assert.strictEqual(normalizeChord('Ctrl+Shift+F10'), 'Ctrl+Shift+F10');
assert.strictEqual(normalizeChord('cmd+s'), 'Ctrl+S');

assert.strictEqual(
  eventChord({ key: 'Enter', ctrlKey: true }),
  'Ctrl+Enter',
);
assert.strictEqual(
  eventChord({ key: 'Escape', shiftKey: true }),
  'Shift+Escape',
);
assert.strictEqual(
  eventChord({ key: 'S', ctrlKey: true, shiftKey: true }),
  'Ctrl+Shift+S',
);

const merged = resolveKeymap({ 'app.run': ['F8', 'bad+'] });
assert.deepStrictEqual(merged['app.run'], ['F8']);
assert.deepStrictEqual(merged['app.save'], DEFAULT_KEYMAP['app.save']);

const keymap = resolveKeymap({
  'app.run': ['Ctrl+Enter'],
  'app.save': ['Ctrl+Enter'],
});
const conflicts = detectConflicts(keymap);
assert.strictEqual(conflicts.length, 1);
assert.strictEqual(conflicts[0].chord, 'Ctrl+Enter');
assert.deepStrictEqual(conflicts[0].commands.sort(), ['app.run', 'app.save']);

assert.strictEqual(
  commandForEvent(
    { key: 'Enter', ctrlKey: true },
    resolveKeymap({}),
  ),
  'app.run',
);
assert.strictEqual(
  commandForEvent({ key: 'Escape', shiftKey: true }, resolveKeymap({})),
  'app.break',
);
assert.strictEqual(commandForEvent({ key: 'X' }, resolveKeymap({})), null);

assert.strictEqual(chordLabel('Ctrl+Shift+F10'), 'Ctrl+Shift+F10');
assert.deepStrictEqual(DEFAULT_KEYMAP['app.explain'], ['Ctrl+Shift+E']);
assert.strictEqual(
  commandForEvent({ key: 'E', ctrlKey: true, shiftKey: true }, resolveKeymap({})),
  'app.explain',
);
assert.ok(APP_COMMANDS.length >= 10);
console.log('keymap: ok');
