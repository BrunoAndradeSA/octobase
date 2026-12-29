/** SQL puro do Explain Plan (electron/explainPlanSql.ts).
 *  Rodar via: npm run test:explain-plan-sql. */
'use strict';
const assert = require('assert');
const {
  makeStatementId,
  explainStatementSql,
  planQuerySql,
  planTextSql,
  planDeleteSql,
  friendlyExplainError,
} = require('../../.tmp/explainplansql/explainPlanSql.js');

const idA = makeStatementId(1700000000000);
const idB = makeStatementId(1700000000001);
assert.ok(idA.startsWith('OCTO'));
assert.ok(idA.length <= 30);
assert.notStrictEqual(idA, idB);
assert.match(idA, /^[A-Z0-9]+$/);

const explain = explainStatementSql('OCTO1', '  select * from emp where rownum <= 10 ;  ');
assert.ok(explain.startsWith("EXPLAIN PLAN SET STATEMENT_ID = 'OCTO1' FOR "));
assert.ok(explain.endsWith('select * from emp where rownum <= 10'));
assert.ok(!explain.endsWith(';'));
assert.throws(
  () => explainStatementSql("x'; drop table emp; --", 'select 1 from dual'),
  /STATEMENT_ID inválido/,
);

const query = planQuerySql('OCTO1');
for (const alias of [
  '"id"',
  '"parentId"',
  '"position"',
  '"depth"',
  '"operation"',
  '"options"',
  '"objectOwner"',
  '"objectName"',
  '"objectType"',
  '"cost"',
  '"cardinality"',
  '"bytes"',
  '"accessPredicates"',
  '"filterPredicates"',
  '"qblockName"',
]) {
  assert.ok(query.includes(alias), `alias ausente: ${alias}`);
}
assert.ok(/FROM PLAN_TABLE/i.test(query));
assert.ok(/STATEMENT_ID = :1/i.test(query));
assert.ok(/ORDER BY ID/i.test(query));

const text = planTextSql('OCTO1');
assert.ok(/DBMS_XPLAN\.DISPLAY\('PLAN_TABLE', :1, 'TYPICAL'\)/i.test(text));

const del = planDeleteSql('OCTO1');
assert.ok(/DELETE FROM PLAN_TABLE WHERE STATEMENT_ID = :1/i.test(del));

const friendly = friendlyExplainError('ORA-02404', 'table or view does not exist');
assert.ok(/PLAN_TABLE/.test(friendly));
assert.ok(/utlxplan\.sql/.test(friendly));
assert.strictEqual(friendlyExplainError('ORA-00942', 'erro original'), 'erro original');

/* Falha ao ler a PLAN_TABLE (coluna canônica ausente em tabela antiga ou
   objeto inacessível) também vira orientação de utlxplan.sql; o ORA-00942 do
   statement explicado continua cru. */
const friendlyRead = friendlyExplainError('ORA-00904', '"QBLOCK_NAME": invalid identifier', true);
assert.ok(/PLAN_TABLE/.test(friendlyRead));
assert.ok(/utlxplan\.sql/.test(friendlyRead));
const friendlyRead942 = friendlyExplainError(
  'ORA-00942',
  'ORA-00942: table or view does not exist',
  true,
);
assert.ok(/PLAN_TABLE/.test(friendlyRead942));
assert.ok(/utlxplan\.sql/.test(friendlyRead942));
assert.strictEqual(
  friendlyExplainError('ORA-00942', 'ORA-00942: table or view does not exist'),
  'ORA-00942: table or view does not exist',
);

console.log('explain-plan-sql: ok');
