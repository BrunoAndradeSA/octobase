/* Request de página de cursor e erros de fetch: resolve sessão/cursor e
   classifica falhas transitórias (NJS-017/ocupado) vs expiradas. Extraído do
   executionIpc no G1-main e coberto por main-helpers.test.js (M2). */
import { resultCursors, sessionOf } from './oracleSessions';
import {
  RESULT_CURSOR_BUSY,
  RESULT_CURSOR_EXPIRED,
} from './resultCursor';

export type ResultCursorRequest = { sessionId?: unknown; cursorId?: unknown; pageSize?: unknown };

export function cursorRequest(request: ResultCursorRequest) {
  const session = sessionOf(String(request?.sessionId ?? ''));
  const cursorId = String(request?.cursorId ?? '');
  return { session, cursorId, entry: resultCursors.get(cursorId, session.id) };
}

export function cursorFailure(error: unknown): Error {
  const message = String((error as any)?.message ?? error ?? '');
  if (message.startsWith(RESULT_CURSOR_EXPIRED) || message.startsWith(RESULT_CURSOR_BUSY)) {
    return error as Error;
  }
  /* Concorrência no driver não invalida o cursor: pede para tentar de novo. */
  if (/NJS-017/.test(message)) {
    return new Error('O resultado está em uso — tente novamente.');
  }
  return new Error(`${RESULT_CURSOR_EXPIRED} (${message})`);
}

export function isCursorBusy(error: unknown): boolean {
  const message = String((error as any)?.message ?? error ?? '');
  return message.startsWith(RESULT_CURSOR_BUSY) || /NJS-017/.test(message);
}
