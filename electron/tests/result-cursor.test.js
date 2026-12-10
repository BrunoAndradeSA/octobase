/** Testes de electron/resultCursor.ts (paginação por ResultSet do driver).
 *  Rodar via: npm run test:result-cursor. */
'use strict';

const assert = require('assert');
const {
  RESULT_PAGE_SIZE,
  ResultCursorRegistry,
  ResultPager,
  clampPageSize,
  iteratePagerRows,
} = require('../../.tmp/resultcursor/resultCursor.js');
const { extractRowIdentity } = require('../../.tmp/resultcursor/editShape.js');

let passed = 0;

/** ResultSet falso: entrega `total` linhas e conta fechamentos. */
function fakeResultSet(total, initialId = 0) {
  let next = initialId;
  const state = { closed: 0, fetches: [] };
  return {
    state,
    async getRows(count) {
      state.fetches.push(count);
      const rows = [];
      while (rows.length < count && next < total) {
        rows.push({ id: ++next });
      }
      return rows;
    },
    async close() {
      state.closed++;
    },
  };
}

async function main() {
  /* Página padrão e clamp de tamanho (nunca 0, nunca acima de RESULT_PAGE_MAX). */
  {
    assert.strictEqual(RESULT_PAGE_SIZE, 200);
    assert.strictEqual(clampPageSize(undefined), RESULT_PAGE_SIZE);
    assert.strictEqual(clampPageSize(0), RESULT_PAGE_SIZE);
    assert.strictEqual(clampPageSize(-5), RESULT_PAGE_SIZE);
    assert.strictEqual(clampPageSize('150'), 150);
    assert.strictEqual(clampPageSize(5000), 5000);
    assert.strictEqual(clampPageSize(999999), 5000);
    passed++;
  }

  /* 100k linhas: primeira página busca 200 + 1 (para saber se há mais). */
  {
    const rs = fakeResultSet(100000);
    const pager = new ResultPager(rs);
    const page = await pager.nextPage();
    assert.strictEqual(page.rows.length, 200);
    assert.strictEqual(page.rows[0].id, 1);
    assert.strictEqual(page.rows[199].id, 200);
    assert.strictEqual(page.fetched, 200);
    assert.strictEqual(page.more, true);
    assert.deepStrictEqual(rs.state.fetches, [201]);
    passed++;
  }

  /* Fim exato na borda da página: não anuncia "(mais…)" sem haver mais. */
  {
    const rs = fakeResultSet(200);
    const pager = new ResultPager(rs);
    const page = await pager.nextPage();
    assert.strictEqual(page.rows.length, 200);
    assert.strictEqual(page.more, false);
    assert.deepStrictEqual(rs.state.fetches, [201]);
    passed++;
  }

  /* 201 linhas: sobra 1 na segunda página e o cursor termina. */
  {
    const rs = fakeResultSet(201);
    const pager = new ResultPager(rs);
    const first = await pager.nextPage();
    assert.strictEqual(first.more, true);
    const second = await pager.nextPage();
    assert.strictEqual(second.rows.length, 1);
    assert.strictEqual(second.rows[0].id, 201);
    assert.strictEqual(second.fetched, 201);
    assert.strictEqual(second.more, false);
    passed++;
  }

  /* Buffer interno: 3 linhas com página 2 não perde a terceira. */
  {
    const rs = fakeResultSet(3);
    const pager = new ResultPager(rs, 2);
    const first = await pager.nextPage();
    const second = await pager.nextPage();
    assert.deepStrictEqual(first.rows.map(r => r.id), [1, 2]);
    assert.strictEqual(first.more, true);
    assert.deepStrictEqual(second.rows.map(r => r.id), [3]);
    assert.strictEqual(second.more, false);
    assert.strictEqual(second.fetched, 3);
    passed++;
  }

  /* Close é idempotente e uma página depois do close falha com mensagem clara. */
  {
    const rs = fakeResultSet(10);
    const pager = new ResultPager(rs, 2);
    await pager.nextPage();
    await pager.close();
    await pager.close();
    assert.strictEqual(rs.state.closed, 1);
    await assert.rejects(() => pager.nextPage(), /expirado — execute a consulta novamente/i);
    passed++;
  }

  /* Concorrência: duas páginas pedidas juntas são serializadas; nenhuma linha
     se perde nem o driver vê operações simultâneas no mesmo ResultSet. */
  {
    const rs = fakeResultSet(10);
    const originalGet = rs.getRows;
    let busy = false;
    rs.getRows = async count => {
      if (busy) throw new Error('NJS-017: concurrent operations on a ResultSet are not allowed');
      busy = true;
      await new Promise(resolve => setImmediate(resolve));
      try {
        return await originalGet(count);
      } finally {
        busy = false;
      }
    };
    const pager = new ResultPager(rs, 2);
    const [first, second] = await Promise.all([pager.nextPage(), pager.nextPage()]);
    assert.deepStrictEqual(first.rows.map(row => row.id), [1, 2]);
    assert.deepStrictEqual(second.rows.map(row => row.id), [3, 4]);
    passed++;
  }

  /* Close durante um fetch espera o fetch terminar; não fecha no meio. */
  {
    const events = [];
    const rs = fakeResultSet(10);
    const originalGet = rs.getRows;
    const originalClose = rs.close;
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    rs.getRows = async count => {
      events.push('fetch:start');
      await gate;
      const rows = await originalGet(count);
      events.push('fetch:end');
      return rows;
    };
    rs.close = async () => {
      events.push('close');
      await originalClose();
    };
    const pager = new ResultPager(rs, 2);
    const pending = pager.nextPage();
    await new Promise(resolve => setImmediate(resolve));
    const closing = pager.close();
    release();
    const page = await pending;
    await closing;
    assert.deepStrictEqual(events, ['fetch:start', 'fetch:end', 'close']);
    assert.strictEqual(page.rows.length, 2);
    assert.strictEqual(rs.state.closed, 1);
    passed++;
  }

  /* Uma operação exclusiva (um lote) recusa outra concorrente sem fechar o
     cursor; depois libera para a próxima. */
  {
    const pager = new ResultPager(fakeResultSet(10), 2);
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    const first = pager.runExclusive(async () => {
      await gate;
      return 'a';
    });
    await assert.rejects(
      () => pager.runExclusive(async () => 'b'),
      /já está sendo carregado/i,
    );
    release();
    assert.strictEqual(await first, 'a');
    assert.strictEqual(await pager.runExclusive(async () => 'b'), 'b');
    passed++;
  }

  /* Registry: cursor é da sessão que o abriu; fechar uma sessão não afeta a outra. */
  {
    const registry = new ResultCursorRegistry();
    const rsA = fakeResultSet(10);
    const rsB = fakeResultSet(10);
    const pagerA = new ResultPager(rsA, 1);
    const pagerB = new ResultPager(rsB, 1);
    await pagerA.nextPage();
    await pagerB.nextPage();
    const idA = registry.add({ sessionId: 's-a', pager: pagerA });
    const idB = registry.add({ sessionId: 's-b', pager: pagerB });
    assert.strictEqual(registry.get(idA, 's-a').sessionId, 's-a');
    assert.throws(() => registry.get(idA, 's-b'), /expirado — execute a consulta novamente/i);
    assert.strictEqual(registry.size, 2);
    assert.strictEqual(await registry.closeSession('s-a'), 1);
    assert.strictEqual(registry.size, 1);
    assert.strictEqual(rsA.state.closed, 1);
    assert.strictEqual(rsB.state.closed, 0);
    assert.strictEqual(await registry.closeAll(), 1);
    assert.strictEqual(registry.size, 0);
    assert.strictEqual(rsB.state.closed, 1);
    passed++;
  }

  {
    /* Página seguinte com a coluna técnica: o handler de resultPage extrai o
       ROWID e remove a coluna, sem vazar no grid/exportação. */
    const page = [
      { ENAME: 'SMITH', __qc_rowid__: 'AAA' },
      { ENAME: 'JONES', __qc_rowid__: 'BBB' },
    ];
    extractRowIdentity(page, '__qc_rowid__');
    assert.deepStrictEqual(page, [
      { ENAME: 'SMITH', __qc_row_id__: 'AAA' },
      { ENAME: 'JONES', __qc_row_id__: 'BBB' },
    ]);
    passed++;
  }

  {
    /* Streaming de todas as páginas: mapPage sanitiza cada lote e o generator
       entrega linha a linha, sem array intermediário do resultado inteiro. */
    const rs = fakeResultSet(5);
    const pager = new ResultPager(rs, 2);
    const rows = [];
    for await (const row of iteratePagerRows(pager, 2, page => page.map(item => ({ ...item, mapped: true })))) {
      rows.push(row);
    }
    assert.deepStrictEqual(rows.map(row => row.id), [1, 2, 3, 4, 5]);
    assert.ok(rows.every(row => row.mapped === true));
    assert.strictEqual(pager.fetched, 5);
    passed++;
  }

  console.log(`${passed} passed`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
