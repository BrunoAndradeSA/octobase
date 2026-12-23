/* Render principal da aplicação, extraído do App no G2. O App continua sendo o
   orquestrador (estado, efeitos e controladores); o AppView recebe um
   AppViewModel tipado por domínio e não conhece hooks de estado. */
import React, { Suspense } from 'react';
import { createPortal } from 'react-dom';
import { isCompilableSourceType } from '../editor/sourceType';
import { SqlWorkspace } from '../editor/SqlWorkspace';
import { SqlParametersDialog } from '../editor/SqlParametersDialog';
import { RecallDialog } from '../editor/RecallDialog';
import { ConfirmDialog } from '../connections/ConfirmDialog';
import { ConnectionDialog } from '../connections/ConnectionDialog';
import { ConnectionSidebar, type ConnectionActions } from '../connections/ConnectionSidebar';
import { FolderDialog } from '../connections/FolderDialog';
import { PasswordPrompt } from '../connections/PasswordPrompt';
import { ActiveSessionsDialog } from '../sessions/ActiveSessionsDialog';
import { InvalidObjectsDialog } from '../invalid/InvalidObjectsDialog';
import { ClobEditorDialog } from '../results/ClobEditorDialog';
import { BlobEditorPopover } from '../results/BlobEditorPopover';
import { DebugParamsDialog } from '../debug/DebugParamsDialog';
import { debugEntryType, type DebugUnitKey } from '../debug/programDebug';
import type { ExplorerActions } from '../explorer/ExplorerPanel';
import { ResultsPanel, type ResultsActions } from '../results/ResultsPanel';
import type { BottomTab } from '../results/detailTypes';
import { BrandMark } from '../ui/BrandMark';
import {
  IconAlert,
  IconBug,
  IconCompile,
  IconMoon,
  IconPencil,
  IconPlay,
  IconPower,
  IconSettings,
  IconSun,
  IconTrash,
} from '../ui/icons';
import { ResultGrid } from '../results/ResultGrid';
import { SourceView } from '../editor/SourceView';
import { ObjectDetailView } from '../results/ObjectDetailView';
import { SidebarPanels, StatusBar, TopbarActions } from './AppChrome';
import {
  CommandWindowMount,
  DebugExternalMount,
  DebugMount,
  DiagramMounts,
  ProgramMount,
  SessionTabMount,
} from './AppMounts';
import { isDropEnabledType, objectDdlLabel } from './objectMeta';
import { api } from './helpers';
import type { BlobEditState, ClobEditState, ResultGridHandle } from '../results/gridModel';
import type { CellCommitResult } from '../results/CellEditor';
import type { LobRef } from '../../electron/lobContent';
import type { DebugFrame } from '../../electron/debug/debugModel';
import type {
  PublicConnection,
  FolderRecord,
  SaveDraft,
  TnsAliasesResult,
  TestResult,
} from '../connections/types';
import type { Preferences } from '../preferences/preferences';
import type { ColorScheme, PaletteId } from '../theme/paletteBuilder';
import type { SqlHistoryEntry } from '../services/sqlHistory';
import type { CommandId } from '../services/keymap';
import type { CompletionColumnsLoader } from '../editor/columnCompletion';
import type { CompletionPackageMembersLoader } from '../editor/packageCompletion';
import type { NavigationObject, ObjectTarget } from '../editor/objectNavigation';
import type { DebugStartValue } from '../debug/paramValues';
import type { LinkedQueryRequest } from '../results/linkedQuery';
import type { PrivilegeKey } from '../connections/types';
import type {
  ConfirmState,
  ConnectionsStore,
  DebugDialogState,
  DebugExternalState,
  DialogState,
  DropCascadeMode,
  InvalidDialogState,
  JoinPopupState,
  LobDialogState,
  ObjMenuState,
  OpenConnectionOptions,
  OracleClientStatus,
  PatchTab,
  PwPromptState,
  Ref,
  SessionTab,
  SetState,
  SourceEditTarget,
  SqlParamPromptState,
  Status,
  TxConfirmState,
  ObjectRow,
} from './types';

const SettingsDialog = React.lazy(() =>
  import('../settings/SettingsDialog').then(m => ({ default: m.SettingsDialog })),
);
const LobViewerDialog = React.lazy(() =>
  import('../results/LobViewerDialog').then(m => ({ default: m.LobViewerDialog })),
);
const CallModelPanel = React.lazy(() =>
  import('../results/CallModelPanel').then(m => ({ default: m.CallModelPanel })),
);
const ViewJoinDialog = React.lazy(() =>
  import('../diagram/ViewJoinDialog').then(m => ({ default: m.ViewJoinDialog })),
);

