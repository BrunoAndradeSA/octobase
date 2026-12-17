/* Visualizador de fonte Oracle (somente leitura) com marcadores ALL_ERRORS.
   Extraído do App.tsx no G1. */
import { type OnMount } from '@monaco-editor/react';
import { MonacoEditor } from './MonacoEditor';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CompileError } from '../services/programDocument';
import {
  OCTOBASE_BEFORE_MOUNT,
  PLSQL_LANG,
  SOURCE_OPTIONS,
  installEditorLayout,
} from '../theme/monaco';
import { EditorSkeleton } from '../ui/Skeletons';
import { IconAlert } from '../ui/icons';
import { monacoRuntime } from './monacoRuntime';
import { tokenColor } from '../app/helpers';

export const NO_COMPILE_ERRORS: CompileError[] = [];
export const SOURCE_LINE_CAP = 1500;
const SOURCE_MARKER_OWNER = 'octobase-source-errors';

/* Lista de ALL_ERRORS compartilhada pelo Program Window e pela aba Fonte.
   O cabeçalho expõe a primeira linha e cada item salta para linha:coluna. */
export function CompileErrorList({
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

  /* Após recompilar, a fonte em cache muda enquanto a aba pode estar oculta.
     Troca o texto via pushEditOperations preservando cursor e rolagem, em vez
     de `value` controlado (que faria o wrapper chamar setValue e perder a view). */
  function syncModelPreservingView(text: string) {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model || model.isDisposed()) return;
    if (model.getValue() === text) return;
    const position = editor.getPosition();
    const scrollTop = editor.getScrollTop();
    const scrollLeft = editor.getScrollLeft();
    model.pushEditOperations(
      [],
      [{ range: model.getFullModelRange(), text }],
      () => null,
    );
    if (position) {
      const line = Math.min(position.lineNumber, model.getLineCount());
      editor.setPosition({
        lineNumber: line,
        column: Math.min(position.column, model.getLineMaxColumn(line)),
      });
    }
    editor.setScrollTop(scrollTop);
    editor.setScrollLeft(scrollLeft);
  }

  useEffect(() => {
    if (!editorReady) return;
    syncModelPreservingView(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, editorReady, path]);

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
        <MonacoEditor
          height="100%"
          language={PLSQL_LANG}
          theme={monacoTheme}
          path={path}
          defaultValue={shown}
          beforeMount={OCTOBASE_BEFORE_MOUNT}
          onMount={(editor, monaco) => {
            monacoRuntime.current = monaco;
            editorRef.current = editor;
            monacoRef.current = monaco;
            setEditorReady(n => n + 1);
            layoutCleanupRef.current?.();
            layoutCleanupRef.current = installEditorLayout(editor);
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
