/** Testes da decisão de feedback da aba Resultados (módulo puro).
 *  Rodar via: npm run test:statement-feedback. */
'use strict';
const assert = require('node:assert/strict');
const {
  resultSuccessFeedback,
  statementFeedback,
} = require('../../.tmp/statementfeedback/services/statementFeedback.js');

/* PL/SQL bem-sucedido não mostra card na aba Resultados; a saída fica no
   painel e os erros seguem no bloco próprio. */
assert.deepStrictEqual(
  resultSuccessFeedback({
    rowsAffected: 0,
    outcome: { kind: 'plsql', verb: 'EXEC' },
  }),
  { mode: 'none' },
);
assert.deepStrictEqual(
  resultSuccessFeedback({
    rowsAffected: 0,
    outcome: { kind: 'plsql', verb: 'BEGIN' },
  }),
  { mode: 'none' },
);

/* DML/DDL/controle mantêm o card de sucesso com título e dica de transação. */
const dml = resultSuccessFeedback({
  rowsAffected: 2,
  outcome: { kind: 'dml', verb: 'UPDATE', objectName: 'EMP' },
});
assert.strictEqual(dml.mode, 'feedback');
assert.strictEqual(dml.feedback.title, '2 linhas atualizadas em EMP');
assert.strictEqual(dml.feedback.meta, '2 linhas');

const ddl = resultSuccessFeedback({
  outcome: { kind: 'ddl', verb: 'CREATE', objectType: 'TABLE', objectName: 'EMP' },
});
assert.strictEqual(ddl.mode, 'feedback');
assert.strictEqual(ddl.feedback.title, 'Tabela EMP criada');

const control = resultSuccessFeedback({
  outcome: { kind: 'control', verb: 'COMMIT' },
});
assert.strictEqual(control.mode, 'feedback');
assert.strictEqual(control.feedback.title, 'Commit concluído');

/* Sem feedback específico, a aba Resultados usa o card genérico — exceto
   PL/SQL, que jamais cai no fallback de sucesso. */
assert.deepStrictEqual(
  resultSuccessFeedback({ outcome: { kind: 'query', verb: 'SELECT' } }),
  { mode: 'fallback' },
);
assert.deepStrictEqual(resultSuccessFeedback({}), { mode: 'fallback' });

/* O feedback textual compartilhado (Command Window/status bar) continua
   indicando a conclusão do PL/SQL. */
const shared = statementFeedback({
  outcome: { kind: 'plsql', verb: 'EXEC' },
});
assert.strictEqual(shared.title, 'PL/SQL concluído com sucesso');
assert.strictEqual(shared.meta, 'PL/SQL');

console.log('statement-feedback: ok');
