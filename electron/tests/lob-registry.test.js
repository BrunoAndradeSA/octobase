/** Testes do registry de LOBs (electron/lobRegistry.ts).
 *  Rodar via: npm run test:lob-registry (compila em .tmp/lobregistry). */
'use strict';

const assert = require('assert');
const { LobRegistry } = require('../../.tmp/lobregistry/lobRegistry.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  void name;
}

check('string vira CLOB com tamanho em caracteres', () => {
  const reg = new LobRegistry();
  const ref = reg.register('s1', 'CLOB', 'abc');
  assert.strictEqual(ref.kind, 'CLOB');
  assert.strictEqual(ref.size, 3);
  const entry = reg.get('s1', ref.__qcLob);
  assert.strictEqual(entry.text, 'abc');
  assert.strictEqual(entry.sessionId, 's1');
});

check('Buffer vira BLOB com tamanho em bytes', () => {
  const reg = new LobRegistry();
  const buf = Buffer.from([1, 2, 3, 4]);
  const ref = reg.register('s1', 'BLOB', buf);
  assert.strictEqual(ref.kind, 'BLOB');
  assert.strictEqual(ref.size, 4);
  assert.strictEqual(reg.get('s1', ref.__qcLob).buffer, buf);
});

check('fake Lob guarda handle e length', () => {
  const reg = new LobRegistry();
  const lob = { length: 123, getData() {} };
  const ref = reg.register('s1', 'BLOB', lob);
  assert.strictEqual(ref.size, 123);
  assert.strictEqual(reg.get('s1', ref.__qcLob).lob, lob);
});

check('evicção destrói o handle do LOB descartado', () => {
  const reg = new LobRegistry({ maxEntriesPerSession: 1 });
  let destroyed = 0;
  const lob = { length: 1, getData() {}, destroy() { destroyed++; } };
  const a = reg.register('s1', 'BLOB', lob);
  assert.ok(reg.get('s1', a.__qcLob));
  const b = reg.register('s1', 'BLOB', { ...lob, destroy() { destroyed++; } });
  assert.ok(reg.get('s1', b.__qcLob));
  assert.strictEqual(destroyed, 1);
});

check('sessão diferente não acessa o token', () => {
  const reg = new LobRegistry();
  const ref = reg.register('s1', 'CLOB', 'segredo');
  assert.strictEqual(reg.get('s2', ref.__qcLob), null);
});

check('dropSession remove tokens e estatísticas', () => {
  const reg = new LobRegistry();
  const ref = reg.register('s1', 'CLOB', 'abc');
  assert.strictEqual(reg.get('s1', ref.__qcLob).text, 'abc');
  reg.dropSession('s1');
  assert.strictEqual(reg.get('s1', ref.__qcLob), null);
  assert.deepStrictEqual(reg.stats('s1'), { entries: 0, textBytes: 0 });
});

check('limite de entradas descarta a mais antiga', () => {
  const reg = new LobRegistry({ maxEntriesPerSession: 2 });
  const a = reg.register('s1', 'CLOB', 'a');
  const b = reg.register('s1', 'CLOB', 'b');
  const c = reg.register('s1', 'CLOB', 'c');
  assert.strictEqual(reg.get('s1', a.__qcLob), null);
  assert.ok(reg.get('s1', b.__qcLob));
  assert.ok(reg.get('s1', c.__qcLob));
  assert.strictEqual(reg.stats('s1').entries, 2);
});

check('limite de bytes de texto descarta a mais antiga', () => {
  const reg = new LobRegistry({ maxTextBytesPerSession: 10 });
  const a = reg.register('s1', 'CLOB', '12345678');
  const b = reg.register('s1', 'CLOB', 'abcdefgh');
  assert.strictEqual(reg.get('s1', a.__qcLob), null);
  assert.ok(reg.get('s1', b.__qcLob));
  assert.strictEqual(reg.stats('s1').textBytes, 8);
});

check('texto sozinho acima do orçamento é recusado', () => {
  const reg = new LobRegistry({ maxTextBytesPerSession: 10 });
  const ref = reg.register('s1', 'CLOB', '12345678901234567890');
  assert.strictEqual(ref, null);
  assert.deepStrictEqual(reg.stats('s1'), { entries: 0, textBytes: 0 });
});

check('valores não suportados devolvem null', () => {
  const reg = new LobRegistry();
  assert.strictEqual(reg.register('s1', 'BLOB', null), null);
  assert.strictEqual(reg.register('s1', 'BLOB', { foo: 1 }), null);
  assert.strictEqual(reg.register('s1', 'CLOB', undefined), null);
});

check('clear limpa todas as sessões', () => {
  const reg = new LobRegistry();
  const a = reg.register('s1', 'CLOB', 'a');
  const b = reg.register('s2', 'CLOB', 'b');
  reg.clear();
  assert.strictEqual(reg.get('s1', a.__qcLob), null);
  assert.strictEqual(reg.get('s2', b.__qcLob), null);
});

console.log(`lob-registry: ${passed} checks passed`);
