import { useState } from 'react';
import { IconAlert } from '../ui/icons';
import { Modal } from './Modal';

type Props = {
  mode: 'new' | 'rename';
  initialName?: string;
  busy: boolean;
  error: string | null;
  onSubmit: (name: string) => void;
  onClose: () => void;
};

/** Criar/renomear pasta de conexões (CONNECTIONS.md §4 — um nível). */
export function FolderDialog({ mode, initialName = '', busy, error, onSubmit, onClose }: Props) {
  const [name, setName] = useState(initialName);
  const [field, setField] = useState<string | null>(null);

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setField('Informe um nome para a pasta.');
      return;
    }
    setField(null);
    onSubmit(trimmed);
  };

  const errorId = field ? 'folder-name-error' : undefined;
  return (
    <Modal
      small
      title={mode === 'new' ? 'Nova pasta' : 'Renomear pasta'}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="button" className="btn btn--primary" onClick={submit} disabled={busy}>
            {mode === 'new' ? 'Criar pasta' : 'Salvar'}
          </button>
        </div>
      }
    >
      {busy && <span className="busyline" />}
      {error && (
        <div className="notice notice--danger" role="alert">
          <IconAlert />
          <span>{error}</span>
        </div>
      )}
      <label className="field">
        <span className="field__label">Nome</span>
        <input
          className="input"
          value={name}
          autoFocus
          placeholder="PROD"
          aria-invalid={Boolean(field)}
          aria-describedby={errorId}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
        />
        {field && (
          <span className="field__error" id={errorId} role="alert">
            {field}
          </span>
        )}
      </label>
      <p className="field__hint">um nível — arraste conexões para dentro depois de criar</p>
    </Modal>
  );
}
