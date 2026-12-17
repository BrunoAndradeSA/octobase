/* Ações de job do Explorer: habilitar, desabilitar e forçar execução.
   Rodam na sessão da aba ativa (os jobs pertencem ao usuário do schema) e
   são autônomas no Oracle — o commit interno não toca a transação da aba.
   O cache do Explorer é invalidado para o status recarregado refletir a ação. */
import { handleIpc } from './ipcRegistry';
import { sessionOf, withSessionOp } from './oracleSessions';
import { clearExplorerCache } from './explorerService';
import { jobActionPlSql } from './explorerJobs';
import type { JobActionRequest, JobActionResult } from './ipcApiTypes';

handleIpc('oracle:jobAction', async (_e, p: JobActionRequest): Promise<JobActionResult> => {
  const session = sessionOf(p?.sessionId);
  const name = String(p?.name ?? '').trim();
  const kind = p?.kind;
  const action = p?.action;
  if (!name) return { ok: false, error: 'Nome do job é obrigatório.' };
  if (kind !== 'scheduler' && kind !== 'legacy') {
    return { ok: false, error: `Tipo de job inválido: "${String(kind)}".` };
  }
  if (action !== 'enable' && action !== 'disable' && action !== 'run') {
    return { ok: false, error: `Ação de job inválida: "${String(action)}".` };
  }

  let binds: Record<string, string | number>;
  if (kind === 'legacy') {
    if (!/^\d+$/.test(name)) {
      return { ok: false, error: `Job legado inválido: "${name}".` };
    }
    binds = { job: Number(name) };
  } else {
    binds = { name };
  }

  try {
    await withSessionOp(session, async () => {
      await session.conn.execute(jobActionPlSql(kind, action), binds);
    });
    clearExplorerCache(session.connectionId ?? null);
    return { ok: true, action };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e ?? 'falha desconhecida') };
  }
});
