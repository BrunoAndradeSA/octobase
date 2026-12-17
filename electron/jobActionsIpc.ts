/* Ações de job do Explorer: habilitar, desabilitar e forçar execução.
   Rodam numa sessão transitória própria (open → ação → commit → close), nunca
   na sessão/transação da aba: DBMS_SCHEDULER e DBMS_JOB confirmam a transação
   corrente implicitamente. Sem senha guardada devolve need-password para o
   renderer reabrir o fluxo via prompt (CONNECTIONS.md §5). */
import { handleIpc } from './ipcRegistry';
import { openTransientSession } from './transientSession';
import { clearExplorerCache } from './explorerService';
import { runJobActionOnConnection } from './explorerJobs';
import type { JobActionRequest, JobActionResult } from './ipcApiTypes';

handleIpc('oracle:jobAction', async (_e, p: JobActionRequest): Promise<JobActionResult> => {
  const connectionId = String(p?.connectionId ?? '');
  if (!connectionId) return { ok: false, error: 'Conexão indefinida para a ação do job.' };

  let opened: Awaited<ReturnType<typeof openTransientSession>>;
  try {
    opened = await openTransientSession(
      connectionId,
      p?.password ? String(p.password) : undefined,
      'job',
    );
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
  if (opened.status === 'need-password') {
    return { ok: false, status: 'need-password', connectionId };
  }
  const conn = opened.conn;
  try {
    const res = await runJobActionOnConnection(conn, {
      name: p?.name,
      kind: p?.kind,
      action: p?.action,
    });
    if (res.ok) clearExplorerCache(connectionId);
    return res;
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  } finally {
    try {
      await conn.close();
    } catch {
      /* já caiu */
    }
  }
});
