import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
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
  LobBlobPreviewResult,
  LobPreviewRequest,
  LobPreviewResult,
  LobReadRequest,
  LobSaveRequest,
  JobActionRequest,
  JobActionResult,
  InvalidObjectCompileRequest,
  InvalidObjectCompileResult,
  InvalidObjectsCompileAllRequest,
  InvalidObjectsCompileAllResult,
  InvalidObjectsListResult,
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
} from './ipcApiTypes';

/* O preload não importa tipos de `src/`: isso puxaria o projeto para o rootDir
   do build Electron e mudaria a saída para `dist-electron/electron/main.js`.
   O contrato é verificado por `src/types/preloadContract.ts` no typecheck. */
type SqlWatchResult = {
  ok: boolean;
  mtimeMs?: number;
  size?: number;
  missing?: boolean;
  error?: string;
};
type SqlFileChangedEvent = {
  path: string;
  mtimeMs: number;
  size: number;
  removed: boolean;
};

const api = {
  connect: (p: any) => ipcRenderer.invoke('oracle:connect', p),
  /* Status do Oracle Instant Client (thick global) — banner e bloqueio de conexões. */
  oracleClientStatus: () => ipcRenderer.invoke('oracle:clientStatus'),
  /* Pede o diálogo modal de primeira falha; chamar só com o banner já montado,
     porque o diálogo bloqueia o processo principal. */
  oracleClientFailureDialog: () => ipcRenderer.invoke('oracle:clientFailureDialog'),
  /* Toda chamada Oracle carrega o id da sessão da aba de execução (modo multi-sessão). */
  disconnect: (sessionId: string, opts?: any) => ipcRenderer.invoke('oracle:disconnect', sessionId, opts),
  execute: (sessionId: string, sql: string, binds?: Record<string, unknown>): Promise<ExecuteResult> =>
    ipcRenderer.invoke('oracle:execute', sessionId, sql, binds ?? {}),
  executeScript: (
    sessionId: string,
    script: string,
    options?: { binds?: Record<string, unknown> },
  ): Promise<ExecuteScriptResult> =>
    ipcRenderer.invoke('oracle:executeScript', sessionId, script, options),
  explainPlan: (sessionId: string, statement: string): Promise<ExplainPlanResponse> =>
    ipcRenderer.invoke('oracle:explainPlan', { sessionId, statement }),
  /** Interrompe a execução em voo sem destruir a sessão/transação (Break). */
  break: (sessionId: string) => ipcRenderer.invoke('oracle:break', sessionId),
  /* Paginação do resultado no scroll: página fixa de 200 linhas. */
  resultPage: (sessionId: string, cursorId: string, pageSize?: number): Promise<ResultPageResult> =>
    ipcRenderer.invoke('oracle:resultPage', { sessionId, cursorId, pageSize }),
  // Exportação da grade de resultados (CSV, JSON, XML, HTML) — docs/GUIDELINES.md
  pickExportPath: (p: { format: string }) => ipcRenderer.invoke('results:pickExportPath', p),
  exportResults: (p: ExportResultsRequest): Promise<ExportResultsResult> =>
    ipcRenderer.invoke('results:exportFile', p),
  cancelExport: (p: { token: string }) => ipcRenderer.invoke('results:cancelExport', p),
  onExportProgress: (listener: (event: ExportProgressEvent) => void) => {
    const handler = (_event: IpcRendererEvent, payload: ExportProgressEvent) => listener(payload);
    ipcRenderer.on('results:exportProgress', handler);
    return () => ipcRenderer.removeListener('results:exportProgress', handler);
  },
  // LOB sob demanda: preview do CLOB e download do BLOB/CLOB em chunks.
  readLob: (p: LobReadRequest): Promise<LobPreviewResult> =>
    ipcRenderer.invoke('results:lobRead', p),
  previewLob: (p: LobPreviewRequest): Promise<LobBlobPreviewResult> =>
    ipcRenderer.invoke('results:lobPreview', p),
  saveLob: (p: LobSaveRequest): Promise<LobSaveResult> =>
    ipcRenderer.invoke('results:lobSave', p),
  /* Edição in-cell: post por ROWID, upload de BLOB e leitura de CLOB por token
     ou por { editId, rowId, column }. */
  postCell: (p: PostCellIpcRequest): Promise<PostCellIpcResult> =>
    ipcRenderer.invoke('results:postCell', p),
  pickBlobFile: (p: PickBlobFileRequest): Promise<PickBlobFileResult> =>
    ipcRenderer.invoke('results:pickBlobFile', p),
  readLobText: (p: LobReadRequest): Promise<LobPreviewResult> =>
    ipcRenderer.invoke('results:lobEditText', p),
  commit: (sessionId: string) => ipcRenderer.invoke('oracle:commit', sessionId),
  rollback: (sessionId: string) => ipcRenderer.invoke('oracle:rollback', sessionId),
  /* Conexões ativas (decisão local §7.20): lista na sessão da aba; Kill numa
     conexão transitória, com SID/serial validados no main. */
  sessionsList: (sessionId: string) => ipcRenderer.invoke('sessions:list', { sessionId }),
  sessionsKill: (p: { sessionId: string; sid: number; serial: number }) =>
    ipcRenderer.invoke('sessions:kill', p),
  /* Objetos inválidos (decisão local §2.6): listagem na sessão da aba;
     compilação em sessão transitória (individual ou todos). */
  invalidObjectsList: (sessionId: string): Promise<InvalidObjectsListResult> =>
    ipcRenderer.invoke('invalid-objects:list', { sessionId }),
  invalidObjectsCompileAll: (
    p: InvalidObjectsCompileAllRequest,
  ): Promise<InvalidObjectsCompileAllResult> =>
    ipcRenderer.invoke('invalid-objects:compileAll', p),
  invalidObjectCompile: (
    p: InvalidObjectCompileRequest,
  ): Promise<InvalidObjectCompileResult> =>
    ipcRenderer.invoke('invalid-objects:compile', p),
  /* Página do Explorer: tipo + filtro de nome + limite; a contagem por tipo
     vem na mesma resposta (cache por conexão no main). */
  objects: (sessionId: string, p: { type: string; name?: string; limit?: number }) =>
    ipcRenderer.invoke('oracle:objects', sessionId, p),
  /* Carga inicial colapsada: contagens por tipo, sem linhas de objeto. */
  objectCounts: (sessionId: string, p: { type?: string; name?: string }) =>
    ipcRenderer.invoke('oracle:objectCounts', sessionId, p),
  /* "Expandir tudo": primeiras N linhas de cada tipo em uma única query. */
  objectsBatch: (sessionId: string, p: { types: string[]; name?: string; limit?: number }) =>
    ipcRenderer.invoke('oracle:objectsBatch', sessionId, p),
  /* DDL/refresh manual: descarta o cache de metadados da conexão. */
  objectsInvalidate: (connectionId: string | null) =>
    ipcRenderer.invoke('oracle:objectsInvalidate', connectionId),
  completionObjects: (sessionId: string) => ipcRenderer.invoke('oracle:completionObjects', sessionId),
  completionColumns: (sessionId: string, owner: string, table: string) =>
    ipcRenderer.invoke('oracle:completionColumns', sessionId, owner, table),
  /* Membros de package + assinaturas para o Code Assistant (§6.2). */
  completionPackageMembers: (sessionId: string, owner: string, name: string) =>
    ipcRenderer.invoke('oracle:completionPackageMembers', sessionId, owner, name),
  source: (sessionId: string, owner: string, name: string, type: string): Promise<string> =>
    ipcRenderer.invoke('oracle:source', sessionId, owner, name, type),
  tableDetails: (sessionId: string, owner: string, table: string) =>
    ipcRenderer.invoke('oracle:tableDetails', sessionId, owner, table),
  /* Diagrama ER do schema da sessão; o main resolve o owner em session.schema. */
  schemaDiagram: (sessionId: string) => ipcRenderer.invoke('oracle:schemaDiagram', sessionId),
  /* Detalhe unificado: TABLE, VIEW, SEQUENCE, INDEX e PACKAGE (cabeçalho+corpo). */
  objectDetails: (sessionId: string, owner: string, name: string, type: string) =>
    ipcRenderer.invoke('oracle:objectDetails', sessionId, owner, name, type),
  /* Detalhe sob demanda: só a aba/seção pedida (TABLE/VIEW/PACKAGE). */
  objectSection: (sessionId: string, owner: string, name: string, type: string, section: string) =>
    ipcRenderer.invoke('oracle:objectSection', sessionId, owner, name, type, section),
  /* Pré-carga de VIEW: Constraints/Tabelas/Script num lote; Modelo à parte. */
  viewSections: (sessionId: string, owner: string, name: string) =>
    ipcRenderer.invoke('oracle:viewSections', sessionId, owner, name),
  viewJoinGraph: (sessionId: string, owner: string, name: string) =>
    ipcRenderer.invoke('oracle:viewJoinGraph', sessionId, owner, name),
  /* Call graph PL/SQL: raiz e expansão de um nível por nó. */
  callGraph: (sessionId: string, owner: string, name: string, type: string) =>
    ipcRenderer.invoke('oracle:callGraph', sessionId, owner, name, type),
  callExpand: (sessionId: string, target: any) =>
    ipcRenderer.invoke('oracle:callExpand', sessionId, target),
  /* ALL_ERRORS por objeto; o tipo separa cabeçalho e corpo de package. */
  errors: (sessionId: string, owner: string, name: string, type?: string): Promise<OracleErrorRow[]> =>
    ipcRenderer.invoke('oracle:errors', sessionId, owner, name, type),
  /* Program Window: envia o buffer atual + identidade do objeto e recebe
     ALL_ERRORS estruturado (line/position/text) para marcar o Monaco. */
  compile: (sessionId: string, request: CompileRequest): Promise<CompileResult> =>
    ipcRenderer.invoke('oracle:compile', sessionId, request),
  /* Ações de contexto do Explorer:
     DDL numa sessão transitória do main — compila a fonte armazenada e
     dropa o objeto, nunca na sessão da SQL Window. */
  objectCompile: (p: ObjectActionRequest): Promise<ObjectCompileResult> =>
    ipcRenderer.invoke('oracle:objectCompile', p),
  objectDrop: (p: ObjectActionRequest): Promise<ObjectDropResult> =>
    ipcRenderer.invoke('oracle:objectDrop', p),
  /* Ações de job do Explorer (categoria Jobs): habilitar/desabilitar/executar. */
  jobAction: (p: JobActionRequest): Promise<JobActionResult> =>
    ipcRenderer.invoke('oracle:jobAction', p),
  /* Documento SQL em arquivo (M10): abertura/salvamento nativos no main. */
  openSqlFile: () => ipcRenderer.invoke('files:openSql'),
  saveSqlFile: (p: { path?: string | null; text: string; suggestedName?: string }) =>
    ipcRenderer.invoke('files:saveSql', p),
  statSqlFile: (p: { path: string }) => ipcRenderer.invoke('files:statSql', p),
  watchSqlFile: (p: { path: string | null }): Promise<SqlWatchResult> =>
    ipcRenderer.invoke('files:watchSql', p),
  onSqlFileChanged: (listener: (event: SqlFileChangedEvent) => void) => {
    const handler = (_event: IpcRendererEvent, event: SqlFileChangedEvent) => listener(event);
    ipcRenderer.on('files:sqlChanged', handler);
    return () => {
      ipcRenderer.removeListener('files:sqlChanged', handler);
    };
  },
  // Conexões salvas (CONNECTIONS.md §3) — senhas nunca cruzam este limite em texto.
  connectionsList: () => ipcRenderer.invoke('connections:list'),
  connectionsSave: (draft: any) => ipcRenderer.invoke('connections:save', draft),
  connectionsDelete: (id: string, opts?: any) => ipcRenderer.invoke('connections:delete', id, opts),
  connectionsDuplicate: (id: string) => ipcRenderer.invoke('connections:duplicate', id),
  connectionsTest: (p: any) => ipcRenderer.invoke('connections:test', p),
  connectionsOpen: (p: any) => ipcRenderer.invoke('connections:open', p),
  /* Tipo TNS: aliases do tnsnames.ora e escolha da pasta (TNS_ADMIN) da conexão. */
  connectionsTnsAliases: (p: any) => ipcRenderer.invoke('connections:tnsAliases', p),
  connectionsPickTnsAdmin: (p: any) => ipcRenderer.invoke('connections:pickTnsAdmin', p),
  connectionsCloseSessions: (connectionId: string, opts?: any) =>
    ipcRenderer.invoke('connections:closeSessions', connectionId, opts),
  // Organização: pastas, layout, import/export (CONNECTIONS.md §3)
  connectionsLayout: (p: any) => ipcRenderer.invoke('connections:layout', p),
  foldersSave: (patch: any) => ipcRenderer.invoke('folders:save', patch),
  foldersDelete: (id: string) => ipcRenderer.invoke('folders:delete', id),
  connectionsExportFile: () => ipcRenderer.invoke('connections:exportFile'),
  connectionsImportFile: () => ipcRenderer.invoke('connections:importFile'),
  /* Debugger PL/SQL (DBMS_DEBUG) — PRD-002. Contratos B1–B7 da spec §6.5:
     o renderer guarda só o `debugId`; IDs Oracle ficam no main. Erros de
     negócio chegam como `{ ok:false, code, message }` (o `code` não
     sobrevive ao IPC do Electron de outra forma). */
  debugPreflight: (p: DebugPreflightRequest): Promise<DebugPreflightResponse> =>
    ipcRenderer.invoke('debug:preflight', p),
  debugParams: (p: DebugParamsRequest): Promise<DebugParamsResponse> =>
    ipcRenderer.invoke('debug:params', p),
  debugStart: (p: DebugStartRequest): Promise<DebugStartResponse> =>
    ipcRenderer.invoke('debug:start', p),
  debugContinue: (p: DebugContinueRequest): Promise<DebugContinueResponse> =>
    ipcRenderer.invoke('debug:continue', p),
  debugStepOver: (p: DebugContinueRequest): Promise<DebugContinueResponse> =>
    ipcRenderer.invoke('debug:stepOver', p),
  debugStepInto: (p: DebugContinueRequest): Promise<DebugContinueResponse> =>
    ipcRenderer.invoke('debug:stepInto', p),
  debugStepOut: (p: DebugContinueRequest): Promise<DebugContinueResponse> =>
    ipcRenderer.invoke('debug:stepOut', p),
  debugStop: (p: DebugStopRequest): Promise<DebugStopResponse> =>
    ipcRenderer.invoke('debug:stop', p),
  debugEnd: (p: DebugStopRequest): Promise<DebugStopResponse> =>
    ipcRenderer.invoke('debug:end', p),
  debugAbort: (p: DebugStopRequest): Promise<DebugStopResponse> =>
    ipcRenderer.invoke('debug:abort', p),
  debugVariables: (p: DebugVariablesRequest): Promise<DebugVariablesResponse> =>
    ipcRenderer.invoke('debug:variables', p),
  debugBacktrace: (p: DebugBacktraceRequest): Promise<DebugBacktraceResponse> =>
    ipcRenderer.invoke('debug:backtrace', p),
  debugSourceUnit: (p: DebugSourceUnitRequest): Promise<DebugSourceUnitResponse> =>
    ipcRenderer.invoke('debug:sourceUnit', p),
  debugBreakpoints: (p: DebugBreakpointsRequest): Promise<DebugBreakpointsResponse> =>
    ipcRenderer.invoke('debug:breakpoints', p),
  debugOerBreakpoints: (p: DebugOerRequest): Promise<DebugOerResponse> =>
    ipcRenderer.invoke('debug:oerBreakpoints', p),
  debugCompileDependencies: (p: DebugCompileDependenciesRequest): Promise<DebugCompileDependenciesResponse> =>
    ipcRenderer.invoke('debug:compileDependencies', p),
  debugCompileForDebug: (p: DebugCompileRequest): Promise<DebugCompileForDebugResponse> =>
    ipcRenderer.invoke('debug:compileForDebug', p)
};

contextBridge.exposeInMainWorld('api', api);
export { api };
