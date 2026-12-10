/** Sidebar do DER — Task 7.
    O índice é o caminho completo de teclado: lista até 200 tabelas,
    clique seleciona, duplo clique/Enter seleciona e centraliza no canvas.
    Nada de window/document durante o render. */

import React, { useEffect, useMemo, useState } from 'react';
import {
  buildTableIndex,
  filterTableIndex,
  relationsForTable,
  relationText,
} from './info';
import type {
  DiagramTabState,
  SchemaDiagram as SchemaDiagramModel,
  SchemaDiagramRelation,
} from './types';
import { IconDiagram, IconSearch, IconTable, IconX } from '../ui/icons';

export type DiagramInfoPanelProps = {
  owner: string;
  connectionName: string;
  diagram: DiagramTabState;
  onSelect: (table: string | null) => void;
  onFocusTable: (table: string) => void;
  onOpenSql: () => void;
};

/** Texto da legenda §5.8; os espaços duplos alinham a descrição como no spec. */
const LEGEND_ROWS = [
  'PK  chave primária',
  'FK  chave estrangeira',
  '*   NOT NULL',
  '—   relação interna',
  '- - relação desabilitada',
];

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** `relationText` devolve o texto base; §5.8 exige o sufixo na sidebar. */
function relationLine(
  relation: SchemaDiagramRelation,
  direction: 'out' | 'in',
): string {
  return relationText(relation, direction) + (relation.disabled ? ' (desabilitada)' : '');
}

/** Quantas tabelas o filtro alcança, mesmo além do limite de 200 do DOM. */
function countMatches(
  entries: ReturnType<typeof buildTableIndex>,
  query: string,
): number {
  return filterTableIndex(entries, query, Number.MAX_SAFE_INTEGER).length;
}

