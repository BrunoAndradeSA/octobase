/** Testes dos helpers puros sem dependências pesadas do renderer:
 *  `src/app/pure.ts` (igualdade de seletores), `src/explorer/limits.ts`,
 *  `src/services/beautifier.ts`, `src/connections/colors.ts`,
 *  `src/diagram/joinPositions.ts` e `src/diagram/viewJoinCache.ts`.
 *  Rodar via: npm run test:pure-helpers (compila em .tmp/purehelpers). */
'use strict';
const assert = require('node:assert/strict');

const { sameStringLists, recordsEqual } = require('../../.tmp/purehelpers/src/app/pure.js');
const { EXPLORER_PAGE_SIZE, EXPLORER_MAX_LIMIT } = require('../../.tmp/purehelpers/src/explorer/limits.js');
const { beautify } = require('../../.tmp/purehelpers/src/services/beautifier.js');
const { CONNECTION_COLORS, connectionColorVar } = require('../../.tmp/purehelpers/src/connections/colors.js');
const {
  joinPositionKey,
  loadJoinPositions,
  saveJoinPositions,
  clearJoinPositions,
  clearAllJoinPositions,
} = require('../../.tmp/purehelpers/src/diagram/joinPositions.js');
const { discardLoading } = require('../../.tmp/purehelpers/src/diagram/viewJoinCache.js');

let passed = 0;

/* sameStringLists: igualdade por conteúdo e referência, sem curto-circuito
   errado para listas de tamanho diferente. */
{
  assert.strictEqual(sameStringLists([], []), true);
  assert.strictEqual(sameStringLists(['a', 'b'], ['a', 'b']), true);
  assert.strictEqual(sameStringLists(['a'], ['a', 'b']), false);
  assert.strictEqual(sameStringLists(['a', 'b'], ['a', 'c']), false);
  assert.strictEqual(sameStringLists(['a', 'b'], ['a']), false);
  const ref = ['x'];
  assert.strictEqual(sameStringLists(ref, ref), true);
  passed++;
}

/* recordsEqual: igualdade rasa de Record<string, number>. */
{
  assert.strictEqual(recordsEqual({}, {}), true);
  assert.strictEqual(recordsEqual({ a: 1, b: 2 }, { a: 1, b: 2 }), true);
  assert.strictEqual(recordsEqual({ a: 1 }, { a: 1, b: 2 }), false);
  assert.strictEqual(recordsEqual({ a: 1 }, { a: 2 }), false);
  assert.strictEqual(recordsEqual({ a: 1, b: 2 }, { b: 2 }), false);
  passed++;
}

/* Limites do Explorer: página 150, teto 600 (4 páginas antes de exigir filtro). */
{
  assert.strictEqual(EXPLORER_PAGE_SIZE, 150);
  assert.strictEqual(EXPLORER_MAX_LIMIT, 600);
  passed++;
}

/* Beautifier: caixa de palavras reservadas em ambos os sentidos. */
{
  assert.ok(beautify('select * from dual').includes('SELECT'));
  assert.ok(beautify('select * from dual').includes('FROM'));
  assert.ok(!/select|from/.test(beautify('select * from dual')));
  /* `keywordCase: 'lower'` vale para palavras fora das quebras DML (que fixam
     caixa alta em FROM/WHERE/AND/ORDER BY). */
  const lower = beautify('INSERT INTO t VALUES (1)', { keywordCase: 'lower' });
  assert.ok(lower.includes('insert'));
  assert.ok(lower.includes('values'));
  assert.ok(!/INSERT|INTO|VALUES/.test(lower));
  passed++;
}

