/* Diálogos e ações do cadastro de conexões: novo/editar, teste, TNS, pasta,
   importar/exportar, senha e confirmação de transação. Extraído do App.tsx no
   G1 como hook para preservar o efeito de listener do diálogo. */
import { useEffect, useRef } from 'react';
import type {
  BusyConnectionDeps,
  ConfirmSetters,
  ConfirmState,
  ConnectionsStore,
  DebugStartRequest,
  DialogState,
  GlobalStatusSetter,
  ObjectRow,
  OpenConnectionOptions,
  OracleClientStatus,
  PwPromptState,
  PwSetters,
  Ref,
  SetState,
  SourceEditTarget,
  StatusDeps,
} from '../app/types';
import type {
  ExportResult,
  FolderRecord,
  ImportSummary,
  LayoutPayload,
  PublicConnection,
  SaveDraft,
  TestResult,
  TnsAliasesResult,
} from './types';
import { DEFAULT_PORT } from './types';
import { toDraft } from './draft';
import { api, ipcMessage } from '../app/helpers';
import { tabStore } from '../state/appStore';

export interface ConnectionsDeps
  extends BusyConnectionDeps,
    Pick<StatusDeps, 'ok' | 'info' | 'fail'>,
    Pick<GlobalStatusSetter, 'setGlobalStatus'>,
    PwSetters,
    ConfirmSetters {
  store: ConnectionsStore;
  storeRef: Ref<ConnectionsStore>;
  oracleClient: OracleClientStatus | null;
  pwPrompt: PwPromptState | null;
  folderDialog: { mode: 'new' | 'rename'; folder?: FolderRecord } | null;
  confirm: ConfirmState | null;
  refreshStore: () => Promise<void>;
  closeTab: (id: string, force?: boolean) => void | Promise<void>;
  openConnection: (id: string, password?: string, opts?: OpenConnectionOptions) => Promise<void>;
  createSourceTab: (target: SourceEditTarget, password?: string) => Promise<void>;
  removeConnectionTabs: (connectionId: string) => void;
  compileExplorerObject: (o: ObjectRow, password?: string) => Promise<void>;
  dropExplorerObject: (
    o: ObjectRow,
    password?: string,
    cascade?: 'constraints' | 'force' | null,
  ) => Promise<void>;
  enableJob: (o: ObjectRow, password?: string) => Promise<void>;
  disableJob: (o: ObjectRow, password?: string) => Promise<void>;
  runJob: (o: ObjectRow, password?: string) => Promise<void>;
  runDebugStart: (
    request: DebugStartRequest,
    values: import('../debug/paramValues').DebugStartValue[],
    password?: string,
  ) => Promise<void>;
  setStore: SetState<ConnectionsStore>;
  setStoreReady: SetState<boolean>;
  setOracleClient: SetState<OracleClientStatus | null>;
  setDialog: SetState<DialogState | null>;
  setDialogBusy: SetState<boolean>;
  setTesting: SetState<boolean>;
  setTestResult: SetState<TestResult | null>;
  setDialogError: SetState<string | null>;
  setConnError: SetState<Record<string, string>>;
  setPwBusy: SetState<boolean>;
  setFolderDialog: SetState<{ mode: 'new' | 'rename'; folder?: FolderRecord } | null>;
  setFolderBusy: SetState<boolean>;
  setFolderError: SetState<string | null>;
}

