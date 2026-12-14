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
  SourceEditTarget,
  SourceRef,
  Status,
  TableDdl,
  TableData,
  TableSection,
  Tone,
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
/** DDL muda o dicionário: a lista do Code Assistant é recarregada na próxima vez. */
const DDL_RE = /\b(?:create|alter|drop|rename|comment|grant|revoke|truncate)\b/i;
/** DDL estrutural que invalida o DER; os demais verbos ficam a cargo do Atualizar. */
const STRUCTURAL_DDL_VERBS = new Set(['CREATE', 'ALTER', 'DROP', 'RENAME', 'COMMENT']);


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
  const [store, setStore] = useState<{ connections: PublicConnection[]; folders: FolderRecord[]; meta: StoreMeta }>({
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
  const [joinPopup, setJoinPopup] = useState<{
    tabId: string;
    owner: string;
    name: string;
  } | null>(null);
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
  const [txConfirm, setTxConfirm] = useState<{
    action: 'commit' | 'rollback';
    tabId: string;
    label: string;
  } | null>(null);
  const [sqlParamPrompt, setSqlParamPrompt] = useState<{
    tabId: string;
    script: string;
    scope: string;
    lowerHead: boolean;
    parameters: SqlParameter[];
    initial: Record<string, string>;
  } | null>(null);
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

  const okFor = useCallback(
    (id: string, text: string) => patchTab(id, { status: { tone: 'ok', text }, lastError: null }),
    [patchTab],
  );
  const infoFor = useCallback(
    (id: string, text: string) => patchTab(id, { status: { tone: 'neutral', text } }),
    [patchTab],
  );
  /** Alerta de alteração externa no .sql, sem sobrescrever/descartar sozinho. */
  const noteExternalSqlChange = useCallback(
    (tabId: string, name: string, mtimeMs: number | null) => {
      if (mtimeMs == null) {
        infoFor(
          tabId,
          `O arquivo ${name} foi removido do disco — salve para recriá-lo ou abra outro arquivo.`,
        );
        return;
      }
      infoFor(
        tabId,
        `O arquivo ${name} foi alterado no disco — abra novamente (Ctrl+O) para recarregar ou salve para sobrescrever.`,
      );
      /* Marca o mtime visto: o alerta não se repete a cada foco/evento. */
      patchTab(tabId, current =>
        current.sqlFile ? { sqlFile: { ...current.sqlFile, mtimeMs } } : {},
      );
    },
    [infoFor, patchTab],
  );
  const failFor = useCallback(
    (id: string, prefix: string, e: any) => {
      const msg = ipcMessage(e);
      patchTab(id, { status: { tone: 'danger', text: `${prefix}: ${msg}` }, lastError: msg });
    },
    [patchTab],
  );
  const ok = useCallback(
    (text: string) => {
      const id = activeTabIdRef.current;
      if (id) okFor(id, text);
      else setGlobalStatus({ tone: 'ok', text });
    },
    [okFor],
  );
  const info = useCallback(
    (text: string) => {
      const id = activeTabIdRef.current;
      if (id) infoFor(id, text);
      else setGlobalStatus({ tone: 'neutral', text });
    },
    [infoFor],
  );
  const fail = useCallback(
    (prefix: string, e: any, tabId?: string | null) => {
      /* Conexão/CRUD não pertencem à aba ativa: sem tabId explícito, o erro vai
         para a status global e não aparece na aba errada após uma troca. */
      if (tabId) failFor(tabId, prefix, e);
      else {
        const msg = ipcMessage(e);
        setGlobalStatus({ tone: 'danger', text: `${prefix}: ${msg}` });
      }
    },
    [failFor],
  );

  /* Alteração externa do .sql: o watcher do main é o caminho principal; o foco
     da janela continua como fallback (fs.watch pode falhar em alguns mounts). */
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
  const setSql = useCallback(
    (value: string) => {
      const id = activeTabIdRef.current;
      if (id) patchTab(id, { sql: value });
      else setDraftSql(value);
    },
    [patchTab],
  );

  /* Commit do texto com throttle. O SQL Editor é não-controlado: o modelo do
     Monaco é a fonte de verdade e `onChange` só reflete o texto no estado do
     React em lotes. Propagar a cada tecla chamava `patchTab` → `setTabs` e
     re-renderizava o App inteiro (grid, explorer, árvore de conexões), travando
     a thread principal e derrubando/desordenando teclas em máquinas Windows.
     O id da aba é capturado na tecla (não no disparo do timer) para não gravar
     o texto na aba errada após uma troca rápida de aba. */
  const applySqlCommit = useCallback(
    (pending: { id: string | null; value: string }) => {
      if (pending.id) patchTab(pending.id, { sql: pending.value });
      else setDraftSql(pending.value);
    },
    [patchTab],
  );
  /* Scheduler puro do throttle (src/editor/sqlCommit.ts). O commit pendente
     carrega o id capturado na tecla; o scheduler faz flush do pendente de outra
     aba antes de armar a nova janela. */
  const sqlCommitSchedulerRef = useRef<SqlCommitScheduler | null>(null);
  if (!sqlCommitSchedulerRef.current) {
    sqlCommitSchedulerRef.current = createSqlCommitScheduler({ apply: applySqlCommit });
  }
  /* Flush síncrono do pending: usado ao trocar de aba dentro da janela do
     throttle para não sobrescrever o commit da aba anterior. */
  const flushSqlCommit = useCallback(() => sqlCommitSchedulerRef.current!.flush(), []);
  /* Descarta o pending sem aplicar: usado ao fechar a última aba, quando o
     modelo vivo já é a fonte do rascunho. */
  const discardSqlCommit = useCallback(() => sqlCommitSchedulerRef.current!.discard(), []);
  const commitSqlThrottled = useCallback(
    (value: string) => {
      const id = activeTabIdRef.current;
      /* Scratch (sem aba): reflete o rascunho já, para a primeira aba nascer com
         o texto recém-digitado mesmo que conecte antes do throttle disparar. */
      if (!id) draftSqlRef.current = value;
      sqlCommitSchedulerRef.current!.commit({ id, value });
    },
    [],
  );
  /** Abre um .sql na aba ativa (M10). Só SQL Window: Program/DER têm modelo próprio. */
  async function openSqlFile(): Promise<void> {
    const tabId = activeTabIdRef.current;
    const tab = tabId ? tabsRef.current.find(item => item.id === tabId) : null;
    if (!tabId || !tab) {
      info('Abra uma SQL Window antes de carregar um arquivo .sql.');
      return;
    }
    if (tab.program || tab.diagram || tab.command) {
      info('Troque para uma SQL Window para abrir um arquivo .sql.');
      return;
    }
    flushSqlCommit();
    let result: any;
    try {
      result = await api().openSqlFile();
    } catch (e: any) {
      failFor(tabId, 'Falha ao abrir o arquivo SQL', e);
      return;
    }
    if (result?.canceled) return;
    if (activeTabIdRef.current !== tabId) {
      info('A aba ativa mudou — abra o arquivo novamente.');
      return;
    }
    const text = String(result.text ?? '');
    const file: SqlFileRef = {
      path: String(result.path ?? ''),
      name: String(result.name ?? sqlFileNameFromPath(result.path ?? '')),
      baseline: text,
      mtimeMs: Number(result.mtimeMs) || undefined,
    };
    const model = sqlEditorRef.current?.getModel();
    if (model) model.setValue(text);
    else setSql(text);
    patchTab(tabId, { sql: text, sqlFile: file });
    okFor(tabId, `SQL carregado de ${file.path}.`);
  }
  /** Salva a aba em arquivo; `asNew` força o diálogo Salvar como. */
  async function saveSqlForTab(tabId: string, asNew = false): Promise<boolean> {
    if (activeTabIdRef.current === tabId) flushSqlCommit();
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab || tab.program || tab.diagram || tab.command) {
      info('A aba ativa não é uma SQL Window.');
      return false;
    }
    const text = tab.sql;
    let result: any;
    try {
      result = await api().saveSqlFile({
        path: asNew ? null : tab.sqlFile?.path ?? null,
        text,
        suggestedName: tab.sqlFile?.name ?? `query-${tab.session.user || 'sql'}.sql`,
      });
    } catch (e: any) {
      failFor(tabId, 'Falha ao salvar o arquivo SQL', e);
      return false;
    }
    if (result?.canceled) return false;
    const file: SqlFileRef = {
      path: String(result.path ?? ''),
      name: String(result.name ?? sqlFileNameFromPath(result.path ?? '')),
      baseline: text,
      mtimeMs: Number(result.mtimeMs) || undefined,
    };
    patchTab(tabId, { sqlFile: file });
    okFor(tabId, `SQL salvo em ${file.path}.`);
    return true;
  }
  async function saveSqlFile(asNew = false): Promise<void> {
    const tabId = activeTabIdRef.current;
    if (!tabId) {
      info('Abra uma SQL Window antes de salvar.');
      return;
    }
    await saveSqlForTab(tabId, asNew);
  }
  const openSqlFileStable = useCallback(() => {
    void openSqlFile();
  }, []);
  const saveSqlFileStable = useCallback((asNew = false) => {
    void saveSqlFile(asNew);
  }, []);
  useEffect(() => {
    return () => {
      sqlCommitSchedulerRef.current?.dispose();
    };
  }, []);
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
  const clearCompletionCache = useCallback(() => {
    completionGenRef.current++;
    completionCacheRef.current = null;
    completionPromiseRef.current = null;
    columnCacheRef.current.clear();
    columnPromiseRef.current.clear();
    packageCacheRef.current.clear();
    packagePromiseRef.current.clear();
  }, []);

  const completionKey = activeTabId ?? '';
  const loadCompletionObjects = useCallback(async (): Promise<NavigationObject[]> => {
    const sessionId = activeTabIdRef.current;
    if (!sessionId) return [];
    if (completionCacheRef.current?.key === sessionId) return completionCacheRef.current.items;
    if (completionPromiseRef.current) return completionPromiseRef.current;

    /* Uma consulta por sessão; chamadas concorrentes do provider reutilizam a
       mesma promise. Se a aba mudar no meio, a geração invalida o resultado. */
    const gen = completionGenRef.current;
    let p: Promise<NavigationObject[]> = Promise.resolve([]);
    p = api()
      .completionObjects(sessionId)
      .then((raw: any) => {
        const list: NavigationObject[] = (Array.isArray(raw) ? raw : [])
          .map((o: any) => ({
            name: String(o?.name ?? ''),
            type: String(o?.type ?? '').toUpperCase(),
            owner: String(o?.owner ?? ''),
            self: Boolean(o?.self),
          }))
          .filter(o => o.name && o.type);
        if (gen !== completionGenRef.current || activeTabIdRef.current !== sessionId) return [];
        completionCacheRef.current = { key: sessionId, items: list };
        return list;
      })
      .finally(() => {
        if (completionPromiseRef.current === p) completionPromiseRef.current = null;
      });
    completionPromiseRef.current = p;
    return p;
  }, []);

  /* Colunas do alias: uma consulta por tabela/sessão; chamadas concorrentes do
     provider (trigger + digitação) compartilham a mesma promise. */
  const loadCompletionColumns = useCallback<CompletionColumnsLoader>(
    async (owner, table) => {
      const sessionId = activeTabIdRef.current;
      if (!sessionId || !table) return [];
      const key = `${sessionId}:${owner ?? ''}.${table}`;
      const cached = columnCacheRef.current.get(key);
      if (cached) return cached;
      const pending = columnPromiseRef.current.get(key);
      if (pending) return pending;

      const gen = completionGenRef.current;
      let p: Promise<CompletionColumn[]> = Promise.resolve([]);
      p = api()
        .completionColumns(sessionId, owner ?? '', table)
        .then((raw: any) => {
          const list: CompletionColumn[] = (Array.isArray(raw) ? raw : [])
            .map((c: any) => ({
              name: String(c?.name ?? ''),
              type: String(c?.type ?? ''),
              nullable: typeof c?.nullable === 'boolean' ? c.nullable : undefined,
              comment: c?.comment == null ? null : String(c.comment),
            }))
            .filter(c => c.name);
          if (gen !== completionGenRef.current || activeTabIdRef.current !== sessionId) return [];
          columnCacheRef.current.set(key, list);
          return list;
        })
        .finally(() => {
          if (columnPromiseRef.current.get(key) === p) columnPromiseRef.current.delete(key);
        });
      columnPromiseRef.current.set(key, p);
      return p;
    },
    [],
  );

  /* Membros de package: uma consulta por sessão + owner.package. O teste de
     `completionObjects` evita consultar o dicionário em todo `alias.`; se o
     package não está na lista do schema/sinônimos, não há o que completar. */
  const loadCompletionPackageMembers = useCallback<CompletionPackageMembersLoader>(
    async (owner, name) => {
      const sessionId = activeTabIdRef.current;
      if (!sessionId || !name) return [];
      if (!owner) {
        const objects = await loadCompletionObjects().catch(() => []);
        const known = objects.some(o => o.type === 'PACKAGE' && o.name === name);
        if (!known) return [];
      }

      const key = `${sessionId}:${owner ?? ''}.${name}`;
      const cached = packageCacheRef.current.get(key);
      if (cached) return cached;
      const pending = packagePromiseRef.current.get(key);
      if (pending) return pending;

      const gen = completionGenRef.current;
      let p: Promise<CompletionPackageMember[]> = Promise.resolve([]);
      p = api()
        .completionPackageMembers(sessionId, owner ?? '', name)
        .then((raw: any) => {
          const list: CompletionPackageMember[] = (Array.isArray(raw) ? raw : [])
            .map((m: any) => {
              const kind = String(m?.kind ?? '').toUpperCase() as CompletionPackageMember['kind'];
              const parameters: CompletionPackageMember['parameters'] = (
                Array.isArray(m?.parameters) ? m.parameters : []
              )
                .map((p: any) => ({
                  name: String(p?.name ?? ''),
                  type: String(p?.type ?? ''),
                  mode: String(p?.mode ?? 'IN'),
                  position: Number(p?.position) || 0,
                }))
                .filter((p: CompletionPackageMember['parameters'][number]) => p.name);
              return {
                name: String(m?.name ?? ''),
                kind,
                signature: String(m?.signature ?? ''),
                detail: m?.detail == null ? undefined : String(m.detail),
                parameters,
                returnType: m?.returnType == null ? undefined : String(m.returnType),
                overload: m?.overload == null ? null : String(m.overload),
              };
            })
            .filter(
              (m: CompletionPackageMember) =>
                m.name &&
                m.signature &&
                ['PROCEDURE', 'FUNCTION', 'TYPE', 'VARIABLE', 'CONSTANT', 'EXCEPTION'].includes(
                  m.kind,
                ),
            );
          if (gen !== completionGenRef.current || activeTabIdRef.current !== sessionId) return [];
          packageCacheRef.current.set(key, list);
          return list;
        })
        .finally(() => {
          if (packagePromiseRef.current.get(key) === p) packagePromiseRef.current.delete(key);
        });
      packagePromiseRef.current.set(key, p);
      return p;
    },
    [loadCompletionObjects],
  );

  useEffect(() => {
    completionLoaderRef.current = loadCompletionObjects;
    columnLoaderRef.current = loadCompletionColumns;
    packageLoaderRef.current = loadCompletionPackageMembers;
    completionCacheRef.current = null;
    completionPromiseRef.current = null;
    columnCacheRef.current.clear();
    columnPromiseRef.current.clear();
    packageCacheRef.current.clear();
    packagePromiseRef.current.clear();
    if (completionKey) void loadCompletionObjects().catch(() => {});
    /* A lista da sessão chegou/trocou: as marcas do glue ressinchronizam já
       (o load ainda vazio do primeiro install não deixa buraco eterno). */
    objectDecorRef.current?.rescan();
  }, [
    completionKey,
    loadCompletionObjects,
    loadCompletionColumns,
    loadCompletionPackageMembers,
  ]);

  const removeTabState = useCallback((sessionId: string) => {
    clearCallGraphTab(sessionId);
    const prev = tabsRef.current;
    const idx = prev.findIndex(tab => tab.id === sessionId);
    if (idx < 0) return;
    /* Invalida Start/Continue em voo: a aba não pode ressuscitar depois de
       removida (FR-10). */
    debugStartSeqRef.current[sessionId] =
      (debugStartSeqRef.current[sessionId] ?? 0) + 1;
    debugOpSeqRef.current[sessionId] =
      (debugOpSeqRef.current[sessionId] ?? 0) + 1;
    setDebugExternal(current => (current?.tabId === sessionId ? null : current));
    setJoinPopup(current => (current?.tabId === sessionId ? null : current));
    const closing = prev[idx];
    const next = prev.filter(tab => tab.id !== sessionId);
    setTabs(next);
    delete listSeqRef.current[sessionId];
    delete detailSeqRef.current[sessionId];
    delete diagramSeqRef.current[sessionId];
    if (activeTabIdRef.current === sessionId) {
      const nextActive = next[Math.min(idx, next.length - 1)] ?? null;
      setActiveTabId(nextActive?.id ?? null);
      if (!nextActive) {
        /* O texto digitado pode ainda não ter sido commitado (throttle de 150ms);
           lê o modelo vivo do editor para não perder as últimas teclas no rascunho. */
        const live = sqlEditorRef.current?.getModel()?.getValue();
        const draft = live ?? closing.sql;
        /* Descarta um commit pendente do scratch: a leitura do modelo vivo já
           cobre o conteúdo; sem isso o timer sobrescreveria o rascunho. */
        discardSqlCommit();
        draftSqlRef.current = draft;
        setDraftSql(draft);
        /* O modelo do scratch (path 'scratch.sql') é reusado pelo monaco-react e
           o defaultValue só semeia na CRIAÇÃO do modelo: sincroniza o modelo com
           o rascunho para o editor não exibir o buffer velho ao voltar. */
        const monaco = sqlMonacoRef.current;
        const scratchUri = monaco?.Uri.parse('scratch.sql');
        const scratchModel = scratchUri ? monaco?.editor.getModel(scratchUri) : null;
        if (
          scratchModel &&
          scratchModel !== sqlEditorRef.current?.getModel() &&
          scratchModel.getValue() !== draft
        ) {
          scratchModel.setValue(draft);
        }
      }
    }
  }, [discardSqlCommit]);

  const removeConnectionTabs = useCallback(
    (connectionId: string) => {
      const ids = tabsRef.current.filter(tab => tab.connectionId === connectionId).map(tab => tab.id);
      for (const id of ids) removeTabState(id);
    },
    [removeTabState],
  );

  /** Base comum às SQL Windows e Program Windows: uma aba = uma sessão. */
  const makeSessionTab = useCallback(
    (args: { sessionId: string; connectionId: string; user: string; db: string; sql: string; status: Status }): SessionTab => {
      const conn = storeRef.current.connections.find(c => c.id === args.connectionId);
      return {
        id: args.sessionId,
        connectionId: args.connectionId,
        connectionName: conn?.name ?? args.connectionId,
        color: conn?.color ?? 'amethyst',
        privilege: conn?.privilege ?? 'normal',
        session: { user: args.user, db: args.db },
        sql: args.sql,
        sqlFile: null,
        execTabs: [],
        execIdx: 0,
        lastRun: null,
        txPending: false,
        editJournal: {},
        objType: '%',
        nameFilter: '',
        listedFilter: null,
        objects: [],
        expandedTypes: [],
        groupLimits: {},
        groupSqlTypes: {},
        loadingTypes: [],
        objectCounts: {},
        objectTotal: 0,
        source: '',
        sourceErrors: [],
        sourceErrorsAt: null,
        sourceRef: null,
        program: null,
        diagram: null,
        command: null,
        debug: null,
        selected: null,
        objectPanel: null,
        bottom: 'results',
        busy: null,
        lastError: null,
        status: args.status,
      };
    },
    [],
  );

  const activateSessionTab = useCallback((tab: SessionTab) => {
    const next = [...tabsRef.current, tab];
    setTabs(next);
    setActiveTabId(tab.id);
  }, []);

  /** Move a aba no array `tabs`; a posição é só visual, a sessão não muda. */
  const reorderTabs = useCallback((id: string, toIndex: number) => {
    setTabs(prev => {
      const from = prev.findIndex(tab => tab.id === id);
      if (from < 0) return prev;
      const next = moveTab(prev, from, toIndex);
      return next;
    });
  }, []);

  /** Cauda comum de execução: usada pelo Ctrl+Enter e pela linked query de FK.
      O chamador cuida do contexto da aba (Program Window, detalhe, DDL). */
  const executeSqlInTab = useCallback(
    async (
      tabId: string,
      script: string,
      scope = '',
      lowerHead = false,
      options?: { binds?: Record<string, unknown> },
    ): Promise<ScriptStatement[]> => {
      const t0 = performance.now();
      patchTab(tabId, { busy: 'run', bottom: 'results' });
      try {
        const res = (await api().executeScript(tabId, script, options)) ?? {};
        /* Token monotônico: o grid reinicia a ordenação local só numa nova
           execução; páginas anexadas preservam o sort. */
        const runAt = ++resultRunSeqRef.current;
        const list: ScriptStatement[] = (res.statements ?? []).map((s: ScriptStatement) => ({
          ...s,
          runAt,
        }));
        const connectionName =
          tabsRef.current.find(item => item.id === tabId)?.connectionName ?? '';
        const succeeded = list.filter(statement => statement.ok && statement.sql?.trim());
        if (succeeded.length) {
          setSqlHistory(previous => {
            let next = previous;
            const at = Date.now();
            for (const statement of succeeded) {
              next = addSqlHistory(next, { sql: statement.sql, at, connectionName });
            }
            saveSqlHistory(next);
            return next;
          });
        }
        const failed = list.findIndex(s => !s.ok);
        const returned = list.reduce((acc, s) => acc + (s.rows?.length ?? 0), 0);
        const affected = list.reduce((acc, s) => acc + (s.rowsAffected ?? 0), 0);
        const hasMore = list.some(s => s.ok && s.more);
        const patch: Partial<SessionTab> = {
          txPending: Boolean(res.pendingTx),
          execTabs: list,
          execIdx: failed >= 0 ? failed : 0,
          lastRun: { ms: Math.round(performance.now() - t0), rows: returned, affected },
          busy: null,
          lastError: null,
        };
        if (res.txClosed) patch.editJournal = {};
        if (!list.length) {
          patch.status = { tone: 'warn', text: 'Nada para executar — o buffer não tem statements.' };
        } else if (failed >= 0) {
          const msg = list[failed]?.error ?? 'erro no statement';
          patch.lastError = msg;
          patch.status = {
            tone: list.length === 1 ? 'danger' : 'warn',
            text:
              list.length === 1
                ? `Erro na execução: ${msg}`
                : `${scope || 'Script '}interrompido no statement ${failed + 1}: ${msg}`,
          };
        } else {
          const feedback = list
            .filter(s => s.ok)
            .map(s => statementFeedback(s)?.summary)
            .filter((s): s is string => Boolean(s));
          const parts = [
            returned ? `${returned} linha(s) retornada(s)` : null,
            hasMore ? 'mais linhas sob demanda' : null,
            ...feedback,
            !feedback.length && affected ? `${affected} linha(s) afetada(s)` : null,
          ].filter(Boolean);
          const detail = parts.length ? parts.join(', ') : 'sem linhas';
          const head =
            list.length === 1 ? 'Statement executado' : `${list.length} statements executados`;
          patch.status = {
            tone: 'ok',
            text: `${scope}${lowerHead ? head.charAt(0).toLowerCase() + head.slice(1) : head} — ${detail}.`,
          };
        }
        patchTab(tabId, patch);
        return list;
      } catch (e: any) {
        patchTab(tabId, { busy: null, execTabs: [] });
        failFor(tabId, 'Erro na execução', e);
        return [];
      }
    },
    [failFor, patchTab],
  );

  /** Próxima página (200 linhas) do resultado da SQL Window:
      o statement já rodou; o scroll só consome o cursor do main. */
  const loadResultRows = useCallback(
    async (tabId: string, index: number) => {
      const tab = tabsRef.current.find(item => item.id === tabId);
      const current = tab?.execTabs[index];
      if (!current?.cursorId || !canLoadMore(current)) return;
      const cursorId = current.cursorId;
      if (resultPagesInFlight.current.has(cursorId)) return;
      resultPagesInFlight.current.add(cursorId);
      patchTab(tabId, prev => {
        const target = prev.execTabs[index];
        if (!target || target.cursorId !== cursorId) return {};
        return {
          execTabs: prev.execTabs.map((stmt, i) =>
            i === index ? { ...stmt, loadingMore: true } : stmt,
          ),
          status: { tone: 'neutral', text: 'Carregando a próxima página…' },
        };
      });
      try {
        const page = await api().resultPage(tabId, cursorId, current.pageSize);
        patchTab(tabId, prev => {
          const target = prev.execTabs[index];
          /* Outra execução pode ter substituído as abas enquanto a página vinha. */
          if (!target || target.cursorId !== cursorId) return {};
          const next = applyResultPage(target, {
            rows: page?.rows ?? [],
            fetched: Number(page?.fetched) || 0,
            more: Boolean(page?.more),
          });
          const loaded = next.fetched ?? next.rows?.length ?? 0;
          return {
            execTabs: prev.execTabs.map((stmt, i) => (i === index ? next : stmt)),
            status: {
              tone: 'ok',
              text: next.more
                ? `${loaded} linha(s) carregada(s) — (mais…).`
                : `${loaded} linha(s) carregada(s) — fim do resultado.`,
            },
          };
        });
      } catch (error) {
        const message = ipcMessage(error);
        /* Concorrência transitória (runExclusive/NJS-017) não invalida o cursor:
           só libera o carregamento e deixa o usuário tentar de novo. */
        const busy = /já está sendo carregado|está em uso/i.test(message);
        patchTab(tabId, prev => {
          const target = prev.execTabs[index];
          /* Resposta de uma execução antiga: não derruba o cursor do resultado novo. */
          if (!target || target.cursorId !== cursorId) return {};
          if (busy) {
            return {
              execTabs: prev.execTabs.map((stmt, i) =>
                i === index ? { ...stmt, loadingMore: false } : stmt,
              ),
              status: { tone: 'warn', text: message },
            };
          }
          return {
            execTabs: prev.execTabs.map((stmt, i) =>
              i === index ? markResultIncomplete(stmt) : stmt,
            ),
            status: { tone: 'danger', text: `Falha ao buscar mais linhas: ${message}` },
            lastError: message,
          };
        });
      } finally {
        resultPagesInFlight.current.delete(cursorId);
      }
    },
    [patchTab],
  );

  const openConnection = useCallback(
    async (id: string, password?: string, opts: OpenConnectionOptions = {}) => {
      if (oracleClient && !oracleClient.ok) {
        setGlobalStatus({
          tone: 'danger',
          text: 'Oracle Instant Client indisponível — conexões desabilitadas. Veja o diagnóstico no topo.',
        });
        return;
      }
      const busyOp = beginBusyConn(id);
      try {
        const r: OpenResult = await api().connectionsOpen({
          id,
          password,
          role:
            opts.mode === 'diagram'
              ? 'diagram'
              : opts.mode === 'command'
                ? 'command'
                : undefined,
        });
        if (r.status === 'connected') {
          const sessionId = r.sessionId;
          if (!sessionId) throw new Error('O main não devolveu a sessão da nova aba.');
          const tab = makeSessionTab({
            sessionId,
            connectionId: id,
            user: r.user ?? '',
            db: r.db ?? '',
            sql: opts.sql ?? (opts.mode || tabsRef.current.length ? DEFAULT_SQL : draftSqlRef.current),
            /* docs/GUIDELINES.md: o "Default user selection" do Object Browser aceita
               <CURRENT USER>, <ALL USERS> e <CURRENT SCHEMA>. O OctoBase fixa o
               owner no usuário da conexão (decisão local em docs/GUIDELINES.md) e abre o
               Tipo em `%`; o tipo default é `%` por decisão local, para não
               esconder objetos na primeira listagem. */
            status: { tone: 'ok', text: `Conectado como ${r.user}@${r.db} — aba de execução pronta.` },
          });
          if (opts.mode === 'diagram') {
            /* Dono sempre da sessão: o renderer não manda owner (§9.2). */
            const owner = String(r.user ?? '').toUpperCase();
            tab.diagram = {
              owner,
              data: null,
              loading: false,
              error: null,
              fetchedAt: null,
              stale: false,
              selected: null,
              focusToken: 0,
            };
            tab.status = { tone: 'ok', text: `Modelo de ${owner} — consultando o dicionário…` };
          } else if (opts.mode === 'command') {
            tab.command = emptyCommandWindowState();
            tab.status = {
              tone: 'ok',
              text: `Command Window conectada como ${r.user}@${r.db} — digite HELP para os comandos.`,
            };
          } else {
            /* Abas DER/Command não entram na numeração #N das SQL Windows. */
            tab.openSeq = nextOpenSeq(tabsRef.current, id);
          }
          activateSessionTab(tab);
          setConnError(prev => {
            const nextErrors = { ...prev };
            delete nextErrors[id];
            return nextErrors;
          });
          if (opts.mode === 'diagram') {
            void loadDiagram(tab.id);
          } else if (opts.mode === 'command') {
            okFor(tab.id, `Command Window pronta — ${r.user}@${r.db}. Digite HELP para os comandos.`);
          } else if (opts.autoRun && opts.sql) {
            await executeSqlInTab(tab.id, opts.sql, opts.scope ?? 'Linked query — ', false);
          } else {
            okFor(tab.id, `Conectado como ${r.user}@${r.db} — sessão thick ativa.`);
          }
        } else if (r.status === 'need-password') {
          setPwError(null);
          /* `mode` também precisa sobreviver ao prompt: sem isso o DER viraria SQL Window. */
          setPwPrompt({ id, ...(opts.sql || opts.mode ? { open: opts } : {}) });
        } else {
          const msg = r.message ?? 'falha desconhecida';
          setConnError(prev => ({ ...prev, [id]: msg }));
          fail('Falha ao conectar', new Error(msg));
        }
      } catch (e: any) {
        fail('Falha ao conectar', e);
      } finally {
        endBusyConn(busyOp);
      }
    },
    [activateSessionTab, executeSqlInTab, fail, loadDiagram, makeSessionTab, okFor, oracleClient],
  );

  /** Abre (ou reativa) o DER da conexão/owner da SQL Window ativa (§5.1/§9.2).
      Dedupe só entre abas vivas: uma DER `serverKilled` não bloqueia uma nova. */
  const openDiagramTab = useCallback(() => {
    const source = tabsRef.current.find(t => t.id === activeTabIdRef.current);
    if (!source || source.program || source.diagram || source.command) return;
    const owner = source.session.user.toUpperCase();
    const existing = tabsRef.current.find(
      t =>
        t.diagram &&
        !t.serverKilled &&
        t.connectionId === source.connectionId &&
        t.diagram.owner.toUpperCase() === owner,
    );
    if (existing) {
      setActiveTabId(existing.id);
      if (existing.diagram && (existing.diagram.stale || existing.diagram.error)) {
        void loadDiagram(existing.id);
      }
      return;
    }
    void openConnection(source.connectionId, undefined, { mode: 'diagram' });
  }, [loadDiagram, openConnection]);

  /** Abre uma nova sessão da conexão de origem já com o SELECT do registro pai
      e executa na sequência. A aba de origem permanece intacta. */
  const openLinkedQuery = useCallback(
    (req: LinkedQueryRequest) => {
      const source = tabsRef.current.find(t => t.id === activeTabIdRef.current);
      if (!source) {
        info('Conecte uma conexão antes de abrir o registro vinculado.');
        return;
      }
      void openConnection(source.connectionId, undefined, {
        sql: req.sql,
        autoRun: true,
        scope: 'Linked query — ',
      });
    },
    [info, openConnection],
  );

  /** Abre uma Command Window para a conexão da aba ativa. A nova aba tem sessão
      própria, como qualquer outra janela de execução (docs/GUIDELINES.md §2.1). */
  const openCommandWindow = useCallback(() => {
    const source = tabsRef.current.find(tab => tab.id === activeTabIdRef.current);
    if (!source) {
      info('Conecte uma conexão antes de abrir a Command Window.');
      return;
    }
    void openConnection(source.connectionId, undefined, { mode: 'command' });
  }, [info, openConnection]);

  const appendCommandLines = useCallback(
    (tabId: string, entries: CommandEntry[]) => {
      if (!entries.length) return;
      patchTab(tabId, tab => {
        if (!tab.command) return {};
        let seq = tab.command.seq;
        const lines: CommandWindowLine[] = entries.map(entry => ({
          id: ++seq,
          tone: entry.tone,
          text: entry.text,
        }));
        return {
          command: {
            ...tab.command,
            seq,
            lines: [...tab.command.lines, ...lines],
          },
        };
      });
    },
    [patchTab],
  );

  const setCommandInput = useCallback(
    (tabId: string, value: string) => {
      patchTab(tabId, tab =>
        tab.command
          ? { command: { ...tab.command, input: value, historyIndex: null } }
          : {},
      );
    },
    [patchTab],
  );

  const commandHistoryStep = useCallback(
    (tabId: string, delta: -1 | 1) => {
      patchTab(tabId, tab => {
        if (!tab.command) return {};
        const step = historyStep(tab.command.history, tab.command.historyIndex, delta);
        return {
          command: {
            ...tab.command,
            input: step.value,
            historyIndex: step.index,
          },
        };
      });
    },
    [patchTab],
  );

  const clearCommandWindow = useCallback(
    (tabId: string) => {
      patchTab(tabId, tab =>
        tab.command
          ? {
              command: {
                ...tab.command,
                lines: [],
                historyIndex: null,
              },
            }
          : {},
      );
    },
    [patchTab],
  );

  /** Executa o que está no prompt da Command Window. Comandos locais não vão
      ao banco; SQL/EXEC/DESCRIBE/COMMIT/ROLLBACK usam a sessão da aba. */
  const runCommandWindow = useCallback(
    async (tabId: string) => {
      const currentTab = tabsRef.current.find(tab => tab.id === tabId);
      const command = currentTab?.command;
      if (!currentTab || !command || command.busy) return;
      if (currentTab.serverKilled) {
        appendCommandLines(tabId, [
          { tone: 'error', text: 'Sessão encerrada pelo servidor — abra uma nova aba.' },
        ]);
        return;
      }

      const raw = command.input;
      const action = parseCommandWindowInput(raw);
      if (action.kind === 'empty') return;

      const history = pushCommandHistory(command.history, raw);
      const inputEntry: CommandEntry = { tone: 'input', text: redactCommandText(raw).trim() };
      let serverOutput = command.serverOutput;
      const local: CommandEntry[] = [];
      let asyncAction = false;

      switch (action.kind) {
        case 'error':
          local.push({ tone: 'error', text: action.message });
          break;
        case 'help':
          for (const text of commandWindowHelp(action.topic)) {
            local.push({ tone: 'output', text });
          }
          break;
        case 'prompt':
          local.push({ tone: 'output', text: action.text });
          break;
        case 'clear':
          patchTab(tabId, tab =>
            tab.command
              ? {
                  command: {
                    ...tab.command,
                    lines: [],
                    input: '',
                    history,
                    historyIndex: null,
                  },
                }
              : {},
          );
          return;
        case 'setServerOutput':
          serverOutput = action.enabled;
          local.push({ tone: 'meta', text: `SERVEROUTPUT ${serverOutput ? 'ON' : 'OFF'}` });
          break;
        case 'showServerOutput':
          local.push({ tone: 'meta', text: `SERVEROUTPUT ${serverOutput ? 'ON' : 'OFF'}` });
          break;
        case 'commit':
        case 'rollback':
        case 'describe':
        case 'sql':
          asyncAction = true;
          break;
      }

      patchTab(tabId, tab => {
        if (!tab.command) return {};
        let seq = tab.command.seq;
        const lines: CommandWindowLine[] = [inputEntry, ...local].map(entry => ({
          id: ++seq,
          tone: entry.tone,
          text: entry.text,
        }));
        return {
          ...(asyncAction ? { busy: 'run' as const } : {}),
          command: {
            ...tab.command,
            input: '',
            history,
            historyIndex: null,
            serverOutput,
            busy: asyncAction,
            seq,
            lines: [...tab.command.lines, ...lines],
          },
        };
      });
      if (!asyncAction) return;

      const finish = (entries: CommandEntry[], extra: Partial<SessionTab> = {}) => {
        patchTab(tabId, tab => {
          if (!tab.command) return {};
          let seq = tab.command.seq;
          const lines: CommandWindowLine[] = entries.map(entry => ({
            id: ++seq,
            tone: entry.tone,
            text: entry.text,
          }));
          return {
            ...extra,
            busy: null,
            command: {
              ...tab.command,
              busy: false,
              seq,
              lines: [...tab.command.lines, ...lines],
            },
          };
        });
      };

      try {
        switch (action.kind) {
          case 'commit':
          case 'rollback': {
            const label = action.kind === 'commit' ? 'COMMIT' : 'ROLLBACK';
            const tx = commandTxRef.current;
            const live = tabsRef.current.find(tab => tab.id === tabId);
            if (tx.confirm && live?.txPending) {
              tx.setTxConfirm({
                action: action.kind,
                tabId,
                label: live.connectionName,
              });
              finish(
                [{ tone: 'meta', text: `Confirmação de ${label} pendente no diálogo.` }],
                {
                  status: {
                    tone: 'warn',
                    text: `Command Window: confirme o ${label} no diálogo.`,
                  },
                },
              );
              break;
            }
            if (action.kind === 'commit') await tx.commitFor(tabId);
            else await tx.rollbackFor(tabId);
            const after = tabsRef.current.find(tab => tab.id === tabId);
            if (after?.lastError) {
              finish([{ tone: 'error', text: `Erro: ${after.lastError}` }]);
            } else {
              finish([
                {
                  tone: 'meta',
                  text: `${label === 'COMMIT' ? 'Commit' : 'Rollback'} aplicado na sessão desta aba.`,
                },
              ]);
            }
            break;
          }
          case 'describe': {
            const lines = await describeObject(
              async (sql, binds) => {
                const res: any = await api().execute(tabId, sql, binds);
                if (res?.ok === false) {
                  throw new Error(String(res?.error ?? 'falha ao consultar o dicionário'));
                }
                return Array.isArray(res?.rows) ? res.rows : [];
              },
              action.target,
              currentTab.session.user,
            );
            const failed = lines.some(line => line.tone === 'error');
            finish(lines, {
              status: {
                tone: failed ? 'warn' : 'ok',
                text: failed
                  ? `DESCRIBE ${action.target.name}: objeto não encontrado.`
                  : `DESCRIBE ${action.target.name} concluído.`,
              },
              lastError: failed ? `Objeto ${action.target.name} não encontrado.` : null,
            });
            break;
          }
          case 'sql': {
            const res: any = (await api().executeScript(tabId, action.sql)) ?? {};
            const statements: ScriptStatement[] = Array.isArray(res.statements)
              ? res.statements
              : [];
            const lines: CommandEntry[] = [];
            for (const statement of statements) {
              lines.push(
                ...formatStatementOutput(statement, { serverOutput: command.serverOutput }),
              );
            }
            if (!statements.length) {
              lines.push({ tone: 'meta', text: 'Nenhum statement executado.' });
            }
            const failed = statements.find(statement => !statement.ok);
            finish(lines, {
              txPending: Boolean(res.pendingTx),
              ...(res.txClosed ? { editJournal: {} } : {}),
              status: failed
                ? {
                    tone: 'danger',
                    text: `Erro na execução: ${failed.error ?? 'falha desconhecida'}`,
                  }
                : { tone: 'ok', text: 'Command Window: comando executado.' },
              lastError: failed ? String(failed.error ?? 'falha desconhecida') : null,
            });
            refreshAfterExecution(tabId, statements);
            break;
          }
        }
      } catch (error: any) {
        const message = ipcMessage(error);
        finish([{ tone: 'error', text: `Erro: ${message}` }], {
          status: { tone: 'danger', text: `Erro na Command Window: ${message}` },
          lastError: message,
        });
      }
    },
    [appendCommandLines, patchTab],
  );

  /** Sincroniza a origem com o resultado do DDL. `text` só é enviado quando o
      Oracle recebeu a fonte (inclusive inválida); `errors` alimenta os markers
      da aba Fonte/Cabeçalho/Corpo. Falha de transporte mantém origem e erros.
      Assinatura estrutural mínima: nem todo caller tem doc/unit completos
      (Recompile do Explorer passa o ref direto). A unit é quem carrega
      origem/tipo/fonte (documento multi-unit). */
  const patchProgramOrigin = useCallback(
    (
      originTabId: string | null,
      doc: { owner: string; name: string },
      unit: Pick<ProgramUnit, 'origin' | 'type'>,
      outcome: { text?: string; errors?: CompileError[]; errorsAt?: number | null } = {},
    ) => {
      if (!originTabId) return;
      const errors = outcome.errors ?? [];
      const errorsAt = outcome.errorsAt ?? null;
      const text = outcome.text;
      const hasText = text !== undefined;
      const originLabel =
        unit.origin === 'source'
          ? `Fonte de ${doc.owner}.${doc.name}`
          : `${unit.origin === 'package-spec' ? 'Cabeçalho' : 'Corpo'} de ${doc.owner}.${doc.name}`;
      const firstError = errors.find(e => e.line > 0);
      const nextStatus: Status | null = errors.length
        ? {
            tone: 'danger',
            text: `${originLabel}: ${errors.length} erro(s) de compilação${
              firstError ? ` · primeira linha ${firstError.line}` : ''
            }.`,
          }
        : hasText
          ? { tone: 'ok', text: `${originLabel} atualizada após a compilação.` }
          : null;
      patchTab(originTabId, tab => {
        if (tab.program) return {};
        if (unit.origin === 'source') {
          const ref = tab.sourceRef;
          if (!ref || ref.owner !== doc.owner || ref.name !== doc.name || ref.type !== unit.type) {
            return {};
          }
          return {
            ...(hasText ? { source: text as string } : {}),
            sourceErrors: errors,
            sourceErrorsAt: errorsAt,
            ...(nextStatus ? { status: nextStatus } : {}),
          };
        }
        const panel = tab.objectPanel;
        if (
          !panel ||
          panel.kind !== 'PACKAGE' ||
          panel.owner !== doc.owner ||
          panel.name !== doc.name ||
          !panel.details
        ) {
          return {};
        }
        return {
          objectPanel: {
            ...panel,
            details: hasText
              ? {
                  ...panel.details,
                  ...(unit.origin === 'package-spec'
                    ? { spec: text as string }
                    : { body: text as string }),
                }
              : panel.details,
            ...(unit.origin === 'package-spec'
              ? { specErrors: errors, errorsAt }
              : { bodyErrors: errors, errorsAt }),
          },
          ...(nextStatus ? { status: nextStatus } : {}),
        };
      });
    },
    [patchTab],
  );

  /** O Explorer lista STATUS do dicionário e guarda a listagem
      em memória por aba. Sem este patch a linha só ficaria vermelha depois de
      reconsultar o dicionário (Enter, troca de filtro ou reabertura do app). O
      objeto é atualizado em todas as abas SQL da mesma conexão, não só na
      origem; vermelho + chip é decisão local de UI, não uma cor documentada. */
  const patchExplorerObjectStatus = useCallback(
    (connectionId: string, owner: string, name: string, type: string, invalid: boolean) => {
      setTabs(prev => {
        let changed = false;
        const next = prev.map(tab => {
          if (tab.connectionId !== connectionId || tab.program || tab.diagram || tab.command) return tab;
          let rowChanged = false;
          const objects = tab.objects.map(row => {
            /* O Explorer representa o package como um único objeto; compilar o
               corpo deve marcar a linha PACKAGE como inválida. */
            const sameType =
              row.type === type || (type === 'PACKAGE BODY' && row.type === 'PACKAGE');
            if (row.owner !== owner || row.name !== name || !sameType || row.invalid === invalid) {
              return row;
            }
            rowChanged = true;
            return { ...row, invalid };
          });
          if (!rowChanged) return tab;
          changed = true;
          return { ...tab, objects };
        });
        if (!changed) return prev;
        return next;
      });
    },
    [],
  );

  /** Abre a sessão própria do Program Window. Uma sessão separada garante que o
      commit implícito do DDL de compilação não confirme a transação da SQL Window. */
  const createSourceTab = useCallback(
    async (target: SourceEditTarget, password?: string) => {
      /* FR-2: package sem corpo não entra no modo debug — nada executável no
         Probe. Só bloqueia quando a ausência é conhecida (companion presente e
         vazio); alvo vindo da aba Fonte sem companion é completado antes. */
      if (target.debug && debugBlockedForPackage(target)) {
        infoFor(target.originTabId, `Package sem corpo — nada a depurar em ${target.owner}.${target.name}.`);
        return;
      }
      if (target.debug) {
        /* P3/Decisão 2: o v1 só depura o próprio schema. */
        const origin = tabsRef.current.find(item => item.id === target.originTabId);
        const user = origin?.session.user;
        if (user && target.owner.toUpperCase() !== user.toUpperCase()) {
          infoFor(
            target.originTabId,
            `Debug v1 só no próprio schema (${user}); ${target.owner}.${target.name} é externo.`,
          );
          return;
        }
      }

      /* FR-3: dedupe também neste caminho (popmenu do Explorer, Ctrl+Click e
         retomada por senha). `openSourceEditor` já deduplica, mas o fluxo
         direto do Explorer não passava por lá. */
      const existing = tabsRef.current.find(
        item =>
          item.program &&
          item.connectionId === target.connectionId &&
          programMatchesTarget(item.program, {
            owner: target.owner,
            name: target.name,
            type: target.type,
          }),
      );
      if (existing) {
        if (target.debug) {
          const body = existing.program?.units.find(unit => unit.type === 'PACKAGE BODY');
          if (target.type === 'PACKAGE' && (!body || !body.enabled)) {
            infoFor(target.originTabId, `Package sem corpo — nada a depurar em ${target.owner}.${target.name}.`);
            return;
          }
          if (!existing.debug) {
            patchTab(existing.id, {
              debug: createDebugState({
                owner: target.owner,
                name: target.name,
                type: target.type,
              }),
            });
          }
        }
        if (target.origin === 'package-body') {
          patchTab(existing.id, item => {
            const idx = item.program?.units.findIndex(
              unit => unit.type === 'PACKAGE BODY' && unit.enabled,
            ) ?? -1;
            return idx > 0 && item.program
              ? { program: { ...item.program, unitIdx: idx } }
              : {};
          });
        }
        setActiveTabId(existing.id);
        return;
      }

      const openKey = `${target.connectionId}|${target.owner}|${target.name}`;
      const pending = pendingProgramOpenRef.current.get(openKey);
      if (pending) {
        /* Duplo clique ou Editar→Debug enquanto a conexão abre: não abre uma
           segunda janela; atualiza a intenção e avisa o usuário. */
        pending.debug = pending.debug || Boolean(target.debug);
        if (target.origin === 'package-body') pending.origin = 'package-body';
        infoFor(
          target.originTabId,
          `Abrindo ${target.owner}.${target.name} — aguarde a conexão da janela.`,
        );
        return;
      }
      pendingProgramOpenRef.current.set(openKey, {
        debug: Boolean(target.debug),
        origin: target.origin,
      });

      const busyOp = beginBusyConn(target.connectionId);
      try {
        const r: OpenResult = await api().connectionsOpen({
          id: target.connectionId,
          password,
          role: 'program',
        });
        if (r.status === 'connected') {
          const sessionId = r.sessionId;
          if (!sessionId) throw new Error('O main não devolveu a sessão do editor.');
          const tab = makeSessionTab({
            sessionId,
            connectionId: target.connectionId,
            user: r.user ?? '',
            db: r.db ?? '',
            sql: DEFAULT_SQL,
            status: {
              tone: 'ok',
              text: `Program Window: ${target.owner}.${target.name} (${target.type}) aberto para edição.`,
            },
          });
          tab.program = createProgramDoc(
            {
              origin: target.origin,
              owner: target.owner,
              name: target.name,
              type: target.type,
              source: target.source,
              originTabId: target.originTabId,
            },
            target.companion,
          );
          const intent = pendingProgramOpenRef.current.get(openKey);
          if (intent?.debug) {
            tab.debug = createDebugState({
              owner: target.owner,
              name: target.name,
              type: target.type,
            });
          }
          if (intent?.origin === 'package-body' && tab.program) {
            const bodyIdx = tab.program.units.findIndex(
              unit => unit.type === 'PACKAGE BODY' && unit.enabled,
            );
            if (bodyIdx > 0) tab.program = { ...tab.program, unitIdx: bodyIdx };
          }
          activateSessionTab(tab);
          setConnError(prev => {
            const nextErrors = { ...prev };
            delete nextErrors[target.connectionId];
            return nextErrors;
          });
        } else if (r.status === 'need-password') {
          setPwError(null);
          setPwPrompt({ id: target.connectionId, source: target });
          infoFor(target.originTabId, 'Informe a senha para abrir a sessão do editor de fonte.');
        } else {
          const msg = r.message ?? 'falha desconhecida';
          setConnError(prev => ({ ...prev, [target.connectionId]: msg }));
          failFor(target.originTabId, 'Falha ao abrir o editor de fonte', new Error(msg));
        }
      } catch (e: any) {
        failFor(target.originTabId, 'Falha ao abrir o editor de fonte', e);
      } finally {
        pendingProgramOpenRef.current.delete(openKey);
        endBusyConn(busyOp);
      }
    },
    [activateSessionTab, failFor, infoFor, makeSessionTab, patchTab],
  );

  /** Troca a sub-aba de unit ativa do documento.
      Declarada antes de openSourceEditor/compileProgram, que a consomem. */
  const setProgramUnit = useCallback(
    (tabId: string, idx: number) => {
      patchTab(tabId, tab => {
        if (!tab.program) return {};
        const unit = tab.program.units[idx];
        if (!unit || !unit.enabled || idx === tab.program.unitIdx) return {};
        return { program: { ...tab.program, unitIdx: idx } };
      });
    },
    [patchTab],
  );

  const openSourceEditor = useCallback(
    (target: SourceEditTarget) => {
      /* Dedupe pelo documento, não pelo type: a janela multi-unit do package casa
         com pedido PACKAGE ou PACKAGE BODY; procedure não casa com spec. */
      const existing = tabsRef.current.find(
        t =>
          t.program &&
          t.connectionId === target.connectionId &&
          programMatchesTarget(t.program, { owner: target.owner, name: target.name, type: target.type }),
      );
      if (existing) {
        if (target.debug) {
          /* FR-2/FR-3: a mesma janela é reusada; se ela foi aberta só para
             edição, passa a modo debug sem perder o buffer. Package sem corpo
             nunca é promovido. */
          const body = existing.program?.units.find(unit => unit.type === 'PACKAGE BODY');
          if (target.type === 'PACKAGE' && (!body || !body.enabled)) {
            infoFor(target.originTabId, `Package sem corpo — nada a depurar em ${target.owner}.${target.name}.`);
            return;
          }
          if (!existing.debug) {
            patchTab(existing.id, {
              debug: createDebugState({
                owner: target.owner,
                name: target.name,
                type: target.type,
              }),
            });
          }
        }
        /* Fonte já aberta recebe o foco; pedido vindo do Corpo posiciona a
           sub-aba do Corpo (a abertura só decide o foco uma vez, §4.1). */
        if (target.origin === 'package-body') setProgramUnit(existing.id, 1);
        setActiveTabId(existing.id);
        return;
      }
      /* Pedido de package SEM companion (Editar da aba Fonte: só uma parte
         carregada) é completado aqui — §7.8 exige montar o documento com as
         DUAS unidades; assim a fonte já aberta nunca congela uma janela 1-unit.
         A parte vinda da aba Fonte preserva o foco pela origem. */
      if ((target.type === 'PACKAGE' || target.type === 'PACKAGE BODY') && !target.companion) {
        void (async () => {
          try {
            patchTab(target.originTabId, { busy: 'source' });
            const otherType = target.type === 'PACKAGE' ? 'PACKAGE BODY' : 'PACKAGE';
            const other = String((await api().source(target.originTabId, target.owner, target.name, otherType)) ?? '');
            if (target.type === 'PACKAGE') {
              /* A Fonte tinha o Cabeçalho: ele continua primary, com o foco. */
              await createSourceTab({ ...target, companion: { type: otherType, source: other } });
            } else {
              /* A Fonte tinha o Corpo: Cabeçalho vem do fetch e o foco segue. */
              await createSourceTab({
                ...target,
                origin: 'package-body',
                type: 'PACKAGE',
                source: other,
                companion: { type: 'PACKAGE BODY', source: target.source },
              });
            }
          } catch (e: any) {
            failFor(target.originTabId, 'Falha ao abrir o editor de fonte', e);
          } finally {
            patchTab(target.originTabId, { busy: null });
          }
        })();
        return;
      }
      void createSourceTab(target);
    },
    [createSourceTab, failFor, patchTab, setProgramUnit],
  );

  /** Editar invalida uma compilação em voo e limpa marcadores antigos — só da
      unit alterada (multi-unit, docs/GUIDELINES.md). */
  const changeProgramSource = useCallback(
    (tabId: string, unitIdx: number, value: string) => {
      const tab = tabsRef.current.find(t => t.id === tabId);
      if (!tab?.program) return;
      compileSeqRef.current[tabId] = (compileSeqRef.current[tabId] ?? 0) + 1;
      const changed = tab.program.units[unitIdx];
      if (!changed) return;
      const dirty = value !== changed.original;
      const unitLabel = programUnitLabel(changed.type);
      /* Breakpoint que ficou depois do fim do buffer é descartado (não
         reposicionado): o estado e a decoração não podem divergir (M1). */
      const debugUnit = debugUnitForEditor(tab.program, unitIdx);
      const lineCount = value.split('\n').length;
      const prunedDebug =
        tab.debug && debugUnit
          ? pruneBreakpoints(tab.debug, debugUnit, lineCount)
          : tab.debug;
      const debugPatch =
        prunedDebug && prunedDebug !== tab.debug ? { debug: prunedDebug } : {};
      patchTab(tabId, {
        program: {
          ...tab.program,
          compiling: false,
          units: tab.program.units.map((u, i) =>
            i === unitIdx
              ? { ...u, text: value, dirty, errors: [], errorsAt: null, notice: null }
              : u,
          ),
        },
        ...debugPatch,
        lastError: null,
        status: {
          tone: 'neutral',
          text: dirty
            ? `${unitLabel} de ${tab.program.owner}.${tab.program.name} alterada — não compilada.`
            : `${unitLabel} de ${tab.program.owner}.${tab.program.name} sem alterações.`,
        },
      });
    },
    [patchTab],
  );

  /* Commit throttled do Program Window — mesmo scheduler puro do SQL Editor
     (src/editor/sqlCommit.ts): o Monaco edita livre e o estado só re-renderiza
     ~150ms depois (antes, cada tecla rodava changeProgramSource → patchTab →
     re-render do App inteiro). O id composto `aba|unit` é capturado na tecla:
     trocar de unit/aba muda o id e o scheduler faz flush do pendente anterior,
     então o texto digitado nunca se perde. */
  const programCommitSchedulerRef = useRef<SqlCommitScheduler | null>(null);
  if (!programCommitSchedulerRef.current) {
    programCommitSchedulerRef.current = createSqlCommitScheduler({
      apply: pending => {
        const target = parseProgramCommitId(pending.id);
        if (target) changeProgramSource(target.tabId, target.unitIdx, pending.value);
      },
    });
  }
  /* Flush síncrono do pendente: usado antes de compilar/fechar, quando o
     estado precisa refletir a última tecla (guardas de dirty, `original`). */
  const flushProgramCommit = useCallback(() => programCommitSchedulerRef.current!.flush(), []);
  const commitProgramThrottled = useCallback((tabId: string, unitIdx: number, value: string) => {
    programCommitSchedulerRef.current!.commit({ id: makeProgramCommitId(tabId, unitIdx), value });
  }, []);
  useEffect(() => {
    return () => {
      programCommitSchedulerRef.current?.dispose();
    };
  }, []);

  /** Compila o DOCUMENTO: todas as units habilitadas em sequência
      (spec primeiro), independente da unit ativa; em erro a compilação termina,
      o foco vai à unit falha e a linha é revelada. Sem salvar: o DDL sai da
      sessão própria da janela. */
  const compileProgram = useCallback(
    async (tabId: string, opts?: { forDebug?: boolean }): Promise<boolean> => {
      /* Aplica o commit pendente (~150ms) antes de ler o documento: `original`,
         dirty e as units precisam da última tecla. */
      flushProgramCommit();
      const tab = tabsRef.current.find(t => t.id === tabId);
      const start = tab?.program;
      if (!tab || !start) return false;
      if (tab.serverKilled) {
        infoFor(tabId, 'Conexão encerrada pelo servidor — abra uma nova aba.');
        return false;
      }
      if (!compileOrder(start).length) return false;
      const gen = (compileSeqRef.current[tabId] ?? 0) + 1;
      compileSeqRef.current[tabId] = gen;
      const label = (u: ProgramUnit) => `${start.owner}.${start.name} (${programUnitLabel(u.type)})`;
      /* Índice da unit em voo: o catch de IPC sabe responder a quem falhou. */
      let flyingIdx = -1;
      /* Submissões concluídas no ciclo: difere "concluído com sucesso" de
         "nada foi submetido" (todas as units vazias — status honesto). */
      let submittedCount = 0;

      /* O ciclo recomeça sem erros nas units habilitadas; Corpo ausente preserva estado. */
      patchTab(tabId, {
        program: {
          ...start,
          compiling: true,
          units: start.units.map((u, i) =>
            compileOrder(start).some(r => r.idx === i) ? { ...u, errors: [], errorsAt: null, notice: null } : u,
          ),
        },
        lastError: null,
      });

      try {
        for (const { idx, unit } of compileOrder(start)) {
          if (compileSeqRef.current[tabId] !== gen) return false;
          /* Texto vivo do modelo (o estado é throttled): a unit exibida tem
             modelo aberto; as demais caem no estado — só mudam ao serem exibidas,
             e então já passam a ter modelo com o texto certo. */
          const runtimeMonaco = monacoRuntime.current;
          const unitUri = runtimeMonaco?.Uri.parse(programModelPath(tabId, unitPathKey(unit)));
          const unitModel = runtimeMonaco && unitUri ? runtimeMonaco.editor.getModel(unitUri) : null;
          const liveText = resolveProgramUnitText(unitModel, unit.text);
          if (!liveText.trim()) {
            patchTab(tabId, cur => {
              if (!cur.program) return {};
              return {
                program: {
                  ...cur.program,
                  units: cur.program.units.map((u, i) =>
                    i === idx
                      ? {
                          ...u,
                          notice: {
                            tone: 'warn',
                            title: 'Fonte vazia',
                            detail: `O ${programUnitLabel(u.type)} está vazio — não foi compilado.`,
                          },
                        }
                      : u,
                  ),
                },
                status: { tone: 'warn', text: `${label(unit)} está vazio — não compilado.` },
              };
            });
            continue;
          }

          const sourceAtCompile = liveText;
          flyingIdx = idx;
          patchTab(tabId, {
            lastError: null,
            status: { tone: 'neutral', text: `Compilando ${label(unit)}…` },
          });
          const res: any = await api().compile(tabId, {
            owner: start.owner,
            name: start.name,
            type: unit.type,
            source: sourceAtCompile,
            forDebug: Boolean(opts?.forDebug),
          });
          if (compileSeqRef.current[tabId] !== gen) return false;
          flyingIdx = -1;

          const current = tabsRef.current.find(t => t.id === tabId);
          const cur = current?.program;
          if (!current || !cur) return false;
          const curUnit = cur.units[idx];
          /* Sem drift por unit: uma edição durante o ciclo troca o gen por aba —
             o guard acima descarta a resposta e cancela as units restantes
             (invalidação por geração, §7.8). */
          const nextUnit = applyUnitCompile(curUnit, res, label(unit), Date.now());
          const errors = nextUnit.errors;
          const firstError = errors.find(e => e.line > 0);
          const summary = errors.length
            ? ` · ${errors.length} erro(s)${firstError ? `, primeira linha ${firstError.line}` : ''}`
            : '';
          const detail = String(res?.error ?? '').trim();
          const submitted = res?.executed === true;
          const ok = res?.ok === true;
          patchTab(tabId, {
            program: { ...cur, units: cur.units.map((u, i) => (i === idx ? nextUnit : u)) },
            lastError: ok ? null : detail,
            status: ok
              ? { tone: 'ok', text: `Compilado: ${label(unit)}.` }
              : {
                  tone: 'danger',
                  text: submitted
                    ? `Compilação com erros em ${label(unit)}${summary}`
                    : `Falha ao compilar ${label(unit)}: ${detail || 'sem detalhes do Oracle.'}`,
                },
          });
          if (ok || submitted) submittedCount += 1;
          if (ok) {
            clearCompletionCache();
            patchProgramOrigin(start.originTabId, cur, nextUnit, {
              text: nextUnit.text,
              errors: [],
              errorsAt: null,
            });
            patchExplorerObjectStatus(tab.connectionId, start.owner, start.name, unit.type, false);
            continue;
          }
          /* O DDL foi executado, mesmo com erros: o STATUS em ALL_OBJECTS mudou.
             Atualiza o cache do Explorer na hora; esperar a próxima listagem
             deixaria a linha com o estado antigo ao fechar o Program Window. */
          if (submitted) {
            /* O DDL inválido também é a fonte que está no banco: atualizar a
               origem é o que faz ALL_ERRORS.LINE cair na linha certa. */
            clearCompletionCache();
            patchProgramOrigin(start.originTabId, cur, nextUnit, {
              text: nextUnit.text,
              errors,
              errorsAt: nextUnit.errorsAt,
            });
            patchExplorerObjectStatus(tab.connectionId, start.owner, start.name, unit.type, true);
          }
          /* Stop-on-error do docs/GUIDELINES.md: termina aqui, foco na unit que falhou. */
          setProgramUnit(tabId, idx);
          return false;
        }

        /* Documento inteiro compilado: com submissões, sucesso nomeia as units;
           sem nenhuma (todas vazias/descartadas), avisa — não chama de sucesso. */
        patchTab(tabId, cur => {
          if (!cur.program) return {};
          const parts = compileOrder(cur.program).map(r => programUnitLabel(r.unit.type)).join(' e ');
          return {
            program: { ...cur.program, compiling: false },
            status: submittedCount
              ? {
                  tone: 'ok',
                  text: `Compilação concluída com sucesso: ${cur.program.owner}.${cur.program.name} (${parts}).`,
                }
              : {
                  tone: 'warn',
                  text: `Nada para compilar: ${cur.program.owner}.${cur.program.name} — as fontes estavam vazias.`,
                },
          };
        });
        /* DDL de compilação muda status/last_ddl: o cache do Explorer não pode
           continuar servindo a página antiga (docs/GUIDELINES.md). */
        if (submittedCount > 0) {
          try {
            await api().objectsInvalidate(tab.connectionId);
          } catch {
            /* cache é otimização */
          }
        }
        return submittedCount > 0;
      } catch (e: any) {
        if (compileSeqRef.current[tabId] !== gen) return false;
        const current = tabsRef.current.find(t => t.id === tabId);
        const failed = current?.program;
        if (!current || !failed) return false;
        const fi = flyingIdx === -1 ? failed.unitIdx : flyingIdx;
        const msg = ipcMessage(e);
        patchTab(tabId, cur => {
          if (!cur.program) return {};
          return {
            program: {
              ...cur.program,
              units: cur.program.units.map((u, i) =>
                i === fi ? { ...u, notice: { tone: 'danger', title: 'Falha na compilação', detail: msg } } : u,
              ),
            },
            lastError: msg,
            status: {
              tone: 'danger',
              text: `Falha ao compilar ${failed.owner}.${failed.name} (${programUnitLabel(failed.units[fi]?.type ?? 'Fonte')}): ${msg}`,
            },
          };
        });
        return false;
      } finally {
        /* Só o dono do gen apaga o "compilando": uma edição durante o ciclo
           assume a UI a partir daí. */
        if (compileSeqRef.current[tabId] === gen) {
          patchTab(tabId, cur => (cur.program ? { program: { ...cur.program, compiling: false } } : {}));
        }
      }
    },
    [clearCompletionCache, flushProgramCommit, patchExplorerObjectStatus, patchProgramOrigin, patchTab, setProgramUnit],
  );

  /** Fecha uma aba SQL salvando o arquivo antes (se o usuário escolheu). */
  async function closeTabWithSqlSave(sessionId: string) {
    setConfirm(null);
    setConfirmBusy(true);
    try {
      if (await saveSqlForTab(sessionId)) await closeTab(sessionId, true);
    } finally {
      setConfirmBusy(false);
    }
  }
  /** Fecha uma aba aplicando COMMIT na sessão antes do close (escolha explícita
      do diálogo de transação pendente). */
  async function closeTabWithCommit(sessionId: string) {
    setConfirm(null);
    setConfirmBusy(true);
    try {
      await api().commit(sessionId);
    } catch (e: any) {
      failFor(sessionId, 'Erro no commit', e);
      setConfirmBusy(false);
      return;
    }
    try {
      await closeTab(sessionId, true);
    } finally {
      setConfirmBusy(false);
    }
  }
  /** Fecha uma aba de execução (sessão própria) com a guarda de transação. */
  const closeTab = useCallback(
    async (sessionId: string, force = false) => {
      /* Última tecla do Program Window pode ainda estar no throttle: aplica
         antes das guardas de dirty (close/confirm) lerem o estado. */
      flushProgramCommit();
      flushSqlCommit();
      const tab = tabsRef.current.find(t => t.id === sessionId);
      if (!tab) return;
      /* Diagram Window (§9.5/§9.7): leitura pura, sem transação nem buffer sujo.
         Remove a UI na hora e desconecta a sessão própria em background; o main
         serializa o close via withSessionOp e o callTimeout evita espera infinita. */
      if (tab.diagram) {
        removeTabState(sessionId);
        void api().disconnect(sessionId, { force: true }).catch((error: any) => {
          console.warn('[der] falha ao fechar sessão:', error);
        });
        setGlobalStatus({ tone: 'neutral', text: `Aba Modelo "${tab.connectionName}" encerrada.` });
        return;
      }
      if (!force && isSqlDocumentDirty(tab.sql, tab.sqlFile)) {
        setConfirm({
          kind: 'sql-close',
          tabId: sessionId,
          label: tab.connectionName,
          fileName: tab.sqlFile!.name,
        });
        return;
      }
      const program = tab.program;
      const debug = tab.debug;
      /* FR-4: debug ativo exige confirmação explícita; confirmar faz o
         teardown/rollback do alvo e fecha. A guarda de buffer sujo é combinada
         no mesmo diálogo para não pedir duas confirmações. */
      if (debug && (isDebugActive(debug.status) || debug.debugId)) {
        if (!force) {
          setConfirm({
            kind: 'debug-close',
            tabId: sessionId,
            label: `${debug.owner}.${debug.name}`,
            dirty: Boolean(program && programHasDirtyUnits(program)),
            canStop: Boolean(debug.debugId),
          });
          return;
        }
        debugStartSeqRef.current[sessionId] =
          (debugStartSeqRef.current[sessionId] ?? 0) + 1;
        debugOpSeqRef.current[sessionId] =
          (debugOpSeqRef.current[sessionId] ?? 0) + 1;
        if (!debug.debugId) {
          /* Start em voo: a geração foi invalidada; quando o main responder, o
             runDebugStart encerra as sessões recém-abertas. */
        } else {
          try {
            /* A confirmação de fechamento já avisou do rollback: autoriza o
               teardown mesmo com TADDR aberto. */
            const stopRes: any = await api().debugStop({
              debugId: debug.debugId,
              confirmTx: true,
            });
            if (stopRes?.ok === false) {
              /* Close não confirmado: mantém a aba viva para retry do Stop. */
              patchTab(sessionId, current =>
                current.debug
                  ? {
                      debug: { ...current.debug, status: 'closing', oerStop: null },
                      status: {
                        tone: 'danger',
                        text: String(
                          stopRes?.message ??
                            'O encerramento não foi confirmado; use Stop para tentar novamente.',
                        ),
                      },
                    }
                  : {},
              );
              return;
            }
          } catch (e: any) {
            /* O teardown do main é best-effort; o fechamento da janela segue
               para não deixar a aba presa. O log guarda o motivo. */
            console.error(`[debug] stop ao fechar a aba falhou: ${ipcMessage(e)}`);
          }
        }
      }
      /* O buffer do Program Window é a fonte da compilação; fechar sem compilar
         descarta a edição local (qualquer unit alterada). A guarda é local
         (não há transação DML nele). */
      if (program && programHasDirtyUnits(program) && !force) {
        setConfirm({
          kind: 'program-close',
          tabId: sessionId,
          label: `${program.owner}.${program.name}`,
        });
        return;
      }
      /* Fechar com query em voo não pode ficar refém da fila da sessão. */
      if (tab.busy === 'run') {
        try {
          await api().break(sessionId);
        } catch {
          /* sem execução em voo ou conexão já caiu */
        }
      }
      try {
        const r = await api().disconnect(sessionId, { force });
        if (r === 'pending-tx') {
          setConfirm({
            kind: 'tx',
            action: 'close-tab',
            sessionId,
            label: tab.connectionName,
          });
          return;
        }
        removeTabState(sessionId);
        setGlobalStatus({ tone: 'neutral', text: `Aba "${tab.connectionName}" encerrada.` });
      } catch (e: any) {
        failFor(sessionId, 'Falha ao fechar a aba', e);
      }
    },
    [failFor, flushProgramCommit, removeTabState],
  );

  /** Desconecta a conexão inteira: fecha todas as abas/sessões abertas para ela. */
  const disconnectConnection = useCallback(
    async (c: PublicConnection, force = false, skipProgramGuard = false) => {
      /* Program Window com tecla no throttle: o dirty da guarda em massa
         (programHasDirtyUnits abaixo) precisa da última tecla aplicada. */
      flushProgramCommit();
      if (!force && !skipProgramGuard) {
        const dirty = tabsRef.current.filter(
          t => t.connectionId === c.id && programHasDirtyUnits(t.program),
        ).length;
        if (dirty) {
          setConfirm({ kind: 'program-discard', c, count: dirty });
          return;
        }
      }
      const busyOp = beginBusyConn(c.id);
      try {
        const r = await api().connectionsCloseSessions(c.id, { force });
        if (r?.status === 'pending-tx') {
          setConfirm({ kind: 'tx', action: 'close-connection', connectionId: c.id, name: c.name, debugCount: r?.debugCount });
          return;
        }
        if (r?.status === 'debug-abort-failed') {
          setGlobalStatus({
            tone: 'danger',
            text: `${r.debugAbortFailed ?? 1} debug(s) não confirmaram o encerramento; use Stop na aba de debug e tente novamente.`,
          });
          return;
        }
        removeConnectionTabs(c.id);
        const debugNote = r?.debugCount ? ` · ${r.debugCount} debug(s) encerrado(s)` : '';
        setGlobalStatus({ tone: 'neutral', text: `Conexão "${c.name}" desconectada — ${r?.count ?? 0} aba(s) encerrada(s)${debugNote}.` });
      } catch (e: any) {
        fail('Falha ao desconectar', e);
      } finally {
        endBusyConn(busyOp);
      }
    },
    [fail, flushProgramCommit, removeConnectionTabs],
  );

  function toDraft(c: PublicConnection): SaveDraft {
    return {
      id: c.id,
      name: c.name,
      user: c.user,
      connectionType: c.connectionType,
      host: c.host,
      port: c.port,
      serviceName: c.serviceName,
      tnsAlias: c.tnsAlias,
      tnsAdmin: c.tnsAdmin,
      privilege: c.privilege,
      color: c.color,
      savePassword: c.savePassword,
      password: '',
      folderId: c.folderId,
    };
  }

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
    setTesting(true);
    setTestResult(null);
    setDialogError(null);
    try {
      const r: TestResult = await api().connectionsTest({ id: draft.id, draft });
      setTestResult(r);
    } catch (e: any) {
      setTestResult({ ok: false, error: ipcMessage(e) });
    } finally {
      setTesting(false);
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
        else await dropExplorerObject(jobTarget.o, password);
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
    setStore(s => ({ ...s, folders: s.folders.map(x => (x.id === f.id ? { ...x, collapsed: !x.collapsed } : x)) }));
    try {
      await api().foldersSave({ id: f.id, collapsed: !f.collapsed });
    } catch (e: any) {
      fail('Falha ao atualizar a pasta', e);
      await refreshStore().catch(() => {});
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
  async function run() {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) {
      info('Conecte uma conexão antes de executar.');
      return;
    }
    if (tab.serverKilled) {
      info('Conexão encerrada pelo servidor — abra uma nova aba.');
      return;
    }
    /* Reentrada: o botão fica desabilitado, mas o comando do Monaco e o
       keydown global continuam chamando run(). Sem esta guarda, dois
       Ctrl+Enter enfileiram o mesmo DML na sessão. */
    if (tab.busy === 'run') {
      info('Já existe uma execução em andamento nesta aba — aguarde ou use Break.');
      return;
    }
    if (tab.diagram) {
      /* Ctrl+Enter no DER reconsulta o dicionário; nunca executa SQL (§9.5). */
      void loadDiagram(tab.id);
      return;
    }
    if (clobEdit || blobEdit) {
      info('Aplique ou cancele o editor de LOB antes de executar.');
      return;
    }
    const flushed = await resultGridRef.current?.commitDraft();
    if (flushed === false) {
      info('Corrija a edição em andamento antes de executar.');
      return;
    }
    await waitPendingPosts(tabId);
    if (tab.program) {
      /* [M §4.4] Ctrl+Enter no Program Window compila o documento: Cabeçalho → Corpo,
         parando no primeiro erro (o manuseio de status é do compileProgram). */
      void compileProgram(tabId);
      return;
    }
    // Executar script sai do contexto de tabela: cancela um detalhe em voo e
    // troca as abas de tabela por Resultados/Fonte.
    detailSeqRef.current[tabId] = (detailSeqRef.current[tabId] ?? 0) + 1;
    patchTab(tabId, {
      objectPanel: null,
      selected: tab.objectPanel ? null : tab.selected,
    });
    const editor = sqlEditorRef.current;
    const sel = editor?.getSelection();
    const model = editor?.getModel();
    const picked = sel && model && !sel.isEmpty() ? model.getValueInRange(sel).trim() : '';
    /* O modelo do Monaco é a fonte de verdade (editor não-controlado): o commit
       do estado é throttled (~150ms), então ler `tab.sql` aqui poderia executar
       texto defasado. A seleção continua vencendo o buffer. */
    const fullScript = model ? model.getValue() : tab.sql;
    let script = picked || fullScript;
    let scope = picked ? 'Trecho selecionado — ' : '';
    let lowerHead = Boolean(picked);
    /* Sem seleção: executa o statement sob o cursor (auto-select) e só
       cai no buffer inteiro quando o cursor está fora de um statement. */
    if (!picked && editor && model) {
      const position = editor.getPosition();
      const offset = position ? model.getOffsetAt(position) : -1;
      const current = offset >= 0 ? statementAtOffset(fullScript, offset) ?? '' : '';
      if (current && current !== fullScript.trim()) {
        script = current;
        scope = 'Statement atual — ';
        lowerHead = false;
      }
    }
    // DDL pode criar/remover objetos: a lista do autocomplete não pode ficar velha.
    if (DDL_RE.test(script)) clearCompletionCache();
    const parameters = scanSqlParameters(script);
    if (parameters.length) {
      setSqlParamPrompt({
        tabId,
        script,
        scope,
        lowerHead,
        parameters,
        initial: sqlParamValuesRef.current[tabId] ?? {},
      });
      return;
    }
    const list = await executeSqlInTab(tabId, script, scope, lowerHead);
    refreshAfterExecution(tabId, list);
  }
  /** Pós-execução comum: DDL estrutural recarrega o Explorer e marca o DER. */
  function refreshAfterExecution(tabId: string, list: ScriptStatement[]) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab) return;
    if (
      list.some(
        s =>
          s.ok &&
          s.outcome?.kind === 'ddl' &&
          STRUCTURAL_DDL_VERBS.has(String(s.outcome.verb).toUpperCase()),
      )
    ) {
      void refreshExplorersForDdl(tab.connectionId, { keepStatusTabId: tabId });
    }
  }
  /** Confirmação do diálogo de parâmetros: substitui &nome e manda :binds. */
  function executeSqlWithParameters(values: Record<string, string>) {
    const prompt = sqlParamPrompt;
    if (!prompt) return;
    setSqlParamPrompt(null);
    sqlParamValuesRef.current[prompt.tabId] = values;
    let substituted: string;
    try {
      substituted = substituteSql(prompt.script, values);
    } catch (e: any) {
      failFor(prompt.tabId, 'Parâmetros inválidos', e);
      return;
    }
    const binds: Record<string, string> = {};
    for (const parameter of prompt.parameters) {
      if (parameter.kind === 'bind') binds[parameter.name] = values[parameter.name] ?? '';
    }
    void executeSqlInTab(prompt.tabId, substituted, prompt.scope, prompt.lowerHead, { binds }).then(
      list => refreshAfterExecution(prompt.tabId, list),
    );
  }

  /** Recall: insere o SQL no cursor/seleção do editor ativo. */
  function insertRecallSql(sql: string): void {
    setRecallOpen(false);
    const editor = sqlEditorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) {
      setSql(sql);
      return;
    }
    const range = editor.getSelection() ?? model.getFullModelRange();
    editor.executeEdits('octobase-recall', [{ range, text: sql }]);
    editor.pushUndoStop();
    editor.focus();
  }
  function clearSqlHistory(): void {
    setSqlHistory([]);
    saveSqlHistory([]);
    info('Histórico SQL limpo.');
  }
  /** Break (Shift+Esc/Parar): interrompe o statement em voo, mantendo sessão e
      transação. Não passa pela fila da sessão no main. */
  async function breakExecution() {
    const tabId = activeTabIdRef.current;
    const tab = tabId ? tabsRef.current.find(t => t.id === tabId) : null;
    if (!tabId || !tab) return;
    if (tab.busy !== 'run') {
      infoFor(tabId, 'Nenhuma execução em andamento nesta aba.');
      return;
    }
    try {
      const result: any = await api().break(tabId);
      if (result?.ok === false) {
        failFor(tabId, 'Falha ao interromper a execução', new Error(result.error ?? 'Break falhou'));
        return;
      }
      infoFor(tabId, 'Interrompendo a execução…');
    } catch (e: any) {
      failFor(tabId, 'Falha ao interromper a execução', e);
    }
  }
  /* Exportação da grade: o arquivo é gravado pelo main, com o
     diálogo nativo; aqui só traduzimos o resultado para a status bar. */
  function handleResultExport(event: ResultExportEvent) {
    if (event.kind === 'done') {
      ok(`${event.rows} linha(s) exportada(s) em ${event.format.toUpperCase()} — ${event.path}.`);
    } else if (event.kind === 'canceled') {
      info('Exportação cancelada.');
    } else {
      fail(
        `Falha ao exportar ${event.format.toUpperCase()}`,
        event.error,
        activeTabIdRef.current,
      );
    }
  }
  function markCursorConsumed(tabId: string, index: number) {
    patchTab(tabId, prev => {
      const target = prev.execTabs[index];
      if (!target) return {};
      return {
        execTabs: prev.execTabs.map((stmt, i) =>
          i === index
            ? { ...stmt, cursorId: undefined, more: false, incomplete: false }
            : stmt,
        ),
        status: { tone: 'ok', text: 'Resultado completo exportado.' },
      };
    });
  }

  /* CLOB/NCLOB abre no modal com preview de texto; BLOB abre o mesmo modal
     com preview binário/textual e mantém o download no rodapé. */
  async function openLob(ref: LobRef, column: string, sessionId: string, row?: number) {
    const requestId = ++lobRequestRef.current;
    setLobDialog({
      sessionId,
      column,
      row,
      ref,
      loading: true,
      error: null,
      size: ref.size,
      truncated: false,
    });

    if (ref.kind === 'BLOB') {
      try {
        const res = await api().previewLob({ sessionId, token: ref.__qcLob });
        if (requestId !== lobRequestRef.current) return;
        const preview =
          res?.preview === 'pdf' ||
          res?.preview === 'image' ||
          res?.preview === 'text' ||
          res?.preview === 'none'
            ? res.preview
            : undefined;
        const reason =
          res?.reason === 'too-large' || res?.reason === 'binary' || res?.reason === 'empty'
            ? res.reason
            : undefined;
        setLobDialog(current =>
          current
            ? {
                ...current,
                loading: false,
                error: null,
                mime: typeof res?.mime === 'string' ? res.mime : undefined,
                size: Number(res?.size) || ref.size,
                truncated: Boolean(res?.truncated),
                preview,
                reason,
                text: typeof res?.text === 'string' ? res.text : undefined,
                data: asPreviewBytes(res?.data),
              }
            : current,
        );
      } catch (e: any) {
        if (requestId !== lobRequestRef.current) return;
        setLobDialog(current =>
          current ? { ...current, loading: false, error: ipcMessage(e) } : current,
        );
      }
      return;
    }

    try {
      const res = await api().readLob({
        sessionId,
        token: ref.__qcLob,
        maxChars: LOB_PREVIEW_MAX_CHARS,
      });
      if (requestId !== lobRequestRef.current) return;
      setLobDialog(current =>
        current
          ? {
              ...current,
              loading: false,
              error: null,
              text: String(res?.text ?? ''),
              mime: typeof res?.mime === 'string' ? res.mime : undefined,
              size: Number(res?.size) || ref.size,
              truncated: Boolean(res?.truncated),
            }
          : current,
      );
    } catch (e: any) {
      if (requestId !== lobRequestRef.current) return;
      setLobDialog(current =>
        current ? { ...current, loading: false, error: ipcMessage(e) } : current,
      );
    }
  }

  async function saveLob(sessionId: string, ref: LobRef, column: string, row?: number) {
    try {
      const res = await api().saveLob({ sessionId, token: ref.__qcLob, column, row });
      if (res?.canceled) {
        info('Download cancelado.');
        return;
      }
      const bytes = Number(res?.bytes) || 0;
      okFor(sessionId, `${ref.kind} salvo em ${res?.path ?? 'arquivo'} (${formatByteSize(bytes)}).`);
    } catch (e: any) {
      failFor(sessionId, `Falha ao salvar ${ref.kind}`, e);
    }
  }

  function closeLobDialog() {
    lobRequestRef.current += 1;
    setLobDialog(null);
  }

  /* ------------------- Edição in-cell: post e editores LOB ------------------ */

  type PostCellValue = string | null | { fileToken: string };

  async function waitPendingPosts(tabId: string) {
    for (;;) {
      const pending = pendingPostsRef.current.get(tabId);
      if (!pending || pending.size === 0) return;
      await Promise.allSettled([...pending]);
    }
  }

  async function postCellEdit(
    tabId: string,
    statementIndex: number,
    args: { rowId: string; column: string; value: PostCellValue },
  ): Promise<CellCommitResult> {
    const work = (async (): Promise<CellCommitResult> => {
      const tab = tabsRef.current.find(item => item.id === tabId);
      const statement = tab?.execTabs[statementIndex];
      const editId = statement?.edit?.id;
      if (!tab || !statement || !editId) {
        return { ok: false, error: 'Plano de edição indisponível.' };
      }
      const row = statement.rows?.find(
        item => String(item?.[ROW_ID_PROPERTY]) === args.rowId,
      );
      const original = row?.[args.column];
      const resultKey = `${statement.edit?.table ?? ''}#${statementIndex}`;
      try {
        const res = await api().postCell({
          sessionId: tabId,
          editId,
          rowId: args.rowId,
          column: args.column,
          value: args.value,
        });
        if (!res?.ok) {
          const message = String(res?.error ?? 'Falha ao gravar.');
          if (res?.code === 'expired') info(message);
          else failFor(tabId, 'Falha ao gravar', message);
          return { ok: false, error: message };
        }
        patchTab(tabId, prev => {
          const target = prev.execTabs[statementIndex];
          if (!target || target.edit?.id !== editId) return {};
          let rows = target.rows ?? [];
          if (res.row) {
            for (const [column, value] of Object.entries(res.row)) {
              rows = setCellValue(rows, args.rowId, column, value);
            }
          }
          if (res.lob) {
            rows = setCellValue(rows, args.rowId, res.lob.column, res.lob.ref);
          }
          const kind = statement.edit?.columns[args.column]?.kind;
          const primitivePosted =
            typeof args.value === 'string' || args.value === null;
          const refreshMissed =
            !res.row || !Object.prototype.hasOwnProperty.call(res.row, args.column);
          if (
            primitivePosted &&
            refreshMissed &&
            (kind === 'text' ||
              kind === 'number' ||
              kind === 'date' ||
              kind === 'timestamp' ||
              kind === 'raw')
          ) {
            rows = setCellValue(rows, args.rowId, args.column, args.value);
          }
          const journal = captureOriginal(prev.editJournal ?? {}, {
            resultKey,
            rowId: args.rowId,
            column: args.column,
            original,
          });
          return {
            execTabs: prev.execTabs.map((item, index) =>
              index === statementIndex ? { ...item, rows } : item,
            ),
            editJournal: journal,
            txPending: Boolean(res.pendingTx),
          };
        });
        if (res.refreshWarning) {
          failFor(
            tabId,
            'Valor gravado, mas a releitura falhou',
            String(res.refreshWarning),
          );
        } else {
          okFor(
            tabId,
            `1 linha atualizada${statement.edit?.table ? ` em ${statement.edit.table}` : ''}.`,
          );
        }
        return { ok: true };
      } catch (error: any) {
        const message = ipcMessage(error);
        failFor(tabId, 'Falha ao gravar', message);
        return { ok: false, error: message };
      }
    })();
    let set = pendingPostsRef.current.get(tabId);
    if (!set) {
      set = new Set();
      pendingPostsRef.current.set(tabId, set);
    }
    set.add(work);
    try {
      return await work;
    } finally {
      set.delete(work);
      if (set.size === 0) pendingPostsRef.current.delete(tabId);
    }
  }

  async function openLobEdit(
    tabId: string,
    statementIndex: number,
    args: LobEditArgs,
  ) {
    const editId = tabsRef.current.find(tab => tab.id === tabId)?.execTabs[
      statementIndex
    ]?.edit?.id;
    if (!editId) {
      info('Plano de edição indisponível.');
      return;
    }
    const rowValue = args.row?.[args.column];
    const isNull = rowValue === null || rowValue === undefined;

    if (args.columnEdit.kind === 'clob') {
      setBlobEdit(null);
      setClobEdit({
        tabId,
        statementIndex,
        rowId: args.rowId,
        rowNumber: args.rowNumber,
        column: args.column,
        edit: args.columnEdit,
        loading: !isNull,
        error: null,
        size: args.ref?.size ?? 0,
        truncated: false,
        ref: args.ref,
        ...(isNull ? { text: '' } : {}),
      });
      if (isNull) return;
      try {
        const request: any = { sessionId: tabId };
        if (args.ref) request.token = args.ref.__qcLob;
        else {
          request.editId = editId;
          request.rowId = args.rowId;
          request.column = args.column;
        }
        const res = await api().readLobText(request);
        setClobEdit(current =>
          current &&
          current.tabId === tabId &&
          current.rowId === args.rowId &&
          current.column === args.column
            ? {
                ...current,
                loading: false,
                error: null,
                text: String(res?.text ?? ''),
                mime: typeof res?.mime === 'string' ? res.mime : undefined,
                size: Number(res?.size) || current.size,
                truncated: Boolean(res?.truncated),
              }
            : current,
        );
      } catch (error: any) {
        setClobEdit(current =>
          current && current.rowId === args.rowId && current.column === args.column
            ? { ...current, loading: false, error: ipcMessage(error) }
            : current,
        );
      }
      return;
    }

    setClobEdit(null);
    setBlobEdit({
      tabId,
      statementIndex,
      rowId: args.rowId,
      rowNumber: args.rowNumber,
      column: args.column,
      edit: args.columnEdit,
      ref: args.ref,
      currentNull: isNull,
      anchor: args.anchor,
    });
  }

  function closeClobEdit() {
    setClobEdit(null);
  }

  function closeBlobEdit() {
    setBlobEdit(null);
  }

  async function applyClob(value: string | null): Promise<CellCommitResult> {
    if (!clobEdit) return { ok: false, error: 'Editor fechado.' };
    if (
      value !== null &&
      clobEdit.text !== undefined &&
      value === clobEdit.text
    ) {
      setClobEdit(null);
      return { ok: true };
    }
    const result = await postCellEdit(clobEdit.tabId, clobEdit.statementIndex, {
      rowId: clobEdit.rowId,
      column: clobEdit.column,
      value,
    });
    if (result.ok) setClobEdit(null);
    return result;
  }

  async function pickBlobFile(): Promise<{
    canceled: boolean;
    token?: string;
    name?: string;
    size?: number;
    error?: string;
  }> {
    if (!blobEdit) return { canceled: true };
    try {
      const res = await api().pickBlobFile({
        sessionId: blobEdit.tabId,
        column: blobEdit.column,
      });
      if (res?.canceled) return { canceled: true };
      return {
        canceled: false,
        token: String(res?.token ?? ''),
        name: typeof res?.name === 'string' ? res.name : undefined,
        size: Number(res?.size) || 0,
      };
    } catch (error: any) {
      return { canceled: false, error: ipcMessage(error) };
    }
  }

  async function applyBlob(
    value: { fileToken: string } | null,
  ): Promise<CellCommitResult> {
    if (!blobEdit) return { ok: false, error: 'Editor fechado.' };
    if (value === null && blobEdit.currentNull) {
      setBlobEdit(null);
      return { ok: true };
    }
    const result = await postCellEdit(blobEdit.tabId, blobEdit.statementIndex, {
      rowId: blobEdit.rowId,
      column: blobEdit.column,
      value,
    });
    if (result.ok) setBlobEdit(null);
    return result;
  }

  async function downloadLobEdit(kind: 'clob' | 'blob') {
    const state = kind === 'clob' ? clobEdit : blobEdit;
    if (!state) return;
    const tab = tabsRef.current.find(item => item.id === state.tabId);
    const editId = tab?.execTabs[state.statementIndex]?.edit?.id;
    try {
      const request: any = {
        sessionId: state.tabId,
        column: state.column,
        row: state.rowNumber,
      };
      if (state.ref) request.token = state.ref.__qcLob;
      else if (editId) {
        request.editId = editId;
        request.rowId = state.rowId;
        request.column = state.column;
      }
      const res = await api().saveLob(request);
      if (res?.canceled) {
        info('Download cancelado.');
        return;
      }
      const bytes = Number(res?.bytes) || 0;
      okFor(
        state.tabId,
        `${kind.toUpperCase()} salvo em ${res?.path ?? 'arquivo'} (${formatByteSize(bytes)}).`,
      );
    } catch (error: any) {
      failFor(state.tabId, `Falha ao salvar ${kind.toUpperCase()}`, error);
    }
  }

  async function commit() {
    const tabId = activeTabIdRef.current;
    if (!tabId) {
      info('Nenhuma sessão ativa para COMMIT.');
      return;
    }
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (prefs.behavior.confirmCommitRollback && tab?.txPending) {
      setTxConfirm({ action: 'commit', tabId, label: tab.connectionName });
      return;
    }
    await commitFor(tabId);
  }
  async function commitFor(tabId: string) {
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (tab?.serverKilled) {
      info('Conexão encerrada pelo servidor — abra uma nova aba.');
      return;
    }
    if (clobEdit || blobEdit) {
      info('Aplique ou cancele o editor de LOB antes do commit.');
      return;
    }
    const flushed = await resultGridRef.current?.commitDraft();
    if (flushed === false) {
      info('Corrija a edição em andamento antes do commit.');
      return;
    }
    await waitPendingPosts(tabId);
    try {
      const changed = journalSize(tab?.editJournal ?? {});
      const hadMore = Boolean(tab?.execTabs.some(stmt => stmt.more));
      await api().commit(tabId);
      patchTab(tabId, prev => ({
        txPending: false,
        editJournal: {},
        execTabs: prev.execTabs.map(stmt => ({
          ...stmt,
          cursorId: undefined,
          more: false,
          /* COMMIT/ROLLBACK fecham o cursor no servidor. Se ainda havia mais
             linhas, o resultado na tela é um prefixo: não pode dizer "fim". */
          incomplete: Boolean(stmt.incomplete || stmt.more),
          ...(stmt.edit?.id
            ? {
                edit: { ...stmt.edit, expired: true, reason: undefined },
              }
            : {}),
        })),
      }));
      okFor(
        tabId,
        `COMMIT aplicado — ${
          changed ? `${changed} célula(s) persistida(s).` : 'alterações persistidas na sessão.'
        }${hadMore ? ' Resultado parcial: reexecute para carregar o restante.' : ''}`,
      );
    } catch (e: any) {
      failFor(tabId, 'Erro no commit', e);
    }
  }

  async function rollback() {
    const tabId = activeTabIdRef.current;
    if (!tabId) {
      info('Nenhuma sessão ativa para ROLLBACK.');
      return;
    }
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (prefs.behavior.confirmCommitRollback && tab?.txPending) {
      setTxConfirm({ action: 'rollback', tabId, label: tab.connectionName });
      return;
    }
    await rollbackFor(tabId);
  }
  async function rollbackFor(tabId: string) {
    if (tabsRef.current.find(t => t.id === tabId)?.serverKilled) {
      info('Conexão encerrada pelo servidor — abra uma nova aba.');
      return;
    }
    closeClobEdit();
    closeBlobEdit();
    resultGridRef.current?.cancelDraft();
    await waitPendingPosts(tabId);
    try {
      const hadMore = Boolean(
        tabsRef.current.find(t => t.id === tabId)?.execTabs.some(stmt => stmt.more),
      );
      await api().rollback(tabId);
      patchTab(tabId, prev => {
        const journal = prev.editJournal ?? {};
        return {
          txPending: false,
          editJournal: {},
          execTabs: prev.execTabs.map(stmt => ({
            ...stmt,
            rows: stmt.rows ? restoreJournal(stmt.rows, journal) : stmt.rows,
            cursorId: undefined,
            more: false,
            incomplete: Boolean(stmt.incomplete || stmt.more),
            ...(stmt.edit?.id
              ? {
                  edit: { ...stmt.edit, expired: true, reason: undefined },
                }
              : {}),
          })),
        };
      });
      okFor(
        tabId,
        `ROLLBACK aplicado — alterações desfeitas.${
          hadMore ? ' Resultado parcial: reexecute para carregar o restante.' : ''
        }`,
      );
    } catch (e: any) {
      failFor(tabId, 'Erro no rollback', e);
    }
  }

  /** Geração da visão da aba: tipo/nome/refresh incrementam; uma carga de
      grupo de geração antiga é descartada ao voltar. */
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
