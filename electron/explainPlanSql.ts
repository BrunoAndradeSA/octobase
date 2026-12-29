/* SQL puro do Explain Plan: gera o STATEMENT_ID, o EXPLAIN PLAN, a leitura
   estruturada da PLAN_TABLE, o texto do DBMS_XPLAN e a limpeza. Sem driver. */
import { cleanStatement } from './sqlText';

export function makeStatementId(now: number = Date.now()): string {
  return `OCTO${Math.trunc(now).toString(36).toUpperCase()}`.slice(0, 30);
}

export function explainStatementSql(statementId: string, statement: string): string {
  if (!statementId) throw new Error('statementId obrigatório para EXPLAIN PLAN.');
  /* Oracle exige literal em SET STATEMENT_ID (bind gera ORA-01780); o id é
     gerado internamente ([A-Z0-9]) e validado para nunca haver injeção. */
  if (!/^[A-Za-z0-9_$#]+$/.test(statementId)) {
    throw new Error('STATEMENT_ID inválido para EXPLAIN PLAN.');
  }
  const clean = cleanStatement(String(statement ?? ''));
  return `EXPLAIN PLAN SET STATEMENT_ID = '${statementId}' FOR ${clean}`;
}

export function planQuerySql(statementId: string): string {
  if (!statementId) throw new Error('statementId obrigatório para ler a PLAN_TABLE.');
  return `SELECT
  ID AS "id",
  PARENT_ID AS "parentId",
  POSITION AS "position",
  DEPTH AS "depth",
  OPERATION AS "operation",
  OPTIONS AS "options",
  OBJECT_OWNER AS "objectOwner",
  OBJECT_NAME AS "objectName",
  OBJECT_TYPE AS "objectType",
  COST AS "cost",
  CARDINALITY AS "cardinality",
  BYTES AS "bytes",
  ACCESS_PREDICATES AS "accessPredicates",
  FILTER_PREDICATES AS "filterPredicates",
  QBLOCK_NAME AS "qblockName"
FROM PLAN_TABLE
WHERE STATEMENT_ID = :1
ORDER BY ID`;
}

export function planTextSql(statementId: string): string {
  if (!statementId) throw new Error('statementId obrigatório para o texto do plano.');
  return `SELECT PLAN_TABLE_OUTPUT AS "line" FROM TABLE(DBMS_XPLAN.DISPLAY('PLAN_TABLE', :1, 'TYPICAL'))`;
}

export function planDeleteSql(statementId: string): string {
  if (!statementId) throw new Error('statementId obrigatório para limpar a PLAN_TABLE.');
  return `DELETE FROM PLAN_TABLE WHERE STATEMENT_ID = :1`;
}

export function friendlyExplainError(
  code: string | number | null,
  message: string,
  readingPlanTable = false,
): string {
  const codeText = String(code ?? '');
  const messageText = String(message ?? '');
  const tableProblem =
    /ORA-02404/i.test(codeText) ||
    /ORA-02404/i.test(messageText) ||
    (/PLAN_TABLE/i.test(messageText) && /does not exist|não existe|inexistente/i.test(messageText)) ||
    /* Falhas na leitura estruturada (coluna canônica ausente ou objeto
       inacessível) são da PLAN_TABLE, não do statement explicado. */
    (readingPlanTable && /ORA-00904|ORA-00942/i.test(`${codeText} ${messageText}`));
  if (tableProblem) {
    return 'PLAN_TABLE ausente, sem acesso ou inválida. Crie/atualize a tabela com o script utlxplan.sql do Oracle e tente novamente.';
  }
  return messageText || 'Falha ao explicar o plano de execução.';
}
