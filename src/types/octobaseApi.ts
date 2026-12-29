/* Contrato IPC compartilhado entre preload, renderer e testes de tipo.
   A primeira camada fixa nomes/canais e os tipos de domínio já existentes;
   payloads complexos permanecem `any` no TypeScript, mas têm schema runtime
   em `electron/ipcSchema.ts` (validado pelo `handleIpc`).
   O preload é checado em `src/types/preloadContract.ts`; um método renomeado
   ou removido quebra o typecheck/build. */
import type {
  FolderRecord,
  ImportSummary,
  LayoutPayload,
  OpenResult,
  PublicConnection,
  SaveDraft,
  StoreMeta,
  TestResult,
  TnsAliasesResult,
} from '../connections/types';
import type {
  CompileRequest,
  CompileResult,
  DebugBacktraceRequest,
  DebugBacktraceResponse,
  DebugBreakpointsRequest,
  DebugBreakpointsResponse,
  DebugCompileDependenciesRequest,
  DebugCompileDependenciesResponse,
  DebugCompileForDebugResponse,
  DebugCompileRequest,
  DebugContinueRequest,
  DebugContinueResponse,
  DebugOerRequest,
  DebugOerResponse,
  DebugParamsRequest,
  DebugParamsResponse,
  DebugPreflightRequest,
  DebugPreflightResponse,
  DebugSourceUnitRequest,
  DebugSourceUnitResponse,
  DebugStartRequest,
  DebugStartResponse,
  DebugStopRequest,
  DebugStopResponse,
  DebugVariablesRequest,
  DebugVariablesResponse,
  ExecuteResult,
  ExecuteScriptResult,
  ExplainPlanResponse,
  ExportProgressEvent,
  ExportResultsRequest,
  ExportResultsResult,
  JobActionRequest,
  JobActionResult,
  LobBlobPreviewResult,
  LobPreviewRequest,
  LobPreviewResult,
  LobReadRequest,
  LobSaveRequest,
  LobSaveResult,
  ObjectActionRequest,
  ObjectCompileResult,
  ObjectDropResult,
  OracleErrorRow,
  PickBlobFileRequest,
  PickBlobFileResult,
  PostCellIpcRequest,
  PostCellIpcResult,
  ResultPageResult,
  InvalidObjectCompileRequest,
  InvalidObjectCompileResult,
  InvalidObjectsCompileAllRequest,
  InvalidObjectsCompileAllResult,
  InvalidObjectsListResult,
} from '../../electron/ipcApiTypes';

export type ConnectionsStore = {
  connections: PublicConnection[];
  folders: FolderRecord[];
  meta: StoreMeta;
};

export type OpenSqlFileResult =
  | { canceled: true }
  | { canceled: false; path: string; name: string; text: string; mtimeMs: number };
export type SaveSqlFileResult =
  | { canceled: true }
  | { canceled: false; path: string; name: string; mtimeMs: number };
export type PickExportPathResult =
  | { canceled: true }
  | { canceled: false; token: string };
export type SqlWatchResult = {
  ok: boolean;
  mtimeMs?: number;
  size?: number;
  missing?: boolean;
  error?: string;
};
export type SqlFileChangedEvent = {
  path: string;
  mtimeMs: number;
  size: number;
  removed: boolean;
};

