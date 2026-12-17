/** Testes de `src/results/gridModel.ts` — helpers puros do grid de resultados:
 *  `asDate` (Date/ISO → rótulo pt-BR + título ISO) e `numericColumns`
 *  (detecção de colunas numéricas por amostra). Sem Monaco/Oracle.
 *  Rodar via: npm run test:grid-model (compila em .tmp/gridmodel). */
'use strict';
const assert = require('node:assert/strict');

const { asDate, numericColumns } = require('../../.tmp/gridmodel/src/results/gridModel.js');

let passed = 0;

/* asDate: Date válido vira rótulo + ISO; inválido/outro tipo → null. */
{
  const out = asDate(new Date('2020-01-02T03:04:05.000Z'));
  assert.ok(out && typeof out.label === 'string' && out.label.length > 0);
  assert.strictEqual(out.title, '2020-01-02T03:04:05.000Z');

  assert.strictEqual(asDate(new Date('invalido')), null);
  passed++;
}

/* asDate: string ISO é reconhecida e preserva o título original. */
{
  const out = asDate('2020-05-06T07:08:09.123Z');
  assert.ok(out && typeof out.label === 'string' && out.label.length > 0);
  assert.strictEqual(out.title, '2020-05-06T07:08:09.123Z');
  passed++;
}

/* asDate: strings sem o prefixo ISO/numérico e tipos inesperados → null. */
{
  assert.strictEqual(asDate('2020-01-02'), null);
  assert.strictEqual(asDate('não é data'), null);
  assert.strictEqual(asDate(1234567890), null);
  assert.strictEqual(asDate(null), null);
  assert.strictEqual(asDate(undefined), null);
  passed++;
}

/* asDate: locale opcional define o rótulo; default continua pt-BR. */
{
  const d = new Date(2026, 10, 15, 19, 37, 5);
  assert.strictEqual(asDate(d).label, d.toLocaleString('pt-BR'));
  assert.strictEqual(asDate(d, 'en-US').label, d.toLocaleString('en-US'));
  passed++;
}

/* asDate: locale malformado ou fora do catálogo cai em pt-BR sem lançar. */
{
  const d = new Date(2026, 10, 15, 19, 37, 5);
  assert.strictEqual(asDate(d, 'not a locale!').label, d.toLocaleString('pt-BR'));
  assert.strictEqual(asDate(d, 'de-AT').label, d.toLocaleString('pt-BR'));
  const iso = '2020-05-06T07:08:09.123Z';
  assert.strictEqual(asDate(iso, 'en_US').label, new Date(iso).toLocaleString('pt-BR'));
  passed++;
}

/* numericColumns: coluna com valores todos numéricos entra; texto/nula sai. */
{
  const cols = numericColumns(
    ['A', 'B', 'C', 'D'],
    [
      { A: 1, B: 'x', C: null, D: 10 },
      { A: 2, B: 'y', C: undefined, D: 20 },
    ],
  );
  assert.ok(cols.has('A'));
  assert.ok(!cols.has('B'));
  assert.ok(!cols.has('C')); // só nulos: sem valor para classificar
  assert.ok(cols.has('D'));
  passed++;
}

/* numericColumns: mistura número/texto desclassifica; null é ignorado. */
{
  const cols = numericColumns(['X'], [{ X: 1 }, { X: '2' }]);
  assert.ok(!cols.has('X'));

  const nullable = numericColumns(['Y'], [{ Y: null }, { Y: 3 }, { Y: null }]);
  assert.ok(nullable.has('Y'));

  const empty = numericColumns(['Z'], []);
  assert.ok(!empty.has('Z'));
  passed++;
}

console.log(`grid-model: ${passed} passed`);
