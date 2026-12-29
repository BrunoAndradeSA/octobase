/* Tipos compartilhados do App e das abas de sessão. Vivem fora do App.tsx
   para que store, Explorer, Results e hooks importem o contrato sem carregar
   o componente (G1). */

import type { Dispatch, SetStateAction } from 'react';
import type { ObjectRef } from '../types/objectRef';
import type { ProgramOrigin, CompileError, ProgramDoc } from '../services/programDocument';
import type { EditInfo } from '../../electron/editTypes';
import type { CommandWindowLine } from '../commandWindow/types';
import type { LobRef } from '../../electron/lobContent';
import type { DebugOutValue } from '../debug/programDebug';
import type { DebugStartValue } from '../debug/paramValues';
import type {
  ColorKey,
  FolderRecord,
  PrivilegeKey,
  PublicConnection,
  SaveDraft,
  StoreMeta,
} from '../connections/types';
import type { SqlFileRef } from '../editor/sqlDocument';
import type { EditJournal } from '../results/cellEdit';
import type { BottomTab, DetailTab, ObjectKind } from '../results/detailTypes';
import type { DiagramTabState, ViewJoinGraphSection } from '../diagram/types';
import type { CommandWindowState } from '../commandWindow/types';
import type { DebugTabState } from '../debug/programDebug';
import type { FkRef } from '../results/linkedQuery';
import type { StatementOutcome } from '../services/statementFeedback';
import type { SqlParameter } from '../services/sqlParameters';
import type { ExplainPlanData } from '../results/explainPlanModel';


/* ------------------------------- Tipos --------------------------------- */

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger';
export type Status = { tone: Tone; text: string };
/* Estado do Oracle Client thick (PRD-003), consultado no startup. */
export type OracleClientStatus =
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
export type Busy = null | 'run' | 'objects' | 'source' | 'detail';
export type Session = { user: string; db: string } | null;
/* Estado do job na categoria Jobs: scheduler (DBMS_SCHEDULER) ou legado
   (DBMS_JOB); enabled = TRUE/N; running = state RUNNING / this_date preenchido. */
export type JobInfo = {
  kind: 'scheduler' | 'legacy';
  enabled: boolean;
  running: boolean;
};
export type ObjectRow = ObjectRef & { invalid: boolean; lastDdl: string | null; job?: JobInfo };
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
export type ObjectActionJob =
  | 'compile'
  | 'drop'
  | 'job-enable'
  | 'job-disable'
  | 'job-run';
/** Sufixo de drop confirmado pelo usuário: ORA-2449 → `cascade constraints`
    (TABLE) e ORA-2303 → `force` (TYPE) — fluxo reativo com sufixo modernizado
    (decisão em docs/GUIDELINES.md). */
export type DropCascadeMode = 'constraints' | 'force';
/* Tipo e PK/FK da coluna (o main consulta o dicionário; type já vem com tamanho). */
export type ColumnInfo = {
  name: string;
  type: string;
  pk?: boolean;
  fk?: boolean;
  fkRef?: FkRef;
  nullable?: boolean;
};
export type TableSection = { columns: string[]; rows: any[]; error?: string };
export type TableData = TableSection & { columnInfo?: ColumnInfo[]; truncated?: boolean };
export type TableDdl = { text: string; error?: string };
/* Seções são opcionais porque cada tipo de objeto usa um subconjunto:
   TABLE (estrutura/dados/constraints/índices/script), VIEW (+ tabelas),
   SEQUENCE/INDEX (propriedades/script) e PACKAGE (cabeçalho/corpo). */
