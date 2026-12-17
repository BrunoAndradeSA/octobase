/** Aba Modelo de uma view: cabeçalho, legenda, avisos e o SVG de joins.
    Não busca dados; recebe o ViewJoinGraph já lido pelo main. */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SchemaDiagram } from '../diagram/SchemaDiagram';
import { joinGraphToSchemaDiagram } from '../diagram/joinModel';
import type { LayoutMode } from '../diagram/layout';
import type { ViewJoinGraph, ViewJoinLink } from '../diagram/types';

export type JoinModelPanelProps = {
  owner: string;
  name: string;
  graph: ViewJoinGraph | null;
  loading: boolean;
  error: string | null;
  onOpenView?: (link: ViewJoinLink) => void;
  onRetry?: () => void;
};

const LAYOUT_OPTIONS: Array<{ value: LayoutMode; label: string }> = [
  { value: 'layered', label: 'Hierárquico' },
  { value: 'grid', label: 'Grade' },
  { value: 'circle', label: 'Círculo' },
];

const LEGEND: Array<{ type: string; label: string }> = [
  { type: 'inner', label: 'INNER' },
  { type: 'left', label: 'LEFT' },
  { type: 'right', label: 'RIGHT' },
  { type: 'full', label: 'FULL' },
  { type: 'cross', label: 'CROSS' },
  { type: 'where', label: 'WHERE' },
  { type: 'natural', label: 'NATURAL' },
  { type: 'using', label: 'USING' },
];

function JoinSkeleton(): JSX.Element {
  return (
    <div className="join-skeleton" role="status" aria-busy="true" aria-label="Carregando o Modelo de joins">
      <div className="join-skeleton__card" />
      <div className="join-skeleton__card" />
      <div className="join-skeleton__card" />
    </div>
  );
}

function joinCount(count: number): string {
  return `${count} ${count === 1 ? 'join' : 'joins'}`;
}

export function JoinModelPanel({
  owner,
  name,
  graph,
  loading,
  error,
  onOpenView,
  onRetry,
}: JoinModelPanelProps): JSX.Element {
  const [selected, setSelected] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('layered');
  const [manualPositions, setManualPositions] = useState(false);
  useEffect(() => {
    setSelected(null);
    setLayoutMode('layered');
    setManualPositions(false);
  }, [owner, name]);
  const handleManualPositions = useCallback((active: boolean) => setManualPositions(active), []);
  const diagram = useMemo(() => (graph ? joinGraphToSchemaDiagram(graph) : null), [graph]);
  const cycleLayout = () => setLayoutMode(previous =>
    previous === 'layered' ? 'grid' : previous === 'grid' ? 'circle' : 'layered');

  if (loading && !graph) return <JoinSkeleton />;

  if (error && !graph) {
    return (
      <div className="join-panel join-panel--state">
        <div className="notice notice--danger join-notice" role="alert">
          <div className="join-notice__body">
            <span className="join-notice__title">Falha ao ler o Modelo de {owner}.{name}</span>
            <span className="join-notice__detail">{error}</span>
            {onRetry && (
              <button type="button" className="btn" onClick={onRetry}>
                Tentar novamente
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!graph || !diagram) {
    return <JoinSkeleton />;
  }

  if (graph.nodes.length === 0) {
    return (
      <div className="join-panel join-panel--state">
        <div className="empty join-empty">
          <p className="empty__title">Nenhum join nesta view</p>
          <p className="join-empty__hint">
            A definição não tem fontes de join reconhecidas. Veja o Script da view ao lado.
          </p>
        </div>
        {graph.warnings.length > 0 && (
          <div className="notice notice--warn join-notice" role="status">
            <div className="join-notice__body">
              <span className="join-notice__title">Avisos do Modelo</span>
              <ul className="join-notice__list">
                {graph.warnings.map((warning, index) => (
                  <li key={`${index}-${warning}`}>{warning}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="join-panel">
      <div className="join-panel__head">
        <span className="join-panel__meta">
          {owner}.{name} · VIEW · {graph.nodes.length} nós · {joinCount(graph.edges.length)}
        </span>
        <span className="join-panel__hint">arraste as tabelas para organizar</span>
        {manualPositions && <span className="chip">livre</span>}
        {!graph.parsed && <span className="chip chip--warn">parcial</span>}
        {graph.truncated && <span className="chip chip--warn">truncado</span>}
        <div className="join-legend" role="list" aria-label="Tipos de join">
          {LEGEND.map(item => (
            <span
              key={item.type}
              className={`join-legend__chip join-legend__chip--${item.type}`}
              role="listitem"
            >
              {item.label}
            </span>
          ))}
        </div>
        <div className="join-layout">
          <label className="join-layout__label">
            <span>Layout</span>
            <select
              className="join-layout__select"
              value={layoutMode}
              onChange={event => setLayoutMode(event.target.value as LayoutMode)}
              title="Layout do Modelo de joins"
            >
              {LAYOUT_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn--ghost join-layout__cycle"
            onClick={cycleLayout}
            title="Reorganizar o diagrama no próximo layout"
          >
            Reorganizar
          </button>
        </div>
      </div>

      {graph.warnings.length > 0 && (
        <div className="notice notice--warn join-notice" role="status">
          <div className="join-notice__body">
            <span className="join-notice__title">Dicionário parcial</span>
            <ul className="join-notice__list">
              {graph.warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="join-panel__canvas">
        <SchemaDiagram
          diagram={diagram}
          selected={selected}
          onSelect={setSelected}
          focusToken={0}
          query=""
          variant="join"
          layoutMode={layoutMode}
          onManualPositionsChange={handleManualPositions}
          onOpenLink={table => {
            if (table.link) onOpenView?.(table.link);
          }}
        />
      </div>
    </div>
  );
}
