/** Testes da heurística de pendência de transação (electron/tx-state.ts).
 *  Rodar via: npm run test:tx-state (compila em .tmp/txstate). */
'use strict';
const assert = require('assert');
const { txEffect, nextTxDirty } = require('../../.tmp/txstate/tx-state.js');

/* Contrato: falso-positivo (open onde seria keep) é aceitável; falso-negativo
   (keep onde deveria abrir) NÃO é — perda silenciosa de dados. */

// DML direto abre transação.
assert.strictEqual(txEffect('INSERT INTO t VALUES (1)'), 'open');
assert.strictEqual(txEffect('UPDATE t SET a = 1'), 'open');
assert.strictEqual(txEffect('DELETE FROM t'), 'open');
assert.strictEqual(txEffect('MERGE INTO t USING s ON (1=1) WHEN MATCHED THEN UPDATE SET a=1'), 'open');
assert.strictEqual(txEffect('begin null; end;'), 'open');
assert.strictEqual(txEffect('declare x number; begin null; end;'), 'open');

// Consulta pura mantém (keep).
assert.strictEqual(txEffect('SELECT * FROM emp'), 'keep');
assert.strictEqual(txEffect('select 1 from dual'), 'keep');

// WITH puro (query) mantém.
assert.strictEqual(
  txEffect('WITH t AS (SELECT 1 FROM dual) SELECT * FROM t'),
  'keep',
);

// WITH + DML (23ai) abre transação — regressão: antes era classificado keep.
assert.strictEqual(
  txEffect('WITH t AS (SELECT 1 FROM dual) INSERT INTO x SELECT * FROM t'),
  'open',
);
assert.strictEqual(
  txEffect('WITH t AS (SELECT 1 FROM dual) UPDATE x SET a = 1'),
  'open',
);
assert.strictEqual(
  txEffect('WITH t AS (SELECT 1 FROM dual) DELETE FROM x'),
  'open',
);
assert.strictEqual(
  txEffect('WITH t AS (SELECT 1 FROM dual) MERGE INTO x USING t ON (1=1) WHEN MATCHED THEN UPDATE SET a=1'),
  'open',
);

// EXPLAIN PLAN insere em plan_table: abre transação (antes era keep).
assert.strictEqual(txEffect('EXPLAIN PLAN FOR SELECT * FROM emp'), 'open');

// FOR UPDATE (consulta com lock) abre.
assert.strictEqual(txEffect('select * from emp for update'), 'open');

// DDL e commit/rollback simples encerram.
assert.strictEqual(txEffect('CREATE TABLE t (a number)'), 'close');
assert.strictEqual(txEffect('ALTER TABLE t ADD (a number)'), 'close');
assert.strictEqual(txEffect('DROP TABLE t'), 'close');
assert.strictEqual(txEffect('TRUNCATE TABLE t'), 'close');
assert.strictEqual(txEffect('COMMIT'), 'close');
assert.strictEqual(txEffect('ROLLBACK'), 'close');

// Não mexem na transação aberta.
assert.strictEqual(txEffect('ALTER SESSION SET nls_date_format = \'DD/MM/YYYY\''), 'keep');
assert.strictEqual(txEffect('ROLLBACK TO SAVEPOINT s'), 'keep');
assert.strictEqual(txEffect('SAVEPOINT s'), 'keep');

// Comentários não escondem o verbo nem o FOR UPDATE.
assert.strictEqual(txEffect('-- nada\nSELECT 1 FROM dual'), 'keep');
assert.strictEqual(txEffect('/* c */ INSERT INTO t VALUES (1)'), 'open');
assert.strictEqual(txEffect('SELECT 1 FROM dual -- for update falso\n'), 'keep');

// nextTxDirty: open sobe, close desce, keep preserva.
assert.strictEqual(nextTxDirty(false, 'INSERT INTO t VALUES (1)'), true);
assert.strictEqual(nextTxDirty(true, 'COMMIT'), false);
assert.strictEqual(nextTxDirty(true, 'SELECT 1 FROM dual'), true);
assert.strictEqual(nextTxDirty(false, 'SELECT 1 FROM dual'), false);
assert.strictEqual(nextTxDirty(false, 'WITH t AS (SELECT 1) INSERT INTO x SELECT * FROM t'), true);

console.log('tx-state: ok');
