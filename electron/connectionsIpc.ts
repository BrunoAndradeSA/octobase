/* IPC de conexões salvas, organização (pastas/layout/import/export), abertura,
   teste e alias TNS. Extraído do main.ts no G1. */
import { app, dialog } from 'electron';
import type { OpenDialogOptions, SaveDialogOptions } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import { dialogWindow } from './ipcUi';
import * as connStore from './connections-store';
import { oracleClientIssue } from './connectionRuntime';
import {
  connectionFingerprint,
  identifyOracleSession,
  nextSessionId,
  prepareConnectionTarget,
  privValue,
  sessions,
  sessionsForConnection,
  type OracleSession,
} from './oracleSessions';
import { closeSessions } from './sessionLifecycle';
import { closeDebugForConnection, debugRegistry } from './debug/debugMain';
import {
  closeMetadataSession,
  ensureMetadataSession,
  metadataCooldown,
  metadataFallbackLogged,
  metadataSessions,
} from './explorerService';
import { targetInputFromDraft } from './targetDraft';
import { driverConnectOptions } from './connectionOptions';
import { listTnsAliases, readTnsnamesFile } from './tnsnames';

// ---- Conexões salvas (CONNECTIONS.md §3) ----
// O renderer nunca vê senha guardada: credenciais são resolvidas aqui.

handleIpc('connections:list', () => connStore.list());

handleIpc('connections:save', (_e, draft: connStore.SaveDraft) => {
  const saved = connStore.save(draft);
  /* Conexão editada: libera o cooldown e descarta metadata de alvo diferente. */
  metadataCooldown.delete(saved.id);
  metadataFallbackLogged.delete(saved.id);
  const meta = metadataSessions.get(saved.id);
  if (meta) {
    const fingerprint = connectionFingerprint(saved.user, saved.connectString);
    if (meta.fingerprint !== fingerprint) void closeMetadataSession(saved.id);
  }
  return saved;
});

handleIpc('connections:duplicate', (_e, id: string) => connStore.duplicate(id));

handleIpc('connections:delete', async (_e, id: string, opts?: { force?: boolean }) => {
  // Excluir uma conexão fecha TODAS as abas de execução abertas para ela.
  const open = sessionsForConnection(id);
  const debugCount = debugRegistry.listByConnection(id).length;
  if (open.some(s => s.txDirty) && !opts?.force) return { status: 'pending-tx', debugCount };
  const debugClose = await closeDebugForConnection(id);
  if (debugClose.failed) {
    return {
      status: 'debug-abort-failed',
      debugCount,
      debugAbortFailed: debugClose.failed,
    };
  }
  await closeSessions(open);
  await closeMetadataSession(id);
  const removed = connStore.remove(id);
  return {
    status: removed ? 'deleted' : 'not-found',
    debugCount,
    ...(debugClose.failed ? { debugAbortFailed: debugClose.failed } : {}),
  };
});

/** Fecha todas as sessões de uma conexão salva (ação "Desconectar" da árvore). */
handleIpc('connections:closeSessions', async (_e, connectionId: string, opts?: { force?: boolean }) => {
  const open = sessionsForConnection(connectionId);
  const debugCount = debugRegistry.listByConnection(connectionId).length;
  if (open.some(s => s.txDirty) && !opts?.force) return { status: 'pending-tx', count: open.length, debugCount };
  const debugClose = await closeDebugForConnection(connectionId);
  if (debugClose.failed) {
    return {
      status: 'debug-abort-failed',
      count: open.length,
      debugCount,
      debugAbortFailed: debugClose.failed,
    };
  }
  await closeSessions(open);
  await closeMetadataSession(connectionId);
  return {
    status: 'closed',
    count: open.length,
    debugCount,
    ...(debugClose.failed ? { debugAbortFailed: debugClose.failed } : {}),
  };
});

// ---- Organização: pastas, layout, import/export (CONNECTIONS.md §4 e §9) ----

handleIpc('connections:layout', (_e, p: connStore.LayoutPatch) => connStore.applyLayout(p));

handleIpc('folders:save', (_e, patch: connStore.FolderPatch) => connStore.folderSave(patch));

handleIpc('folders:delete', (_e, id: string) => connStore.folderDelete(id));