/* Beautifier: literais, identificadores citados, q-quotes e comentários não
   são reescritos (nem caixa nem quebras DML). */
{
  const sql =
    "select 'a from b' as x, \"select\" from t -- from select\nwhere note = q'[and select]' and other = 'x, y'";
  const out = beautify(sql);
  assert.ok(out.includes("'a from b'"));
  assert.ok(out.includes('"select"'));
  assert.ok(out.includes('-- from select'));
  assert.ok(out.includes("q'[and select]'"));
  assert.ok(out.includes("'x, y'"));
  assert.ok(out.includes('\nFROM '));
  const inComment = beautify("select 1 /* from where and */ from dual");
  assert.ok(inComment.includes('/* from where and */'));
  passed++;
}

/* Beautifier: quebras básicas de DML e vírgulas. */
{
  const out = beautify('select a,b from t where x=1');
  assert.ok(out.includes('\nFROM '));
  assert.ok(out.includes('\nWHERE '));
  assert.ok(out.includes('SELECT a, b'));
  passed++;
}

/* Beautifier: indentação BEGIN/END — corpo recua, END volta à coluna 0. */
{
  const out = beautify('begin\nnull;\nend;');
  const lines = out.split('\n');
  assert.strictEqual(lines[0], 'BEGIN');
  assert.strictEqual(lines[1], '  null;');
  assert.strictEqual(lines[2], 'END;');
  const out4 = beautify('begin\nnull;\nend;', { indentSize: 4 });
  assert.strictEqual(out4.split('\n')[1], '    null;');
  passed++;
}

/* Paleta de conexões: 8 cores + "Sem cor"; a variável CSS é a única fonte. */
{
  assert.strictEqual(CONNECTION_COLORS.length, 9);
  assert.deepStrictEqual(CONNECTION_COLORS.map(c => c.key), [
    'amethyst', 'blue', 'cyan', 'esmeralda', 'ambar', 'laranja', 'rosa', 'vermelho', 'none',
  ]);
  assert.strictEqual(connectionColorVar('blue'), 'var(--conn-blue)');
  assert.strictEqual(connectionColorVar('none'), 'var(--conn-none)');
  passed++;
}

/* joinPositions: chave normalizada e CRUD em memória (chaveado por view). */
{
  clearAllJoinPositions();
  assert.strictEqual(joinPositionKey('owner', 'name'), 'OWNER.NAME');
  const key = joinPositionKey('Owner', 'Name');
  const loadedEmpty = loadJoinPositions(key);
  assert.strictEqual(loadedEmpty.size, 0);

  saveJoinPositions(key, new Map([['a', { x: 1, y: 2 }], ['b', { x: 3, y: 4 }]]));
  const loaded = loadJoinPositions(key);
  assert.strictEqual(loaded.size, 2);
  assert.deepStrictEqual(loaded.get('a'), { x: 1, y: 2 });

  /* A cópia devolvida é isolada: mutar não vaza para o cache. */
  loaded.set('a', { x: 99, y: 99 });
  assert.deepStrictEqual(loadJoinPositions(key).get('a'), { x: 1, y: 2 });

  /* Salvar vazio remove a entrada. */
  saveJoinPositions(key, new Map());
  assert.strictEqual(loadJoinPositions(key).size, 0);

  saveJoinPositions(key, new Map([['a', { x: 1, y: 2 }]]));
  clearJoinPositions(key);
  assert.strictEqual(loadJoinPositions(key).size, 0);
  clearAllJoinPositions();
  passed++;
}

/* viewJoinCache: discardLoading remove a chave presa em loading e mantém o
   restante; chave pronta/missing devolve a mesma referência. */
{
  const cache = {
    loading: { loading: true },
    ready: { loading: false, graph: { tables: [] } },
  };
  const next = discardLoading(cache, 'loading');
  assert.ok(!('loading' in next));
  assert.ok('ready' in next);
  assert.deepStrictEqual(next.ready, cache.ready);
  assert.strictEqual(discardLoading(cache, 'ready'), cache);
  assert.strictEqual(discardLoading(cache, 'missing'), cache);
  passed++;
}

console.log(`pure-helpers: ${passed} passed`);