export function useConnectionsController(deps: ConnectionsDeps) {
  const {
    store,
    storeRef,
    oracleClient,
    pwPrompt,
    folderDialog,
    confirm,
    beginBusyConn,
    endBusyConn,
    refreshStore,
    closeTab,
    openConnection,
    createSourceTab,
    removeConnectionTabs,
    compileExplorerObject,
    dropExplorerObject,
    enableJob,
    disableJob,
    runJob,
    runDebugStart,
    ok,
    info,
    fail,
    setStore,
    setStoreReady,
    setOracleClient,
    setGlobalStatus,
    setDialog,
    setDialogBusy,
    setTesting,
    setTestResult,
    setDialogError,
    setConnError,
    setPwPrompt,
    setPwBusy,
    setPwError,
    setFolderDialog,
    setFolderBusy,
    setFolderError,
    setConfirm,
    setConfirmBusy,
  } = deps;

const testSeqRef = useRef(0);
const folderToggleRef = useRef(
  new Map<string, { desired: boolean; running: boolean; lastSent: boolean | null }>(),
);

function openNewDialog(folderId?: string | null) {
  if (oracleClient && !oracleClient.ok) {
    setGlobalStatus({
      tone: 'danger',
      text: 'Oracle Instant Client indisponível — corrija o cliente antes de criar conexões.',
    });
    return;
  }
  setDialogError(null);
  setTestResult(null);
  setDialog({
    mode: 'new',
    draft: {
      name: '',
      user: '',
      connectionType: 'serviceName',
      host: '',
      port: DEFAULT_PORT,
      serviceName: '',
      tnsAlias: '',
      tnsAdmin: null,
      privilege: 'normal',
      color: 'amethyst',
      savePassword: true,
      password: '',
      folderId: folderId ?? null,
    },
    hasOpenSessions: false,
    hasStoredPassword: false,
    passwordNeedsReentry: false,
  });
}

function openEditDialog(c: PublicConnection) {
  setDialogError(null);
  setTestResult(null);
  setDialog({
    mode: 'edit',
    draft: toDraft(c),
    hasOpenSessions: tabStore.getState().tabs.some(tab => tab.connectionId === c.id),
    hasStoredPassword: c.hasPassword,
    passwordNeedsReentry: c.passwordNeedsReentry,
  });
}

async function dialogSubmit(draft: SaveDraft, action: 'save' | 'saveConnect' | 'saveNewTab') {
  setDialogBusy(true);
  setDialogError(null);
  let saved: PublicConnection;
  try {
    saved = await api().connectionsSave(draft);
  } catch (e: any) {
    setDialogError(ipcMessage(e));
    setDialogBusy(false);
    return;
  }
  setDialogBusy(false);
  setDialog(null);
  try {
    await refreshStore();
  } catch (e: any) {
    fail('Falha ao recarregar conexões', e);
  }
  if (action === 'saveConnect') {
    ok(`Conexão "${saved.name}" salva.`);
    await openConnection(saved.id, draft.password || undefined);
  } else if (action === 'saveNewTab') {
    await openConnection(saved.id, draft.password || undefined);
  } else {
    ok(`Conexão "${saved.name}" salva.`);
  }
}

async function dialogTest(draft: SaveDraft) {
  const request = ++testSeqRef.current;
  setTesting(true);
  setTestResult(null);
  setDialogError(null);
  try {
    const r: TestResult = await api().connectionsTest({ id: draft.id, draft });
    if (testSeqRef.current !== request) return;
    setTestResult(r);
  } catch (e: any) {
    if (testSeqRef.current !== request) return;
    setTestResult({ ok: false, error: ipcMessage(e) });
  } finally {
    if (testSeqRef.current === request) setTesting(false);
  }
}

/** Tipo TNS: aliases do tnsnames.ora para o datalist do diálogo. */
async function dialogTnsAliases(tnsAdmin: string | null): Promise<TnsAliasesResult> {
  return api().connectionsTnsAliases({ tnsAdmin: tnsAdmin ?? undefined });
}

/** Tipo TNS: pasta do tnsnames.ora via diálogo nativo; null = cancelado. */
async function dialogPickTnsAdmin(current: string | null): Promise<string | null> {
  const r = await api().connectionsPickTnsAdmin({ current: current ?? undefined });
  return r?.canceled || !r?.path ? null : String(r.path);
}

async function quickTest(c: PublicConnection) {
  if (oracleClient && !oracleClient.ok) {
    setGlobalStatus({
      tone: 'danger',
      text: 'Oracle Instant Client indisponível — teste desabilitado. Veja o diagnóstico no topo.',
    });
    return;
  }
  const busyOp = beginBusyConn(c.id);
  setTestResult(null);
  try {
    const r: TestResult = await api().connectionsTest({ id: c.id });
    if (r.ok) {
      setConnError(prev => {
        const next = { ...prev };
        delete next[c.id];
        return next;
      });
      ok(`Teste "${c.name}": OK em ${r.latencyMs} ms${r.serverVersion ? ` — ${r.serverVersion}` : ''}.`);
    } else {
      setGlobalStatus({ tone: 'danger', text: `Teste "${c.name}" falhou: ${r.error ?? 'erro'}` });
    }
  } catch (e: any) {
    fail(`Teste "${c.name}"`, e);
  } finally {
    endBusyConn(busyOp);
  }
}

async function duplicateConnection(c: PublicConnection) {
  try {
    const d: PublicConnection = await api().connectionsDuplicate(c.id);
    await refreshStore();
    info(`Conexão "${c.name}" duplicada como "${d.name}".`);
  } catch (e: any) {
    fail('Falha ao duplicar', e);
  }
}

async function deleteConnection(c: PublicConnection, force = false) {
  setConfirmBusy(true);
  try {
    const r = await api().connectionsDelete(c.id, { force });
    if (r?.status === 'pending-tx') {
      setConfirm({ kind: 'tx', action: 'delete', c, debugCount: r?.debugCount });
      return;
    }
    if (r?.status === 'debug-abort-failed') {
      setConfirm(null);
      setGlobalStatus({
        tone: 'danger',
        text: `Conexão "${c.name}" não excluída: ${r.debugAbortFailed ?? 1} debug(s) não confirmaram o encerramento. Use Stop na aba de debug e tente novamente.`,
      });
      return;
    }
    // Excluir fecha todas as sessões da conexão no main: espelha nas abas.
    removeConnectionTabs(c.id);
    setConfirm(null);
    await refreshStore();
    const debugNote = r?.debugCount ? ` · ${r.debugCount} debug(s) encerrado(s)` : '';
    setGlobalStatus({ tone: 'ok', text: `Conexão "${c.name}" excluída${debugNote}.` });
  } catch (e: any) {
    setConfirm(null);
    fail('Falha ao excluir', e);
  } finally {
    setConfirmBusy(false);
  }
}

async function submitPassword(password: string, save: boolean) {
  if (!pwPrompt) return;
  setPwBusy(true);
  setPwError(null);
  try {
    if (save) {
      const c = store.connections.find(x => x.id === pwPrompt.id);
      if (c) await api().connectionsSave({ ...toDraft(c), savePassword: true, password });
    }
    const id = pwPrompt.id;
    const sourceTarget = pwPrompt.source ?? null;
    const jobTarget = pwPrompt.job ?? null;
    const debugStart = pwPrompt.debugStart ?? null;
    const openTarget = pwPrompt.open ?? null;
    setPwPrompt(null);
    if (sourceTarget) await createSourceTab(sourceTarget, password);
    else if (jobTarget) {
      if (jobTarget.job === 'compile') await compileExplorerObject(jobTarget.o, password);
      else if (jobTarget.job === 'drop') await dropExplorerObject(jobTarget.o, password);
      else if (jobTarget.job === 'job-enable') await enableJob(jobTarget.o, password);
      else if (jobTarget.job === 'job-disable') await disableJob(jobTarget.o, password);
      else await runJob(jobTarget.o, password);
    } else if (debugStart) {
      await runDebugStart(debugStart.request, debugStart.values, password);
    } else if (openTarget) await openConnection(id, password, openTarget);
    else await openConnection(id, password);
  } catch (e: any) {
    setPwError(ipcMessage(e));
  } finally {
    setPwBusy(false);
  }
}

async function confirmTxAction() {
  if (!confirm || confirm.kind !== 'tx') return;
  const c = confirm;
  setConfirmBusy(true);
  setConfirm(null);
  try {
    if (c.action === 'close-tab') {
      await closeTab(c.sessionId, true);
    } else if (c.action === 'close-connection') {
      const r = await api().connectionsCloseSessions(c.connectionId, { force: true });
      if (r?.status === 'debug-abort-failed') {
        setGlobalStatus({
          tone: 'danger',
          text: `${r.debugAbortFailed ?? 1} debug(s) não confirmaram o encerramento; use Stop na aba de debug e tente novamente.`,
        });
        return;
      }
      removeConnectionTabs(c.connectionId);
      const debugNote = r?.debugCount ? ` · ${r.debugCount} debug(s) encerrado(s)` : '';
      setGlobalStatus({
        tone: 'neutral',
        text: `Conexão "${c.name}" desconectada — ${r?.count ?? 0} aba(s) encerrada(s)${debugNote}.`,
      });
    } else if (c.action === 'delete') {
      await deleteConnection(c.c, true);
    }
  } catch (e: any) {
    fail(
      c.action === 'close-tab'
        ? 'Falha ao fechar a aba'
        : c.action === 'close-connection'
          ? 'Falha ao desconectar'
          : 'Falha ao excluir',
      e,
      c.action === 'close-tab' ? c.sessionId : null,
    );
  } finally {
    setConfirmBusy(false);
  }
}

/* ---------------------- Organização: pastas e layout -------------------- */

function openNewFolder() {
  setFolderError(null);
  setFolderDialog({ mode: 'new' });
}

function openRenameFolder(f: FolderRecord) {
  setFolderError(null);
  setFolderDialog({ mode: 'rename', folder: f });
}

async function folderSubmit(name: string) {
  if (!folderDialog) return;
  const creating = folderDialog.mode === 'new';
  setFolderBusy(true);
  setFolderError(null);
  try {
    if (creating) await api().foldersSave({ name });
    else await api().foldersSave({ id: folderDialog.folder!.id, name });
    setFolderDialog(null);
    await refreshStore();
    ok(`Pasta "${name}" ${creating ? 'criada' : 'renomeada'}.`);
  } catch (e: any) {
    setFolderError(ipcMessage(e));
  } finally {
    setFolderBusy(false);
  }
}

async function toggleFolder(f: FolderRecord) {
  // Otimista: o colapso é estado de UI persistido; IPC confirma em seguida.
  const current = storeRef.current.folders.find(x => x.id === f.id) ?? f;
  const desired = !current.collapsed;
  setStore(s => ({
    ...s,
    folders: s.folders.map(x => (x.id === f.id ? { ...x, collapsed: desired } : x)),
  }));
  let state = folderToggleRef.current.get(f.id);
  if (!state) {
    state = { desired, running: false, lastSent: null };
    folderToggleRef.current.set(f.id, state);
  }
  state.desired = desired;
  if (state.running) return;
  state.running = true;
  try {
    while (state.lastSent !== state.desired) {
      const target = state.desired;
      await api().foldersSave({ id: f.id, collapsed: target });
      state.lastSent = target;
    }
  } catch (e: any) {
    fail('Falha ao atualizar a pasta', e);
    await refreshStore().catch(() => {});
  } finally {
    state.running = false;
    if (state.lastSent === state.desired) folderToggleRef.current.delete(f.id);
  }
}

async function treeLayout(payload: LayoutPayload) {
  try {
    const s = await api().connectionsLayout(payload);
    setStore(s);
  } catch (e: any) {
    fail('Falha ao reorganizar', e);
    await refreshStore().catch(() => {});
  }
}

async function confirmDeleteFolder(f: FolderRecord) {
  setConfirmBusy(true);
  try {
    await api().foldersDelete(f.id);
    setConfirm(null);
    await refreshStore();
    ok(`Pasta "${f.name}" excluída — conexões movidas para a raiz.`);
  } catch (e: any) {
    setConfirm(null);
    fail('Falha ao excluir a pasta', e);
  } finally {
    setConfirmBusy(false);
  }
}

async function importConnections() {
  try {
    const r: ImportSummary = await api().connectionsImportFile();
    if (r?.canceled) {
      info('Importação cancelada.');
      return;
    }
    await refreshStore();
    const parts = [`${r.imported ?? 0} importada(s)`];
    if (r.renamed) parts.push(`${r.renamed} renomeada(s)`);
    if (r.foldersCreated) parts.push(`${r.foldersCreated} pasta(s) criada(s)`);
    ok(`Importação concluída: ${parts.join(', ')}.`);
  } catch (e: any) {
    fail('Falha ao importar', e);
  }
}

async function exportConnections() {
  try {
    const r: ExportResult = await api().connectionsExportFile();
    if (r?.canceled) {
      info('Exportação cancelada.');
      return;
    }
    ok(`${r.count ?? 0} conexão(ões) exportada(s) — ${r.path}.`);
  } catch (e: any) {
    fail('Falha ao exportar', e);
  }
}

// Startup: apenas carrega a lista; nenhuma conexão salva inicia sessão sozinha
// (CONNECTIONS.md §8). Conectar é sempre uma ação explícita (duplo-clique/menu).
useEffect(() => {
  void (async () => {
    try {
      const s = await api().connectionsList();
      storeRef.current = s;
      setStore(s);
    } catch (e: any) {
      fail('Falha ao carregar conexões', e);
    } finally {
      setStoreReady(true);
    }
    try {
      const status = await api().oracleClientStatus();
      setOracleClient(status);
      if (status?.ok && status.configWarning) {
        setGlobalStatus({ tone: 'warn', text: `Oracle Client ok, mas: ${status.configWarning}` });
      }
    } catch (e: any) {
      setOracleClient({
        ok: false,
        code: 'E_ORACLE_CLIENT_STATUS',
        message: `Não foi possível consultar o estado do Oracle Client: ${ipcMessage(e)}`,
        libDir: '',
        configDir: '',
        missing: [],
        expected: [],
      });
    }
  })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

/* Ctrl+Enter/Executar: seleção vence o buffer; cada statement vira uma aba de execução.
   O split por `;`/`/` (respeitando strings, comentários e bloco PL/SQL) é do main.
   A execução pertence à aba em foco; trocar de aba não mistura resultados. */

  return {
    openNewDialog,
    openEditDialog,
    dialogSubmit,
    dialogTest,
    dialogTnsAliases,
    dialogPickTnsAdmin,
    quickTest,
    duplicateConnection,
    deleteConnection,
    submitPassword,
    confirmTxAction,
    openNewFolder,
    openRenameFolder,
    folderSubmit,
    toggleFolder,
    treeLayout,
    confirmDeleteFolder,
    importConnections,
    exportConnections,
  };
}
