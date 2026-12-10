import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { validateEditValue } from '../../electron/editValues';
import type { EditColumn } from '../../electron/editTypes';

export type CellEditorHandle = {
  commit: () => Promise<boolean>;
  cancel: () => void;
};

export type CellCommitResult = { ok: boolean; error?: string };

type Props = {
  column: string;
  rowNumber: number;
  value: unknown;
  edit: EditColumn;
  disabled?: boolean;
  onCommit: (value: string | null) => Promise<CellCommitResult>;
  onCancel: () => void;
  /** Mantém o rascunho no grid mesmo se a linha sair da janela virtual. */
  onDraftChange?: (value: string) => void;
};

/** Input compacto de célula (24 px, sem label). Enter/Tab/blur confirmam;
    Esc cancela. A validação local é a mesma do main; o valor só vai ao banco
    depois do Enter/Aplicar. */
export const CellEditor = forwardRef<CellEditorHandle, Props>(
  function CellEditor(
    { column, rowNumber, value, edit, disabled, onCommit, onCancel, onDraftChange },
    ref,
  ) {
    const inputRef = useRef<HTMLInputElement>(null);
    const errorId = useId();
    const [draft, setDraft] = useState(() =>
      value === null || value === undefined ? '' : String(value),
    );
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const draftRef = useRef(draft);
    const cancelledRef = useRef(false);
    const doneRef = useRef(false);
    const inFlightRef = useRef<Promise<boolean> | null>(null);

    useEffect(() => {
      draftRef.current = draft;
    }, [draft]);

    useEffect(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    }, []);

    const doCommit = async (): Promise<boolean> => {
      if (doneRef.current || cancelledRef.current) return false;
      const validated = validateEditValue(edit, draftRef.current);
      if (!validated.ok) {
        setError(validated.error);
        return false;
      }
      setBusy(true);
      setError(null);
      try {
        const result = await onCommit(validated.value);
        if (result.ok) {
          doneRef.current = true;
          return true;
        }
        setError(result.error ?? 'Falha ao gravar o valor.');
        return false;
      } finally {
        setBusy(false);
      }
    };

    const commit = (): Promise<boolean> => {
      if (inFlightRef.current) return inFlightRef.current;
      const promise = doCommit();
      inFlightRef.current = promise;
      void promise.finally(() => {
        if (inFlightRef.current === promise) inFlightRef.current = null;
      });
      return promise;
    };

    const cancel = () => {
      cancelledRef.current = true;
      onCancel();
    };

    useImperativeHandle(ref, () => ({ commit, cancel }));

    const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        void commit();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        void commit();
      }
    };

    return (
      <div className="cell-editor">
        <input
          ref={inputRef}
          className={`cell-editor__input${error ? ' is-invalid' : ''}`}
          value={draft}
          disabled={busy || disabled}
          inputMode={edit.kind === 'number' ? 'decimal' : undefined}
          autoComplete="off"
          spellCheck={false}
          aria-label={`${column}, linha ${rowNumber}`}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          title={error ?? `Editar ${edit.typeLabel}`}
          onChange={event => {
            const next = event.target.value;
            setDraft(next);
            onDraftChange?.(next);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (doneRef.current || cancelledRef.current) return;
            void commit();
          }}
        />
        {error && (
          <div className="cell-editor__error" id={errorId} role="alert">
            {error}
          </div>
        )}
      </div>
    );
  },
);