export type ObjectDetails = {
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
  /** Plano de execução visual (ação Explicar): presente só na aba do explain. */
  plan?: ExplainPlanData;
};
export type RunInfo = { ms: number; rows: number; affected: number };
/** Entrada do transcript da Command Window antes de receber id/sequência. */
export type CommandEntry = { tone: CommandWindowLine['tone']; text: string };
/* CLOB aberto no visualizador; `requestId` descarta respostas de um clique antigo. */
export type LobDialogState = {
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
export type DebugSubprogramDescriptor = {
  name: string;
  subprogramId: number | null;
  overload: string | null;
  parameters?: DebugParameterDescriptor[];
};
export type DebugParameterDescriptor = {
  name: string;
  dataType: string;
  mode: string;
  position: number;
  default: string | null;
  supported: boolean;
  unsupportedReason?: string;
};
export type DebugParamsResult =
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

export type DebugStopPayload = {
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

export type DebugStartRequest = {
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

export type DebugExternalTarget = {
  owner: string;
  unit: string;
  namespace: number | null;
  line: number | null;
};

export type DebugExternalState = {
  tabId: string;
  owner: string;
  name: string;
  type: string;
  source: string;
  line: number | null;
  originLabel: string;
};

export type DebugDialogState = {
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
export type DialogState = {
  mode: 'new' | 'edit';
  draft: SaveDraft;
  hasOpenSessions: boolean;
  hasStoredPassword: boolean;
  passwordNeedsReentry: boolean;
};
export type ConfirmState =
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
  | { kind: 'object-cascade'; o: ObjectRow; mode: DropCascadeMode; error: string | null }
  | { kind: 'job-disable'; o: ObjectRow }
  | { kind: 'job-run'; o: ObjectRow };

/* SQL inicial opcional para uma aba nova (linked query de FK). */
export type OpenConnectionOptions = {
  sql?: string;
  autoRun?: boolean;
  scope?: string;
  /** Abre a sessão própria do Diagram Window (DER) em vez de uma SQL Window. */
  mode?: 'diagram' | 'command';
};

/** Prompt de senha pendente (conexão, edição de fonte, job do Explorer ou debug). */
export type PwPromptState = {
  id: string;
  source?: SourceEditTarget;
  /** Ação de contexto do Explorer pendente de senha (sessão transitória do main). */
  job?: { job: ObjectActionJob; o: ObjectRow };
  /** Start do debug pendente de senha (as sessões alvo/supervisora são novas). */
  debugStart?: { request: DebugStartRequest; values: DebugStartValue[] };
  /** Aba nova com SQL inicial pendente de senha (linked query de FK). */
  open?: OpenConnectionOptions;
};

/** Modal de objetos inválidos (decisão local §2.6): captura aba/conexão ao abrir. */
export type InvalidDialogState = {
  sessionId: string;
  connectionId: string;
  connectionName: string;
  schema: string;
  privilege: PrivilegeKey | null;
};

/** Popup de contexto de um objeto do Explorer (Editar/Compilar/Dropar). */
export type ObjMenuState = {
  tabId: string;
  o: ObjectRow;
  x: number;
  y: number;
};

/** Assinatura do patch atômico de aba (TabStore). */
export type PatchTab = (
  id: string,
  patch: Partial<SessionTab> | ((tab: SessionTab) => Partial<SessionTab>),
) => void;

/** Prompt de parâmetros SQL de uma execução (motor único). */
export type SqlParamPromptState = {
  tabId: string;
  script: string;
  scope: string;
  lowerHead: boolean;
  parameters: SqlParameter[];
  initial: Record<string, string>;
  /** Ação que pediu os parâmetros; 'explain' substitui tudo como literal. */
  intent?: 'explain';
};

/** Popup de joins do DER aberto a partir de uma tabela. */
export type JoinPopupState = {
  tabId: string;
  owner: string;
  name: string;
};

/** Confirmação de commit/rollback pendente na UI. */
export type TxConfirmState = {
  action: 'commit' | 'rollback';
  tabId: string;
  label: string;
};

/** Cadastro salvo de conexões/pastas + metadados do keyring. */
export type ConnectionsStore = {
  connections: PublicConnection[];
  folders: FolderRecord[];
  meta: StoreMeta;
};

/* ---------------------- Deps compartilhadas (M4) -------------------------
   Contratos reutilizados pelos controladores/hooks injetados (G1); evitam
   repetir assinaturas de status, busy-conn, refs de aba e setters comuns. */
export type SetState<T> = Dispatch<SetStateAction<T>>;
export type Ref<T> = { current: T };

export type StatusDeps = {
  ok: (text: string) => void;
  info: (text: string) => void;
  fail: (prefix: string, e: any, tabId?: string | null) => void;
  okFor: (id: string, text: string) => void;
  infoFor: (id: string, text: string) => void;
  failFor: (id: string, prefix: string, e: any) => void;
};

export type BusyConnectionDeps = {
  beginBusyConn: (id: string) => number;
  endBusyConn: (op: number) => void;
};

export type TabRefs = {
  tabsRef: Ref<SessionTab[]>;
  activeTabIdRef: Ref<string | null>;
};

export type TabStoreSetters = {
  setTabs: (next: SessionTab[] | ((prev: SessionTab[]) => SessionTab[])) => void;
  setActiveTabId: (id: string | null) => void;
};

export type ConfirmSetters = {
  setConfirm: SetState<ConfirmState | null>;
  setConfirmBusy: SetState<boolean>;
};

export type PwSetters = {
  setPwPrompt: SetState<PwPromptState | null>;
  setPwError: SetState<string | null>;
};

export type GlobalStatusSetter = {
  setGlobalStatus: SetState<Status>;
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
