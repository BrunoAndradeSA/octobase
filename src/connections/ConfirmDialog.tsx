import React from 'react';
import { Modal } from './Modal';

type Props = {
  tone?: 'danger' | 'warn';
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** Ação alternativa (ex.: Commit e fechar ao lado de Rollback e fechar). */
  secondaryLabel?: string;
  busy: boolean;
  onConfirm: () => void;
  onSecondary?: () => void;
  onClose: () => void;
};

/** Confirmação destrutiva / guarda de transação pendente (CONNECTIONS.md §4 e §7). */
export function ConfirmDialog({
  tone = 'danger',
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancelar',
  secondaryLabel,
  busy,
  onConfirm,
  onSecondary,
  onClose,
}: Props) {
  return (
    <Modal
      small
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          {secondaryLabel && onSecondary && (
            <button type="button" className="btn" onClick={onSecondary} disabled={busy}>
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            className={tone === 'danger' ? 'btn btn--danger' : 'btn btn--primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </div>
      }
    >
      <div className="dialog__text">{body}</div>
    </Modal>
  );
}
