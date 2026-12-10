/** Testes de src/results/resultPaging.ts (estado da paginação no renderer).
 *  Rodar via: npm run test:result-paging. */
'use strict';

const assert = require('assert');
const {
  applyResultPage,
  canLoadMore,
  markResultIncomplete,
} = require('../../.tmp/resultpaging/results/resultPaging.js');

let passed = 0;

const base = {
  sql: 'select * from t',
  ok: true,
  rows: [{ id: 1 }],
  fetched: 1,
  more: true,
  cursorId: 'rs-1',
};

/* Página seguinte anexa linhas e mantém o cursor. */
{
  const next = applyResultPage(base, {
    rows: [{ id: 2 }, { id: 3 }],
    fetched: 3,
    more: true,
  });
  assert.deepStrictEqual(next.rows.map(r => r.id), [1, 2, 3]);
  assert.strictEqual(next.fetched, 3);
  assert.strictEqual(next.more, true);
  assert.strictEqual(next.cursorId, 'rs-1');
  assert.strictEqual(next.loadingMore, false);
  assert.deepStrictEqual(base.rows.map(r => r.id), [1], 'não muta o estado anterior');
  passed++;
}

/* Fim do resultado: cursor é descartado e não dá para pedir outra página. */
{
  const next = applyResultPage(base, { rows: [], fetched: 1, more: false });
  assert.strictEqual(next.more, false);
  assert.strictEqual(next.cursorId, undefined);
  assert.strictEqual(canLoadMore(next), false);
  passed++;
}

/* Com mais linhas, o scroll ainda pode pedir a próxima página. */
{
  assert.strictEqual(canLoadMore(base), true);
  assert.strictEqual(canLoadMore({ ...base, loadingMore: true }), false);
  assert.strictEqual(canLoadMore({ ...base, cursorId: undefined }), false);
  passed++;
}

/* Falha ao buscar página: resultado incompleto, cursor descartado. */
{
  const next = markResultIncomplete({ ...base, loadingMore: true });
  assert.strictEqual(next.cursorId, undefined);
  assert.strictEqual(next.more, false);
  assert.strictEqual(next.loadingMore, false);
  assert.strictEqual(next.incomplete, true);
  assert.strictEqual(base.incomplete, undefined, 'não muta o estado anterior');
  passed++;
}

/* Página bem-sucedida limpa o estado incompleto (defensivo). */
{
  const next = applyResultPage({ ...base, incomplete: true }, {
    rows: [],
    fetched: 1,
    more: false,
  });
  assert.strictEqual(next.incomplete, false);
  passed++;
}

console.log(`${passed} passed`);
