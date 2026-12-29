/* Handler IPC do plano de execução (EXPLAIN PLAN): roda na fila da sessão da
   aba, lê a PLAN_TABLE estruturada, busca o texto do DBMS_XPLAN (best-effort),
   limpa as linhas do STATEMENT_ID no finally e mantém txDirty (EXPLAIN grava
   na PLAN_TABLE e abre transação — nunca faz commit implícito). */
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import {
  editRegistry,
  resultCursors,
  sessionOf,
  withSessionOp,
  type OracleSession,
} from './oracleSessions';
import { lobRegistry } from './lobRegistry';
import { nextTxDirty } from './tx-state';
import { cleanStatement, isCommentOnly, isPlsql } from './sqlText';
import type { ExplainPlanResponse, ExplainPlanRow } from './ipcApiTypes';
import {
  explainStatementSql,
  friendlyExplainError,
  makeStatementId,
  planDeleteSql,
  planQuerySql,
  planTextSql,
} from './explainPlanSql';

function nullableText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value);
  return text.length ? text : null;
}

function numeric(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeRow(raw: any, index: number): ExplainPlanRow {
  const pick = (camel: string, upper: string) => raw?.[camel] ?? raw?.[upper];
  const id = numeric(pick('id', 'ID')) ?? index;
  return {
    id,
    parentId: numeric(pick('parentId', 'PARENT_ID')),
    position: numeric(pick('position', 'POSITION')) ?? 0,
    depth: numeric(pick('depth', 'DEPTH')) ?? 0,
    operation: String(pick('operation', 'OPERATION') ?? '').trim() || 'OPERAÇÃO',
    options: nullableText(pick('options', 'OPTIONS')),
    objectOwner: nullableText(pick('objectOwner', 'OBJECT_OWNER')),
    objectName: nullableText(pick('objectName', 'OBJECT_NAME')),
    objectType: nullableText(pick('objectType', 'OBJECT_TYPE')),
    cost: numeric(pick('cost', 'COST')),
    cardinality: numeric(pick('cardinality', 'CARDINALITY')),
    bytes: numeric(pick('bytes', 'BYTES')),
    accessPredicates: nullableText(pick('accessPredicates', 'ACCESS_PREDICATES')),
    filterPredicates: nullableText(pick('filterPredicates', 'FILTER_PREDICATES')),
    qblockName: nullableText(pick('qblockName', 'QBLOCK_NAME')),
  };
}

function oracleErrorCode(error: any): string {
  const num = error?.errorNum;
  return String(error?.code ?? (num != null ? `ORA-${String(num).padStart(5, '0')}` : 'E_EXPLAIN'));
}

export async function explainPlan(
  session: OracleSession,
  statement: string,
): Promise<ExplainPlanResponse> {
  const raw = String(statement ?? '').trim();
  const clean = cleanStatement(raw);
  if (!raw || !clean || isCommentOnly(clean)) {
    return {
      ok: false,
      code: 'E_EMPTY',
      message: 'Nenhum statement para explicar.',
      pendingTx: session.txDirty,
    };
  }
  if (isPlsql(clean)) {
    return {
      ok: false,
      code: 'E_PLSQL',
      message: 'EXPLAIN PLAN não explica blocos PL/SQL — use Ctrl+Enter para executar.',
      pendingTx: session.txDirty,
    };
  }
  const warnings: string[] = [];
  let statementId = '';
  let explained = false;
  try {
    statementId = makeStatementId();
    const explainSql = explainStatementSql(statementId, clean);
    await session.conn.execute(explainSql, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      autoCommit: false,
    });
    explained = true;
    session.txDirty = nextTxDirty(session.txDirty, explainSql);

    let result: any;
    try {
      result = await session.conn.execute(planQuerySql(statementId), [statementId], {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      });
    } catch (error: any) {
      const code = oracleErrorCode(error);
      return {
        ok: false,
        code,
        message: friendlyExplainError(code, String(error?.message ?? error), true),
        pendingTx: session.txDirty,
      };
    }
    const rows = ((result.rows as any[]) ?? []).map((rawRow, index) => normalizeRow(rawRow, index));

    let text: string | null = null;
    try {
      const textResult = await session.conn.execute(planTextSql(statementId), [statementId], {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      });
      const lines = ((textResult.rows as any[]) ?? []).map(row => {
        const value = row?.line ?? row?.LINE ?? row?.PLAN_TABLE_OUTPUT ?? Object.values(row ?? {})[0];
        return String(value ?? '');
      });
      const joined = lines.join('\n').trimEnd();
      text = joined || null;
    } catch (error: any) {
      warnings.push(`Texto do plano indisponível: ${String(error?.message ?? error)}`);
    }

    return { ok: true, rows, text, warnings, pendingTx: session.txDirty };
  } catch (error: any) {
    const code = oracleErrorCode(error);
    return {
      ok: false,
      code,
      message: friendlyExplainError(code, String(error?.message ?? error)),
      pendingTx: session.txDirty,
    };
  } finally {
    if (explained && statementId) {
      try {
        await session.conn.execute(planDeleteSql(statementId), [statementId], {
          outFormat: oracledb.OUT_FORMAT_OBJECT,
          autoCommit: false,
        });
      } catch (error: any) {
        warnings.push(`Não foi possível limpar a PLAN_TABLE: ${String(error?.message ?? error)}`);
      }
    }
  }
}

export async function explainPlanForSession(
  sessionId: string,
  statement: string,
): Promise<ExplainPlanResponse> {
  try {
    const session = sessionOf(sessionId);
    return await withSessionOp(session, async () => {
      /* Explicar substitui as abas de resultado da SQL Window: tokens de
         cursor/LOB/edição da execução anterior deixam de valer. */
      await resultCursors.closeSession(session.id);
      lobRegistry.dropSession(session.id);
      editRegistry.dropSession(session.id);
      return explainPlan(session, statement);
    });
  } catch (error: any) {
    return {
      ok: false,
      code: 'E_SESSION',
      message: String(error?.message ?? error),
    };
  }
}

handleIpc('oracle:explainPlan', async (_e, p: { sessionId: string; statement: string }) =>
  explainPlanForSession(p?.sessionId, p?.statement),
);
