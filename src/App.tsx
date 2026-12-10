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

/* Janelas secundárias fora do bundle inicial (React.lazy + Suspense): cada uma
   vira um chunk próprio buscado no primeiro uso — a 1ª abertura (SQL Editor,
   Explorer, abas) não paga o download/parse delas. */
const SettingsDialog = React.lazy(() =>
  import('./settings/SettingsDialog').then(m => ({ default: m.SettingsDialog })),
);
const DiagramWindow = React.lazy(() =>
  import('./diagram/DiagramWindow').then(m => ({ default: m.DiagramWindow })),
);
const LobViewerDialog = React.lazy(() =>
  import('./results/LobViewerDialog').then(m => ({ default: m.LobViewerDialog })),
);
const DebugInspector = React.lazy(() =>
  import('./debug/DebugInspector').then(m => ({ default: m.DebugInspector })),
);
const JoinModelPanel = React.lazy(() =>
  import('./results/JoinModelPanel').then(m => ({ default: m.JoinModelPanel })),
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



/* ------------------------------- Tipos --------------------------------- */

type Tone = 'neutral' | 'ok' | 'warn' | 'danger';
type Status = { tone: Tone; text: string };
/* Estado do Oracle Client thick (PRD-003), consultado no startup. */
type OracleClientStatus =
  | {
      ok: true;
      libDir: string;
      configDir: string;
      version: string;
      source: string;
      configWarning?: string;
      configFiles?: { path: string; present: boolean }[];
    }
  | {
      ok: false;
      code: string;
      message: string;
      libDir: string;
      configDir: string;
      configWarning?: string;
      configFiles?: { path: string; present: boolean }[];
      missing: string[];
      expected: string[];
    };
type Busy = null | 'run' | 'objects' | 'source' | 'detail';
type Session = { user: string; db: string } | null;
export type ObjectRow = ObjectRef & { invalid: boolean; lastDdl: string | null };
/* Objeto cuja fonte pode ser aberta no Program Window. */
export type SourceRef = ObjectRef;
export type SourceEditTarget = {
  connectionId: string;
  originTabId: string;
  origin: ProgramOrigin;
  owner: string;
  name: string;
  type: string;
  source: string;
  /** Presente para PACKAGE: a segunda unit (Corpo). Fonte vazia = aba Corpo
      desabilitada (document multi-unit, docs/GUIDELINES.md). */
  companion?: { type: string; source: string };
  /** Abre a janela já em modo debug (PRD-003); o estado nasce `idle`. */
  debug?: boolean;
};
/* Ações de objeto executadas pelo main numa sessão transitória de DDL: Compilar reexecuta a fonte de
   ALL_SOURCE; Dropar executa o DROP do tipo. Editar reusa o Program Window. */
type ObjectActionJob = 'compile' | 'drop';
/** Sufixo de drop confirmado pelo usuário: ORA-2449 → `cascade constraints`
    (TABLE) e ORA-2303 → `force` (TYPE) — fluxo reativo com sufixo modernizado
    (decisão em docs/GUIDELINES.md). */
type DropCascadeMode = 'constraints' | 'force';
/* Tipo e PK/FK da coluna (o main consulta o dicionário; type já vem com tamanho). */
type ColumnInfo = {
  name: string;
  type: string;
  pk?: boolean;
  fk?: boolean;
  fkRef?: FkRef;
  nullable?: boolean;
};
type TableSection = { columns: string[]; rows: any[]; error?: string };
type TableData = TableSection & { columnInfo?: ColumnInfo[]; truncated?: boolean };
type TableDdl = { text: string; error?: string };
/* Seções são opcionais porque cada tipo de objeto usa um subconjunto:
   TABLE (estrutura/dados/constraints/índices/script), VIEW (+ tabelas),
   SEQUENCE/INDEX (propriedades/script) e PACKAGE (cabeçalho/corpo). */
type ObjectDetails = {
  structure?: TableSection;
  data?: TableData;
  constraints?: TableSection;
  indexes?: TableSection;
  tables?: TableSection;
  model?: ViewJoinGraphSection;
  properties?: TableSection;
  ddl?: TableDdl;
  spec?: string;
  body?: string;
};
export type ObjectPanel = {
  kind: ObjectKind;
  owner: string;
  name: string;
  loading: boolean;
  /** Seção sob demanda em voo (TABLE/VIEW/PACKAGE). */
  loadingSection?: DetailTab | null;
  /** Lote de pré-carga em voo (VIEW): as abas mostram `…` até o merge. */
  loadingSections?: DetailTab[];
  error?: string;
  details?: ObjectDetails;
  /** ALL_ERRORS de cada parte do package, exibido nas abas Cabeçalho/Corpo. */
  specErrors?: CompileError[];
  bodyErrors?: CompileError[];
  /** Timestamp de uma nova falha: dispara o salto para a primeira linha. */
  errorsAt?: number | null;
};
export type ScriptStatement = {
  sql: string;
  ok: boolean;
  /** Plano de edição do resultado (FOR UPDATE); ausente em DML/DDL. */
  edit?: EditInfo;
  rows?: any[];
  columns?: string[];
  columnInfo?: ColumnInfo[];
  error?: string;
  rowsAffected?: number;
  /** DML/DDL/PL/SQL sem grid: tipo, verbo e objeto extraídos pelo main. */
  outcome?: StatementOutcome;
  /** Saída de DBMS_OUTPUT coletada pelo main (cap 1000 linhas com nota de corte). */
  output?: { lines: string[]; capped: boolean };
  /** Uma página falhou: as linhas carregadas não são o resultado completo. */
  incomplete?: boolean;
  /** Cursor aberto no main para as próximas páginas; ausente quando terminou. */
  cursorId?: string;
  pageSize?: number;
  /** Linhas já buscadas (inclui as exibidas). */
  fetched?: number;
  /** Ainda há linhas no cursor ("(mais…)"). */
  more?: boolean;
  /** Página/tudo em voo: desabilita os botões do grid. */
  loadingMore?: boolean;
  /** Token monotônico da execução: reinicia a ordenação local numa nova execução. */
  runAt?: number;
};
export type RunInfo = { ms: number; rows: number; affected: number };
/** Entrada do transcript da Command Window antes de receber id/sequência. */
type CommandEntry = { tone: CommandWindowLine['tone']; text: string };
/* CLOB aberto no visualizador; `requestId` descarta respostas de um clique antigo. */
type LobDialogState = {
  sessionId: string;
  column: string;
  row?: number;
  ref: LobRef;
  loading: boolean;
  error: string | null;
  text?: string;
  mime?: string;
  size: number;
  truncated: boolean;
  data?: Uint8Array;
  preview?: 'pdf' | 'image' | 'text' | 'none';
  reason?: 'too-large' | 'binary' | 'empty';
};
/* Payload de `debug:params` (PRD-002) usado pelo seletor da sidebar (P10). */
type DebugSubprogramDescriptor = {
  name: string;
  subprogramId: number | null;
  overload: string | null;
  parameters?: DebugParameterDescriptor[];
};
type DebugParameterDescriptor = {
  name: string;
  dataType: string;
  mode: string;
  position: number;
  default: string | null;
  supported: boolean;
  unsupportedReason?: string;
};
type DebugParamsResult =
  | { ok: false; code?: string; message: string }
  | {
      ok?: true;
      kind: 'subprograms';
      subprograms: DebugSubprogramDescriptor[];
      parametersUnavailable?: boolean;
    }
  | {
      ok?: true;
      kind: 'parameters';
      subprogram: string;
      overloads: { subprogramId: number | null; overload: string | null }[];
      parameters: DebugParameterDescriptor[];
      returnType?: string;
    };

type DebugStopPayload = {
  reason: number | null;
  reasonName: string | null;
  unit: string;
  owner: string;
  namespace: number | null;
  entrypoint?: string | null;
  line: number | null;
  stackDepth: number | null;
  breakpoint: number | null;
  oer: number | null;
  ended: boolean;
  exception: { oer: number | null; sqlcode: number | null } | null;
  /** Retorno de function no fim natural (PRD-004). */
  returnValue?: unknown;
  /** Parâmetros OUT/IN OUT no fim natural. */
  outValues?: DebugOutValue[];
  /** Erro ORA do bloco do alvo no fim da execução. */
  targetError?: string;
  /** Último stop externo atravessado pelo "Ignorar código externo" (PRD-006). */
  skippedExternal?: { owner: string; unit: string | null };
  /** Laço de 20 auto-Continues esgotado. */
  skipLimit?: boolean;
  /** Breakpoints efetivos do registry (executable do GET_LINE_MAP). */
  breakpoints?: {
    owner: string;
    name: string;
    namespace: number;
    line: number;
    breakpoint?: number | null;
    verified?: boolean;
    pending?: boolean;
    executable?: boolean | null;
  }[];
};

type DebugStartRequest = {
  tabId: string;
  connectionId: string;
  owner: string;
  name: string;
  type: string;
  subprogram: string | null;
  returnType: string | null;
  breakpoints: { namespace: number; name: string; owner: string; line: number }[];
  oerBreakpoints: number[];
};

type DebugExternalTarget = {
  owner: string;
  unit: string;
  namespace: number | null;
  line: number | null;
};

type DebugExternalState = {
  tabId: string;
  owner: string;
  name: string;
  type: string;
  source: string;
  line: number | null;
  originLabel: string;
};

type DebugDialogState = {
  tabId: string;
  owner: string;
  name: string;
  type: string;
  subprogram: string | null;
  subprograms: DebugSubprogramDescriptor[];
  /** Mostra o seletor no diálogo só quando o alvo não foi inferido. */
  showSubprogramPicker: boolean;
  overload: string | null;
  parameters: DebugParameterDescriptor[];
  overloads: { subprogramId: number | null; overload: string | null }[];
  returnType?: string;
  loading: boolean;
  error: string | null;
};
type DialogState = {
  mode: 'new' | 'edit';
  draft: SaveDraft;
  hasOpenSessions: boolean;
  hasStoredPassword: boolean;
  passwordNeedsReentry: boolean;
};
type ConfirmState =
  | { kind: 'delete'; c: PublicConnection }
  | { kind: 'folder-delete'; f: FolderRecord }
  | { kind: 'program-close'; tabId: string; label: string }
  | { kind: 'debug-close'; tabId: string; label: string; dirty: boolean; canStop: boolean }
  | { kind: 'debug-tx-stop'; tabId: string; message: string }
  | { kind: 'program-discard'; c: PublicConnection; count: number }
  | { kind: 'sql-close'; tabId: string; label: string; fileName: string }
  | { kind: 'tx'; action: 'close-tab'; sessionId: string; label: string }
  | { kind: 'tx'; action: 'close-connection'; connectionId: string; name: string; debugCount?: number }
  | { kind: 'tx'; action: 'delete'; c: PublicConnection; debugCount?: number }
  | { kind: 'object-drop'; o: ObjectRow }
  | { kind: 'object-cascade'; o: ObjectRow; mode: DropCascadeMode; error: string | null };

/* SQL inicial opcional para uma aba nova (linked query de FK). */
type OpenConnectionOptions = {
  sql?: string;
  autoRun?: boolean;
  scope?: string;
  /** Abre a sessão própria do Diagram Window (DER) em vez de uma SQL Window. */
  mode?: 'diagram' | 'command';
};

/* Aba de execução = uma sessão Oracle própria.
   A mesma conexão salva pode originar várias abas; abrir outra nunca fecha a anterior. */
export type SessionTab = {
  id: string;
  /** Ordem de abertura da SQL Window na conexão; reordenar a barra não muda. */
  openSeq?: number;
  connectionId: string;
  connectionName: string;
  color: ColorKey;
  /** Privilégio com que a sessão Oracle foi aberta; não acompanha edição da conexão. */
  privilege: PrivilegeKey;
  /** Sessão encerrada pelo servidor; a aba fica viva para copiar o buffer. */
  serverKilled?: boolean;
  session: { user: string; db: string };
  sql: string;
  /** Arquivo .sql associado à aba (M10); null = buffer novo sem caminho. */
  sqlFile: SqlFileRef | null;
  execTabs: ScriptStatement[];
  execIdx: number;
  lastRun: RunInfo | null;
  txPending: boolean;
  /** Originais por rowid+coluna das edições postadas nesta transação. */
  editJournal: EditJournal;
  objType: string;
  nameFilter: string;
  /** Tipo + nome da última listagem concluída (`null` = aba nunca listou).
      Impede que a mera troca de aba reconsulte o dicionário e descarte o detalhe. */
  listedFilter: string | null;
  objects: ObjectRow[];
  /** Grupos de tipo expandidos nesta aba (default: todos colapsados). */
  expandedTypes: string[];
  /** Teto de linhas por grupo; "Carregar mais" cresce só aquele grupo. */
  groupLimits: Record<string, number>;
  /** object_type SQL usado por último em cada grupo (tipos fora do catálogo
   *  caem em OUTROS, mas o "Carregar mais" precisa do tipo real). */
  groupSqlTypes: Record<string, string>;
  /** Grupos com uma carga de objetos em voo (indicador local da pasta). */
  loadingTypes: string[];
  /** Contagem real por object_type (query separada, sem o filtro de tipo). */
  objectCounts: Record<string, number>;
  /** Total do recorte atual (tipo + nome), vindo das contagens. */
  objectTotal: number;
  source: string;
  /** ALL_ERRORS da fonte atual: a aba Fonte também mostra a linha inválida. */
  sourceErrors: CompileError[];
  sourceErrorsAt: number | null;
  /** Objeto que produziu a fonte atual (permite abrir o Program Window). */
  sourceRef: SourceRef | null;
  /** Program Window: presente só nas abas de edição de fonte. */
  program: ProgramDoc | null;
  /** Diagram Window: presente só na aba DER (sessão própria, somente leitura). */
  diagram: DiagramTabState | null;
  /** Command Window: presente só na aba de console (sessão própria). */
  command: CommandWindowState | null;
  /** Modo debug do Program Window (PRD-003); breakpoints efêmeros por aba. */
  debug: DebugTabState | null;
  selected: string | null;
  objectPanel: ObjectPanel | null;
  bottom: BottomTab;
  busy: Busy;
  lastError: string | null;
  status: Status;
};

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
const EMPTY_SESSION = { user: '', db: '' };
const EMPTY_NUMBER_RECORD: Record<string, number> = {};
const EMPTY_STRING_RECORD: Record<string, string> = {};
const GRID_ROW_CAP = 500;
const SOURCE_LINE_CAP = 1500;
/** DDL muda o dicionário: a lista do Code Assistant é recarregada na próxima vez. */
const DDL_RE = /\b(?:create|alter|drop|rename|comment|grant|revoke|truncate)\b/i;
/** DDL estrutural que invalida o DER; os demais verbos ficam a cargo do Atualizar. */
const STRUCTURAL_DDL_VERBS = new Set(['CREATE', 'ALTER', 'DROP', 'RENAME', 'COMMENT']);


/* Rótulo pt-BR da unit no documento multi-unit (vocabulário §7.5). */
function programUnitLabel(type: string): string {
  return type === 'PACKAGE' ? 'Cabeçalho' : type === 'PACKAGE BODY' ? 'Corpo' : type;
}

/* Tipos com DROP unificado pelo Explorer: DDL por tipo (`drop <tipo>`,
   `drop public synonym`, sufixos BODY/`cascade constraints`/`force`).
   LOB, JOB e SCHEDULER JOB precisam de blocos próprios ou dono diferente
   (lacuna registrada). */
const DROP_ENABLED_TYPES = new Set([
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
  'PACKAGE',
  'PACKAGE BODY',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
  'SEQUENCE',
  'INDEX',
]);

function isDropEnabledType(type: string): boolean {
  return DROP_ENABLED_TYPES.has(normalizeType(type));
}

/** Rótulo pt-BR por tipo nos diálogos/feedback — tradução do vocabulário
    "Table dropped" etc. */
const OBJECT_DDL_LABEL: Record<string, string> = {
  TABLE: 'Tabela',
  VIEW: 'Visão',
  'MATERIALIZED VIEW': 'Visão materializada',
  SYNONYM: 'Sinônimo',
  PACKAGE: 'Package',
  'PACKAGE BODY': 'Corpo de package',
  PROCEDURE: 'Procedure',
  FUNCTION: 'Function',
  TRIGGER: 'Trigger',
  TYPE: 'Type',
  'TYPE BODY': 'Corpo de type',
  SEQUENCE: 'Sequence',
  INDEX: 'Índice',
};

function objectDdlLabel(type: string): string {
  return OBJECT_DDL_LABEL[normalizeType(type)] ?? (normalizeType(type) || 'Objeto');
}

/** Chave do filtro que produziu a listagem do Explorer.
    O owner é fixo (usuário da conexão), então só o tipo entra na chave.
    Vazio e "%" produzem a mesma listagem; normalizar evita recarga à toa. */


function explorerGroupCount(rawCounts: Record<string, number>, key: string): number {
  return canonicalTypeCounts(rawCounts).get(key) ?? 0;
}

/** Total do recorte (tipo exato, %, ou padrão) coerente com os grupos. */
function explorerTotalForRawCounts(type: string, rawCounts: Record<string, number>): number {
  return totalForType(type, canonicalTypeCounts(rawCounts), explorerGroupKey);
}

/** object_type do dicionário → detalhe próprio; package body é absorvido. */
function objectKindOf(type: string): ObjectKind | null {
  const t = normalizeType(type);
  if (t === 'PACKAGE' || t === 'PACKAGE BODY') return 'PACKAGE';
  if (t === 'TABLE' || t === 'VIEW' || t === 'SEQUENCE' || t === 'INDEX') return t;
  return null;
}

/** Erros por seção do detalhe: uma linha por seção com falha + o DDL. */
function sectionErrors(details: ObjectDetails): string[] {
  const errs: string[] = [];
  for (const section of [
    details.structure,
    details.data,
    details.constraints,
    details.indexes,
    details.tables,
    details.properties,
  ]) {
    if (section?.error) errs.push(section.error);
  }
  if (details.model?.error) errs.push(details.model.error);
  if (details.ddl?.error) errs.push(details.ddl.error);
  return errs;
}

function propertyOf(details: ObjectDetails, name: string): string | null {
  const row = details.properties?.rows.find(r => String(r?.Propriedade ?? '') === name);
  return row?.Valor == null ? null : String(row.Valor);
}

/** Texto da status bar por tipo — mesma ideia do detalhe de tabela existente. */
function objectDetailsStatus(kind: ObjectKind, owner: string, name: string, details: ObjectDetails): Status {
  const prefix = `${OBJECT_KIND_LABEL[kind]} ${owner}.${name}`;
  const errors = sectionErrors(details);
  if (errors.length) {
    return { tone: 'warn', text: `${prefix}: ${errors.length} seção(ões) com erro — veja a aba indicada.` };
  }
  if (kind === 'TABLE') {
    const parts: string[] = [];
    if (details.structure) parts.push(`${details.structure.rows.length} coluna(s)`);
    if (details.data) parts.push(`${details.data.rows.length} linha(s)`);
    if (details.constraints) parts.push(`${details.constraints.rows.length} constraint(s)`);
    if (details.indexes) parts.push(`${details.indexes.rows.length} índice(s)`);
    if (details.ddl) parts.push(details.ddl.text ? 'script' : 'script vazio');
    return {
      tone: 'ok',
      text: `${prefix}: ${parts.join(', ') || 'carregando'}${parts.length < 5 ? ' — demais abas sob demanda' : ''}.`,
    };
  }
  if (kind === 'VIEW') {
    const parts: string[] = [];
    if (details.structure) parts.push(`${details.structure.rows.length} coluna(s)`);
    if (details.data) parts.push(`${details.data.rows.length} linha(s)`);
    if (details.constraints) parts.push(`${details.constraints.rows.length} constraint(s)`);
    if (details.tables) parts.push(`${details.tables.rows.length} tabela(s) participante(s)`);
    if (details.model?.graph) parts.push(`${details.model.graph.edges.length} join(s)`);
    if (details.ddl) parts.push(details.ddl.text ? 'script' : 'script vazio');
    return {
      tone: 'ok',
      text: `${prefix}: ${parts.join(', ') || 'carregando'}${parts.length < 6 ? ' — carregando seções' : ''}.`,
    };
  }
  if (kind === 'SEQUENCE') {
    return {
      tone: 'ok',
      text: `${prefix}: máximo ${propertyOf(details, 'Valor máximo') ?? '—'}, valor atual ${
        propertyOf(details, 'Valor atual (LAST_NUMBER)') ?? '—'
      } e script carregados.`,
    };
  }
  if (kind === 'INDEX') {
    const parts: string[] = [];
    if (details.properties) {
      parts.push(`tabela afetada ${propertyOf(details, 'Tabela afetada') ?? '—'}`);
    }
    if (details.ddl) parts.push(details.ddl.text ? 'script' : 'script vazio');
    return {
      tone: 'ok',
      text: `${prefix}: ${parts.join(', ') || 'carregando'}${
        details.ddl ? '' : ' — script sob demanda'
      }.`,
    };
  }
  const specLoaded = details.spec !== undefined;
  const bodyLoaded = details.body !== undefined;
  const specLines = details.spec ? details.spec.split('\n').length : 0;
  const bodyLines = details.body ? details.body.split('\n').length : 0;
  const parts: string[] = [];
  if (specLoaded) parts.push(`cabeçalho (${specLines} linha(s))`);
  if (bodyLoaded) parts.push(`corpo (${bodyLines || 'não encontrado'}${bodyLines ? ' linha(s)' : ''})`);
  return {
    tone: bodyLoaded && !bodyLines ? 'warn' : 'ok',
    text: `${prefix}: ${parts.join(' e ') || 'carregando'}${
      bodyLoaded ? ' carregados' : ' — corpo sob demanda'
    }.`,
  };
}

/* ------------------------------ Helpers -------------------------------- */

function api(): import('./types/octobaseApi').OctoBaseApi {
  return getOctoBaseApi();
}

/** Bytes de preview chegam do IPC como Uint8Array (Buffer vira Uint8Array). */
function asPreviewBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return undefined;
}

