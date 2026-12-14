import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Editor, { type OnMount } from '@monaco-editor/react';
import { beautify } from './services/beautifier';
import { createSqlCommitScheduler, type SqlCommitScheduler } from './editor/sqlCommit';
import {
  makeProgramCommitId,
  parseProgramCommitId,
  programModelPath,
  resolveProgramUnitText,
} from './editor/programSource';
import { isCompilableSourceType } from './editor/sourceType';
import { monacoRuntime } from './editor/monacoRuntime';
import { SqlWorkspace } from './editor/SqlWorkspace';
import { useCompletion } from './editor/useCompletion';
import { useProgramController } from './editor/useProgramController';
import { useTabsController } from './sessions/useTabsController';
import { useSqlDocuments } from './editor/useSqlDocuments';
import { shouldBlockRunShortcut } from './editor/runShortcutGuard';
import { compareNumberText } from './results/numberText';
import { getOctoBaseApi } from './services/api';
import { clampGridCursor, moveGridCursor, type GridCursor } from './results/gridCursor';
import {
  clampGridSelection,
  extendGridSelection,
  gridSelectionRange,
  isGridCellSelected,
  selectAllGrid,
  selectionDelimitedText,
  startGridSelection,
  type GridSelection,
} from './results/gridSelection';
import { splitScript } from '../electron/sqlSplit';
import { scanSqlParameters, substituteSql, type SqlParameter } from './services/sqlParameters';
import { SqlParametersDialog } from './editor/SqlParametersDialog';
import { RecallDialog } from './editor/RecallDialog';
import {
  addSqlHistory,
  loadSqlHistory,
  saveSqlHistory,
  type SqlHistoryEntry,
} from './services/sqlHistory';
import {
  commandForEvent,
  eventChord,
  resolveKeymap,
  type CommandId,
} from './services/keymap';
import {
  isSqlDocumentDirty,
  sqlDocumentLabel,
  sqlFileNameFromPath,
  type SqlFileRef,
} from './editor/sqlDocument';
import { tabStore } from './state/appStore';
import { useActiveTabField, useTabsSelector } from './state/useTabs';
import { CommandWindow } from './commandWindow/CommandWindow';
import { commandWindowHelp } from './commandWindow/commandRegistry';
import { parseCommandWindowInput } from './commandWindow/commandParser';
import { formatStatementOutput } from './commandWindow/commandFormat';
import { describeObject } from './commandWindow/commandDescribe';
import { historyStep, pushCommandHistory, redactCommandText } from './commandWindow/commandHistory';
import {
  emptyCommandWindowState,
  type CommandWindowLine,
  type CommandWindowState,
} from './commandWindow/types';
import {
  createProgramDoc, compileOrder, applyUnitCompile, programHasDirtyUnits,
  programMatchesTarget, normalizeCompileErrors, unitPathKey,
  type ProgramOrigin, type CompileError, type CompileNotice,
  type ProgramDoc, type ProgramUnit,
} from './services/programDocument';
import {
  statementFeedback,
  type StatementFeedback,
  type StatementOutcome,
} from './services/statementFeedback';
import {
  dateKindForType,
  formatCellValue,
  formatRowsForExport,
  type DataFormats,
} from './services/dataFormats';
import { usePreferences } from './theme/useTheme';
import {
  EDITOR_OPTIONS,
  PLSQL_LANG,
  OCTOBASE_BEFORE_MOUNT,
  RESERVED_WORDS,
  SOURCE_OPTIONS,
  installEditorLayout,
} from './theme/monaco';
import { ConfirmDialog } from './connections/ConfirmDialog';
import { ConnectionDialog } from './connections/ConnectionDialog';
import { ConnectionSidebar, type ConnectionActions } from './connections/ConnectionSidebar';
import { ExplorerPanel, type ExplorerActions } from './explorer/ExplorerPanel';
import { createExplorerController } from './explorer/explorerController';
import { createDebugController } from './debug/debugController';
import { useConnectionsController } from './connections/useConnectionsController';
import { createResultsController } from './results/resultsController';
import { ResultsPanel, type ResultsActions } from './results/ResultsPanel';
import { detailTabs, firstDetailTab, isDetailTab, OBJECT_KIND_LABEL } from './results/detailTabs';
import { isCurrentSequence, pendingAfter } from './results/viewPreload';
import type { BottomTab, DetailTab, ObjectKind } from './results/detailTypes';
import type { ObjectRef } from './types/objectRef';
export type { BottomTab, DetailTab, ObjectKind } from './results/detailTypes';
import { EditorSkeleton, SkeletonGrid } from './ui/Skeletons';
import { FolderDialog } from './connections/FolderDialog';
import { PasswordPrompt } from './connections/PasswordPrompt';
import { ActiveSessionsDialog } from './sessions/ActiveSessionsDialog';
import {
  insertionIndex,
  lastSqlTabForConnection,
  moveTab,
  nextOpenSeq,
  sqlOrdinals,
} from './sessions/tabOrder';
import { connectionColorVar } from './connections/colors';
import { privilegeCrownLabel } from './connections/privilege';
import { DiagramInfoPanel } from './diagram/DiagramInfoPanel';
import { clearCallGraphTab } from './diagram/callGraphCache';
import type {
  DiagramTabState,
  SchemaDiagram as SchemaDiagramModel,
  ViewJoinGraphSection,
} from './diagram/types';
import {
  TYPE_GROUP_LABEL,
  OBJECT_TYPES,
  groupByType,
  isExactExplorerType,
  normalizeType,
  objectTypeMeta,
  type TypeGroup,
} from './explorer/objectTypes';
import { EXPLORER_MAX_LIMIT, EXPLORER_PAGE_SIZE } from './explorer/limits';
import {
  aggregateCounts,
  allTypesExpanded,
  collapseAllTypes,
  expandAllTypes,
  isTypeExpanded,
  matchesTypePattern,
  replaceTypeRows,
  toggleExpandedType,
  totalForType,
} from './explorer/groupExpansion';
import { filterKey, matchesObjectName } from './explorer/nameFilter';
import { canonicalTypeCounts, explorerGroupKey } from './explorer/canonical';
import { installKeywordCase, type KeywordCase } from './editor/keywordCase';
import { installObjectCompletion, type CompletionObject, type ObjectCompletion } from './editor/objectCompletion';
import {
  installObjectNavigation, installObjectOpener, installObjectLinkDecorations,
  type ObjectNavigation, type ObjectDecor, type NavigationObject, type ObjectTarget,
} from './editor/objectNavigation';
import {
  installColumnCompletion,
  type ColumnCompletion,
  type CompletionColumn,
  type CompletionColumnsLoader,
} from './editor/columnCompletion';
import {
  installPackageCompletion,
  type CompletionPackageMember,
  type CompletionPackageMembersLoader,
  type PackageCompletion,
} from './editor/packageCompletion';
import { Combobox, type ComboOption } from './ui/Combobox';
import { ActionButton } from './ui/ActionButton';
import { ExportMenu, type ResultExportEvent } from './results/ExportMenu';
import { CopyMenu } from './results/CopyMenu';
import {
  applyResultPage,
  canLoadMore,
  markResultIncomplete,
} from './results/resultPaging';
import {
  DEFAULT_OVERSCAN,
  DEFAULT_ROW_HEIGHT,
  PAGE_ROWS,
  pageScrollTarget,
  shouldLoadMore,
  virtualWindow,
} from './results/gridVirtualization';
import { CellEditor, type CellEditorHandle, type CellCommitResult } from './results/CellEditor';
import { DateEditorPopover, type DateEditorHandle } from './results/DateEditorPopover';
import { ClobEditorDialog } from './results/ClobEditorDialog';
import { BlobEditorPopover } from './results/BlobEditorPopover';
import {
  captureOriginal,
  editKey,
  journalSize,
  journalForResult,
  journaledRowIds,
  restoreJournal,
  setCellValue,
  type EditJournal,
} from './results/cellEdit';
import { ROW_ID_PROPERTY, type EditColumn, type EditInfo } from '../electron/editTypes';
import type { LobRef } from '../electron/lobContent';
import {
  formatByteSize,
  isLobRef,
  lobLabel,
  LOB_PREVIEW_MAX_CHARS,
} from '../electron/lobContent';
import {
  cachedLinkedQuery,
  type FkRef,
  type LinkedQueryRequest,
} from './results/linkedQuery';
import {
  createDebugState,
  debugBlockedForPackage,
  debugEntryType,
  debugUnitForEditor,
  breakpointProgramForUnit,
  breakpointsForUnit,
  toggleBreakpoint,
  pruneBreakpoints,
  isDebugActive,
  formatSubprogramSignature,
  debugSubprogramLabel,
  debugSubprogramAtLine,
  debugSubprogramForBreakpoints,
  debugSubprogramOptionLabel,
  debugHoverContents,
  isDebugIdentifier,
  classifyDebugStop,
  debugOerStop,
  debugOerLabel,
  debugExceptionLabel,
  parseOerNumber,
  probeSupportsOer,
  type DebugOutValue,
  type DebugParamSnapshot,
  type DebugStatus,
  type DebugTabState,
  type DebugUnitKey,
} from './debug/programDebug';
import {
  debugCommandShortcut,
  debugCommandTitle,
  resolveDebugChord,
  type DebugCommandId,
  type DebugKeymap,
} from './debug/commands';
import { DebugParamsDialog } from './debug/DebugParamsDialog';
import { DebugExternalView } from './debug/DebugExternalView';
import type { DebugFrame } from '../electron/debug/debugModel';
import { normalizeDebugValue } from '../electron/debug/debugModel';
import { renderProbe } from './debug/renderMetrics';
import type { DebugStartValue } from './debug/paramValues';
import type {
  ColorKey,
  ExportResult,
  FolderRecord,
  ImportSummary,
  LayoutPayload,
  OpenResult,
  PrivilegeKey,
  PublicConnection,
  SaveDraft,
  StoreMeta,
  TestResult,
  TnsAliasesResult,
} from './connections/types';
import { DEFAULT_PORT } from './connections/types';
import { BrandMark } from './ui/BrandMark';
import {
  ArtCode,
  ArtConnect,
  ArtGrid,
  IconAlert,
  IconBraces,
  IconBug,
  IconCheck,
  IconChevron,
  IconChevronDown,
  IconChevronUp,
  IconCode,
  IconCompile,
  IconCrown,
  IconDatabase,
  IconDiagram,
  IconHash,
  IconIndent,
  IconLink,
  IconLock,
  IconMoon,
  IconPackage,
  IconPencil,
  IconPlay,
  IconPlug,
  IconPlus,
  IconPrompt,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconStepInto,
  IconStepOut,
  IconStepOver,
  IconStop,
  IconCursor,
  IconEye,
  IconSort,
  IconSun,
  IconTable,
  IconTerminal,
  IconTrash,
  IconTypeBinary,
  IconTypeBool,
  IconTypeDate,
  IconTypeOther,
  IconTypeText,
  IconUndo,
  IconUsers,
  IconX,
} from './ui/icons';
import type {
  Busy,
  ColumnInfo,
  CommandEntry,
  ConfirmState,
  ConnectionsStore,
  DebugDialogState,
  DebugExternalState,
  DebugExternalTarget,
  DebugParameterDescriptor,
  DebugParamsResult,
  DebugStartRequest,
  DebugStopPayload,
  DebugSubprogramDescriptor,
  DialogState,
  DropCascadeMode,
  JoinPopupState,
  LobDialogState,
  ObjectActionJob,
  ObjectDetails,
  ObjectPanel,
  ObjectRow,
  ObjMenuState,
  OpenConnectionOptions,
  OracleClientStatus,
  PatchTab,
  PwPromptState,
  RunInfo,
  ScriptStatement,
  Session,
  SessionTab,
  SqlParamPromptState,
  SourceEditTarget,
  SourceRef,
  Status,
  TableDdl,
  TableData,
  TableSection,
  Tone,
  TxConfirmState,
} from './app/types';
import { asDate, numericColumns } from './results/gridModel';
import { ResultGrid } from './results/ResultGrid';
import { SessionTabBar } from './sessions/SessionTabBar';
import { SourceView, NO_COMPILE_ERRORS, SOURCE_LINE_CAP } from './editor/SourceView';
import { ObjectDetailView } from './results/ObjectDetailView';
import { SidebarPanels, StatusBar, TopbarActions } from './app/AppChrome';
import { recordsEqual, sameStringLists } from './app/pure';
import {
  CommandWindowMount,
  DebugExternalMount,
  DebugMount,
  DiagramMounts,
  ProgramMount,
  SessionTabMount,
} from './app/AppMounts';
import { ProgramWindow } from './editor/ProgramWindow';
import {
  explorerGroupCount,
  explorerTotalForRawCounts,
  isDropEnabledType,
  objectDdlLabel,
  objectDetailsStatus,
  objectKindOf,
  programUnitLabel,
  propertyOf,
  sectionErrors,
} from './app/objectMeta';
import {
  api,
  asPreviewBytes,
  formatDebugReturn,
  formatWhen,
  ipcMessage,
  pick,
  statementAtOffset,
  tokenColor,
  toObjectRow,
  withUiTimeout,
} from './app/helpers';
import { useStatusFeed } from './app/useStatusFeed';
import type {
  BlobEditState,
  CellCommitArgs,
  CellLink,
  CellRect,
  ClobEditState,
  GridDraft,
  LobEditArgs,
  ResultGridHandle,
} from './results/gridModel';

