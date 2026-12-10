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
  execute(sessionId: string, sql: string, binds?: any): Promise<any>;
  executeScript(
    sessionId: string,
    script: string,
    options?: { binds?: Record<string, unknown> },
  ): Promise<any>;
  break(sessionId: string): Promise<{ ok: boolean; error?: string }>;
  resultPage(sessionId: string, cursorId: string, pageSize?: number): Promise<any>;
  pickExportPath(p: { format: string }): Promise<PickExportPathResult>;
  exportResults(p: any): Promise<any>;
  cancelExport(p: { token: string }): Promise<{ canceled: boolean }>;
  onExportProgress(
    listener: (event: { token: string; rows: number; bytes: number }) => void,
  ): () => void;
  readLob(p: any): Promise<any>;
  previewLob(p: any): Promise<any>;
  saveLob(p: any): Promise<any>;
  postCell(p: any): Promise<any>;
  pickBlobFile(p: any): Promise<any>;
  readLobText(p: any): Promise<any>;
  commit(sessionId: string): Promise<any>;
  rollback(sessionId: string): Promise<any>;
  sessionsList(sessionId: string): Promise<any>;
  sessionsKill(p: { sessionId: string; sid: number; serial: number }): Promise<any>;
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
  source(sessionId: string, owner: string, name: string, type: string): Promise<any>;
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
  errors(sessionId: string, owner: string, name: string, type?: string): Promise<any>;
  compile(sessionId: string, request: any): Promise<any>;
  objectCompile(p: any): Promise<any>;
  objectDrop(p: any): Promise<any>;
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
  debugPreflight(p: any): Promise<any>;
  debugParams(p: any): Promise<any>;
  debugStart(p: any): Promise<any>;
  debugContinue(p: any): Promise<any>;
  debugStepOver(p: any): Promise<any>;
  debugStepInto(p: any): Promise<any>;
  debugStepOut(p: any): Promise<any>;
  debugStop(p: any): Promise<any>;
  debugEnd(p: any): Promise<any>;
  debugAbort(p: any): Promise<any>;
  debugVariables(p: any): Promise<any>;
  debugBacktrace(p: any): Promise<any>;
  debugSourceUnit(p: any): Promise<any>;
  debugBreakpoints(p: any): Promise<any>;
  debugOerBreakpoints(p: any): Promise<any>;
  debugCompileDependencies(p: any): Promise<any>;
  debugCompileForDebug(p: any): Promise<any>;
}

declare global {
  interface Window {
    api?: OctoBaseApi;
  }
}
