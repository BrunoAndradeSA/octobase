/* Wrapper de <Editor> que adia o chunk do Monaco: o shell do app pinta primeiro
   e o runtime é buscado/configurado no ócio (ou na próxima tarefa). Enquanto
   isso mostra o loading recebido (ou o skeleton padrão). */
import { useEffect, useState } from 'react';
import Editor, { type EditorProps } from '@monaco-editor/react';
import { EditorSkeleton } from '../ui/Skeletons';
import { ensureMonaco } from './monacoLoader';

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

export function MonacoEditor(props: EditorProps) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    let cancel = () => {};
    setFailed(false);
    const start = () => {
      void ensureMonaco().then(
        () => {
          if (alive) setReady(true);
        },
        () => {
          if (alive) setFailed(true);
        },
      );
    };
    const win = window as IdleWindow;
    if (typeof win.requestIdleCallback === 'function' && typeof win.cancelIdleCallback === 'function') {
      const id = win.requestIdleCallback(start, { timeout: 250 });
      cancel = () => win.cancelIdleCallback?.(id);
    } else {
      const id = window.setTimeout(start, 0);
      cancel = () => window.clearTimeout(id);
    }
    return () => {
      alive = false;
      cancel();
    };
  }, [attempt]);

  if (failed) {
    return (
      <div className="notice notice--danger" role="alert">
        <span>Não foi possível carregar o editor.</span>
        <button
          type="button"
          className="btn btn--ghost btn--compact"
          onClick={() => setAttempt(value => value + 1)}
        >
          Tentar novamente
        </button>
      </div>
    );
  }
  if (!ready) return <>{props.loading ?? <EditorSkeleton />}</>;
  return <Editor {...props} />;
}
