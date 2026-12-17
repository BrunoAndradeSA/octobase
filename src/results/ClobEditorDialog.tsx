import { useEffect, useRef, useState } from 'react';
import { Modal } from '../connections/Modal';
import { validateEditValue } from '../../electron/editValues';
import type { EditColumn } from '../../electron/editTypes';
import { IconAlert, IconDownload, IconRefresh } from '../ui/icons';

type Props = {
  column: string;
  rowNumber?: number;
  edit: EditColumn;
  loading: boolean;
  error: string | null;
  text?: string;
  size: number;
  truncated: boolean;
  mime?: string;
  onApply: (value: string | null) => Promise<{ ok: boolean; error?: string }>;
  onCancel: () => void;
  onDownload?: () => void;
  onRetry?: () => void;
};

/** Editor modal de CLOB/NCLOB. Acima do teto de edição, abre read-only com
    download. Aplicar vazio grava EMPTY_CLOB(); "Definir NULL" grava NULL. */
export function ClobEditorDialog({
  column,
  rowNumber,
  edit,
  loading,
  error,
  text,
  size,
  truncated,
  mime,
  onApply,
  onCancel,
  onDownload,
  onRetry,
}: Props) {
  const [draft, setDraft] = useState(text ?? '');
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (dirtyRef.current) return;
    setDraft(text ?? '');
  }, [text]);

  const commit = async (value: string | null) => {
    if (busy) return;
    const validated = validateEditValue(edit, value);
    if (!validated.ok) {
      setLocalError(validated.error);
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      const result = await onApply(validated.value);
      if (!result.ok) setLocalError(result.error ?? 'Falha ao gravar o CLOB.');
    } finally {
      setBusy(false);
    }
  };

  const shownError = localError ?? error;
  const editable = !loading && !shownError && !truncated;
  const footer = (
    <>
      <span className="clob-editor__count">
        {draft.length.toLocaleString('pt-BR')} caractere(s)
        {truncated ? ' · conteúdo truncado' : ''}
      </span>
      <div className="dialog__actions">
        {onDownload && (
          <button type="button" className="btn btn--ghost" onClick={onDownload}>
            <IconDownload size={13} />
            Baixar...
          </button>
        )}
        {editable && edit.nullable && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void commit(null)}
            disabled={busy}
          >
            Definir NULL
          </button>
        )}
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
        {editable && (
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void commit(draft)}
            disabled={busy}
          >
            Aplicar
          </button>
        )}
      </div>
    </>
  );

  return (
    <Modal
      title={`${column}${rowNumber ? ` · linha ${rowNumber}` : ''} · ${edit.nativeType}`}
      onClose={onCancel}
      className="dialog--clob-editor"
      footer={footer}
    >
      <div className="clob-editor__meta">
        <span className="lob-meta__chip">{mime ?? 'texto'}</span>
        <span className="lob-meta__item">{size.toLocaleString('pt-BR')} caractere(s)</span>
        {truncated && <span className="lob-meta__warn">acima do teto de edição</span>}
      </div>

      {loading ? (
        <div className="lob-preview lob-preview--state">
          <span className="busyline" />
          <p className="lob-preview__hint">Carregando conteúdo…</p>
        </div>
      ) : shownError ? (
        <div className="notice notice--danger" role="alert">
          <IconAlert />
          <span>{shownError}</span>
          {onRetry && (
            <button type="button" className="btn btn--ghost btn--compact" onClick={onRetry}>
              <IconRefresh size={13} />
              Tentar novamente
            </button>
          )}
        </div>
      ) : truncated ? (
        <>
          <pre className="lob-preview lob-preview__text">{text ?? ''}</pre>
          <p className="lob-preview__hint">
            Edição limitada a 256.000 caracteres. Use “Baixar...” para obter o conteúdo
            completo e edite fora da IDE.
          </p>
        </>
      ) : (
        <textarea
          className="clob-editor__text"
          value={draft}
          onChange={event => {
            dirtyRef.current = true;
            setDraft(event.target.value);
            setLocalError(null);
          }}
          aria-label={`Conteúdo de ${column}`}
          spellCheck={false}
          autoFocus={editable}
        />
      )}
    </Modal>
  );
}
