import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type OnMount } from '@monaco-editor/react';
import { useCompletion } from './editor/useCompletion';
import { useProgramController } from './editor/useProgramController';
import { useTabsController } from './sessions/useTabsController';
import { useSqlDocuments } from './editor/useSqlDocuments';
import { shouldBlockRunShortcut } from './editor/runShortcutGuard';
import {
  loadSqlHistory,
  type SqlHistoryEntry,
} from './services/sqlHistory';
import {
  commandForEvent,
  eventChord,
  resolveKeymap,
  type CommandId,
} from './services/keymap';
import { isSqlDocumentDirty } from './editor/sqlDocument';
import { tabStore } from './state/appStore';
import {
  useActiveTabField,
  useStableShallowObject,
  useTabsSelector,
} from './state/useTabs';
import { hasOpenOverlay, topOverlay } from './ui/overlayStack';
import {
  programHasDirtyUnits,
  type ProgramOrigin,
} from './services/programDocument';
import { usePreferences } from './theme/useTheme';
import type { ConnectionActions } from './connections/ConnectionSidebar';
import { type ExplorerActions } from './explorer/ExplorerPanel';
import { createExplorerController } from './explorer/explorerController';
import { createDebugController } from './debug/debugController';
import { useConnectionsController } from './connections/useConnectionsController';
import { createResultsController } from './results/resultsController';
import type { ResultsActions } from './results/ResultsPanel';
import type { BottomTab } from './results/detailTypes';
export type { BottomTab, DetailTab, ObjectKind } from './results/detailTypes';
import { connectionColorVar } from './connections/colors';
import type { SchemaDiagram as SchemaDiagramModel } from './diagram/types';
import { type KeywordCase } from './editor/keywordCase';
import { type ObjectCompletion } from './editor/objectCompletion';
import {
  type ObjectNavigation,
  type ObjectDecor,
  type NavigationObject,
  type ObjectTarget,
} from './editor/objectNavigation';
import {
  type ColumnCompletion,
  type CompletionColumn,
  type CompletionColumnsLoader,
} from './editor/columnCompletion';
import {
  type CompletionPackageMember,
  type CompletionPackageMembersLoader,
  type PackageCompletion,
} from './editor/packageCompletion';
import { resolveDebugChord } from './debug/commands';
import { perfProbe, renderProbe } from './debug/renderMetrics';
import type {
  FolderRecord,
  PrivilegeKey,
  TestResult,
} from './connections/types';
import type {
  ConfirmState,
  ConnectionsStore,
  DebugDialogState,
  DebugExternalState,
  DialogState,
  InvalidDialogState,
  JoinPopupState,
  LobDialogState,
  ObjMenuState,
  OracleClientStatus,
  PwPromptState,
  ScriptStatement,
  SessionTab,
  SqlParamPromptState,
  Status,
  TxConfirmState,
} from './app/types';
import { recordsEqual } from './app/pure';
import {
  api,
  ipcMessage,
} from './app/helpers';
import { useStatusFeed } from './app/useStatusFeed';
import { AppView as AppViewComponent, type AppViewModel } from './app/AppView';
const AppView = memo(AppViewComponent);
import type {
  BlobEditState,
  ClobEditState,
  ResultGridHandle,
} from './results/gridModel';

/* O editor abre vazio; o usuário não recebe SQL de exemplo no primeiro start
   nem ao abrir novas abas. Texto digitado antes de conectar continua preservado
   em `draftSql` e vai para a primeira aba. */
const DEFAULT_SQL = '';
const DEFAULT_STATUS: Status = {
  tone: 'neutral',
  text: 'Sessão não iniciada — crie ou conecte uma conexão salva no painel Conexões.',
};

