/** Testes do classificador de statements (WITH...DML do 23ai, etc.).
 *  Rodar via: npm run test:statement-outcome. */
'use strict';
const assert = require('assert');
const { statementOutcome } = require('../../.tmp/outcome/statement-outcome.js');

const cases = [
  ['WITH só consulta continua query', 'WITH cte AS (SELECT 1 x FROM dual) SELECT * FROM cte', 'query', 'WITH'],
  ['WITH + UPDATE é dml', 'WITH cte AS (SELECT 1 x FROM dual) UPDATE emp SET sal = 1 WHERE id IN (SELECT x FROM cte)', 'dml', 'UPDATE', 'EMP'],
  ['WITH + INSERT é dml', 'WITH cte AS (SELECT 1 x FROM dual) INSERT INTO emp (id) SELECT x FROM cte', 'dml', 'INSERT', 'EMP'],
  ['WITH + DELETE é dml', 'WITH cte AS (SELECT 1 x FROM dual) DELETE FROM emp WHERE id IN (SELECT x FROM cte)', 'dml', 'DELETE', 'EMP'],
  ['WITH + MERGE é dml', 'WITH cte AS (SELECT 1 x FROM dual) MERGE INTO emp e USING cte c ON (e.id = c.x) WHEN MATCHED THEN UPDATE SET e.id = c.x', 'dml', 'MERGE', 'EMP'],
  ['WITH FUNCTION não vira dml', 'WITH FUNCTION f RETURN NUMBER IS BEGIN RETURN 1; END; SELECT f FROM dual', 'query', 'WITH'],
  ['DML comum preserva alvo', 'UPDATE emp SET sal = 1', 'dml', 'UPDATE', 'EMP'],
  ['DESC é o comando SQL*Plus de descrição', 'DESC pedido', 'query', 'DESCRIBE', 'PEDIDO'],
  ['DESCRIBE com owner usa o objeto', 'DESCRIBE scott.emp', 'query', 'DESCRIBE', 'EMP'],
];

for (const [name, sql, kind, verb, objectName] of cases) {
  const result = statementOutcome(sql);
  assert.strictEqual(result.kind, kind, `${name}: kind`);
  assert.strictEqual(result.verb, verb, `${name}: verb`);
  if (objectName !== undefined) assert.strictEqual(result.objectName, objectName, `${name}: alvo`);
}
console.log(`statement-outcome: ${cases.length} passed`);
