/** Testes de `electron/numberFetchers.ts` — fetchers que forçam tipos numéricos
 *  a viajar como VARCHAR (STRING) para preservar os 38 dígitos do NUMBER.
 *  O módulo só depende de `fkMeta.isNumericDbType` e da constante
 *  `oracledb.STRING` (mesma dependência já usada por `test:main-helpers`).
 *  Rodar via: npm run test:number-fetchers (compila em .tmp/numberfetchers). */
'use strict';
const assert = require('node:assert/strict');

const {
  allNumberTextFetcher,
  numberTextFetcher,
  combineFetchTypeHandlers,
} = require('../../.tmp/numberfetchers/electron/numberFetchers.js');

const numberMeta = { dbType: { name: 'NUMBER' } };
const varcharMeta = { dbType: { name: 'VARCHAR2' } };
const doubleMeta = { dbType: { columnTypeName: 'BINARY_DOUBLE' } };

let passed = 0;

/* allNumberTextFetcher: numérico → { type }, não numérico → undefined. */
{
  const num = allNumberTextFetcher(numberMeta);
  /* oracledb.STRING é o descritor DB_TYPE_VARCHAR ({ num: 2001, ... }). */
  assert.ok(num && num.type !== undefined, 'NUMBER deveria virar STRING');
  assert.strictEqual(allNumberTextFetcher(varcharMeta), undefined);
  assert.strictEqual(allNumberTextFetcher({}), undefined);
  assert.strictEqual(allNumberTextFetcher(doubleMeta).type, num.type);
  passed++;
}

/* numberTextFetcher: só colunas da lista e numéricas; lista vazia → undefined. */
{
  const fetcher = numberTextFetcher(['SALARY', 'id']);
  assert.ok(fetcher);
  assert.ok(fetcher({ dbType: { name: 'NUMBER' }, name: 'SALARY' }));
  assert.ok(fetcher({ dbType: { name: 'NUMBER' }, name: 'salary' }), 'caixa da coluna não importa');
  assert.strictEqual(fetcher({ dbType: { name: 'NUMBER' }, name: 'OTHER' }), undefined);
  assert.strictEqual(fetcher({ dbType: { name: 'VARCHAR2' }, name: 'SALARY' }), undefined);
  assert.strictEqual(numberTextFetcher([]), undefined);
  passed++;
}

/* combineFetchTypeHandlers: primeiro handler que devolve algo vence. */
{
  const a = () => undefined;
  const b = () => ({ type: 999 });
  const c = () => ({ type: 888 });
  assert.deepStrictEqual(combineFetchTypeHandlers(a, b, c)({}), { type: 999 });
  assert.deepStrictEqual(combineFetchTypeHandlers(a)({}), undefined);
  assert.strictEqual(combineFetchTypeHandlers(), undefined);
  assert.strictEqual(combineFetchTypeHandlers(undefined, undefined), undefined);
  passed++;
}

console.log(`number-fetchers: ${passed} passed`);