/* Janelas secundárias fora do bundle inicial (React.lazy + Suspense): cada uma
   vira um chunk próprio buscado no primeiro uso — a 1ª abertura (SQL Editor,
   Explorer, abas) não paga o download/parse delas. */

const SettingsDialog = React.lazy(() =>
  import('./settings/SettingsDialog').then(m => ({ default: m.SettingsDialog })),
);
const LobViewerDialog = React.lazy(() =>
  import('./results/LobViewerDialog').then(m => ({ default: m.LobViewerDialog })),
);
const CallModelPanel = React.lazy(() =>
  import('./results/CallModelPanel').then(m => ({ default: m.CallModelPanel })),
);
const ViewJoinDialog = React.lazy(() =>
  import('./diagram/ViewJoinDialog').then(m => ({ default: m.ViewJoinDialog })),
);

/* Probe de re-render (gate do plano estado-por-aba): em DEV conta renders por
   rótulo e expõe window.__renderProbe; em produção import.meta.env.DEV é
   substituído estaticamente pelo Vite e tudo aqui é eliminado no build. */
const DEV = import.meta.env.DEV;
if (DEV) (window as any).__renderProbe = renderProbe;



/* O editor abre vazio; o usuário não recebe SQL de exemplo no primeiro start
   nem ao abrir novas abas. Texto digitado antes de conectar continua preservado
   em `draftSql` e vai para a primeira aba. */
