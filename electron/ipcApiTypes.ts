/* Payloads e respostas tipados do contrato IPC (G2).
 *
 * Vive em `electron/` porque o preload não pode importar `src/` (mudaria o
 * rootDir do build Electron). O renderer importa os mesmos tipos via
 * `src/types/octobaseApi.ts`. O `electron/ipcSchema.ts` continua sendo a guarda
 * runtime dos argumentos; aqui fica a proteção de compilação.
 *
 * Cobertura inicial (G2): resultados/execução/LOBs/edição, compilação/drop e
 * debugger PL/SQL. Canais fora desse recorte permanecem no contrato legado até
 * as próximas fases. */
import type { EditInfo, PostCellRequest, PostCellResult } from './editTypes';
import type { FkRef } from './fkMeta';
import type { LobKind, LobRef } from './lobContent';
import type { StatementOutcome } from './statement-outcome';
import type { ExportFormat, ResultExportSummary } from './result-export';
import type {
  DebugBacktraceResult,
  DebugBreakpointResult,
  DebugOerResult,
  DebugStartResult,
  DebugVariableResult,
  StopResult,
} from './debug/debugSession';
import type { ParamsPayload } from './debug/params';
import type { PreflightResult } from './debug/preflight';
import type {
  CompileForDebugResult,
  DependencyCompileResult,
  DebugCompileErrorRow,
} from './debug/compileForDebug';

/* ------------------------------ Resultados ------------------------------- */

export type ExecuteBindings = Record<string, unknown>;
export type SqlOutputBlock = { lines: string[]; capped: boolean };

export type ScriptColumnInfo = {
  name: string;
  type: string;
  pk?: boolean;
  fk?: boolean;
  fkRef?: FkRef;
  nullable?: boolean;
};

/** Statement devolvido pelo main em `oracle:executeScript` (sem campos de UI
 *  como `runAt`/`loadingMore`, adicionados pelo renderer). */
export type IpcScriptStatement = {
  sql: string;
  ok: boolean;
  edit?: EditInfo;
  rows?: Record<string, unknown>[];
  columns?: string[];
  columnInfo?: ScriptColumnInfo[];
  error?: string;
  rowsAffected?: number;
  outcome?: StatementOutcome;
  output?: SqlOutputBlock;
  cursorId?: string;
  pageSize?: number;
  fetched?: number;
  more?: boolean;
};

export type ExecuteScriptResult = {
  statements: IpcScriptStatement[];
  pendingTx: boolean;
  txClosed: boolean;
};

/** Linha estruturada da PLAN_TABLE (EXPLAIN PLAN) com aliases camelCase. */
export type ExplainPlanRow = {
  id: number;
  parentId: number | null;
  position: number;
  depth: number;
  operation: string;
  options: string | null;
  objectOwner: string | null;
  objectName: string | null;
  objectType: string | null;
  cost: number | null;
  cardinality: number | null;
  bytes: number | null;
  accessPredicates: string | null;
  filterPredicates: string | null;
  qblockName: string | null;
};

export type ExplainPlanResponse =
  | {
      ok: true;
      rows: ExplainPlanRow[];
      text: string | null;
      warnings: string[];
      pendingTx: boolean;
    }
  | { ok: false; code: string; message: string; pendingTx?: boolean };

export type ExecuteResult =
  | {
      ok?: true;
      rows: Record<string, unknown>[];
      columns: string[];
      rowsAffected: number;
      outcome: StatementOutcome;
      output?: SqlOutputBlock;
      pendingTx: boolean;
    }
  | {
      ok: false;
      error: string;
      output?: SqlOutputBlock;
      pendingTx: boolean;
    };

export type ResultPageResult = {
  rows: Record<string, unknown>[];
  fetched: number;
  more: boolean;
};

export type ExportProgressEvent = { token: string; rows: number; bytes: number };

export type ExportResultsRequest = {
  format: ExportFormat;
  columns: string[];
  rows?: Record<string, unknown>[];
  includeHeader?: boolean;
  token?: string;
  cursorId?: string;
  sessionId?: string;
};

export type ExportResultsResult =
  | { canceled: true }
  | ({
      canceled: false;
      format: ExportFormat;
      path: string;
      cursorConsumed: boolean;
    } & ResultExportSummary);

