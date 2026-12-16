/* Unit externa em modo debug somente leitura (PRD-004, FR-8).

   O PRD descreve uma Program Window read-only; para não abrir uma segunda sessão
   Oracle (e não pedir senha no meio de um step), a unit é exibida num modal
   read-only sobre a janela original, com a toolbar de debug ativa. Desvio local
   registrado no ledger/GUIDELINES. */

import { useEffect, useRef, useState } from 'react';
import { type OnMount } from '@monaco-editor/react';
import { MonacoEditor } from '../editor/MonacoEditor';
import { Modal } from '../connections/Modal';
import {
  PLSQL_LANG,
  RESERVED_WORDS,
  SOURCE_OPTIONS,
} from '../theme/monaco';
import { normalizeDebugValue } from '../../electron/debug/debugModel';
import { ActionButton } from '../ui/ActionButton';
import {
  IconPlay,
  IconStepInto,
  IconStepOut,
  IconStepOver,
  IconStop,
} from '../ui/icons';
import { debugCommandShortcut, debugCommandTitle, type DebugKeymap } from './commands';
import { getOctoBaseApi } from '../services/api';
import {
  debugHoverContents,
  isDebugIdentifier,
  type DebugStatus,
} from './programDebug';

function api() {
  return getOctoBaseApi();
}

type Props = {
  owner: string;
  name: string;
  type: string;
  source: string;
  line: number | null;
  originLabel: string;
  monacoTheme: string;
  keymap: DebugKeymap;
  status: DebugStatus;
  /** Sessão de debug que alimenta o GET_VALUE do hover. */
  debugId: string | null;
  /** Frame selecionado; o popup abre no frame atual (0) do stop externo. */
  frame: number;
  /** Invalida o cache de hover a cada novo stop. */
  stopSeq: number;
  busy: boolean;
  onBack: () => void;
  onContinue: () => void;
  onStepInto: () => void;
  onStepOver: () => void;
  onStepOut: () => void;
  onStop: () => void;
};

