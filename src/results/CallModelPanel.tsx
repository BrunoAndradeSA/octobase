/** Aba Modelo de package/procedure/function: árvore de chamadas PL/SQL com
    expansão de um nível por clique. O painel busca a raiz e as expansões; o
    cache em memória sobrevive à troca de abas. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SchemaDiagram } from '../diagram/SchemaDiagram';
import { callGraphToSchemaDiagram, mergeCallExpansion } from '../diagram/callModel';
import {
  callGraphKey,
  clearCachedCallGraph,
  loadCachedCallGraph,
  saveCachedCallGraph,
} from '../diagram/callGraphCache';
import type { LayoutMode } from '../diagram/layout';
import type {
  CallExpansion,
  CallGraph,
  CallNode,
  CallTarget,
} from '../diagram/types';

export type CallModelPanelProps = {
  tabId: string;
  owner: string;
  name: string;
  type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION';
  loadGraph: (
    owner: string,
    name: string,
    type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION',
  ) => Promise<{ ok: true; graph: CallGraph } | { ok: false; error: string }>;
  loadExpand: (
    target: CallTarget,
  ) => Promise<{ ok: true; expansion: CallExpansion } | { ok: false; error: string }>;
};

const LAYOUT_OPTIONS: Array<{ value: LayoutMode; label: string }> = [
  { value: 'layered', label: 'Hierárquico' },
  { value: 'grid', label: 'Grade' },
  { value: 'circle', label: 'Círculo' },
];

function CallSkeleton(): JSX.Element {
  return (
    <div className="join-skeleton" role="status" aria-busy="true" aria-label="Carregando o Modelo de chamadas">
      <div className="join-skeleton__card" />
      <div className="join-skeleton__card" />
      <div className="join-skeleton__card" />
    </div>
  );
}

function callCount(graph: CallGraph): number {
  return graph.edges.filter(edge => edge.type === 'CALLS').length;
}

export function CallModelPanel({
  tabId,
  owner,
  name,
  type,
  loadGraph,
  loadExpand,
}: CallModelPanelProps): JSX.Element {
  const cacheKey = callGraphKey(tabId, owner, name, type);
  const [graph, setGraph] = useState<CallGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandError, setExpandError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('layered');
  const [manualPositions, setManualPositions] = useState(false);
  const [expanding, setExpanding] = useState<ReadonlySet<string>>(() => new Set());
  const expandingRef = useRef<Set<string>>(new Set());
  const [refreshToken, setRefreshToken] = useState(0);
  const loadGraphRef = useRef(loadGraph);
  const graphRef = useRef<CallGraph | null>(null);
  const cacheKeyRef = useRef(cacheKey);
  cacheKeyRef.current = cacheKey;

  useEffect(() => {
    loadGraphRef.current = loadGraph;
  }, [loadGraph]);
  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);

  useEffect(() => {
    let cancelled = false;
    setSelected(null);
    setExpandError(null);
    setExpanding(new Set());
    expandingRef.current.clear();
    const cached = loadCachedCallGraph(cacheKey);
    if (cached) {
      graphRef.current = cached;
      setGraph(cached);
      setLoading(false);
      setError(null);
      return;
    }
    graphRef.current = null;
    setGraph(null);
    setLoading(true);
    setError(null);
    loadGraphRef.current(owner, name, type)
      .then(result => {
        if (cancelled) return;
        if (result.ok) {
          graphRef.current = result.graph;
          setGraph(result.graph);
          saveCachedCallGraph(cacheKey, result.graph);
          setError(null);
        } else {
          graphRef.current = null;
          setGraph(null);
          setError(result.error);
        }
        setLoading(false);
      })
      .catch((e: any) => {
        if (cancelled) return;
        graphRef.current = null;
        setGraph(null);
        setError(String(e?.message ?? e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // A key/refreshToken governam a busca; os loaders podem mudar de identidade.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, refreshToken]);

  const handleManualPositions = useCallback((active: boolean) => {
    setManualPositions(active);
  }, []);

  const refresh = useCallback(() => {
    clearCachedCallGraph(cacheKey);
    graphRef.current = null;
    setGraph(null);
    setSelected(null);
    setExpanding(new Set());
    expandingRef.current.clear();
    setExpandError(null);
    setError(null);
    setLoading(true);
    setRefreshToken(token => token + 1);
  }, [cacheKey]);

  const expand = useCallback(async (node: CallNode) => {
    if (!node.expandable || node.expanded) return;
    if (expandingRef.current.has(node.key)) return;
    expandingRef.current.add(node.key);
    setExpandError(null);
    setExpanding(previous => new Set(previous).add(node.key));
    try {
      const result = await loadExpand({
        owner: node.owner,
        packageName: node.packageName,
        name: node.name,
        kind: node.kind === 'ROUTINE' ? 'ROUTINE' : node.kind as any,
      });
      /* O usuário pode trocar de objeto/aba durante a busca; não misture a
         expansão antiga no grafo novo. */
      if (cacheKeyRef.current !== cacheKey) return;
      const current = graphRef.current;
      if (!current) return;
      if (result.ok) {
        const merged = mergeCallExpansion(current, result.expansion, node.key);
        graphRef.current = merged;
        setGraph(merged);
        saveCachedCallGraph(cacheKey, merged);
      } else {
        setExpandError(result.error);
      }
    } catch (e: any) {
      if (cacheKeyRef.current === cacheKey) {
        setExpandError(String(e?.message ?? e));
      }
    } finally {
      expandingRef.current.delete(node.key);
      setExpanding(previous => {
        const next = new Set(previous);
        next.delete(node.key);
        return next;
      });
    }
  }, [cacheKey, loadExpand]);

  const selectNode = useCallback((key: string | null) => {
    setSelected(key);
    if (!key || !graphRef.current) return;
    const node = graphRef.current.nodes.find(item => item.key === key);
    if (node?.expandable && !node.expanded) {
      void expand(node);
    }
  }, [expand]);

  const diagram = useMemo(
    () => (graph ? callGraphToSchemaDiagram(graph, expanding) : null),
    [graph, expanding],
  );

  if (loading && !graph) return <CallSkeleton />;

  if (error && !graph) {
    return (
      <div className="join-panel join-panel--state">
        <div className="notice notice--danger join-notice" role="alert">
          <div className="join-notice__body">
            <span className="join-notice__title">Falha ao ler as chamadas de {owner}.{name}</span>
            <span className="join-notice__detail">{error}</span>
            <button type="button" className="btn" onClick={refresh}>Tentar novamente</button>
          </div>
        </div>
      </div>
    );
  }

  if (!graph || !diagram) return <CallSkeleton />;

  const calls = callCount(graph);
  const empty = graph.nodes.length <= 1 && graph.edges.length === 0;

  return (
    <div className="join-panel call-panel">
      <div className="join-panel__head">
        <span className="join-panel__meta">
          {owner}.{name} · {type} · {graph.nodes.length} nós · {calls} chamada(s)
        </span>
        <span className="join-panel__hint">clique num nó para expandir</span>
        {manualPositions && <span className="chip">livre</span>}
        <div className="join-legend" role="list" aria-label="Tipos de aresta">
          <span
            className="join-legend__chip join-legend__chip--left"
            role="listitem"
            title="CALLS: chamador → chamado"
          >
            CALLS
          </span>
          <span
            className="join-legend__chip join-legend__chip--inner"
            role="listitem"
            title="DECLARES: package → membro"
          >
            DECLARES
          </span>
        </div>
        <div className="join-layout">
          <label className="join-layout__label">
            <span>Layout</span>
            <select
              className="join-layout__select"
              value={layoutMode}
              onChange={event => setLayoutMode(event.target.value as LayoutMode)}
              title="Layout do Modelo de chamadas"
            >
              {LAYOUT_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn--ghost join-layout__cycle"
            onClick={() => setLayoutMode(previous =>
              previous === 'layered' ? 'grid' : previous === 'grid' ? 'circle' : 'layered')}
            title="Reorganizar o diagrama no próximo layout"
          >
            Reorganizar
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={refresh}
            title="Atualizar o grafo de chamadas"
          >
            Atualizar
          </button>
        </div>
      </div>

      {(graph.warnings.length > 0 || expandError) && (
        <div className="notice notice--warn join-notice" role="status">
          <div className="join-notice__body">
            <span className="join-notice__title">Chamadas parciais</span>
            <ul className="join-notice__list">
              {expandError && <li>{expandError}</li>}
              {graph.warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {empty ? (
        <div className="empty join-empty">
          <p className="empty__title">Nenhuma chamada encontrada</p>
          <p className="join-empty__hint">A rotina não chamou subprogramas reconhecidos.</p>
        </div>
      ) : (
        <div className="join-panel__canvas">
          <SchemaDiagram
            diagram={diagram}
            selected={selected}
            onSelect={selectNode}
            focusToken={0}
            query=""
            variant="call"
            layoutMode={layoutMode}
            onManualPositionsChange={handleManualPositions}
          />
        </div>
      )}
    </div>
  );
}
