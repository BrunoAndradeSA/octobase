/** Painel DER — Task 7.
    O canvas é a Task 6;
    aqui ficam header, filtro, estados e composição. Nada de window/document
    durante o render. */

import React, { useEffect, useMemo, useState } from 'react';
import { SchemaDiagram } from './SchemaDiagram';
import type { DiagramTabState, SchemaDiagram as SchemaDiagramModel } from './types';
import { IconAlert, IconDiagram, IconRefresh, IconSearch, IconX } from '../ui/icons';

export type DiagramWindowProps = {
  owner: string;
  connectionName: string;
  session: { user: string; db: string };
  diagram: DiagramTabState;
  serverKilled: boolean;
  headerTabs?: React.ReactNode;
  onRefresh: () => void;
  onSelect: (table: string | null) => void;
  onFocusTable: (table: string) => void;
};

/** Linhas por card no skeleton de primeira carga (§5.9). */
const SKELETON_LINES = [4, 3, 5] as const;

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Hora local HH:MM; SSR usa o fuso do processo, como a SQL Window. */
function formatClock(epoch: number | null | undefined): string | null {
  if (epoch === null || epoch === undefined || !Number.isFinite(epoch)) return null;
  const date = new Date(epoch);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Busca §5.7 em nome de tabela ou de coluna, em ordem alfabética. */
function matchingTables(diagram: SchemaDiagramModel, query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const names: string[] = [];
  for (const table of diagram.tables) {
    if (
      table.name.toLowerCase().includes(needle) ||
      table.columns.some(column => column.name.toLowerCase().includes(needle))
    ) {
      names.push(table.name);
    }
  }
  return names.sort(compareNames);
}

function DiagramSkeleton({ owner }: { owner: string }): JSX.Element {
  return (
    <div
      className="der-skeleton"
      role="status"
      aria-label={`Consultando o dicionário de ${owner}`}
    >
      {SKELETON_LINES.map((lines, index) => (
        <div className="der-skeleton__card" key={index} aria-hidden="true">
          <div className="der-skeleton__head" />
          {Array.from({ length: lines }, (_, line) => (
            <div className="der-skeleton__line" key={line} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function DiagramWindow({
  owner,
  connectionName,
  session,
  diagram,
  serverKilled,
  headerTabs,
  onRefresh,
  onSelect,
  onFocusTable,
}: DiagramWindowProps): JSX.Element {
  const [query, setQuery] = useState('');
  /* Troca de owner reutiliza o painel: a busca é específica do schema. */
  useEffect(() => {
    setQuery('');
  }, [owner]);
  const data = diagram.data;
  const matches = useMemo(
    () => (data ? matchingTables(data, query) : []),
    [data, query],
  );

  const clock = formatClock(diagram.fetchedAt ?? data?.fetchedAt ?? null);
  const metaParts = [owner];
  if (data) {
    metaParts.push(plural(data.tables.length, 'tabela', 'tabelas'));
    metaParts.push(plural(data.relations.length, 'relação', 'relações'));
    if (clock !== null) metaParts.push(`atualizado ${clock}`);
    if (query.trim() !== '') {
      metaParts.push(plural(matches.length, 'tabela filtrada', 'tabelas filtradas'));
    }
  } else {
    metaParts.push(diagram.loading ? 'consultando o dicionário…' : 'sem dados');
  }
  const meta = metaParts.join(' · ');
  const hasError = diagram.error !== null && diagram.error !== undefined;
  const refreshDisabled = serverKilled || diagram.loading;

  return (
    /* `.panel--session` desenha o filete com `--session-color` (fallback
       `--accent`); a cor da conexão é herdada do contexto, pois não faz parte
       desta interface. */
    <section
      className="panel panel--strong panel--session der-window"
      style={{ '--i': 0 } as React.CSSProperties}
      aria-busy={diagram.loading}
      title={`${connectionName} · ${session.user}@${session.db}`}
    >
      {diagram.loading && data && <span className="busyline" aria-hidden="true" />}

      <header className="der-header">
        {headerTabs ? (
          <div className="der-header__tabs">{headerTabs}</div>
        ) : (
          <div className="der-header__titles">
            <IconDiagram size={16} />
            <span className="der-header__title" title="Modelo — Diagrama Entidade-Relacionamento">Modelo</span>
            <span className="sessionlabel" title={connectionName}>{connectionName}</span>
            <span className="der-header__meta" title={`${session.user}@${session.db}`}>
              {meta}
            </span>
            {diagram.stale && <span className="chip chip--warn">desatualizado</span>}
          </div>
        )}

        <div className="der-toolbar">
          <div className="filter filter--mono">
            <IconSearch size={13} />
            <input
              value={query}
              placeholder="Filtrar tabela ou coluna"
              aria-label="Filtrar tabelas ou colunas no diagrama"
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  setQuery('');
                  return;
                }
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (matches.length > 0) onFocusTable(matches[0]);
                }
              }}
            />
            {query !== '' && (
              <button
                type="button"
                className="filter__clear"
                aria-label="Limpar filtro do diagrama"
                title="Limpar filtro"
                onClick={() => setQuery('')}
              >
                <IconX size={12} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="btn der-refresh"
            disabled={refreshDisabled}
            onClick={onRefresh}
            title={serverKilled ? 'Sessão encerrada pelo servidor' : 'Reconsultar o dicionário'}
          >
            <IconRefresh size={14} />
            Atualizar
          </button>
        </div>
      </header>

      {serverKilled && (
        <div className="session-killed" role="alert">
          <IconAlert size={14} />
          <span>Conexão encerrada pelo servidor. Feche esta aba e abra uma nova sessão.</span>
        </div>
      )}

      <div className="der-body">
        {hasError && (
          <div className="notice notice--danger der-notice" role="alert">
            <IconAlert size={15} />
            <div className="der-notice__body">
              <span className="der-notice__title">Falha ao ler o dicionário de {owner}</span>
              <span className="der-notice__detail">{diagram.error}</span>
              <button type="button" className="btn" disabled={serverKilled} onClick={onRefresh}>
                <IconRefresh size={13} />
                Tentar novamente
              </button>
            </div>
          </div>
        )}

        {data && data.warnings.length > 0 && (
          <div className="notice notice--warn der-notice" role="status">
            <IconAlert size={15} />
            <div className="der-notice__body">
              <span className="der-notice__title">Dicionário parcial</span>
              <ul className="der-notice__list">
                {data.warnings.map((warning, index) => (
                  <li key={`${index}-${warning}`}>{warning}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {diagram.loading && !data && !hasError ? (
          <DiagramSkeleton owner={owner} />
        ) : data && data.tables.length === 0 ? (
          <div className="empty der-empty">
            <div className="empty__art" aria-hidden="true">
              <IconDiagram size={28} />
            </div>
            <div>
              <p className="empty__title">Nenhuma tabela em {owner}</p>
              <p className="der-empty__hint">
                O Modelo lista apenas tabelas do usuário da conexão; views, sinônimos e outros
                schemas ficam fora.
              </p>
              <div className="der-empty__actions">
                <button
                  type="button"
                  className="btn"
                  disabled={refreshDisabled}
                  onClick={onRefresh}
                >
                  <IconRefresh size={14} />
                  Atualizar
                </button>
              </div>
            </div>
          </div>
        ) : data ? (
          <div className="der-canvas">
            <SchemaDiagram
              diagram={data}
              selected={diagram.selected}
              onSelect={onSelect}
              focusToken={diagram.focusToken}
              query={query}
            />
          </div>
        ) : !diagram.loading && !hasError ? (
          <div className="empty der-empty">
            <div className="empty__art" aria-hidden="true">
              <IconDiagram size={28} />
            </div>
            <div>
              <p className="empty__title">Diagrama de {owner} não carregado</p>
              <p className="der-empty__hint">Use Atualizar para consultar o dicionário.</p>
              <div className="der-empty__actions">
                <button
                  type="button"
                  className="btn"
                  disabled={refreshDisabled}
                  onClick={onRefresh}
                >
                  <IconRefresh size={14} />
                  Atualizar
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
