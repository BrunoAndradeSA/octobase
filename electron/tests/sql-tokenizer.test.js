/** Testes do tokenizer Oracle compartilhado (electron/sqlTokenizer.ts).
 *  Rodar via: npm run test:sql-tokenizer (compila em .tmp/sqltokenizer). */
'use strict';
const assert = require('assert');
const { scanSql } = require('../../.tmp/sqltokenizer/sqlTokenizer.js');

const tokens = scanSql(
  'select "A""B", q\'[x;y]\', nq\'{z}\' from t -- comentário ;\n' +
  'where n = 42 and s = \'a;b\' /* bloco ; */',
);
assert.deepStrictEqual(
  tokens.map(token => token.text),
  ['select', '"A""B"', ',', ',', 'from', 't', 'where', 'n', '=', '42', 'and', 's', '='],
);
assert.deepStrictEqual(tokens.map(token => token.kind), [
  'word', 'ident', 'punct', 'punct', 'word', 'word', 'word', 'word', 'punct',
  'number', 'word', 'word', 'punct',
]);
assert.strictEqual(tokens[1].start, 7);
assert.strictEqual(tokens[1].end, 13);

const nested = scanSql('select f(a, (b + 1)), g from dual');
assert.deepStrictEqual(
  nested.filter(token => token.text === '(' || token.text === ')').map(token => [token.text, token.depth]),
  [['(', 0], ['(', 1], [')', 1], [')', 0]],
);

const quotes = scanSql('select q\'[a\'\'b]\', "x""y" from dual');
assert.deepStrictEqual(quotes.map(token => token.text), ['select', ',', '"x""y"', 'from', 'dual']);

const empty = scanSql('  -- só comentário\n /* e bloco */ ');
assert.deepStrictEqual(empty, []);

console.log('sql-tokenizer: ok');
