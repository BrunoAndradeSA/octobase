/* Montagens das abas ativas (SQL, Command, DER, Program e Debug). Cada mount
   assina só os campos da aba ativa; display:none preserva pan/zoom do DER.
   Extraído do App.tsx no G1. */
import React, { Suspense, useCallback, useMemo, useRef } from 'react';
import type { DebugExternalState } from './types';
import { sameStringLists } from './pure';
import { CommandWindow } from '../commandWindow/CommandWindow';
import { DebugExternalView } from '../debug/DebugExternalView';
import { breakpointsForUnit, debugUnitForEditor, type DebugUnitKey } from '../debug/programDebug';
import type { DebugKeymap } from '../debug/commands';
import type { DebugFrame } from '../../electron/debug/debugModel';
import type { CompletionColumnsLoader } from '../editor/columnCompletion';
import type { CompletionObject } from '../editor/objectCompletion';
import type { CompletionPackageMembersLoader } from '../editor/packageCompletion';
import { ProgramWindow } from '../editor/ProgramWindow';
import { SessionTabBar } from '../sessions/SessionTabBar';
import { tabStore } from '../state/appStore';
import { useActiveTabField, useTabsSelector } from '../state/useTabs';

const EMPTY_SESSION = { user: '', db: '' };

const DiagramWindow = React.lazy(() =>
  import('../diagram/DiagramWindow').then(m => ({ default: m.DiagramWindow })),
);
const DebugInspector = React.lazy(() =>
  import('../debug/DebugInspector').then(m => ({ default: m.DebugInspector })),
);

export function SessionTabMount({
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
export function CommandWindowMount({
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
export function DiagramMounts({
  loadDiagram,
  selectDiagramTable,
}: {
  loadDiagram: (id: string) => void | Promise<void>;
  selectDiagramTable: (id: string, name: string | null, focus: boolean) => void;
}) {
  const diagramIdsCacheRef = useRef<{ ids: string[]; value: string[] }>({
    ids: [],
    value: [],
  });
  const diagramTabIds = useTabsSelector(s => {
    const cache = diagramIdsCacheRef.current;
    let count = 0;
    let same = true;
    for (const tab of s.tabs) {
      if (!tab.diagram) continue;
      if (cache.ids[count] !== tab.id) {
        same = false;
        break;
      }
      count += 1;
    }
    if (same && count === cache.ids.length) return cache.value;
    const ids: string[] = [];
    for (const tab of s.tabs) if (tab.diagram) ids.push(tab.id);
    diagramIdsCacheRef.current = { ids, value: ids };
    return ids;
  }, sameStringLists);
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
export function ProgramMount({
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
  const debugCurrent = debug?.current ?? null;
  const activeDebugLine = useMemo(() => {
    const current = debugCurrent;
    const doc = program;
    if (!current || !doc || !activeDebugUnit) return null;
    if (current.owner !== doc.owner || current.unit !== doc.name) return null;
    if (activeDebugUnit === 'body' && current.namespace !== 2) return null;
    if (activeDebugUnit === 'main' && current.namespace === 2) return null;
    return current.line;
  }, [debugCurrent, program, activeDebugUnit]);

  const handleProgramChange = useCallback(
    (value: string) => {
      if (!tabId) return;
      const current = tabStore.getState().tabs.find(tab => tab.id === tabId);
      const doc = current?.program;
      if (!doc || !doc.units.length) return;
      const idx = Math.min(Math.max(doc.unitIdx, 0), doc.units.length - 1);
      commitProgramThrottled(tabId, idx, value);
    },
    [commitProgramThrottled, tabId],
  );
  if (!program || !tabId || !program.units.length) return null;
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
      onChange={handleProgramChange}
      onCompile={() => void compileProgram(tabId)}
      onSetUnit={idx => setProgramUnit(tabId, idx)}
      loadObjectCompletions={() => completionLoaderRef.current()}
      loadColumnCompletions={(owner, table) => columnLoaderRef.current(owner, table)}
      loadPackageMembers={(owner, name) => packageLoaderRef.current(owner, name)}
    />
  );
}

/* Painel de debug — seleciona program/debug da aba ativa (Task 7). */
export function DebugMount({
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
export function DebugExternalMount({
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
