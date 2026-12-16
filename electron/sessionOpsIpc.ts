/* IPC de operações de sessão: commit/rollback, listagem e Kill de sessões
   ativas do banco. Extraído do main.ts no G1. */
import { handleIpc } from './ipcRegistry';
import * as connStore from './connections-store';
import { killUserSession, listActiveSessions } from './sessionBrowser';
import { openDebugConnection } from './connectionRuntime';
import {
  connectionFingerprint,
  editRegistry,
  identifyOracleSession,
  resultCursors,
  sessionOf,
  withSessionOp,
} from './oracleSessions';
import { readDatabaseIdentity, readOracleSessionIdentity } from './sessionIdentity';

handleIpc('oracle:commit', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  return withSessionOp(session, async () => {
    await session.conn.commit();
    session.txDirty = false;
    /* O COMMIT libera os row locks: cursores de FOR UPDATE e planos de edição
       deixam de valer. Tokens de LOB continuam válidos para leitura. */
    await resultCursors.closeSession(session.id);
    editRegistry.expireSession(session.id);
    return true;
  });
});

handleIpc('oracle:rollback', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  return withSessionOp(session, async () => {
    await session.conn.rollback();
    session.txDirty = false;
    await resultCursors.closeSession(session.id);
    editRegistry.expireSession(session.id);
    return true;
  });
});

/* Conexões ativas (decisão local §7.20). A listagem usa a sessão da aba; o Kill
   abre uma transitória com a senha salva para não executar ALTER SYSTEM na
   transação da aba. A sessão atual é protegida aqui, não só na UI. */
function oracleMessage(error: unknown): string {
  return String((error as any)?.message ?? error ?? '').split('\n')[0];
}

function sessionKillError(error: unknown): { ok: false; code: string; error: string } {
  const message = oracleMessage(error);
  if (/ORA-01031/.test(message)) {
    return {
      ok: false,
      code: 'E_PRIVILEGE',
      error:
        'Privilégio insuficiente para encerrar sessões. Use SYSDBA ou conceda ALTER SYSTEM ao usuário SYSOPER.',
    };
  }
  if (/ORA-00030/.test(message)) {
    return {
      ok: false,
      code: 'E_NO_SESSION',
      error: 'A sessão não existe mais — ela pode ter sido encerrada por outro cliente.',
    };
  }
  if (/ORA-00031/.test(message)) {
    return {
      ok: false,
      code: 'E_KILL_PENDING',
      error: 'A sessão já está marcada para encerramento; aguarde o Oracle concluir.',
    };
  }
  return { ok: false, code: 'E_KILL', error: message || 'Falha ao encerrar a sessão.' };
}

handleIpc('sessions:list', async (_e, p: { sessionId: string }) => {
  try {
    const session = sessionOf(p?.sessionId);
    const rows = await listActiveSessions(session.conn);
    return { ok: true, sessions: rows, fetchedAt: new Date().toISOString() };
  } catch (error) {
    const message = oracleMessage(error);
    return {
      ok: false,
      code: 'E_LIST',
      error: /ORA-00942|ORA-01031/.test(message)
        ? 'Sem permissão para consultar V$SESSION. SYSOPER padrão não tem esse acesso: use SYSDBA ou conceda SELECT ON V_$SESSION e ALTER SYSTEM ao usuário.'
        : message || 'Falha ao consultar as conexões ativas.',
    };
  }
});

handleIpc(
  'sessions:kill',
  async (
    _e,
    p: { sessionId: string; sid: number; serial: number },
  ) => {
    const sid = Number(p?.sid);
    const serial = Number(p?.serial);
    if (!Number.isSafeInteger(sid) || sid <= 0 || !Number.isSafeInteger(serial) || serial <= 0) {
      return { ok: false, code: 'E_INVALID_TARGET', error: 'SID/serial inválidos.' };
    }
    try {
      const live = sessionOf(p?.sessionId);
      const current = await readOracleSessionIdentity(live.conn);
      if (current.sid == null || current.serial == null) {
        return {
          ok: false,
          code: 'E_SELF_CHECK',
          error:
            'Não foi possível confirmar a sessão atual; o Kill foi bloqueado por segurança.',
        };
      }
      if (current.sid === sid && current.serial === serial) {
        return {
          ok: false,
          code: 'E_KILL_SELF',
          error: 'A sessão atual não pode ser encerrada por este modal.',
        };
      }
      if (!live.connectionId) {
        return {
          ok: false,
          code: 'E_NO_CONNECTION',
          error: 'A aba não está ligada a uma conexão salva.',
        };
      }
      const saved = connStore.get(live.connectionId);
      if (!saved) {
        return {
          ok: false,
          code: 'E_NO_CONNECTION',
          error: 'Conexão salva não encontrada para abrir a sessão de Kill.',
        };
      }
      if (
        live.connectionFingerprint &&
        connectionFingerprint(saved.user, saved.connectString) !== live.connectionFingerprint
      ) {
        return {
          ok: false,
          code: 'E_CONNECTION_CHANGED',
          error:
            'A conexão salva foi alterada/corrigida depois que esta aba abriu. Feche e abra a aba novamente antes de matar sessões.',
        };
      }
      const opened = await openDebugConnection(live.connectionId, undefined, {
        callTimeout: 15000,
        /* Privilégio da sessão viva: editar a conexão salva não rebaixa a aba. */
        privilege: live.privilege,
      });
      if (opened.status === 'need-password') {
        return {
          ok: false,
          code: 'E_NEED_PASSWORD',
          error:
            'A senha da conexão não está guardada; salve a senha para encerrar sessões.',
        };
      }
      if (opened.status === 'not-found') {
        return {
          ok: false,
          code: 'E_NO_CONNECTION',
          error: 'Conexão não encontrada para abrir a sessão de Kill.',
        };
      }
      try {
        /* Defesa extra: o Alvo pode ter sido editado entre a abertura da aba e o
           Kill, mas a conexão salva ainda resolve o mesmo fingerprint. DBID +
           CON_NAME garantem que o ALTER roda no mesmo banco/PDB da lista. */
        const liveDb = await readDatabaseIdentity(live.conn);
        const killDb = await readDatabaseIdentity(opened.conn);
        if (
          !liveDb.dbid ||
          !killDb.dbid ||
          liveDb.dbid !== killDb.dbid ||
          liveDb.conName !== killDb.conName
        ) {
          return {
            ok: false,
            code: 'E_CONNECTION_CHANGED',
            error:
              'A conexão de Kill não aponta para o mesmo banco/container da sessão da aba. Kill bloqueado por segurança.',
          };
        }
        await identifyOracleSession(opened.conn, {
          kind: 'sessions',
          connectionName: opened.name,
        });
        const result = await killUserSession(opened.conn, sid, serial);
        if (!result.ok) return result;
        return {
          ok: true,
          message: `Sessão ${sid},${serial} encerrada.`,
          clientIdentifier: result.clientIdentifier,
          clientInfo: result.clientInfo,
        };
      } finally {
        try {
          await opened.conn.close();
        } catch {
          /* transitória já caiu */
        }
      }
    } catch (error) {
      return sessionKillError(error);
    }
  },
);