export type LobReadRequest = {
  sessionId?: string;
  token?: string;
  maxChars?: number;
};

export type LobPreviewRequest = {
  sessionId?: string;
  token?: string;
  maxBytes?: number;
};

export type LobSaveRequest = {
  sessionId?: string;
  token?: string;
  editId?: string;
  rowId?: string;
  column?: string;
  row?: number;
};

export type LobPreviewResult = {
  kind: LobKind;
  text: string;
  mime: string;
  size: number;
  truncated: boolean;
};

export type LobBlobPreviewResult = {
  kind: 'BLOB';
  mime: string;
  size: number;
  preview: 'pdf' | 'image' | 'text' | 'none';
  text?: string;
  data?: Uint8Array;
  truncated: boolean;
  reason?: 'too-large' | 'binary' | 'empty';
};

export type LobSaveResult =
  | { canceled: true }
  | { canceled: false; path: string; bytes: number; mime: string };

export type PickBlobFileRequest = { sessionId: string; column?: string };

export type PickBlobFileResult =
  | { canceled: true }
  | { canceled: false; token: string; name: string; size: number };

export type PostCellIpcRequest = PostCellRequest;
export type PostCellIpcResult = PostCellResult;
export type { LobRef };

/* ------------------------- Compilação / Explorer ------------------------- */

export type CompileErrorRow = {
  line: number;
  position: number;
  text: string;
  type: string;
  sequence: number;
};

export type CompileRequest = {
  owner: string;
  name: string;
  type: string;
  source: string;
  forDebug?: boolean;
};

export type CompileResult = {
  ok: boolean;
  executed: boolean;
  errors: CompileErrorRow[];
  error?: string;
  pendingTx: boolean;
};

export type ObjectActionRequest = {
  connectionId: string;
  owner: string;
  name: string;
  type: string;
  password?: string;
  cascade?: 'constraints' | 'force';
};

export type ObjectActionNeedPassword = {
  ok: false;
  status: 'need-password';
  connectionId: string;
};

export type ObjectDropResult =
  | { ok: true; executed: true; ddl: string; pendingTx: false }
  | ObjectActionNeedPassword
  | { ok: false; status: 'referenced-fk' | 'referenced-type'; executed: true; error: string }
  | { ok: false; executed: boolean; error?: string; status?: undefined };

export type ObjectCompileResult =
  | { ok: boolean; executed: boolean; errors: CompileErrorRow[]; error?: string; pendingTx?: false }
  | ObjectActionNeedPassword
  | { ok: false; executed: false; errors: CompileErrorRow[]; error?: string };

/* Ações de job do Explorer (categoria Jobs): habilitar/desabilitar/executar
   numa sessão transitória própria (nunca a transação da aba); o kind
   discrimina scheduler (DBMS_SCHEDULER) e legado (DBMS_JOB). */
export type JobActionKind = 'scheduler' | 'legacy';
export type JobActionOp = 'enable' | 'disable' | 'run';
export type JobActionRequest = {
  connectionId: string;
  owner: string;
  name: string;
  kind: JobActionKind;
  action: JobActionOp;
  password?: string;
};
export type JobActionResult =
  | { ok: true; action: JobActionOp; pendingTx: false }
  | { ok: false; status: 'need-password'; connectionId: string }
  | { ok: false; error: string };

export type OracleErrorRow = {
  LINE: number;
  POSITION: number;
  TEXT: string;
  TYPE: string;
  SEQUENCE: number;
};

/* -------------------------- Objetos inválidos --------------------------- */

export type {
  InvalidObject,
  InvalidCompileErrorRow,
  InvalidCompileFailure,
  InvalidObjectsListResult,
  InvalidObjectsCompileAllRequest,
  InvalidObjectsCompileAllResult,
  InvalidObjectCompileRequest,
  InvalidObjectCompileResult,
} from './invalidTypes';

/* -------------------------------- Debug ---------------------------------- */

export type DebugIpcError = {
  ok: false;
  code: string;
  message: string;
  debugId?: string;
};

export type DebugTargetValue = {
  name: string;
  dataType: string;
  mode?: string;
  value?: unknown | null;
  hasValue?: boolean;
};

export type DebugProgramRef = {
  namespace: number;
  name: string;
  owner: string;
  dblink?: string | null;
};

