/* Recall (Ctrl+E): statements executados, mais recente primeiro. O histórico
   vive em localStorage e nunca inclui DDL com IDENTIFIED BY. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../connections/Modal';
import { ConfirmDialog } from '../connections/ConfirmDialog';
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
  const [activeIndex, setActiveIndex] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return entries;
    return entries.filter(
      entry =>
        entry.sql.toLowerCase().includes(term) ||
        entry.connectionName.toLowerCase().includes(term),
    );
  }, [entries, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`#recall-opt-${activeIndex}`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <>
    <Modal
      title="Recall — statements executados"
      className="dialog--recall"
      onClose={onClose}
      footer={
        <div className="dialog__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setConfirmClear(true)}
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
          role="combobox"
          aria-expanded={filtered.length > 0}
          aria-controls="recall-list"
          aria-autocomplete="list"
          aria-activedescendant={
            filtered.length ? `recall-opt-${activeIndex}` : undefined
          }
          placeholder="filtrar por SQL ou conexão…"
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (!filtered.length) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActiveIndex(index => (index + 1) % filtered.length);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex(index => (index <= 0 ? filtered.length - 1 : index - 1));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              const entry = filtered[activeIndex] ?? filtered[0];
              if (entry) onPick(entry.sql);
            }
          }}
          aria-label="Filtrar histórico"
        />
      </label>
      {filtered.length ? (
        <div
          className="recall-list"
          id="recall-list"
          ref={listRef}
          role="listbox"
          aria-label="Statements executados"
        >
          {filtered.map((entry, index) => (
            <button
              type="button"
              role="option"
              id={`recall-opt-${index}`}
              aria-selected={index === activeIndex}
              className="recall-item"
              tabIndex={-1}
              key={`${entry.at}-${index}`}
              onMouseEnter={() => setActiveIndex(index)}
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
    {confirmClear && (
      <ConfirmDialog
        tone="danger"
        title="Limpar histórico"
        body="Apagar todos os statements salvos no histórico de execução?"
        confirmLabel="Limpar histórico"
        busy={false}
        onConfirm={() => {
          setConfirmClear(false);
          onClear();
        }}
        onClose={() => setConfirmClear(false)}
      />
    )}
    </>
  );
}
