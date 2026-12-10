import React, { useState } from 'react';
import { IconAlert, IconPlug, IconUnlock } from '../ui/icons';
import { Modal } from './Modal';
import type { PublicConnection } from './types';

type Props = {
  connection: PublicConnection;
  keyringAvailable: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (password: string, save: boolean) => void;
  onClose: () => void;
};

/** Prompt de senha para conexões sem senha guardada (CONNECTIONS.md §5). */
export function PasswordPrompt({ connection, keyringAvailable, busy, error, onSubmit, onClose }: Props) {
  const [password, setPassword] = useState('');
  const [save, setSave] = useState(false);

  const guardClose = () => {
    if (!busy) onClose();
  };
  const submit = () => {
    if (password.length && !busy) onSubmit(password, save);
  };

  return (
    <Modal
      small
      title={`Senha — ${connection.name}`}
      onClose={guardClose}
      footer={
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={guardClose} disabled={busy}>
            Cancelar
          </button>
          <button type="button" className="btn btn--primary" onClick={submit} disabled={busy || !password.length}>
            <IconPlug />
            Conectar
          </button>
        </div>
      }
    >
      {busy && <span className="busyline" />}
      <p className="dialog__lede">
        {connection.user}@{connection.connectString}
      </p>
      <label className="field">
        <span className="field__label">Senha</span>
        <input
          className="input input--mono"
          type="password"
          autoFocus
          value={password}
          onChange={e => setPassword(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={save} onChange={e => setSave(e.target.checked)} />
        Salvar senha nesta conexão
      </label>
      {save && !keyringAvailable && (
        <div className="notice notice--warn">
          <IconUnlock size={14} />
          <span>Keyring do sistema indisponível — a senha será guardada ofuscada.</span>
        </div>
      )}
      {error && (
        <div className="notice notice--danger" role="alert">
          <IconAlert />
          <span>{error}</span>
        </div>
      )}
    </Modal>
  );
}