const DEFAULT_SQL = '';
const DEFAULT_STATUS: Status = {
  tone: 'neutral',
  text: 'Sessão não iniciada — crie ou conecte uma conexão salva no painel Conexões.',
};

/* Defaults estáveis para não recriar arrays/objetos a cada render. */
const EMPTY_STRING_LIST: string[] = [];
const EMPTY_NUMBER_RECORD: Record<string, number> = {};
const EMPTY_STRING_RECORD: Record<string, string> = {};


export default function App() {
  if (DEV) renderProbe.bump('App');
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
    const apply = () => {
      const { tabs, activeTabId } = tabStore.getState();
      const tab = tabs.find(item => item.id === activeTabId);
      if (!tab) {
        document.title = 'OctoBase — Oracle IDE';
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
      document.title = `${base}${tab.txPending ? ' · TX' : ''} — OctoBase`;
    };
    apply();
    return tabStore.subscribe(apply);
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(settingsOpen);
  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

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
  /* Contagem estreita: muda só ao abrir/fechar aba — não em patchTab alheio. */
  const tabCount = useTabsSelector(s => s.tabs.length);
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
        for (const key of Object.keys(debugPrecompileRef.current)) {
          if (!liveIds.has(key)) delete debugPrecompileRef.current[key];
        }
        for (const tab of live) {
          if (!tab.program || !tab.debug || tab.debug.status !== 'idle') continue;
          if (debugPrecompileRef.current[tab.id]) continue;
          void precompileDebugAtEntry(tab.id);
        }
      }),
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
    const onDown = (ev: MouseEvent) => {
      if (objMenuRef.current && ev.target instanceof Node && objMenuRef.current.contains(ev.target)) return;
      setObjMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setObjMenu(null);
    };
    const onScroll = () => setObjMenu(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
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
  }, [store.connections]);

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
  }, [noteExternalSqlChange]);

  const watchedSqlTabId = useTabsSelector(s => s.activeTabId);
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
  }, [noteExternalSqlChange]);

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
  }, [watchedSqlTabId, watchedSqlPath, noteExternalSqlChange]);

  /* Popup do Modelo de view: o callback é estável para o ResultsPanel memoizado
     não re-renderizar a cada tecla do SQL Window. */
  const openJoinPopup = useCallback((link: { owner: string; name: string }) => {
    const id = activeTabIdRef.current;
    if (id) setJoinPopup({ tabId: id, owner: link.owner, name: link.name });
  }, []);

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
    [failFor, okFor, patchTab],
  );

  /* Setters da aba ativa — o Explorer e o editor sempre editam a aba em foco. */
  const {
    setSql,
    applySqlCommit,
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
    setTabs,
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
    [],
  );
  const setObjType = useCallback(
    (value: string) => {
      const id = activeTabIdRef.current;
      if (id) patchTab(id, { objType: value });
    },
    [patchTab],
  );
  /** Descarta a lista em voo e a cacheada; a próxima consulta vem do dicionário. */
  const {
    clearCompletionCache,
    loadCompletionObjects,
    loadCompletionColumns,
    loadCompletionPackageMembers,
  } = useCompletion({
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
    appendCommandLines,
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
    confirm,
    setTabs,
    setActiveTabId,
    setDraftSql,
    setGlobalStatus,
    setConnError,
    setPwPrompt,
    setPwError,
    setSqlHistory,
    setTxConfirm,
    setDebugExternal,
    setJoinPopup,
    beginBusyConn,
    endBusyConn,
    discardSqlCommit,
    loadDiagram,
    patchTab,
    ok,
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
    changeProgramSource,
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
    ok,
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
    bumpExplorerSeq,
    loadExplorerCounts,
    loadExplorerGroup,
    loadExplorerSearch,
    loadObjects,
    toggleExplorerType,
    loadMoreExplorerGroup,
    expandAllExplorerTypes,
    loadSource,
    loadObjectDetails,
    loadObjectSection,
    openObject,
    openObjectMenu,
    editExplorerObject,
    openDebugExplorerObject,
    compileExplorerObject,
    markDiagramsStale,
    refreshExplorersForDdl,
    dropExplorerObject,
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
    ok,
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
    changeProgramBreakpoint,
    toggleProgramBreakpoint,
    selectDebugSubprogram,
    removeProgramBreakpoint,
    addDebugWatch,
    removeDebugWatch,
    addDebugOer,
    removeDebugOer,
    clearDebugOer,
    navigateDebugFrame,
    openDebugParams,
    reloadDebugDialogSelection,
    reloadDebugDialogOverload,
    reloadDebugDialogSubprogram,
    prepareDebug,
    precompileDebugAtEntry,
    openExternalUnit,
    handleDebugFatal,
    applyDebugStop,
    runDebugStart,
    startDebugFromDialog,
    debugContinueProgram,
    finishDebugStop,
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
    dialog,
    debugDialog,
    skipExternal,
    compileDebugDeps,
    programCursorLineRef,
    debugStartSeqRef,
    debugOpSeqRef,
    debugDependencyWarningRef,
    debugPrecompileRef,
    debugDepsCacheRef,
    prefs,
    setPrefs,
    compileProgram,
    flushProgramCommit,
    ok,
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
    toDraft,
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
    dialog,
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
    waitPendingPosts,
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
    resultGridRef,
    pendingPostsRef,
    lobRequestRef,
    sqlParamValuesRef,
    sqlEditorRef,
    detailSeqRef,
    clobEdit,
    blobEdit,
    lobDialog,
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
  useEffect(() => {
    runRef.current = run;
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
  const onBreakStable = useCallback(() => {
    void breakRef.current();
  }, []);
  const onRecallStable = useCallback(() => setRecallOpen(true), []);

  /* Wiring estável do Monaco da SQL Window para o SqlWorkspace (Task 6 do
     plano): os refs nunca mudam; o objeto também não (useMemo []). */
  /* editExplorerObject é `async function` (identidade nova por render): ref +
     trampoline estável para o memo do SqlWorkspace (Task 6). */
  const editExplorerObjectRef = useRef(editExplorerObject);
  useEffect(() => {
    editExplorerObjectRef.current = editExplorerObject;
  });
  const editExplorerObjectStable = useMemo(
    () => (o: ObjectTarget, opts?: { debug?: boolean }) => editExplorerObjectRef.current(o, opts),
    [],
  );

  const sqlWiring = useMemo(
    () => ({
      runRef,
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
      const overlayOpen = Boolean(document.querySelector('.overlay'));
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
  }, []);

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
      const overlays = document.querySelectorAll('.overlay');
      const topOverlay = overlays[overlays.length - 1];
      if (topOverlay && !topOverlay.querySelector('.dialog--debug-external')) return;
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
  }, []);

  /* ---------------------------- Derivados ------------------------------ */

  const pwConn = pwPrompt ? store.connections.find(c => c.id === pwPrompt.id) ?? null : null;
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
  /* Uma única SQL Window mantém o layout original sem barra; um Program Window
     ou uma aba DER sozinhos precisam da barra para poder ser fechados. */
  const showTabBar = tabCount > 1 || programActive || diagramActive || commandActive;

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

  /* Fecha o modal de sessões se a aba capturada deixar de existir — assinatura
     direta do store (o ref mantém o valor do estado local sem re-render). */
  const sessionsDialogRef = useRef(sessionsDialog);
  useEffect(() => {
    sessionsDialogRef.current = sessionsDialog;
  });
  useEffect(
    () =>
      tabStore.subscribe(() => {
        const dlg = sessionsDialogRef.current;
        if (dlg && !tabStore.getState().tabs.some(tab => tab.id === dlg.sessionId)) {
          setSessionsDialog(null);
        }
      }),
    [],
  );

  /* Renomear/editar a cor de uma conexão reflete nas abas já abertas. */
  useEffect(() => {
    setTabs(prev => {
      let changed = false;
      const next = prev.map(tab => {
        const conn = store.connections.find(c => c.id === tab.connectionId);
        if (!conn || (conn.name === tab.connectionName && conn.color === tab.color)) return tab;
        changed = true;
        return { ...tab, connectionName: conn.name, color: conn.color };
      });
      if (changed) return next;
      return prev;
    });
  }, [store.connections]);



  /* Explorer: opções dos comboboxes e agrupamento por tipo (colapso por grupo). */

  const tabCountById = useTabsSelector(s => {
    const counts: Record<string, number> = {};
    for (const tab of s.tabs) counts[tab.connectionId] = (counts[tab.connectionId] ?? 0) + 1;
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
  const dirtyProgramsById = useTabsSelector(s => {
    const counts: Record<string, number> = {};
    for (const tab of s.tabs) {
      if (programHasDirtyUnits(tab.program)) counts[tab.connectionId] = (counts[tab.connectionId] ?? 0) + 1;
    }
    return counts;
  }, recordsEqual);


  /* ------------------------------ Render ------------------------------- */

  return (
    <div className={`app${clientBlocked ? ' app--client-error' : ''}`}>
      <div className="aurora" aria-hidden="true">
        <span className="aurora__blob aurora__blob--a" />
        <span className="aurora__blob aurora__blob--b" />
        <span className="aurora__blob aurora__blob--c" />
      </div>
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark">
            <BrandMark size={20} />
          </span>
          <span className="brand__text">
            <span className="brand__title">OctoBase</span>
            <span className="brand__sub">Oracle IDE · thick mode</span>

          </span>
        </div>

        <div className="topbar__actions">
          <TopbarActions commitRef={commitRef} rollbackRef={rollbackRef} />
          <span className="topbar__sep" />
          <button
            className="btn btn--icon"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
            title={theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
          >
            <span className="theme-icon">{theme === 'dark' ? <IconSun /> : <IconMoon />}</span>
          </button>
          <button
            className="btn btn--icon"
            onClick={() => setSettingsOpen(true)}
            aria-label="Preferências"
            title="Preferências · Ctrl+,"
          >
            <IconSettings />
          </button>
        </div>
      </header>

      {oracleClient && !oracleClient.ok && (
        <div className="client-banner" role="alert">
          <div className="client-banner__head">
            <IconAlert />
            <span>Oracle Instant Client indisponível — conexões desabilitadas</span>
            <span className="client-banner__code">{oracleClient.code}</span>
          </div>
          <div className="client-banner__message">{oracleClient.message}</div>
          <div className="client-banner__meta">
            Pasta: <code>{oracleClient.libDir || 'não resolvida'}</code> · Configuração:{' '}
            <code>{oracleClient.configDir || 'não resolvida'}</code>
            {oracleClient.configFiles?.length ? (
              <>
                {' · '}
                {oracleClient.configFiles
                  .map(f => `${f.path.split(/[\\/]/).pop()} ${f.present ? 'presente' : 'ausente'}`)
                  .join(' · ')}
              </>
            ) : null}
          </div>
          {oracleClient.configWarning && (
            <div className="client-banner__warning">{oracleClient.configWarning}</div>
          )}
        </div>
      )}

      <div className="shell">
        <aside
          className={`sidebar${showTabBar ? ' sidebar--tabbed' : ''}${
            debugPanelOpen ? ' sidebar--debug' : ''
          }`}
        >
          <ConnectionSidebar
            connections={store.connections}
            folders={store.folders}
            clientBlocked={clientBlocked}
            errorById={connError}
            busyId={busyConn}
            loading={!storeReady}
            actions={connectionActions}
          />

          <SidebarPanels
            clientBlocked={clientBlocked}
            setObjType={setObjType}
            explorerBulk={explorerBulk}
            lastUsedConnection={lastUsedConnection}
            openConnection={openConnection}
            selectDiagramTable={selectDiagramTable}
            actions={explorerActions}
          />


          <DebugMount
            keymap={resolvedKeymap}
            selectDebugSubprogram={selectDebugSubprogram}
            removeProgramBreakpoint={removeProgramBreakpoint}
            addDebugWatch={addDebugWatch}
            removeDebugWatch={removeDebugWatch}
            navigateDebugFrame={navigateDebugFrame}
            debugContinueProgram={debugContinueProgram}
            removeDebugOer={removeDebugOer}
            handleDebugFatal={handleDebugFatal}
          />
        </aside>

        <main
          className={`workspace${showTabBar ? ' workspace--multi' : ''}${
            programActive ? ' workspace--program' : ''
          }${diagramActive ? ' workspace--diagram' : ''}${
            commandActive ? ' workspace--command' : ''
          }`}
          style={{ '--session-color': sessionColor } as React.CSSProperties}
        >
          <SessionTabMount
            clientBlocked={clientBlocked}
            closeTab={closeTab}
            openConnection={openConnection}
            openCommandWindow={openCommandWindow}
            reorderTabs={reorderTabs}
          />
          {commandActive && (
            <CommandWindowMount
              onInput={setCommandInput}
              onRun={tabId => void runCommandWindow(tabId)}
              onClear={clearCommandWindow}
              onHistory={commandHistoryStep}
              onBreak={onBreakStable}
            />
          )}
          {/* Cada aba DER mantém a própria janela montada (§5.8): trocar para
              SQL e voltar preserva pan/zoom, cards expandidos e busca. A aba
              ativa participa do grid via display:contents; as demais ficam
              display:none, fora do layout e da árvore de acessibilidade. */}
          <DiagramMounts loadDiagram={loadDiagram} selectDiagramTable={selectDiagramTable} />
          <ProgramMount
            monacoTheme={monacoTheme}
            keymap={resolvedKeymap}
            skipExternal={skipExternal}
            compileDeps={compileDebugDeps}
            toggleCompileDeps={toggleCompileDebugDeps}
            programCursorLineRef={programCursorLineRef}
            completionLoaderRef={completionLoaderRef}
            columnLoaderRef={columnLoaderRef}
            packageLoaderRef={packageLoaderRef}
            toggleProgramBreakpoint={toggleProgramBreakpoint}
            debugStartProgram={debugStartProgram}
            debugContinueProgram={debugContinueProgram}
            debugStopProgram={debugStopProgram}
            debugRunToCursor={debugRunToCursor}
            toggleBreakOnException={toggleBreakOnException}
            addDebugOer={addDebugOer}
            removeDebugOer={removeDebugOer}
            clearDebugOer={clearDebugOer}
            toggleSkipExternal={toggleSkipExternal}
            commitProgramThrottled={commitProgramThrottled}
            compileProgram={compileProgram}
            setProgramUnit={setProgramUnit}
          />
          {/* Mantém a SQL Window montada enquanto o fonte está ativo: display:none
              preserva undo/scroll/cursor do Monaco; display:contents devolve os
              dois painéis ao grid quando ela volta a ser a aba ativa. */}
          <div
            className="workspace__sql"
            style={{ display: programActive || diagramActive || commandActive ? 'none' : 'contents' }}
          >
          <SqlWorkspace
            clientBlocked={clientBlocked}
            monacoTheme={monacoTheme}
            draftSql={draftSql}
            commitSqlThrottled={commitSqlThrottled}
            setSql={setSql}
            setSessionsDialog={setSessionsDialog}
            openDiagramTab={openDiagramTab}
            openCommandWindow={openCommandWindow}
            editExplorerObject={editExplorerObjectStable}
            onBreak={onBreakStable}
            onOpenSql={openSqlFileStable}
            onSaveSql={saveSqlFileStable}
            onRecall={onRecallStable}
            keymap={resolvedKeymap}
            wiring={sqlWiring}
          />

          <ResultsPanel
            setBottom={setBottom}
            formats={prefs.dataFormats}
            monacoTheme={monacoTheme}
            resultGridRef={resultGridRef}
            openSourceEditor={openSourceEditor}
            openLinkedQuery={openLinkedQuery}
            loadResultRows={loadResultRows}
            onOpenJoinPopup={openJoinPopup}
            resultsActions={resultsActions}
            ResultGridC={ResultGrid}
            SourceViewC={SourceView}
            ObjectDetailViewC={ObjectDetailView}
            CallModelPanelC={CallModelPanel}
          />
          </div>
        </main>
      </div>

      <StatusBar globalStatus={globalStatus} oracleClient={oracleClient} />

      {joinPopup && (
        <React.Suspense fallback={null}>
          <ViewJoinDialog
            tabId={joinPopup.tabId}
            initial={{ owner: joinPopup.owner, name: joinPopup.name }}
            loadGraph={(owner, name) =>
              api().viewJoinGraph(joinPopup.tabId, owner, name)
            }
            onClose={() => setJoinPopup(null)}
          />
        </React.Suspense>
      )}

      {sessionsDialog && (
        <ActiveSessionsDialog
          sessionId={sessionsDialog.sessionId}
          connectionName={sessionsDialog.connectionName}
          privilege={sessionsDialog.privilege}
          onClose={() => setSessionsDialog(null)}
          onKilled={info => {
            const prefix = 'octobase:';
            if (!info.clientIdentifier?.startsWith(prefix)) return;
            const killedId = info.clientIdentifier.slice(prefix.length);
            if (!killedId || !tabsRef.current.some(tab => tab.id === killedId)) return;
            patchTab(killedId, tab => ({
              serverKilled: true,
              txPending: false,
              busy: null,
              editJournal: {},
              execTabs: tab.execTabs.map(stmt => ({
                ...stmt,
                ...(stmt.edit
                  ? {
                      edit: {
                        ...stmt.edit,
                        expired: true,
                        reason:
                          'Conexão encerrada pelo servidor — feche a aba e abra uma nova sessão.',
                      },
                      cursorId: undefined,
                      more: false,
                    }
                  : {}),
              })),
              status: {
                tone: 'danger',
                text: 'Conexão encerrada pelo servidor. Feche esta aba e abra uma nova sessão.',
              },
            }));
          }}
        />
      )}

      {dialog && (
        <ConnectionDialog
          mode={dialog.mode}
          initial={dialog.draft}
          hasStoredPassword={dialog.hasStoredPassword}
          passwordNeedsReentry={dialog.passwordNeedsReentry}
          existingNames={store.connections.filter(c => c.id !== dialog.draft.id).map(c => c.name)}
          folders={store.folders}
          keyringAvailable={store.meta.keyringAvailable}
          hasOpenSessions={dialog.hasOpenSessions}
          busy={dialogBusy}
          testing={testing}
          clientBlocked={clientBlocked}
          testResult={testResult}
          error={dialogError}
          onSubmit={dialogSubmit}
          onDraftChange={() => setTestResult(null)}
          onTest={dialogTest}
          onLoadTnsAliases={dialogTnsAliases}
          onPickTnsAdmin={dialogPickTnsAdmin}
          onClose={() => setDialog(null)}
        />
      )}

      {folderDialog && (
        <FolderDialog
          mode={folderDialog.mode}
          initialName={folderDialog.folder?.name}
          busy={folderBusy}
          error={folderError}
          onSubmit={name => void folderSubmit(name)}
          onClose={() => setFolderDialog(null)}
        />
      )}

      {debugDialog && (
        <DebugParamsDialog
          owner={debugDialog.owner}
          name={debugDialog.name}
          type={debugDialog.type}
          subprogram={debugDialog.subprogram}
          subprograms={debugDialog.subprograms}
          showSubprogramPicker={debugDialog.showSubprogramPicker}
          parameters={debugDialog.parameters}
          overloads={debugDialog.overloads}
          selectedOverload={debugDialog.overload}
          returnType={debugDialog.returnType}
          busy={debugDialog.loading}
          error={debugDialog.error}
          onSelectSubprogram={reloadDebugDialogSubprogram}
          onSelectOverload={reloadDebugDialogOverload}
          onStart={startDebugFromDialog}
          onClose={() => setDebugDialog(null)}
        />
      )}

      <DebugExternalMount
        debugExternal={debugExternal}
        monacoTheme={monacoTheme}
        keymap={resolvedKeymap}
        setDebugExternal={setDebugExternal}
        debugContinueProgram={debugContinueProgram}
        debugStopProgram={debugStopProgram}
      />

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog
            prefs={prefs}
            saved={savedPrefs}
            scheme={theme}
            palette={palette}
            onChange={previewPrefs}
            onApply={applyPrefs}
            onCancel={() => {
              cancelPrefs();
              setSettingsOpen(false);
            }}
            onOk={() => {
              applyPrefs();
              setSettingsOpen(false);
            }}
          />
        </Suspense>
      )}

      {pwPrompt && pwConn && (
        <PasswordPrompt
          connection={pwConn}
          keyringAvailable={store.meta.keyringAvailable}
          busy={pwBusy}
          error={pwError}
          onSubmit={(password, save) => void submitPassword(password, save)}
          onClose={() => setPwPrompt(null)}
        />
      )}

      {objMenu && (
        createPortal(
          <div
            className="popmenu"
            ref={objMenuRef}
            style={{ left: objMenu.x, top: objMenu.y }}
            role="menu"
            aria-label={`Ações de ${objMenu.o.owner}.${objMenu.o.name} (${objMenu.o.type})`}
          >
            {isCompilableSourceType(objMenu.o.type) && (
              <button
                type="button"
                className="popmenu__item popmenu__item--edit"
                role="menuitem"
                title={`Abrir ${objMenu.o.owner}.${objMenu.o.name} no Program Window e compilar o buffer editado (sessão própria)`}
                onClick={() => {
                  const o = objMenu.o;
                  setObjMenu(null);
                  void editExplorerObject(o);
                }}
              >
                <IconPencil size={14} />
                Editar
              </button>
            )}
            {debugEntryType(objMenu.o.type) && (
              <button
                type="button"
                className="popmenu__item popmenu__item--debug"
                role="menuitem"
                title={`Depurar ${objMenu.o.owner}.${objMenu.o.name} no Program Window em modo debug (package sem corpo não abre)`}
                onClick={() => {
                  const o = objMenu.o;
                  setObjMenu(null);
                  void openDebugExplorerObject(o);
                }}
              >
                <IconBug size={14} />
                Debug
              </button>
            )}
            {isCompilableSourceType(objMenu.o.type) && (
              <button
                type="button"
                className="popmenu__item"
                role="menuitem"
                title={`Recompilar a fonte armazenada de ${objMenu.o.owner}.${objMenu.o.name} numa sessão de DDL própria — os erros abrem na aba Fonte`}
                onClick={() => {
                  const o = objMenu.o;
                  setObjMenu(null);
                  void compileExplorerObject(o);
                }}
              >
                <IconCompile size={14} />
                Compilar
              </button>
            )}
            {isDropEnabledType(objMenu.o.type) && (
              <>
                {isCompilableSourceType(objMenu.o.type) && <span className="popmenu__sep" />}
                <button
                  type="button"
                  className="popmenu__item popmenu__item--danger"
                  role="menuitem"
                  title={`Executar DROP de ${objMenu.o.owner}.${objMenu.o.name} numa sessão de DDL própria`}
                  onClick={() => {
                    const o = objMenu.o;
                    setObjMenu(null);
                    setConfirm({ kind: 'object-drop', o });
                  }}
                >
                  <IconTrash size={14} />
                  Dropar
                </button>
              </>
            )}
          </div>,
          document.body,
        )
      )}

      {confirm && confirm.kind === 'object-drop' && (
        <ConfirmDialog
          tone="danger"
          title={`Dropar ${objectDdlLabel(confirm.o.type).toLowerCase()} ${confirm.o.owner}.${confirm.o.name} (${confirm.o.type})?`}
          body={
            confirm.o.type === 'TABLE'
              ? `A tabela será removida do schema ${confirm.o.owner} com um DROP TABLE — ela vai para a lixeira do banco (recycle bin) e pode ser restaurada se ele estiver habilitado. Chaves estrangeiras dependentes podem recusar o drop.`
              : `O objeto será removido do schema ${confirm.o.owner} imediatamente; a remoção não pode ser desfeita pelo OctoBase.`
          }
          confirmLabel="Dropar"
          busy={confirmBusy}
          onConfirm={() => void dropExplorerObject(confirm.o)}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'object-cascade' && (
        <ConfirmDialog
          tone="warn"
          title={`Dropar ${objectDdlLabel(confirm.o.type).toLowerCase()} ${confirm.o.owner}.${confirm.o.name} e dependências?`}
          body={
            `${confirm.error ? `${confirm.error}\n\n` : ''}` +
            (confirm.mode === 'constraints'
              ? 'Há chaves estrangeiras apontando para este objeto. O drop será repetido com CASCADE CONSTRAINTS para removê-las junto.'
              : 'Há tabelas/objetos dependentes deste type. O drop será repetido com FORCE; os dependentes ficam inválidos.')
          }
          confirmLabel={confirm.mode === 'constraints' ? 'Dropar com cascade constraints' : 'Dropar com force'}
          busy={confirmBusy}
          onConfirm={() => {
            const { o, mode } = confirm;
            void dropExplorerObject(o, undefined, mode);
          }}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'delete' && (
        <ConfirmDialog
          tone={dirtyProgramsById[confirm.c.id] ? 'warn' : 'danger'}
          title={`Excluir "${confirm.c.name}"?`}
          body={
            `${(tabCountById[confirm.c.id] ?? 0) > 0
              ? `Esta conexão tem ${tabCountById[confirm.c.id]} aba(s) de execução ativa(s): todas as sessões serão encerradas antes da exclusão.`
              : 'A conexão será removida da lista. Nada é alterado no banco de dados.'}${
              dirtyProgramsById[confirm.c.id]
                ? ` ${dirtyProgramsById[confirm.c.id]} Program Window(s) têm fontes alteradas e não compiladas; essas edições locais serão descartadas.`
                : ''
            }`
          }
          confirmLabel={dirtyProgramsById[confirm.c.id] ? 'Excluir mesmo assim' : 'Excluir'}
          busy={confirmBusy}
          onConfirm={() => void deleteConnection(confirm.c, false)}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'folder-delete' && (
        <ConfirmDialog
          title={`Excluir a pasta "${confirm.f.name}"?`}
          body="As conexões desta pasta são movidas para a raiz — nenhuma conexão é excluída."
          confirmLabel="Excluir pasta"
          busy={confirmBusy}
          onConfirm={() => void confirmDeleteFolder(confirm.f)}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'program-close' && (
        <ConfirmDialog
          tone="warn"
          title="Fonte alterada e não compilada"
          body={`O buffer de ${confirm.label} tem alterações que ainda não foram compiladas. Fechar a janela descarta essas alterações locais; o objeto no banco permanece como está.`}
          confirmLabel="Fechar sem compilar"
          busy={false}
          onConfirm={() => {
            const tabId = confirm.tabId;
            setConfirm(null);
            void closeTab(tabId, true);
          }}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'debug-close' && (
        <ConfirmDialog
          tone="warn"
          title={confirm.canStop ? 'Debug ativo — encerrar e fechar?' : 'Debug iniciando — aguardar'}
          body={`O debug de ${confirm.label} está ativo. ${
            confirm.canStop
              ? 'Encerrar faz o teardown das sessões alvo/supervisora e ROLLBACK da transação do alvo; a janela será fechada.'
              : 'O Start ainda está em andamento; ao fechar, a requisição é cancelada e as sessões abertas são encerradas assim que o main responder.'
          }${
            confirm.canStop && confirm.dirty
              ? ' O buffer também tem alterações não compiladas, que serão descartadas.'
              : ''
          }`}
          confirmLabel={confirm.canStop ? 'Encerrar debug e fechar' : 'Cancelar Start e fechar'}
          busy={false}
          onConfirm={() => {
            const tabId = confirm.tabId;
            setConfirm(null);
            void closeTab(tabId, true);
          }}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'debug-tx-stop' && (
        <ConfirmDialog
          tone="warn"
          title="Alterações não commitadas no alvo"
          body={`${confirm.message} Encerrar o debug fará ROLLBACK da transação da sessão alvo.`}
          confirmLabel="Encerrar e reverter"
          busy={false}
          onConfirm={() => {
            const tabId = confirm.tabId;
            setConfirm(null);
            void confirmDebugStop(tabId);
          }}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'sql-close' && (
        <ConfirmDialog
          tone="warn"
          title="SQL não salvo"
          body={`O arquivo "${confirm.fileName}" tem alterações não salvas na aba "${confirm.label}".`}
          confirmLabel="Descartar e fechar"
          secondaryLabel="Salvar e fechar"
          busy={confirmBusy}
          onConfirm={() => {
            const tabId = confirm.tabId;
            setConfirm(null);
            void closeTab(tabId, true);
          }}
          onSecondary={() => void closeTabWithSqlSave(confirm.tabId)}
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm && confirm.kind === 'program-discard' && (
        <ConfirmDialog
          tone="warn"
          title="Fontes alteradas e não compiladas"
          body={`${confirm.count} Program Window(s) de "${confirm.c.name}" têm fontes alteradas e não compiladas. Desconectar descarta essas edições locais; os objetos no banco permanecem como estão.`}
          confirmLabel="Desconectar mesmo assim"
          busy={false}
          onConfirm={() => {
            const c = confirm.c;
            setConfirm(null);
            void disconnectConnection(c, false, true);
          }}
          onClose={() => setConfirm(null)}
        />
      )}

      {recallOpen && (
        <RecallDialog
          entries={sqlHistory}
          onPick={insertRecallSql}
          onClear={clearSqlHistory}
          onClose={() => setRecallOpen(false)}
        />
      )}
      {sqlParamPrompt && (
        <SqlParametersDialog
          parameters={sqlParamPrompt.parameters}
          initial={sqlParamPrompt.initial}
          onSubmit={executeSqlWithParameters}
          onClose={() => {
            const prompt = sqlParamPrompt;
            setSqlParamPrompt(null);
            if (prompt) infoFor(prompt.tabId, 'Execução cancelada — parâmetros não informados.');
          }}
        />
      )}
      {txConfirm && (
        <ConfirmDialog
          tone="warn"
          title={txConfirm.action === 'commit' ? 'Confirmar COMMIT?' : 'Confirmar ROLLBACK?'}
          body={
            txConfirm.action === 'commit'
              ? `As alterações da aba "${txConfirm.label}" serão persistidas.`
              : `As alterações da aba "${txConfirm.label}" serão desfeitas.`
          }
          confirmLabel={txConfirm.action === 'commit' ? 'Commit' : 'Rollback'}
          busy={confirmBusy}
          onConfirm={() => {
            const pending = txConfirm;
            setTxConfirm(null);
            setConfirmBusy(true);
            void (pending.action === 'commit'
              ? commitFor(pending.tabId)
              : rollbackFor(pending.tabId)
            ).finally(() => setConfirmBusy(false));
          }}
          onClose={() => setTxConfirm(null)}
        />
      )}
      {confirm && confirm.kind === 'tx' && (
        <ConfirmDialog
          tone="warn"
          title="Alterações não commitadas"
          body={
            confirm.action === 'close-tab'
              ? `Há alterações não commitadas na aba "${confirm.label}". Fechar fará ROLLBACK desta sessão — as outras abas não são afetadas.`
              : confirm.action === 'close-connection'
                ? `Há alterações não commitadas em pelo menos uma aba de "${confirm.name}". Desconectar fará ROLLBACK dessas sessões.${
                    confirm.debugCount
                      ? ` Também encerrará ${confirm.debugCount} debug(s) ativo(s) (rollback).`
                      : ''
                  }`
                : `Há alterações não commitadas nas abas desta conexão. Excluir fará ROLLBACK e encerrará essas sessões.${
                    confirm.debugCount
                      ? ` Também encerrará ${confirm.debugCount} debug(s) ativo(s) (rollback).`
                      : ''
                  }`
          }
          confirmLabel={
            confirm.action === 'close-tab'
              ? 'Rollback e fechar'
              : confirm.action === 'close-connection'
                ? 'Desconectar'
                : 'Excluir mesmo assim'
          }
          secondaryLabel={confirm.action === 'close-tab' ? 'Commit e fechar' : undefined}
          onSecondary={
            confirm.action === 'close-tab'
              ? () => void closeTabWithCommit(confirm.sessionId)
              : undefined
          }
          busy={confirmBusy}
          onConfirm={() => void confirmTxAction()}
          onClose={() => setConfirm(null)}
        />
      )}

      {lobDialog && (
        <Suspense fallback={null}>
          <LobViewerDialog
            column={lobDialog.column}
            lob={lobDialog.ref}
            loading={lobDialog.loading}
            error={lobDialog.error}
            text={lobDialog.text}
            mime={lobDialog.mime}
            size={lobDialog.size}
            truncated={lobDialog.truncated}
            data={lobDialog.data}
            preview={lobDialog.preview}
            reason={lobDialog.reason}
            monacoTheme={monacoTheme}
            onClose={closeLobDialog}
            onDownload={() =>
              void saveLob(lobDialog.sessionId, lobDialog.ref, lobDialog.column, lobDialog.row)
            }
            onRetry={() => void openLob(lobDialog.ref, lobDialog.column, lobDialog.sessionId, lobDialog.row)}
          />
        </Suspense>
      )}

      {clobEdit && (
        <ClobEditorDialog
          column={clobEdit.column}
          rowNumber={clobEdit.rowNumber}
          edit={clobEdit.edit}
          loading={clobEdit.loading}
          error={clobEdit.error}
          text={clobEdit.text}
          size={clobEdit.size}
          truncated={clobEdit.truncated}
          mime={clobEdit.mime}
          onApply={applyClob}
          onCancel={closeClobEdit}
          onDownload={() => void downloadLobEdit('clob')}
        />
      )}

      {blobEdit && (
        <BlobEditorPopover
          column={blobEdit.column}
          rowNumber={blobEdit.rowNumber}
          edit={blobEdit.edit}
          current={blobEdit.ref}
          anchor={blobEdit.anchor}
          onPick={pickBlobFile}
          onApply={applyBlob}
          onDownload={() => void downloadLobEdit('blob')}
          onCancel={closeBlobEdit}
        />
      )}
    </div>
  );
}
