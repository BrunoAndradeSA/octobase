/* IPC de objetos inválidos do schema do usuário (decisão local §2.6).
   A listagem usa a sessão da aba (SELECT não commita). A compilação — individual
   ou todos — abre uma sessão transitória própria com a conexão salva: DDL nunca
   roda na sessão/transação da aba. Sem senha guardada devolve need-password. */
import { handleIpc } from './ipcRegistry';
import * as connStore from './connections-store';
import { sessionOf } from './oracleSessions';
import { openTransientSession } from './transientSession';
import { oracleMessage } from './sessionErrors';
import { connectionFingerprint } from './sessionText';
import {
  compileAllInvalidObjects,
  compileInvalidObject,
  listInvalidObjects,
} from './invalidObjects';

type CompileTarget =
  | { ok: true; connectionId: string; owner: string }
  | { ok: false; error: string };

/** Valida a sessão viva e a conexão salva (fingerprint) antes da transitória. */
function resolveCompileTarget(sessionId: string): CompileTarget {
  const live = sessionOf(sessionId);
  if (!live.connectionId) {
    return { ok: false, error: 'A aba não está ligada a uma conexão salva.' };
  }
  const saved = connStore.get(live.connectionId);
  if (!saved) {
    return { ok: false, error: 'Conexão salva não encontrada para a compilação.' };
  }
  if (
    live.connectionFingerprint &&
    connectionFingerprint(saved.user, saved.connectString) !== live.connectionFingerprint
  ) {
    return {
      ok: false,
      error:
        'A conexão salva foi alterada depois que esta aba abriu. Feche e abra a aba novamente antes de compilar.',
    };
  }
  return { ok: true, connectionId: live.connectionId, owner: live.schema };
}

handleIpc('invalid-objects:list', async (_e, p: { sessionId: string }) => {
  try {
    const session = sessionOf(p?.sessionId);
    const objects = await listInvalidObjects(session.conn, session.schema);
    return { ok: true, objects, fetchedAt: new Date().toISOString() };
  } catch (error) {
    return {
      ok: false,
      error: oracleMessage(error) || 'Falha ao consultar os objetos inválidos.',
    };
  }
});

handleIpc('invalid-objects:compileAll', async (_e, p: { sessionId: string; password?: string }) => {
  try {
    const target = resolveCompileTarget(p?.sessionId);
    if (!target.ok) return { ok: false, error: target.error };
    const opened = await openTransientSession(target.connectionId, p?.password);
    if (opened.status === 'need-password') {
      return { ok: false, status: 'need-password', connectionId: target.connectionId };
    }
    const conn = opened.conn;
    try {
      const result = await compileAllInvalidObjects(conn, target.owner);
      return {
        ok: true,
        compiled: result.compiled,
        remaining: result.remaining,
        failures: result.failures,
      };
    } finally {
      try {
        await conn.close();
      } catch {
        /* transitória já caiu */
      }
    }
  } catch (error) {
    return {
      ok: false,
      error: oracleMessage(error) || 'Falha ao compilar os objetos inválidos.',
    };
  }
});

handleIpc(
  'invalid-objects:compile',
  async (
    _e,
    p: { sessionId: string; name: string; type: string; password?: string },
  ) => {
    try {
      const target = resolveCompileTarget(p?.sessionId);
      if (!target.ok) {
        return { ok: false, executed: false, errors: [], error: target.error };
      }
      const name = String(p?.name ?? '').trim();
      const type = String(p?.type ?? '').trim();
      if (!name || !type) {
        return {
          ok: false,
          executed: false,
          errors: [],
          error: 'Objeto inválido para compilação.',
        };
      }
      const opened = await openTransientSession(target.connectionId, p?.password);
      if (opened.status === 'need-password') {
        return { ok: false, status: 'need-password', connectionId: target.connectionId };
      }
      const conn = opened.conn;
      try {
        return await compileInvalidObject(conn, { owner: target.owner, name, type });
      } finally {
        try {
          await conn.close();
        } catch {
          /* transitória já caiu */
        }
      }
    } catch (error) {
      return {
        ok: false,
        executed: false,
        errors: [],
        error: oracleMessage(error) || 'Falha ao compilar o objeto.',
      };
    }
  },
);
