/* Recall (Ctrl+E): statements executados, mais recente primeiro. O histórico
   vive em localStorage e nunca inclui DDL com IDENTIFIED BY. */
import { useMemo, useState } from 'react';
import { Modal } from '../connections/Modal';
import { IconSearch, IconTerminal, IconTrash } from '../ui/icons';
import type { SqlHistoryEntry } from '../services/sqlHistory';

type Props = {
  entries: SqlHistoryEntry[];
  onPick: (sql: string) => void;
  onClear: () => void;
  onClose: () => void;
};

export function RecallDialog({ entries, onPick, onClear, onClose }: Props) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return entries;
    return entries.filter(
      entry =>
        entry.sql.toLowerCase().includes(term) ||
        entry.connectionName.toLowerCase().includes(term),
    );
  }, [entries, query]);

  return (
    <Modal
      title="Recall — statements executados"
      className="dialog--recall"
      onClose={onClose}
      footer={
        <div className="dialog__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClear}
            disabled={!entries.length}
          >
            <IconTrash size={13} />
            Limpar histórico
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Fechar
          </button>
        </div>
      }
    >
      <label className="settings__search recall__search">
        <IconSearch />
        <input
          type="search"
          autoFocus
          placeholder="filtrar por SQL ou conexão…"
          value={query}
          onChange={event => setQuery(event.target.value)}
          aria-label="Filtrar histórico"
        />
      </label>
      {filtered.length ? (
        <div className="recall-list" role="listbox" aria-label="Statements executados">
          {filtered.map((entry, index) => (
            <button
              type="button"
              role="option"
              aria-selected={false}
              className="recall-item"
              key={`${entry.at}-${index}`}
              onClick={() => onPick(entry.sql)}
              title="Inserir este SQL no cursor"
            >
              <span className="recall-item__sql">{entry.sql}</span>
              <span className="recall-item__meta">
                <IconTerminal size={11} />
                {entry.connectionName || 'sessão'}
                {entry.at ? ` · ${new Date(entry.at).toLocaleString('pt-BR')}` : ''}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="settings__empty">
          {entries.length ? 'Nenhum SQL corresponde ao filtro.' : 'Nenhum statement executado ainda.'}
        </p>
      )}
    </Modal>
  );
}
