/* Program Window: edição multi-unit de fontes PL/SQL, buffers, breakpoints e
   indicadores de compilação. Extraído do App.tsx no G1. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type OnMount } from '@monaco-editor/react';
import { MonacoEditor } from './MonacoEditor';
import type { ColorKey } from '../connections/types';
import { connectionColorVar } from '../connections/colors';
import {
  installColumnCompletion,
  type ColumnCompletion,
  type CompletionColumn,
} from './columnCompletion';
import type { CompletionPackageMembersLoader } from './packageCompletion';
import {
  debugCommandShortcut,
  debugCommandTitle,
  type DebugKeymap,
} from '../debug/commands';
import {
  debugHoverContents,
  debugOerLabel,
  isDebugActive,
  isDebugIdentifier,
  probeSupportsOer,
  type DebugParamSnapshot,
  type DebugStatus,
  type DebugTabState,
} from '../debug/programDebug';
import { normalizeDebugValue } from '../../electron/debug/debugModel';
import { installKeywordCase, type KeywordCase } from './keywordCase';
import { installMonacoKeymap } from './monacoKeymap';
import {
  installObjectCompletion,
  type CompletionObject,
  type ObjectCompletion,
} from './objectCompletion';
import {
  installPackageCompletion,
  type PackageCompletion,
} from './packageCompletion';
import { programModelPath } from './programSource';
import {
  programHasDirtyUnits,
  type ProgramDoc,
  type ProgramUnit,
  unitPathKey,
} from '../services/programDocument';
import {
  EDITOR_OPTIONS,
  OCTOBASE_BEFORE_MOUNT,
  PLSQL_LANG,
  RESERVED_WORDS,
  installEditorLayout,
} from '../theme/monaco';
import { ActionButton } from '../ui/ActionButton';
import { EditorSkeleton } from '../ui/Skeletons';
import {
  IconAlert,
  IconBug,
  IconCheck,
  IconCode,
  IconCompile,
  IconCursor,
  IconEye,
  IconPlay,
  IconStepInto,
  IconStepOut,
  IconStepOver,
  IconStop,
  IconTrash,
} from '../ui/icons';
import { monacoRuntime } from './monacoRuntime';
import { CompileErrorList } from './SourceView';
import { api, tokenColor } from '../app/helpers';
import { programUnitLabel } from '../app/objectMeta';

const COMPILE_MARKER_OWNER = 'octobase-compile';
const EDITOR_OPTIONS_GUTTER = { ...EDITOR_OPTIONS, glyphMargin: true };

/* Editor do Program Window: Monaco editável, marcadores de ALL_ERRORS na linha
   correspondente e lista navegável — todos da UNIT ativa do documento (spec e
   body têm linhas independentes, docs/GUIDELINES.md). Um modelo de Monaco por unit
   (`program-<id>-<spec|body|main>.plsql`): o undo sobrevive à troca de sub-aba. */
