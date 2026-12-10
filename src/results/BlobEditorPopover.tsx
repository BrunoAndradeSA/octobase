import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatByteSize, type LobRef } from '../../electron/lobContent';
import type { EditColumn } from '../../electron/editTypes';
import { IconDownload, IconUpload } from '../ui/icons';
import { usePopoverFocus } from './popoverFocus';

type Rect = { left: number; top: number; width: number; height: number };

type PickResult = {
  canceled: boolean;
  token?: string;
  name?: string;
  size?: number;
  error?: string;
};

type Props = {
  column: string;
  rowNumber: number;
  edit: EditColumn;
  current?: LobRef | null;
  anchor: Rect;
  onPick: () => Promise<PickResult>;
  onApply: (value: { fileToken: string } | null) => Promise<{ ok: boolean; error?: string }>;
  onDownload?: () => void;
  onCancel: () => void;
};

const WIDTH = 320;

/** Popover de edição de BLOB: escolhe arquivo no diálogo nativo, aplica por
    token (uso único) ou define NULL. */
export function BlobEditorPopover({
  column,
  rowNumber,
  edit,
  current,
  anchor,
  onPick,
  onApply,
  onDownload,
  onCancel,
}: Props) {
  const [token, setToken] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileSize, setFileSize] = useState(0);
  const [nullSelected, setNullSelected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const pick = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await onPick();
      if (result.canceled) return;
      if (result.error || !result.token) {
        setError(result.error ?? 'Não foi possível escolher o arquivo.');
        return;
      }
      setToken(result.token);
      setFileName(result.name ?? 'arquivo');
      setFileSize(Number(result.size) || 0);
      setNullSelected(false);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (busy) return;
    if (!nullSelected && !token) {
      setError('Escolha um arquivo ou marque NULL.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await onApply(nullSelected ? null : { fileToken: token as string });
      if (!result.ok) setError(result.error ?? 'Falha ao gravar o BLOB.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    if (!busy) onCancel();
  };

  usePopoverFocus(panelRef, cancel);

  const below = anchor.top + anchor.height + 8;
  const flip = below + 260 > window.innerHeight;
  const left = Math.min(
    Math.max(8, anchor.left),
    Math.max(8, window.innerWidth - WIDTH - 8),
  );
  const style: React.CSSProperties = flip
    ? { left, bottom: Math.max(8, window.innerHeight - anchor.top + 8), width: WIDTH }
    : { left, top: below, width: WIDTH };

  return createPortal(
    <>
      <div className="popover-backdrop" onMouseDown={cancel} aria-hidden="true" />
      <div
        className={`blob-popover${flip ? ' is-flipped' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={`Editar ${column}, linha ${rowNumber}`}
        ref={panelRef}
        tabIndex={-1}
        style={style}
        onMouseDown={event => event.stopPropagation()}
      >
        <header className="blob-popover__head">
          <strong>{column}</strong>
          <span>{edit.typeLabel}</span>
        </header>

        <div className="blob-popover__body">
          <p className="blob-popover__current">
            {current
              ? `Atual: ${formatByteSize(current.size)}`
              : 'Sem conteúdo carregado'}
          </p>
          {nullSelected ? (
            <p className="blob-popover__choice">NULL selecionado</p>
          ) : token ? (
            <p className="blob-popover__choice">
              {fileName} · {formatByteSize(fileSize)}
            </p>
          ) : (
            <p className="blob-popover__hint">Escolha um arquivo do disco para substituir.</p>
          )}

          {error && (
            <div className="notice notice--danger" role="alert">
              {error}
            </div>
          )}
        </div>

        <footer className="blob-popover__foot">
          <div className="blob-popover__file-actions">
            <button
              type="button"
              className="btn btn--ghost btn--compact"
              onClick={() => void pick()}
              disabled={busy}
            >
              <IconUpload size={13} />
              Carregar arquivo…
            </button>
            {onDownload && (
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={onDownload}
                disabled={busy}
              >
                <IconDownload size={13} />
                Baixar…
              </button>
            )}
            {edit.nullable && (
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={() => {
                  setNullSelected(true);
                  setToken(null);
                  setFileName(null);
                  setFileSize(0);
                  setError(null);
                }}
                disabled={busy}
              >
                NULL
              </button>
            )}
          </div>
          <div className="blob-popover__actions">
            <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void apply()}
              disabled={busy || (!token && !nullSelected)}
            >
              Aplicar
            </button>
          </div>
        </footer>
      </div>
    </>,
    document.body,
  );
}