/** Erros de IPC chegam prefixados pelo Electron ("Error invoking remote method ..."). */
function withUiTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error('Tempo esgotado ao consultar o dicionário.')),
      ms,
    );
    promise.then(
      value => {
        window.clearTimeout(timer);
        resolve(value);
      },
      error => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function formatDebugReturn(value: unknown): string {
  if (value == null) return 'NULL';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const bufferLike = value as { type?: unknown; data?: unknown };
  if (
    bufferLike?.type === 'Buffer' &&
    Array.isArray(bufferLike.data)
  ) {
    return (bufferLike.data as number[])
      .map(byte => Number(byte).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function ipcMessage(e: any): string {
  const raw = e?.message ?? String(e);
  return String(raw).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function pick(row: any, keys: string[]): any {
  for (const k of keys) {
    if (row && row[k] !== undefined && row[k] !== null) return row[k];
  }
  return undefined;
}

function formatWhen(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString('pt-BR');
}

/** Statement sob o cursor usando o MESMO splitter stateful da execução; assim
    um bloco PL/SQL não é cortado no primeiro `;` interno. */
function statementAtOffset(script: string, offset: number): string | null {
  let cursor = 0;
  for (const statement of splitScript(script)) {
    const start = script.indexOf(statement, cursor);
    if (start < 0) continue;
    const end = start + statement.length;
    if (offset >= start && offset <= end) return statement;
    cursor = end;
  }
  return null;
}

/** Cor de token do tema para APIs do Monaco que exigem hex (overviewRuler). */
function tokenColor(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/* "Ignorar código externo" (PRD-006/P3): preferência global do app, default
   ligado. Agora vive no schema versionado (behavior.debugSkipExternal). */

/* O main devolve a página como tuplas [owner, name, type, status, last_ddl]
   (§18.1: lista estreita); aceita objeto também para não quebrar chamadas
   antigas/testes. */
function toObjectRow(raw: any, fallbackOwner: string): ObjectRow {
  if (Array.isArray(raw)) {
    const [owner, name, type, status, lastDdl] = raw;
    const st = String(status ?? '').toUpperCase();
    const when = lastDdl == null ? null : String(lastDdl);
    return {
      owner: String(owner ?? fallbackOwner ?? '').toUpperCase(),
      name: String(name ?? ''),
      type: String(type ?? ''),
      invalid: st === 'INVALID',
      lastDdl: when ? formatWhen(when) : null,
    };
  }
  const status = String(pick(raw, ['STATUS', 'status']) ?? '').toUpperCase();
  const lastDdl = pick(raw, ['LAST_DDL_TIME', 'last_ddl_time', 'CREATED', 'created']);
  const when = lastDdl === undefined ? null : String(lastDdl);
  return {
    owner: String(pick(raw, ['OWNER', 'owner']) ?? fallbackOwner ?? '').toUpperCase(),
    name: String(pick(raw, ['OBJECT_NAME', 'object_name']) ?? ''),
    type: String(pick(raw, ['OBJECT_TYPE', 'object_type']) ?? ''),
    invalid: status === 'INVALID',
    lastDdl: when ? formatWhen(when) : null,
  };
}

function asDate(value: any): { label: string; title: string } | null {
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return { label: value.toLocaleString('pt-BR'), title: value.toISOString() };
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
    const d = new Date(value);
    if (isNaN(d.getTime())) return null;
    return { label: d.toLocaleString('pt-BR'), title: value };
  }
  return null;
}

function numericColumns(cols: string[], rows: any[]): Set<string> {
  const sample = rows.slice(0, 40);
  const out = new Set<string>();
  for (const c of cols) {
    let seen = false;
    let allNum = true;
    for (const r of sample) {
      const v = r?.[c];
      if (v === null || v === undefined) continue;
      seen = true;
      if (typeof v !== 'number') {
        allNum = false;
        break;
      }
    }
    if (seen && allNum) out.add(c);
  }
  return out;
}

/* ---------------------------- Subcomponentes --------------------------- */

type CellRect = { left: number; top: number; width: number; height: number };
type CellLink = { title: string; onClick: () => void };

/** Argumentos da edição in-cell: o App resolve o original no statement. */
export type CellCommitArgs = {
  row: any;
  rowId: string;
  column: string;
  value: string | null;
};

export type LobEditArgs = {
  row: any;
  rowId: string;
  rowNumber: number;
  column: string;
  columnEdit: EditColumn;
  ref: LobRef | null;
  anchor: CellRect;
};

type GridDraft = {
  rowId: string;
  column: string;
  kind: EditColumn['kind'];
  anchor: CellRect;
  value: unknown;
};

export type ResultGridHandle = {
  commitDraft: () => Promise<boolean>;
  cancelDraft: () => void;
};

type ClobEditState = {
  tabId: string;
  statementIndex: number;
  rowId: string;
  rowNumber: number;
  column: string;
  edit: EditColumn;
  loading: boolean;
  error: string | null;
  text?: string;
  mime?: string;
  size: number;
  truncated: boolean;
  ref: LobRef | null;
};

type BlobEditState = {
  tabId: string;
  statementIndex: number;
  rowId: string;
  rowNumber: number;
  column: string;
  edit: EditColumn;
  ref: LobRef | null;
  currentNull: boolean;
  anchor: CellRect;
};

function Cell({
  value,
  type,
  formats,
  link,
  onLobAction,
  onStartEdit,
  editable,
  posted,
  active,
  selected,
  frozenLeft,
  readOnlyReason,
}: {
  value: any;
  type?: string;
  formats: DataFormats;
  link?: CellLink;
  onLobAction?: (ref: LobRef) => void;
  onStartEdit?: (rect: CellRect) => void;
  editable?: boolean;
  posted?: boolean;
  active?: boolean;
  selected?: boolean;
  frozenLeft?: number;
  readOnlyReason?: string;
}) {
  const start = onStartEdit
    ? (event: React.MouseEvent<HTMLElement>) => {
        const td = (event.currentTarget as HTMLElement).closest('td');
        if (!td) return;
        /* O popover devolve o foco para a célula ao fechar. */
        td.focus({ preventScroll: true });
        const rect = td.getBoundingClientRect();
        onStartEdit({
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        });
      }
    : undefined;
  const classes = (base?: string) =>
    [
      base,
      editable ? 'cell--editable' : '',
      active ? 'cell--active' : '',
      selected ? 'cell--selected' : '',
      posted ? 'cell--posted' : '',
      frozenLeft !== undefined ? 'cell--frozen' : '',
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  const cellStyle = frozenLeft !== undefined ? { left: frozenLeft } : undefined;
  const selectedAttr = selected ? 'true' : undefined;
  const mark = posted ? (
    <span className="cell-post-dot" aria-label="alteração nesta transação" title="alteração gravada nesta transação" />
  ) : null;
  const reasonSuffix = readOnlyReason ? ` — ${readOnlyReason}` : '';
  const focusable = editable ? -1 : undefined;

  if (value === null || value === undefined) {
    return (
      <td
        className={classes('cell--null')}
        title={editable ? 'NULL — clique para editar' : `NULL${reasonSuffix}`}
        tabIndex={focusable}
        style={cellStyle}
        aria-selected={selectedAttr}
        onClick={editable ? start : undefined}
      >
        NULL
        {mark}
      </td>
    );
  }

  if (isLobRef(value)) {
    const label = lobLabel(value);
    const handler = onStartEdit ? start : onLobAction ? () => onLobAction(value) : undefined;
    if (!handler) {
      return (
        <td
          className={classes('cell--lob')}
          title={`${value.kind}${reasonSuffix}`}
          tabIndex={focusable}
          style={cellStyle}
          aria-selected={selectedAttr}
        >
          {label}
          {mark}
        </td>
      );
    }
    return (
      <td
        className={classes('cell--lob')}
        title={`${value.kind} — ${editable ? 'editar conteúdo' : 'visualizar conteúdo'}${reasonSuffix}`}
        tabIndex={focusable}
        style={cellStyle}
        aria-selected={selectedAttr}
      >
        <button
          type="button"
          className="cell-link cell-link--lob"
          title={editable ? `Editar ${value.kind}` : `Visualizar ${value.kind}`}
          onClick={handler}
        >
          <IconEye size={12} />
          {label}
        </button>
        {mark}
      </td>
    );
  }

  let className = '';
  let title = '';
  let content: React.ReactNode = '';
  /* NUMBER(38) editável chega como string; acima de 15 dígitos significativos a
     máscara arredondaria a exibição. Mostra a string exata, sem milhar. */
  const significantDigits =
    typeof value === 'string'
      ? value.replace(/[^0-9]/g, '').replace(/^0+/, '').length
      : 0;
  const exactBigNumber =
    typeof value === 'string' &&
    /NUMBER|FLOAT|DOUBLE|DECIMAL|INTEGER/.test((type ?? '').toUpperCase()) &&
    significantDigits > 15;
  const formatted = exactBigNumber ? null : formatCellValue(value, type, formats);
  if (exactBigNumber) {
    className = 'is-num';
    title = value;
    content = value;
  } else if (formatted) {
    className = formatted.kind === 'date' ? 'cell--date' : 'is-num';
    title = value instanceof Date ? value.toISOString() : String(value);
    content = formatted.text;
  } else if (
    typeof value === 'number' ||
    (/NUMBER|FLOAT|DOUBLE|DECIMAL|INTEGER/.test((type ?? '').toUpperCase()) &&
      typeof value === 'string')
  ) {
    className = 'is-num';
    title = String(value);
    content = String(value);
  } else {
    /* Tipo de data com máscara inválida: mantém a leitura atual em vez de
       despejar o ISO cru. Tipo conhecido não-data nunca cai aqui (VARCHAR2 com
       texto ISO continua texto; a decisão é pelo tipo da coluna). */
    const dt = !type || dateKindForType(type) ? asDate(value) : null;
    if (dt) {
      className = 'cell--date';
      title = dt.title;
      content = dt.label;
    } else {
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      title = text;
      content = text;
    }
  }

  if (link) {
    return (
      <td
        className={classes(className)}
        title={`${title} — ${link.title}${reasonSuffix}`}
        tabIndex={focusable}
        style={cellStyle}
        aria-selected={selectedAttr}
      >
        <span className="cell-link-wrap">
          <button type="button" className="cell-link" title={link.title} onClick={link.onClick}>
            {content}
          </button>
          {editable && onStartEdit && (
            <button
              type="button"
              className="cell-edit-btn"
              title="Editar valor"
              aria-label={`Editar valor de ${title}`}
              onClick={event => {
                event.stopPropagation();
                start?.(event);
              }}
            >
              <IconPencil size={11} />
            </button>
          )}
        </span>
        {mark}
      </td>
    );
  }
  return (
    <td
      className={classes(className)}
      title={editable ? `${title} — clique para editar` : `${title}${reasonSuffix}`}
      tabIndex={focusable}
      style={cellStyle}
      aria-selected={selectedAttr}
      onClick={editable ? start : undefined}
    >
      {content}
      {mark}
    </td>
  );
}

/* Categoria do tipo → glifo do cabeçalho. O rótulo completo (com tamanho) fica no title. */
type ColKind = 'text' | 'number' | 'date' | 'bool' | 'json' | 'binary' | 'other';

function colKind(type: string): ColKind {
  const t = (type || '').toUpperCase();
  if (/NUMBER|FLOAT|DOUBLE|DECIMAL|INTEGER|VECTOR/.test(t)) return 'number';
  if (/DATE|TIMESTAMP|INTERVAL/.test(t)) return 'date';
  if (/BOOLEAN/.test(t)) return 'bool';
  if (/JSON/.test(t)) return 'json';
  if (/RAW|BLOB|BFILE/.test(t)) return 'binary';
  if (/CHAR|CLOB|LONG|ROWID|XML|OBJECT/.test(t)) return 'text';
  return 'other';
}

function TypeGlyph({ type }: { type: string }) {
  switch (colKind(type)) {
    case 'number':
      return <IconHash size={12} />;
    case 'date':
      return <IconTypeDate />;
    case 'bool':
      return <IconTypeBool />;
    case 'json':
      return <IconBraces size={12} />;
    case 'binary':
      return <IconTypeBinary />;
    case 'text':
      return <IconTypeText />;
    default:
      return <IconTypeOther />;
  }
}

type SortState = { col: string; dir: 'asc' | 'desc' } | null;

export function ResultGrid({
  rows,
  columns,
  info,
  formats,
  dim,
  incomplete,
  more,
  cursorId,
  sessionId,
  loadingMore,
  onLoadMore,
  onExportEvent,
  onCursorConsumed,
  onLinkedQuery,
  onLobAction,
  resetToken,
  edit,
  editJournal,
  editResultKey,
  onCellCommit,
  onLobEdit,
  gridRef,
}: {
  rows: any[];
  columns?: string[];
  info?: ColumnInfo[];
  formats: DataFormats;
  dim?: boolean;
  /** Plano de edição do resultado (FOR UPDATE); ausente = sem edição. */
  edit?: EditInfo;
  /** Originais por rowid+coluna das edições já postadas nesta transação. */
  editJournal?: EditJournal;
  /** Identidade do resultado para filtrar o journal (tabela#índice). */
  editResultKey?: string;
  onCellCommit?: (args: CellCommitArgs) => Promise<CellCommitResult>;
  onLobEdit?: (args: LobEditArgs) => void;
  /** Handle imperativo para Commit/Executar (commitDraft) e Rollback (cancelDraft). */
  gridRef?: React.MutableRefObject<ResultGridHandle | null>;
  /** Uma página falhou; o grid/exportação precisam avisar. */
  incomplete?: boolean;
  /** Há mais linhas no cursor; o scroll pede a próxima página. */
  more?: boolean;
  cursorId?: string;
  /** Sessão dona do cursor; habilita exportação por cursor no main. */
  sessionId?: string;
  loadingMore?: boolean;
  /** Pede a próxima página de 200 ao chegar perto do fim. */
  onLoadMore?: () => void;
  onExportEvent?: (event: ResultExportEvent) => void;
  /** Cursor consumido pela exportação; limpa `more` na aba. */
  onCursorConsumed?: () => void;
  onLinkedQuery?: (req: LinkedQueryRequest) => void;
  onLobAction?: (ref: LobRef, column: string, row?: number) => void;
  /** Muda quando uma nova execução começa; páginas anexadas não resetam o sort. */
  resetToken?: unknown;
}) {
  const cols = columns?.length ? columns : rows.length ? Object.keys(rows[0]) : [];
  const colsKey = cols.join('\u0000');
  const nums = useMemo(() => numericColumns(cols, rows), [colsKey, rows]);
  const [sort, setSort] = useState<SortState>(null);
  /** Cursor de célula (linha absoluta em `sorted`, coluna em `cols`). */
  const [cursor, setCursor] = useState<GridCursor | null>(null);
  /** Intervalo selecionado; null = só o cursor (ou nada). */
  const [selection, setSelection] = useState<GridSelection | null>(null);
  const selectionDragRef = useRef(false);
  const copyNoticeTimerRef = useRef<number | null>(null);
  const [frozenCols, setFrozenCols] = useState(0);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const firstRowRef = useRef<HTMLTableRowElement | null>(null);
  const rafRef = useRef(0);
  /** Alvo do Page Down que depende de carregar a próxima página. */
  const pendingPageScrollRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const [widthState, setWidthState] = useState<{ key: string; widths: number[] } | null>(null);
  const [draft, setDraft] = useState<GridDraft | null>(null);
  const draftRef = useRef<GridDraft | null>(null);
  const cellEditorRef = useRef<CellEditorHandle | null>(null);
  const dateEditorRef = useRef<DateEditorHandle | null>(null);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  /* Nova execução/aba = ordem original e topo; páginas anexadas não resetam. */
  useLayoutEffect(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingPageScrollRef.current = null;
    setSort(null);
    setCursor(null);
    setSelection(null);
    setFrozenCols(0);
    setCopyNotice(null);
    selectionDragRef.current = false;
    setDraft(null);
    draftRef.current = null;
    const el = wrapRef.current;
    if (el) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    }
    setScrollTop(0);
  }, [resetToken ?? rows]);

  /* Page Down que caiu além do carregado: após a página chegar, rola até o alvo. */
  useLayoutEffect(() => {
    const pending = pendingPageScrollRef.current;
    if (pending == null || loadingMore) return;
    if (incomplete) {
      pendingPageScrollRef.current = null;
      return;
    }
    const el = wrapRef.current;
    if (!el) return;
    pendingPageScrollRef.current = null;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const target = Math.min(pending, maxTop);
    el.scrollTop = target;
    setScrollTop(target);
  }, [rows.length, loadingMore, incomplete, more]);

  const metaOf = useMemo(() => {
    const byName = new Map((info ?? []).map(item => [item.name, item] as const));
    return (c: string) => byName.get(c);
  }, [info]);
  const kindOf = (c: string): ColKind => {
    const m = metaOf(c);
    return m ? colKind(m.type) : nums.has(c) ? 'number' : 'text';
  };

  const startEdit = (row: any, column: string, anchor: CellRect) => {
    if (!edit?.editable || edit.expired) return;
    const columnEdit = edit.columns[column];
    if (!columnEdit?.editable) return;
    const rowId = row?.[ROW_ID_PROPERTY];
    if (!rowId) return;
    if (columnEdit.kind === 'clob' || columnEdit.kind === 'blob') {
      onLobEdit?.({
        row,
        rowId: String(rowId),
        rowNumber: rows.indexOf(row) + 1,
        column,
        columnEdit,
        ref: isLobRef(row[column]) ? row[column] : null,
        anchor,
      });
      return;
    }
    setDraft({
      rowId: String(rowId),
      column,
      kind: columnEdit.kind,
      anchor,
      value: row[column],
    });
  };

  const commitCell = useCallback(
    async (value: string | null): Promise<CellCommitResult> => {
      const current = draftRef.current;
      if (!current || !onCellCommit) return { ok: false, error: 'Edição indisponível.' };
      const row = (rows ?? []).find(r => r?.[ROW_ID_PROPERTY] === current.rowId);
      if (!row) return { ok: false, error: 'Linha não encontrada.' };
      /* Sem alteração efetiva: fecha o editor sem DML. DATE/TIMESTAMP comparam
         o instante (o grid recebe ISO UTC e o editor devolve wall-clock). */
      const kind = edit?.columns[current.column]?.kind;
      const original = row[current.column];
      /* Só compara como número quando o original é number (FLOAT/BINARY).
         NUMBER(38) editável chega como string; Number() arredondaria e um
         último dígito alterado viraria no-op falso. */
      const numericSame =
        kind === 'number' &&
        typeof original === 'number' &&
        value !== null &&
        Number.isFinite(Number(value)) &&
        original === Number(value);
      const dateSame =
        (kind === 'date' || kind === 'timestamp') &&
        typeof original === 'string' &&
        typeof value === 'string' &&
        Number.isFinite(Date.parse(original)) &&
        Date.parse(original) === Date.parse(value);
      if (Object.is(original, value) || numericSame || dateSame) {
        setDraft(null);
        draftRef.current = null;
        return { ok: true };
      }
      const result = await onCellCommit({
        row,
        rowId: current.rowId,
        column: current.column,
        value,
      });
      if (result.ok) {
        /* O usuário pode ter começado a editar outra célula durante o post;
           só fecha o rascunho que ainda é o desta requisição. */
        const active = draftRef.current;
        if (
          active &&
          active.rowId === current.rowId &&
          active.column === current.column
        ) {
          setDraft(null);
          draftRef.current = null;
        }
      }
      return result;
    },
    [rows, onCellCommit],
  );

  const commitDraft = useCallback(async () => {
    const current = draftRef.current;
    if (!current) return true;
    if (current.kind === 'date' || current.kind === 'timestamp') {
      return (await dateEditorRef.current?.commit()) ?? false;
    }
    if (cellEditorRef.current) {
      return cellEditorRef.current.commit();
    }
    /* Linha saiu da janela virtual: o rascunho vive no grid; posta direto. */
    const result = await commitCell(String(current.value ?? ''));
    return result.ok;
  }, [commitCell]);

  const cancelDraft = useCallback(() => {
    if (
      draftRef.current?.kind === 'date' ||
      draftRef.current?.kind === 'timestamp'
    ) {
      dateEditorRef.current?.cancel();
    } else {
      cellEditorRef.current?.cancel();
    }
    setDraft(null);
    draftRef.current = null;
  }, []);

  useEffect(() => {
    const endSelection = () => {
      selectionDragRef.current = false;
    };
    window.addEventListener('mouseup', endSelection);
    return () => {
      window.removeEventListener('mouseup', endSelection);
      if (copyNoticeTimerRef.current) {
        window.clearTimeout(copyNoticeTimerRef.current);
        copyNoticeTimerRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!gridRef) return;
    gridRef.current = { commitDraft, cancelDraft };
    return () => {
      if (gridRef.current?.commitDraft === commitDraft) gridRef.current = null;
    };
  }, [gridRef, commitDraft, cancelDraft]);

  const resultJournal = useMemo(
    () =>
      editJournal && editResultKey
        ? journalForResult(editJournal, editResultKey)
        : {},
    [editJournal, editResultKey],
  );

  const postedRowIds = useMemo(() => journaledRowIds(resultJournal), [resultJournal]);
  const postedCount = useMemo(() => {
    const ids = new Set(
      (rows ?? []).map(row => row?.[ROW_ID_PROPERTY]).filter(Boolean),
    );
    return Object.values(resultJournal).filter(entry => ids.has(entry.rowId)).length;
  }, [resultJournal, rows]);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const kind = kindOf(sort.col);
    const sign = sort.dir === 'asc' ? 1 : -1;
    const missing = (v: any) => v === null || v === undefined;
    const compare = (a: any, b: any) => {
      switch (kind) {
        case 'number': {
          /* NUMBER chega como string para preservar 38 dígitos; BigInt compara
             sem passar pelo double. */
          const exact = compareNumberText(a, b);
          if (exact !== null) return exact;
          const na = Number(a);
          const nb = Number(b);
          return Number.isFinite(na) && Number.isFinite(nb)
            ? na - nb
            : String(a).localeCompare(String(b), 'pt-BR');
        }
        case 'date': {
          const da = Date.parse(String(a));
          const db = Date.parse(String(b));
          return Number.isFinite(da) && Number.isFinite(db)
            ? da - db
            : String(a).localeCompare(String(b), 'pt-BR');
        }
        case 'bool':
          return Number(a) - Number(b);
        default:
          return String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' });
      }
    };
    return [...rows].sort((ra, rb) => {
      const a = ra?.[sort.col];
      const b = rb?.[sort.col];
      /* Oracle: ASC joga NULL por último; DESC joga NULL primeiro. */
      if (missing(a) || missing(b)) {
        if (missing(a) && missing(b)) return 0;
        return (missing(a) ? 1 : -1) * (sort.dir === 'asc' ? 1 : -1);
      }
      return sign * compare(a, b);
    });
  }, [rows, sort, info, nums]);

  /* Cursor não pode apontar para linha/coluna que sumiu (sort/página nova). */
  useEffect(() => {
    setCursor(current => clampGridCursor(current, sorted.length, cols.length));
    setSelection(current => clampGridSelection(current, sorted.length, cols.length));
  }, [sorted.length, cols.length]);
  useEffect(() => {
    setFrozenCols(current => Math.min(current, cols.length));
  }, [cols.length]);
  /* Viewport do scroll: ResizeObserver cobre troca de painel/altura da janela. */
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      setViewportHeight(el.clientHeight);
      setScrollTop(el.scrollTop);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [colsKey]);

  /* Altura real de uma linha (todas são nowrap); medida uma vez por resultado. */
  useLayoutEffect(() => {
    const el = firstRowRef.current;
    if (!el) return;
    const height = el.getBoundingClientRect().height;
    if (height > 0 && Math.abs(height - rowHeight) > 0.5) setRowHeight(height);
  }, [colsKey, resetToken, rowHeight, viewportHeight]);

  /* Congela as larguras na primeira página para o corpo virtual não "pular". */
  const widthKey = `${String(resetToken ?? '')}|${colsKey}`;
  const widthsFor = widthState?.key === widthKey ? widthState.widths : null;
  useLayoutEffect(() => {
    if (widthsFor || !viewportHeight) return;
    const el = wrapRef.current;
    if (!el) return;
    const ths = [...el.querySelectorAll<HTMLElement>('thead th')];
    if (!ths.length) return;
    const values = ths.map(th => th.getBoundingClientRect().width);
    if (!values.every(width => Number.isFinite(width) && width > 0)) return;
    setWidthState({ key: widthKey, widths: values });
  }, [widthKey, widthsFor, viewportHeight]);

  /* Altura total do conteúdo após o commit: mantém Page Down correto no fim. */
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (el) setContentHeight(el.scrollHeight);
  }, [rows.length, rowHeight, viewportHeight, widthsFor]);

  const selectionRange = useMemo(() => gridSelectionRange(selection), [selection]);
  /* Offsets sticky: índice 0 é o rownum; 1..N são as colunas congeladas. */
  const frozenOffsets = useMemo(() => {
    if (!widthsFor || frozenCols <= 0) return null;
    const offsets = [0];
    let left = widthsFor[0] ?? 0;
    for (let index = 0; index < frozenCols; index += 1) {
      offsets.push(left);
      left += widthsFor[index + 1] ?? 0;
    }
    return offsets;
  }, [widthsFor, frozenCols]);

  const copySelection = useCallback(
    async (format: 'tsv' | 'csv', header: boolean) => {
      const range = selection
        ? gridSelectionRange(selection)
        : cursor
          ? { top: cursor.row, bottom: cursor.row, left: cursor.col, right: cursor.col }
          : null;
      if (!range) return;
      const text = selectionDelimitedText(sorted, cols, range, { format, header });
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      const count = (range.bottom - range.top + 1) * (range.right - range.left + 1);
      setCopyNotice(
        `${count} célula(s) copiada(s) — ${format.toUpperCase()}${header ? ' com' : ' sem'} cabeçalho`,
      );
      if (copyNoticeTimerRef.current) window.clearTimeout(copyNoticeTimerRef.current);
      copyNoticeTimerRef.current = window.setTimeout(() => {
        copyNoticeTimerRef.current = null;
        setCopyNotice(null);
      }, 2400);
    },
    [selection, cursor, sorted, cols],
  );

  const virtual = useMemo(
    () =>
      virtualWindow(
        sorted.length,
        scrollTop,
        viewportHeight || 600,
        rowHeight,
        DEFAULT_OVERSCAN,
      ),
    [sorted.length, scrollTop, viewportHeight, rowHeight],
  );
  /* Antes de congelar as larguras, renderiza a primeira página inteira para a
     medição ser representativa; depois só a janela virtual. */
  const measuringWidths = !widthsFor;
  const visible = measuringWidths
    ? sorted.slice(0, Math.min(sorted.length, 200))
    : sorted.slice(virtual.start, virtual.end);
  const visibleStart = measuringWidths ? 0 : virtual.start;
  const topPad = measuringWidths ? 0 : virtual.topPad;
  const bottomPad = measuringWidths
    ? Math.max(0, (sorted.length - visible.length) * rowHeight)
    : virtual.bottomPad;

  /* Mantém a célula do cursor visível e com foco visual (cell--active). */
  useLayoutEffect(() => {
    if (!cursor) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    const top = cursor.row * rowHeight;
    if (top < wrap.scrollTop) wrap.scrollTop = top;
    else if (top + rowHeight > wrap.scrollTop + wrap.clientHeight) {
      wrap.scrollTop = top + rowHeight - wrap.clientHeight;
    }
  }, [cursor, rowHeight]);
  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      /* Rolagem manual cancela um Page Down que aguardava a página. */
      pendingPageScrollRef.current = null;
      setScrollTop(el.scrollTop);
      if (
        shouldLoadMore(
          {
            scrollTop: el.scrollTop,
            clientHeight: el.clientHeight,
            scrollHeight: el.scrollHeight,
          },
          Boolean(more && cursorId),
          loadingMore,
        )
      ) {
        onLoadMore?.();
      }
    });
  };

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const pageBy = (direction: 'up' | 'down') => {
    const el = wrapRef.current;
    if (!el) return;
    if (direction === 'up') {
      pendingPageScrollRef.current = null;
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
      const target = pageScrollTarget(el.scrollTop, 'up', rowHeight, maxTop);
      el.scrollTop = target;
      setScrollTop(target);
      return;
    }
    if (loadingMore) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const desired = el.scrollTop + PAGE_ROWS * rowHeight;
    if (desired > maxTop + 1 && more && cursorId) {
      pendingPageScrollRef.current = desired;
      onLoadMore?.();
      return;
    }
    const target = pageScrollTarget(el.scrollTop, 'down', rowHeight, maxTop);
    el.scrollTop = target;
    setScrollTop(target);
    if (
      shouldLoadMore(
        { scrollTop: target, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight },
        Boolean(more && cursorId),
        loadingMore,
      )
    ) {
      onLoadMore?.();
    }
  };

  const cellAtEvent = (target: EventTarget | null): GridCursor | null => {
    const td = (target as HTMLElement | null)?.closest('td') as HTMLTableCellElement | null;
    const tr = td?.closest('tr[data-row]') as HTMLTableRowElement | null;
    if (!td || !tr) return null;
    const row = Number(tr.dataset.row);
    const col = td.cellIndex - 1;
    if (!Number.isFinite(row) || col < 0 || col >= cols.length) return null;
    return { row, col };
  };

  const handleGridMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const cell = cellAtEvent(event.target);
    if (!cell) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select')) return;
    wrapRef.current?.focus({ preventScroll: true });
    selectionDragRef.current = true;
    setCursor(cell);
    setSelection(current => {
      if (event.shiftKey) {
        return extendGridSelection(current ?? startGridSelection(cursor ?? cell), cell);
      }
      return startGridSelection(cell);
    });
  };

  const handleGridMouseOver = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!selectionDragRef.current || (event.buttons & 1) === 0) return;
    const cell = cellAtEvent(event.target);
    if (!cell) return;
    setCursor(cell);
    setSelection(current => current ? { ...current, focus: cell } : startGridSelection(cell));
  };

  const moveCursor = (deltaRow: number, deltaCol: number, extend = false) => {
    const next = moveGridCursor(
      cursor,
      deltaRow,
      deltaCol,
      sorted.length,
      cols.length,
      visibleStart,
    );
    if (!next) return;
    setCursor(next);
    setSelection(current => extend ? extendGridSelection(current, next) : null);
  };
  const moveCursorTo = (row: number, col: number, extend: boolean) => {
    const next = clampGridCursor({ row, col }, sorted.length, cols.length);
    if (!next) return;
    setCursor(next);
    setSelection(current => extend ? extendGridSelection(current, next) : null);
  };
  const activateCursor = () => {
    const current = cursor;
    if (!current) {
      moveCursor(0, 0);
      return;
    }
    const wrap = wrapRef.current;
    const row = wrap?.querySelector<HTMLTableRowElement>(`tr[data-row="${current.row}"]`);
    const cell = row?.children[current.col + 1] as HTMLElement | undefined;
    const clickTarget = (cell?.querySelector('button') as HTMLElement | null) ?? cell;
    /* O clique da própria célula inicia edição/LOB com o mesmo caminho do mouse. */
    clickTarget?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      void copySelection(event.altKey ? 'csv' : 'tsv', !event.shiftKey);
      return;
    }
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      const all = selectAllGrid(sorted.length, cols.length);
      setSelection(all);
      if (all) setCursor(all.anchor);
      return;
    }
    if (event.key === 'Escape') {
      setSelection(null);
      return;
    }
    if (event.altKey || mod) return;
    if (event.key === 'PageDown') {
      event.preventDefault();
      pageBy('down');
    } else if (event.key === 'PageUp') {
      event.preventDefault();
      pageBy('up');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveCursor(1, 0, event.shiftKey);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveCursor(-1, 0, event.shiftKey);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveCursor(0, 1, event.shiftKey);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveCursor(0, -1, event.shiftKey);
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveCursorTo(cursor?.row ?? visibleStart, 0, event.shiftKey);
    } else if (event.key === 'End') {
      event.preventDefault();
      moveCursorTo(cursor?.row ?? visibleStart, cols.length - 1, event.shiftKey);
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      activateCursor();
    }
  };

  if (!cols.length) return null;

  const maxTop = Math.max(0, contentHeight - (viewportHeight || 0));
  const canPageUp = scrollTop > 0;
  const canPageDown =
    sorted.length > 0 &&
    !loadingMore &&
    (Boolean(more && cursorId) || scrollTop < maxTop - 1);

  const sortPartialNote =
    sort && more && cursorId
      ? ' A ordenação local cobre apenas as linhas já carregadas.'
      : '';
  const footerNote = !onLoadMore && !incomplete
    ? ''
    : loadingMore
      ? 'Carregando mais linhas…'
      : incomplete
        ? 'Resultado incompleto — reexecute a consulta para carregar o restante.'
        : more && cursorId
          ? `Role ou use Page Down para carregar mais linhas.${sortPartialNote}`
          : sorted.length
            ? `Fim do resultado.${sortPartialNote}`
            : '';

  const toggle = (c: string) =>
    setSort(s => (s?.col !== c ? { col: c, dir: 'asc' } : s.dir === 'asc' ? { col: c, dir: 'desc' } : null));
  const freezeToCursor = () => {
    const column = cursor?.col ?? 0;
    setFrozenCols(Math.max(1, Math.min(cols.length, column + 1)));
  };

  return (
    <div className={dim ? 'grid-scroll is-dim' : 'grid-scroll'}>
      {onExportEvent && (
        <div className="grid-toolbar">
          <span className="grid-toolbar__meta">
            {rows.length} linha(s)
            {incomplete ? ' · incompleto' : ''}
            {sort ? ` · ordenado por ${sort.col} (${sort.dir})` : ''}
            {copyNotice && (
              <span className="grid-copy-note" role="status" aria-live="polite">
                {' '}· {copyNotice}
              </span>
            )}
          </span>
          <span className="grid-toolbar__state">
            {edit && !edit.expired && (
              <span
                className={`grid-edit-state${edit.editable ? ' is-editable' : ' is-readonly'}`}
                title={
                  edit.editable
                    ? `Edição habilitada${edit.table ? ` — ${edit.table}` : ''}`
                    : edit.reason ?? 'Resultado somente leitura.'
                }
                aria-label={
                  edit.editable
                    ? `Editável${edit.table ? ` — ${edit.table}` : ''}`
                    : `Somente leitura — ${edit.reason ?? 'sem plano de edição'}`
                }
              >
                {edit.editable ? <IconPencil size={12} /> : <IconLock size={12} />}
                {edit.editable ? 'editável · FOR UPDATE' : 'somente leitura'}
              </span>
            )}
            {postedCount > 0 && (
              <span
                className="grid-edit-count"
                title={`${postedCount} célula(s) gravada(s) nesta transação; use Commit ou Rollback.`}
              >
                · {postedCount} alteração(ões) nesta transação
              </span>
            )}
          </span>
          <div className="grid-toolbar__actions">
            <div className="grid-freeze-actions" role="group" aria-label="Congelamento de colunas">
              <button
                type="button"
                className="btn btn--ghost grid-freeze-btn"
                onClick={freezeToCursor}
                title="Congelar colunas até a coluna do cursor (ou a primeira)"
                aria-label="Congelar colunas até a coluna do cursor"
              >
                <IconLock size={13} />
                <span>Congelar</span>
              </button>
              {frozenCols > 0 && (
                <button
                  type="button"
                  className="btn btn--ghost grid-freeze-btn"
                  onClick={() => setFrozenCols(0)}
                  title="Descongelar todas as colunas"
                  aria-label="Descongelar colunas"
                >
                  <IconX size={13} />
                  <span>Descongelar</span>
                </button>
              )}
            </div>
            <CopyMenu
              disabled={!selection && !cursor}
              onCopy={(format, header) => void copySelection(format, header)}
            />
            <div className="grid-page-actions" role="group" aria-label="Rolagem por página">
              <button
                type="button"
                className="btn btn--ghost grid-page-btn"
                disabled={!canPageUp}
                onClick={() => pageBy('up')}
                title="Rolar 200 linhas para cima (Page Up)"
                aria-label="Page Up — rolar 200 linhas para cima"
                aria-keyshortcuts="PageUp"
              >
                <IconChevronUp size={14} />
              </button>
              <button
                type="button"
                className="btn btn--ghost grid-page-btn"
                disabled={!canPageDown}
                onClick={() => pageBy('down')}
                title="Rolar 200 linhas para baixo (Page Down)"
                aria-label="Page Down — rolar 200 linhas para baixo"
                aria-keyshortcuts="PageDown"
              >
                <IconChevronDown size={14} />
              </button>
            </div>
            <ExportMenu
              rows={sorted}
              getRows={format =>
                /* JSON/XML são dados, não relatório: preserva ISO/valor bruto.
                   CSV/HTML continuam usando a máscara de exibição escolhida. */
                format === 'json' || format === 'xml'
                  ? sorted
                  : formatRowsForExport(sorted, cols, c => metaOf(c)?.type, formats)
              }
              columns={cols}
              sessionId={sessionId}
              cursorId={cursorId}
              incomplete={incomplete}
              more={more}
              beforeExport={commitDraft}
              onCursorConsumed={onCursorConsumed}
              onEvent={onExportEvent}
            />
          </div>
        </div>
      )}
      <div
        className="grid-wrap"
        ref={wrapRef}
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        onMouseDown={handleGridMouseDown}
        onMouseOver={handleGridMouseOver}
        onClickCapture={event => {
          const target = event.target as HTMLElement | null;
          const td = target?.closest('td') as HTMLTableCellElement | null;
          const tr = td?.closest('tr[data-row]') as HTMLTableRowElement | null;
          if (!td || !tr) return;
          const row = Number(tr.dataset.row);
          const col = td.cellIndex - 1;
          if (Number.isFinite(row) && col >= 0 && col < cols.length) setCursor({ row, col });
        }}
        tabIndex={0}
        role="region"
        aria-label="Resultados da consulta"
      >
        <table
          className="grid"
          aria-rowcount={sorted.length + 1}
          style={widthsFor ? { tableLayout: 'fixed' } : undefined}
        >
          {widthsFor && (
            <colgroup>
              {widthsFor.map((width, i) => (
                <col key={i} style={{ width: `${width}px` }} />
              ))}
            </colgroup>
          )}
          <thead>
            <tr>
              <th
                className={`rownum${frozenOffsets ? ' is-frozen' : ''}`}
                scope="col"
                style={frozenOffsets ? { left: 0 } : undefined}
              >
                #
              </th>
              {cols.map((c, ci) => {
                const m = metaOf(c);
                const dir = sort?.col === c ? sort.dir : null;
                const columnEdit = edit?.columns[c];
                const frozenLeft = frozenOffsets && ci < frozenCols
                  ? frozenOffsets[ci + 1]
                  : undefined;
                const readOnly = Boolean(
                  columnEdit && !columnEdit.editable && !edit?.expired,
                );
                const title = [
                  c,
                  m?.type,
                  m?.pk ? 'PK' : null,
                  m?.fk ? 'FK' : null,
                  m?.nullable === false ? 'NOT NULL' : null,
                  readOnly && columnEdit?.reason ? columnEdit.reason : null,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <th
                    key={c}
                    scope="col"
                    aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
                    className={
                      [
                        kindOf(c) === 'number' ? 'is-num' : '',
                        dir ? 'is-sorted' : '',
                        frozenLeft !== undefined ? 'is-frozen' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                    style={frozenLeft !== undefined ? { left: frozenLeft } : undefined}
                  >
                    <button
                      type="button"
                      className="grid__sort"
                      onClick={() => toggle(c)}
                      title={`${title} — clique para ordenar (asc · desc · original)`}
                    >
                      {m?.type && (
                        <span className="grid__icon" aria-hidden="true">
                          <TypeGlyph type={m.type} />
                        </span>
                      )}
                      <span className="grid__col">{c}</span>
                      {m?.pk && <span className="colflag colflag--pk">PK</span>}
                      {m?.fk && <span className="colflag colflag--fk">FK</span>}
                      {readOnly && (
                        <span
                          className="grid__lock"
                          title={columnEdit?.reason ?? 'Somente leitura'}
                          aria-label={`Somente leitura: ${columnEdit?.reason ?? ''}`}
                        >
                          <IconLock size={10} />
                        </span>
                      )}
                      <span className="grid__caret" aria-hidden="true">
                        <IconChevronDown />
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {topPad > 0 && (
              <tr className="grid-spacer" aria-hidden="true">
                <td colSpan={cols.length + 1} style={{ height: topPad }} />
              </tr>
            )}
            {visible.map((r: any, i: number) => {
              const absolute = visibleStart + i;
              const rowId = r?.[ROW_ID_PROPERTY] ? String(r[ROW_ID_PROPERTY]) : '';
              const postedRow = Boolean(rowId && postedRowIds.has(rowId));
              return (
                <tr
                  key={absolute}
                  ref={i === 0 ? firstRowRef : undefined}
                  data-row={absolute}
                  className={absolute % 2 === 1 ? 'row-alt' : undefined}
                  style={{ height: rowHeight }}
                  aria-rowindex={absolute + 2}
                >
                  <td
                    className={`rownum${frozenOffsets ? ' is-frozen' : ''}`}
                    style={frozenOffsets ? { left: 0 } : undefined}
                  >
                    {absolute + 1}
                    {postedRow && (
                      <span
                        className="cell-post-dot"
                        title="linha com alteração nesta transação"
                        aria-label="linha com alteração nesta transação"
                      />
                    )}
                  </td>
                  {cols.map((c, ci) => {
                    const column = metaOf(c);
                    const selected = isGridCellSelected(selectionRange, absolute, ci);
                    const frozenLeft = frozenOffsets && ci < frozenCols
                      ? frozenOffsets[ci + 1]
                      : undefined;
                    const columnEdit =
                      edit?.editable && !edit.expired ? edit.columns[c] : undefined;
                    const editable = Boolean(columnEdit?.editable && rowId);
                    const journalEntry = rowId
                      ? resultJournal[editKey(rowId, c)]
                      : undefined;
                    const posted = Boolean(
                      journalEntry && !Object.is(r?.[c], journalEntry.original),
                    );
                    const isEditing = draft?.rowId === rowId && draft.column === c;
                    const linked =
                      column?.fkRef && onLinkedQuery
                        ? cachedLinkedQuery(column.fkRef, r, name => metaOf(name)?.type)
                        : null;
                    if (
                      isEditing &&
                      columnEdit &&
                      (columnEdit.kind === 'text' ||
                        columnEdit.kind === 'number' ||
                        columnEdit.kind === 'raw')
                    ) {
                      return (
                        <td
                          key={c}
                          className={[
                            'cell--editing',
                            selected ? 'cell--selected' : '',
                            frozenLeft !== undefined ? 'cell--frozen' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          style={frozenLeft !== undefined ? { left: frozenLeft } : undefined}
                          aria-selected={selected ? 'true' : undefined}
                        >
                          <CellEditor
                            ref={cellEditorRef}
                            column={c}
                            rowNumber={absolute + 1}
                            value={draftRef.current?.value ?? draft?.value}
                            edit={columnEdit}
                            onCommit={commitCell}
                            onDraftChange={next => {
                              const active = draftRef.current;
                              if (!active) return;
                              /* Só o ref: teclar não re-renderiza o grid inteiro. */
                              draftRef.current = { ...active, value: next };
                            }}
                            onCancel={() => {
                              setDraft(null);
                              draftRef.current = null;
                            }}
                          />
                        </td>
                      );
                    }
                    return (
                      <Cell
                        key={c}
                        value={r?.[c]}
                        type={column?.type}
                        formats={formats}
                        editable={editable}
                        posted={posted}
                        active={isEditing || (cursor?.row === absolute && cursor?.col === ci)}
                        selected={selected}
                        frozenLeft={frozenLeft}
                        readOnlyReason={
                          !editable && columnEdit ? columnEdit.reason : undefined
                        }
                        onStartEdit={editable ? rect => startEdit(r, c, rect) : undefined}
                        onLobAction={
                          !editable && onLobAction
                            ? ref => onLobAction(ref, c, absolute + 1)
                            : undefined
                        }
                        link={
                          linked
                            ? {
                                title: `Abrir ${linked.label}`,
                                onClick: () => onLinkedQuery?.(linked),
                              }
                            : undefined
                        }
                      />
                    );
                  })}
                </tr>
              );
            })}
            {bottomPad > 0 && (
              <tr className="grid-spacer" aria-hidden="true">
                <td colSpan={cols.length + 1} style={{ height: bottomPad }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {footerNote && (
        <p className="grid-note" role="status" aria-live="polite">
          {footerNote}
        </p>
      )}
      {draft &&
        (draft.kind === 'date' || draft.kind === 'timestamp') &&
        edit?.columns[draft.column] && (
          <DateEditorPopover
            ref={dateEditorRef}
            column={draft.column}
            rowNumber={rows.findIndex(row => row?.[ROW_ID_PROPERTY] === draft.rowId) + 1}
            initial={draft.value}
            edit={edit.columns[draft.column]}
            anchor={draft.anchor}
            onApply={commitCell}
            onCancel={() => {
              setDraft(null);
              draftRef.current = null;
            }}
          />
        )}
    </div>
  );
}


/* Abas de execução (janelas SQL): cada uma é uma sessão Oracle própria.
   O nome e a cor vêm da conexão salva; a mesma conexão pode ter N abas. */
/** Hora local HH:MM para o title das abas; vazio enquanto não há carga. */
function tabClock(epoch: number | null | undefined): string {
  if (!epoch || !Number.isFinite(epoch)) return '';
  const date = new Date(epoch);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

const SessionTabBar = React.memo(
  function SessionTabBar({
    tabs,
    activeId,
    canAdd,
    onPick,
    onClose,
    onNew,
    onNewCommand,
    onReorder,
  }: {
    tabs: SessionTab[];
    activeId: string | null;
    canAdd: boolean;
    onPick: (id: string) => void;
    onClose: (id: string) => void;
    onNew: () => void;
    onNewCommand: () => void;
    onReorder: (id: string, toIndex: number) => void;
  }) {
  /* O ordinal #N é das SQL Windows; Program Windows são identificados pelo
     objeto e o DER pelo próprio rótulo. A cor do dot/filete continua sendo a
     da conexão. */
  const sqlCount = new Map<string, number>();
  for (const tab of tabs) {
    if (tab.program || tab.diagram || tab.command) continue;
    sqlCount.set(tab.connectionId, (sqlCount.get(tab.connectionId) ?? 0) + 1);
  }
  const sqlOrdinal = sqlOrdinals(tabs);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  /** Último X do cursor: o autoscroll nativo rola sem emitir `dragover`. */
  const dragXRef = useRef(0);
  /** Foco após reordenar/ativar por seta (o nó pode ser recriado no render). */
  const targetTabFocusRef = useRef<HTMLElement | null>(null);

  function resetDrag() {
    setDragId(null);
    setDropIndex(null);
  }

  function tabMidpoints(container: HTMLElement): number[] {
    return [...container.querySelectorAll<HTMLElement>(':scope > .sessiontab')].map(el => {
      const rect = el.getBoundingClientRect();
      return rect.left + rect.width / 2;
    });
  }

  function startDrag(tabId: string, e: React.DragEvent<HTMLElement>) {
    setDragId(tabId);
    setDropIndex(null);
    e.dataTransfer.effectAllowed = 'move';
    try {
      /* MIME próprio: soltar fora da barra (inclusive no editor) não insere texto. */
      e.dataTransfer.setData('application/x-octobase-session', tabId);
    } catch {}
  }

  function dragOverTabs(e: React.DragEvent<HTMLDivElement>) {
    if (!dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    dragXRef.current = e.clientX;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    if (e.clientX < rect.left + 28) el.scrollLeft -= 14;
    else if (e.clientX > rect.right - 28) el.scrollLeft += 14;
    const index = insertionIndex(tabMidpoints(el), e.clientX);
    setDropIndex(current => (current === index ? current : index));
  }

  /** O autoscroll nativo rola a barra sem `dragover`: recalcula com o último X. */
  function scrollTabs(e: React.UIEvent<HTMLDivElement>) {
    if (!dragId) return;
    const index = insertionIndex(tabMidpoints(e.currentTarget), dragXRef.current);
    setDropIndex(current => (current === index ? current : index));
  }

  function dropTabs(e: React.DragEvent<HTMLDivElement>) {
    if (!dragId) return;
    e.preventDefault();
    const index = insertionIndex(tabMidpoints(e.currentTarget), e.clientX);
    onReorder(dragId, index);
    resetDrag();
  }

  function leaveTabs(e: React.DragEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const related = e.relatedTarget as Node | null;
    if (related && el.contains(related)) return;
    setDropIndex(null);
  }

  function tabButtons(from: HTMLElement): HTMLElement[] {
    const list = from.closest('.sessionbar__tabs');
    return list ? [...list.querySelectorAll<HTMLElement>('[role="tab"]')] : [];
  }

  function focusTabAt(from: HTMLElement, index: number) {
    const buttons = tabButtons(from);
    if (!buttons.length) return;
    const nextIndex = (index + buttons.length) % buttons.length;
    targetTabFocusRef.current = buttons[nextIndex] ?? null;
    onPick(tabs[(index + tabs.length) % tabs.length]?.id ?? tabs[0].id);
    requestAnimationFrame(() => targetTabFocusRef.current?.focus({ preventScroll: true }));
  }

  function onTabKeyDown(event: React.KeyboardEvent<HTMLElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusTabAt(event.currentTarget, index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusTabAt(event.currentTarget, index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusTabAt(event.currentTarget, 0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusTabAt(event.currentTarget, tabs.length - 1);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      onClose(tabs[index].id);
    }
  }

  return (
    <div className="sessionbar">
      <div
        className="sessionbar__tabs"
        role="tablist"
        aria-label="Abas de execução"
        onDragOver={dragOverTabs}
        onDrop={dropTabs}
        onDragLeave={leaveTabs}
        onScroll={scrollTabs}
      >
        {tabs.map((tab, i) => {
          const isProgram = Boolean(tab.program);
          const isDiagram = Boolean(tab.diagram);
          const isCommand = Boolean(tab.command);
          const ordinal = sqlOrdinal.get(tab.id) ?? 0;
          const multiple = (sqlCount.get(tab.connectionId) ?? 0) > 1;
          const sqlDirty =
            !isProgram && !isDiagram && !isCommand && isSqlDocumentDirty(tab.sql, tab.sqlFile);
          const label = isDiagram
            ? 'Modelo'
            : isProgram
              ? tab.program!.name
              : isCommand
                ? 'Command'
                : sqlDocumentLabel(tab.sqlFile, tab.connectionName);
          const crown = privilegeCrownLabel(tab.privilege);
          const serverKilled = Boolean(tab.serverKilled);
          const debugVisible = Boolean(
            isProgram &&
              tab.debug &&
              tab.debug.status !== 'ended' &&
              tab.debug.status !== 'error',
          );
          const debugLabel = debugVisible && tab.debug ? debugSubprogramLabel(tab.debug) : '';
          const diagramClock = isDiagram ? tabClock(tab.diagram?.fetchedAt) : '';
          const title = isDiagram && tab.diagram
            ? `Modelo — ${tab.diagram.owner}@${tab.session.db}${
                tab.diagram.data
                  ? ` · ${tab.diagram.data.tables.length} tabelas · ${tab.diagram.data.relations.length} relações`
                  : ''
              }${diagramClock ? ` · ${diagramClock}` : ''}${
                tab.diagram.stale ? ' · desatualizado' : ''
              }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`
            : isProgram
            ? `${tab.program!.owner}.${tab.program!.name} (${tab.program!.type}) — ${tab.connectionName} · Program Window${
                debugVisible ? ` · Debug${debugLabel ? `: ${debugLabel}` : ''}` : ''
              }${programHasDirtyUnits(tab.program) ? ' · alterado, não compilado' : ''}${
                serverKilled ? ' · conexão encerrada pelo servidor' : ''
              }`
            : isCommand
            ? `${tab.connectionName} — ${tab.session.user}@${tab.session.db} · Command Window${
                tab.txPending ? ' · transação pendente' : ''
              }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`
            : `${tab.connectionName} — ${tab.session.user}@${tab.session.db}${
                tab.sqlFile ? ` · ${tab.sqlFile.name}${sqlDirty ? ' *' : ''}` : ''
              }${multiple ? ` · aba ${ordinal}` : ''}${
                tab.txPending ? ' · transação pendente' : ''
              }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`;
          return (
            <div
              key={tab.id}
              data-session-id={tab.id}
              className={`sessiontab${tab.id === activeId ? ' is-active' : ''}${tab.txPending ? ' is-tx' : ''}${
                isProgram && programHasDirtyUnits(tab.program) ? ' is-dirty' : ''
              }${debugVisible ? ' is-debug' : ''}${serverKilled ? ' is-server-killed' : ''}${
                dragId === tab.id ? ' is-dragging' : ''
              }${dropIndex === i ? ' has-drop-before' : ''}${
                dropIndex === tabs.length && i === tabs.length - 1 ? ' has-drop-after' : ''
              }`}
              style={{ '--conn-color': connectionColorVar(tab.color) } as React.CSSProperties}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeId}
                tabIndex={tab.id === activeId ? 0 : -1}
                className="sessiontab__main"
                draggable
                onDragStart={e => startDrag(tab.id, e)}
                onDragEnd={resetDrag}
                onClick={() => onPick(tab.id)}
                onKeyDown={event => onTabKeyDown(event, i)}
                title={title}
              >
                <span className="sessiontab__dot" aria-hidden="true" />
                <span className="sessiontab__name">{label}</span>
                {sqlDirty && (
                  <span
                    className="sessiontab__dirty"
                    title="SQL alterado, não salvo em arquivo"
                    aria-label="SQL alterado, não salvo em arquivo"
                  >
                    *
                  </span>
                )}
                {crown && (
                  <span className="sessiontab__crown" title={crown} role="img" aria-label={crown}>
                    <IconCrown size={12} />
                  </span>
                )}
                {debugVisible && tab.debug && (
                  <span
                    className="sessiontab__debug"
                    title={`Debug: ${tab.program!.owner}.${tab.program!.name}${debugLabel ? ` · ${debugLabel}` : ''}`}
                    aria-label="Modo debug"
                  >
                    <IconBug size={12} />
                  </span>
                )}
                {!isProgram && !isDiagram && !isCommand && multiple && <span className="sessiontab__ord">#{ordinal}</span>}
                {serverKilled ? (
                  <span className="sessiontab__killed" title="Conexão encerrada pelo servidor">
                    <IconAlert size={11} />
                    encerrada
                  </span>
                ) : (
                  <span className="sessiontab__meta">
                    {isProgram
                      ? tab.program!.type
                      : isDiagram
                        ? `${tab.diagram!.owner}@${tab.session.db}`
                        : `${tab.session.user}@${tab.session.db}`}
                  </span>
                )}
                {tab.txPending && (
                  <span className="sessiontab__tx" aria-label="Transação pendente">
                    TX
                  </span>
                )}
                {isProgram && programHasDirtyUnits(tab.program) && (
                  <span className="sessiontab__dirty" title="Alterado, não compilado" aria-label="Alterado, não compilado">
                    *
                  </span>
                )}
              </button>
              <button
                type="button"
                className="sessiontab__close"
                aria-label={`Fechar ${isProgram ? 'janela de' : 'aba de'} ${label}`}
                title={
                  isProgram
                    ? 'Fechar janela (sessão própria)'
                    : isDiagram
                      ? 'Fechar janela Modelo (sessão própria)'
                      : isCommand
                        ? 'Fechar Command Window (sessão própria)'
                        : 'Fechar aba (sessão própria)'
                }
                onClick={() => onClose(tab.id)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        className="sessionbar__add sessionbar__command"
        onClick={onNewCommand}
        disabled={!canAdd}
        title={canAdd ? 'Nova Command Window (sessão própria)' : 'Conecte uma conexão para abrir uma Command Window'}
        aria-label="Nova Command Window"
      >
        <IconTerminal size={14} />
      </button>
      <button
        type="button"
        className="sessionbar__add"
        onClick={onNew}
        disabled={!canAdd}
        title={canAdd ? 'Nova aba de execução para a conexão ativa' : 'Conecte uma conexão para abrir uma aba'}
      >
        +
      </button>
    </div>
  );
  },
  /* FR-6: a barra só re-renderiza quando algo visível muda (badge, dirty, TX,
     estado do debug, aba ativa). Os callbacks usam refs/estado do App e podem
     ser ignorados no comparador. */
  (prev, next) => {
    if (prev.activeId !== next.activeId || prev.canAdd !== next.canAdd) return false;
    if (prev.tabs.length !== next.tabs.length) return false;
    for (let i = 0; i < prev.tabs.length; i++) {
      const a = prev.tabs[i];
      const b = next.tabs[i];
      const sqlDirtyA = Boolean(a.sqlFile && a.sql !== a.sqlFile.baseline);
      const sqlDirtyB = Boolean(b.sqlFile && b.sql !== b.sqlFile.baseline);
      if (
        a.sqlFile?.name !== b.sqlFile?.name ||
        sqlDirtyA !== sqlDirtyB ||
        a.id !== b.id ||
        a.connectionName !== b.connectionName ||
        a.color !== b.color ||
        a.privilege !== b.privilege ||
        a.serverKilled !== b.serverKilled ||
        a.txPending !== b.txPending ||
        a.session.user !== b.session.user ||
        a.session.db !== b.session.db
      ) {
        return false;
      }
      if (Boolean(a.program) !== Boolean(b.program)) return false;
      if (a.program && b.program) {
        if (
          a.program.owner !== b.program.owner ||
          a.program.name !== b.program.name ||
          a.program.type !== b.program.type ||
          a.program.unitIdx !== b.program.unitIdx ||
          programHasDirtyUnits(a.program) !== programHasDirtyUnits(b.program)
        ) {
          return false;
        }
      }
      if (Boolean(a.diagram) !== Boolean(b.diagram)) return false;
      if (a.diagram && b.diagram) {
        if (
          a.diagram.owner !== b.diagram.owner ||
          a.diagram.stale !== b.diagram.stale ||
          a.diagram.loading !== b.diagram.loading ||
          a.diagram.error !== b.diagram.error ||
          a.diagram.fetchedAt !== b.diagram.fetchedAt ||
          (a.diagram.data?.tables.length ?? -1) !== (b.diagram.data?.tables.length ?? -1) ||
          (a.diagram.data?.relations.length ?? -1) !== (b.diagram.data?.relations.length ?? -1)
        ) {
          return false;
        }
      }
      if (Boolean(a.debug) !== Boolean(b.debug)) return false;
      if (a.debug && b.debug) {
        if (
          a.debug.status !== b.debug.status ||
          a.debug.owner !== b.debug.owner ||
          a.debug.name !== b.debug.name ||
          a.debug.subprogram !== b.debug.subprogram ||
          a.debug.overload !== b.debug.overload
        ) {
          return false;
        }
      }
    }
    return true;
  },
);

/* DML/DDL/PL/SQL não devolvem grid: a aba Resultados mostra o efeito do
   statement, com "1 row inserted"/"Table created". O nome do objeto vem do
   parser do main. */

const NO_COMPILE_ERRORS: CompileError[] = [];
const SOURCE_MARKER_OWNER = 'octobase-source-errors';

/* Lista de ALL_ERRORS compartilhada pelo Program Window e pela aba Fonte.
   O cabeçalho expõe a primeira linha e cada item salta para linha:coluna. */
function CompileErrorList({
  errors,
  onPick,
  label = 'Erros de compilação',
}: {
  errors: CompileError[];
  onPick: (line: number, position: number) => void;
  label?: string;
}) {
  if (!errors.length) return null;
  const firstError = errors.find(e => e.line > 0);
  return (
    <div className="compile-errors" role="region" aria-label={label}>
      <div className="compile-errors__head">
        <IconAlert size={13} />
        <span>
          {errors.length} erro(s) de compilação
          {firstError ? ` · linha ${firstError.line}` : ''} — clique para ir à linha
        </span>
      </div>
      <div className="compile-errors__list">
        {errors.map((e, i) => (
          <button
            key={`${e.sequence ?? 0}-${e.line}-${i}`}
            type="button"
            className="compile-errors__item"
            onClick={() => onPick(e.line, e.position)}
            title={e.text || 'Erro de compilação'}
          >
            <span className="compile-errors__pos">
              {e.line > 0 ? `${e.line}:${e.position || 1}` : '—'}
            </span>
            <span className="compile-errors__text">{e.text || '(sem mensagem)'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}


export function SourceView({
  source,
  monacoTheme,
  label = 'Fonte do objeto',
  path,
  errors = NO_COMPILE_ERRORS,
  errorsAt = null,
}: {
  source: string;
  monacoTheme: string;
  label?: string;
  /** Modelo Monaco por aba/objeto: preserva scroll e cursor ao trocar de aba. */
  path: string;
  /** ALL_ERRORS da versão exibida; a Fonte é somente leitura, mas os markers
      e a linha tingida mostram exatamente onde o objeto ficou inválido. */
  errors?: CompileError[];
  /** Timestamp de uma nova lista de erros: dispara o salto para a 1ª linha. */
  errorsAt?: number | null;
}) {
  const lines = useMemo(() => source.split('\n'), [source]);
  const shown = useMemo(() => lines.slice(0, SOURCE_LINE_CAP).join('\n'), [lines]);
  const layoutCleanupRef = useRef<(() => void) | null>(null);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const [editorReady, setEditorReady] = useState(0);
  const errorDecorationsRef = useRef<
    ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null
  >(null);
  const seenErrorsAtRef = useRef(0);
  /** Erro novo chegou com a Fonte escondida (Program Window ativo): revela
      quando o painel volta a ter dimensões. */
  const pendingRevealRef = useRef(false);

  useEffect(() => () => layoutCleanupRef.current?.(), []);

  /* Cabeçalho e Corpo compartilham o SourceView; ao trocar de modelo, a mesma
     falha deve revelar a primeira linha da parte que está sendo exibida. */
  useEffect(() => {
    seenErrorsAtRef.current = 0;
    pendingRevealRef.current = false;
  }, [path]);

  function revealAt(line: number, position: number) {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;
    const targetLine = Math.min(Math.max(line, 1), model.getLineCount());
    const maxColumn = model.getLineMaxColumn(targetLine);
    const targetColumn = Math.min(Math.max(position || 1, 1), maxColumn);
    editor.revealLineInCenter(targetLine);
    editor.setPosition({ lineNumber: targetLine, column: targetColumn });
    editor.focus();
  }

  /* Markers e decoração da linha inteira na fonte somente leitura. O owner é
     próprio para não disputar markers com o Program Window. */
  useEffect(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;
    const lineCount = model.getLineCount();
    const markers = errors
      .filter(e => e.line > 0)
      .map(e => {
        const line = Math.min(Math.max(e.line, 1), lineCount);
        const lineLength = Math.max(model.getLineMaxColumn(line) - 1, 0);
        const startColumn = Math.min(Math.max(e.position || 1, 1), lineLength + 1);
        return {
          severity: monaco.MarkerSeverity.Error,
          message: e.text || 'Erro de compilação',
          startLineNumber: line,
          startColumn,
          endLineNumber: line,
          endColumn: Math.min(startColumn + 1, lineLength + 1),
          code: e.sequence ? String(e.sequence) : undefined,
        };
      });
    monaco.editor.setModelMarkers(model, SOURCE_MARKER_OWNER, markers);
    return () => {
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, SOURCE_MARKER_OWNER, []);
    };
  }, [errors, editorReady, path, source]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;
    const lineCount = model.getLineCount();
    const decorations = errors
      .filter(e => e.line > 0)
      .map(e => {
        const line = Math.min(Math.max(e.line, 1), lineCount);
        return {
          range: new monaco.Range(line, 1, line, 1),
          options: {
            isWholeLine: true,
            className: 'program-error-line',
            overviewRuler: {
              color: tokenColor('--danger', '#ec8fa1'),
              position: monaco.editor.OverviewRulerLane.Full,
            },
          },
        };
      });
    if (errorDecorationsRef.current) {
      errorDecorationsRef.current.set(decorations);
    } else {
      errorDecorationsRef.current = editor.createDecorationsCollection(decorations);
    }
    editor.render(true);
    return () => {
      errorDecorationsRef.current?.clear();
      errorDecorationsRef.current = null;
      if (editor.getModel()) editor.render(true);
    };
  }, [errors, editorReady, path, source]);

  useEffect(() => {
    const at = errorsAt ?? 0;
    if (!at || at === seenErrorsAtRef.current) return;
    seenErrorsAtRef.current = at;
    const first = errors.find(e => e.line > 0);
    if (!first) return;
    const node = editorRef.current?.getDomNode();
    /* `offsetParent` é null neste Monaco mesmo visível (ancestral com
       display:contents); as dimensões distinguem a SQL Window de display:none. */
    const visible = Boolean(node && node.clientWidth > 0 && node.clientHeight > 0);
    if (!visible) {
      pendingRevealRef.current = true;
      return;
    }
    pendingRevealRef.current = false;
    revealAt(first.line, first.position);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorsAt, errors, editorReady, path]);

  /* A SQL Window fica display:none enquanto o Program Window está ativo. O
     ResizeObserver revela o erro pendente só quando a Fonte volta a aparecer. */
  useEffect(() => {
    const node = editorRef.current?.getDomNode();
    if (!node) return;
    const revealPending = () => {
      if (!pendingRevealRef.current) return;
      if (node.clientWidth <= 0 || node.clientHeight <= 0) return;
      pendingRevealRef.current = false;
      const first = errors.find(e => e.line > 0);
      if (first) revealAt(first.line, first.position);
    };
    const observer = new ResizeObserver(revealPending);
    observer.observe(node);
    revealPending();
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors, editorReady, path]);

  return (
    <div className="source" role="region" aria-label={label}>
      <CompileErrorList errors={errors} onPick={revealAt} label={`Erros de compilação — ${label}`} />
      <div className="source__editor">
        <Editor
          height="100%"
          language={PLSQL_LANG}
          theme={monacoTheme}
          path={path}
          value={shown}
          beforeMount={OCTOBASE_BEFORE_MOUNT}
          onMount={(editor, monaco) => {
            monacoRuntime.current = monaco;
            editorRef.current = editor;
            monacoRef.current = monaco;
            setEditorReady(n => n + 1);
            layoutCleanupRef.current?.();
            layoutCleanupRef.current = installEditorLayout(editor);
            /* `keepCurrentModel` preserva o modelo por path, mas o value inicial
               não é reaplicado ao remontar. Após compilar, a fonte em cache muda
               enquanto a aba está oculta; sincroniza sem perder a posição. */
            const model = editor.getModel();
            if (model && model.getValue() !== shown) {
              const position = editor.getPosition();
              const scrollTop = editor.getScrollTop();
              model.setValue(shown);
              if (position) {
                const line = Math.min(position.lineNumber, model.getLineCount());
                editor.setPosition({
                  lineNumber: line,
                  column: Math.min(position.column, model.getLineMaxColumn(line)),
                });
              }
              editor.setScrollTop(scrollTop);
            }
          }}
          options={SOURCE_OPTIONS}
          keepCurrentModel
          loading={<EditorSkeleton />}
        />
      </div>
      {lines.length > SOURCE_LINE_CAP && (
        <p className="source__note">
          Exibindo {SOURCE_LINE_CAP} de {lines.length} linhas.
        </p>
      )}
    </div>
  );
}

const COMPILE_MARKER_OWNER = 'octobase-compile';

/* Editor do Program Window: Monaco editável, marcadores de ALL_ERRORS na linha
   correspondente e lista navegável — todos da UNIT ativa do documento (spec e
   body têm linhas independentes, docs/GUIDELINES.md). Um modelo de Monaco por unit
   (`program-<id>-<spec|body|main>.plsql`): o undo sobrevive à troca de sub-aba. */
function ProgramEditor({
  unit,
  monacoTheme,
  tabId,
  debug,
  debugStatus,
  debugId,
  debugStopSeq,
  debugFrame,
  debugParameters,
  breakpointLines,
  ghostBreakpointLines,
  currentLine,
  onToggleBreakpoint,
  onCursorLineChange,
  onChange,
  onCtrlEnter,
  loadObjectCompletions,
  loadColumnCompletions,
  loadPackageMembers,
}: {
  unit: ProgramUnit;
  monacoTheme: string;
  tabId: string;
  /** Modo debug (PRD-003): gutter e breakpoints só na unit executável. */
  debug: boolean;
  debugStatus: DebugStatus;
  debugId: string | null;
  debugStopSeq: number;
  debugFrame: number;
  debugParameters: DebugParamSnapshot[];
  breakpointLines: number[];
  /** Breakpoints em linhas sem instrução (GET_LINE_MAP; PRD-006/D). */
  ghostBreakpointLines: number[];
  /** Linha atual do stop (PRD-004), quando pertence a esta unit. */
  currentLine: number | null;
  onToggleBreakpoint: (line: number) => void;
  onCursorLineChange: (line: number) => void;
  onChange: (value: string) => void;
  /** R1: Ctrl+Enter com o foco dentro do Monaco compila — sem isso o keydown global não chega. */
  onCtrlEnter: () => void;
  loadObjectCompletions: () => Promise<CompletionObject[]>;
  loadColumnCompletions: (owner: string | undefined, table: string) => Promise<CompletionColumn[]>;
  loadPackageMembers: CompletionPackageMembersLoader;
}) {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const [editorReady, setEditorReady] = useState(0);
  const keywordRef = useRef<KeywordCase | null>(null);
  const objectCompletionRef = useRef<ObjectCompletion | null>(null);
  const columnCompletionRef = useRef<ColumnCompletion | null>(null);
  const packageCompletionRef = useRef<PackageCompletion | null>(null);
  const layoutCleanupRef = useRef<(() => void) | null>(null);
  const errorDecorationsRef = useRef<
    ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null
  >(null);
  const breakpointDecorationsRef = useRef<
    ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null
  >(null);
  const currentLineDecorationsRef = useRef<
    ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null
  >(null);
  /** Evita saltar para um erro antigo ao remontar a aba; só reage a um novo compile. */
  const seenErrorsAtRef = useRef(unit.errorsAt ?? 0);
  /** Último callback por render: o addCommand captura por referência, sem closure velha (padrão do runRef). */
  const onCtrlEnterRef = useRef(onCtrlEnter);
  const onToggleBreakpointRef = useRef(onToggleBreakpoint);
  const onCursorLineChangeRef = useRef(onCursorLineChange);
  const debugStatusRef = useRef(debugStatus);
  const debugIdRef = useRef(debugId);
  const debugStopSeqRef = useRef(debugStopSeq);
  const debugFrameRef = useRef(debugFrame);
  const debugParametersRef = useRef(debugParameters);
  const unitKeyRef = useRef(unitPathKey(unit));
  const cursorListenerRef = useRef<{ dispose(): void } | null>(null);
  const hoverProviderRef = useRef<{ dispose(): void } | null>(null);
  const hoverCacheRef = useRef<Map<string, any>>(new Map());

  useEffect(() => {
    onCtrlEnterRef.current = onCtrlEnter;
    onToggleBreakpointRef.current = onToggleBreakpoint;
    onCursorLineChangeRef.current = onCursorLineChange;
    debugStatusRef.current = debugStatus;
    debugIdRef.current = debugId;
    debugStopSeqRef.current = debugStopSeq;
    debugFrameRef.current = debugFrame;
    debugParametersRef.current = debugParameters;
    unitKeyRef.current = unitPathKey(unit);
  });

  useEffect(() => {
    hoverCacheRef.current.clear();
  }, [debugStopSeq, unitPathKey(unit), tabId]);

  /* Cabeçalho do package não executa: sem gutter (PRD-003, FR-5). */
  const gutterEnabled = debug && unit.type !== 'PACKAGE';

  function revealAt(line: number, position: number) {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;
    const targetLine = Math.min(Math.max(line, 1), model.getLineCount());
    const maxColumn = model.getLineMaxColumn(targetLine);
    const targetColumn = Math.min(Math.max(position || 1, 1), maxColumn);
    editor.revealLineInCenter(targetLine);
    editor.setPosition({ lineNumber: targetLine, column: targetColumn });
    editor.focus();
  }

  useEffect(() => {
    return () => {
      layoutCleanupRef.current?.();
      keywordRef.current?.dispose();
      objectCompletionRef.current?.dispose();
      columnCompletionRef.current?.dispose();
      packageCompletionRef.current?.dispose();
      cursorListenerRef.current?.dispose();
      cursorListenerRef.current = null;
      hoverProviderRef.current?.dispose();
      hoverProviderRef.current = null;
      hoverCacheRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;

    const lineCount = model.getLineCount();
    const markers = unit.errors
      .filter(e => e.line > 0)
      .map(e => {
        const line = Math.min(Math.max(e.line, 1), lineCount);
        const lineLength = Math.max(model.getLineMaxColumn(line) - 1, 0);
        const startColumn = Math.min(Math.max(e.position || 1, 1), lineLength + 1);
        return {
          severity: monaco.MarkerSeverity.Error,
          message: e.text || 'Erro de compilação',
          startLineNumber: line,
          startColumn,
          endLineNumber: line,
          endColumn: Math.min(startColumn + 1, lineLength + 1),
          code: e.sequence ? String(e.sequence) : undefined,
        };
      });
    monaco.editor.setModelMarkers(model, COMPILE_MARKER_OWNER, markers);
    return () => {
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, COMPILE_MARKER_OWNER, []);
    };
    /* unitPathKey nas deps: cada unit tem modelo próprio — a troca de sub-aba
       (mesmo com erros vazios) reaplica os marcadores no modelo atual. */
  }, [unit.errors, unitPathKey(unit), tabId, editorReady]);

  /* Além do squiggle/gutter do marker, tinge a linha inteira: fica evidente qual
     linha do buffer o ALL_ERRORS aponta, mesmo com o editor sem foco. */
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;
    const lineCount = model.getLineCount();
    const decorations = unit.errors
      .filter(e => e.line > 0)
      .map(e => {
        const line = Math.min(Math.max(e.line, 1), lineCount);
        return {
          range: new monaco.Range(line, 1, line, 1),
          options: {
            isWholeLine: true,
            className: 'program-error-line',
            overviewRuler: {
              color: tokenColor('--danger', '#ec8fa1'),
              position: monaco.editor.OverviewRulerLane.Full,
            },
          },
        };
      });
    if (errorDecorationsRef.current) {
      errorDecorationsRef.current.set(decorations);
    } else {
      errorDecorationsRef.current = editor.createDecorationsCollection(decorations);
    }
    /* A coleção não invalida a camada de linhas sozinha neste Monaco/Electron:
       sem o repaint forçado a classe da linha só aparece após um clique/resize. */
    editor.render(true);
    return () => {
      errorDecorationsRef.current?.clear();
      errorDecorationsRef.current = null;
      if (editor.getModel()) editor.render(true);
    };
  }, [unit.errors, unitPathKey(unit), tabId, editorReady]);

  /* Gutter de breakpoints (PRD-003): decoração no glyph margin do modelo
     ativo. O clique alterna só o estado local — nenhuma chamada ao banco. */
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model || !gutterEnabled) return;
    const lineCount = model.getLineCount();
    /* Linha fora do buffer não é reposicionada silenciosamente: o estado é
       podado ao editar (changeProgramSource) e aqui só o que existe é pintado. */
    const lines = [...new Set(breakpointLines)]
      .filter(line => Number.isInteger(line) && line > 0 && line <= lineCount)
      .sort((a, b) => a - b);
    const ghosts = new Set(ghostBreakpointLines);
    const decorations = lines.map(line => ({
      range: new monaco.Range(line, 1, line, 1),
      options: {
        glyphMarginClassName: `debug-breakpoint-glyph${
          ghosts.has(line) ? ' debug-breakpoint-glyph--ghost' : ''
        }`,
        glyphMarginHoverMessage: {
          value: ghosts.has(line)
            ? `Linha ${line} sem instrução — breakpoint não deve disparar`
            : `Remover breakpoint — linha ${line}`,
        },
        overviewRuler: {
          color: ghosts.has(line)
            ? tokenColor('--text-muted', '#908ca8')
            : tokenColor('--danger', '#ec8fa1'),
          position: monaco.editor.OverviewRulerLane.Full,
        },
      },
    }));
    if (breakpointDecorationsRef.current) {
      breakpointDecorationsRef.current.set(decorations);
    } else {
      breakpointDecorationsRef.current = editor.createDecorationsCollection(decorations);
    }
    editor.render(true);
    return () => {
      breakpointDecorationsRef.current?.clear();
      breakpointDecorationsRef.current = null;
      if (editor.getModel()) editor.render(true);
    };
  }, [breakpointLines, ghostBreakpointLines, gutterEnabled, unitPathKey(unit), tabId, editorReady]);

  /* Linha atual do stop (PRD-004): decoração whole-line âmbar + reveal.
     A limpeza é garantida quando a unit/linha muda ou o editor desmonta. */
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;
    const lineCount = model.getLineCount();
    const line =
      currentLine != null && Number.isInteger(currentLine) && currentLine > 0
        ? Math.min(currentLine, lineCount)
        : null;
    const decorations =
      line == null
        ? []
        : [
            {
              range: new monaco.Range(line, 1, line, 1),
              options: {
                isWholeLine: true,
                className: 'debug-current-line',
                overviewRuler: {
                  color: tokenColor('--warn', '#e3bd7e'),
                  position: monaco.editor.OverviewRulerLane.Full,
                },
              },
            },
          ];
    if (currentLineDecorationsRef.current) {
      currentLineDecorationsRef.current.set(decorations);
    } else {
      currentLineDecorationsRef.current = editor.createDecorationsCollection(decorations);
    }
    if (line != null) {
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: 1 });
    }
    editor.render(true);
    return () => {
      currentLineDecorationsRef.current?.clear();
      currentLineDecorationsRef.current = null;
      if (editor.getModel()) editor.render(true);
    };
  }, [currentLine, unitPathKey(unit), tabId, editorReady]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !gutterEnabled) return;
    const disposable = editor.onMouseDown(event => {
      if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
      const line = event.target.position?.lineNumber;
      if (!line) return;
      event.event.preventDefault();
      onToggleBreakpointRef.current(line);
    });
    return () => disposable.dispose();
  }, [gutterEnabled, unitPathKey(unit), tabId, editorReady]);

  useEffect(() => {
    const at = unit.errorsAt ?? 0;
    if (!at || at === seenErrorsAtRef.current) return;
    seenErrorsAtRef.current = at;
    const first = unit.errors.find(e => e.line > 0);
    if (first) revealAt(first.line, first.position);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit.errorsAt, unit.errors]);

  const noticeClass =
    unit.notice?.tone === 'ok'
      ? 'notice--ok'
      : unit.notice?.tone === 'warn'
        ? 'notice--warn'
        : 'notice--danger';
  const NoticeIcon = unit.notice?.tone === 'ok' ? IconCheck : IconAlert;

  return (
    <div className="program">
      {unit.notice && (
        <div className={`notice ${noticeClass}`} role={unit.notice.tone === 'danger' ? 'alert' : 'status'}>
          <NoticeIcon />
          <span>
            <strong>{unit.notice.title}</strong>
            {unit.notice.detail ? ` — ${unit.notice.detail}` : ''}
          </span>
        </div>
      )}

      <CompileErrorList errors={unit.errors} onPick={revealAt} />

      <div className="program__editor">
        <Editor
          height="100%"
          language={PLSQL_LANG}
          theme={monacoTheme}
          path={programModelPath(tabId, unitPathKey(unit))}
          /* Não-controlado (padrão do SQL Editor): o modelo é a fonte de verdade
             e o defaultValue só semeia na criação do modelo. O commit para o
             estado é throttled em commitProgramThrottled (App). */
          defaultValue={unit.text}
          onChange={v => onChange(v ?? '')}
          beforeMount={OCTOBASE_BEFORE_MOUNT}
          keepCurrentModel
          onMount={(editor, monaco) => {
            monacoRuntime.current = monaco;
            editorRef.current = editor;
            monacoRef.current = monaco;
            setEditorReady(n => n + 1);
            layoutCleanupRef.current?.();
            layoutCleanupRef.current = installEditorLayout(editor);
            keywordRef.current?.dispose();
            keywordRef.current = installKeywordCase(monaco, editor);
            objectCompletionRef.current?.dispose();
            objectCompletionRef.current = installObjectCompletion(
              monaco,
              () => loadObjectCompletions(),
              model => model === editorRef.current?.getModel(),
            );
            columnCompletionRef.current?.dispose();
            columnCompletionRef.current = installColumnCompletion(
              monaco,
              (owner, table) => loadColumnCompletions(owner, table),
              model => model === editorRef.current?.getModel(),
            );
            packageCompletionRef.current?.dispose();
            packageCompletionRef.current = installPackageCompletion(
              monaco,
              (owner, name) => loadPackageMembers(owner, name),
              model => model === editorRef.current?.getModel(),
            );
            /* R1: com o foco dentro do Monaco, o keydown global não chega ao
               window — a tecla despachada é consumida pelo editor. Registrar o
               comando por editor cobre o atalho no Program Window. */
            editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
              onCtrlEnterRef.current();
            });
            cursorListenerRef.current?.dispose();
            cursorListenerRef.current = editor.onDidChangeCursorPosition(event => {
              onCursorLineChangeRef.current(event.position.lineNumber);
            });
            /* Hover de variável (PRD-005): só no modelo ativo, suspenso, com
               cache invalidado a cada stop/unit. */
            hoverProviderRef.current?.dispose();
            hoverProviderRef.current = monaco.languages.registerHoverProvider(PLSQL_LANG, {
              provideHover: async (model, position) => {
                if (model !== editorRef.current?.getModel()) return null;
                const debugId = debugIdRef.current;
                if (!debugId || debugStatusRef.current !== 'suspended') return null;
                const word = model.getWordAtPosition(position)?.word;
                if (!word || !isDebugIdentifier(word)) return null;
                if (RESERVED_WORDS.has(word.toUpperCase())) return null;
                const key = `${debugId}|${unitKeyRef.current}|${debugStopSeqRef.current}|${debugFrameRef.current}|${word}`;
                const cached = hoverCacheRef.current.get(key);
                if (cached) return cached;
                try {
                  const result: any = await api().debugVariables({
                    debugId,
                    names: [word],
                    frame: debugFrameRef.current,
                  });
                  if (!Array.isArray(result) || !result.length) return null;
                  const item = result[0];
                  const type =
                    debugParametersRef.current.find(
                      parameter => parameter.name.toUpperCase() === word.toUpperCase(),
                    )?.dataType ?? '';
                  const display = normalizeDebugValue(item.value, type, item.status);
                  const hover = debugHoverContents(word, display.text, { type });
                  hoverCacheRef.current.set(key, hover);
                  return hover;
                } catch {
                  return null;
                }
              },
            });
          }}
          options={gutterEnabled ? { ...EDITOR_OPTIONS, glyphMargin: true } : EDITOR_OPTIONS}
          loading={<EditorSkeleton />}
        />
      </div>
    </div>
  );
}

/* Janela de programa (wtProcEdit): uma sessão Oracle própria, colorida pela
   conexão, com o buffer compilado sem salvar em arquivo.
   Documento multi-unit: Cabeçalho e Corpo compartilham a JANELA e
   a sessão; o chip da janela cobre o documento inteiro ( §4.3). */
function ProgramWindow({
  serverKilled,
  connectionName,
  color,
  debug,
  tabId,
  doc,
  unit,
  monacoTheme,
  breakpointLines,
  ghostBreakpointLines,
  currentLine,
  keymap,
  onToggleBreakpoint,
  onDebugStart,
  onDebugStepInto,
  onDebugStepOver,
  onDebugStepOut,
  onDebugStop,
  onDebugRunToCursor,
  onCursorLineChange,
  onToggleBreakOnException,
  onAddOer,
  onRemoveOer,
  onClearOer,
  skipExternal,
  onToggleSkipExternal,
  compileDeps,
  onToggleCompileDeps,
  onFocusTab,
  onChange,
  onCompile,
  onSetUnit,
  loadObjectCompletions,
  loadColumnCompletions,
  loadPackageMembers,
}: {
  serverKilled: boolean;
  connectionName: string;
  color: ColorKey;
  debug: DebugTabState | null;
  tabId: string;
  doc: ProgramDoc;
  /** Unit ativa — a que o editor mostra/compila o marker. */
  unit: ProgramUnit;
  monacoTheme: string;
  /** Linhas com breakpoint na unit ativa (vazio no Cabeçalho). */
  breakpointLines: number[];
  /** Breakpoints em linhas sem instrução (GET_LINE_MAP; PRD-006/D). */
  ghostBreakpointLines: number[];
  /** Linha atual do stop, quando pertence à unit ativa. */
  currentLine: number | null;
  /** Keymap central para badges/tooltips (M11). */
  keymap: DebugKeymap;
  onToggleBreakpoint: (line: number) => void;
  /** Iniciar/Continuar: F9 alterna pelo estado. */
  onDebugStart: () => void;
  onDebugStepInto: () => void;
  onDebugStepOver: () => void;
  onDebugStepOut: () => void;
  onDebugStop: () => void;
  onDebugRunToCursor: () => void;
  onCursorLineChange: (line: number) => void;
  onToggleBreakOnException: () => void;
  onAddOer: (raw: string) => Promise<boolean>;
  onRemoveOer: (oer: number) => void;
  onClearOer: () => void;
  /** "Ignorar código externo" (global, persistido; PRD-006/P3). */
  skipExternal: boolean;
  onToggleSkipExternal: () => void;
  /** Compila dependências com debug info no próximo Start (opt-in). */
  compileDeps: boolean;
  onToggleCompileDeps: () => void;
  onFocusTab: (tabId: string) => void;
  onChange: (value: string) => void;
  onCompile: () => void;
  /** Troca a sub-aba de unit do documento. */
  onSetUnit: (idx: number) => void;
  loadObjectCompletions: () => Promise<CompletionObject[]>;
  loadColumnCompletions: (owner: string | undefined, table: string) => Promise<CompletionColumn[]>;
  loadPackageMembers: CompletionPackageMembersLoader;
}) {
  const debugStatus = debug?.status ?? 'idle';
  const [oerOpen, setOerOpen] = useState(false);
  const [oerInput, setOerInput] = useState('');
  const oerSupported = probeSupportsOer(debug?.probeVersion);
  const debugStatusLabel =
    debugStatus === 'idle'
      ? 'aguardando início'
      : debugStatus === 'suspended'
        ? 'pausado'
        : debugStatus === 'running'
          ? 'executando'
          : debugStatus === 'starting'
            ? 'iniciando…'
            : debugStatus === 'closing'
              ? 'encerrando…'
              : debugStatus === 'ended'
                ? 'encerrado'
                : debugStatus === 'error'
                  ? 'erro'
                  : 'encerrado';
  return (
    <section
      className={`panel panel--strong panel--session program-panel${debug ? ' program-panel--debug' : ''}`}
      style={{ '--i': 0, '--session-color': connectionColorVar(color) } as React.CSSProperties}
    >
      <header className="panel__head">
        <div className="panel__titles">
          {debug ? <IconBug /> : <IconCode />}
          <span className="panel__title">Program Window</span>
          <span className="sessionlabel">{connectionName}</span>
          <span className="panel__meta">
            {doc.owner}.{doc.name} · {doc.type}
          </span>
        </div>
        <div className="toolbar">
          {programHasDirtyUnits(doc) && (
            <span className="chip chip--warn" title="Fonte alterada e ainda não compilada">
              alterado · não compilado
            </span>
          )}
          <button
            type="button"
            className="btn btn--primary"
            onClick={onCompile}
            disabled={doc.compiling || serverKilled}
            title={
              serverKilled
                ? 'Sessão encerrada pelo servidor — abra uma nova sessão'
                : `Compilar o documento sem salvar`
            }
          >
            <IconCompile />
            {doc.compiling ? 'Compilando…' : 'Compilar'}
          </button>
        </div>
      </header>

      {serverKilled && (
        <div className="session-killed" role="alert">
          <IconAlert size={14} />
          <span>Conexão encerrada pelo servidor. Feche esta janela e abra uma nova sessão.</span>
        </div>
      )}

      {debug && (
        <div className="debug-toolbar" role="toolbar" aria-label="Ações de debug">
          <ActionButton
            tone="ok"
            iconOnly
            label={debugStatus === 'suspended' ? 'Continuar' : 'Iniciar'}
            icon={<IconPlay />}
            shortcut={debugCommandShortcut(
              debugStatus === 'suspended' ? 'debug.continue' : 'debug.start',
              keymap,
            )}
            onClick={onDebugStart}
            disabled={debugStatus === 'running' || debugStatus === 'starting'}
            title={debugCommandTitle(
              debugStatus === 'suspended' ? 'debug.continue' : 'debug.start',
              keymap,
            )}
          />
          <ActionButton
            tone="accent"
            iconOnly
            label="Step Into"
            icon={<IconStepInto />}
            shortcut={debugCommandShortcut('debug.stepInto', keymap)}
            disabled={debugStatus !== 'suspended'}
            onClick={onDebugStepInto}
            title={debugCommandTitle('debug.stepInto', keymap)}
          />
          <ActionButton
            iconOnly
            label="Step Over"
            icon={<IconStepOver />}
            shortcut={debugCommandShortcut('debug.stepOver', keymap)}
            disabled={debugStatus !== 'suspended'}
            onClick={onDebugStepOver}
            title={debugCommandTitle('debug.stepOver', keymap)}
          />
          <ActionButton
            iconOnly
            label="Step Out"
            icon={<IconStepOut />}
            shortcut={debugCommandShortcut('debug.stepOut', keymap)}
            disabled={debugStatus !== 'suspended'}
            onClick={onDebugStepOut}
            title={debugCommandTitle('debug.stepOut', keymap)}
          />
          <ActionButton
            iconOnly
            label="Run to Cursor"
            icon={<IconCursor />}
            disabled={debugStatus !== 'suspended'}
            onClick={onDebugRunToCursor}
            title="Run to Cursor — executa até a linha do cursor"
          />
          <ActionButton
            tone="danger"
            iconOnly
            label="Stop"
            icon={<IconStop />}
            shortcut={debugCommandShortcut('debug.stop', keymap)}
            disabled={!isDebugActive(debugStatus) && !debug?.debugId}
            onClick={onDebugStop}
            title={debugCommandTitle('debug.stop', keymap)}
          />
          <ActionButton
            tone={debug?.breakOnException ? 'warn' : 'default'}
            iconOnly
            label="Run until Exception"
            icon={<IconAlert />}
            aria-pressed={Boolean(debug?.breakOnException)}
            onClick={onToggleBreakOnException}
            title="Run until Exception — interrompe quando o alvo lançar exceção"
          />
          <ActionButton
            tone={oerOpen ? 'warn' : 'default'}
            iconOnly
            label="Parar em erro"
            icon={<IconAlert />}
            badge={debug.oerBreakpoints.length > 0 ? debug.oerBreakpoints.length : null}
            aria-expanded={oerOpen}
            disabled={!oerSupported}
            onClick={() => setOerOpen(open => !open)}
            title={
              oerSupported
                ? 'Parar em erro — OER breakpoints'
                : `Probe ${debug?.probeVersion ?? ''} < 2.4: OER breakpoints indisponíveis`
            }
          />
          <ActionButton
            tone={skipExternal ? 'accent' : 'default'}
            iconOnly
            label="Ignorar código externo"
            icon={<IconEye />}
            aria-pressed={skipExternal}
            onClick={onToggleSkipExternal}
            title="Ignorar código externo — atravessa stops fora do schema alvo"
          />
          <ActionButton
            tone={compileDeps ? 'accent' : 'default'}
            iconOnly
            label="Compilar dependências"
            icon={<IconCompile />}
            aria-pressed={compileDeps}
            onClick={onToggleCompileDeps}
            title="Compilar dependências com debug info no próximo Start (pode ser lento)"
          />
          <span className={`debug-toolbar__status debug-toolbar__status--${debugStatus}`}>
            {debugStatusLabel}
          </span>
          <span className="debug-toolbar__hint">
            {debug.breakpoints.length} breakpoint(s)
          </span>
        </div>
      )}
      {debug && debug.limitActive.length > 0 && (
        <div className="notice notice--danger debug-limit" role="alert">
          <IconAlert />
          <span>
            Teto de 3 debugs simultâneos atingido. Encerre um debug ativo antes
            de abrir outro.
          </span>
          <div className="debug-limit__actions">
            {debug.limitActive.map(item => (
              <button
                key={item.debugId}
                type="button"
                className="btn btn--compact"
                onClick={() => onFocusTab(item.tabId)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {debug && oerOpen && (
        <div className="debug-oer" role="group" aria-label="OER breakpoints">
          <div className="debug-oer__row">
            <label className="field field--inline">
              <span className="field__label">ORA</span>
              <input
                className="input input--mono debug-oer__input"
                inputMode="numeric"
                placeholder="1403"
                value={oerInput}
                disabled={!oerSupported || debugStatus !== 'suspended'}
                onChange={event => setOerInput(event.target.value)}
                onKeyDown={event => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  void onAddOer(oerInput).then(ok => {
                    if (ok) setOerInput('');
                  });
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn--compact"
              disabled={!oerSupported || debugStatus !== 'suspended'}
              onClick={() => {
                void onAddOer(oerInput).then(ok => {
                  if (ok) setOerInput('');
                });
              }}
            >
              Adicionar
            </button>
            <button
              type="button"
              className="btn btn--compact btn--ghost"
              disabled={!oerSupported || debugStatus !== 'suspended' || !debug.oerBreakpoints.length}
              onClick={onClearOer}
            >
              Remover todos
            </button>
          </div>
          {debugStatus !== 'suspended' && (
            <span className="field__hint">
              OER breakpoints ficam disponíveis com o debug suspenso.
            </span>
          )}
          {!oerSupported && (
            <span className="field__hint">
              Probe {debug.probeVersion} &lt; 2.4: SET_OER_BREAKPOINT indisponível.
            </span>
          )}
          {debug.oerBreakpoints.length ? (
            <ul className="debug-oer__list">
              {debug.oerBreakpoints.map(oer => (
                <li key={oer}>
                  <span className="debug-oer__label">{debugOerLabel(oer)}</span>
                  <button
                    type="button"
                    className="btn btn--compact btn--ghost"
                    aria-label={`Remover OER ${oer}`}
                    disabled={!oerSupported || debugStatus !== 'suspended'}
                    onClick={() => onRemoveOer(oer)}
                  >
                    <IconTrash size={12} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <span className="field__hint">Nenhum OER breakpoint ativo.</span>
          )}
        </div>
      )}
      {/* Sub-abas do documento: uma barra por unit no topo da
          janela; o type da unit é o rótulo, o doc fica na meta acima. */}
      {doc.units.length > 1 && (
        <div className="prog-unit-tabs" role="group" aria-label="Partes do documento">
          {doc.units.map((u, i) => (
            <button
              key={u.origin}
              type="button"
              className="prog-unit-tab"
              aria-pressed={i === doc.unitIdx}
              disabled={!u.enabled}
              title={u.enabled ? `Editar o ${programUnitLabel(u.type)}` : 'Sem corpo no banco (all_source vazio)'}
              onClick={() => onSetUnit(i)}
            >
              {programUnitLabel(u.type)}
              {u.dirty && <span className="dot dot--warn" title="alterado · não compilado" aria-label="alterado, não compilado" />}
            </button>
          ))}
        </div>
      )}
      <ProgramEditor
        unit={unit}
        monacoTheme={monacoTheme}
        tabId={tabId}
        debug={Boolean(debug)}
        debugStatus={debugStatus}
        debugId={debug?.debugId ?? null}
        debugStopSeq={debug?.stopSeq ?? 0}
        debugFrame={debug?.currentFrame ?? 0}
        debugParameters={debug?.parameters ?? []}
        breakpointLines={breakpointLines}
        ghostBreakpointLines={ghostBreakpointLines}
        currentLine={currentLine}
        onToggleBreakpoint={onToggleBreakpoint}
        onCursorLineChange={onCursorLineChange}
        onChange={onChange}
        onCtrlEnter={onCompile}
        loadObjectCompletions={loadObjectCompletions}
        loadColumnCompletions={loadColumnCompletions}
        loadPackageMembers={loadPackageMembers}
      />
      {doc.compiling && <span className="busyline" />}
    </section>
  );
}

/* Seção do detalhe de tabela: reaproveita o grid virtualizado e mantém o erro
   confinado à aba (uma falha de DDL não apaga estrutura/dados). */
function TableSectionView({
  section,
  empty,
  info,
  formats,
  truncated,
  onLinkedQuery,
  onLobAction,
}: {
  section: TableSection;
  empty: string;
  info?: ColumnInfo[];
  formats: DataFormats;
  truncated?: boolean;
  onLinkedQuery?: (req: LinkedQueryRequest) => void;
  onLobAction?: (ref: LobRef, column: string, row?: number) => void;
}) {
  if (section.error) return <pre className="stmt__error table-detail__error">{section.error}</pre>;
  if (!section.rows.length) return <p className="field__hint table-detail__empty">{empty}</p>;
  return (
    <div className="table-detail__section">
      <ResultGrid
        rows={section.rows}
        columns={section.columns}
        info={info}
        formats={formats}
        onLinkedQuery={onLinkedQuery}
        onLobAction={onLobAction}
      />
      {truncated && (
        <p className="grid-note">Exibindo as {GRID_ROW_CAP} primeiras linhas.</p>
      )}
    </div>
  );
}

/* Conteúdo da aba de detalhe. Cada tipo usa um subconjunto de seções; as
   seções ausentes simplesmente não são renderizadas. */
export function ObjectDetailView({
  panel,
  bottom,
  monacoTheme,
  tabId,
  formats,
  onLinkedQuery,
  onLobAction,
  onOpenJoinPopup,
}: {
  panel: ObjectPanel;
  bottom: BottomTab;
  monacoTheme: string;
  tabId: string | null;
  formats: DataFormats;
  onLinkedQuery?: (req: LinkedQueryRequest) => void;
  onLobAction?: (ref: LobRef, column: string, row?: number) => void;
  onOpenJoinPopup?: (link: { owner: string; name: string }) => void;
}) {
  const d = panel.details;
  const basePath = `detail-${tabId ?? 'none'}-${panel.owner}.${panel.name}`;
  if (panel.loading) return <SkeletonGrid />;
  if (panel.loadingSection === bottom) return <SkeletonGrid />;
  if (isDetailTab(bottom) && panel.loadingSections?.includes(bottom)) {
    return <SkeletonGrid />;
  }
  if (panel.error || !d) {
    return <pre className="stmt__error table-detail__error">{panel.error ?? 'Detalhes do objeto indisponíveis.'}</pre>;
  }
  if (bottom === 'model') {
    if (panel.kind === 'PACKAGE') {
      return (
        <React.Suspense fallback={<SkeletonGrid />}>
          <CallModelPanel
            tabId={tabId ?? ''}
            owner={panel.owner}
            name={panel.name}
            type="PACKAGE"
            loadGraph={(owner, name, type) =>
              api().callGraph(tabId ?? '', owner, name, type)}
            loadExpand={target => api().callExpand(tabId ?? '', target)}
          />
        </React.Suspense>
      );
    }
    const section = d.model;
    return (
      <React.Suspense fallback={<SkeletonGrid />}>
        <JoinModelPanel
          owner={panel.owner}
          name={panel.name}
          graph={section?.graph ?? null}
          loading={false}
          error={section?.error ?? null}
          onOpenView={onOpenJoinPopup}
        />
      </React.Suspense>
    );
  }
  if (bottom === 'spec') {
    if (d.spec === undefined) return null;
    return d.spec ? (
      <SourceView
        source={d.spec}
        monacoTheme={monacoTheme}
        label="Cabeçalho do package"
        path={`${basePath}-spec`}
        errors={panel.specErrors ?? NO_COMPILE_ERRORS}
        errorsAt={panel.errorsAt ?? null}
      />
    ) : (
      <p className="field__hint table-detail__empty">Cabeçalho do package não encontrado em all_source.</p>
    );
  }
  if (bottom === 'body') {
    if (d.body === undefined) return null;
    return d.body ? (
      <SourceView
        source={d.body}
        monacoTheme={monacoTheme}
        label="Corpo do package"
        path={`${basePath}-body`}
        errors={panel.bodyErrors ?? NO_COMPILE_ERRORS}
        errorsAt={panel.errorsAt ?? null}
      />
    ) : (
      <p className="field__hint table-detail__empty">
        Corpo do package não encontrado em all_source (package sem body ou fonte não visível).
      </p>
    );
  }
  if (bottom === 'structure') {
    return d.structure ? (
      <TableSectionView section={d.structure} empty="Nenhuma coluna encontrada." formats={formats} />
    ) : null;
  }
  if (bottom === 'data') {
    return d.data ? (
      <TableSectionView
        section={d.data}
        empty={panel.kind === 'VIEW' ? 'Nenhum registro na view.' : 'Nenhum registro na tabela.'}
        info={d.data.columnInfo}
        formats={formats}
        truncated={d.data.truncated}
        onLinkedQuery={onLinkedQuery}
        onLobAction={onLobAction}
      />
    ) : null;
  }
  if (bottom === 'constraints') {
    return d.constraints ? (
      <TableSectionView section={d.constraints} empty="Nenhuma constraint encontrada." formats={formats} />
    ) : null;
  }
  if (bottom === 'indexes') {
    return d.indexes ? (
      <TableSectionView section={d.indexes} empty="Nenhum índice encontrado." formats={formats} />
    ) : null;
  }
  if (bottom === 'tables') {
    return d.tables ? (
      <TableSectionView section={d.tables} empty="Nenhuma tabela participante encontrada (all_dependencies)." formats={formats} />
    ) : null;
  }
  if (bottom === 'properties') {
    return d.properties ? (
      <TableSectionView section={d.properties} empty="Nenhuma propriedade encontrada." formats={formats} />
    ) : null;
  }
  if (bottom === 'ddl') {
    if (!d.ddl) return null;
    if (d.ddl.error) {
      return <pre className="stmt__error table-detail__error">{d.ddl.error}</pre>;
    }
    if (!d.ddl.text) return <p className="field__hint table-detail__empty">Script vazio.</p>;
    return (
      <SourceView
        source={d.ddl.text}
        monacoTheme={monacoTheme}
        label={`Script de criação do ${OBJECT_KIND_LABEL[panel.kind].toLowerCase()}`}
        path={`${basePath}-ddl`}
      />
    );
  }
  return null;
}


/* Saída de DBMS_OUTPUT do statement ativo — seção do próprio statement (spec: a
   saída pertence por statement, como o Test Window lista DBMS_OUTPUT [M §11.1]). */



/* --------------------------------- App --------------------------------- */


/* Commit/Rollback do topbar — selecionam a aba ativa por seletor (Task 7 do
   plano estado-por-aba): patchTab alheio não re-renderiza o App. Handlers via
   refs estáveis (commitRef/rollbackRef atualizados a cada render). */
function TopbarActions({
  commitRef,
  rollbackRef,
}: {
  commitRef: { current: () => void | Promise<void> };
  rollbackRef: { current: () => void | Promise<void> };
}) {
  const hasTab = useActiveTabField(t => Boolean(t));
  const txPending = useActiveTabField(t => Boolean(t?.txPending));
  const serverKilled = useActiveTabField(t => Boolean(t?.serverKilled));
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const session = useActiveTabField(t => t?.session ?? null);
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  return (
    <>
    <button
      className={`btn btn--ghost btn--ok${txPending ? ' is-pending' : ''}`}
      onClick={() => void commitRef.current()}
      disabled={!hasTab || programActive || diagramActive || serverKilled}
      title={
        diagramActive
          ? 'Modelo é somente leitura; Commit/Rollback ficam nas abas SQL.'
          : programActive
          ? 'Program Window usa uma sessão própria de compilação; Commit/Rollback ficam nas abas SQL.'
          : serverKilled
            ? 'Sessão encerrada pelo servidor — abra uma nova aba.'
            : `Commit da transação da aba ativa${
              hasTab ? ` (${connectionName} · ${session?.user ?? ''}@${session?.db ?? ''})` : ''
            }${txPending ? ' · alterações pendentes' : ''}`
      }
    >
      <IconCheck />
      Commit
    </button>
    <button
      className={`btn btn--ghost${txPending ? ' is-pending' : ''}`}
      onClick={() => void rollbackRef.current()}
      disabled={!hasTab || programActive || diagramActive || serverKilled}
      title={
        diagramActive
          ? 'Modelo é somente leitura; Commit/Rollback ficam nas abas SQL.'
          : programActive
          ? 'Program Window usa uma sessão própria de compilação; Commit/Rollback ficam nas abas SQL.'
          : serverKilled
            ? 'Sessão encerrada pelo servidor — abra uma nova aba.'
            : `Rollback da transação da aba ativa${
              hasTab ? ` (${connectionName})` : ''
            }${txPending ? ' · alterações pendentes' : ''}`
      }
    >
      <IconUndo />
      Rollback
    </button>
    </>
  );
}

/* Rodapé (status + chips) — seleciona o que exibe; o status global vem do
   App (estado próprio). patchTab de status re-renderiza SÓ este componente. */
function StatusBar({
  globalStatus,
  oracleClient,
}: {
  globalStatus: Status;
  oracleClient: OracleClientStatus | null;
}) {
  const tabStatus = useActiveTabField(t => t?.status);
  const status = tabStatus ?? globalStatus;
  const hasTab = useActiveTabField(t => Boolean(t));
  const session = useActiveTabField(t => t?.session ?? null);
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const color = useActiveTabField(t => t?.color);
  const sessionColor = color ? connectionColorVar(color) : 'var(--accent)';
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  const commandActive = useActiveTabField(t => Boolean(t?.command));
  const diagramOwner = useActiveTabField(t => t?.diagram?.owner ?? null);
  const debug = useActiveTabField(t => t?.debug ?? null);
  const debugActive = Boolean(
    debug &&
      debug.status !== 'ended' &&
      (debug.status !== 'error' || Boolean(debug.debugId)),
  );
  const tabCount = useTabsSelector(s => s.tabs.length);
  return (
    <footer className="statusbar">
      <div className="statusbar__status">
        <span className={`dot dot--${status.tone === 'neutral' ? 'neutral' : status.tone}`} aria-hidden="true" />
        <span className="statusbar__text" role="status" aria-live="polite">
          {status.text}
        </span>
      </div>
      <div className="statusbar__meta">
        {session && hasTab ? (
          <span
            className="chip chip--session"
            style={{ '--session-color': sessionColor } as React.CSSProperties}
            title={`${connectionName} · sessão da aba ativa`}
          >
            <span className="dot dot--session" aria-hidden="true" />
            {connectionName} · {session.user}@{session.db}
          </span>
        ) : (
          <span className="chip">offline</span>
        )}
        {programActive && <span className="chip chip--accent">Program Window</span>}
        {commandActive && <span className="chip chip--accent">Command Window</span>}
        {diagramActive && diagramOwner && (
          <span
            className="chip chip--accent"
            title={`Modelo de ${diagramOwner} — somente leitura`}
          >
            Modelo: {diagramOwner}
          </span>
        )}
        {debug && debugActive && (
          <span
            className="chip chip--debug"
            title={`Debug: ${debug.owner}.${debug.name}${
              debugSubprogramLabel(debug)
                ? ` · ${debugSubprogramLabel(debug)}`
                : ''
            }`}
          >
            <IconBug size={12} />
            Debug: {debug.owner}.{debug.name}
          </span>
        )}
        {tabCount > 0 && <span className="chip">{tabCount} aba(s)</span>}
        <span className={`chip ${oracleClient?.ok ? 'chip--ok' : 'chip--accent'}`}>
          {oracleClient?.ok ? 'thick' : oracleClient ? 'client off' : 'thick…'}
        </span>
      </div>
    </footer>
  );
}


/* Sidebar secundária: com a aba ativa em modo DER mostra o detalhe do modelo;
   caso contrário, o Explorer. Seletores por aba — patchTab alheio não muda nada
   aqui (Task 7 do plano estado-por-aba). */
function SidebarPanels({
  clientBlocked,
  setObjType,
  explorerBulk,
  lastUsedConnection,
  openConnection,
  selectDiagramTable,
  actions,
}: {
  clientBlocked: boolean;
  setObjType: (value: string) => void;
  explorerBulk: boolean;
  lastUsedConnection: PublicConnection | null;
  openConnection: (id: string) => void;
  selectDiagramTable: (id: string, name: string | null, focus: boolean) => void;
  actions: ExplorerActions;
}) {
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  const diagram = useActiveTabField(t => t?.diagram ?? null);
  const diagramConnectionId = useActiveTabField(t => t?.connectionId ?? null);
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const tabId = useTabsSelector(s => s.activeTabId);
  const sqlTabId = useTabsSelector(s => {
    const cur = s.tabs.find(t => t.id === s.activeTabId);
    if (!cur) return null;
    return lastSqlTabForConnection(s.tabs, cur.connectionId)?.id ?? null;
  });
  if (!diagramActive || !diagram) {
    return (
      <ExplorerPanel
        clientBlocked={clientBlocked}
        setObjType={setObjType}
        explorerBulk={explorerBulk}
        lastUsedConnection={lastUsedConnection}
        openConnection={openConnection}
        actions={actions}
      />
    );
  }
  return (
    <DiagramInfoPanel
      owner={diagram.owner}
      connectionName={connectionName}
      diagram={diagram}
      onSelect={name => tabId && selectDiagramTable(tabId, name, true)}
      onFocusTable={name => tabId && selectDiagramTable(tabId, name, true)}
      onOpenSql={() => {
        if (sqlTabId) tabStore.setActiveTabId(sqlTabId);
        else if (diagramConnectionId) void openConnection(diagramConnectionId);
      }}
    />
  );
}

/* Barra de abas de execução — assinante da lista de abas (Task 7). O
   SessionTabBar tem comparador próprio e ignora handlers instáveis. */
function SessionTabMount({
  clientBlocked,
  closeTab,
  openConnection,
  openCommandWindow,
  reorderTabs,
}: {
  clientBlocked: boolean;
  closeTab: (id: string) => void | Promise<void>;
  openConnection: (id: string) => void | Promise<void>;
  openCommandWindow: () => void;
  reorderTabs: (id: string, toIndex: number) => void;
}) {
  const tabs = useTabsSelector(s => s.tabs);
  const activeTabId = useTabsSelector(s => s.activeTabId);
  const connectionId = useActiveTabField(t => t?.connectionId ?? null);
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  const commandActive = useActiveTabField(t => Boolean(t?.command));
  const showTabBar = tabs.length > 1 || programActive || diagramActive || commandActive;
  if (!showTabBar) return null;
  return (
    <SessionTabBar
      tabs={tabs}
      activeId={activeTabId}
      canAdd={Boolean(connectionId) && !clientBlocked}
      onPick={id => tabStore.setActiveTabId(id)}
      onClose={id => void closeTab(id)}
      onNew={() => {
        if (connectionId) void openConnection(connectionId);
      }}
      onNewCommand={openCommandWindow}
      onReorder={reorderTabs}
    />
  );
}

/* Montagem da Command Window ativa. O transcript vive no SessionTab, então
   trocar de aba não perde saída/histórico; o input também é estado da aba. */
function CommandWindowMount({
  onInput,
  onRun,
  onClear,
  onHistory,
  onBreak,
}: {
  onInput: (tabId: string, value: string) => void;
  onRun: (tabId: string) => void;
  onClear: (tabId: string) => void;
  onHistory: (tabId: string, delta: -1 | 1) => void;
  onBreak: () => void;
}) {
  const tabId = useTabsSelector(s => s.activeTabId);
  const command = useActiveTabField(t => t?.command ?? null);
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const user = useActiveTabField(t => t?.session.user ?? '');
  const db = useActiveTabField(t => t?.session.db ?? '');
  const serverKilled = useActiveTabField(t => Boolean(t?.serverKilled));
  if (!tabId || !command) return null;
  return (
    <CommandWindow
      state={command}
      connectionName={connectionName}
      user={user}
      db={db}
      serverKilled={serverKilled}
      onInput={value => onInput(tabId, value)}
      onRun={() => onRun(tabId)}
      onClear={() => onClear(tabId)}
      onHistory={delta => onHistory(tabId, delta)}
      onBreak={onBreak}
    />
  );
}

/* Abas DER montadas (display:none preserva pan/zoom) — assinante da lista
   de abas (Task 7). Cada aba assina só os próprios campos: patchTab de outra
   aba não re-renderiza o DER (o DiagramWindow não é memo). */
function DiagramMounts({
  loadDiagram,
  selectDiagramTable,
}: {
  loadDiagram: (id: string) => void | Promise<void>;
  selectDiagramTable: (id: string, name: string | null, focus: boolean) => void;
}) {
  const diagramTabIds = useTabsSelector(
    s => s.tabs.filter(tab => tab.diagram).map(tab => tab.id),
    sameStringLists,
  );
  const activeTabId = useTabsSelector(s => s.activeTabId);
  return (
    <>
      {diagramTabIds.map(id => (
        <DiagramTabMount
          key={id}
          tabId={id}
          active={id === activeTabId}
          loadDiagram={loadDiagram}
          selectDiagramTable={selectDiagramTable}
        />
      ))}
    </>
  );
}

const DiagramTabMount = React.memo(function DiagramTabMount({
  tabId,
  active,
  loadDiagram,
  selectDiagramTable,
}: {
  tabId: string;
  active: boolean;
  loadDiagram: (id: string) => void | Promise<void>;
  selectDiagramTable: (id: string, name: string | null, focus: boolean) => void;
}) {
  const diagram = useTabsSelector(s => s.tabs.find(t => t.id === tabId)?.diagram ?? null);
  const connectionName = useTabsSelector(s => s.tabs.find(t => t.id === tabId)?.connectionName ?? '');
  const session = useTabsSelector(s => s.tabs.find(t => t.id === tabId)?.session ?? EMPTY_SESSION);
  const serverKilled = useTabsSelector(s => Boolean(s.tabs.find(t => t.id === tabId)?.serverKilled));
  if (!diagram) return null;
  return (
    <div className="workspace__diagram" style={{ display: active ? 'contents' : 'none' }}>
      <Suspense fallback={null}>
        <DiagramWindow
          owner={diagram.owner}
          connectionName={connectionName}
          session={session}
          diagram={diagram}
          serverKilled={serverKilled}
          onRefresh={() => void loadDiagram(tabId)}
          onSelect={name => selectDiagramTable(tabId, name, false)}
          onFocusTable={name => selectDiagramTable(tabId, name, true)}
        />
      </Suspense>
    </div>
  );
});


/* Program Window montado para a aba ativa — seleciona program/debug/ids por
   seletor (Task 7) e calcula as linhas de breakpoint/stop localmente. */
function ProgramMount({
  monacoTheme,
  skipExternal,
  compileDeps,
  keymap,
  toggleCompileDeps,
  programCursorLineRef,
  completionLoaderRef,
  columnLoaderRef,
  packageLoaderRef,
  toggleProgramBreakpoint,
  debugStartProgram,
  debugContinueProgram,
  debugStopProgram,
  debugRunToCursor,
  toggleBreakOnException,
  addDebugOer,
  removeDebugOer,
  clearDebugOer,
  toggleSkipExternal,
  commitProgramThrottled,
  compileProgram,
  setProgramUnit,
}: {
  monacoTheme: string;
  skipExternal: boolean;
  compileDeps: boolean;
  /** Keymap central para os badges/tooltips de debug. */
  keymap: DebugKeymap;
  toggleCompileDeps: () => void;
  programCursorLineRef: { current: number };
  completionLoaderRef: { current: () => Promise<CompletionObject[]> };
  columnLoaderRef: { current: CompletionColumnsLoader };
  packageLoaderRef: { current: CompletionPackageMembersLoader };
  toggleProgramBreakpoint: (tabId: string, line: number) => void;
  debugStartProgram: (tabId: string) => void;
  debugContinueProgram: (tabId: string, command: 'continue' | 'stepOver' | 'stepInto' | 'stepOut') => Promise<void>;
  debugStopProgram: (tabId: string) => Promise<void> | void;
  debugRunToCursor: (tabId: string) => Promise<void> | void;
  toggleBreakOnException: (tabId: string) => void;
  addDebugOer: (tabId: string, raw: string) => Promise<boolean>;
  removeDebugOer: (tabId: string, oer: number) => Promise<void> | void;
  clearDebugOer: (tabId: string) => Promise<void> | void;
  toggleSkipExternal: () => void;
  commitProgramThrottled: (tabId: string, unitIdx: number, value: string) => void;
  compileProgram: (tabId: string, opts?: { forDebug?: boolean }) => Promise<boolean>;
  setProgramUnit: (tabId: string, idx: number) => void;
}) {
  const tabId = useTabsSelector(s => s.activeTabId);
  const program = useActiveTabField(t => t?.program ?? null);
  const debug = useActiveTabField(t => t?.debug ?? null);
  const serverKilled = useActiveTabField(t => Boolean(t?.serverKilled));
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const color = useActiveTabField(t => t?.color);
  const activeDebugUnit = program ? debugUnitForEditor(program, program.unitIdx) : null;
  const activeBreakpointLines = useMemo(
    () =>
      debug && activeDebugUnit
        ? breakpointsForUnit(debug, activeDebugUnit).map(breakpoint => breakpoint.line)
        : [],
    [debug, activeDebugUnit],
  );
  const activeGhostBreakpointLines = useMemo(
    () =>
      debug && activeDebugUnit
        ? breakpointsForUnit(debug, activeDebugUnit)
            .filter(breakpoint => breakpoint.executable === false)
            .map(breakpoint => breakpoint.line)
        : [],
    [debug, activeDebugUnit],
  );
  const activeDebugLine = useMemo(() => {
    const current = debug?.current;
    const doc = program;
    if (!current || !doc || !activeDebugUnit) return null;
    if (current.owner !== doc.owner || current.unit !== doc.name) return null;
    if (activeDebugUnit === 'body' && current.namespace !== 2) return null;
    if (activeDebugUnit === 'main' && current.namespace === 2) return null;
    return current.line;
  }, [debug?.current, program, activeDebugUnit]);

  if (!program || !tabId) return null;
  const unit = program.units[program.unitIdx] ?? program.units[0];
  return (
    <ProgramWindow
      serverKilled={serverKilled}
      connectionName={connectionName}
      color={color!}
      debug={debug}
      tabId={tabId}
      doc={program}
      unit={unit}
      monacoTheme={monacoTheme}
      breakpointLines={activeBreakpointLines}
      ghostBreakpointLines={activeGhostBreakpointLines}
      currentLine={activeDebugLine}
      keymap={keymap}
      onToggleBreakpoint={line => toggleProgramBreakpoint(tabId, line)}
      onDebugStart={() => debugStartProgram(tabId)}
      onDebugStepInto={() => void debugContinueProgram(tabId, 'stepInto')}
      onDebugStepOver={() => void debugContinueProgram(tabId, 'stepOver')}
      onDebugStepOut={() => void debugContinueProgram(tabId, 'stepOut')}
      onDebugStop={() => void debugStopProgram(tabId)}
      onDebugRunToCursor={() => void debugRunToCursor(tabId)}
      onCursorLineChange={line => {
        programCursorLineRef.current = line;
      }}
      onToggleBreakOnException={() => toggleBreakOnException(tabId)}
      onAddOer={raw => addDebugOer(tabId, raw)}
      onRemoveOer={oer => void removeDebugOer(tabId, oer)}
      onClearOer={() => void clearDebugOer(tabId)}
      skipExternal={skipExternal}
      onToggleSkipExternal={toggleSkipExternal}
      compileDeps={compileDeps}
      onToggleCompileDeps={toggleCompileDeps}
      onFocusTab={nextId => {
        tabStore.setActiveTabId(nextId);
      }}
      onChange={value =>
        commitProgramThrottled(tabId, program.unitIdx, value)
      }
      onCompile={() => void compileProgram(tabId)}
      onSetUnit={idx => setProgramUnit(tabId, idx)}
      loadObjectCompletions={() => completionLoaderRef.current()}
      loadColumnCompletions={(owner, table) => columnLoaderRef.current(owner, table)}
      loadPackageMembers={(owner, name) => packageLoaderRef.current(owner, name)}
    />
  );
}

/* Painel de debug — seleciona program/debug da aba ativa (Task 7). */
function DebugMount({
  keymap,
  selectDebugSubprogram,
  removeProgramBreakpoint,
  addDebugWatch,
  removeDebugWatch,
  navigateDebugFrame,
  debugContinueProgram,
  removeDebugOer,
  handleDebugFatal,
}: {
  keymap: DebugKeymap;
  selectDebugSubprogram: (tabId: string, subprogram: string | null, overload: string | null) => void;
  removeProgramBreakpoint: (tabId: string, unit: DebugUnitKey, line: number) => void;
  addDebugWatch: (tabId: string, name: string) => void;
  removeDebugWatch: (tabId: string, name: string) => void;
  navigateDebugFrame: (tabId: string, frame: DebugFrame) => void;
  debugContinueProgram: (tabId: string, command: 'continue' | 'stepOver' | 'stepInto' | 'stepOut') => Promise<void>;
  removeDebugOer: (tabId: string, oer: number) => Promise<void> | void;
  handleDebugFatal: (tabId: string, res: unknown) => void;
}) {
  const debugPanelOpen = useActiveTabField(t => Boolean(t?.debug && t?.program));
  const program = useActiveTabField(t => t?.program ?? null);
  const debug = useActiveTabField(t => t?.debug ?? null);
  const tabId = useTabsSelector(s => s.activeTabId);
  const connectionId = useActiveTabField(t => t?.connectionId ?? '');
  if (!debugPanelOpen || !debug || !program || !tabId) return null;
  return (
      <Suspense fallback={null}>
        <DebugInspector
          owner={program.owner}
          name={program.name}
          sessionId={tabId}
          connectionId={connectionId}
          debug={debug}
          program={program}
          keymap={keymap}
          onSelectSubprogram={(subprogram, overload) =>
            selectDebugSubprogram(tabId, subprogram, overload)
          }
          onRemoveBreakpoint={(unit, line) =>
            removeProgramBreakpoint(tabId, unit, line)
          }
          onAddWatch={name => addDebugWatch(tabId, name)}
          onRemoveWatch={name => removeDebugWatch(tabId, name)}
          onNavigateFrame={frame => navigateDebugFrame(tabId, frame)}
          onDebugContinue={() => void debugContinueProgram(tabId, 'continue')}
          onRemoveOer={oer => void removeDebugOer(tabId, oer)}
          onFatalDebug={res => {
            handleDebugFatal(tabId, res);
          }}
        />
      </Suspense>
  );
}

/* Modal de código externo do debug — seleciona o debug da aba alvo por
   seletor (Task 7); debugExternal continua estado global do App. */
function DebugExternalMount({
  debugExternal,
  monacoTheme,
  keymap,
  setDebugExternal,
  debugContinueProgram,
  debugStopProgram,
}: {
  debugExternal: DebugExternalState | null;
  monacoTheme: string;
  keymap: DebugKeymap;
  setDebugExternal: (v: DebugExternalState | null) => void;
  debugContinueProgram: (tabId: string, command: 'continue' | 'stepOver' | 'stepInto' | 'stepOut') => Promise<void>;
  debugStopProgram: (tabId: string) => Promise<void> | void;
}) {
  const targetDebug = useTabsSelector(s =>
    debugExternal ? (s.tabs.find(t => t.id === debugExternal.tabId)?.debug ?? null) : null,
  );
  if (!debugExternal) return null;
  return (
      <DebugExternalView
        owner={debugExternal.owner}
        name={debugExternal.name}
        type={debugExternal.type}
        source={debugExternal.source}
        line={debugExternal.line}
        originLabel={debugExternal.originLabel}
        monacoTheme={monacoTheme}
        keymap={keymap}
        debugId={
          targetDebug?.debugId ?? null
        }
        frame={
          targetDebug?.currentFrame ?? 0
        }
        stopSeq={
          targetDebug?.stopSeq ?? 0
        }
        status={
          targetDebug?.status ?? 'ended'
        }
        busy={
          targetDebug?.status === 'running'
        }
        onBack={() => {
          setDebugExternal(null);
          tabStore.setActiveTabId(debugExternal.tabId);
        }}
        onContinue={() => void debugContinueProgram(debugExternal.tabId, 'continue')}
        onStepInto={() => void debugContinueProgram(debugExternal.tabId, 'stepInto')}
        onStepOver={() => void debugContinueProgram(debugExternal.tabId, 'stepOver')}
        onStepOut={() => void debugContinueProgram(debugExternal.tabId, 'stepOut')}
        onStop={() => void debugStopProgram(debugExternal.tabId)}
      />
  );
}

/** Igualdade de listas de ids para seletores de abas DER. */
function sameStringLists(a: string[], b: string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Igualdade rasa de Record<string, number> para seletores de contagem. */
function recordsEqual(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(key => a[key] === b[key]);
}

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
  const [pwPrompt, setPwPrompt] = useState<{
    id: string;
    source?: SourceEditTarget;
    /** Ação de contexto do Explorer pendente de senha (sessão transitória do main). */
    job?: { job: ObjectActionJob; o: ObjectRow };
    /** Start do debug pendente de senha (as sessões alvo/supervisora são novas). */
    debugStart?: { request: DebugStartRequest; values: DebugStartValue[] };
    /** Aba nova com SQL inicial pendente de senha (linked query de FK). */
    open?: OpenConnectionOptions;
  } | null>(null);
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
  const [objMenu, setObjMenu] = useState<{
    tabId: string;
    o: ObjectRow;
    x: number;
    y: number;
  } | null>(null);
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
  function bumpExplorerSeq(tabId: string): number {
    const seq = (listSeqRef.current[tabId] ?? 0) + 1;
    listSeqRef.current[tabId] = seq;
    return seq;
  }

  /** Carga inicial/refresh de contagens. Não busca linhas: a pasta só consulta
      objetos quando é expandida. */
  async function loadExplorerCounts(opts: {
    tabId?: string;
    keepStatus?: boolean;
    resetView?: boolean;
    invalidate?: boolean;
    clearSelection?: boolean;
    /** Refresh com dados na tela: não troca a lista pelo skeleton. */
    silent?: boolean;
  } = {}): Promise<boolean> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return false;
    const canBeSilent =
      Boolean(opts.silent) &&
      (tab.objects.length > 0 || Object.keys(tab.objectCounts).length > 0);
    const seq = bumpExplorerSeq(tabId);
    patchTab(tabId, current =>
      canBeSilent
        ? current.busy === 'objects'
          ? { busy: null }
          : {}
        : { busy: 'objects' },
    );
    try {
      const startedAt = performance.now();
      if (opts.invalidate) {
        try {
          await api().objectsInvalidate(tab.connectionId || tab.id);
        } catch {
          /* cache é otimização: falha na invalidação não impede a listagem */
        }
      }
      const r = await api().objectCounts(tabId, {
        type: tab.objType,
        name: tab.nameFilter.trim(),
      });
      if (listSeqRef.current[tabId] !== seq) return false;
      const elapsedMs = Math.round(performance.now() - startedAt);
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : {};
      const total = explorerTotalForRawCounts(tab.objType, counts);
      const reset = Boolean(opts.resetView);
      detailSeqRef.current[tabId] = (detailSeqRef.current[tabId] ?? 0) + 1;
      patchTab(tabId, current => ({
        objectCounts: counts,
        objectTotal: total,
        ...(reset
          ? {
              objects: [],
              expandedTypes: [],
              groupLimits: {},
              groupSqlTypes: {},
              loadingTypes: [],
              selected: null,
              objectPanel: null,
              bottom: isDetailTab(current.bottom) ? 'results' : current.bottom,
            }
          : opts.clearSelection
            ? {
                /* Refresh manual/DDL: grupos expandidos serão recarregados;
                   grupos colapsados perdem as linhas velhas e consultam de novo
                   quando forem abertos. */
                objects: current.objects.filter(o =>
                  current.expandedTypes.includes(explorerGroupKey(o.type)),
                ),
                groupLimits: Object.fromEntries(
                  Object.entries(current.groupLimits).filter(([k]) =>
                    current.expandedTypes.includes(k),
                  ),
                ),
                groupSqlTypes: Object.fromEntries(
                  Object.entries(current.groupSqlTypes).filter(([k]) =>
                    current.expandedTypes.includes(k),
                  ),
                ),
                /* A geração nova descarta as cargas em voo; limpar o indicador
                   permite que o refresh recarregue os grupos expandidos. */
                loadingTypes: [],
                selected: null,
                objectPanel: null,
                bottom: isDetailTab(current.bottom) ? 'results' : current.bottom,
              }
            : {}),
        listedFilter: filterKey(tab.objType, tab.nameFilter),
        ...(canBeSilent ? {} : { busy: null }),
        ...(opts.keepStatus
          ? {}
          : {
              status: {
                tone: 'ok' as const,
                text: `Explorer: ${total} objeto(s) em "${tab.session.user}" / tipo "${tab.objType.trim() || '%'}" · ${elapsedMs} ms.`,
              },
              lastError: null,
            }),
      }));
      return true;
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return false;
      if (!canBeSilent) patchTab(tabId, { busy: null });
      failFor(tabId, 'Erro ao contar objetos', e);
      return false;
    }
  }

  /** Carrega (ou recarrega) as linhas de um único grupo de tipo. */
  async function loadExplorerGroup(
    sqlType: string,
    opts: { tabId?: string; limit?: number } = {},
  ): Promise<void> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    const key = explorerGroupKey(sqlType);
    if (tab.loadingTypes.includes(key)) return;
    const requestedLimit = opts.limit ?? tab.groupLimits[key] ?? EXPLORER_PAGE_SIZE;
    const limit = Math.min(EXPLORER_MAX_LIMIT, Math.max(1, Math.trunc(requestedLimit)));
    const seq = listSeqRef.current[tabId] ?? 0;
    patchTab(tabId, current => ({
      loadingTypes: current.loadingTypes.includes(key)
        ? current.loadingTypes
        : [...current.loadingTypes, key],
      expandedTypes: current.expandedTypes.includes(key)
        ? current.expandedTypes
        : [...current.expandedTypes, key],
    }));
    try {
      const r = await api().objects(tabId, {
        type: sqlType,
        name: tab.nameFilter.trim(),
        limit,
      });
      if (listSeqRef.current[tabId] !== seq) return;
      const rows = Array.isArray(r?.rows) ? r.rows : [];
      const list: ObjectRow[] = rows.map((raw: any) => toObjectRow(raw, tab.session.user || '%'));
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : null;
      patchTab(tabId, current => ({
        objects: replaceTypeRows(current.objects, key, list, row => explorerGroupKey(row.type)),
        ...(counts ? { objectCounts: counts } : {}),
        groupLimits: { ...current.groupLimits, [key]: limit },
        groupSqlTypes: { ...current.groupSqlTypes, [key]: sqlType },
        loadingTypes: current.loadingTypes.filter(t => t !== key),
      }));
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return;
      patchTab(tabId, current => ({
        loadingTypes: current.loadingTypes.filter(t => t !== key),
      }));
      failFor(tabId, `Erro ao listar ${key}`, e);
    }
  }

  /** Pesquisa por nome: uma página com as correspondências do recorte atual.
      Os grupos com resultados vêm expandidos; os demais tipos com contagem > 0
      ficam como pastas colapsadas. */
  async function loadExplorerSearch(opts: {
    tabId?: string;
    keepStatus?: boolean;
    invalidate?: boolean;
    /** Refresh com dados na tela: não troca a lista pelo skeleton. */
    silent?: boolean;
  } = {}): Promise<boolean> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return false;
    const canBeSilent =
      Boolean(opts.silent) &&
      (tab.objects.length > 0 || Object.keys(tab.objectCounts).length > 0);
    const seq = bumpExplorerSeq(tabId);
    patchTab(tabId, current =>
      canBeSilent
        ? current.busy === 'objects'
          ? { busy: null }
          : {}
        : { busy: 'objects' },
    );
    try {
      const startedAt = performance.now();
      if (opts.invalidate) {
        try {
          await api().objectsInvalidate(tab.connectionId || tab.id);
        } catch {
          /* cache é otimização */
        }
      }
      const limit = EXPLORER_PAGE_SIZE;
      const r = await api().objects(tabId, {
        type: tab.objType,
        name: tab.nameFilter.trim(),
        limit,
      });
      if (listSeqRef.current[tabId] !== seq) return false;
      const elapsedMs = Math.round(performance.now() - startedAt);
      const rows = Array.isArray(r?.rows) ? r.rows : [];
      const list: ObjectRow[] = rows.map((raw: any) => toObjectRow(raw, tab.session.user || '%'));
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : {};
      const total = explorerTotalForRawCounts(tab.objType, counts) || list.length;
      const present = [...new Set(list.map(o => explorerGroupKey(o.type)))];
      const limits: Record<string, number> = {};
      const sqlTypes: Record<string, string> = {};
      for (const o of list) {
        const key = explorerGroupKey(o.type);
        if (!sqlTypes[key]) sqlTypes[key] = o.type;
      }
      for (const key of present) limits[key] = limit;
      detailSeqRef.current[tabId] = (detailSeqRef.current[tabId] ?? 0) + 1;
      patchTab(tabId, current => ({
        objects: list,
        expandedTypes: present,
        groupLimits: limits,
        groupSqlTypes: sqlTypes,
        loadingTypes: [],
        objectCounts: counts,
        objectTotal: total,
        listedFilter: filterKey(tab.objType, tab.nameFilter),
        selected: null,
        objectPanel: null,
        bottom: isDetailTab(current.bottom) ? 'results' : current.bottom,
        ...(canBeSilent ? {} : { busy: null }),
        ...(opts.keepStatus
          ? {}
          : {
              status: {
                tone: 'ok' as const,
                text: `Explorer: ${list.length} de ${total} correspondência(s) para "${tab.nameFilter.trim()}" · ${elapsedMs} ms.`,
              },
              lastError: null,
            }),
      }));
      return true;
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return false;
      if (!canBeSilent) patchTab(tabId, { busy: null });
      failFor(tabId, 'Erro na busca de objetos', e);
      return false;
    }
  }

  /** Dispatcher do Explorer. Tipo/nome decidem entre overview colapsado,
      grupo único ou pesquisa. */
  async function loadObjects(opts: {
    tabId?: string;
    keepStatus?: boolean;
    invalidate?: boolean;
    /** Refresh manual/DDL: mantém os grupos expandidos e seus limits. */
    preserveView?: boolean;
  } = {}): Promise<void> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    if (tab.nameFilter.trim()) {
      await loadExplorerSearch({ ...opts, silent: Boolean(opts.preserveView) });
      return;
    }
    if (isExactExplorerType(tab.objType)) {
      const key = explorerGroupKey(tab.objType);
      const priorLimit = tab.groupLimits[key] ?? EXPLORER_PAGE_SIZE;
      if (
        !(await loadExplorerCounts({
          ...opts,
          resetView: !opts.preserveView,
          clearSelection: Boolean(opts.preserveView),
          silent: Boolean(opts.preserveView),
        }))
      ) {
        return;
      }
      const after = tabsRef.current.find(t => t.id === tabId);
      if (!after) return;
      await loadExplorerGroup(tab.objType, {
        tabId,
        limit: opts.preserveView
          ? priorLimit
          : after.groupLimits[key] ?? EXPLORER_PAGE_SIZE,
      });
      return;
    }
    if (opts.preserveView) {
      if (
        !(await loadExplorerCounts({
          ...opts,
          resetView: false,
          clearSelection: true,
          silent: true,
        }))
      ) {
        return;
      }
      const after = tabsRef.current.find(t => t.id === tabId);
      if (!after) return;
      for (const key of [...after.expandedTypes]) {
        const current = tabsRef.current.find(t => t.id === tabId);
        if (!current) return;
        const count = explorerGroupCount(current.objectCounts, key);
        if (count <= 0) {
          patchTab(tabId, tabState => ({
            objects: replaceTypeRows(tabState.objects, key, [], row => explorerGroupKey(row.type)),
            expandedTypes: tabState.expandedTypes.filter(t => t !== key),
            groupLimits: Object.fromEntries(
              Object.entries(tabState.groupLimits).filter(([k]) => k !== key),
            ),
            groupSqlTypes: Object.fromEntries(
              Object.entries(tabState.groupSqlTypes).filter(([k]) => k !== key),
            ),
            loadingTypes: tabState.loadingTypes.filter(t => t !== key),
          }));
          continue;
        }
        await loadExplorerGroup(current.groupSqlTypes[key] ?? key, {
          tabId,
          limit: current.groupLimits[key] ?? EXPLORER_PAGE_SIZE,
        });
      }
      return;
    }
    await loadExplorerCounts({ ...opts, resetView: true });
  }

  /** Clique no cabeçalho do grupo: colapsa; ao expandir, busca só aquele tipo. */
  function toggleExplorerType(key: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    const wasExpanded = isTypeExpanded(tab.expandedTypes, key);
    patchTab(tabId, { expandedTypes: toggleExpandedType(tab.expandedTypes, key) });
    if (wasExpanded) return;
    const hasRows = tab.objects.some(o => explorerGroupKey(o.type) === key);
    if (!hasRows && explorerGroupCount(tab.objectCounts, key) > 0) {
      const sqlType =
        tab.groupSqlTypes[key] ??
        (key === 'OUTROS' && isExactExplorerType(tab.objType) ? tab.objType : key);
      void loadExplorerGroup(sqlType, { tabId });
    }
  }

  /** "Carregar mais" de um grupo: cresce só o limite daquele tipo. */
  function loadMoreExplorerGroup(key: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    const current = tab.groupLimits[key] ?? EXPLORER_PAGE_SIZE;
    if (current >= EXPLORER_MAX_LIMIT) return;
    const next = Math.min(EXPLORER_MAX_LIMIT, current + EXPLORER_PAGE_SIZE);
    const sqlType = tab.groupSqlTypes[key] ?? key;
    void loadExplorerGroup(sqlType, { tabId, limit: next });
  }

  /** "Expandir tudo" em lote: uma query devolve as primeiras N linhas de cada
   *  tipo visível, em vez de N queries sequenciais. */
  async function expandAllExplorerTypes(keys: string[]) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || keys.length === 0) return;
    const allEntries = keys
      .map(key => ({
        key,
        sqlType:
          tab.groupSqlTypes[key] ??
          (key === 'OUTROS' && isExactExplorerType(tab.objType) ? tab.objType : key),
      }))
      .filter(entry => entry.sqlType && entry.sqlType !== 'OUTROS');
    /* Grupos já carregados não precisam voltar na query; "Expandir tudo" só
       busca os que ainda não têm linhas. */
    const entries = allEntries.filter(
      entry => !tab.objects.some(o => explorerGroupKey(o.type) === entry.key),
    );
    const types = [...new Set(entries.map(entry => entry.sqlType))];

    setExplorerBulk(true);
    const seq = listSeqRef.current[tabId] ?? 0;
    const loadingKeys = entries.map(entry => entry.key);
    const requested = new Set(loadingKeys);
    patchTab(tabId, current => ({
      expandedTypes: expandAllTypes([
        ...current.expandedTypes,
        ...allEntries.map(entry => entry.key),
      ]),
      ...(loadingKeys.length
        ? { loadingTypes: [...new Set([...current.loadingTypes, ...loadingKeys])] }
        : {}),
    }));
    if (entries.length === 0 || types.length === 0) {
      setExplorerBulk(false);
      return;
    }
    try {
      const r = await api().objectsBatch(tabId, {
        types,
        name: tab.nameFilter.trim(),
        limit: EXPLORER_PAGE_SIZE,
      });
      if (listSeqRef.current[tabId] !== seq) return;
      const rows = Array.isArray(r?.rows) ? r.rows : [];
      const list: ObjectRow[] = rows.map((raw: any) => toObjectRow(raw, tab.session.user || '%'));
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : null;
      const byKey = new Map<string, ObjectRow[]>();
      for (const row of list) {
        const key = explorerGroupKey(row.type);
        const bucket = byKey.get(key);
        if (bucket) bucket.push(row);
        else byKey.set(key, [row]);
      }
      const limits = { ...tab.groupLimits };
      const sqlTypes = { ...tab.groupSqlTypes };
      for (const entry of entries) {
        limits[entry.key] = EXPLORER_PAGE_SIZE;
        sqlTypes[entry.key] = entry.sqlType;
      }
      patchTab(tabId, current => {
        let nextObjects = current.objects;
        for (const entry of entries) {
          nextObjects = replaceTypeRows(
            nextObjects,
            entry.key,
            byKey.get(entry.key) ?? [],
            row => explorerGroupKey(row.type),
          );
        }
        return {
          objects: nextObjects,
          ...(counts
            ? {
                objectCounts: counts,
                objectTotal:
                  explorerTotalForRawCounts(tab.objType, counts) || current.objectTotal,
              }
            : {}),
          groupLimits: limits,
          groupSqlTypes: sqlTypes,
          loadingTypes: current.loadingTypes.filter(key => !requested.has(key)),
        };
      });
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return;
      patchTab(tabId, current => ({
        loadingTypes: current.loadingTypes.filter(key => !requested.has(key)),
      }));
      failFor(tabId, 'Erro ao expandir os tipos', e);
    } finally {
      setExplorerBulk(false);
    }
  }


  async function loadSource(o: ObjectRow) {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const seq = (detailSeqRef.current[tabId] ?? 0) + 1;
    detailSeqRef.current[tabId] = seq; // cancela um detalhe/fonte em voo
    patchTab(tabId, {
      objectPanel: null,
      busy: 'source',
      bottom: 'source',
      selected: `${o.owner}.${o.name}`,
      source: '',
      sourceErrors: [],
      sourceErrorsAt: null,
      sourceRef: { owner: o.owner, name: o.name, type: normalizeType(o.type) },
      lastError: null,
    });
    try {
      const sourceType = normalizeType(o.type);
      const sourcePromise = api().source(tabId, o.owner, o.name, o.type);
      /* ALL_ERRORS é a fonte da linha exata também para um objeto que já estava
         inválido antes desta sessão (não só após compilar no Program Window). */
      const errorsPromise = isCompilableSourceType(sourceType)
        ? api().errors(tabId, o.owner, o.name, sourceType).catch(() => [])
        : Promise.resolve([]);
      const [s, rawErrors] = await Promise.all([sourcePromise, errorsPromise]);
      if (detailSeqRef.current[tabId] !== seq) return;
      const errors = normalizeCompileErrors(rawErrors);
      const firstError = errors.find(e => e.line > 0);
      patchTab(tabId, {
        source: s ?? '',
        sourceErrors: errors,
        sourceErrorsAt: errors.length ? Date.now() : null,
        status: {
          tone: errors.length ? 'danger' : 'ok',
          text: errors.length
            ? `Fonte carregada: ${o.owner}.${o.name} (${o.type}) — ${errors.length} erro(s)${
                firstError ? ` · primeira linha ${firstError.line}` : ''
              }.`
            : s
              ? `Fonte carregada: ${o.owner}.${o.name} (${o.type}).`
              : `all_source vazio para ${o.owner}.${o.name} (${o.type}).`,
        },
        lastError: null,
      });
    } catch (e: any) {
      if (detailSeqRef.current[tabId] !== seq) return;
      failFor(tabId, `Erro ao carregar ${o.owner}.${o.name}`, e);
    } finally {
      if (detailSeqRef.current[tabId] === seq) patchTab(tabId, { busy: null });
    }
  }

  /* Objeto selecionado: uma chamada IPC traz as seções do tipo. A primeira aba
     (Estrutura, Propriedades ou Cabeçalho) abre primeiro; Dados é um SELECT
     read-only limitado à primeira página. Package recebe cabeçalho + corpo. */
  async function loadObjectDetails(o: ObjectRow, kind: ObjectKind) {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const seq = (detailSeqRef.current[tabId] ?? 0) + 1;
    detailSeqRef.current[tabId] = seq;
    /* TABLE/PACKAGE/INDEX carregam só a primeira aba; VIEW carrega as seis em
       pré-carga progressiva (Estrutura primeiro; Modelo e dicionário em
       chamadas próprias; Dados na sessão da aba). */
    const lazy =
      kind === 'TABLE' || kind === 'PACKAGE' || kind === 'INDEX';
    const viewPending: DetailTab[] = [
      'structure', 'data', 'constraints', 'tables', 'model', 'ddl',
    ];
    const first = firstDetailTab(kind);
    patchTab(tabId, {
      busy: 'detail',
      bottom: first,
      selected: `${o.owner}.${o.name}`,
      lastError: null,
      objectPanel: {
        kind,
        owner: o.owner,
        name: o.name,
        loading: true,
        loadingSection: kind === 'VIEW' ? null : lazy ? first : null,
        loadingSections: kind === 'VIEW' ? viewPending : undefined,
        specErrors: [],
        bodyErrors: [],
        errorsAt: null,
      },
    });
    try {
      if (kind === 'TABLE') {
        const structure = await api().objectSection(tabId, o.owner, o.name, kind, 'structure');
        if (detailSeqRef.current[tabId] !== seq) return;
        const details: ObjectDetails = { structure };
        patchTab(tabId, {
          objectPanel: {
            kind,
            owner: o.owner,
            name: o.name,
            loading: false,
            loadingSection: null,
            details,
            specErrors: [],
            bodyErrors: [],
            errorsAt: null,
          },
          busy: null,
          lastError: null,
          status: objectDetailsStatus(kind, o.owner, o.name, details),
        });
        return;
      }

      if (kind === 'VIEW') {
        const sectionError = (message: string) => ({
          columns: [] as string[],
          rows: [] as any[],
          error: message,
        });
        const errorDdl = (message: string) => ({ text: '', error: message });
        const merge = (patch: Partial<ObjectDetails>, done: DetailTab[]) => {
          if (detailSeqRef.current[tabId] !== seq) return;
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            const details: ObjectDetails = { ...(cp.details ?? {}), ...patch };
            return {
              objectPanel: {
                ...cp,
                details,
                loadingSections: pendingAfter(cp.loadingSections, done) as DetailTab[],
              },
              status: objectDetailsStatus('VIEW', cp.owner, cp.name, details),
            };
          });
        };

        /* Ordem obrigatória: Estrutura, Modelo e lote de dicionário. */
        const structurePromise = api().objectSection(
          tabId, o.owner, o.name, 'VIEW', 'structure',
        );
        const modelPromise = api().viewJoinGraph(tabId, o.owner, o.name);
        const dictionaryPromise = api().viewSections(tabId, o.owner, o.name);

        try {
          const structure = await structurePromise;
          if (detailSeqRef.current[tabId] !== seq) return;
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            const details: ObjectDetails = { structure };
            return {
              objectPanel: {
                ...cp,
                loading: false,
                loadingSections: pendingAfter(
                  cp.loadingSections,
                  ['structure'],
                ) as DetailTab[],
                details,
              },
              busy: null,
              lastError: null,
              status: objectDetailsStatus('VIEW', cp.owner, cp.name, details),
            };
          });
        } catch (e: any) {
          if (!isCurrentSequence(detailSeqRef.current, tabId, seq)) return;
          const message = ipcMessage(e);
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            const details: ObjectDetails = { structure: sectionError(message) };
            return {
              objectPanel: {
                ...cp,
                loading: false,
                loadingSections: pendingAfter(
                  cp.loadingSections,
                  ['structure'],
                ) as DetailTab[],
                details,
              },
              busy: null,
              lastError: message,
              status: objectDetailsStatus('VIEW', cp.owner, cp.name, details),
            };
          });
        }

        /* Um clique mais novo na mesma view invalida esta tentativa antes de
           disparar Dados na sessão da aba. */
        if (!isCurrentSequence(detailSeqRef.current, tabId, seq)) return;

        /* Só depois da Estrutura: Dados não compete com ela na fila da aba. */
        const dataPromise = api()
          .objectSection(tabId, o.owner, o.name, 'VIEW', 'data')
          .catch((e: any) => ({
            columns: [],
            rows: [],
            columnInfo: [],
            truncated: false,
            error: ipcMessage(e),
          }));

        try {
          const model: any = await modelPromise;
          if (detailSeqRef.current[tabId] !== seq) return;
          const section: ViewJoinGraphSection =
            model && model.ok === true && model.graph
              ? { graph: model.graph }
              : { error: String(model?.error ?? 'Modelo de joins indisponível.') };
          merge({ model: section }, ['model']);
        } catch (e: any) {
          merge({ model: { error: ipcMessage(e) } }, ['model']);
        }

        try {
          const dictionary: any = await dictionaryPromise;
          if (detailSeqRef.current[tabId] !== seq) return;
          merge(
            {
              constraints: dictionary?.constraints ?? sectionError('Constraints indisponíveis.'),
              tables: dictionary?.tables ?? sectionError('Tabelas indisponíveis.'),
              ddl: dictionary?.ddl ?? errorDdl('Script indisponível.'),
            },
            ['constraints', 'tables', 'ddl'],
          );
        } catch (e: any) {
          const message = ipcMessage(e);
          merge(
            {
              constraints: sectionError(message),
              tables: sectionError(message),
              ddl: errorDdl(message),
            },
            ['constraints', 'tables', 'ddl'],
          );
        }

        try {
          const data = await dataPromise;
          merge({ data }, ['data']);
        } catch (e: any) {
          merge(
            {
              data: {
                columns: [],
                rows: [],
                columnInfo: [],
                truncated: false,
                error: ipcMessage(e),
              },
            },
            ['data'],
          );
        }

        if (detailSeqRef.current[tabId] === seq) {
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            return {
              busy: null,
              lastError: null,
              objectPanel: { ...cp, loading: false, loadingSections: [] },
            };
          });
        }
        return;
      }

      if (kind === 'PACKAGE') {
        const [spec, specRaw] = await Promise.all([
          api().objectSection(tabId, o.owner, o.name, 'PACKAGE', 'spec'),
          api().errors(tabId, o.owner, o.name, 'PACKAGE').catch(() => []),
        ]);
        if (detailSeqRef.current[tabId] !== seq) return;
        const details: ObjectDetails = { spec: String(spec ?? '') };
        const specErrors = normalizeCompileErrors(specRaw);
        const firstError = specErrors.find(e => e.line > 0);
        const baseStatus = objectDetailsStatus('PACKAGE', o.owner, o.name, details);
        patchTab(tabId, {
          objectPanel: {
            kind,
            owner: o.owner,
            name: o.name,
            loading: false,
            loadingSection: null,
            details,
            specErrors,
            bodyErrors: [],
            errorsAt: specErrors.length ? Date.now() : null,
          },
          busy: null,
          lastError: null,
          status: specErrors.length
            ? {
                tone: 'danger',
                text: `${baseStatus.text} — ${specErrors.length} erro(s)${
                  firstError ? ` · primeira linha ${firstError.line}` : ''
                }.`,
              }
            : baseStatus,
        });
        return;
      }

      if (kind === 'INDEX') {
        const properties = await api().objectSection(
          tabId,
          o.owner,
          o.name,
          'INDEX',
          'properties',
        );
        if (detailSeqRef.current[tabId] !== seq) return;
        const details: ObjectDetails = { properties };
        patchTab(tabId, {
          objectPanel: {
            kind,
            owner: o.owner,
            name: o.name,
            loading: false,
            loadingSection: null,
            details,
            specErrors: [],
            bodyErrors: [],
            errorsAt: null,
          },
          busy: null,
          lastError: null,
          status: objectDetailsStatus(kind, o.owner, o.name, details),
        });
        return;
      }

      /* SEQUENCE: propriedades + script (START WITH vem do DDL). */
      const d = await api().objectDetails(tabId, o.owner, o.name, kind);
      if (detailSeqRef.current[tabId] !== seq) return;
      patchTab(tabId, {
        objectPanel: {
          kind,
          owner: o.owner,
          name: o.name,
          loading: false,
          loadingSection: null,
          details: d,
          specErrors: [],
          bodyErrors: [],
          errorsAt: null,
        },
        busy: null,
        lastError: null,
        status: objectDetailsStatus(kind, o.owner, o.name, d),
      });
    } catch (e: any) {
      if (detailSeqRef.current[tabId] !== seq) return;
      const msg = ipcMessage(e);
      patchTab(tabId, {
        busy: null,
        objectPanel: {
          kind,
          owner: o.owner,
          name: o.name,
          loading: false,
          loadingSection: null,
          error: msg,
        },
        status: { tone: 'danger', text: `Erro ao abrir ${o.owner}.${o.name}: ${msg}` },
        lastError: msg,
      });
    }
  }

  /** Carrega uma seção sob demanda e faz merge no painel atual. */
  async function loadObjectSection(panel: ObjectPanel, section: DetailTab) {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const current = tabsRef.current.find(t => t.id === tabId);
    const p = current?.objectPanel;
    if (
      !p ||
      p.loading ||
      p.kind !== panel.kind ||
      p.owner !== panel.owner ||
      p.name !== panel.name ||
      p.loadingSection === section ||
      p.loadingSections?.includes(section)
    ) {
      return;
    }
    if (p.details && (p.details as any)[section] !== undefined) return;
    /* O Modelo de chamadas do package é carregado pelo CallModelPanel, que
       também controla cache e expansões. */
    if (section === 'model' && p.kind === 'PACKAGE') return;
    patchTab(tabId, currentTab => {
      const cp = currentTab.objectPanel;
      if (!cp || cp.loading || cp.loadingSection === section) return {};
      return { objectPanel: { ...cp, loadingSection: section } };
    });
    try {
      if (section === 'body' && p.kind === 'PACKAGE') {
        const [body, bodyRaw] = await Promise.all([
          api().objectSection(tabId, p.owner, p.name, 'PACKAGE', 'body'),
          api().errors(tabId, p.owner, p.name, 'PACKAGE BODY').catch(() => []),
        ]);
        const bodyErrors = normalizeCompileErrors(bodyRaw);
        patchTab(tabId, currentTab => {
          const cp = currentTab.objectPanel;
          if (!cp || cp.owner !== p.owner || cp.name !== p.name || cp.kind !== p.kind) return {};
          const details: ObjectDetails = { ...cp.details, body: String(body ?? '') };
          const baseStatus = objectDetailsStatus(cp.kind, cp.owner, cp.name, details);
          const errorCount = bodyErrors.length + (cp.specErrors?.length ?? 0);
          return {
            objectPanel: {
              ...cp,
              loadingSection: null,
              details,
              bodyErrors,
              errorsAt: bodyErrors.length ? Date.now() : cp.errorsAt ?? null,
            },
            status: errorCount
              ? {
                  tone: 'danger' as const,
                  text: `${baseStatus.text} — ${errorCount} erro(s) no package.`,
                }
              : baseStatus,
          };
        });
        return;
      }

      const data = await api().objectSection(tabId, p.owner, p.name, p.kind, section);
      patchTab(tabId, currentTab => {
        const cp = currentTab.objectPanel;
        if (!cp || cp.owner !== p.owner || cp.name !== p.name || cp.kind !== p.kind) return {};
        const details: ObjectDetails = { ...cp.details, [section]: data };
        return {
          objectPanel: { ...cp, loadingSection: null, details },
          status: objectDetailsStatus(cp.kind, cp.owner, cp.name, details),
        };
      });
    } catch (e: any) {
      const msg = ipcMessage(e);
      patchTab(tabId, currentTab => {
        const cp = currentTab.objectPanel;
        if (!cp || cp.owner !== p.owner || cp.name !== p.name || cp.kind !== p.kind) return {};
        const details: ObjectDetails = {
          ...cp.details,
          [section]:
            section === 'ddl'
              ? { text: '', error: msg }
              : section === 'spec' || section === 'body'
                ? ''
                : { columns: [], rows: [], error: msg },
        };
        return {
          objectPanel: { ...cp, loadingSection: null, details },
          lastError: msg,
          status: { tone: 'danger' as const, text: `Erro ao carregar ${section} de ${cp.owner}.${cp.name}: ${msg}` },
        };
      });
    }
  }

  /** Despacho do Explorer: tipos com detalhe próprio; os demais abrem all_source. */
  function openObject(o: ObjectRow) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (tab && (tab.program || tab.diagram || tab.command)) {
      infoFor(tab.id, 'Explorer indisponível no Program Window/Modelo/Command Window — selecione uma aba SQL para navegar.');
      return;
    }
    const kind = objectKindOf(o.type);
    if (kind) void loadObjectDetails(o, kind);
    else void loadSource(o);
  }

  /* ---------------- Explorer: popup de objeto (Editar/Compilar/Dropar) -------
     O mesmo popup vale para Explorer e editor; Editar abre a definição direto
     do banco; Recompile mostra os erros na fonte do objeto; Drop tenta o DROP
     simples e reage a ORA-2449 (TABLE)/ORA-2303 (TYPE) pedindo sufixo no
     diálogo. */

  function openObjectMenu(o: ObjectRow, x: number, y: number) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const editable = isCompilableSourceType(o.type);
    if (!editable && !isDropEnabledType(o.type)) return; // sem ação aplicável (LOB, JOB…)
    setObjMenu({
      tabId,
      o,
      x: Math.max(8, Math.min(x, window.innerWidth - 210)),
      y: Math.max(8, Math.min(y, window.innerHeight - 190)),
    });
  }

  /** "Editar" direto do Explorer: lê ALL_SOURCE numa sessão própria e abre o
      Program Window — literalmente o mesmo fluxo do botão Editar do painel
      Fonte; se a fonte já estiver aberta, ela recebe o foco. */
  async function editExplorerObject(o: ObjectTarget, opts?: { debug?: boolean }) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const type = normalizeType(o.type);
    if (!isCompilableSourceType(type)) return;
    const debug = Boolean(opts?.debug);
    if (debug && !debugEntryType(type)) return;
    patchTab(tabId, { busy: 'source' });
    try {
      if (type === 'PACKAGE' || type === 'PACKAGE BODY') {
        /* Package abre multi-unit: Cabeçalho e Corpo carregam
           JUNTOS na mesma janela; Corpo vazio no banco → sub-aba desabilitada. */
        const [spec, body] = await Promise.all([
          api().source(tabId, o.owner, o.name, 'PACKAGE'),
          api().source(tabId, o.owner, o.name, 'PACKAGE BODY'),
        ]);
        if (!String(spec ?? '').trim()) {
          infoFor(tabId, `all_source vazio para ${o.owner}.${o.name} (${o.type}) — nada para editar.`);
          return;
        }
        if (debug && !String(body ?? '').trim()) {
          infoFor(tabId, `Package sem corpo — nada a depurar em ${o.owner}.${o.name}.`);
          return;
        }
        await createSourceTab({
          connectionId: tab.connectionId,
          originTabId: tabId,
          origin: 'source',
          owner: o.owner,
          name: o.name,
          type: 'PACKAGE',
          source: spec,
          companion: { type: 'PACKAGE BODY', source: String(body ?? '') },
          debug,
        });
        return;
      }
      const source: string = await api().source(tabId, o.owner, o.name, o.type);
      if (!String(source ?? '').trim()) {
        infoFor(tabId, `all_source vazio para ${o.owner}.${o.name} (${o.type}) — nada para editar.`);
        return;
      }
      await createSourceTab({
        connectionId: tab.connectionId,
        originTabId: tabId,
        origin: 'source',
        owner: o.owner,
        name: o.name,
        type,
        source,
        debug,
      });
    } catch (e: any) {
      failFor(tabId, `Erro ao abrir a fonte de ${o.owner}.${o.name}`, e);
    } finally {
      patchTab(tabId, { busy: null });
    }
  }

  /** Botão/item Debug do Explorer (PRD-003): mesmo fluxo do Editar, já no
      modo debug. Package sem body é recusado antes de abrir a janela (FR-2). */
  async function openDebugExplorerObject(o: ObjectTarget) {
    await editExplorerObject(o, { debug: true });
  }

  /** "Compilar" do Explorer: recompila a fonte armazenada em ALL_SOURCE numa sessão
      de DDL transitória. */
  async function compileExplorerObject(o: ObjectRow, password?: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const type = normalizeType(o.type);
    if (!isCompilableSourceType(type)) return;
    patchTab(tabId, { busy: 'source' });
    try {
      const res: any = await api().objectCompile({
        connectionId: tab.connectionId,
        owner: o.owner,
        name: o.name,
        type,
        password,
      });
      if (res?.status === 'need-password') {
        setPwError(null);
        setPwPrompt({ id: tab.connectionId, job: { job: 'compile', o } });
        infoFor(tabId, 'Informe a senha para abrir a sessão de compilação.');
        return;
      }
      if (res?.ok) {
        /* Mensagem "Compiled successfully"; a invalidade da linha do
           Explorer é limpa como num Recompile bem-sucedido. */
        clearCompletionCache();
        patchExplorerObjectStatus(tab.connectionId, o.owner, o.name, type, false);
        try {
          await api().objectsInvalidate(tab.connectionId);
        } catch {
          /* cache é otimização */
        }
        patchProgramOrigin(
          tabId,
          { owner: o.owner, name: o.name },
          { origin: 'source', type },
          { errors: [], errorsAt: null },
        );
        okFor(tabId, `Compilação concluída com sucesso: ${o.owner}.${o.name} (${o.type}).`);
        return;
      }
      /* `executed` = o DDL chegou ao Oracle (mesmo inválido): STATUS mudou.
         Falha antes do Oracle (transporte, fonte wrapped/vazia) mantém STATUS. */
      if (res?.executed === true) {
        patchExplorerObjectStatus(tab.connectionId, o.owner, o.name, type, true);
        try {
          await api().objectsInvalidate(tab.connectionId);
        } catch {
          /* cache é otimização */
        }
      }
      await loadSource(o);
      const message = String(res?.error ?? 'A compilação falhou sem detalhes do Oracle.');
      const firstError = normalizeCompileErrors(res?.errors).find(e => e.line > 0);
      if (res?.executed === true) {
        const errors = normalizeCompileErrors(res?.errors);
        patchTab(tabId, {
          busy: null,
          lastError: `Compilação com erros em ${o.owner}.${o.name}: ${message}`,
          status: {
            tone: 'danger',
            text:
              errors.length
                ? `Compilação com erros em ${o.owner}.${o.name}: ${errors.length} erro(s)${
                    firstError ? ` · primeira linha ${firstError.line}` : ''
                  }.`
                : `Compilação com erros em ${o.owner}.${o.name}: ${message}`,
          },
        });
      } else {
        patchTab(tabId, {
          busy: null,
          lastError: `Falha ao compilar ${o.owner}.${o.name}: ${message}`,
          status: { tone: 'danger', text: `Falha ao compilar ${o.owner}.${o.name}: ${message}` },
        });
      }
    } catch (e: any) {
      failFor(tabId, `Falha ao compilar ${o.owner}.${o.name}`, e);
    } finally {
      patchTab(tabId, { busy: null });
    }
  }

  /** Invalida o DER de todas as abas vivas da conexão após DDL estrutural.
      `serverKilled` fica como está (dados antigos visíveis, §9.7).
      A época sobe mesmo sem aba DER aberta: uma carga em voo da conexão não
      pode terminar com `stale: false` depois do DDL. */
  function markDiagramsStale(connectionId: string) {
    ddlEpochRef.current[connectionId] = (ddlEpochRef.current[connectionId] ?? 0) + 1;
    setTabs(prev => {
      let changed = false;
      const next = prev.map(tab => {
        if (tab.connectionId !== connectionId || !tab.diagram || tab.serverKilled) return tab;
        changed = true;
        return { ...tab, diagram: { ...tab.diagram, stale: true } };
      });
      if (!changed) return prev;
      return next;
    });
  }

  /** Recarrega a listagem do Explorer após DDL estrutural. DDL muda o dicionário para TODA a conexão: todas as abas SQL
      dela recarregam, e a aba que originou o DDL mantém o feedback na status
      bar (keepStatus) — sem isso o texto padrão "Explorer: N objeto(s)…"
      apagaria a mensagem do DROP/CREATE dependendo da ordem dos patch. */
  async function refreshExplorersForDdl(
    connectionId: string | null,
    opts: { keepStatusTabId?: string } = {},
  ) {
    /* DDL muda o dicionário para a conexão inteira. Invalida uma vez e deixa as
       abas compartilharem o cache/in-flight da próxima página (evita N queries). */
    if (connectionId) {
      markDiagramsStale(connectionId);
      try {
        await api().objectsInvalidate(connectionId);
      } catch {
        /* cache é otimização: falha não impede o refresh; o TTL cobre o resto */
      }
    }
    for (const t of tabsRef.current) {
      if (t.program || t.diagram || t.command || t.connectionId !== connectionId) continue;
      void loadObjects({
        tabId: t.id,
        keepStatus: opts.keepStatusTabId === t.id,
        preserveView: true,
      });
    }
  }

  /** "Dropar": confirmação, DROP numa sessão transitória e reação a
      dependências. Sem sufixo o drop simples vai primeiro; ORA-2449 (TABLE)
      pede `cascade constraints` e ORA-2303 (TYPE) pede `force` — reabre o
      diálogo confirmado pelo usuário (fluxo mensagem de drop/mensagem de drop,
      desvio de suffixo registrado em docs/GUIDELINES.md). */
  async function dropExplorerObject(o: ObjectRow, password?: string, cascade: DropCascadeMode | null = null) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const type = normalizeType(o.type);
    if (!isDropEnabledType(type)) return;
    setConfirmBusy(true);
    try {
      const res: any = await api().objectDrop({
        connectionId: tab.connectionId,
        owner: o.owner,
        name: o.name,
        type,
        password,
        cascade: cascade ?? undefined,
      });
      if (res?.status === 'need-password') {
        setConfirm(null);
        setPwError(null);
        setPwPrompt({ id: tab.connectionId, job: { job: 'drop', o } });
        infoFor(tabId, 'Informe a senha para abrir a sessão de DROP no banco.');
        return;
      }
      if (!res?.ok && res?.status === 'referenced-fk') {
        setConfirm({ kind: 'object-cascade', o, mode: 'constraints', error: String(res?.error ?? '') });
        return;
      }
      if (!res?.ok && res?.status === 'referenced-type') {
        setConfirm({ kind: 'object-cascade', o, mode: 'force', error: String(res?.error ?? '') });
        return;
      }
      setConfirm(null);
      if (res?.ok) {
        clearCompletionCache();
        /* Feedback do DROP fica na status bar (keepStatus): a recarga da listagem
           não pode sobrescrever "Drop concluído…" — mesmo padrão do feedback de CREATE. */
        void refreshExplorersForDdl(tab.connectionId, { keepStatusTabId: tabId });
        const label = objectDdlLabel(type);
        /* Feedback por tipo — "Table dropped" etc., tradução pt-BR local. */
        const note =
          type === 'TABLE'
            ? ' A tabela foi para a lixeira do banco (recycle bin) e pode ser restaurada.'
            : '';
        okFor(tabId, `Drop concluído: ${label} ${o.owner}.${o.name} removido do banco.${note}`);
      } else {
        const msg = String(res?.error ?? 'falha desconhecida');
        patchTab(tabId, {
          lastError: `Erro ao dropar ${o.owner}.${o.name}: ${msg}`,
          status: { tone: 'danger', text: `Erro ao dropar ${o.owner}.${o.name} (${o.type}): ${msg}` },
        });
      }
    } catch (e: any) {
      setConfirm(null);
      failFor(tabId, `Erro ao dropar ${o.owner}.${o.name}`, e);
    } finally {
      setConfirmBusy(false);
    }
  }

  /** Alterna um breakpoint efêmero no gutter (FR-5). Nunca toca no banco. */
  /** Alterna/remove breakpoint local e sincroniza com o Probe quando há sessão
      (PRD-004/FR-5). Fora de pausa o main bufferiza e aplica no próximo stop. */
  async function changeProgramBreakpoint(
    tabId: string,
    unit: DebugUnitKey,
    line: number,
    mode: 'toggle' | 'delete',
  ) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return;
    const program = breakpointProgramForUnit(tab.program, unit);
    if (!program) return;
    const existing = tab.debug.breakpoints.find(
      breakpoint => breakpoint.unit === unit && breakpoint.line === line,
    );
    const op = mode === 'delete' || existing ? 'delete' : 'set';

    if (op === 'set') {
      const result = toggleBreakpoint(tab.debug, { unit, line, program });
      if (result.state === tab.debug) return;
      patchTab(tabId, { debug: result.state });
      if (!tab.debug.debugId) return;
      try {
        const res: any = await api().debugBreakpoints({
          debugId: tab.debug.debugId,
          op: 'set',
          program,
          line,
        });
        if (res?.ok === false) {
          if (handleDebugFatal(tabId, res)) return;
          infoFor(tabId, `Breakpoint local criado, mas o Probe não confirmou: ${res.message}`);
          return;
        }
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  breakpoints: current.debug.breakpoints.map(breakpoint =>
                    breakpoint.unit === unit && breakpoint.line === line
                      ? {
                          ...breakpoint,
                          breakpoint: res?.breakpoint ?? null,
                          verified: Boolean(res?.verified),
                          pending: !res?.verified,
                          ...(res && 'executable' in res
                            ? { executable: res.executable ?? null }
                            : {}),
                        }
                      : breakpoint,
                  ),
                },
              }
            : {},
        );
      } catch (e: any) {
        infoFor(tabId, `Breakpoint local criado, mas o Probe não confirmou: ${ipcMessage(e)}`);
      }
      return;
    }

    if (!existing) return;
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              breakpoints: current.debug.breakpoints.filter(
                breakpoint => !(breakpoint.unit === unit && breakpoint.line === line),
              ),
            },
          }
        : {},
    );
    if (!tab.debug.debugId) return;
    try {
      const res: any = await api().debugBreakpoints({
        debugId: tab.debug.debugId,
        op: 'delete',
        program,
        line,
        breakpoint: existing.breakpoint ?? undefined,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return;
        infoFor(tabId, `Breakpoint removido da UI, mas o Probe não confirmou: ${res.message}`);
      }
    } catch (e: any) {
      infoFor(tabId, `Breakpoint removido da UI, mas o Probe não confirmou: ${ipcMessage(e)}`);
    }
  }

  function toggleProgramBreakpoint(tabId: string, line: number) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return;
    const unit = debugUnitForEditor(tab.program, tab.program.unitIdx);
    if (!unit) return;
    void changeProgramBreakpoint(tabId, unit, line, 'toggle');
  }

  function selectDebugSubprogram(
    tabId: string,
    subprogram: string | null,
    overload: string | null,
  ) {
    patchTab(tabId, tab =>
      tab.debug ? { debug: { ...tab.debug, subprogram, overload } } : {},
    );
  }

  function removeProgramBreakpoint(tabId: string, unit: DebugUnitKey, line: number) {
    void changeProgramBreakpoint(tabId, unit, line, 'delete');
  }

  function addDebugWatch(tabId: string, name: string) {
    patchTab(tabId, tab =>
      tab.debug
        ? {
            debug: {
              ...tab.debug,
              watches: [...new Set([...tab.debug.watches, name])],
            },
          }
        : {},
    );
  }

  function removeDebugWatch(tabId: string, name: string) {
    patchTab(tabId, tab =>
      tab.debug
        ? {
            debug: {
              ...tab.debug,
              watches: tab.debug.watches.filter(watch => watch !== name),
            },
          }
        : {},
    );
  }

  /** OER breakpoint (PRD-006/P2): só suspenso; o número é a identidade. */
  async function addDebugOer(tabId: string, raw: string): Promise<boolean> {
    const oer = parseOerNumber(raw);
    if (oer == null) {
      infoFor(tabId, 'Informe um número ORA positivo (ex.: 1403).');
      return false;
    }
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug?.debugId || tab.debug.status !== 'suspended') {
      infoFor(tabId, 'OER breakpoints só estão disponíveis com o debug suspenso.');
      return false;
    }
    try {
      const res: any = await api().debugOerBreakpoints({
        debugId: tab.debug.debugId,
        op: 'add',
        oer,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return false;
        infoFor(tabId, `OER breakpoint não adicionado: ${res.message}`);
        return false;
      }
      const oers = Array.isArray(res?.oers) ? res.oers : tab.debug.oerBreakpoints;
      patchTab(tabId, current =>
        current.debug ? { debug: { ...current.debug, oerBreakpoints: oers } } : {},
      );
      if (res?.message) infoFor(tabId, `OER breakpoint: ${res.message}`);
      return oers.includes(oer);
    } catch (e: any) {
      infoFor(tabId, `OER breakpoint não adicionado: ${ipcMessage(e)}`);
      return false;
    }
  }

  async function removeDebugOer(tabId: string, oer: number): Promise<void> {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug?.debugId || tab.debug.status !== 'suspended') {
      infoFor(tabId, 'OER breakpoints só estão disponíveis com o debug suspenso.');
      return;
    }
    try {
      const res: any = await api().debugOerBreakpoints({
        debugId: tab.debug.debugId,
        op: 'remove',
        oer,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return;
        infoFor(tabId, `OER breakpoint não removido: ${res.message}`);
        return;
      }
      const oers = Array.isArray(res?.oers) ? res.oers : [];
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: {
                ...current.debug,
                oerBreakpoints: oers,
                oerStop:
                  current.debug.oerStop?.oer === oer ? null : current.debug.oerStop,
              },
            }
          : {},
      );
      if (res?.message && res.message !== 'error_no_such_breakpt') {
        infoFor(tabId, `OER breakpoint: ${res.message}`);
      }
    } catch (e: any) {
      infoFor(tabId, `OER breakpoint não removido: ${ipcMessage(e)}`);
    }
  }

  async function clearDebugOer(tabId: string): Promise<void> {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug) return;
    for (const oer of [...tab.debug.oerBreakpoints]) {
      await removeDebugOer(tabId, oer);
    }
  }

  /** Clique na Pilha: navega para a unit/linha do frame; unit externa usa a
      mesma janela read-only do PRD-004. */
  function navigateDebugFrame(tabId: string, frame: DebugFrame) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug || frame.hidden || !frame.owner) return;
    const namespace = frame.namespace === 'PACKAGE BODY' || frame.entrypoint ? 2 : 1;
    if (frame.owner === tab.program.owner && frame.name === tab.program.name) {
      patchTab(tabId, current => {
        if (!current.program) return {};
        const bodyIdx = current.program.units.findIndex(
          unit => unit.type === 'PACKAGE BODY' && unit.enabled,
        );
        return {
          ...(namespace === 2 && bodyIdx > 0
            ? { program: { ...current.program, unitIdx: bodyIdx } }
            : {}),
          debug: current.debug
            ? {
                ...current.debug,
                currentFrame: frame.index,
                current: {
                  owner: frame.owner,
                  unit: frame.name,
                  namespace,
                  entrypoint: frame.entrypoint,
                  line: frame.line,
                },
              }
            : current.debug,
        };
      });
      return;
    }
    void openExternalUnit(tabId, {
      owner: frame.owner,
      unit: frame.name,
      namespace,
      line: frame.line,
    });
  }

  /** Carrega os parâmetros do alvo e abre o diálogo de Start (FR-3/FR-4).
      Para PACKAGE o diálogo também escolhe o subprograma/overload (P10): o
      usuário pode iniciar o debug sem procurar o nome na sidebar. */
  async function openDebugParams(tabId: string) {
    /* Espera a pré-compilação silenciosa do entry: o diálogo precisa listar os
       subprogramas/parâmetros do objeto já compilado com debug info. */
    const pending = debugPrecompileRef.current[tabId];
    if (pending) await pending.catch(() => false);
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return;
    const type = debugEntryType(tab.program.type) ?? tab.program.type;
    if (type !== 'PROCEDURE' && type !== 'FUNCTION' && type !== 'PACKAGE') return;
    if (
      tab.session.user &&
      tab.program.owner.toUpperCase() !== tab.session.user.toUpperCase()
    ) {
      infoFor(
        tabId,
        `Debug v1 só no próprio schema (${tab.session.user}); ${tab.program.owner}.${tab.program.name} é externo.`,
      );
      return;
    }
    const base = {
      tabId,
      owner: tab.program.owner,
      name: tab.program.name,
      type,
    };
    setDebugDialog({
      ...base,
      subprogram: null,
      subprograms: [],
      showSubprogramPicker: false,
      overload: null,
      parameters: [],
      overloads: [],
      loading: true,
      error: null,
    });
    try {
      if (type === 'PACKAGE') {
        const program = tab.program;
        /* Lista pública do package (ALL_PROCEDURES + ALL_ARGUMENTS). A lista é
           enriquecimento do seletor: se o dicionário falhar e já houver uma
           seleção na aba, ainda é possível carregar os parâmetros dela. */
        let subprograms: DebugSubprogramDescriptor[] = [];
        let listError: string | null = null;
        try {
          const listRes: DebugParamsResult = await withUiTimeout(
            api().debugParams({
              connectionId: tab.connectionId,
              sessionId: tab.id,
              owner: base.owner,
              name: base.name,
              type,
            }),
            30000,
          );
          if (listRes.ok === false) {
            listError = listRes.message;
          } else if (listRes.kind !== 'subprograms') {
            listError = 'O dicionário não devolveu os subprogramas do package.';
          } else {
            subprograms = listRes.subprograms ?? [];
          }
        } catch (e: any) {
          listError = ipcMessage(e);
        }

        const sameName = (a: string | null | undefined, b: string | null | undefined) =>
          Boolean(a && b && String(a).toUpperCase() === String(b).toUpperCase());
        const currentUnit = program.units[program.unitIdx];
        const atCursor = debugSubprogramAtLine(
          currentUnit?.text ?? '',
          programCursorLineRef.current,
        );
        const selectedSubprogram = tab.debug.subprogram;
        const selectedOverload = tab.debug.overload;
        let chosen: DebugSubprogramDescriptor | undefined = selectedSubprogram
          ? subprograms.find(
              item =>
                sameName(item.name, selectedSubprogram) &&
                (selectedOverload == null || item.overload === selectedOverload),
            ) ?? subprograms.find(item => sameName(item.name, selectedSubprogram))
          : undefined;
        if (!chosen && !subprograms.length && selectedSubprogram && listError) {
          /* Lista indisponível, mas a seleção da sidebar ainda identifica o alvo. */
          chosen = {
            name: selectedSubprogram,
            subprogramId: null,
            overload: selectedOverload,
          };
        }

        /* Breakpoint marcado no corpo vence o cursor: clicar no gutter não move
           o cursor do editor e o usuário espera depurar o subprograma onde
           marcou a parada. Overloads são desambiguados pela ordem no fonte. */
        let breakpointPrivate: string | null = null;
        if (!chosen) {
          const sourceForUnit = (unit: DebugUnitKey): string => {
            if (unit === 'body') {
              return (
                program.units.find(
                  item => item.type === 'PACKAGE BODY' && item.enabled,
                )?.text ?? ''
              );
            }
            if (unit === 'main') return program.units[0]?.text ?? '';
            return program.units.find(item => item.type === 'PACKAGE')?.text ?? '';
          };
          const inferred = debugSubprogramForBreakpoints(
            subprograms,
            tab.debug.breakpoints,
            sourceForUnit,
          );
          if (inferred.subprogram) chosen = inferred.subprogram;
          breakpointPrivate = inferred.privateName;
        }

        if (!chosen && atCursor) {
          chosen = subprograms.find(item => sameName(item.name, atCursor));
        }
        if (!chosen && subprograms.length === 1) chosen = subprograms[0];

        if (!chosen && subprograms.length) {
          if (breakpointPrivate) {
            infoFor(
              tabId,
              `O breakpoint está em ${breakpointPrivate}, que não é público no package; escolha um ponto de entrada público que o chame.`,
            );
          } else if (atCursor) {
            const isPublic = subprograms.some(item => sameName(item.name, atCursor));
            if (!isPublic) {
              infoFor(
                tabId,
                `${atCursor} é privado no package; escolha um ponto de entrada público e use um breakpoint no subprograma privado.`,
              );
            }
          }
        }

        if (!chosen) {
          if (!subprograms.length) {
            setDebugDialog(null);
            failFor(
              tabId,
              'Falha ao carregar subprogramas do debug',
              new Error(
                listError ??
                  'Nenhum subprograma público encontrado no package; compile-o e verifique ALL_PROCEDURES.',
              ),
            );
            return;
          }
          /* Sem seleção/contexto: o próprio diálogo pede o subprograma. */
          selectDebugSubprogram(tabId, null, null);
          setDebugDialog({
            ...base,
            subprogram: null,
            subprograms,
            showSubprogramPicker: true,
            overload: null,
            parameters: [],
            overloads: [],
            loading: false,
            error: null,
          });
          return;
        }

        const res: DebugParamsResult = await withUiTimeout(
          api().debugParams({
            connectionId: tab.connectionId,
            sessionId: tab.id,
            owner: base.owner,
            name: base.name,
            type,
            subprogram: chosen.name,
            overload: chosen.overload,
          }),
          30000,
        );
        if (res.ok === false) {
          setDebugDialog(null);
          failFor(tabId, 'Falha ao carregar parâmetros do debug', new Error(res.message));
          return;
        }
        if (res.kind !== 'parameters') {
          setDebugDialog(null);
          failFor(
            tabId,
            'Falha ao carregar parâmetros do debug',
            new Error('O dicionário não devolveu os parâmetros do subprograma.'),
          );
          return;
        }
        const effectiveOverload =
          chosen.overload ?? res.overloads?.[0]?.overload ?? null;
        selectDebugSubprogram(tabId, chosen.name, effectiveOverload);
        setDebugDialog({
          ...base,
          subprogram: chosen.name,
          subprograms,
          showSubprogramPicker: false,
          overload: effectiveOverload,
          parameters: res.parameters ?? [],
          overloads: res.overloads ?? [],
          returnType: res.returnType,
          loading: false,
          error: null,
        });
        return;
      }

      const res: DebugParamsResult = await withUiTimeout(
        api().debugParams({
          connectionId: tab.connectionId,
          sessionId: tab.id,
          owner: base.owner,
          name: base.name,
          type,
          subprogram: null,
          overload: null,
        }),
        30000,
      );
      if (res.ok === false) {
        setDebugDialog(null);
        failFor(tabId, 'Falha ao carregar parâmetros do debug', new Error(res.message));
        return;
      }
      if (res.kind !== 'parameters') {
        setDebugDialog(null);
        failFor(
          tabId,
          'Falha ao carregar parâmetros do debug',
          new Error('O dicionário não devolveu os parâmetros do alvo.'),
        );
        return;
      }
      setDebugDialog({
        ...base,
        subprogram: null,
        subprograms: [],
        showSubprogramPicker: false,
        overload: res.overloads?.[0]?.overload ?? null,
        parameters: res.parameters ?? [],
        overloads: res.overloads ?? [],
        returnType: res.returnType,
        loading: false,
        error: null,
      });
    } catch (e: any) {
      setDebugDialog(null);
      failFor(tabId, 'Falha ao carregar parâmetros do debug', e);
    }
  }

  /** Troca o overload no diálogo sem fechar/reabrir a janela (FR-4). */
  /** Troca subprograma/overload no diálogo sem fechar/reabrir (FR-4/P10). */
  async function reloadDebugDialogSelection(
    subprogram: string | null,
    overload: string | null,
  ) {
    const dialog = debugDialog;
    if (!dialog) return;
    const tab = tabsRef.current.find(item => item.id === dialog.tabId);
    patchTab(dialog.tabId, current =>
      current.debug ? { debug: { ...current.debug, subprogram, overload } } : {},
    );
    setDebugDialog(current =>
      current ? { ...current, subprogram, overload, loading: true, error: null } : current,
    );
    try {
      const res: DebugParamsResult = await withUiTimeout(
        api().debugParams({
          connectionId: tab?.connectionId,
          sessionId: dialog.tabId,
          owner: dialog.owner,
          name: dialog.name,
          type: dialog.type,
          subprogram,
          overload,
        }),
        30000,
      );
      if (res.ok === false) {
        setDebugDialog(current =>
          current ? { ...current, loading: false, error: res.message } : current,
        );
        return;
      }
      if (res.kind !== 'parameters') {
        setDebugDialog(current =>
          current
            ? {
                ...current,
                loading: false,
                error: 'O dicionário não devolveu os parâmetros do subprograma.',
              }
            : current,
        );
        return;
      }
      const effectiveOverload = overload ?? res.overloads?.[0]?.overload ?? null;
      setDebugDialog(current =>
        current
          ? {
              ...current,
              subprogram,
              overload: effectiveOverload,
              parameters: res.parameters ?? [],
              overloads: res.overloads ?? [],
              returnType: res.returnType,
              loading: false,
              error: null,
            }
          : current,
      );
      patchTab(dialog.tabId, current =>
        current.debug
          ? { debug: { ...current.debug, subprogram, overload: effectiveOverload } }
          : {},
      );
    } catch (e: any) {
      setDebugDialog(current =>
        current ? { ...current, loading: false, error: ipcMessage(e) } : current,
      );
    }
  }

  function reloadDebugDialogOverload(overload: string | null) {
    void reloadDebugDialogSelection(debugDialog?.subprogram ?? null, overload);
  }

  function reloadDebugDialogSubprogram(subprogram: string, overload: string | null) {
    void reloadDebugDialogSelection(subprogram, overload);
  }

  /** Compilação silenciosa antes de abrir as sessões (FR-1/FR-2). */
  async function prepareDebug(
    tabId: string,
    opts: { quiet?: boolean; skipDependencies?: boolean } = {},
  ): Promise<boolean> {
    /* Compilação/debug usam o documento: aplica a última tecla no throttle. */
    flushProgramCommit();
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return false;
    const program = tab.program;

    if (!opts.skipDependencies) {
      /* Step Into só entra em unit compilada com debug info. Compila as
         dependências do alvo ANTES do alvo, para o DDL delas não invalidar a
         compilação debug que o Start acabou de fazer (PRD-007). Cache curto:
         F9 repetido no mesmo alvo não refaz o DDL de até 20 objetos. */
      const depsKey = `${tab.id}|${program.owner}.${program.name}.${program.type}`;
      const cached = debugDepsCacheRef.current[tabId];
      if (cached && cached.key === depsKey && Date.now() - cached.at < 60_000) {
        /* cache hit: segue para a compilação do alvo */
      } else {
      if (!opts.quiet) {
        patchTab(tabId, {
          status: { tone: 'neutral', text: 'Compilando dependências com debug info…' },
        });
      }
      try {
        const deps: any = await api().debugCompileDependencies({
          sessionId: tab.id,
          owner: program.owner,
          name: program.name,
          type: program.type,
        });
        debugDepsCacheRef.current[tabId] = { key: depsKey, at: Date.now() };
        const failed = Array.isArray(deps?.failed) ? deps.failed : [];
        if (failed.length) {
          const names = failed
            .map((item: any) => {
              const dep = item?.dependency ?? {};
              return `${dep.owner ?? '?'}.${dep.name ?? '?'}`;
            })
            .join(', ');
          const message = `${failed.length} dependência(s) sem debug info (${names}); Step Into pode não entrar nelas.`;
          debugDependencyWarningRef.current[tabId] = message;
          console.warn(`[debug] ${message}`);
        } else {
          delete debugDependencyWarningRef.current[tabId];
          if (deps?.ok === false) {
            console.warn(
              `[debug] dependências com debug info: ${deps.message ?? deps.code ?? 'falha'}`,
            );
          }
        }
      } catch (error: any) {
        /* Best-effort: dicionário/DDL de dependência indisponível não impede o
           debug do alvo; o Step Into pode apenas não entrar nelas. */
        console.warn(`[debug] dependências com debug info: ${error?.message ?? error}`);
      }
      }
    }

    if (programHasDirtyUnits(program)) {
      if (!opts.quiet) {
        patchTab(tabId, {
          status: { tone: 'neutral', text: 'Compilando o buffer com debug info…' },
        });
      }
      const ok = await compileProgram(tabId, { forDebug: true });
      if (!ok) {
        patchTab(tabId, current =>
          current.debug ? { debug: { ...current.debug, status: 'error' } } : {},
        );
        return false;
      }
      /* Compilou: ainda consulta o Probe para habilitar OER só com >= 2.4. */
      try {
        const pre: any = await api().debugPreflight({
          connectionId: tab.connectionId,
          sessionId: tab.id,
          owner: program.owner,
          name: program.name,
          type: program.type,
        });
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  probeVersion: pre?.probe?.version ?? null,
                },
              }
            : {},
        );
      } catch {
        /* best-effort: OER fica desabilitado se a versão não for conhecida */
      }
      return true;
    }

    const pre: any = await api().debugPreflight({
      connectionId: tab.connectionId,
      sessionId: tab.id,
      owner: program.owner,
      name: program.name,
      type: program.type,
    });
    if (pre?.ok === false) {
      const message = String(pre.message ?? 'Pré-voo do debug falhou.');
      const code = pre.code ? `[${pre.code}] ` : '';
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: { ...current.debug, status: 'error' },
              lastError: `${code}${message}`,
              status: { tone: 'danger', text: `Debug não iniciado: ${code}${message}` },
            }
          : {},
      );
      return false;
    }
    /* OER (PRD-006/A): guarda a versão do Probe para habilitar/desabilitar o
       menu com hint quando < 2.4. */
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              probeVersion: pre?.probe?.version ?? null,
            },
          }
        : {},
    );
    /* Só pula a compilação quando debug info E otimização estão no ponto. */
    if (pre?.debugInfo === 'yes' && pre?.optimizeLevel === 1) return true;

    /* Buffer limpo sem debug info: recompila por tipo na própria sessão do
       Program Window (sem senha/conexão transitória). */
    const types = program.units
      .filter(
        unit =>
          unit.enabled &&
          ['PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY'].includes(unit.type),
      )
      .map(unit => unit.type);
    /* O body é quem carrega o debug info dos subprogramas; compilar só o body
       evita o falso negativo do PACKAGE e não invalida o corpo recompilando a
       spec depois. */
    const orderedTypes = types.includes('PACKAGE BODY') ? ['PACKAGE BODY'] : types;
    for (const type of orderedTypes) {
      const res: any = await api().debugCompileForDebug({
        connectionId: tab.connectionId,
        sessionId: tab.id,
        owner: program.owner,
        name: program.name,
        type,
      });
      const debugInfo = res?.debugInfo;
      const debugInfoOk =
        !debugInfo ||
        String(debugInfo.plsqlDebug ?? '').toUpperCase() === 'UNKNOWN' ||
        (String(debugInfo.plsqlDebug ?? '').toUpperCase() === 'TRUE' &&
          Number(debugInfo.optimizeLevel) === 1);
      if (res?.ok === false || !debugInfoOk) {
        const code = res?.code ? `[${res.code}] ` : '';
        const message =
          res?.ok === false
            ? `${code}${String(res?.error ?? 'Falha ao compilar com debug info.')}`
            : `${code}${program.owner}.${program.name} (${type}) não ficou com PLSQL_DEBUG=TRUE e PLSQL_OPTIMIZE_LEVEL=1.`;
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: { ...current.debug, status: 'error' },
                lastError: message,
                status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
              }
            : {},
        );
        return false;
      }
    }
    return true;
  }

  /** Pré-compilação silenciosa ao entrar no modo debug (sem modal).
      O Start também compila; aqui antecipamos o trabalho para o diálogo de
      parâmetros e os breakpoints já enxergarem o objeto com debug info. Buffer
      sujo é compilado com CREATE OR REPLACE (a intenção do usuário ao clicar em
      Debug); dependências ficam para o Start, que é best-effort. */
  function precompileDebugAtEntry(tabId: string): Promise<boolean> {
    const existing = debugPrecompileRef.current[tabId];
    if (existing) return existing;
    const tab = tabsRef.current.find(item => item.id === tabId);
    const type = tab?.program ? debugEntryType(tab.program.type) ?? tab.program.type : '';
    const supported = type === 'PROCEDURE' || type === 'FUNCTION' || type === 'PACKAGE';
    if (!tab?.program || !tab.debug || tab.debug.status !== 'idle' || !supported) {
      const done = Promise.resolve(false);
      debugPrecompileRef.current[tabId] = done;
      return done;
    }
    if (
      tab.session.user &&
      tab.program.owner.toUpperCase() !== tab.session.user.toUpperCase()
    ) {
      const done = Promise.resolve(false);
      debugPrecompileRef.current[tabId] = done;
      return done;
    }
    const promise = prepareDebug(tabId, { quiet: true, skipDependencies: true }).catch(
      (error: any) => {
        console.warn(
          `[debug] pré-compilação silenciosa de ${tab.program?.owner}.${tab.program?.name}: ${
            error?.message ?? error
          }`,
        );
        return false;
      },
    );
    debugPrecompileRef.current[tabId] = promise;
    return promise;
  }

  /** Aplica o retorno de SYNCHRONIZE/CONTINUE na aba (linha e estado). */
  async function openExternalUnit(tabId: string, stop: DebugExternalTarget) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug?.debugId) return;
    try {
      const res: any = await api().debugSourceUnit({
        debugId: tab.debug.debugId,
        owner: stop.owner,
        name: stop.unit,
        namespace: stop.namespace,
        line: stop.line,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return;
        infoFor(tabId, String(res.message ?? 'Fonte externa indisponível.'));
        return;
      }
      setDebugExternal({
        tabId,
        owner: res.owner,
        name: res.name,
        type: res.type,
        source: res.source,
        line: res.line ?? stop.line,
        originLabel: `${tab.program?.owner}.${tab.program?.name}`,
      });
    } catch (e: any) {
      infoFor(tabId, `Fonte externa indisponível: ${ipcMessage(e)}`);
    }
  }

  /** Queda de comunicação: o main já fez teardown. Se o close não confirmou,
      mantém o debugId em `closing` para o retry do Stop (PRD-006/FR-6). */
  function handleDebugFatal(tabId: string, res: any): boolean {
    if (res?.code !== 'E_DEBUG_COMMUNICATION') return false;
    const message = String(res.message ?? 'A conexão caiu durante o debug.');
    const closing = Boolean(res.debugId);
    setDebugExternal(null);
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              status: closing ? 'closing' : 'ended',
              debugId: closing ? String(res.debugId) : null,
              current: null,
              oerStop: null,
              stopSeq: current.debug.stopSeq + 1,
            },
            lastError: message,
            status: { tone: 'danger', text: message },
          }
        : {},
    );
    return true;
  }

  function applyDebugStop(tabId: string, stop: DebugStopPayload) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const doc = tab?.program;
    const disposition = classifyDebugStop(stop, doc ?? null);
    const ended = disposition === 'ended';
    const exception = stop.exception;
    const exceptionLabel = debugExceptionLabel(stop.exception);
    /* reason 26 é OER explícito; reason_handler (16) + OER registrado também
       mostra o banner OER. reason_exception (11) usa o banner de exceção com
       ORA-<oer> (PRD-006/Riscos). */
    const registeredOer =
      Number(stop.reason) === 16 &&
      stop.oer != null &&
      tab?.debug?.oerBreakpoints.includes(Number(stop.oer))
        ? { oer: Number(stop.oer), label: debugOerLabel(Number(stop.oer)) }
        : null;
    const oerStop = debugOerStop(stop) ?? registeredOer;
    const appliedBreakpoints = stop.breakpoints ?? [];
    const mergeApplied = (breakpoints: DebugTabState['breakpoints']) =>
      breakpoints.map(breakpoint => {
        const applied = appliedBreakpoints.find(
          item =>
            item.owner === breakpoint.program.owner &&
            item.name === breakpoint.program.name &&
            item.line === breakpoint.line,
        );
        return applied
          ? {
              ...breakpoint,
              breakpoint: applied.breakpoint ?? breakpoint.breakpoint,
              verified: Boolean(applied.verified),
              pending: Boolean(applied.pending),
              ...(applied.executable !== undefined
                ? { executable: applied.executable ?? null }
                : {}),
            }
          : breakpoint;
      });

    if (ended) setDebugExternal(null);

    /* "Ignorar código externo" (PRD-006/FR-2): o main atravessa os stops
       externos; o aviso é único por sessão. O laço de 20 para e avisa. */
    if (stop.skippedExternal && !tab?.debug?.externalWarned) {
      patchTab(tabId, current =>
        current.debug ? { debug: { ...current.debug, externalWarned: true } } : {},
      );
      infoFor(
        tabId,
        `Código externo em ${stop.skippedExternal.owner}${
          stop.skippedExternal.unit ? `.${stop.skippedExternal.unit}` : ''
        } — ignorado; desligue "Ignorar código externo" para entrar (P3).`,
      );
    }
    if (stop.skipLimit) {
      infoFor(
        tabId,
        'O debug passou por 20 stops de código externo e parou para evitar um laço; verifique o fluxo ou desligue "Ignorar código externo".',
      );
    }

    /* Entry stop: o Probe ainda não tem program_info/linha. Não é código
       externo; abre o painel com os parâmetros do diálogo e aguarda o primeiro
       passo/Continue (PRD-005 FR-3). */
    if (disposition === 'entry') {
      setDebugExternal(null);
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: {
                ...current.debug,
                status: 'suspended',
                current: null,
                stopSeq: current.debug.stopSeq + 1,
                currentFrame: 0,
                returnValue: stop.returnValue,
                outValues: stop.outValues,
                breakpoints: mergeApplied(current.debug.breakpoints),
                oerStop,
                limitActive: [],
                exception: exceptionLabel ?? stop.targetError ?? null,
              },
              status: {
                tone: 'neutral',
                text: 'Debug pausado no entry — use Continuar/Step para chegar à primeira linha.',
              },
            }
          : {},
      );
      return;
    }

    /* Stop em owner externo com "Ignorar código externo" desligado: para e
       abre a unit externa read-only, como qualquer unit fora do alvo. */
    const externalUnit =
      disposition === 'external-unit' || disposition === 'external-owner';
    patchTab(tabId, current => {
      if (!current.debug) return {};
      /* Stop no Corpo do package: troca a sub-aba para a unit executada. */
      const bodyIdx =
        !ended && stop.namespace === 2 && current.program
          ? current.program.units.findIndex(
              unit => unit.type === 'PACKAGE BODY' && unit.enabled,
            )
          : -1;
      return {
        ...(bodyIdx > 0 && current.program
          ? { program: { ...current.program, unitIdx: bodyIdx } }
          : {}),
        debug: {
          ...current.debug,
          status: ended ? 'ended' : 'suspended',
          debugId: ended ? null : current.debug.debugId,
          current:
            ended || externalUnit || stop.line == null
              ? null
              : {
                  owner: stop.owner,
                  unit: stop.unit,
                  namespace: stop.namespace,
                  entrypoint: stop.entrypoint ?? null,
                  line: Number(stop.line),
                },
          stopSeq: current.debug.stopSeq + 1,
          currentFrame: 0,
          returnValue: stop.returnValue,
          outValues: stop.outValues,
          breakpoints: mergeApplied(current.debug.breakpoints),
          oerStop,
          limitActive: [],
          exception: exceptionLabel ?? stop.targetError ?? null,
        },
        status: ended
          ? {
              tone: exception || stop.targetError ? 'danger' : 'neutral',
              text: exception
                ? `Debug finalizado com exceção: ${exceptionLabel ?? 'exceção'}.`
                : stop.targetError
                  ? `Debug finalizado com erro do alvo: ${stop.targetError}`
                  : `Debug finalizado: ${stop.owner}.${stop.unit}.${
                      stop.returnValue !== undefined
                        ? ` Retorno: ${formatDebugReturn(stop.returnValue)}.`
                        : ''
                    }`,
            }
          : {
              tone: oerStop || exception ? 'danger' : 'neutral',
              text: oerStop
                ? `Parada em OER breakpoint: ${oerStop.label} em ${stop.owner}.${stop.unit}:${stop.line}.`
                : exception
                  ? `Exceção ${exceptionLabel ?? 'Oracle'} em ${stop.owner}.${stop.unit}:${stop.line}.`
                  : externalUnit
                    ? `Debug pausado em unit externa ${stop.owner}.${stop.unit}:${stop.line}.`
                    : `Debug pausado em ${stop.owner}.${stop.unit}:${stop.line}.`,
            },
      };
    });

    if (!ended) {
      if (externalUnit) void openExternalUnit(tabId, stop);
      else setDebugExternal(null);
    }
  }

  /** Start real: compila, abre alvo/supervisora e aplica o primeiro stop. */
  async function runDebugStart(
    request: DebugStartRequest,
    values: DebugStartValue[],
    password?: string,
  ) {
    const tab = tabsRef.current.find(item => item.id === request.tabId);
    if (!tab?.program || !tab.debug) return;
    if (tab.debug.status === 'starting' || tab.debug.status === 'running') return;

    const gen = (debugStartSeqRef.current[request.tabId] ?? 0) + 1;
    debugStartSeqRef.current[request.tabId] = gen;
    const opGen = (debugOpSeqRef.current[request.tabId] ?? 0) + 1;
    debugOpSeqRef.current[request.tabId] = opGen;

    patchTab(request.tabId, {
      debug: { ...tab.debug, status: 'starting', debugId: null, current: null },
      lastError: null,
      status: {
        tone: 'neutral',
        text: `Preparando debug de ${request.owner}.${request.name}…`,
      },
    });

    /* A pré-compilação do entry pode estar em voo; termina antes de repetir o
       prepareDebug do Start (que só recompila se ainda faltar debug info). */
    const pendingPrecompile = debugPrecompileRef.current[request.tabId];
    if (pendingPrecompile) await pendingPrecompile.catch(() => false);

    try {
      const prepared = await prepareDebug(request.tabId, {
        skipDependencies: !compileDebugDeps,
      });
      if (debugStartSeqRef.current[request.tabId] !== gen) return;
      if (!prepared) return;

      const res: any = await api().debugStart({
        tabId: request.tabId,
        connectionId: request.connectionId,
        password,
        owner: request.owner,
        name: request.name,
        type: request.type,
        subprogram: request.subprogram,
        returnType: request.returnType,
        values,
        breakpoints: request.breakpoints,
        oerBreakpoints: request.oerBreakpoints,
      });
      if (
        debugStartSeqRef.current[request.tabId] !== gen ||
        debugOpSeqRef.current[request.tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === request.tabId)
      ) {
        /* A aba foi fechada/Stop durante o Start: o main já abriu as sessões;
           encerra imediatamente para não deixar debug órfão. */
        if (res?.ok && res.debugId) {
          await api().debugStop({ debugId: res.debugId, confirmTx: true }).catch(() => undefined);
        }
        return;
      }
      if (res?.ok === false) {
        if (res.code === 'E_DEBUG_NO_CONNECTION' && !password) {
          patchTab(request.tabId, current =>
            current.debug ? { debug: { ...current.debug, status: 'idle' } } : {},
          );
          setPwError(null);
          setPwPrompt({
            id: request.connectionId,
            debugStart: { request, values },
          });
          infoFor(request.tabId, 'Informe a senha para abrir as sessões do debug.');
          return;
        }
        const message = String(res.message ?? 'falha desconhecida');
        if (res.code === 'E_DEBUG_LIMIT' && Array.isArray(res.active)) {
          patchTab(request.tabId, current =>
            current.debug
              ? {
                  debug: {
                    ...current.debug,
                    status: 'error',
                    limitActive: res.active.map((item: any) => ({
                      debugId: String(item.debugId),
                      tabId: String(item.tabId),
                      label: String(item.label ?? item.tabId),
                    })),
                  },
                  lastError: message,
                  status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
                }
              : {},
          );
          return;
        }
        patchTab(request.tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  /* Close não confirmado no teardown de falha: mantém o id
                     para o Stop/retry em `closing`. */
                  status: res.debugId ? 'closing' : 'error',
                  debugId: res.debugId ? String(res.debugId) : null,
                },
                lastError: message,
                status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
              }
            : {},
        );
        return;
      }

      patchTab(request.tabId, current =>
        current.debug
          ? {
              debug: {
                ...current.debug,
                debugId: res.debugId,
                status: 'suspended',
                externalWarned: false,
                limitActive: [],
                oerBreakpoints: Array.isArray(res.oerBreakpoints)
                  ? res.oerBreakpoints
                  : current.debug.oerBreakpoints,
              },
            }
          : {},
      );
      /* Breakpoints criados/removidos enquanto o Start compilava: o snapshot
         foi tirado no diálogo; sincroniza a diferença agora. */
      await new Promise(resolve => window.setTimeout(resolve, 0));
      const latest = tabsRef.current.find(item => item.id === request.tabId);
      const bpKey = (bp: { owner: string; namespace: number; name: string; line: number }) =>
        `${bp.owner}|${bp.namespace}|${bp.name}|${bp.line}`;
      const sent = new Set(request.breakpoints.map(bpKey));
      const currentBps = latest?.debug?.breakpoints ?? [];
      const currentKeys = new Set(
        currentBps.map(bp => bpKey({ ...bp.program, line: bp.line })),
      );
      for (const bp of currentBps) {
        const key = bpKey({ ...bp.program, line: bp.line });
        if (sent.has(key)) continue;
        await api()
          .debugBreakpoints({
            debugId: res.debugId,
            op: 'set',
            program: bp.program,
            line: bp.line,
          })
          .catch(() => undefined);
      }
      for (const bp of request.breakpoints) {
        if (currentKeys.has(bpKey(bp))) continue;
        await api()
          .debugBreakpoints({
            debugId: res.debugId,
            op: 'delete',
            program: { namespace: bp.namespace, name: bp.name, owner: bp.owner },
            line: bp.line,
          })
          .catch(() => undefined);
      }
      if (
        debugOpSeqRef.current[request.tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === request.tabId)
      ) {
        await api().debugStop({ debugId: res.debugId, confirmTx: true }).catch(() => undefined);
        return;
      }
      if (res.stop) applyDebugStop(request.tabId, res.stop as DebugStopPayload);
      const dependencyWarning = debugDependencyWarningRef.current[request.tabId];
      if (dependencyWarning) {
        delete debugDependencyWarningRef.current[request.tabId];
        patchTab(request.tabId, current =>
          current.debug
            ? { status: { tone: 'warn', text: dependencyWarning } }
            : {},
        );
      }
    } catch (e: any) {
      if (
        debugStartSeqRef.current[request.tabId] !== gen ||
        !tabsRef.current.some(item => item.id === request.tabId)
      ) {
        return;
      }
      const message = ipcMessage(e);
      patchTab(request.tabId, current =>
        current.debug
          ? {
              debug: { ...current.debug, status: 'error' },
              lastError: message,
              status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
            }
          : {},
      );
    }
  }

  /** Fecha o diálogo e dispara o Start com os valores validados. */
  function startDebugFromDialog(values: DebugStartValue[]) {
    const dialog = debugDialog;
    if (!dialog) return;
    const tab = tabsRef.current.find(item => item.id === dialog.tabId);
    if (!tab?.debug) return;
    const request: DebugStartRequest = {
      tabId: dialog.tabId,
      connectionId: tab.connectionId,
      owner: dialog.owner,
      name: dialog.name,
      type: dialog.type,
      subprogram: dialog.subprogram,
      returnType: dialog.returnType ?? null,
      breakpoints: tab.debug.breakpoints.map(breakpoint => ({
        namespace: breakpoint.program.namespace,
        name: breakpoint.program.name,
        owner: breakpoint.program.owner,
        line: breakpoint.line,
      })),
      oerBreakpoints: [...tab.debug.oerBreakpoints],
    };
    patchTab(dialog.tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              parameters: dialog.parameters.map(parameter => ({
                name: parameter.name,
                dataType: parameter.dataType,
                mode: parameter.mode,
                supported: parameter.supported,
                ...(parameter.unsupportedReason
                  ? { unsupportedReason: parameter.unsupportedReason }
                  : {}),
              })),
              returnType: dialog.returnType ?? null,
              watches: [],
              returnValue: undefined,
              exception: null,
              stopSeq: 0,
              currentFrame: 0,
              initialValues: Object.fromEntries(
                values
                  .filter(value => value.hasValue !== false && value.value !== undefined)
                  .map(value => [value.name, value.value]),
              ),
            },
          }
        : {},
    );
    setDebugDialog(null);
    void runDebugStart(request, values);
  }

  /** Continue/Step com a sessão suspensa (FR-5/FR-7). */
  async function debugContinueProgram(
    tabId: string,
    command: 'continue' | 'stepOver' | 'stepInto' | 'stepOut',
  ) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debug = tab?.debug;
    if (!tab?.program || !debug?.debugId) {
      infoFor(tabId, 'Inicie o debug antes de continuar.');
      return;
    }
    if (debug.status !== 'suspended') {
      infoFor(tabId, 'O debug não está pausado.');
      return;
    }
    const opGen = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    debugOpSeqRef.current[tabId] = opGen;
    patchTab(tabId, {
      debug: { ...debug, status: 'running', current: null, oerStop: null },
      status: { tone: 'neutral', text: 'Executando…' },
    });
    try {
      const payload = {
        debugId: debug.debugId,
        breakOnException: debug.breakOnException,
        skipExternal,
      };
      const res: any =
        command === 'continue'
          ? await api().debugContinue(payload)
          : command === 'stepOver'
            ? await api().debugStepOver(payload)
            : command === 'stepInto'
              ? await api().debugStepInto(payload)
              : await api().debugStepOut(payload);
      /* Stop/Close/novo Start invalidou esta operação enquanto o CONTINUE
         estava em voo: a resposta não pode ressuscitar a aba. */
      if (
        debugOpSeqRef.current[tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === tabId)
      ) {
        return;
      }
      if (res?.ok === false) {
        const message = String(res.message ?? 'falha desconhecida');
        if (handleDebugFatal(tabId, res)) return;
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  status:
                    res.code === 'E_DEBUG_TIMEOUT' || res.code === 'E_DEBUG_CONTINUE'
                      ? 'running'
                      : 'suspended',
                },
                lastError: message,
                status: { tone: 'danger', text: message },
              }
            : {},
        );
        return;
      }
      applyDebugStop(tabId, res as DebugStopPayload);
    } catch (e: any) {
      if (
        debugOpSeqRef.current[tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === tabId)
      ) {
        return;
      }
      const message = ipcMessage(e);
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: { ...current.debug, status: 'error' },
              lastError: message,
              status: { tone: 'danger', text: message },
            }
          : {},
      );
    }
  }

  function finishDebugStop(tabId: string, res: any) {
    debugOpSeqRef.current[tabId] = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    setDebugExternal(null);
    patchTab(tabId, tab => {
      if (!tab.debug) return {};
      const ok = res?.ok !== false;
      return {
        debug: {
          ...tab.debug,
          /* Se o close não confirmou, mantém o debugId para retry do Stop
             (o main conserva a entrada em `closing`). */
          status: ok ? 'ended' : 'closing',
          debugId: ok ? null : tab.debug.debugId,
          current: null,
          stopSeq: tab.debug.stopSeq + 1,
          watches: [],
          exception: null,
        },
        status: ok
          ? { tone: 'neutral', text: String(res?.message ?? 'Debug finalizado.') }
          : {
              tone: 'danger',
              text: String(
                res?.message ??
                  'O encerramento não foi confirmado; use Stop para tentar novamente.',
              ),
            },
      };
    });
  }

  /** Stop conservador; TADDR aberto pede confirmação antes do teardown (B6). */
  async function debugStopProgram(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debugId = tab?.debug?.debugId;
    if (!tab?.debug) return;
    debugOpSeqRef.current[tabId] = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    if (!debugId) {
      if (tab.debug.status === 'starting') {
        /* Cancela a geração; o Start em voo encerra as sessões quando voltar. */
        debugStartSeqRef.current[tabId] =
          (debugStartSeqRef.current[tabId] ?? 0) + 1;
      }
      finishDebugStop(tabId, { ok: true });
      return;
    }
    const previousStatus = tab.debug.status;
    /* FR-7: a aba sai de running/suspended imediatamente; o teardown pode
       demorar (close com teto) e o retry fica disponível em `closing`. */
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: { ...current.debug, status: 'closing', oerStop: null },
            status: { tone: 'neutral', text: 'Encerrando debug…' },
          }
        : {},
    );
    try {
      const res: any = await api().debugStop({ debugId });
      if (res?.code === 'E_DEBUG_TX_OPEN') {
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: { ...current.debug, status: previousStatus },
                status: {
                  tone: 'warn',
                  text: 'Há alterações não commitadas no alvo — confirme o rollback.',
                },
              }
            : {},
        );
        setConfirm({
          kind: 'debug-tx-stop',
          tabId,
          message: String(res.message ?? 'Há alterações não commitadas no alvo.'),
        });
        return;
      }
      finishDebugStop(tabId, res);
    } catch (e: any) {
      finishDebugStop(tabId, { ok: false, message: ipcMessage(e) });
    }
  }

  /** Run to Cursor: breakpoint temporário + Continue + delete (PRD-004 D). */
  async function debugRunToCursor(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debug = tab?.debug;
    if (!tab?.program || !debug?.debugId || debug.status !== 'suspended') return;
    const unit = debugUnitForEditor(tab.program, tab.program.unitIdx);
    const program = unit ? breakpointProgramForUnit(tab.program, unit) : null;
    const line = programCursorLineRef.current;
    if (!program || !line) return;
    /* Se já existe breakpoint do usuário na linha, não cria/remove nada. */
    if (
      debug.breakpoints.some(
        breakpoint => breakpoint.unit === unit && breakpoint.line === line,
      )
    ) {
      await debugContinueProgram(tabId, 'continue');
      return;
    }
    try {
      const setRes: any = await api().debugBreakpoints({
        debugId: debug.debugId,
        op: 'set',
        program,
        line,
      });
      if (setRes?.ok === false || setRes?.breakpoint == null || !setRes?.verified) {
        if (setRes?.breakpoint != null) {
          await api()
            .debugBreakpoints({
              debugId: debug.debugId,
              op: 'delete',
              program,
              line,
              breakpoint: setRes.breakpoint,
            })
            .catch(() => undefined);
        }
        infoFor(
          tabId,
          String(setRes?.message ?? 'A linha não aceitou o breakpoint temporário.'),
        );
        return;
      }
      try {
        await debugContinueProgram(tabId, 'continue');
      } finally {
        const latest = tabsRef.current.find(item => item.id === tabId);
        const debugId = latest?.debug?.debugId;
        if (debugId) {
          await api()
            .debugBreakpoints({
              debugId,
              op: 'delete',
              program,
              line,
              breakpoint: setRes.breakpoint,
            })
            .catch(() => undefined);
        }
      }
    } catch (e: any) {
      infoFor(tabId, `Run to Cursor falhou: ${ipcMessage(e)}`);
    }
  }

  /** Confirmação do TADDR aberto: agora sim faz teardown/rollback. */
  async function confirmDebugStop(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debugId = tab?.debug?.debugId;
    if (!debugId) return;
    debugOpSeqRef.current[tabId] = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: { ...current.debug, status: 'closing', oerStop: null },
            status: { tone: 'neutral', text: 'Encerrando debug…' },
          }
        : {},
    );
    try {
      const res: any = await api().debugStop({ debugId, confirmTx: true });
      finishDebugStop(tabId, res);
    } catch (e: any) {
      finishDebugStop(tabId, { ok: false, message: ipcMessage(e) });
    }
  }

  /** Despacho único dos comandos de debug (toolbar, editor e janela). */
  function dispatchDebugCommand(tabId: string, command: DebugCommandId) {
    switch (command) {
      case 'debug.start':
        void openDebugParams(tabId);
        break;
      case 'debug.continue':
        void debugContinueProgram(tabId, 'continue');
        break;
      case 'debug.stepOver':
        void debugContinueProgram(tabId, 'stepOver');
        break;
      case 'debug.stepInto':
        void debugContinueProgram(tabId, 'stepInto');
        break;
      case 'debug.stepOut':
        void debugContinueProgram(tabId, 'stepOut');
        break;
      case 'debug.stop':
        void debugStopProgram(tabId);
        break;
      case 'debug.toggleBreakpoint':
        toggleProgramBreakpoint(tabId, programCursorLineRef.current);
        break;
    }
  }

  function toggleBreakOnException(tabId: string) {
    patchTab(tabId, tab =>
      tab.debug
        ? { debug: { ...tab.debug, breakOnException: !tab.debug.breakOnException } }
        : {},
    );
  }

  function toggleSkipExternal() {
    const next = !skipExternal;
    setSkipExternal(next);
    setPrefs({
      ...prefs,
      behavior: { ...prefs.behavior, debugSkipExternal: next },
    });
  }

  /** Iniciar/Continuar: F9 alterna pelo estado da sessão. */
  function debugStartProgram(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug) return;
    if (tab.debug.status === 'suspended') {
      void debugContinueProgram(tabId, 'continue');
      return;
    }
    if (
      tab.debug.status === 'running' ||
      tab.debug.status === 'starting' ||
      tab.debug.status === 'closing'
    ) {
      return;
    }
    void openDebugParams(tabId);
  }

  /* ------------------------ Auto-filtro (Explorer) ----------------------- */

  // O tipo consulta o banco a cada mudança: imediato quando vem de uma seleção
  // na lista (onSelect), com debounce quando vem de digitação. Sem conexão nada é
  // consultado — o campo segue aceitando padrões livremente.

  /* Seções sob demanda: clique/teclado na aba de um detalhe TABLE/VIEW/PACKAGE
     dispara só aquela consulta (Dados/DDL/Constraints/Índices/corpo). */
  /* --------------------------- Atalhos --------------------------------- */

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