export function DiagramInfoPanel({
  owner,
  connectionName,
  diagram,
  onSelect,
  onFocusTable,
  onOpenSql,
}: DiagramInfoPanelProps): JSX.Element {
  const [query, setQuery] = useState('');
  /* Troca de owner reutiliza a sidebar: o filtro é específico do schema. */
  useEffect(() => {
    setQuery('');
  }, [owner]);
  const data = diagram.data;
  const index = useMemo(() => (data ? buildTableIndex(data) : []), [data]);
  const entries = useMemo(() => filterTableIndex(index, query), [index, query]);
  const matchCount = useMemo(() => countMatches(index, query), [index, query]);
  const truncated = matchCount > entries.length;

  const selectedEntry = diagram.selected !== null
    ? index.find(entry => entry.name === diagram.selected) ?? null
    : null;
  const selectedTable = data && diagram.selected !== null
    ? data.tables.find(table => table.name === diagram.selected) ?? null
    : null;
  const relations = data && diagram.selected !== null
    ? relationsForTable(data, diagram.selected)
    : { outgoing: [], incoming: [] };

  const externalFks = useMemo(
    () => (data
      ? data.tables.reduce(
        (total, table) => total + (Number.isFinite(table.externalFkCount) ? table.externalFkCount : 0),
        0,
      )
      : 0),
    [data],
  );

  const summary = data
    ? [
      owner,
      plural(data.tables.length, 'tabela', 'tabelas'),
      plural(data.relations.length, 'relação', 'relações'),
      ...(externalFks > 0 ? [plural(externalFks, 'FK externa', 'FKs externas')] : []),
    ].join(' · ')
    : `${owner} · ${diagram.loading ? 'consultando o dicionário…' : 'sem dados'}`;

  const firstEntry = entries[0];

  return (
    <section className="panel der-sidebar" aria-busy={diagram.loading}>
      <header className="panel__head">
        <div className="panel__titles">
          <IconDiagram size={15} />
          <span className="panel__title">Diagrama</span>
        </div>
        <span className="panel__meta" title={connectionName}>{connectionName}</span>
      </header>

      <div className="panel__body der-sidebar__body">
        <p className="der-sidebar__summary">{summary}</p>

        <div className="filter filter--mono">
          <IconSearch size={13} />
          <input
            value={query}
            placeholder="Filtrar tabela"
            aria-label="Filtrar tabelas do índice"
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                setQuery('');
                return;
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                if (firstEntry) onFocusTable(firstEntry.name);
              }
            }}
          />
          {query !== '' && (
            <button
              type="button"
              className="filter__clear"
              aria-label="Limpar filtro do índice"
              title="Limpar filtro"
              onClick={() => setQuery('')}
            >
              <IconX size={12} />
            </button>
          )}
        </div>

        {!data ? (
          <p className="der-sidebar__state">
            {diagram.loading
              ? 'Consultando o dicionário…'
              : diagram.error
                ? 'Dicionário indisponível.'
                : 'Sem dados do dicionário.'}
          </p>
        ) : index.length === 0 ? (
          <p className="der-sidebar__state">Nenhuma tabela no schema.</p>
        ) : entries.length === 0 ? (
          <p className="der-sidebar__state">
            Nenhuma tabela corresponde a “{query.trim()}”.
          </p>
        ) : (
          <nav className="der-index" aria-label={`Índice de tabelas do schema ${owner}`}>
            {entries.map(entry => {
              const isSelected = entry.name === diagram.selected;
              return (
                <button
                  type="button"
                  key={entry.name}
                  data-table={entry.name}
                  className={`der-index__row${isSelected ? ' is-selected' : ''}`}
                  aria-current={isSelected ? 'true' : undefined}
                  title={`${entry.name} — ${plural(entry.columns, 'coluna', 'colunas')}, ${
                    plural(entry.relations, 'relação', 'relações')
                  }. Enter centraliza no diagrama; clique seleciona.`}
                  onClick={() => onSelect(entry.name)}
                  onDoubleClick={() => onFocusTable(entry.name)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onFocusTable(entry.name);
                    }
                  }}
                >
                  <span className="der-index__name">{entry.name}</span>
                  <span className="der-index__meta">
                    {entry.columns} col · {entry.relations} rel
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        {truncated && (
          <p className="der-index__hint">
            Mostrando {entries.length} de {matchCount} — refine a busca para achar mais.
          </p>
        )}

        {data && selectedEntry && selectedTable ? (
          <section className="der-selected" aria-label={`Tabela selecionada ${selectedEntry.name}`}>
            <h3 className="der-sidebar__heading">Selecionada</h3>
            <p className="der-selected__line">
              {`${selectedEntry.name} · ${plural(selectedEntry.columns, 'coluna', 'colunas')}${
                selectedTable.primaryKey.length > 0
                  ? ` · PK ${selectedTable.primaryKey.join(', ')}`
                  : ' · sem PK'
              }`}
            </p>

            <div className="der-rel-group">
              <h4 className="der-rel-label">Relações de saída:</h4>
              {relations.outgoing.length > 0 ? (
                <ul className="der-rel-list">
                  {relations.outgoing.map(relation => (
                    <li
                      key={`out-${relation.id}`}
                      className={`der-rel${relation.disabled ? ' der-rel--disabled' : ''}`}
                    >
                      {relationLine(relation, 'out')}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="der-rel der-rel--none">—</p>
              )}
            </div>

            <div className="der-rel-group">
              <h4 className="der-rel-label">Relações de entrada:</h4>
              {relations.incoming.length > 0 ? (
                <ul className="der-rel-list">
                  {relations.incoming.map(relation => (
                    <li
                      key={`in-${relation.id}`}
                      className={`der-rel${relation.disabled ? ' der-rel--disabled' : ''}`}
                    >
                      {relationLine(relation, 'in')}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="der-rel der-rel--none">—</p>
              )}
            </div>
          </section>
        ) : data && data.tables.length > 0 ? (
          <p className="der-sidebar__state">
            Selecione uma tabela no diagrama ou no índice.
          </p>
        ) : null}

        <section className="der-legend" aria-label="Legenda do diagrama">
          <h3 className="der-sidebar__heading">Legenda</h3>
          {LEGEND_ROWS.map(row => (
            <span className="der-legend__row" key={row}>{row}</span>
          ))}
          <p className="der-legend__note">FK externa não é desenhada (fora do schema)</p>
        </section>

        <footer className="der-sidebar__footer">
          <button type="button" className="btn" onClick={onOpenSql}>
            <IconTable size={13} />
            Ir para SQL Window
          </button>
        </footer>
      </div>
    </section>
  );
}