export function DebugExternalView({
  owner,
  name,
  type,
  source,
  line,
  originLabel,
  monacoTheme,
  keymap,
  status,
  debugId,
  frame,
  stopSeq,
  busy,
  onBack,
  onContinue,
  onStepInto,
  onStepOver,
  onStepOut,
  onStop,
}: Props) {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const decorationRef = useRef<
    ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null
  >(null);
  const [ready, setReady] = useState(0);
  const suspended = status === 'suspended';
  const statusRef = useRef(status);
  const debugIdRef = useRef(debugId);
  const frameRef = useRef(frame);
  const stopSeqRef = useRef(stopSeq);
  const hoverProviderRef = useRef<{ dispose(): void } | null>(null);
  const hoverCacheRef = useRef<Map<string, any>>(new Map());

  useEffect(() => {
    statusRef.current = status;
    debugIdRef.current = debugId;
    frameRef.current = frame;
    stopSeqRef.current = stopSeq;
  });

  useEffect(() => {
    hoverCacheRef.current.clear();
  }, [debugId, frame, stopSeq, source]);

  /* Hover de variável na unit externa (PRD-005): mesmo contrato do editor
     principal — só suspenso, GET_VALUE por nome e cache por stop/frame. O popup
     usa o frame atual (0), que é a unit externa em que o Step Into parou. */
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    hoverProviderRef.current?.dispose();
    hoverProviderRef.current = monaco.languages.registerHoverProvider(PLSQL_LANG, {
      provideHover: async (model, position) => {
        if (model !== editorRef.current?.getModel()) return null;
        if (statusRef.current !== 'suspended') return null;
        const id = debugIdRef.current;
        if (!id) return null;
        const word = model.getWordAtPosition(position)?.word;
        if (!word || !isDebugIdentifier(word)) return null;
        if (RESERVED_WORDS.has(word.toUpperCase())) return null;
        const currentFrame = frameRef.current;
        const key = `${id}|${currentFrame}|${stopSeqRef.current}|${word}`;
        const cached = hoverCacheRef.current.get(key);
        if (cached) return cached;
        try {
          const result: any = await api().debugVariables({
            debugId: id,
            names: [word],
            frame: currentFrame,
          });
          if (!Array.isArray(result) || !result.length) return null;
          const item = result[0];
          const display = normalizeDebugValue(item.value, '', item.status);
          const hover = debugHoverContents(word, display.text, {
            frameLabel: 'frame atual (unit externa)',
          });
          hoverCacheRef.current.set(key, hover);
          return hover;
        } catch {
          return null;
        }
      },
    });
    return () => {
      hoverProviderRef.current?.dispose();
      hoverProviderRef.current = null;
    };
  }, [ready, debugId, frame, stopSeq]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;
    const lineCount = model.getLineCount();
    const target =
      line != null && Number.isInteger(line) && line > 0 ? Math.min(line, lineCount) : null;
    const decorations =
      target == null
        ? []
        : [
            {
              range: new monaco.Range(target, 1, target, 1),
              options: {
                isWholeLine: true,
                className: 'debug-current-line',
                overviewRuler: {
                  color:
                    getComputedStyle(document.documentElement)
                      .getPropertyValue('--warn')
                      .trim() || '#e3bd7e',
                  position: monaco.editor.OverviewRulerLane.Full,
                },
              },
            },
          ];
    if (decorationRef.current) decorationRef.current.set(decorations);
    else decorationRef.current = editor.createDecorationsCollection(decorations);
    if (target != null) {
      editor.revealLineInCenter(target);
      editor.setPosition({ lineNumber: target, column: 1 });
    }
    editor.render(true);
    return () => {
      decorationRef.current?.clear();
      decorationRef.current = null;
      if (editor.getModel()) editor.render(true);
    };
  }, [line, ready, source]);

  return (
    <Modal
      title={`MODO DEBUG — ${owner}.${name} (${type})`}
      className="dialog--debug-external"
      onClose={onBack}
      footer={
        <div className="dialog__actions dialog__actions--split">
          <span className="debug-external__origin">
            origem: <code>{originLabel}</code>
          </span>
          <span className="debug-external__actions">
            <button type="button" className="btn btn--ghost" onClick={onBack}>
              Voltar
            </button>
            <ActionButton
              tone="ok"
              iconOnly
              label="Continuar"
              icon={<IconPlay />}
              shortcut={debugCommandShortcut('debug.continue', keymap)}
              onClick={onContinue}
              disabled={!suspended || busy}
              title={debugCommandTitle('debug.continue', keymap)}
            />
            <ActionButton
              tone="accent"
              iconOnly
              label="Step Into"
              icon={<IconStepInto />}
              shortcut={debugCommandShortcut('debug.stepInto', keymap)}
              onClick={onStepInto}
              disabled={!suspended || busy}
              title={debugCommandTitle('debug.stepInto', keymap)}
            />
            <ActionButton
              iconOnly
              label="Step Over"
              icon={<IconStepOver />}
              shortcut={debugCommandShortcut('debug.stepOver', keymap)}
              onClick={onStepOver}
              disabled={!suspended || busy}
              title={debugCommandTitle('debug.stepOver', keymap)}
            />
            <ActionButton
              iconOnly
              label="Step Out"
              icon={<IconStepOut />}
              shortcut={debugCommandShortcut('debug.stepOut', keymap)}
              onClick={onStepOut}
              disabled={!suspended || busy}
              title={debugCommandTitle('debug.stepOut', keymap)}
            />
            <ActionButton
              tone="danger"
              iconOnly
              label="Stop"
              icon={<IconStop />}
              shortcut={debugCommandShortcut('debug.stop', keymap)}
              onClick={onStop}
              disabled={status === 'ended'}
              title={debugCommandTitle('debug.stop', keymap)}
            />
          </span>
        </div>
      }
    >
      <div className="notice notice--warn debug-external__banner" role="status">
        <span>
          <strong>depuração — somente leitura</strong> · o código externo não é editável nem
          compilável por esta janela.
        </span>
      </div>
      <div className="debug-external__editor">
        <MonacoEditor
          height="100%"
          language={PLSQL_LANG}
          theme={monacoTheme}
          path={`debug-external-${owner}-${name}`}
          value={source}
          options={SOURCE_OPTIONS}
          onMount={(editor, monaco) => {
            editorRef.current = editor;
            monacoRef.current = monaco;
            setReady(value => value + 1);
          }}
        />
      </div>
    </Modal>
  );
}