handleIpc('connections:exportFile', async () => {
  const data = connStore.exportData();
  let dir = '';
  try { dir = app.getPath('downloads'); } catch {}
  if (!dir) dir = app.getPath('home');
  const stamp = new Date().toISOString().slice(0, 10);
  const opts: SaveDialogOptions = {
    title: 'Exportar conexões',
    defaultPath: path.join(dir, `octobase-conexoes-${stamp}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  };
  const win = dialogWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return { canceled: true };
  fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2), 'utf8');
  return { canceled: false, path: r.filePath, count: data.connections.length };
});

handleIpc('connections:importFile', async () => {
  const opts: OpenDialogOptions = {
    title: 'Importar conexões',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }],
  };
  const win = dialogWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (r.canceled || !r.filePaths?.length) return { canceled: true };
  const file = r.filePaths[0];
  /* Leitura assíncrona + teto: um JSON gigante não pode congelar o main nem
     estourar a memória. */
  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
  let payload: unknown;
  try {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) {
      throw new Error('arquivo grande demais (limite de 5 MiB).');
    }
    payload = JSON.parse(await fs.promises.readFile(file, 'utf8'));
  } catch (error: any) {
    if (error?.message?.includes('grande demais')) throw new Error(error.message);
    throw new Error('Arquivo inválido: não é um JSON válido.');
  }
  const summary = connStore.importMerge(payload);
  return { canceled: false, ...summary };
});

handleIpc('connections:open', async (_e, p: { id: string; password?: string; role?: 'sql' | 'program' | 'diagram' | 'command' }) => {
  const issue = oracleClientIssue();
  if (issue) return { status: 'error', message: issue };
  const target = connStore.resolve(p.id, p.password);
  if (!target) return { status: 'error', message: 'Conexão não encontrada.' };
  if (!target.password) return { status: 'need-password' };

  // Sempre abre uma sessão nova: a mesma conexão pode ter várias abas de execução
  // e abrir outra nunca fecha a anterior.
  let next: any;
  try {
    next = await oracledb.getConnection(
      driverConnectOptions(prepareConnectionTarget(connStore.targetInputOf(target.rec)), target.rec.user, target.password, privValue(target.rec.privilege)),
    );
  } catch (e: any) {
    return { status: 'error', message: e?.message ?? String(e) };
  }

  try {
    const r = await next.execute(`select user as u, sys_context('USERENV','DB_NAME') as db from dual`);
    const user = String((r.rows as any[])?.[0]?.[0] ?? '');
    // O schema corrente é usado pelo Code Assistant e pela resolução de PK/FK;
    // sem atualizar aqui, uma conexão aberta pela árvore ficaria sem owner.
    const session: OracleSession = {
      id: nextSessionId(),
      connectionId: target.rec.id,
      conn: next,
      privilege: target.rec.privilege,
      connectionFingerprint: connectionFingerprint(target.rec.user, target.rec.connectString),
      schema: user.toUpperCase(),
      currentSchema: user.toUpperCase(),
      txDirty: false,
      opQueue: Promise.resolve(),
    };
    await identifyOracleSession(next, {
      kind:
        p.role === 'program'
          ? 'program'
          : p.role === 'diagram'
            ? 'diagram'
            : p.role === 'command'
              ? 'command'
              : 'tab',
      sessionId: session.id,
      connectionName: target.rec.name,
    });
    sessions.set(session.id, session);
    /* Aquece a sessão read-only do Explorer em paralelo à abertura da aba.
       Usa a senha digitada nesta abertura quando ela não está salva. */
    void ensureMetadataSession(session, p.password);
    connStore.setLastUsed(target.rec.id);
    return {
      status: 'connected',
      user,
      db: (r.rows as any[])?.[0]?.[1],
      connectionId: target.rec.id,
      sessionId: session.id,
    };
  } catch (e: any) {
    try { await next.close(); } catch {}
    /* Se a falha veio depois de sessions.set (ex.: setLastUsed), a sessão
       morta não pode ficar no Map contando como aba aberta. */
    for (const [id, s] of sessions) {
      if (s.conn === next) sessions.delete(id);
    }
    return { status: 'error', message: e?.message ?? String(e) };
  }
});

handleIpc('connections:test', async (_e, p: { id?: string; draft?: any }) => {
  const t0 = Date.now();
  const issue = oracleClientIssue();
  if (issue) return { ok: false, latencyMs: 0, error: issue };
  let testConn: any = null;
  try {
    const base = p.id ? connStore.resolve(p.id) : null;
    const d = p.draft ?? {};
    const user = String(d.user ?? base?.rec.user ?? '').trim();
    const privilege = (d.privilege ?? base?.rec.privilege ?? 'normal') as string;
    const password = d.password && String(d.password).length ? String(d.password) : (base?.password ?? '');
    const targetInput = targetInputFromDraft(d, base?.rec ?? null);
    const targetMsg = connStore.targetError(targetInput);
    if (!user) return { ok: false, latencyMs: Date.now() - t0, error: 'Informe o usuário.' };
    if (targetMsg) return { ok: false, latencyMs: Date.now() - t0, error: targetMsg };
    const target = prepareConnectionTarget(targetInput);
    if (!target.connectString) return { ok: false, latencyMs: Date.now() - t0, error: 'Preencha o destino da conexão.' };
    if (!password) return { ok: false, latencyMs: Date.now() - t0, error: 'Informe a senha para testar.' };

    testConn = await oracledb.getConnection(driverConnectOptions(target, user, password, privValue(privilege)));
    let serverVersion: string | null = null;
    try {
      const v = await testConn.execute(`select banner from v$version where rownum = 1`, {}, { outFormat: oracledb.OUT_FORMAT_OBJECT });
      const row: any = (v.rows as any[])?.[0];
      serverVersion = row ? String(row.BANNER ?? row.banner ?? '') || null : null;
    } catch {
      serverVersion = null; // sem permissão de leitura: versão é opcional
    }
    // Latência = conectar + versão; identificação e fechamento ficam fora da medida.
    const latencyMs = Date.now() - t0;
    await identifyOracleSession(testConn, {
      kind: 'test',
      connectionName: String(d.name ?? '').trim() || base?.rec.name || null,
    });
    await testConn.close();
    testConn = null;
    return { ok: true, latencyMs, serverVersion };
  } catch (e: any) {
    if (testConn) { try { await testConn.close(); } catch {} }
    return { ok: false, latencyMs: Date.now() - t0, error: e?.message ?? String(e) };
  }
});

// ---- TNS: alias do tnsnames.ora (tipo TNS) ----
// O OctoBase mantém a pasta TNS por conexão como extensão local; o driver
// lista aliases quando consegue e o parser local vira fallback em thick (PRD-002).

handleIpc('connections:tnsAliases', async (_e, p: { tnsAdmin?: string } = {}) => {
  const dir = String(p?.tnsAdmin ?? '').trim() || process.env.TNS_ADMIN || null;
  const tnsPath = dir ? path.join(dir, 'tnsnames.ora') : null;
  const localAliases = (): string[] => {
    const content = readTnsnamesFile(dir ?? undefined);
    if (!content) return [];
    /* Grafia do arquivo preservada: o datalist mostraria `orcl` em vez de
       `ORCL` se usássemos as chaves normalizadas do mapa. */
    return listTnsAliases(content).sort((a, b) => a.localeCompare(b));
  };

  try {
    const aliases: string[] = await (oracledb as any).getNetworkServiceNames(dir ?? undefined);
    let list = aliases.map(a => String(a));
    let source = 'client';
    if (!list.length) {
      const local = localAliases();
      if (local.length) {
        list = local;
        source = 'parser';
      }
    }
    return {
      ok: true,
      dir,
      path: tnsPath,
      aliases: list.sort((a, b) => a.localeCompare(b)),
      source,
    };
  } catch (e: any) {
    const local = localAliases();
    if (local.length) {
      return { ok: true, dir, path: tnsPath, aliases: local, source: 'parser' };
    }
    const raw = e?.message ?? String(e);
    /* NJS-516 = sem TNS_ADMIN; NJS-520 = pasta informada não existe/não tem
       tnsnames.ora. Os dois precisam de mensagem em pt-BR (PRD-002 FR-6). */
    const error = /NJS-516/.test(raw)
      ? 'TNS_ADMIN não definido — informe a pasta do tnsnames.ora para listar os aliases.'
      : /NJS-520/.test(raw)
        ? `Pasta do tnsnames.ora inválida ou sem arquivo: ${dir ?? '(nenhuma)'} — confira TNS_ADMIN ou o campo da conexão.`
        : raw;
    return { ok: false, dir, path: tnsPath, aliases: [], error };
  }
});

handleIpc('connections:pickTnsAdmin', async (_e, p: { current?: string } = {}) => {
  const opts: OpenDialogOptions = {
    title: 'Selecionar a pasta do tnsnames.ora (TNS_ADMIN)',
    properties: ['openDirectory'],
    defaultPath: p?.current || undefined,
  };
  const win = dialogWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (r.canceled || !r.filePaths?.length) return { canceled: true };
  return { canceled: false, path: r.filePaths[0] };
});
