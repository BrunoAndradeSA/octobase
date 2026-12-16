/** Testes de `electron/rowSanitize.ts` — saneamento de linhas Oracle para IPC:
 *  primitivos atravessam intactos, Date vira ISO, Buffer vira hex, descritor de
 *  LOB fica intacto e o resto vira string clonável. As funções puras
 *  (`sanitizeCell`/`sanitizeRows`) não tocam Oracle nem Electron.
 *  Rodar via: npm run test:row-sanitize (compila em .tmp/rowsanitize). */
'use strict';
const assert = require('node:assert/strict');

const { sanitizeRows, sanitizeCell } = require('../../.tmp/rowsanitize/rowSanitize.js');

let passed = 0;

/* Primitivos e nulos atravessam intactos. */
{
  assert.strictEqual(sanitizeCell(null), null);
  assert.strictEqual(sanitizeCell(undefined), null);
  assert.strictEqual(sanitizeCell('texto'), 'texto');
  assert.strictEqual(sanitizeCell(42), 42);
  assert.strictEqual(sanitizeCell(true), true);
  assert.strictEqual(sanitizeCell(false), false);
  passed++;
}

/* Date vira ISO; Buffer vira hex maiúsculo (RAW/LONG RAW não é texto). */
{
  assert.strictEqual(sanitizeCell(new Date('2020-01-02T03:04:05.000Z')), '2020-01-02T03:04:05.000Z');
  assert.strictEqual(sanitizeCell(Buffer.from([0x01, 0xab, 0xff])), '01ABFF');
  passed++;
}

/* Descritor de LOB é plain object e atravessa intacto. */
{
  const lob = { __qcLob: 'tok', kind: 'CLOB', size: 100 };
  assert.strictEqual(sanitizeCell(lob), lob);
  passed++;
}

/* Objetos arbitrários viram string; caso patológico não derruba o IPC. */
{
  assert.strictEqual(sanitizeCell({ a: 1 }), '[object Object]');
  passed++;
}

/* sanitizeRows: linhas-objeto e linhas-array, e entrada nula. */
{
  const rows = sanitizeRows([
    { id: 1, ts: new Date('2020-01-01T00:00:00.000Z'), raw: Buffer.from([0x0f]) },
    [new Date('2020-01-02T00:00:00.000Z'), 7],
  ]);
  assert.deepStrictEqual(rows[0], { id: 1, ts: '2020-01-01T00:00:00.000Z', raw: '0F' });
  assert.deepStrictEqual(rows[1], ['2020-01-02T00:00:00.000Z', 7]);
  assert.deepStrictEqual(sanitizeRows(null), []);
  assert.deepStrictEqual(sanitizeRows(undefined), []);
  passed++;
}

console.log(`row-sanitize: ${passed} passed`);
