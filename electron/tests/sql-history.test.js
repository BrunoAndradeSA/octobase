/** Histórico/Recall do SQL Window (M10b).
 *  Rodar via: npm run test:sql-history. */
'use strict';
const assert = require('assert');
const {
  addSqlHistory,
  normalizeSqlHistory,
  SQL_HISTORY_CAP,
} = require('../../.tmp/sqlhistory/services/sqlHistory.js');

let history = [];
history = addSqlHistory(history, { sql: 'select 1 from dual', at: 1, connectionName: 'A' });
history = addSqlHistory(history, { sql: 'select 1 from dual', at: 2, connectionName: 'A' });
assert.strictEqual(history.length, 1, 'duplicata não entra');
assert.strictEqual(history[0].at, 2, 'duplicata atualiza o timestamp');

history = addSqlHistory(history, {
  sql: "create user x identified by 'segredo'",
  at: 3,
  connectionName: 'A',
});
assert.strictEqual(history.length, 1, 'senha em IDENTIFIED BY não entra no recall');

history = addSqlHistory(history, { sql: '  ', at: 4, connectionName: 'A' });
assert.strictEqual(history.length, 1, 'vazio não entra');

for (let i = 0; i < SQL_HISTORY_CAP + 5; i++) {
  history = addSqlHistory(history, { sql: `select ${i} from dual`, at: 10 + i, connectionName: 'A' });
}
assert.strictEqual(history.length, SQL_HISTORY_CAP, 'cap respeitado');
assert.strictEqual(history[0].sql, `select ${SQL_HISTORY_CAP + 4} from dual`, 'mais recente primeiro');

assert.deepStrictEqual(normalizeSqlHistory(null), []);
assert.deepStrictEqual(
  normalizeSqlHistory([{ sql: 'select 1 from dual', at: 1 }, { sql: 2 }]),
  [{ sql: 'select 1 from dual', at: 1, connectionName: '' }],
);
console.log('sql-history: ok');