export type DebugBreakpointSpec = DebugProgramRef & { line: number };

export type DebugConnectionRequest = {
  connectionId: string;
  password?: string;
  sessionId?: string;
  owner: string;
  name: string;
  type: string;
};

export type DebugPreflightRequest = DebugConnectionRequest;

export type DebugParamsRequest = DebugConnectionRequest & {
  subprogram?: string | null;
  overload?: string | null;
};

export type DebugStartRequest = {
  tabId: string;
  connectionId: string;
  password?: string;
  owner: string;
  name: string;
  type: string;
  subprogram?: string | null;
  returnType?: string | null;
  values?: DebugTargetValue[];
  breakpoints?: DebugBreakpointSpec[];
  oerBreakpoints?: number[];
  targetSql?: string;
  targetBinds?: Record<string, unknown>;
};

export type DebugStopPayload = {
  reason: number | null;
  reasonName: string | null;
  unit: string | null;
  owner: string | null;
  namespace: number | null;
  entrypoint?: string | null;
  line: number | null;
  stackDepth: number | null;
  breakpoint: number | null;
  oer: number | null;
  ended: boolean;
  exception: { oer: number | null; sqlcode: number | null } | null;
  returnValue?: unknown;
  outValues?: { name: string; mode: string; dataType: string; value: unknown }[];
  targetError?: string;
  skippedExternal?: { owner: string; unit: string | null };
  skipLimit?: boolean;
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

export type DebugStartActive = { debugId: string; tabId: string; label: string };

export type DebugStartResponse =
  | ({ ok: true; stop: DebugStopPayload } & DebugStartResult)
  | (DebugIpcError & { active?: DebugStartActive[] });

export type DebugParamsResponse = ParamsPayload | DebugIpcError;
export type DebugPreflightResponse = PreflightResult;

export type DebugContinueRequest = {
  debugId: string;
  breakOnException?: boolean;
  skipExternal?: boolean;
};
export type DebugContinueResponse = DebugStopPayload | DebugIpcError;

export type DebugStopRequest = { debugId: string; confirmTx?: boolean };
export type DebugStopResponse =
  | (StopResult & { message?: string; transactionOpen?: true })
  | (DebugIpcError & { transactionOpen?: true });

export type DebugVariablesRequest = { debugId: string; names?: string[]; frame?: number };
export type DebugVariablesResponse = DebugVariableResult[] | DebugIpcError;

export type DebugBacktraceRequest = { debugId: string };
export type DebugBacktraceResponse = DebugBacktraceResult | DebugIpcError;

export type DebugSourceUnitRequest = {
  debugId: string;
  owner: string;
  name: string;
  namespace?: number | null;
  line?: number | null;
};
export type DebugSourceUnitResult = {
  owner: string;
  name: string;
  type: string;
  source: string;
  line: number | null;
};
export type DebugSourceUnitResponse = DebugSourceUnitResult | DebugIpcError;

export type DebugBreakpointsRequest = {
  debugId: string;
  op: 'set' | 'delete' | 'enable' | 'disable';
  program: DebugProgramRef;
  line?: number;
  breakpoint?: number;
};
export type DebugBreakpointsResponse =
  | ({ ok?: true } & DebugBreakpointResult)
  | DebugIpcError;

export type DebugOerRequest = {
  debugId: string;
  op: 'add' | 'remove' | 'list';
  oer?: number;
};
export type DebugOerResponse = ({ ok?: true } & DebugOerResult) | DebugIpcError;

export type DebugConnectionRequestBase = DebugConnectionRequest;
export type DebugCompileDependenciesRequest = {
  sessionId: string;
  owner: string;
  name: string;
  type: string;
};
export type DebugCompileRequest = DebugConnectionRequest;
export type DebugCompileDependenciesResponse = DependencyCompileResult | DebugIpcError;
export type DebugCompileForDebugResponse =
  | CompileForDebugResult
  | (DebugIpcError & { status?: 'need-password' | 'not-found'; connectionId?: string })
  | { ok: false; status: 'not-found'; errors: DebugCompileErrorRow[] }
  | {
      ok: false;
      status: 'need-password';
      connectionId: string;
      errors: DebugCompileErrorRow[];
    };