export default function App() {
  renderProbe.bump('App');
  const {
    prefs,
    saved: savedPrefs,
    scheme: theme,
    palette,
    monacoTheme,
    preview: previewPrefs,
    apply: applyPrefs,
    cancel: cancelPrefs,
    toggle: toggleTheme,
    set: setPrefs,
  } = usePreferences();
  /* Título da janela com a aba/conexão ativa — assina o store direto para não
     re-renderizar o App a cada edição. */
  useEffect(() => {
    let lastTitle = '';
    const setTitle = (title: string) => {
      if (title === lastTitle) return;
      lastTitle = title;
      document.title = title;
    };
    const apply = () => {
      const { activeTabId } = tabStore.getState();
      const tab = activeTabId ? tabStore.getTab(activeTabId) : undefined;
      if (!tab) {
        setTitle('OctoBase — Oracle IDE');
        return;
      }
      const dirty = tab.program && programHasDirtyUnits(tab.program) ? '*' : '';
      const sqlDirty = isSqlDocumentDirty(tab.sql, tab.sqlFile);
      const base = tab.program
        ? `${dirty}${tab.program.name} (${tab.program.type})`
        : tab.diagram
          ? `Modelo — ${tab.diagram.owner}`
          : tab.command
            ? 'Command Window'
            : `${sqlDirty ? '*' : ''}${tab.sqlFile?.name ?? tab.connectionName}`;
      setTitle(`${base}${tab.txPending ? ' · TX' : ''} — OctoBase`);
    };
    apply();
    return tabStore.subscribe(apply);
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(settingsOpen);
  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  /* Pausa a névoa de fundo quando a janela está oculta/minimizada. */
  useEffect(() => {
    const apply = () => {
      if (document.hidden) document.documentElement.dataset.windowHidden = 'true';
      else delete document.documentElement.dataset.windowHidden;
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => document.removeEventListener('visibilitychange', apply);
  }, []);

  const [globalStatus, setGlobalStatus] = useState<Status>(DEFAULT_STATUS);
  /* Thick global (PRD-003): null = ainda consultando; ok:false bloqueia conexões. */
  const [oracleClient, setOracleClient] = useState<OracleClientStatus | null>(null);
  const clientBlocked = Boolean(oracleClient && !oracleClient.ok);

  // Conexões salvas (CONNECTIONS.md — Fase 1)
  const [store, setStore] = useState<ConnectionsStore>({
    connections: [],
    folders: [],
    meta: { keyringAvailable: true, keyringBackend: null, lastUsedId: null },
  });
  /* false até o primeiro connectionsList responder: evita o empty state falso
     ("Nenhuma conexão salva") em todo boot. */
  const [storeReady, setStoreReady] = useState(false);
  /* Marcos de boot (G4): mount -> storeReady -> pronto (store + client status). */
  const bootReadyRecordedRef = useRef(false);
  useEffect(() => {
    perfProbe.mark('boot.app-mount');
  }, []);
  useEffect(() => {
    if (storeReady) perfProbe.mark('boot.store-ready');
  }, [storeReady]);
  useEffect(() => {
    if (!storeReady || oracleClient === null || bootReadyRecordedRef.current) return;
    bootReadyRecordedRef.current = true;
    perfProbe.mark('boot.ready');
    /* Boot do renderer = tempo desde a navegação (inclui parse do bundle e
       avaliação dos módulos), não só o trecho após `boot.start`. */
    perfProbe.record('boot.ready', performance.now());
  }, [storeReady, oracleClient]);

  /* Recarrega conexões/pastas do main no mesmo caminho do startup. */
  async function refreshStore(): Promise<void> {
    const s = await api().connectionsList();
    storeRef.current = s;
    setStore(s);
  }
  async function reloadConnections(): Promise<void> {
    try {
      await refreshStore();
      setStoreReady(true);
    } catch (e: any) {
      fail('Falha ao recarregar conexões', e);
    }
  }
  /* Abas de execução: cada uma é uma sessão Oracle independente, ligada a uma
     conexão salva. Várias abas podem apontar para a mesma conexão. A fonte é o
     TabStore (src/state/) — publicação síncrona no mesmo tick, como o
     tabsRef.current dava antes do store. */
  const activeTabId = useTabsSelector(s => s.activeTabId);
  const setTabs = tabStore.setTabs;
  const setActiveTabId = tabStore.setActiveTabId;
  /* "Expandir tudo" carrega os grupos em sequência: desabilita o toggle. */
  const [explorerBulk, setExplorerBulk] = useState(false);
  /* Modal de conexões ativas: captura a sessão/conexão no momento da abertura. */
  const [sessionsDialog, setSessionsDialog] = useState<{
    sessionId: string;
    connectionName: string;
    privilege: PrivilegeKey;
  } | null>(null);
  /* Modal de objetos inválidos (decisão local §2.6): captura a aba/conexão ao abrir. */
  const [invalidDialog, setInvalidDialog] = useState<InvalidDialogState | null>(null);
  /* CLOB/NCLOB no visualizador; o requestId descarta respostas antigas. */
  const [lobDialog, setLobDialog] = useState<LobDialogState | null>(null);
  const [joinPopup, setJoinPopup] = useState<JoinPopupState | null>(null);
  const lobRequestRef = useRef(0);
  const [clobEdit, setClobEdit] = useState<ClobEditState | null>(null);
  const [blobEdit, setBlobEdit] = useState<BlobEditState | null>(null);
  const resultGridRef = useRef<ResultGridHandle | null>(null);
  const pendingPostsRef = useRef(new Map<string, Set<Promise<unknown>>>());
  /* Buffer sem sessão: digitar antes de conectar não perde texto; a primeira aba
     nasce com esse conteúdo. */
  const [draftSql, setDraftSql] = useState(DEFAULT_SQL);
  /* Espelho síncrono de draftSql: o commit do scratch é throttled, mas a primeira
     aba lê o rascunho no mesmo tick da digitação (openConnection). */
  const draftSqlRef = useRef(draftSql);
  useEffect(() => {
    draftSqlRef.current = draftSql;
  }, [draftSql]);
  const [connError, setConnError] = useState<Record<string, string>>({});
  const [busyConn, setBusyConn] = useState<string | null>(null);
  /** Token da operação de conexão em voo: a mais nova é dona do spinner, e uma
      operação antiga não apaga o spinner da que ainda está rodando. */
  const busyConnOpRef = useRef(0);
  const beginBusyConn = useCallback((id: string) => {
    const op = ++busyConnOpRef.current;
    setBusyConn(id);
    return op;
  }, []);
  const endBusyConn = useCallback((op: number) => {
    if (op === busyConnOpRef.current) setBusyConn(null);
  }, []);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  /* O prompt de senha também pode ter sido aberto para criar a sessão do
     Program Window; nesse caso guarda o alvo da edição para retomar depois. */
  const [pwPrompt, setPwPrompt] = useState<PwPromptState | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [folderDialog, setFolderDialog] = useState<{ mode: 'new' | 'rename'; folder?: FolderRecord } | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [txConfirm, setTxConfirm] = useState<TxConfirmState | null>(null);
  const [sqlParamPrompt, setSqlParamPrompt] = useState<SqlParamPromptState | null>(null);
  /** Últimos valores por aba: reabrir o diálogo não perde o que já foi digitado. */
  const sqlParamValuesRef = useRef<Record<string, Record<string, string>>>({});
  const [sqlHistory, setSqlHistory] = useState<SqlHistoryEntry[]>(loadSqlHistory);
  const sqlHistoryRef = useRef(sqlHistory);
  useEffect(() => {
    sqlHistoryRef.current = sqlHistory;
  }, [sqlHistory]);
  const [recallOpen, setRecallOpen] = useState(false);
  /* Popup de contexto de um objeto do Explorer (botão direito), com as ações
     Editar/Compilar/Dropar — mesmo padrão de popmenu do painel Conexões. */
  const [objMenu, setObjMenu] = useState<ObjMenuState | null>(null);
  const objMenuRef = useRef<HTMLDivElement | null>(null);

  const [debugDialog, setDebugDialog] = useState<DebugDialogState | null>(null);
  const [debugExternal, setDebugExternal] = useState<DebugExternalState | null>(null);
  const [skipExternal, setSkipExternal] = useState(prefs.behavior.debugSkipExternal);
  const [compileDebugDeps, setCompileDebugDeps] = useState(false);
  const toggleCompileDebugDeps = useCallback(() => {
    setCompileDebugDeps(current => !current);
  }, []);
  useEffect(() => {
    setSkipExternal(prefs.behavior.debugSkipExternal);
  }, [prefs.behavior.debugSkipExternal]);

  /* Leitura síncrona do estado das abas: o store publica no mesmo tick, então
     .current devolve o estado mais recente (o papel de antes). Os objetos são
     getter-only — qualquer escrita restante vira erro de compilação. */
  const tabsRef = useMemo(
    () => ({
      get current(): SessionTab[] {
        return tabStore.getState().tabs;
      },
    }),
    [],
  );
  const activeTabIdRef = useMemo(
    () => ({
      get current(): string | null {
        return tabStore.getState().activeTabId;
      },
    }),
    [],
  );
  /* Trava síncrona do dedupe: a aba só entra em `tabsRef` depois do round-trip
     de conexão, então um duplo clique abriria duas Program Windows (FR-3). O
     mapa guarda a intenção mais forte (debug) para aplicar quando a janela
     nascer — Editar seguido de Debug não pode perder o modo debug. */
  const pendingProgramOpenRef = useRef<
    Map<string, { debug: boolean; origin: ProgramOrigin }>
  >(new Map());
  /** Última linha do cursor no Program Window (Ctrl+B fora do Monaco). */
  const programCursorLineRef = useRef(1);
  /** Geração do Start por aba: cancelar/fechar durante o voo impede ressurreição. */
  const debugStartSeqRef = useRef<Record<string, number>>({});
  /** Geração do diálogo de parâmetros: resposta lenta não reabre/sobrescreve. */
  const debugParamsSeqRef = useRef<Record<string, number>>({});
  /** Aviso de dependências sem debug info (PRD-007): exibido após o Start. */
  const debugDependencyWarningRef = useRef<Record<string, string>>({});
  /** Pré-compilação silenciosa do objeto ao entrar no modo debug (por aba). */
  const debugPrecompileRef = useRef<Record<string, Promise<boolean> | undefined>>({});
  /** Cache curto do DDL de dependências (evita recompilar a cada F9). */
  const debugDepsCacheRef = useRef<Record<string, { key: string; at: number }>>({});
  /* Ao abrir uma janela em modo debug (ou promover uma existente), roda a
     pré-compilação uma única vez por aba. O ref evita repetir a cada render. */
  /* Assinatura direta do store: roda a cada publicação de tabs SEM re-renderizar
     o App (Task 7). precompileDebugAtEntry lê o estado via refs. */
  useEffect(
    () =>
      tabStore.subscribe(() => {
        const live = tabStore.getState().tabs;
        const liveIds = new Set(live.map(tab => tab.id));
        const prune = (map: Record<string, unknown>) => {
          for (const key of Object.keys(map)) {
            if (!liveIds.has(key)) delete map[key];
          }
        };
        prune(debugPrecompileRef.current);
        prune(debugStartSeqRef.current);
        prune(debugParamsSeqRef.current);
        prune(debugOpSeqRef.current);
        prune(debugDependencyWarningRef.current);
        prune(debugDepsCacheRef.current);
        for (const tab of live) {
          if (!tab.program || !tab.debug || tab.debug.status !== 'idle') continue;
          if (debugPrecompileRef.current[tab.id]) continue;
          void precompileDebugAtEntry(tab.id);
        }
      }),
    // precompileDebugAtEntry lê refs atualizados do controller; assinatura única no mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  /** Geração de Continue/Step: Stop/Close invalida respostas antigas. */
  const debugOpSeqRef = useRef<Record<string, number>>({});
  /* Leitura síncrona do store de conexões: abrir uma aba recém-salva/reconectada precisa do
     nome e da cor antes do próximo render (efeito de estado não roda nesse tick). */
  const storeRef = useRef(store);
  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  /* Aviso de primeira falha do cliente: pedido depois que o banner já entrou no
     DOM, porque `showErrorBox` é modal e bloqueia o processo principal — antes
     do banner, o usuário veria só o diálogo (PRD-003 §4.2). O main mostra uma
     única vez por sessão. */
  useEffect(() => {
    if (!oracleClient || oracleClient.ok) return;
    const timer = setTimeout(() => void api().oracleClientFailureDialog?.(), 400);
    return () => clearTimeout(timer);
  }, [oracleClient]);

  /* Dismiss do popup de objeto: clique fora, rolagem ou Esc (padrão do
     painel Conexões). */
  useEffect(() => {
    if (!objMenu) return;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let raf = 0;
    const focusItem = (item: HTMLElement | null | undefined) => {
      item?.focus({ preventScroll: true });
    };
    raf = window.requestAnimationFrame(() => {
      raf = 0;
      const menu = objMenuRef.current;
      if (!menu || menu.contains(document.activeElement)) return;
      focusItem(menu.querySelector<HTMLElement>('[role="menuitem"]'));
    });
    const onDown = (ev: MouseEvent) => {
      if (objMenuRef.current && ev.target instanceof Node && objMenuRef.current.contains(ev.target)) return;
      setObjMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setObjMenu(null);
        if (previous?.isConnected) {
          window.requestAnimationFrame(() => previous.focus({ preventScroll: true }));
        }
        return;
      }
      if (
        ev.key !== 'ArrowDown' &&
        ev.key !== 'ArrowUp' &&
        ev.key !== 'Home' &&
        ev.key !== 'End'
      ) {
        return;
      }
      const items = [
        ...(objMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []),
      ];
      if (!items.length) return;
      ev.preventDefault();
      const current = items.indexOf(document.activeElement as HTMLElement);
      let next: number;
      if (ev.key === 'Home') next = 0;
      else if (ev.key === 'End') next = items.length - 1;
      else if (current < 0) next = 0;
      else {
        const step = ev.key === 'ArrowDown' ? 1 : -1;
        next = (current + step + items.length) % items.length;
      }
      focusItem(items[next]);
    };
    const onScroll = () => setObjMenu(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [objMenu]);

  /* Renomear/recolorir uma conexão salva atualiza as abas já abertas: a aba de
     execução é identificada pelo nome e pela cor atuais da conexão. */
  useEffect(() => {
    const byId = new Map(store.connections.map(c => [c.id, c]));
    setTabs(prev => {
      let changed = false;
      const next = prev.map(tab => {
        const conn = byId.get(tab.connectionId);
        if (!conn || (tab.connectionName === conn.name && tab.color === conn.color)) return tab;
        changed = true;
        return { ...tab, connectionName: conn.name, color: conn.color };
      });
      if (!changed) return prev;
      return next;
    });
  }, [store.connections, setTabs]);

  const patchTab = useCallback(
    (id: string, patch: Partial<SessionTab> | ((tab: SessionTab) => Partial<SessionTab>)) => {
      /* Publicação síncrona no TabStore: leitores (Ctrl+Enter/commit no mesmo
         tick) veem o estado novo antes do próximo evento. */
      tabStore.patch(id, patch);
    },
    [],
  );

  /* Seleção compartilhada entre canvas e sidebar do DER (§9.4). `focus` pede
     centralização no canvas via `focusToken`; o clique no canvas não centraliza. */
  const selectDiagramTable = useCallback(
    (tabId: string, table: string | null, focus: boolean) => {
      patchTab(tabId, tab =>
        tab.diagram
          ? {
              diagram: {
                ...tab.diagram,
                selected: table,
                focusToken: focus ? tab.diagram.focusToken + 1 : tab.diagram.focusToken,
              },
            }
          : {},
      );
    },
    [patchTab],
  );

  /** Ordem das listagens/detalhes por aba: descarta resposta que chega fora de tempo. */
  const listSeqRef = useRef<Record<string, number>>({});
  const detailSeqRef = useRef<Record<string, number>>({});
  /** Cursores com página em voo: barra duplo clique antes do estado do React. */
  const resultPagesInFlight = useRef<Set<string>>(new Set());
  /** Token monotônico por execução: reinicia o sort sem depender de relógio. */
  const resultRunSeqRef = useRef(0);
  /** SQL Window: palavras reservadas em maiúsculas (remontagem troca o listener). */
  const keywordCaseRef = useRef<KeywordCase | null>(null);
  /** Code Assistant: provider do Monaco + cache dos nomes por sessão. */
  const objectCompletionRef = useRef<ObjectCompletion | null>(null);
  const completionCacheRef = useRef<{ key: string; items: NavigationObject[] } | null>(null);
  const completionPromiseRef = useRef<Promise<NavigationObject[]> | null>(null);
  const completionGenRef = useRef(0);
  const completionLoaderRef = useRef<() => Promise<NavigationObject[]>>(async () => []);
  /** Code Assistant — colunas por `alias.`: cache por sessão + owner.tabela. */
  const columnCompletionRef = useRef<ColumnCompletion | null>(null);
  const columnCacheRef = useRef<Map<string, CompletionColumn[]>>(new Map());
  const columnPromiseRef = useRef<Map<string, Promise<CompletionColumn[]>>>(new Map());
  const columnLoaderRef = useRef<CompletionColumnsLoader>(async () => []);
  /** Code Assistant — membros de package + assinaturas por sessão/owner.package. */
  const packageCompletionRef = useRef<PackageCompletion | null>(null);
  const packageCacheRef = useRef<Map<string, CompletionPackageMember[]>>(new Map());
  const packagePromiseRef = useRef<Map<string, Promise<CompletionPackageMember[]>>>(new Map());
  const packageLoaderRef = useRef<CompletionPackageMembersLoader>(async () => []);
  /** Navegação Ctrl+Click: provider do Monaco + opener único (§7.13). */
  const objectNavRef = useRef<ObjectNavigation | null>(null);
  /** Sinalização sublinhada dos objetos editáveis (§7.13). */
  const objectDecorRef = useRef<ObjectDecor | null>(null);
  /* Executar lê a seleção do Monaco: instância do SQL Window, não o estado `sql`. */
  const sqlEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const sqlMonacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const sqlLayoutCleanupRef = useRef<(() => void) | null>(null);
  /** Geração da compilação por aba: editar durante o compile invalida o resultado. */
  const compileSeqRef = useRef<Record<string, number>>({});
  /** Geração da carga do DER por aba: refresh/fechamento descarta respostas antigas. */
  const diagramSeqRef = useRef<Record<string, number>>({});
  /** Época monotônica de DDL estrutural por conexão: uma carga iniciada antes
      do DDL não pode limpar o `stale` marcado durante o voo (§9.6). */
  const ddlEpochRef = useRef<Record<string, number>>({});

  const { okFor, infoFor, noteExternalSqlChange, failFor, ok, info, fail } = useStatusFeed({
    activeTabIdRef,
    patchTab,
    setGlobalStatus,
  });

  useEffect(() => {
    const check = () => {
      const tab = tabsRef.current.find(item => item.id === activeTabIdRef.current);
      const file = tab?.sqlFile;
      if (!tab || !file?.path) return;
      void api()
        .statSqlFile({ path: file.path })
        .then(stat => {
          if (stat?.ok && stat.mtimeMs > (file.mtimeMs ?? 0) + 1) {
            noteExternalSqlChange(tab.id, file.name, stat.mtimeMs);
          }
        })
        .catch(() => {
          /* arquivo removido/sem permissão: o watcher cobre remoção; o próximo
             open/save resolve o restante */
        });
    };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [noteExternalSqlChange, activeTabIdRef, tabsRef]);

  const watchedSqlTabId = activeTabId;
  const watchedSqlPath = useActiveTabField(t => t?.sqlFile?.path ?? null);

  /* Push do fs.watch: um evento por mudança real no arquivo observado. */
  useEffect(() => {
    if (typeof window === 'undefined' || !window.api?.onSqlFileChanged) return;
    return window.api.onSqlFileChanged(event => {
      for (const tab of tabsRef.current) {
        const file = tab.sqlFile;
        if (!file || file.path !== event.path) continue;
        if (event.removed) {
          noteExternalSqlChange(tab.id, file.name, null);
          continue;
        }
        if (event.mtimeMs > (file.mtimeMs ?? 0) + 1) {
          noteExternalSqlChange(tab.id, file.name, event.mtimeMs);
        }
      }
    });
  }, [noteExternalSqlChange, tabsRef]);

  /* Só o arquivo da aba ativa fica observado; ao trocar de aba, o main troca o
     watcher e o stat inicial cobre mudanças ocorridas enquanto ela estava oculta. */
  useEffect(() => {
    if (typeof window === 'undefined' || !window.api?.watchSqlFile) return;
    const client = window.api;
    if (!watchedSqlPath) {
      void client.watchSqlFile({ path: null }).catch(() => undefined);
      return;
    }
    let cancelled = false;
    void client
      .watchSqlFile({ path: watchedSqlPath })
      .then(result => {
        if (cancelled || !watchedSqlTabId) return;
        const current = tabsRef.current.find(item => item.id === watchedSqlTabId);
        const file = current?.sqlFile;
        if (!file || file.path !== watchedSqlPath) return;
        if (result?.missing) {
          noteExternalSqlChange(watchedSqlTabId, file.name, null);
          return;
        }
        if (!result?.ok) return;
        if ((result.mtimeMs ?? 0) > (file.mtimeMs ?? 0) + 1) {
          noteExternalSqlChange(watchedSqlTabId, file.name, result.mtimeMs ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      void client.watchSqlFile({ path: null }).catch(() => undefined);
    };
  }, [watchedSqlTabId, watchedSqlPath, noteExternalSqlChange, tabsRef]);

  /* Popup do Modelo de view: o callback é estável para o ResultsPanel memoizado
     não re-renderizar a cada tecla do SQL Window. */
  const openJoinPopup = useCallback((link: { owner: string; name: string }) => {
    const id = activeTabIdRef.current;
    if (id) setJoinPopup({ tabId: id, owner: link.owner, name: link.name });
  }, [activeTabIdRef]);

  /* Carga do dicionário da aba DER (§9.2): o owner vem da sessão no main; o
     renderer nunca o envia. A geração por aba descarta respostas antigas depois
     de um refresh ou do fechamento da aba. */
  const loadDiagram = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find(item => item.id === tabId);
      if (!tab?.diagram) return;
      const epochAtStart = ddlEpochRef.current[tab.connectionId] ?? 0;
      const seq = (diagramSeqRef.current[tabId] ?? 0) + 1;
      diagramSeqRef.current[tabId] = seq;
      patchTab(tabId, current =>
        current.diagram
          ? { diagram: { ...current.diagram, loading: true, error: null } }
          : {},
      );
      const startedAt = performance.now();
      try {
        const res: any = await api().schemaDiagram(tabId);
        if (diagramSeqRef.current[tabId] !== seq) return;
        const current = tabsRef.current.find(item => item.id === tabId);
        if (!current?.diagram) return;
        if (!res || res.ok === false || !res.diagram) {
          const message = String(res?.error ?? 'O dicionário não devolveu o diagrama.');
          patchTab(tabId, state =>
            state.diagram ? { diagram: { ...state.diagram, error: message } } : {},
          );
          failFor(tabId, `Falha ao ler o dicionário de ${current.diagram.owner}`, new Error(message));
          return;
        }
        const model = res.diagram as SchemaDiagramModel;
        const tables = Array.isArray(model.tables) ? model.tables : [];
        const relations = Array.isArray(model.relations) ? model.relations : [];
        const selected =
          current.diagram.selected !== null &&
          tables.some(table => table.name === current.diagram!.selected)
            ? current.diagram.selected
            : null;
        const elapsedMs = Math.round(performance.now() - startedAt);
        patchTab(tabId, state =>
          state.diagram
            ? {
                diagram: {
                  ...state.diagram,
                  data: model,
                  loading: false,
                  error: null,
                  fetchedAt: model.fetchedAt ?? Date.now(),
                  /* DDL durante o voo marca stale; uma carga iniciada depois
                     do DDL captura a época nova e limpa o chip normalmente. */
                  stale:
                    (ddlEpochRef.current[tab.connectionId] ?? 0) !== epochAtStart,
                  selected,
                },
              }
            : {},
        );
        okFor(
          tabId,
          `Modelo de ${current.diagram.owner}: ${tables.length} tabela(s), ${relations.length} relação(ões) · ${elapsedMs} ms.`,
        );
      } catch (e: any) {
        if (diagramSeqRef.current[tabId] !== seq) return;
        const current = tabsRef.current.find(item => item.id === tabId);
        if (!current?.diagram) return;
        const message = ipcMessage(e);
        patchTab(tabId, state =>
          state.diagram ? { diagram: { ...state.diagram, error: message } } : {},
        );
        failFor(tabId, `Falha ao ler o dicionário de ${current.diagram.owner}`, e);
      } finally {
        if (diagramSeqRef.current[tabId] === seq) {
          patchTab(tabId, state =>
            state.diagram && state.diagram.loading
              ? { diagram: { ...state.diagram, loading: false } }
              : {},
          );
        }
      }
    },
    [failFor, okFor, patchTab, tabsRef],
  );

  /* Setters da aba ativa — o Explorer e o editor sempre editam a aba em foco. */
  const {
    setSql,
    flushSqlCommit,
    discardSqlCommit,
    commitSqlThrottled,
    openSqlFile,
    saveSqlForTab,
    saveSqlFile,
    openSqlFileStable,
    saveSqlFileStable,
  } = useSqlDocuments({
    activeTabIdRef,
    tabsRef,
    draftSqlRef,
    sqlEditorRef,
    patchTab,
    setDraftSql,
    okFor,
    failFor,
    info,
  });

  const setBottom = useCallback(
    (value: BottomTab | ((prev: BottomTab) => BottomTab)) => {
      const id = activeTabIdRef.current;
      if (!id) return;
      setTabs(prev =>
        prev.map(tab =>
          tab.id === id
            ? { ...tab, bottom: typeof value === 'function' ? value(tab.bottom) : value }
            : tab,
        ),
      );
    },
    [activeTabIdRef, setTabs],
  );
  const setObjType = useCallback(
    (value: string) => {
      const id = activeTabIdRef.current;
      if (id) patchTab(id, { objType: value });
    },
    [activeTabIdRef, patchTab],
  );
  /** Descarta a lista em voo e a cacheada; a próxima consulta vem do dicionário. */
  const { clearCompletionCache } = useCompletion({
    activeTabId,
    activeTabIdRef,
    objectDecorRef,
    completionCacheRef,
    completionPromiseRef,
    completionGenRef,
    completionLoaderRef,
    columnCacheRef,
    columnPromiseRef,
    columnLoaderRef,
    packageCacheRef,
    packagePromiseRef,
    packageLoaderRef,
  });

  const refreshAfterExecutionRef = useRef<(tabId: string, list: ScriptStatement[]) => void>(
    () => {},
  );

  const {
    removeTabState,
    removeConnectionTabs,
    makeSessionTab,
    activateSessionTab,
    reorderTabs,
    executeSqlInTab,
    loadResultRows,
    openConnection,
    openDiagramTab,
    openLinkedQuery,
    openCommandWindow,
    setCommandInput,
    commandHistoryStep,
    clearCommandWindow,
    runCommandWindow,
  } = useTabsController({
    activeTabIdRef,
    tabsRef,
    storeRef,
    draftSqlRef,
    sqlEditorRef,
    sqlMonacoRef,
    resultPagesInFlight,
    resultRunSeqRef,
    listSeqRef,
    detailSeqRef,
    diagramSeqRef,
    debugStartSeqRef,
    debugOpSeqRef,
    oracleClient,
    setTabs,
    setActiveTabId,
    setDraftSql,
    setGlobalStatus,
    setConnError,
    setPwPrompt,
    setPwError,
    setSqlHistory,
    sqlHistoryRef,
    setDebugExternal,
    setJoinPopup,
    beginBusyConn,
    endBusyConn,
    discardSqlCommit,
    loadDiagram,
    patchTab,
    info,
    fail,
    okFor,
    failFor,
    refreshAfterExecution: (tabId, list) => refreshAfterExecutionRef.current(tabId, list),
    getCommandTx: () => commandTxRef.current,
  });

  const {
    closeTabWithSqlSave,
    closeTabWithCommit,
    patchProgramOrigin,
    patchExplorerObjectStatus,
    createSourceTab,
    setProgramUnit,
    openSourceEditor,
    flushProgramCommit,
    commitProgramThrottled,
    compileProgram,
    closeTab,
    disconnectConnection,
  } = useProgramController({
    tabsRef,
    setTabs,
    setActiveTabId,
    makeSessionTab,
    activateSessionTab,
    removeTabState,
    removeConnectionTabs,
    saveSqlForTab,
    flushSqlCommit,
    clearCompletionCache,
    patchTab,
    infoFor,
    fail,
    failFor,
    beginBusyConn,
    endBusyConn,
    setGlobalStatus,
    setConnError,
    setPwPrompt,
    setPwError,
    setConfirm,
    setConfirmBusy,
    pendingProgramOpenRef,
    compileSeqRef,
    debugStartSeqRef,
    debugOpSeqRef,
  });

  const {
    loadExplorerGroup,
    loadObjects,
    toggleExplorerType,
    loadMoreExplorerGroup,
    expandAllExplorerTypes,
    loadObjectSection,
    openObject,
    openObjectMenu,
    editExplorerObject,
    openDebugExplorerObject,
    compileExplorerObject,
    refreshExplorersForDdl,
    dropExplorerObject,
    enableJob,
    disableJob,
    runJob,
  } = createExplorerController({
    activeTabIdRef,
    tabsRef,
    setTabs,
    patchTab,
    patchExplorerObjectStatus,
    patchProgramOrigin,
    createSourceTab,
    okFor,
    infoFor,
    failFor,
    clearCompletionCache,
    listSeqRef,
    detailSeqRef,
    ddlEpochRef,
    setExplorerBulk,
    setObjMenu,
    setConfirm,
    setConfirmBusy,
    setPwPrompt,
    setPwError,
  });
  const {
    toggleProgramBreakpoint,
    selectDebugSubprogram,
    removeProgramBreakpoint,
    addDebugWatch,
    removeDebugWatch,
    addDebugOer,
    removeDebugOer,
    clearDebugOer,
    navigateDebugFrame,
    reloadDebugDialogOverload,
    reloadDebugDialogSubprogram,
    closeDebugDialog,
    precompileDebugAtEntry,
    handleDebugFatal,
    runDebugStart,
    startDebugFromDialog,
    debugContinueProgram,
    debugStopProgram,
    debugRunToCursor,
    confirmDebugStop,
    dispatchDebugCommand,
    toggleBreakOnException,
    toggleSkipExternal,
    debugStartProgram,
  } = createDebugController({
    tabsRef,
    patchTab,
    debugDialog,
    skipExternal,
    compileDebugDeps,
    programCursorLineRef,
    debugStartSeqRef,
    debugOpSeqRef,
    debugParamsSeqRef,
    debugDependencyWarningRef,
    debugPrecompileRef,
    debugDepsCacheRef,
    prefs,
    setPrefs,
    compileProgram,
    flushProgramCommit,
    infoFor,
    failFor,
    setDebugDialog,
    setDebugExternal,
    setSkipExternal,
    setConfirm,
    setPwPrompt,
    setPwError,
  });
  const {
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
  } = useConnectionsController({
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
  });

  const {
    run,
    explainPlanInTab,
    refreshAfterExecution,
    executeSqlWithParameters,
    insertRecallSql,
    clearSqlHistory,
    breakExecution,
    handleResultExport,
    markCursorConsumed,
    openLob,
    saveLob,
    closeLobDialog,
    postCellEdit,
    openLobEdit,
    closeClobEdit,
    closeBlobEdit,
    applyClob,
    pickBlobFile,
    applyBlob,
    downloadLobEdit,
    commit,
    commitFor,
    rollback,
    rollbackFor,
  } = createResultsController({
    activeTabIdRef,
    tabsRef,
    resultRunSeqRef,
    resultGridRef,
    pendingPostsRef,
    lobRequestRef,
    sqlParamValuesRef,
    sqlEditorRef,
    detailSeqRef,
    clobEdit,
    blobEdit,
    sqlParamPrompt,
    setClobEdit,
    setBlobEdit,
    setLobDialog,
    setSqlParamPrompt,
    setTxConfirm,
    setRecallOpen,
    setSqlHistory,
    patchTab,
    setSql,
    executeSqlInTab,
    loadDiagram,
    compileProgram,
    ok,
    info,
    fail,
    okFor,
    infoFor,
    failFor,
    clearCompletionCache,
    refreshExplorersForDdl,
    prefs,
  });

  refreshAfterExecutionRef.current = refreshAfterExecution;

  const resolvedKeymap = useMemo(() => resolveKeymap(prefs.keymap), [prefs.keymap]);
  const runRef = useRef(run);
  const explainRef = useRef(explainPlanInTab);
  const keymapRef = useRef<Record<CommandId, string[]>>(resolvedKeymap);
  const breakRef = useRef(breakExecution);
  const openSqlRef = useRef(openSqlFile);
  const saveSqlRef = useRef(saveSqlFile);
  const openCommandWindowRef = useRef(openCommandWindow);
  const runCommandWindowRef = useRef(runCommandWindow);
  /* Command Window envia COMMIT/ROLLBACK pelas mesmas guardas da IDE
     (confirmação configurável, LOBs, edição em voo). O ref guarda a versão
     mais recente dos handlers declarados mais abaixo neste componente. */
  const commandTxRef = useRef({
    confirm: prefs.behavior.confirmCommitRollback,
    commitFor,
    rollbackFor,
    setTxConfirm,
  });
  const commitRef = useRef(commit);
  const rollbackRef = useRef(rollback);
  const dispatchDebugCommandRef = useRef(dispatchDebugCommand);
  // Refs espelham o render atual a cada commit (sem deps): handlers/keymap leem o valor fresco.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    runRef.current = run;
    explainRef.current = explainPlanInTab;
    keymapRef.current = resolvedKeymap;
    breakRef.current = breakExecution;
    openSqlRef.current = openSqlFile;
    saveSqlRef.current = saveSqlFile;
    openCommandWindowRef.current = openCommandWindow;
    runCommandWindowRef.current = runCommandWindow;
    commandTxRef.current = {
      confirm: prefs.behavior.confirmCommitRollback,
      commitFor,
      rollbackFor,
      setTxConfirm,
    };
    commitRef.current = commit;
    rollbackRef.current = rollback;
    dispatchDebugCommandRef.current = dispatchDebugCommand;
  });
  /** Identidade estável para o memo do SqlWorkspace. */
  const onBreakStable = useCallback(() => void breakRef.current(), []);
  const onRecallStable = useCallback(() => setRecallOpen(true), []);

  /* Wiring estável do Monaco da SQL Window para o SqlWorkspace (Task 6 do
     plano): os refs nunca mudam; o objeto também não (useMemo []). */
  /* editExplorerObject é `async function` (identidade nova por render): ref +
     trampoline estável para o memo do SqlWorkspace (Task 6). */
  const editExplorerObjectRef = useRef(editExplorerObject);
  editExplorerObjectRef.current = editExplorerObject;
  const editExplorerObjectStable = useMemo(() => (o: ObjectTarget, opts?: { debug?: boolean }) => editExplorerObjectRef.current(o, opts), []);

  const sqlWiring = useMemo(
    () => ({
      runRef,
      explainRef,
      sqlEditorRef,
      sqlMonacoRef,
      sqlLayoutCleanupRef,
      keywordCaseRef,
      objectCompletionRef,
      columnCompletionRef,
      packageCompletionRef,
      objectNavRef,
      objectDecorRef,
      completionLoaderRef,
      columnLoaderRef,
      packageLoaderRef,
    }),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      /* Registro central: o handler não conhece teclas literais, só comandos. */
      const command = commandForEvent(e, keymapRef.current);
      const overlayOpen = hasOpenOverlay();
      const focusedTarget = e.target as HTMLElement | null;
      const inField = Boolean(
        focusedTarget && /^(INPUT|TEXTAREA|SELECT)$/.test(focusedTarget.tagName),
      );

      if (command === 'app.settings') {
        /* Fechar pelo atalho equivale a Cancelar: descarta a prévia não persistida. */
        e.preventDefault();
        if (e.repeat) return;
        if (settingsOpenRef.current) {
          cancelPrefs();
          setSettingsOpen(false);
          return;
        }
        if (!overlayOpen) setSettingsOpen(true);
        return;
      }
      if (e.defaultPrevented) return;
      if (command) {
        switch (command) {
          case 'app.run':
            {
              /* Command Window ativa: Ctrl+Enter executa o prompt do console,
                 não a SQL Window escondida. */
              const activeTab = tabsRef.current.find(
                item => item.id === activeTabIdRef.current,
              );
              if (activeTab?.command) {
                e.preventDefault();
                void runCommandWindowRef.current(activeTab.id);
                return;
              }
            }
            if (
              shouldBlockRunShortcut({
                repeat: e.repeat,
                overlayOpen,
                targetTagName: focusedTarget?.tagName ?? null,
                isContentEditable: Boolean(focusedTarget?.isContentEditable),
              })
            ) {
              return;
            }
            e.preventDefault();
            void runRef.current();
            return;
          case 'app.explain':
            if (overlayOpen || inField) return;
            e.preventDefault();
            void explainRef.current();
            return;
          case 'app.save':
          case 'app.saveAs':
            if (overlayOpen) return;
            e.preventDefault();
            void saveSqlRef.current(command === 'app.saveAs');
            return;
          case 'app.open':
            if (overlayOpen) return;
            e.preventDefault();
            void openSqlRef.current();
            return;
          case 'app.recall':
            if (overlayOpen || inField) return;
            e.preventDefault();
            setRecallOpen(true);
            return;
          case 'app.commit':
          case 'app.rollback': {
            const tab = tabsRef.current.find(item => item.id === activeTabIdRef.current);
            if (!tab || tab.program || tab.diagram || overlayOpen) return;
            e.preventDefault();
            if (command === 'app.commit') void commitRef.current();
            else void rollbackRef.current();
            return;
          }
          case 'app.break': {
            const tab = tabsRef.current.find(item => item.id === activeTabIdRef.current);
            if (tab?.command && tab.busy === 'run') {
              e.preventDefault();
              void breakRef.current();
              return;
            }
            if (overlayOpen || inField) return;
            if (tab?.busy === 'run') {
              e.preventDefault();
              void breakRef.current();
            }
            return;
          }
          case 'app.newCommandWindow':
            if (overlayOpen) return;
            e.preventDefault();
            openCommandWindowRef.current();
            return;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTabIdRef, cancelPrefs, tabsRef]);

  /* Debug no capture: com o foco dentro do Monaco o keydown é consumido pelo
     editor e não chega ao handler global. O keymap central vale nos dois casos;
     Start × Continue continua decidido pelo estado da sessão. */
  useEffect(() => {
    const onDebugKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      /* IME compondo: a tecla pertence ao texto, não ao debug. */
      if (event.isComposing || event.keyCode === 229) return;
      const target = event.target as HTMLElement | null;
      const inMonaco = Boolean(target?.closest?.('.monaco-editor'));
      const inField = Boolean(target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      /* No Monaco, só o textarea principal libera os atalhos: widgets de busca
         e formulários internos continuam donos da tecla. */
      if (inField && !(inMonaco && target?.tagName === 'TEXTAREA')) return;
      const topOverlayElement = topOverlay();
      if (topOverlayElement && !topOverlayElement.querySelector('.dialog--debug-external')) return;
      const tabId = activeTabIdRef.current;
      const tab = tabsRef.current.find(item => item.id === tabId);
      if (!tabId || !tab?.debug || !tab.program) return;
      const chord = eventChord(event);
      const command = resolveDebugChord(chord, tab.debug!.status, keymapRef.current);
      if (!command) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dispatchDebugCommandRef.current(tabId, command);
    };
    window.addEventListener('keydown', onDebugKey, true);
    return () => window.removeEventListener('keydown', onDebugKey, true);
  }, [activeTabIdRef, tabsRef]);

  /* ---------------------------- Derivados ------------------------------ */

  /* Booleanos/cores por seletor estreito: patchTab alheio não muda estes
     valores e o App não re-renderiza (Task 7 — gate do plano). */
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  const commandActive = useActiveTabField(t => Boolean(t?.command));
  const color = useActiveTabField(t => t?.color);
  const sessionColor = color ? connectionColorVar(color) : 'var(--accent)';
  const lastUsedConnection = useMemo(
    () =>
      store.connections.find(item => item.id === store.meta.lastUsedId) ??
      store.connections[0] ??
      null,
    [store.connections, store.meta.lastUsedId],
  );
  /* O painel de debug permanece enquanto a aba está em modo debug — inclusive
     depois de "encerrado"/erro — para o seletor de subprograma do package
     continuar acessível e permitir um novo Start sem fechar a janela. */
  const debugPanelOpen = useActiveTabField(t => Boolean(t?.debug && t?.program));
  /* Identidade estável: sem memo o efeito de decoração do Monaco recriaria a
     coleção a cada render do App (inclusive digitação no editor). */
  /* Linha fantasma (OCTOBASE_DEBUG_LINE_MAP=1): o breakpoint existe, mas a linha não
     tem instrução; o decorator é tracejado (PRD-006/D). */
  /* Ao voltar de uma Program Window/DER/Command Window, a SQL Window estava
     display:none. Um timer garante o relayout/redraw mesmo com a janela
     Electron sem frames. */
  useEffect(() => {
    if (programActive || diagramActive || commandActive) return;
    const timer = window.setTimeout(() => {
      const editor = sqlEditorRef.current;
      if (!editor?.getModel()) return;
      editor.layout();
      editor.render(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [programActive, diagramActive, commandActive, activeTabId]);

  /* Objeto da aba Fonte/Cabeçalho/Corpo que pode entrar no Program Window. */

  /* Fecha os modais de sessões e de objetos inválidos se a aba capturada
     deixar de existir — assinatura direta do store (o ref mantém o valor do
     estado local sem re-render). */
  const sessionsDialogRef = useRef(sessionsDialog);
  const invalidDialogRef = useRef(invalidDialog);
  useEffect(() => {
    sessionsDialogRef.current = sessionsDialog;
    invalidDialogRef.current = invalidDialog;
  });
  useEffect(
    () =>
      tabStore.subscribe(() => {
        const tabs = tabStore.getState().tabs;
        const dlg = sessionsDialogRef.current;
        if (dlg && !tabs.some(tab => tab.id === dlg.sessionId)) {
          setSessionsDialog(null);
        }
        const inv = invalidDialogRef.current;
        if (inv && !tabs.some(tab => tab.id === inv.sessionId)) {
          setInvalidDialog(null);
        }
      }),
    [],
  );

  /* Explorer: opções dos comboboxes e agrupamento por tipo (colapso por grupo). */

  const tabCountCacheRef = useRef<{ ids: string[]; conns: string[]; value: Record<string, number> }>({
    ids: [],
    conns: [],
    value: {},
  });
  const tabCountById = useTabsSelector(s => {
    const cache = tabCountCacheRef.current;
    let same = s.tabs.length === cache.ids.length;
    if (same) {
      for (let i = 0; i < s.tabs.length; i++) {
        if (s.tabs[i].id !== cache.ids[i] || s.tabs[i].connectionId !== cache.conns[i]) {
          same = false;
          break;
        }
      }
    }
    if (same) return cache.value;
    const counts: Record<string, number> = {};
    const ids: string[] = [];
    const conns: string[] = [];
    for (const tab of s.tabs) {
      ids.push(tab.id);
      conns.push(tab.connectionId);
      counts[tab.connectionId] = (counts[tab.connectionId] ?? 0) + 1;
    }
    tabCountCacheRef.current = { ids, conns, value: counts };
    return counts;
  }, recordsEqual);

  /* Handlers da sidebar de conexões com identidade estável (Task 3 do plano):
     a maioria é `function` declarada no App (identidade nova por render) —
     sincronizadas num ref pós-render e expostas como trampolines; o memo do
     ConnectionSidebar só vê os dados mudarem. */
  const connectionHandlersRef = useRef({
    openNewDialog,
    quickTest,
    openEditDialog,
    duplicateConnection,
    toggleFolder,
    openRenameFolder,
    openNewFolder,
    treeLayout,
    importConnections,
    exportConnections,
    reloadConnections,
    closeTab,
    reorderTabs,
  });
  useEffect(() => {
    connectionHandlersRef.current = {
      openNewDialog,
      quickTest,
      openEditDialog,
      duplicateConnection,
      toggleFolder,
      openRenameFolder,
      openNewFolder,
      treeLayout,
      importConnections,
      exportConnections,
      reloadConnections,
      closeTab,
      reorderTabs,
    };
  });
  const connectionActions = useMemo<ConnectionActions>(
    () => ({
      newDialog: folderId => connectionHandlersRef.current.openNewDialog(folderId),
      connect: c => void openConnection(c.id),
      disconnect: c => void disconnectConnection(c),
      test: c => void connectionHandlersRef.current.quickTest(c),
      edit: c => connectionHandlersRef.current.openEditDialog(c),
      duplicate: c => void connectionHandlersRef.current.duplicateConnection(c),
      delete: c => setConfirm({ kind: 'delete', c }),
      toggleFolder: f => void connectionHandlersRef.current.toggleFolder(f),
      renameFolder: f => connectionHandlersRef.current.openRenameFolder(f),
      deleteFolder: f => setConfirm({ kind: 'folder-delete', f }),
      newFolder: () => connectionHandlersRef.current.openNewFolder(),
      layout: p => void connectionHandlersRef.current.treeLayout(p),
      importList: () => void connectionHandlersRef.current.importConnections(),
      exportList: () => void connectionHandlersRef.current.exportConnections(),
      reload: () => void connectionHandlersRef.current.reloadConnections(),
      selectTab: tabId => tabStore.setActiveTabId(tabId),
      closeTab: tabId => void connectionHandlersRef.current.closeTab(tabId),
      reorderTab: (tabId, toIndex) => connectionHandlersRef.current.reorderTabs(tabId, toIndex),
    }),
    [openConnection, disconnectConnection, setConfirm],
  );

  /* Handlers do Explorer com identidade estável (Task 4 do plano): mesmos
     trampolines sobre ref do connectionActions — a maioria é `function`
     declarada no App. */
  const explorerHandlersRef = useRef({
    expandAllExplorerTypes,
    loadObjects,
    toggleExplorerType,
    loadMoreExplorerGroup,
    loadExplorerGroup,
    openObject,
    openObjectMenu,
    openNewDialog,
  });
  useEffect(() => {
    explorerHandlersRef.current = {
      expandAllExplorerTypes,
      loadObjects,
      toggleExplorerType,
      loadMoreExplorerGroup,
      loadExplorerGroup,
      openObject,
      openObjectMenu,
      openNewDialog,
    };
  });
  const explorerActions = useMemo<ExplorerActions>(
    () => ({
      refresh: opts => explorerHandlersRef.current.loadObjects(opts),
      expandAll: keys => explorerHandlersRef.current.expandAllExplorerTypes(keys),
      toggleType: key => explorerHandlersRef.current.toggleExplorerType(key),
      loadMore: key => explorerHandlersRef.current.loadMoreExplorerGroup(key),
      loadGroup: (type, opts) => explorerHandlersRef.current.loadExplorerGroup(type, opts),
      openObject: o => explorerHandlersRef.current.openObject(o),
      openObjectMenu: (o, x, y) => explorerHandlersRef.current.openObjectMenu(o, x, y),
      newDialog: () => explorerHandlersRef.current.openNewDialog(),
    }),
    [],
  );

  /* Handlers do painel de Saída com identidade estável (Task 5 do plano):
     openLob/openLobEdit/postCellEdit/handleResultExport são `function`
     declaradas no App — trampolines sobre ref sincronizado. */
  const resultsHandlersRef = useRef({ openLob, openLobEdit, postCellEdit, handleResultExport, markCursorConsumed, loadObjectSection });
  useEffect(() => {
    resultsHandlersRef.current = { openLob, openLobEdit, postCellEdit, handleResultExport, markCursorConsumed, loadObjectSection };
  });
  const resultsActions = useMemo<ResultsActions>(
    () => ({
      openLob: (ref, column, sessionId, row) =>
        resultsHandlersRef.current.openLob(ref, column, sessionId, row),
      openLobEdit: (tabId, statementIndex, args) =>
        resultsHandlersRef.current.openLobEdit(tabId, statementIndex, args),
      postCellEdit: (tabId, statementIndex, args) =>
        resultsHandlersRef.current.postCellEdit(tabId, statementIndex, args),
      handleResultExport: event => resultsHandlersRef.current.handleResultExport(event),
      markCursorConsumed: (tabId, statementIndex) =>
        resultsHandlersRef.current.markCursorConsumed(tabId, statementIndex),
      loadSection: (objectPanel, bottom) => resultsHandlersRef.current.loadObjectSection(objectPanel, bottom),
    }),
    [],
  );

  /** Buffers de Program Window alterados e ainda não compilados, por conexão. */
  /* Contagem por seletor com igualdade de conteúdo: patchTab alheio não muda
     os totais e o cache do useTabsSelector devolve a MESMA referência. */
  const dirtyProgramsCacheRef = useRef<{
    ids: string[]; conns: string[]; dirty: boolean[]; value: Record<string, number>;
  }>({ ids: [], conns: [], dirty: [], value: {} });
  const dirtyProgramsById = useTabsSelector(s => {
    const cache = dirtyProgramsCacheRef.current;
    let same = s.tabs.length === cache.ids.length;
    if (same) {
      for (let i = 0; i < s.tabs.length; i++) {
        const dirty = programHasDirtyUnits(s.tabs[i].program);
        if (
          s.tabs[i].id !== cache.ids[i] ||
          s.tabs[i].connectionId !== cache.conns[i] ||
          dirty !== cache.dirty[i]
        ) {
          same = false;
          break;
        }
      }
    }
    if (same) return cache.value;
    const counts: Record<string, number> = {};
    const ids: string[] = [];
    const conns: string[] = [];
    const dirtyFlags: boolean[] = [];
    for (const tab of s.tabs) {
      const dirty = Boolean(programHasDirtyUnits(tab.program));
      ids.push(tab.id);
      conns.push(tab.connectionId);
      dirtyFlags.push(dirty);
      if (dirty) counts[tab.connectionId] = (counts[tab.connectionId] ?? 0) + 1;
    }
    dirtyProgramsCacheRef.current = { ids, conns, dirty: dirtyFlags, value: counts };
    return counts;
  }, recordsEqual);

  /* ------------------------------ View model --------------------------- */

  const preferencesVm = useStableShallowObject({ prefs,
      savedPrefs,
      theme,
      palette,
      monacoTheme,
      previewPrefs,
      applyPrefs,
      cancelPrefs,
      toggleTheme,
      settingsOpen,
      setSettingsOpen,
      skipExternal,
      compileDebugDeps,
      toggleCompileDebugDeps,
  });
  const shellVm = useStableShallowObject({
      clientBlocked,
      oracleClient,
      globalStatus,
      store,
      storeReady,
      connError,
      busyConn,
      connectionActions,
      explorerBulk,
      setObjType,
      explorerActions,
      lastUsedConnection,
      debugPanelOpen,
      programActive,
      diagramActive,
      commandActive,
      sessionColor,
      resolvedKeymap,
      selectDiagramTable,
      openConnection,
      openCommandWindow,
      closeTab,
      closeTabWithSqlSave,
      closeTabWithCommit,
      tabsRef,
      patchTab,
      dirtyProgramsById,
      tabCountById,
  });
  const workspaceVm = useStableShallowObject({
      draftSql,
      setSql,
      commitSqlThrottled,
      editExplorerObject,
      editExplorerObjectStable,
      onBreakStable,
      openSqlFileStable,
      saveSqlFileStable,
      onRecallStable,
      sqlWiring,
      openDiagramTab,
      loadDiagram,
      setCommandInput,
      runCommandWindow,
      clearCommandWindow,
      commandHistoryStep,
      setBottom,
      resultGridRef,
      openSourceEditor,
      openLinkedQuery,
      loadResultRows,
      openJoinPopup,
      resultsActions,
      commitRef,
      rollbackRef,
      commitFor,
      rollbackFor,
  });
  const programVm = useStableShallowObject({
      programCursorLineRef,
      completionLoaderRef,
      columnLoaderRef,
      packageLoaderRef,
      toggleProgramBreakpoint,
      selectDebugSubprogram,
      removeProgramBreakpoint,
      addDebugWatch,
      removeDebugWatch,
      addDebugOer,
      removeDebugOer,
      clearDebugOer,
      navigateDebugFrame,
      reloadDebugDialogOverload,
      reloadDebugDialogSubprogram,
      handleDebugFatal,
      startDebugFromDialog,
      debugContinueProgram,
      debugStopProgram,
      debugRunToCursor,
      confirmDebugStop,
      toggleBreakOnException,
      toggleSkipExternal,
      debugStartProgram,
      commitProgramThrottled,
      compileProgram,
      setProgramUnit,
      debugDialog,
      closeDebugDialog,
      debugExternal,
      setDebugExternal,
  });
  const dialogsVm = useStableShallowObject({
      sessionsDialog,
      setSessionsDialog,
      invalidDialog,
      setInvalidDialog,
      dialog,
      setDialog,
      dialogBusy,
      testing,
      testResult,
      setTestResult,
      dialogError,
      dialogSubmit,
      dialogTest,
      dialogTnsAliases,
      dialogPickTnsAdmin,
      pwPrompt,
      setPwPrompt,
      pwBusy,
      pwError,
      submitPassword,
      folderDialog,
      setFolderDialog,
      folderBusy,
      folderError,
      folderSubmit,
      confirm,
      setConfirm,
      confirmBusy,
      setConfirmBusy,
      confirmTxAction,
      confirmDeleteFolder,
      deleteConnection,
      disconnectConnection,
      txConfirm,
      setTxConfirm,
      sqlParamPrompt,
      setSqlParamPrompt,
      infoFor,
      executeSqlWithParameters,
      sqlHistory,
      recallOpen,
      setRecallOpen,
      insertRecallSql,
      clearSqlHistory,
      objMenu,
      setObjMenu,
      objMenuRef,
      openDebugExplorerObject,
      compileExplorerObject,
      dropExplorerObject,
      enableJob,
      disableJob,
      runJob,
      lobDialog,
      openLob,
      saveLob,
      closeLobDialog,
      clobEdit,
      closeClobEdit,
      retryClobEdit: () => {
        const current = clobEdit;
        if (!current) return;
        void openLobEdit(current.tabId, current.statementIndex, {
          row: { [current.column]: current.ref ?? '' },
          rowId: current.rowId,
          rowNumber: current.rowNumber,
          column: current.column,
          columnEdit: current.edit,
          ref: current.ref,
          anchor: { left: 0, top: 0, width: 0, height: 0 },
        });
      },
      applyClob,
      downloadLobEdit,
      blobEdit,
      pickBlobFile,
      applyBlob,
      closeBlobEdit,
      joinPopup,
      setJoinPopup,
  });
  const viewModel = useStableShallowObject<AppViewModel>({ preferences: preferencesVm, shell: shellVm, workspace: workspaceVm, program: programVm, dialogs: dialogsVm });

  return <AppView vm={viewModel} />;
}
