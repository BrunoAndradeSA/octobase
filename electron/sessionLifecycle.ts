/* Ciclo de vida de sessões de execução: remove registries, cursores, LOBs,
   planos e metadata da conexão antes de fechar. Extraído do main.ts no G1. */
import {
  blobFileRegistry,
  editRegistry,
  resultCursors,
  sessions,
  sessionsForConnection,
  withSessionOp,
  type OracleSession,
} from './oracleSessions';
import { lobRegistry } from './lobRegistry';
import { clearExplorerCache, closeMetadataSession } from './explorerService';

export async function closeSession(s: OracleSession): Promise<void> {
  sessions.delete(s.id);
  /* Cursores de resultado da aba: sem isso, fechar a aba deixaria o cursor
     aberto no servidor até o processo encerrar. */
  await resultCursors.closeSession(s.id);
  lobRegistry.dropSession(s.id);
  editRegistry.dropSession(s.id);
  blobFileRegistry.dropSession(s.id);
  /* Última aba da conexão: o cache de metadados não sobrevive à reconexão.
     Direct logon não tem connectionId; a chave usa o id da sessão. */
  if (s.connectionId) {
    if (sessionsForConnection(s.connectionId).length === 0) {
      clearExplorerCache(s.connectionId);
      /* Não bloqueia o fechamento da aba esperando o socket da metadata; o
         shutdown e as ações explícitas de conexão aguardam o close. */
      void closeMetadataSession(s.connectionId);
    }
  } else {
    clearExplorerCache(s.id);
  }
  try {
    await s.conn.close();
  } catch {
    /* conexão já caiu: a sessão continua removida do registry */
  }
}

export async function closeSessions(list: OracleSession[]): Promise<void> {
  /* Falha de uma sessão não pode impedir o fechamento das demais (PRD-006).
     Cada sessão entra na própria fila para um post em voo terminar antes do
     close (o Oracle faria rollback implícito do mesmo jeito). */
  await Promise.allSettled(
    list.map(session => withSessionOp(session, () => closeSession(session))),
  );
}
