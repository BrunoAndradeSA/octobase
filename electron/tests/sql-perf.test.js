/** Teste de regressão de performance (complexidade): os parsers puros do
 *  splitter de script, do tokenizer SQL e do backtrace do debugger precisam
 *  escalar em tempo linear. Cada caso roda com um orçamento de parede bem
 *  folgado (2s) sobre entradas de 20k–100k itens — um acidente O(n²) estouraria
 *  em segundos/minutos, enquanto o linear fica abaixo de ~200ms.
 *  Rodar via: npm run test:sql-perf (compila em .tmp/sqlperf). */
'use strict';
const assert = require('node:assert/strict');

const { splitScript } = require('../../.tmp/sqlperf/electron/sqlSplit.js');
const { scanSql } = require('../../.tmp/sqlperf/electron/sqlTokenizer.js');
const {
  parseBacktraceTable,
  parseBacktraceListing,
} = require('../../.tmp/sqlperf/electron/debug/debugModel.js');

function timed(fn) {
  const start = process.hrtime.bigint();
  const out = fn();
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  return { out, elapsed };
}

const BUDGET_MS = 2000;
let passed = 0;

/* Splitter de script: 20k statements — o invariant é um passe único. */
{
  const n = 20000;
  const script = Array.from({ length: n }, () => 'select 1 from dual;').join('\n');
  const { out, elapsed } = timed(() => splitScript(script));
  assert.strictEqual(out.length, n);
  assert.ok(elapsed < BUDGET_MS, `splitScript(${n}) levou ${elapsed.toFixed(1)}ms`);
  passed++;
}

/* Tokenizer: statement de 50k colunas — também um passe único. */
{
  const columns = Array.from({ length: 50000 }, (_, i) => `c${i}`).join(', ');
  const sql = `select ${columns} from big_table`;
  const { out, elapsed } = timed(() => scanSql(sql));
  assert.ok(out.length >= 50000, `tokens insuficientes: ${out.length}`);
  assert.ok(elapsed < BUDGET_MS, `scanSql(50k colunas) levou ${elapsed.toFixed(1)}ms`);
  passed++;
}

/* Backtrace do debugger: 50k frames na tabela e no listing. */
{
  const n = 50000;
  const table = Array.from({ length: n }, (_, i) => `${i + 1}|SCOTT|PROC|10|0|MAIN`).join('\n');
  const t = timed(() => parseBacktraceTable(table));
  assert.strictEqual(t.out.length, n);
  assert.ok(t.elapsed < BUDGET_MS, `parseBacktraceTable(${n}) levou ${t.elapsed.toFixed(1)}ms`);

  const listing = Array.from({ length: n }, (_, i) => `[Line ${i + 1}]  x := ${i};`).join('\n');
  const l = timed(() => parseBacktraceListing(listing));
  assert.strictEqual(l.out.length, n);
  assert.ok(l.elapsed < BUDGET_MS, `parseBacktraceListing(${n}) levou ${l.elapsed.toFixed(1)}ms`);
  passed++;
}

console.log(`sql-perf: ${passed} passed`);