type SessionsDialogState = {
  sessionId: string;
  connectionName: string;
  privilege: PrivilegeKey;
};

type FolderDialogState = { mode: 'new' | 'rename'; folder?: FolderRecord };

type SqlWiring = React.ComponentProps<typeof SqlWorkspace>['wiring'];

export type AppViewModel = {
  preferences: {
    prefs: Preferences;
    savedPrefs: Preferences;
    theme: ColorScheme;
    palette: PaletteId;
    monacoTheme: string;
    previewPrefs: (next: Preferences) => void;
    applyPrefs: () => void;
    cancelPrefs: () => void;
    toggleTheme: () => void;
    settingsOpen: boolean;
    setSettingsOpen: SetState<boolean>;
    skipExternal: boolean;
    compileDebugDeps: boolean;
    toggleCompileDebugDeps: () => void;
  };
  shell: {
    clientBlocked: boolean;
    oracleClient: OracleClientStatus | null;
    globalStatus: Status;
    store: ConnectionsStore;
    storeReady: boolean;
    connError: Record<string, string>;
    busyConn: string | null;
    connectionActions: ConnectionActions;
    explorerBulk: boolean;
    setObjType: (value: string) => void;
    explorerActions: ExplorerActions;
    lastUsedConnection: PublicConnection | null;
    tabCount: number;
    debugPanelOpen: boolean;
    programActive: boolean;
    diagramActive: boolean;
    commandActive: boolean;
    sessionColor: string;
    resolvedKeymap: Record<CommandId, string[]>;
    selectDiagramTable: (tabId: string, table: string | null, focus: boolean) => void;
    openConnection: (id: string, password?: string, opts?: OpenConnectionOptions) => Promise<void>;
    openCommandWindow: () => void;
    reorderTabs: (id: string, toIndex: number) => void;
    closeTab: (sessionId: string, force?: boolean) => Promise<void>;
    closeTabWithSqlSave: (sessionId: string) => Promise<void>;
    closeTabWithCommit: (sessionId: string) => Promise<void>;
    tabsRef: { readonly current: SessionTab[] };
    patchTab: PatchTab;
    dirtyProgramsById: Record<string, number>;
    tabCountById: Record<string, number>;
  };
  workspace: {
    draftSql: string;
    setSql: (value: string) => void;
    commitSqlThrottled: (value: string) => void;
    editExplorerObject: (o: ObjectTarget, opts?: { debug?: boolean }) => Promise<void>;
    editExplorerObjectStable: (o: ObjectTarget, opts?: { debug?: boolean }) => Promise<void>;
    onBreakStable: () => void;
    openSqlFileStable: () => void;
    saveSqlFileStable: (asNew?: boolean) => void;
    onRecallStable: () => void;
    sqlWiring: SqlWiring;
    openDiagramTab: () => void;
    loadDiagram: (tabId: string) => Promise<void>;
    setCommandInput: (tabId: string, value: string) => void;
    runCommandWindow: (tabId: string) => Promise<void>;
    clearCommandWindow: (tabId: string) => void;
    commandHistoryStep: (tabId: string, delta: -1 | 1) => void;
    setBottom: (value: BottomTab | ((prev: BottomTab) => BottomTab)) => void;
    resultGridRef: Ref<ResultGridHandle | null>;
    openSourceEditor: (target: SourceEditTarget) => void;
    openLinkedQuery: (req: LinkedQueryRequest) => void;
    loadResultRows: (tabId: string, index: number) => Promise<void>;
    openJoinPopup: (link: { owner: string; name: string }) => void;
    resultsActions: ResultsActions;
    commitRef: Ref<() => Promise<void>>;
    rollbackRef: Ref<() => Promise<void>>;
    commitFor: (tabId: string) => Promise<void>;
    rollbackFor: (tabId: string) => Promise<void>;
  };
  program: {
    programCursorLineRef: Ref<number>;
    completionLoaderRef: Ref<() => Promise<NavigationObject[]>>;
    columnLoaderRef: Ref<CompletionColumnsLoader>;
    packageLoaderRef: Ref<CompletionPackageMembersLoader>;
    toggleProgramBreakpoint: (tabId: string, line: number) => void;
    selectDebugSubprogram: (tabId: string, subprogram: string | null, overload: string | null) => void;
    removeProgramBreakpoint: (tabId: string, unit: DebugUnitKey, line: number) => void;
    addDebugWatch: (tabId: string, name: string) => void;
    removeDebugWatch: (tabId: string, name: string) => void;
    addDebugOer: (tabId: string, raw: string) => Promise<boolean>;
    removeDebugOer: (tabId: string, oer: number) => Promise<void>;
    clearDebugOer: (tabId: string) => Promise<void>;
    navigateDebugFrame: (tabId: string, frame: DebugFrame) => void;
    reloadDebugDialogOverload: (overload: string | null) => void;
    reloadDebugDialogSubprogram: (subprogram: string, overload: string | null) => void;
    handleDebugFatal: (tabId: string, res: unknown) => boolean;
    startDebugFromDialog: (values: DebugStartValue[]) => void;
    debugContinueProgram: (
      tabId: string,
      command: 'continue' | 'stepOver' | 'stepInto' | 'stepOut',
    ) => Promise<void>;
    debugStopProgram: (tabId: string) => Promise<void>;
    debugRunToCursor: (tabId: string) => Promise<void>;
    confirmDebugStop: (tabId: string) => Promise<void>;
    toggleBreakOnException: (tabId: string) => void;
    toggleSkipExternal: () => void;
    debugStartProgram: (tabId: string) => void;
    commitProgramThrottled: (tabId: string, unitIdx: number, value: string) => void;
    compileProgram: (tabId: string, opts?: { forDebug?: boolean }) => Promise<boolean>;
    setProgramUnit: (tabId: string, idx: number) => void;
    debugDialog: DebugDialogState | null;
    closeDebugDialog: () => void;
    debugExternal: DebugExternalState | null;
    setDebugExternal: SetState<DebugExternalState | null>;
  };
  dialogs: {
    sessionsDialog: SessionsDialogState | null;
    setSessionsDialog: SetState<SessionsDialogState | null>;
    invalidDialog: InvalidDialogState | null;
    setInvalidDialog: SetState<InvalidDialogState | null>;
    dialog: DialogState | null;
    setDialog: SetState<DialogState | null>;
    dialogBusy: boolean;
    testing: boolean;
    testResult: TestResult | null;
    setTestResult: SetState<TestResult | null>;
    dialogError: string | null;
    dialogSubmit: (
      draft: SaveDraft,
      action: 'save' | 'saveConnect' | 'saveNewTab',
    ) => Promise<void>;
    dialogTest: (draft: SaveDraft) => Promise<void>;
    dialogTnsAliases: (tnsAdmin: string | null) => Promise<TnsAliasesResult>;
    dialogPickTnsAdmin: (current: string | null) => Promise<string | null>;
    pwPrompt: PwPromptState | null;
    setPwPrompt: SetState<PwPromptState | null>;
    pwBusy: boolean;
    pwError: string | null;
    submitPassword: (password: string, save: boolean) => Promise<void>;
    folderDialog: FolderDialogState | null;
    setFolderDialog: SetState<FolderDialogState | null>;
    folderBusy: boolean;
    folderError: string | null;
    folderSubmit: (name: string) => Promise<void>;
    confirm: ConfirmState | null;
    setConfirm: SetState<ConfirmState | null>;
    confirmBusy: boolean;
    setConfirmBusy: SetState<boolean>;
    confirmTxAction: () => Promise<void>;
    confirmDeleteFolder: (f: FolderRecord) => Promise<void>;
    deleteConnection: (c: PublicConnection, force?: boolean) => Promise<void>;
    disconnectConnection: (
      c: PublicConnection,
      force?: boolean,
      skipProgramGuard?: boolean,
    ) => Promise<void>;
    txConfirm: TxConfirmState | null;
    setTxConfirm: SetState<TxConfirmState | null>;
    sqlParamPrompt: SqlParamPromptState | null;
    setSqlParamPrompt: SetState<SqlParamPromptState | null>;
    infoFor: (id: string, text: string) => void;
    executeSqlWithParameters: (values: Record<string, string>) => void;
    sqlHistory: SqlHistoryEntry[];
    recallOpen: boolean;
    setRecallOpen: SetState<boolean>;
    insertRecallSql: (sql: string) => void;
    clearSqlHistory: () => void;
    objMenu: ObjMenuState | null;
    setObjMenu: SetState<ObjMenuState | null>;
    objMenuRef: Ref<HTMLDivElement | null>;
    openDebugExplorerObject: (o: ObjectTarget) => Promise<void>;
    compileExplorerObject: (o: ObjectRow, password?: string) => Promise<void>;
    dropExplorerObject: (
      o: ObjectRow,
      password?: string,
      cascade?: DropCascadeMode | null,
    ) => Promise<void>;
    enableJob: (o: ObjectRow, password?: string) => Promise<void>;
    disableJob: (o: ObjectRow, password?: string) => Promise<void>;
    runJob: (o: ObjectRow, password?: string) => Promise<void>;
    lobDialog: LobDialogState | null;
    openLob: (ref: LobRef, column: string, sessionId: string, row?: number) => Promise<void>;
    saveLob: (sessionId: string, ref: LobRef, column: string, row?: number) => Promise<void>;
    closeLobDialog: () => void;
    clobEdit: ClobEditState | null;
    closeClobEdit: () => void;
    retryClobEdit: () => void;
    applyClob: (value: string | null) => Promise<CellCommitResult>;
    downloadLobEdit: (kind: 'clob' | 'blob') => Promise<void>;
    blobEdit: BlobEditState | null;
    pickBlobFile: () => Promise<{
      canceled: boolean;
      token?: string;
      name?: string;
      size?: number;
      error?: string;
    }>;
    applyBlob: (value: { fileToken: string } | null) => Promise<CellCommitResult>;
    closeBlobEdit: () => void;
    joinPopup: JoinPopupState | null;
    setJoinPopup: SetState<JoinPopupState | null>;
  };
};