export function ProgramEditor({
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
  keymap,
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
  keymap: DebugKeymap;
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
  const keymapCleanupRef = useRef<(() => void) | null>(null);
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
  const unitKey = unitPathKey(unit);
  const unitKeyRef = useRef(unitKey);
  const cursorListenerRef = useRef<{ dispose(): void } | null>(null);
  const hoverProviderRef = useRef<{ dispose(): void } | null>(null);
  const hoverCacheRef = useRef<Map<string, any>>(new Map());
  const hoverPendingRef = useRef<Map<string, Promise<any>>>(new Map());
  const handleChange = useCallback(
    (value: string | undefined) => onChange(value ?? ''),
    [onChange],
  );

  useEffect(() => {
    onCtrlEnterRef.current = onCtrlEnter;
    onToggleBreakpointRef.current = onToggleBreakpoint;
    onCursorLineChangeRef.current = onCursorLineChange;
    debugStatusRef.current = debugStatus;
    debugIdRef.current = debugId;
    debugStopSeqRef.current = debugStopSeq;
    debugFrameRef.current = debugFrame;
    debugParametersRef.current = debugParameters;
    unitKeyRef.current = unitKey;
  });

  useEffect(() => {
    hoverCacheRef.current.clear();
  }, [debugStopSeq, unitKey, tabId]);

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
    const hoverCache = hoverCacheRef.current;
    const hoverPending = hoverPendingRef.current;
    return () => {
      layoutCleanupRef.current?.();
      keymapCleanupRef.current?.();
      keywordRef.current?.dispose();
      objectCompletionRef.current?.dispose();
      columnCompletionRef.current?.dispose();
      packageCompletionRef.current?.dispose();
      cursorListenerRef.current?.dispose();
      cursorListenerRef.current = null;
      hoverProviderRef.current?.dispose();
      hoverProviderRef.current = null;
      hoverCache.clear();
      hoverPending.clear();
    };
  }, []);

  useEffect(() => {
    if (!editorReady) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    keymapCleanupRef.current?.();
    keymapCleanupRef.current = installMonacoKeymap(monaco, editor, keymap, {
      'app.run': () => onCtrlEnterRef.current(),
    });
    return () => {
      keymapCleanupRef.current?.();
      keymapCleanupRef.current = null;
    };
  }, [editorReady, keymap]);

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
  }, [unit.errors, unitKey, tabId, editorReady]);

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
  }, [unit.errors, unitKey, tabId, editorReady]);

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
  }, [breakpointLines, ghostBreakpointLines, gutterEnabled, unitKey, tabId, editorReady]);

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
  }, [currentLine, unitKey, tabId, editorReady]);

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
  }, [gutterEnabled, unitKey, tabId, editorReady]);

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
        <MonacoEditor
          height="100%"
          language={PLSQL_LANG}
          theme={monacoTheme}
          path={programModelPath(tabId, unitKey)}
          /* Não-controlado (padrão do SQL Editor): o modelo é a fonte de verdade
             e o defaultValue só semeia na criação do modelo. O commit para o
             estado é throttled em commitProgramThrottled (App). */
          defaultValue={unit.text}
          onChange={handleChange}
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
            cursorListenerRef.current?.dispose();
            cursorListenerRef.current = editor.onDidChangeCursorPosition(event => {
              onCursorLineChangeRef.current(event.position.lineNumber);
            });
            /* Hover de variável (PRD-005): só no modelo ativo, suspenso, com
               cache invalidado a cada stop/unit. */
            hoverProviderRef.current?.dispose();
            hoverProviderRef.current = monaco.languages.registerHoverProvider(PLSQL_LANG, {
              provideHover: async (model, position, token) => {
                if (model !== editorRef.current?.getModel()) return null;
                const debugId = debugIdRef.current;
                if (!debugId || debugStatusRef.current !== 'suspended') return null;
                const word = model.getWordAtPosition(position)?.word;
                if (!word || !isDebugIdentifier(word)) return null;
                if (RESERVED_WORDS.has(word.toUpperCase())) return null;
                if (token?.isCancellationRequested) return null;
                const key = `${debugId}|${unitKeyRef.current}|${debugStopSeqRef.current}|${debugFrameRef.current}|${word}`;
                const cached = hoverCacheRef.current.get(key);
                if (cached) return cached;
                let pending = hoverPendingRef.current.get(key);
                if (!pending) {
                  pending = (async () => {
                    const result = await api().debugVariables({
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
                  })().catch(() => null);
                  hoverPendingRef.current.set(key, pending);
                  void pending.finally(() => {
                    if (hoverPendingRef.current.get(key) === pending) {
                      hoverPendingRef.current.delete(key);
                    }
                  });
                }
                const hover = await pending;
                if (token?.isCancellationRequested) return null;
                return hover;
              },
            });
          }}
          options={gutterEnabled ? EDITOR_OPTIONS_GUTTER : EDITOR_OPTIONS}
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
export function ProgramWindow({
  headerTabs,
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
  headerTabs?: React.ReactNode;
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
  const compileShortcut = keymap['app.run']?.[0] ?? '';
  const handleProgramChange = useCallback(
    (value: string) => onChange(value),
    [onChange],
  );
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
        {headerTabs ? (
          <div className="panel__head-tabs">{headerTabs}</div>
        ) : (
          <div className="panel__titles">
            {debug ? <IconBug /> : <IconCode />}
            <span className="panel__title">Program Window</span>
            <span className="sessionlabel">{connectionName}</span>
            <span className="panel__meta">
              {doc.owner}.{doc.name} · {doc.type}
            </span>
          </div>
        )}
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
                : `Compilar o documento sem salvar${compileShortcut ? ` (${compileShortcut})` : ''}`
            }
          >
            <IconCompile />
            {doc.compiling ? 'Compilando…' : 'Compilar'}
            {compileShortcut && <span className="kbd">{compileShortcut}</span>}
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
        onChange={handleProgramChange}
        onCtrlEnter={onCompile}
        keymap={keymap}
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