export interface OctoBaseApi {
  connect(p: any): Promise<any>;
  oracleClientStatus(): Promise<any>;
  oracleClientFailureDialog(): Promise<any>;
  disconnect(sessionId: string, opts?: { force?: boolean }): Promise<any>;
  execute(sessionId: string, sql: string, binds?: Record<string, unknown>): Promise<ExecuteResult>;
  executeScript(
    sessionId: string,
    script: string,
    options?: { binds?: Record<string, unknown> },
  ): Promise<ExecuteScriptResult>;
  explainPlan(sessionId: string, statement: string): Promise<ExplainPlanResponse>;
  break(sessionId: string): Promise<{ ok: boolean; error?: string }>;
  resultPage(sessionId: string, cursorId: string, pageSize?: number): Promise<ResultPageResult>;
  pickExportPath(p: { format: string }): Promise<PickExportPathResult>;
  exportResults(p: ExportResultsRequest): Promise<ExportResultsResult>;
  cancelExport(p: { token: string }): Promise<{ canceled: boolean }>;
  onExportProgress(
    listener: (event: ExportProgressEvent) => void,
  ): () => void;
  readLob(p: LobReadRequest): Promise<LobPreviewResult>;
  previewLob(p: LobPreviewRequest): Promise<LobBlobPreviewResult>;
  saveLob(p: LobSaveRequest): Promise<LobSaveResult>;
  postCell(p: PostCellIpcRequest): Promise<PostCellIpcResult>;
  pickBlobFile(p: PickBlobFileRequest): Promise<PickBlobFileResult>;
  readLobText(p: LobReadRequest): Promise<LobPreviewResult>;
  commit(sessionId: string): Promise<any>;
  rollback(sessionId: string): Promise<any>;
  sessionsList(sessionId: string): Promise<any>;
  sessionsKill(p: { sessionId: string; sid: number; serial: number }): Promise<any>;
  invalidObjectsList(sessionId: string): Promise<InvalidObjectsListResult>;
  invalidObjectsCompileAll(
    p: InvalidObjectsCompileAllRequest,
  ): Promise<InvalidObjectsCompileAllResult>;
  invalidObjectCompile(p: InvalidObjectCompileRequest): Promise<InvalidObjectCompileResult>;
  objects(sessionId: string, p: { type: string; name?: string; limit?: number }): Promise<any>;
  objectCounts(sessionId: string, p: { type?: string; name?: string }): Promise<any>;
  objectsBatch(
    sessionId: string,
    p: { types: string[]; name?: string; limit?: number },
  ): Promise<any>;
  objectsInvalidate(connectionId: string | null): Promise<any>;
  completionObjects(sessionId: string): Promise<any>;
  completionColumns(sessionId: string, owner: string, table: string): Promise<any>;
  completionPackageMembers(sessionId: string, owner: string, name: string): Promise<any>;
  source(sessionId: string, owner: string, name: string, type: string): Promise<string>;
  tableDetails(sessionId: string, owner: string, table: string): Promise<any>;
  schemaDiagram(sessionId: string): Promise<any>;
  objectDetails(sessionId: string, owner: string, name: string, type: string): Promise<any>;
  objectSection(
    sessionId: string,
    owner: string,
    name: string,
    type: string,
    section: string,
  ): Promise<any>;
  viewSections(sessionId: string, owner: string, name: string): Promise<any>;
  viewJoinGraph(sessionId: string, owner: string, name: string): Promise<any>;
  callGraph(sessionId: string, owner: string, name: string, type: string): Promise<any>;
  callExpand(sessionId: string, target: any): Promise<any>;
  errors(sessionId: string, owner: string, name: string, type?: string): Promise<OracleErrorRow[]>;
  compile(sessionId: string, request: CompileRequest): Promise<CompileResult>;
  objectCompile(p: ObjectActionRequest): Promise<ObjectCompileResult>;
  objectDrop(p: ObjectActionRequest): Promise<ObjectDropResult>;
  jobAction(p: JobActionRequest): Promise<JobActionResult>;
  openSqlFile(): Promise<OpenSqlFileResult>;
  saveSqlFile(p: {
    path?: string | null;
    text: string;
    suggestedName?: string;
  }): Promise<SaveSqlFileResult>;
  statSqlFile(p: { path: string }): Promise<{ ok: boolean; mtimeMs: number; size: number }>;
  watchSqlFile(p: { path: string | null }): Promise<SqlWatchResult>;
  onSqlFileChanged(listener: (event: SqlFileChangedEvent) => void): () => void;
  connectionsList(): Promise<ConnectionsStore>;
  connectionsSave(draft: SaveDraft): Promise<PublicConnection>;
  connectionsDelete(id: string, opts?: { force?: boolean }): Promise<any>;
  connectionsDuplicate(id: string): Promise<PublicConnection>;
  connectionsTest(p: any): Promise<TestResult>;
  connectionsOpen(p: any): Promise<OpenResult>;
  connectionsTnsAliases(p: any): Promise<TnsAliasesResult>;
  connectionsPickTnsAdmin(p: any): Promise<any>;
  connectionsCloseSessions(connectionId: string, opts?: { force?: boolean }): Promise<any>;
  connectionsLayout(p: LayoutPayload): Promise<any>;
  foldersSave(patch: any): Promise<FolderRecord>;
  foldersDelete(id: string): Promise<any>;
  connectionsExportFile(): Promise<any>;
  connectionsImportFile(): Promise<ImportSummary | { canceled: true }>;
  debugPreflight(p: DebugPreflightRequest): Promise<DebugPreflightResponse>;
  debugParams(p: DebugParamsRequest): Promise<DebugParamsResponse>;
  debugStart(p: DebugStartRequest): Promise<DebugStartResponse>;
  debugContinue(p: DebugContinueRequest): Promise<DebugContinueResponse>;
  debugStepOver(p: DebugContinueRequest): Promise<DebugContinueResponse>;
  debugStepInto(p: DebugContinueRequest): Promise<DebugContinueResponse>;
  debugStepOut(p: DebugContinueRequest): Promise<DebugContinueResponse>;
  debugStop(p: DebugStopRequest): Promise<DebugStopResponse>;
  debugEnd(p: DebugStopRequest): Promise<DebugStopResponse>;
  debugAbort(p: DebugStopRequest): Promise<DebugStopResponse>;
  debugVariables(p: DebugVariablesRequest): Promise<DebugVariablesResponse>;
  debugBacktrace(p: DebugBacktraceRequest): Promise<DebugBacktraceResponse>;
  debugSourceUnit(p: DebugSourceUnitRequest): Promise<DebugSourceUnitResponse>;
  debugBreakpoints(p: DebugBreakpointsRequest): Promise<DebugBreakpointsResponse>;
  debugOerBreakpoints(p: DebugOerRequest): Promise<DebugOerResponse>;
  debugCompileDependencies(p: DebugCompileDependenciesRequest): Promise<DebugCompileDependenciesResponse>;
  debugCompileForDebug(p: DebugCompileRequest): Promise<DebugCompileForDebugResponse>;
}

declare global {
  interface Window {
    api?: OctoBaseApi;
  }
}