export function AppView({ vm }: { vm: AppViewModel }) {
  const {
    prefs,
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
  } = vm.preferences;
  const {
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
    tabCount,
    debugPanelOpen,
    programActive,
    diagramActive,
    commandActive,
    sessionColor,
    resolvedKeymap,
    selectDiagramTable,
    openConnection,
    openCommandWindow,
    reorderTabs,
    closeTab,
    closeTabWithSqlSave,
    closeTabWithCommit,
    tabsRef,
    patchTab,
    dirtyProgramsById,
    tabCountById,
  } = vm.shell;
  const {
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
  } = vm.workspace;
  const {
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
  } = vm.program;
  const {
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
    retryClobEdit,
    applyClob,
    downloadLobEdit,
    blobEdit,
    pickBlobFile,
    applyBlob,
    closeBlobEdit,
    joinPopup,
    setJoinPopup,
  } = vm.dialogs;

  const pwConn = pwPrompt
    ? store.connections.find(c => c.id === pwPrompt.id) ?? null
    : null;
  /* Abas de sessão inline na topbar da janela ativa (SQL/Program/DER/Command):
     não ocupam uma linha própria no grid e não deslocam o layout. */
  const sessionTabs =
    tabCount > 0 ? (
      <SessionTabMount
        inline
        clientBlocked={clientBlocked}
        closeTab={closeTab}
        openConnection={openConnection}
        openCommandWindow={openCommandWindow}
        reorderTabs={reorderTabs}
      />
    ) : null;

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
        <aside className={`sidebar${debugPanelOpen ? ' sidebar--debug' : ''}`}>
          <ConnectionSidebar
            connections={store.connections}
            folders={store.folders}
            clientBlocked={clientBlocked}
            errorById={connError}
            busyId={busyConn}
            loading={!storeReady}
            tabCountById={tabCountById}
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
          className={`workspace${
            programActive ? ' workspace--program' : ''
          }${diagramActive ? ' workspace--diagram' : ''}${
            commandActive ? ' workspace--command' : ''
          }`}
          style={{ '--session-color': sessionColor } as React.CSSProperties}
        >
          {commandActive && (
            <CommandWindowMount
              headerTabs={sessionTabs}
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
          <DiagramMounts
            loadDiagram={loadDiagram}
            selectDiagramTable={selectDiagramTable}
            headerTabs={diagramActive ? sessionTabs : null}
          />
          <ProgramMount
            headerTabs={programActive ? sessionTabs : null}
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
            headerTabs={
              !programActive && !diagramActive && !commandActive ? sessionTabs : null
            }
            clientBlocked={clientBlocked}
            monacoTheme={monacoTheme}
            draftSql={draftSql}
            commitSqlThrottled={commitSqlThrottled}
            setSql={setSql}
            setSessionsDialog={setSessionsDialog}
            setInvalidDialog={setInvalidDialog}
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

      {invalidDialog && (
        <InvalidObjectsDialog
          sessionId={invalidDialog.sessionId}
          connectionName={invalidDialog.connectionName}
          schema={invalidDialog.schema}
          privilege={invalidDialog.privilege}
          connection={
            store.connections.find(c => c.id === invalidDialog.connectionId) ?? null
          }
          keyringAvailable={store.meta.keyringAvailable}
          onClose={() => setInvalidDialog(null)}
          onOpenObject={obj => {
            setInvalidDialog(null);
            if (isCompilableSourceType(obj.type)) void editExplorerObjectStable(obj);
            else explorerActions.openObject({ ...obj, invalid: true, lastDdl: null });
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
          onClose={closeDebugDialog}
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
            {objMenu.o.job && (
              <>
                {objMenu.o.job.enabled ? (
                  <button
                    type="button"
                    className="popmenu__item"
                    role="menuitem"
                    title={`Desabilitar ${objMenu.o.owner}.${objMenu.o.name} no banco (${
                      objMenu.o.job.kind === 'legacy'
                        ? 'DBMS_JOB.BROKEN(..., TRUE)'
                        : 'DBMS_SCHEDULER.DISABLE'
                    })`}
                    onClick={() => {
                      const o = objMenu.o;
                      setObjMenu(null);
                      setConfirm({ kind: 'job-disable', o });
                    }}
                  >
                    <IconPower size={14} />
                    Desabilitar
                  </button>
                ) : (
                  <button
                    type="button"
                    className="popmenu__item"
                    role="menuitem"
                    title={`Habilitar ${objMenu.o.owner}.${objMenu.o.name} no banco (${
                      objMenu.o.job.kind === 'legacy'
                        ? 'DBMS_JOB.BROKEN(..., FALSE)'
                        : 'DBMS_SCHEDULER.ENABLE'
                    })`}
                    onClick={() => {
                      const o = objMenu.o;
                      setObjMenu(null);
                      void enableJob(o);
                    }}
                  >
                    <IconPower size={14} />
                    Habilitar
                  </button>
                )}
                <button
                  type="button"
                  className="popmenu__item"
                  role="menuitem"
                  title={
                    objMenu.o.job.enabled
                      ? `Forçar execução imediata de ${objMenu.o.owner}.${objMenu.o.name} (${
                          objMenu.o.job.kind === 'legacy'
                            ? 'DBMS_JOB.RUN, síncrono'
                            : 'DBMS_SCHEDULER.RUN_JOB, assíncrono'
                        })`
                      : 'Job desabilitado — habilite antes de forçar a execução'
                  }
                  onClick={() => {
                    const o = objMenu.o;
                    setObjMenu(null);
                    if (o.job?.enabled) setConfirm({ kind: 'job-run', o });
                    else void runJob(o);
                  }}
                >
                  <IconPlay size={14} />
                  Forçar execução
                </button>
              </>
            )}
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

      {confirm && confirm.kind === 'job-disable' && (
        <ConfirmDialog
          tone="warn"
          title={`Desabilitar o job ${confirm.o.owner}.${confirm.o.name}?`}
          body={`O job deixa de ser executado pelo agendador até ser habilitado novamente (${
            confirm.o.job?.kind === 'legacy'
              ? 'DBMS_JOB.BROKEN(job, TRUE)'
              : 'DBMS_SCHEDULER.DISABLE'
          }). A mudança é feita no banco imediatamente.`}
          confirmLabel="Desabilitar"
          busy={confirmBusy}
          onConfirm={() => void disableJob(confirm.o)}
          onClose={() => setConfirm(null)}
        />
      )}

      {confirm && confirm.kind === 'job-run' && (
        <ConfirmDialog
          tone="warn"
          title={`Forçar execução de ${confirm.o.owner}.${confirm.o.name}?`}
          body={
            confirm.o.job?.kind === 'legacy'
              ? 'O job legado é executado imediatamente com DBMS_JOB.RUN — a sessão da aba aguarda o término da execução (síncrono).'
              : 'O job do scheduler é disparado imediatamente com DBMS_SCHEDULER.RUN_JOB (assíncrono), sem esperar a próxima agenda.'
          }
          confirmLabel="Forçar execução"
          busy={confirmBusy}
          onConfirm={() => void runJob(confirm.o)}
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
          onClose={() => {
            const pending = txConfirm;
            setTxConfirm(null);
            if (pending) infoFor(pending.tabId, 'Commit/Rollback cancelado.');
          }}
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
          onRetry={retryClobEdit}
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
