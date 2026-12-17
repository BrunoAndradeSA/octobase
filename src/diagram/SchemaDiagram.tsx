/** Renderer SVG do DER — Task 6.
    O layout (Task 4) e o viewport (Task 5) são puros;
    este arquivo só guarda `view` e desenha. Nada de window/document no render. */

import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  applySchemaDiagramPositions,
  buildSchemaDiagramLayout,
  CARD_W,
  HEADER_H,
  MAX_VISIBLE_COLUMNS,
  PAD_Y,
  ROW_H,
  type LayoutEdge,
  type LayoutTable,
} from './layout';
import { placeEdgeLabels, type LabelBox, type LabelPlacement } from './labelLayout';
import {
  clearJoinPositions,
  joinPositionKey,
  loadJoinPositions,
  saveJoinPositions,
  type JoinPosition,
} from './joinPositions';
import type {
  SchemaDiagram,
  SchemaDiagramColumn,
  SchemaDiagramRelation,
  SchemaDiagramTable,
} from './types';
import {
  fitView,
  intersects,
  panBy,
  visibleWorldRect,
  zoomAt,
  type View,
  type ViewportSize,
} from './viewport';

export type SchemaDiagramProps = {
  diagram: SchemaDiagram;
  selected: string | null;
  onSelect: (table: string | null) => void;
  focusToken: number;
  query: string;
  /** Para SSR/testes; no browser o stage mede com ResizeObserver. */
  viewport?: { width: number; height: number };
  /** 'er' (default) mantém o DER; 'join' é o grafo de joins das views. */
  variant?: 'er' | 'join' | 'call';
  /** Re-layout da variante join: hierárquico, grade ou círculo. */
  layoutMode?: 'layered' | 'grid' | 'circle';
  /** Abre o diagrama de uma view referenciada (duplo clique/ícone). */
  onOpenLink?: (table: SchemaDiagramTable) => void;
  /** Informa se há posições livres (arrastadas) ativas. */
  onManualPositionsChange?: (active: boolean) => void;
};

type TooltipState = {
  relation: SchemaDiagramRelation;
  x: number;
  y: number;
};

type PanState = {
  pointerId: number;
  startX: number;
  startY: number;
  startView: View;
  moved: boolean;
};

type CardDragState = {
  name: string;
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
  positions: Map<string, JoinPosition>;
  lastPositions: Map<string, JoinPosition>;
};

const SSR_VIEWPORT: ViewportSize = { width: 1200, height: 800 };
/** Padding do fit; §8.2 usa 64px totais (32 por lado). */
const FIT_PADDING = 32;
/** §5.6: abaixo de 0.55 só o header; abaixo de 0.25 o nome pode sumir. */
const LOD_ZOOM = 0.55;
const HEADER_NAME_ZOOM = 0.25;
/** §5.7: foco vindo do índice nunca fica menor que 70%. */
const FOCUS_MIN_ZOOM = 0.7;
/** §8.3: abaixo de 80 cards o culling é uma otimização transparente. */
const CULL_THRESHOLD = 80;
const STAGGER_LIMIT = 16;
/** Um pouco acima dos 180ms do transition de fit/foco em diagram.css. */
const EASE_MS = 200;

const CARD_PAD_X = 10;
const CARD_RADIUS = 13;
const NAME_FONT = 11;
const HEADER_FONT = 12;
const TYPE_FONT = 10;
/** Geist Mono: avanço horizontal ≈ 0.6em. */
const MONO_RATIO = 0.6;
const TYPE_MAX_W = 118;
const KEY_W = 21;
const KEY_H = 12;
const KEY_GAP = 3;
const STAR_W = 7;
const STAR_GAP = 6;
const TOOLTIP_GAP = 14;
const TOOLTIP_MAX_W = 320;
const TOOLTIP_RESERVE_H = 96;

const HIDDEN_HINT =
  'Use o índice de tabelas na barra lateral para navegar por todas as tabelas.';
const JOIN_HIDDEN_HINT =
  'Use o zoom e arraste para navegar. Duplo clique numa view abre o diagrama dela.';
const JOIN_LABEL_ZOOM = 0.55;
const JOIN_HIDE_LABEL_ZOOM = 0.35;

const JOIN_KIND_SHORT: Record<string, string> = {
  TABLE: 'TABLE',
  VIEW: 'VIEW',
  'MATERIALIZED VIEW': 'MV',
  SYNONYM: 'SYN',
  CTE: 'CTE',
  SUBQUERY: 'SUB',
  FUNCTION: 'FN',
  DERIVED: 'DER',
  PACKAGE: 'PKG',
  PROCEDURE: 'PROC',
  ROUTINE: 'ROT',
  EXTERNAL: 'EXT',
  UNRESOLVED: '?',
};

const JOIN_TYPE_TEXT: Record<string, string> = {
  INNER: 'INNER JOIN',
  LEFT: 'LEFT JOIN',
  RIGHT: 'RIGHT JOIN',
  FULL: 'FULL JOIN',
  CROSS: 'CROSS JOIN',
  NATURAL: 'NATURAL JOIN',
  USING: 'USING',
  WHERE: 'WHERE',
};

function normalizeViewport(viewport: ViewportSize | undefined): ViewportSize {
  const width = viewport && Number.isFinite(viewport.width) && viewport.width > 0
    ? viewport.width
    : SSR_VIEWPORT.width;
  const height = viewport && Number.isFinite(viewport.height) && viewport.height > 0
    ? viewport.height
    : SSR_VIEWPORT.height;
  return { width, height };
}

/** `useId` no React 18 rende `:r0:`; `url(#...)` precisa de id seguro. */
function sanitizeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '');
}

/** Aproximação de largura em Geist Mono, suficiente para truncar antes do SVG. */
function textWidth(value: string, fontSize: number): number {
  return value.length * fontSize * MONO_RATIO;
}

function fitText(value: string, maxWidth: number, fontSize: number): string {
  if (value.length === 0) return value;
  const perChar = fontSize * MONO_RATIO;
  const maxChars = Math.max(1, Math.floor(maxWidth / perChar));
  if (value.length <= maxChars) return value;
  if (maxChars <= 1) return '…';
  return `${value.slice(0, maxChars - 1)}…`;
}

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function tableLabel(table: SchemaDiagramTable, relationCount: number): string {
  return `Tabela ${table.name}, ${countLabel(table.columns.length, 'coluna', 'colunas')}, ${countLabel(relationCount, 'relação', 'relações')}`;
}

function joinNodeLabel(table: SchemaDiagramTable, relationCount: number): string {
  const label = table.label ?? table.name;
  const kind = table.kind ?? 'TABLE';
  const link = table.link ? ', link para abrir o diagrama' : '';
  return `Nó ${label}, tipo ${kind}, ${countLabel(relationCount, 'join', 'joins')}${link}`;
}

function joinTypeText(type: string | undefined): string {
  return JOIN_TYPE_TEXT[type ?? ''] ?? 'JOIN';
}

function callNodeLabel(table: SchemaDiagramTable, relationCount: number): string {
  const label = table.label ?? table.name;
  const kind = table.kind ?? 'ROUTINE';
  const expand = table.expandable && !table.expanded ? ', expansível' : '';
  return `Rotina ${label}, tipo ${kind}, ${countLabel(relationCount, 'chamada', 'chamadas')}${expand}`;
}

function relationTooltip(relation: SchemaDiagramRelation): string {
  if (relation.kind === 'call' || relation.kind === 'declares') {
    return relation.label ?? (relation.kind === 'call' ? 'calls' : 'declares');
  }
  if (relation.kind === 'join') {
    const type = joinTypeText(relation.joinType);
    const condition = relation.condition ? ` · ${relation.condition}` : '';
    return `${type}${condition}`;
  }
  const source = `${relation.source}(${relation.sourceColumns.join(', ')})`;
  const target = `${relation.target}(${relation.targetColumns.join(', ')})`;
  return `${source} → ${target}`;
}

/** Header com os cantos de cima arredondados e a base reta. */
function headerPath(x: number, y: number, width: number, height: number): string {
  const r = CARD_RADIUS;
  return [
    `M ${x + r} ${y}`,
    `H ${x + width - r}`,
    `Q ${x + width} ${y} ${x + width} ${y + r}`,
    `V ${y + height}`,
    `H ${x}`,
    `V ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    'Z',
  ].join(' ');
}

function safeTimeoutClear(timer: number | null): void {
  if (timer !== null && typeof window !== 'undefined') window.clearTimeout(timer);
}

function safeFrameCancel(frame: number | null): void {
  if (frame !== null && typeof window !== 'undefined') window.cancelAnimationFrame(frame);
}

function sameDeps(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

export function SchemaDiagram({
  diagram,
  selected,
  onSelect,
  focusToken,
  query,
  viewport,
  variant: variantProp,
  layoutMode: layoutModeProp,
  onOpenLink,
  onManualPositionsChange,
}: SchemaDiagramProps): JSX.Element {
  const variant = variantProp ?? diagram.variant ?? 'er';
  const isJoin = variant === 'join';
  const isCall = variant === 'call';
  const layoutMode = layoutModeProp ?? 'layered';
  const positionKey = isJoin && diagram.view
    ? joinPositionKey(diagram.view.owner, diagram.view.name)
    : isCall && diagram.call
      ? joinPositionKey(diagram.call.owner, diagram.call.name)
      : '';
  const [manualPositions, setManualPositions] = useState<Map<string, JoinPosition>>(
    () => (positionKey ? loadJoinPositions(positionKey) : new Map()),
  );
  const [draggingName, setDraggingName] = useState<string | null>(null);
  const rawId = sanitizeId(useId()) || 'default';
  const gridId = `der-grid-${rawId}`;
  const hintId = `der-hint-${rawId}`;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<ViewportSize>(() => normalizeViewport(viewport));
  const [measured, setMeasured] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [easing, setEasing] = useState(false);
  const [panning, setPanning] = useState(false);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [intro, setIntro] = useState(true);

  useEffect(() => {
    if (!intro) return;
    const timer = window.setTimeout(() => setIntro(false), 900);
    return () => window.clearTimeout(timer);
  }, [intro]);

  const easingTimerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const pendingViewRef = useRef<View | null>(null);
  const tooltipFrameRef = useRef<number | null>(null);
  const tooltipPendingRef = useRef<TooltipState | null>(null);
  const tooltipDelayRef = useRef<number | null>(null);
  const tooltipShownRef = useRef(false);
  const tooltipCandidateRef = useRef<TooltipState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const manualPositionsRef = useRef(manualPositions);
  const cardDragRef = useRef<CardDragState | null>(null);
  const dragFrameRef = useRef<number | null>(null);
  const pendingPositionsRef = useRef<Map<string, JoinPosition> | null>(null);
  const labelPlacementsRef = useRef<Map<string, LabelPlacement>>(new Map());
  const cardElementCacheRef = useRef(
    new Map<string, { deps: unknown[]; element: JSX.Element }>(),
  );
  const edgeElementCacheRef = useRef(
    new Map<string, { deps: unknown[]; element: JSX.Element }>(),
  );
  const suppressClickRef = useRef(false);
  const fittedRef = useRef(false);
  const fittedEmptyRef = useRef(false);
  const fitOwner = diagram.view?.owner ?? diagram.call?.owner ?? diagram.owner;
  const fitName = diagram.view?.name ?? diagram.call?.name ?? '';
  const fitKey = `${diagram.variant ?? 'er'}:${fitOwner}:${fitName}:${layoutMode}`;
  const lastFitKeyRef = useRef(fitKey);
  const lastFocusTokenRef = useRef(focusToken);
  const lastBoundsKeyRef = useRef('');
  const nodeSignature = diagram.tables.map(table => table.name).sort().join('\u0000');
  const lastNodeSignatureRef = useRef(nodeSignature);
  const lastSignatureKeyRef = useRef(positionKey);
  const lastPositionKeyRef = useRef(positionKey);
  const lastLayoutModeRef = useRef(layoutMode);

  function hideTooltip(): void {
    safeTimeoutClear(tooltipDelayRef.current);
    tooltipDelayRef.current = null;
    safeFrameCancel(tooltipFrameRef.current);
    tooltipFrameRef.current = null;
    tooltipPendingRef.current = null;
    tooltipCandidateRef.current = null;
    tooltipShownRef.current = false;
    setTooltip(null);
  }

  const diagramVariant = diagram.variant;
  const baseLayout = useMemo(
    () => buildSchemaDiagramLayout(diagram, {
      expandedTables: expanded,
      layout: layoutMode,
    }),
    // O layout só lê tables/relations/variant do diagrama; identidade do objeto
    // muda a cada patch da aba e recomputaria o grafo inteiro sem necessidade.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [diagram.tables, diagram.relations, diagramVariant, expanded, layoutMode],
  );
  const layout = useMemo(
    () => manualPositions.size > 0
      ? applySchemaDiagramPositions(baseLayout, diagram.relations, manualPositions)
      : baseLayout,
    [baseLayout, diagram.relations, manualPositions],
  );
  const [view, setView] = useState<View>(
    () => fitView(layout.bounds, stageSize, FIT_PADDING, 1),
  );
  const viewRef = useRef(view);
  viewRef.current = view;

  const tableModels = useMemo(() => {
    const map = new Map<string, SchemaDiagramTable>();
    for (const table of diagram.tables) {
      if (!map.has(table.name)) map.set(table.name, table);
    }
    return map;
  }, [diagram.tables]);

  const relationCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const relation of diagram.relations) {
      counts.set(relation.source, (counts.get(relation.source) ?? 0) + 1);
      if (relation.target !== relation.source) {
        counts.set(relation.target, (counts.get(relation.target) ?? 0) + 1);
      }
    }
    return counts;
  }, [diagram.relations]);

  const callRelationCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const relation of diagram.relations) {
      if (relation.kind !== 'call') continue;
      counts.set(relation.source, (counts.get(relation.source) ?? 0) + 1);
      if (relation.target !== relation.source) {
        counts.set(relation.target, (counts.get(relation.target) ?? 0) + 1);
      }
    }
    return counts;
  }, [diagram.relations]);

  const needle = query.trim().toLowerCase();
  const queryActive = needle.length > 0;
  const matches = useMemo(() => {
    const tables = new Set<string>();
    const columns = new Map<string, Set<string>>();
    if (needle.length === 0) return { tables, columns };
    for (const table of diagram.tables) {
      const tableHit = table.name.toLowerCase().includes(needle);
      const columnHits = new Set<string>();
      for (const column of table.columns) {
        if (column.name.toLowerCase().includes(needle)) columnHits.add(column.name);
      }
      if (tableHit || columnHits.size > 0) tables.add(table.name);
      if (columnHits.size > 0) columns.set(table.name, columnHits);
    }
    return { tables, columns };
  }, [diagram.tables, needle]);

  const selectionActive = selected !== null && layout.tables.has(selected);
  const connected = useMemo(() => {
    const names = new Set<string>();
    if (selected === null) return names;
    names.add(selected);
    for (const relation of diagram.relations) {
      if (relation.source === selected) names.add(relation.target);
      if (relation.target === selected) names.add(relation.source);
    }
    return names;
  }, [diagram.relations, selected]);

  const boundsKey = `${layout.bounds.x},${layout.bounds.y},${layout.bounds.w},${layout.bounds.h}`;

  /* Call graph: expansões mudam os limites; reenquadra para os nós novos não
     nascerem fora da viewport. Arrasto livre e pan/zoom manuais são preservados. */
  useEffect(() => {
    if (lastBoundsKeyRef.current === boundsKey) return;
    const hadBounds = lastBoundsKeyRef.current !== '';
    lastBoundsKeyRef.current = boundsKey;
    if (!hadBounds || !isCall) return;
    if (draggingName !== null || manualPositions.size > 0) return;
    if (!measured || stageSize.width <= 0 || stageSize.height <= 0) return;
    setView(fitView(layout.bounds, stageSize, FIT_PADDING, 1));
  }, [boundsKey, isCall, draggingName, manualPositions, measured, stageSize, layout.bounds]);

  const selectedRelations = useMemo(() => {
    const ids = new Set<string>();
    if (selected === null) return ids;
    for (const relation of diagram.relations) {
      if (relation.source === selected || relation.target === selected) ids.add(relation.id);
    }
    return ids;
  }, [diagram.relations, selected]);

  /* Plano de labels independente de `view`: pan/zoom só escolhe o texto/LOD e
     aplica a transformação, sem recalcular o layout das arestas (M17/G2). */
  type EdgeLabelSpec = LabelBox & {
    fullLabel: string;
    shortLabel: string;
    fullW: number;
    shortW: number;
  };
  const labelSpecs = useMemo(() => {
    const specs = new Map<string, EdgeLabelSpec>();
    for (const edge of layout.edges) {
      const relation = edge.relation;
      const joinEdge = relation.kind === 'join';
      const callEdge = relation.kind === 'call';
      const declaresEdge = relation.kind === 'declares';
      if (!joinEdge && !callEdge && !declaresEdge) continue;
      const type = relation.joinType ?? 'INNER';
      const fullLabel = joinEdge
        ? relation.label ?? joinTypeText(type)
        : relation.label ?? (callEdge ? 'calls' : 'declares');
      const shortLabel = joinEdge ? joinTypeText(type) : fullLabel;
      const fullText = fitText(fullLabel, 180, 9);
      const shortText = fitText(shortLabel, 180, 9);
      if (fullText.length === 0) continue;
      const fullW = textWidth(fullText, 9) + 10;
      specs.set(relation.id, {
        id: relation.id,
        x: edge.labelPoint.x,
        y: edge.labelPoint.y,
        w: fullW,
        h: 14,
        axis: edge.labelAxis,
        fullLabel: fullText,
        shortLabel: shortText,
        fullW,
        shortW: textWidth(shortText, 9) + 10,
      });
    }
    return specs;
  }, [layout.edges]);
  const cardRects = useMemo(
    () => [...layout.tables.values()].map(table => table.rect),
    [layout.tables],
  );
  const labelPlacements = useMemo(() => {
    /* Durante o arrasto os cards mudam a cada frame; replanejar todos os labels
       só atrasa o frame. Mantém o último plano e recalcula ao soltar. */
    if (draggingName !== null) return labelPlacementsRef.current;
    const next = placeEdgeLabels([...labelSpecs.values()], {
      obstacles: cardRects,
      priority: selectedRelations,
    });
    labelPlacementsRef.current = next;
    return next;
  }, [draggingName, labelSpecs, cardRects, selectedRelations]);

  useEffect(() => {
    const tableNames = new Set(diagram.tables.map(table => table.name));
    for (const key of cardElementCacheRef.current.keys()) {
      if (!tableNames.has(key)) cardElementCacheRef.current.delete(key);
    }
    const relationIds = new Set(diagram.relations.map(relation => relation.id));
    for (const key of edgeElementCacheRef.current.keys()) {
      if (!relationIds.has(key)) edgeElementCacheRef.current.delete(key);
    }
  }, [diagram.tables, diagram.relations]);

  const culling = layout.tables.size > CULL_THRESHOLD;
  const cullRect = useMemo(
    () => (culling ? visibleWorldRect(view, stageSize) : null),
    [culling, view, stageSize],
  );
  const visibleTables = useMemo(() => {
    const names = new Set<string>();
    for (const table of layout.tables.values()) {
      if (cullRect === null || intersects(table.rect, cullRect)) names.add(table.name);
    }
    return names;
  }, [layout, cullRect]);
  const edgesToRender = useMemo(
    () => layout.edges.filter(edge => (
      !culling
      || visibleTables.has(edge.relation.source)
      || visibleTables.has(edge.relation.target)
    )),
    [layout.edges, culling, visibleTables],
  );

  const stopEasing = useCallback(() => {
    /* Qualquer gesto manual fixa a view: o fit inicial não pode sobrescrevê-la. */
    fittedRef.current = true;
    safeTimeoutClear(easingTimerRef.current);
    easingTimerRef.current = null;
    setEasing(false);
  }, []);

  const animateTo = useCallback((next: View) => {
    fittedRef.current = true;
    if (typeof window === 'undefined') {
      setView(next);
      return;
    }
    setEasing(true);
    setView(next);
    safeTimeoutClear(easingTimerRef.current);
    easingTimerRef.current = window.setTimeout(() => {
      easingTimerRef.current = null;
      setEasing(false);
    }, EASE_MS);
  }, []);

  const scheduleView = useCallback((next: View) => {
    pendingViewRef.current = next;
    if (typeof window === 'undefined') {
      pendingViewRef.current = null;
      setView(next);
      return;
    }
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const pending = pendingViewRef.current;
      pendingViewRef.current = null;
      if (pending !== null) setView(pending);
    });
  }, []);

  const center = { x: stageSize.width / 2, y: stageSize.height / 2 };
  const fitStage = useCallback(() => {
    animateTo(fitView(layout.bounds, stageSize, FIT_PADDING, 1));
  }, [animateTo, layout.bounds, stageSize]);

  const zoomBy = (factor: number): void => {
    stopEasing();
    setView(previous => zoomAt(previous, center, factor));
  };

  const resetZoom = (): void => {
    stopEasing();
    setView(previous => zoomAt(previous, center, 1 / previous.k));
  };

  /* ---------- Medição do stage e fit inicial ---------- */

  useEffect(() => {
    const element = stageRef.current;
    if (element === null) return;
    const measure = (): void => {
      const rect = element.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width <= 0 || height <= 0) return;
      setMeasured(true);
      setStageSize(previous => (
        previous.width === width && previous.height === height
          ? previous
          : { width, height }
      ));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /* Fit uma vez; refresh/expansão preservam a view. O único refit automático é
     vazio → cheio, quando ainda não há contexto de pan/zoom para preservar. */
  useEffect(() => {
    if (lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey;
      fittedRef.current = false;
    }
    if (!measured) return;
    const hasContent = layout.tables.size > 0;
    if (!hasContent) fittedEmptyRef.current = true;
    if (fittedRef.current && !(fittedEmptyRef.current && hasContent)) return;
    if (stageSize.width <= 0 || stageSize.height <= 0) return;
    fittedRef.current = true;
    fittedEmptyRef.current = !hasContent;
    setView(fitView(layout.bounds, stageSize, FIT_PADDING, 1));
  }, [measured, stageSize, layout, fitKey]);

  useEffect(() => {
    manualPositionsRef.current = manualPositions;
    onManualPositionsChange?.(manualPositions.size > 0);
  }, [manualPositions, onManualPositionsChange]);

  useEffect(() => {
    if (lastPositionKeyRef.current === positionKey) return;
    lastPositionKeyRef.current = positionKey;
    setManualPositions(positionKey ? loadJoinPositions(positionKey) : new Map());
    setDraggingName(null);
    cardDragRef.current = null;
  }, [positionKey]);

  useEffect(() => {
    if (lastLayoutModeRef.current === layoutMode) return;
    lastLayoutModeRef.current = layoutMode;
    if (positionKey) clearJoinPositions(positionKey);
    setManualPositions(new Map());
    setDraggingName(null);
    cardDragRef.current = null;
  }, [layoutMode, positionKey]);

  useEffect(() => {
    if (lastSignatureKeyRef.current !== positionKey) {
      lastSignatureKeyRef.current = positionKey;
      lastNodeSignatureRef.current = nodeSignature;
      return;
    }
    if (lastNodeSignatureRef.current === nodeSignature) return;
    const previous = lastNodeSignatureRef.current;
    lastNodeSignatureRef.current = nodeSignature;
    if (isCall) {
      /* Expansão só adiciona nós: preserva as posições arrastadas. Refresh
         (conjunto menor) e troca de objeto continuam limpando. */
      const next = new Set(nodeSignature.split('\u0000'));
      if (previous.split('\u0000').every(name => next.has(name))) return;
    }
    if (positionKey) clearJoinPositions(positionKey);
    setManualPositions(new Map());
  }, [nodeSignature, positionKey, isCall]);

  useEffect(() => () => {
    if (dragFrameRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
  }, []);

  /* ---------- Foco vindo do índice da sidebar ---------- */

  useEffect(() => {
    if (lastFocusTokenRef.current === focusToken) return;
    lastFocusTokenRef.current = focusToken;
    if (selected === null) return;
    const table = layout.tables.get(selected);
    if (table === undefined) return;
    const k = Math.max(view.k, FOCUS_MIN_ZOOM);
    animateTo({
      x: stageSize.width / 2 - (table.rect.x + table.rect.w / 2) * k,
      y: stageSize.height / 2 - (table.rect.y + table.rect.h / 2) * k,
      k,
    });
  }, [focusToken, selected, layout, stageSize, view, animateTo]);

  /* ---------- Wheel nativo (passive: false) ---------- */

  useEffect(() => {
    const element = stageRef.current;
    if (element === null || typeof window === 'undefined') return;
    const onWheel = (event: WheelEvent): void => {
      const target = event.target as Element | null;
      if (target !== null && target.closest('.der-zoombar') !== null) return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
      const factor = Math.exp(-event.deltaY * scale * 0.0015);
      const rect = element.getBoundingClientRect();
      hideTooltip();
      stopEasing();
      setView(previous => zoomAt(previous, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      }, factor));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [stopEasing]);

  useEffect(() => () => {
    safeFrameCancel(frameRef.current);
    safeFrameCancel(tooltipFrameRef.current);
    safeTimeoutClear(tooltipDelayRef.current);
    safeTimeoutClear(easingTimerRef.current);
  }, []);

  /* Um refresh troca as relações: tooltip pendente não pode apontar para o modelo antigo. */
  useEffect(() => {
    hideTooltip();
  }, [diagram.tables, diagram.relations]);

  /* ---------- Pan por pointer capture ---------- */

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    suppressClickRef.current = false;
    const target = event.target as Element | null;
    if (target !== null && target.closest('[data-der-card], .der-zoombar, .der-tooltip') !== null) {
      return;
    }
    hideTooltip();
    stopEasing();
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startView: view,
      moved: false,
    };
    setPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const pan = panRef.current;
    if (pan === null || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
    scheduleView(panBy(pan.startView, dx, dy));
  };

  const endPan = (event: React.PointerEvent<HTMLDivElement>): void => {
    const pan = panRef.current;
    if (pan === null || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    safeFrameCancel(frameRef.current);
    frameRef.current = null;
    pendingViewRef.current = null;
    if (pan.moved) {
      suppressClickRef.current = true;
      setView(panBy(pan.startView, dx, dy));
    }
    panRef.current = null;
    setPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onLostPointerCapture = (): void => {
    panRef.current = null;
    setPanning(false);
  };

  const onStageClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    const target = event.target as Element | null;
    if (target !== null && target.closest('[data-der-card], .der-zoombar, .der-tooltip') !== null) {
      return;
    }
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onSelect(null);
  };

  /* ---------- Teclado do canvas ---------- */

  const onStageKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (tooltip !== null || tooltipCandidateRef.current !== null) {
        hideTooltip();
        return;
      }
      onSelect(null);
      return;
    }
    const target = event.target as Element | null;
    if (
      target !== null
      && target.closest('[data-der-card], .der-zoombar, button, [role="button"]') !== null
    ) {
      return;
    }
    switch (event.key) {
      case '+':
      case '=':
        event.preventDefault();
        zoomBy(1.2);
        break;
      case '-':
      case '_':
        event.preventDefault();
        zoomBy(1 / 1.2);
        break;
      case '0':
        event.preventDefault();
        fitStage();
        break;
      case 'ArrowLeft':
        event.preventDefault();
        stopEasing();
        setView(previous => panBy(previous, 48, 0));
        break;
      case 'ArrowRight':
        event.preventDefault();
        stopEasing();
        setView(previous => panBy(previous, -48, 0));
        break;
      case 'ArrowUp':
        event.preventDefault();
        stopEasing();
        setView(previous => panBy(previous, 0, 48));
        break;
      case 'ArrowDown':
        event.preventDefault();
        stopEasing();
        setView(previous => panBy(previous, 0, -48));
        break;
      default:
        break;
    }
  };

  /* ---------- Expansão de colunas ---------- */

  const expandTable = useCallback((name: string): void => {
    setExpanded(previous => {
      if (previous.has(name)) return previous;
      const next = new Set(previous);
      next.add(name);
      return next;
    });
  }, []);

  const collapseTable = useCallback((name: string): void => {
    setExpanded(previous => {
      if (!previous.has(name)) return previous;
      const next = new Set(previous);
      next.delete(name);
      return next;
    });
  }, []);

  /* ---------- Tooltip das arestas ---------- */

  const tooltipPoint = (event: React.PointerEvent<SVGGElement>): { x: number; y: number } | null => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (rect === undefined) return null;
    return {
      x: Math.max(8, Math.min(
        event.clientX - rect.left + TOOLTIP_GAP,
        Math.max(8, rect.width - TOOLTIP_MAX_W),
      )),
      y: Math.max(8, Math.min(
        event.clientY - rect.top + TOOLTIP_GAP + 2,
        Math.max(8, rect.height - TOOLTIP_RESERVE_H),
      )),
    };
  };

  const showTooltip = (event: React.PointerEvent<SVGGElement>, relation: SchemaDiagramRelation): void => {
    safeTimeoutClear(tooltipDelayRef.current);
    tooltipDelayRef.current = null;
    safeFrameCancel(tooltipFrameRef.current);
    tooltipFrameRef.current = null;
    tooltipPendingRef.current = null;
    tooltipShownRef.current = false;
    const point = tooltipPoint(event);
    if (point === null) return;
    const candidate = { relation, ...point };
    tooltipCandidateRef.current = candidate;
    if (typeof window === 'undefined') {
      tooltipShownRef.current = true;
      setTooltip(candidate);
      return;
    }
    tooltipDelayRef.current = window.setTimeout(() => {
      tooltipDelayRef.current = null;
      const latest = tooltipCandidateRef.current;
      if (latest === null) return;
      tooltipShownRef.current = true;
      setTooltip(latest);
    }, 400);
  };

  const moveTooltip = (event: React.PointerEvent<SVGGElement>, relation: SchemaDiagramRelation): void => {
    const point = tooltipPoint(event);
    if (point === null) return;
    const candidate = { relation, ...point };
    tooltipCandidateRef.current = candidate;
    if (!tooltipShownRef.current) return;
    tooltipPendingRef.current = candidate;
    if (typeof window === 'undefined') {
      setTooltip(candidate);
      return;
    }
    if (tooltipFrameRef.current !== null) return;
    tooltipFrameRef.current = window.requestAnimationFrame(() => {
      tooltipFrameRef.current = null;
      const pending = tooltipPendingRef.current;
      tooltipPendingRef.current = null;
      if (pending !== null) setTooltip(pending);
    });
  };

  /* ---------- Cards ---------- */

  const showDetails = !isJoin && view.k >= LOD_ZOOM;
  const showHeaderName = view.k >= HEADER_NAME_ZOOM;
  /* Ultra-LOD §8: abaixo do nome do header (k<0.25) o card esconde header e
     divisor, mas MANTÉM corpo, moldura e foco — a moldura (`.der-card__frame`)
     carrega o feedback de hover/seleção/conexão/busca, então não pode sumir; a
     aresta vira linha + hit (sem crow's foot/tick). Em schema grande o "fit"
     deixa tudo visível e o culling fica inoperante: isso corta o DOM sem perder
     o indicador de estado. */
  const minimalRender = !showHeaderName;

  const renderColumnRow = (
    column: SchemaDiagramColumn,
    x: number,
    rowTop: number,
    columnMatches: boolean,
  ): JSX.Element => {
    const rowCenter = rowTop + ROW_H / 2;
    const typeText = fitText(column.type, TYPE_MAX_W, TYPE_FONT);
    const typeW = Math.min(textWidth(typeText, TYPE_FONT), TYPE_MAX_W);

    let cursor = CARD_W - CARD_PAD_X - typeW - STAR_GAP;
    let starX = cursor;
    if (!column.nullable) cursor -= STAR_W;
    let fkX = cursor;
    if (column.fk) {
      fkX = cursor - KEY_W;
      cursor = fkX - KEY_GAP;
    }
    let pkX = cursor;
    if (column.pk) {
      pkX = cursor - KEY_W;
      cursor = pkX - KEY_GAP;
    }

    const nameWidth = Math.max(16, cursor - CARD_PAD_X - 4);
    const nameText = fitText(column.name, nameWidth, NAME_FONT);
    const columnTitle = column.virtual ? `${column.name} · virtual` : column.name;

    return (
      <g
        key={column.name}
        className="der-card__row"
        data-match={columnMatches ? 'true' : undefined}
      >
        <text
          className="der-card__col-name"
          data-virtual={column.virtual ? 'true' : undefined}
          x={x + CARD_PAD_X}
          y={rowCenter}
          dominantBaseline="central"
        >
          <title>{columnTitle}</title>
          {nameText}
        </text>

        {column.pk && (
          <g className="der-card__key der-card__key--pk">
            <title>Chave primária</title>
            <rect
              x={x + pkX}
              y={rowCenter - KEY_H / 2}
              width={KEY_W}
              height={KEY_H}
              rx={4}
            />
            <text
              x={x + pkX + KEY_W / 2}
              y={rowCenter}
              textAnchor="middle"
              dominantBaseline="central"
            >
              PK
            </text>
          </g>
        )}

        {column.fk && (
          <g className="der-card__key der-card__key--fk">
            <title>Chave estrangeira</title>
            <rect
              x={x + fkX}
              y={rowCenter - KEY_H / 2}
              width={KEY_W}
              height={KEY_H}
              rx={4}
            />
            <text
              x={x + fkX + KEY_W / 2}
              y={rowCenter}
              textAnchor="middle"
              dominantBaseline="central"
            >
              FK
            </text>
          </g>
        )}

        {!column.nullable && (
          <text
            className="der-card__notnull"
            x={x + starX}
            y={rowCenter}
            textAnchor="end"
            dominantBaseline="central"
          >
            <title>NOT NULL</title>
            *
          </text>
        )}

        <text
          className="der-card__col-type"
          x={x + CARD_W - CARD_PAD_X}
          y={rowCenter}
          textAnchor="end"
          dominantBaseline="central"
        >
          {typeText !== column.type && <title>{column.type}</title>}
          {typeText}
        </text>
      </g>
    );
  };

  /** A linha +N some quando o card expande; devolve o foco ao card pai. */
  const focusParentCard = (target: Element): void => {
    const card = target.closest('[data-der-card]');
    if (card !== null) (card as SVGElement).focus();
  };

  const renderMoreRow = (table: LayoutTable, x: number, rowTop: number): JSX.Element => (
    <g
      key="__more"
      className="der-card__more"
      role="button"
      tabIndex={0}
      aria-expanded="false"
      aria-label={`Mostrar mais ${countLabel(table.hiddenColumns, 'coluna', 'colunas')} de ${table.name}`}
      onClick={(event) => {
        event.stopPropagation();
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        focusParentCard(event.currentTarget);
        expandTable(table.name);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          focusParentCard(event.currentTarget);
          expandTable(table.name);
        }
      }}
    >
      {/* Alvo de 30px: rowTop-6 até o fim do card (a linha visual continua 18px). */}
      <rect
        className="der-card__more-hit"
        x={x + 6}
        y={rowTop - 6}
        width={CARD_W - 12}
        height={30}
        rx={4}
      />
      {/* Camada de 44px para ponteiro coarse; só o fundo visual fica em 18px. */}
      <rect
        className="der-card__more-hit-touch"
        x={x + 6}
        y={rowTop - 20}
        width={CARD_W - 12}
        height={44}
        rx={4}
      />
      <rect
        className="der-card__more-visual"
        x={x + 6}
        y={rowTop + 1}
        width={CARD_W - 12}
        height={ROW_H - 2}
        rx={4}
      />
      <text
        className="der-card__more-label"
        x={x + CARD_PAD_X}
        y={rowTop + ROW_H / 2}
        dominantBaseline="central"
      >
        {`+${table.hiddenColumns} colunas`}
      </text>
    </g>
  );

  /** Materializa as posições atuais de todos os cards no primeiro arrasto. */
  const snapshotPositions = (): Map<string, JoinPosition> => {
    if (manualPositionsRef.current.size > 0) {
      return new Map(manualPositionsRef.current);
    }
    const map = new Map<string, JoinPosition>();
    for (const [name, card] of layout.tables) {
      map.set(name, { x: card.rect.x, y: card.rect.y });
    }
    return map;
  };

  const flushDragPositions = (positions: Map<string, JoinPosition>): void => {
    if (typeof window === 'undefined') {
      setManualPositions(new Map(positions));
      return;
    }
    pendingPositionsRef.current = positions;
    if (dragFrameRef.current !== null) return;
    dragFrameRef.current = window.requestAnimationFrame(() => {
      dragFrameRef.current = null;
      const pending = pendingPositionsRef.current;
      if (pending) setManualPositions(new Map(pending));
    });
  };

  const handleCardPointerDown = (
    name: string,
    event: React.PointerEvent<SVGGElement>,
  ): void => {
    if ((!isJoin && !isCall) || event.button !== 0) return;
    if ((event.target as Element).closest('.der-card__link') !== null) return;
    const card = layout.tables.get(name);
    if (!card) return;
    event.stopPropagation();
    stopEasing();
    const positions = snapshotPositions();
    cardDragRef.current = {
      name,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: card.rect.x,
      originY: card.rect.y,
      moved: false,
      positions,
      lastPositions: positions,
    };
    setDraggingName(name);
    try {
      (event.currentTarget as Element).setPointerCapture(event.pointerId);
    } catch {
      /* synthetic pointer em teste não tem captura */
    }
  };

  const handleCardPointerMove = (event: React.PointerEvent<SVGGElement>): void => {
    const drag = cardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const k = Math.max(0.0001, viewRef.current.k);
    const dx = (event.clientX - drag.startX) / k;
    const dy = (event.clientY - drag.startY) / k;
    if (!drag.moved && Math.hypot(dx * k, dy * k) < 3) return;
    drag.moved = true;
    event.stopPropagation();
    drag.positions.set(drag.name, { x: drag.originX + dx, y: drag.originY + dy });
    drag.lastPositions = drag.positions;
    flushDragPositions(drag.positions);
  };

  const handleCardPointerUp = (event: React.PointerEvent<SVGGElement>): void => {
    const drag = cardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    cardDragRef.current = null;
    setDraggingName(null);
    try {
      (event.currentTarget as Element).releasePointerCapture(event.pointerId);
    } catch {
      /* captura já liberada */
    }
    if (typeof window !== 'undefined' && dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    pendingPositionsRef.current = null;
    if (!drag.moved) return;
    event.stopPropagation();
    suppressClickRef.current = true;
    const finalized = new Map(drag.lastPositions);
    setManualPositions(finalized);
    if (positionKey) saveJoinPositions(positionKey, finalized);
  };

  const handleCardLostPointerCapture = (event: React.PointerEvent<SVGGElement>): void => {
    const drag = cardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    cardDragRef.current = null;
    setDraggingName(null);
    if (typeof window !== 'undefined' && dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    pendingPositionsRef.current = null;
  };

  const renderCard = (table: LayoutTable, index: number): JSX.Element => {
    const rect = table.rect;
    const model: SchemaDiagramTable = tableModels.get(table.name) ?? {
      name: table.name,
      comment: null,
      columns: table.columns,
      primaryKey: [],
      externalFkCount: 0,
    };
    const comment = model.comment !== null && model.comment.trim() !== ''
      ? model.comment.trim()
      : null;
    const isSelected = selectionActive && selected === table.name;
    const isConnected = selectionActive && connected.has(table.name);
    const isDimmed = selectionActive && !isSelected && !isConnected;
    const isMatch = queryActive && matches.tables.has(table.name);
    const isQueryDim = queryActive && !isMatch;
    const displayName = model.label ?? model.name;
    const isGraphCard = isJoin || isCall;
    const label = isJoin
      ? joinNodeLabel(model, relationCounts.get(table.name) ?? 0)
      : isCall
        ? callNodeLabel(model, callRelationCounts.get(table.name) ?? 0)
        : tableLabel(model, relationCounts.get(table.name) ?? 0);
    const canCollapse = !isJoin && expanded.has(table.name) && model.columns.length > MAX_VISIBLE_COLUMNS;
    const hasLink = isJoin && Boolean(model.link && onOpenLink);
    const hasExpand = isCall && Boolean(model.expandable && !model.expanded);
    const isExpanding = isCall && Boolean(model.expanding);
    const orderReserve = isJoin && model.order !== undefined ? 20 : 0;
    const kindReserve = isGraphCard && model.kind ? 46 : 0;
    const linkReserve = hasLink ? 22 : 0;
    const expandReserve = hasExpand || isExpanding ? 22 : 0;
    const headerReserve =
      orderReserve + kindReserve + linkReserve + expandReserve +
      (comment !== null && !isJoin && !isCall ? 14 : 0) +
      (canCollapse ? 30 : 0);
    const nameWidth = CARD_W - CARD_PAD_X * 2 - headerReserve;
    const nameText = fitText(displayName, nameWidth, HEADER_FONT);
    const nameX = rect.x + CARD_PAD_X + orderReserve;
    const commentX = rect.x + CARD_W - (canCollapse ? 40 : 13);
    const orderX = rect.x + CARD_PAD_X + 7;
    const headerY = rect.y + HEADER_H / 2;
    const kindText = JOIN_KIND_SHORT[model.kind ?? 'TABLE'] ?? 'OBJ';
    const kindX = rect.x + rect.w - CARD_PAD_X - linkReserve - expandReserve;
    const kindWidth = textWidth(kindText, 8) + 8;
    const linkX = rect.x + rect.w - CARD_PAD_X - 7;
    const expandX = rect.x + rect.w - CARD_PAD_X - 7;
    const deps: unknown[] = [
      table,
      index,
      model,
      selectionActive,
      isSelected,
      isConnected,
      isDimmed,
      isMatch,
      isQueryDim,
      showDetails,
      showHeaderName,
      minimalRender,
      label,
      canCollapse,
      hasLink,
      hasExpand,
      isExpanding,
      draggingName === table.name,
      matches,
      onSelect,
      onOpenLink,
    ];
    const cached = cardElementCacheRef.current.get(table.name);
    if (cached && sameDeps(cached.deps, deps)) return cached.element;

    const element = (
      <g
        key={table.name}
        className={`der-card${isJoin || isCall ? ' der-card--draggable' : ''}${draggingName === table.name ? ' der-card--dragging' : ''}`}
        data-der-card={table.name}
        data-table={table.name}
        data-kind={isGraphCard ? model.kind ?? 'TABLE' : undefined}
        data-order={isJoin ? model.order : undefined}
        data-link={hasLink ? 'true' : undefined}
        data-expandable={hasExpand ? 'true' : undefined}
        data-expanded={isCall && model.expanded ? 'true' : undefined}
        data-expanding={isExpanding ? 'true' : undefined}
        data-private={model.visibility === 'PRIVATE' ? 'true' : undefined}
        data-selected={isSelected ? 'true' : undefined}
        data-connected={isConnected ? 'true' : undefined}
        data-dimmed={isDimmed ? 'true' : undefined}
        data-match={isMatch ? 'true' : undefined}
        data-dim={isQueryDim ? 'true' : undefined}
        role="group"
        tabIndex={0}
        aria-label={label}
        aria-current={isSelected ? 'true' : undefined}
        style={{ '--i': Math.min(index, STAGGER_LIMIT - 1) } as React.CSSProperties}
        onClick={(event) => {
          event.stopPropagation();
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          onSelect(table.name);
        }}
        onDoubleClick={(event) => {
          if (!hasLink || !model.link || !onOpenLink) return;
          event.stopPropagation();
          onOpenLink(model);
        }}
        onPointerDown={(event) => handleCardPointerDown(table.name, event)}
        onPointerMove={handleCardPointerMove}
        onPointerUp={handleCardPointerUp}
        onPointerCancel={handleCardPointerUp}
        onLostPointerCapture={handleCardLostPointerCapture}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopPropagation();
            onSelect(table.name);
          }
        }}
      >
        {!showHeaderName && <title>{label}</title>}

        <rect
          className="der-card__bg"
          x={rect.x}
          y={rect.y}
          width={rect.w}
          height={rect.h}
          rx={CARD_RADIUS}
        />
        {!minimalRender && (
          <path
            className="der-card__head"
            d={headerPath(rect.x, rect.y, rect.w, HEADER_H)}
          />
        )}
        {!minimalRender && (
          <path
            className="der-card__divider"
            d={`M ${rect.x} ${rect.y + HEADER_H} H ${rect.x + rect.w}`}
          />
        )}

        {showHeaderName && isJoin && model.order !== undefined && (
          <g className="der-card__order" aria-hidden="true">
            <circle cx={orderX} cy={headerY} r={7} />
            <text x={orderX} y={headerY} textAnchor="middle" dominantBaseline="central">
              {model.order}
            </text>
          </g>
        )}

        {showHeaderName && (
          <text
            className="der-card__name"
            x={nameX}
            y={headerY}
            dominantBaseline="central"
          >
            <title>{displayName}</title>
            {nameText}
          </text>
        )}

        {showHeaderName && comment !== null && !isJoin && !isCall && (
          <g className="der-card__comment">
            <title>{comment}</title>
            <circle cx={commentX} cy={headerY} r={2.2} />
          </g>
        )}

        {showHeaderName && isGraphCard && model.kind && (
          <g className="der-card__kind" aria-hidden="true">
            <rect
              x={kindX - kindWidth}
              y={headerY - 8}
              width={kindWidth}
              height={16}
              rx={4}
            />
            <text
              x={kindX - 4}
              y={headerY}
              textAnchor="end"
              dominantBaseline="central"
            >
              {kindText}
            </text>
          </g>
        )}

        {showHeaderName && hasLink && model.link && (
          <g
            className="der-card__link"
            role="button"
            tabIndex={0}
            aria-label={`Abrir diagrama de ${model.link.owner}.${model.link.name}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onOpenLink?.(model);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                onOpenLink?.(model);
              }
            }}
          >
            <title>{`Abrir diagrama de ${model.link.owner}.${model.link.name}`}</title>
            <rect
              className="der-card__link-hit"
              x={linkX - 10}
              y={headerY - 10}
              width={20}
              height={20}
              rx={5}
            />
            <path
              className="der-card__link-glyph"
              d={`M ${linkX - 4} ${headerY + 3} L ${linkX + 4} ${headerY - 5}`
                + ` M ${linkX - 1} ${headerY - 5} H ${linkX + 4} V ${headerY}`}
            />
          </g>
        )}

        {showHeaderName && isCall && (hasExpand || isExpanding) && (
          <g
            className="der-card__expand"
            role="button"
            tabIndex={0}
            aria-label={`Expandir chamadas de ${displayName}`}
            onClick={(event) => {
              event.stopPropagation();
              if (!isExpanding) onSelect(table.name);
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                if (!isExpanding) onSelect(table.name);
              }
            }}
          >
            <title>{isExpanding ? 'Expandindo chamadas…' : `Expandir chamadas de ${displayName}`}</title>
            <rect
              className="der-card__expand-hit"
              x={expandX - 10}
              y={headerY - 10}
              width={20}
              height={20}
              rx={5}
            />
            <text
              className="der-card__expand-glyph"
              x={expandX}
              y={headerY}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {isExpanding ? '…' : '+'}
            </text>
          </g>
        )}

        {/* Recolher: controle de 30px no header, presente só no estado expandido. */}
        {canCollapse && (
          <g
            className="der-card__collapse"
            role="button"
            tabIndex={0}
            aria-expanded="true"
            aria-label={`Recolher colunas de ${table.name}`}
            onClick={(event) => {
              event.stopPropagation();
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              focusParentCard(event.currentTarget);
              collapseTable(table.name);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                focusParentCard(event.currentTarget);
                collapseTable(table.name);
              }
            }}
          >
            <title>Recolher colunas</title>
            <rect
              className="der-card__collapse-hit"
              x={rect.x + rect.w - 30}
              y={rect.y}
              width={30}
              height={30}
            />
            <rect
              className="der-card__collapse-visual"
              x={rect.x + rect.w - 26}
              y={rect.y + 4}
              width={22}
              height={22}
              rx={5}
            />
            <text
              className="der-card__collapse-glyph"
              x={rect.x + rect.w - 15}
              y={rect.y + HEADER_H / 2}
              textAnchor="middle"
              dominantBaseline="central"
            >
              −
            </text>
          </g>
        )}

        {showDetails && (
          <g className="der-card__rows">
            {table.columns.map((column, rowIndex) => renderColumnRow(
              column,
              rect.x,
              rect.y + HEADER_H + PAD_Y + rowIndex * ROW_H,
              matches.columns.get(table.name)?.has(column.name) ?? false,
            ))}
            {table.hiddenColumns > 0 && renderMoreRow(
              table,
              rect.x,
              rect.y + HEADER_H + PAD_Y + table.columns.length * ROW_H,
            )}
          </g>
        )}

        <rect
          className="der-card__frame"
          x={rect.x}
          y={rect.y}
          width={rect.w}
          height={rect.h}
          rx={CARD_RADIUS}
        />
        {/* Outline próprio de foco: independe da borda de seleção/conexão. */}
        <rect
          className="der-card__focus"
          x={rect.x - 3}
          y={rect.y - 3}
          width={rect.w + 6}
          height={rect.h + 6}
          rx={CARD_RADIUS + 3}
          fill="none"
        />
      </g>
    );
    cardElementCacheRef.current.set(table.name, { deps, element });
    return element;
  };

  /* ---------- Arestas ---------- */

  const renderEdge = (edge: LayoutEdge): JSX.Element => {
    const relation = edge.relation;
    const active = selectedRelations.has(relation.id);
    const joinEdge = relation.kind === 'join';
    const callEdge = relation.kind === 'call';
    const declaresEdge = relation.kind === 'declares';
    const labeledEdge = joinEdge || callEdge || declaresEdge;
    const type = relation.joinType ?? 'INNER';
    const dimmed = selectionActive && !active;
    const classes = [
      'der-edge',
      joinEdge ? 'der-edge--join' : '',
      joinEdge ? `der-edge--${type.toLowerCase()}` : '',
      callEdge ? 'der-edge--call' : '',
      declaresEdge ? 'der-edge--declares' : '',
      relation.implicit ? 'der-edge--implicit' : '',
      relation.disabled ? 'der-edge--disabled' : '',
      active ? 'der-edge--active' : '',
      dimmed ? 'der-edge--dimmed' : '',
    ].filter(Boolean).join(' ');
    const spec = labelSpecs.get(relation.id);
    const placement = labelPlacements.get(relation.id);
    const shortMode = joinEdge && view.k < JOIN_LABEL_ZOOM;
    const labelText = spec ? (shortMode ? spec.shortLabel : spec.fullLabel) : '';
    const labelW = spec ? (shortMode ? spec.shortW : spec.fullW) : 0;
    const labelH = spec?.h ?? 14;
    /* Pan/zoom só escolhe texto e visibilidade; o ponto vem do plano estável.
       Aresta selecionada continua visível mesmo se o plano a escondeu. */
    const placedVisible = placement ? !placement.hidden : spec !== undefined;
    const showGraphLabel =
      spec !== undefined
      && (active || view.k >= JOIN_HIDE_LABEL_ZOOM)
      && labelText.length > 0
      && (active || placedVisible);
    const labelX = placement && !placement.hidden ? placement.x : spec?.x ?? edge.labelPoint.x;
    const labelY = placement && !placement.hidden ? placement.y : spec?.y ?? edge.labelPoint.y;
    const deps: unknown[] = [
      edge,
      classes,
      labeledEdge,
      callEdge,
      minimalRender,
      showGraphLabel,
      labelText,
      labelW,
      labelH,
      labelX,
      labelY,
    ];
    const cached = edgeElementCacheRef.current.get(edge.relationId);
    if (cached && sameDeps(cached.deps, deps)) return cached.element;
    const element = (
      <g
        key={edge.relationId}
        className={classes}
        data-relation={relation.id}
        onPointerEnter={(event) => showTooltip(event, relation)}
        onPointerMove={(event) => moveTooltip(event, relation)}
        onPointerLeave={hideTooltip}
      >
        <path className="der-edge__hit" d={edge.path} />
        {labeledEdge && edge.originPoint && (
          <circle
            className="der-edge__origin"
            cx={edge.originPoint.x}
            cy={edge.originPoint.y}
            r={callEdge ? 2.8 : 2.2}
          />
        )}
        <path className="der-edge__line" d={edge.path} />
        {labeledEdge && edge.arrowPath && (
          <path className="der-edge__arrow" d={edge.arrowPath} />
        )}
        {!labeledEdge && !minimalRender && (
          <path className="der-edge__foot" d={edge.crowFootPath} />
        )}
        {!labeledEdge && !minimalRender && (
          <path className="der-edge__tick" d={edge.parentTickPath} />
        )}
        {showGraphLabel && (
          <g className="der-edge__label">
            <rect
              className="der-edge__label-bg"
              x={labelX - labelW / 2}
              y={labelY - labelH / 2}
              width={labelW}
              height={labelH}
              rx={3}
            />
            <text
              className="der-edge__label-text"
              x={labelX}
              y={labelY}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {labelText}
            </text>
          </g>
        )}
      </g>
    );
    edgeElementCacheRef.current.set(edge.relationId, { deps, element });
    return element;
  };

  const stageClass = panning ? 'der-stage der-stage--panning' : 'der-stage';
  const sceneClass = easing ? 'der-scene der-scene--easing' : 'der-scene';
  const stageLabel = isJoin && diagram.view
    ? `Diagrama de joins da view ${diagram.view.owner}.${diagram.view.name}`
    : isCall && diagram.call
      ? `Diagrama de chamadas de ${diagram.call.owner}.${diagram.call.name}`
      : `Diagrama ER do schema ${diagram.owner}`;

  return (
    <div
      ref={stageRef}
      className={stageClass}
      data-intro={intro ? 'true' : undefined}
      data-layout={layoutMode}
      role="region"
      aria-label={stageLabel}
      aria-describedby={hintId}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      onLostPointerCapture={onLostPointerCapture}
      onClick={onStageClick}
      onKeyDown={onStageKeyDown}
    >
      <p id={hintId} className="der-sr-only">
        {isCall
          ? 'Use o zoom e arraste para navegar. Clique numa rotina para destacar e expandir as chamadas.'
          : isJoin ? JOIN_HIDDEN_HINT : HIDDEN_HINT}
      </p>

      {(isJoin || isCall) && diagram.relations.length > 0 && (
        <ul
          className="der-sr-only"
          aria-label={isCall ? 'Chamadas do diagrama' : 'Relações do diagrama'}
        >
          {diagram.relations.map(relation => (
            <li key={relation.id}>
              {relation.source} → {relation.target}: {relationTooltip(relation)}
            </li>
          ))}
        </ul>
      )}

      <svg
        className="der-svg"
        width={stageSize.width}
        height={stageSize.height}
        viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}
        shapeRendering="geometricPrecision"
        focusable="false"
      >
        <defs>
          <pattern
            id={gridId}
            width={24}
            height={24}
            patternUnits="userSpaceOnUse"
          >
            <circle className="der-grid-dot" cx={1} cy={1} r={1} />
          </pattern>
        </defs>

        <rect
          className="der-canvas"
          x={0}
          y={0}
          width={stageSize.width}
          height={stageSize.height}
          fill={`url(#${gridId})`}
        />

        <g
          className={sceneClass}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
          <g className="der-edges" aria-hidden="true">
            {edgesToRender.map(renderEdge)}
          </g>

          <g className="der-tables">
            {[...layout.tables.values()].map((table, index) => (
              visibleTables.has(table.name) ? renderCard(table, index) : null
            ))}
          </g>

          <g className="der-sections" aria-hidden="true">
            {layout.sections.map(section => (
              <g key={section.title} className="der-section">
                <rect
                  className="der-section__box"
                  x={section.rect.x}
                  y={section.rect.y}
                  width={section.rect.w}
                  height={section.rect.h}
                  rx={12}
                />
                <text
                  className="der-section__title"
                  x={section.rect.x + 12}
                  y={section.rect.y + 17}
                  dominantBaseline="central"
                >
                  {section.title}
                </text>
              </g>
            ))}
          </g>
        </g>
      </svg>

      <div className="der-zoombar" role="toolbar" aria-label="Zoom do diagrama">
        <button
          type="button"
          className="der-zoombar__button"
          aria-label="Diminuir zoom"
          title="Diminuir zoom"
          onClick={() => zoomBy(1 / 1.2)}
        >
          −
        </button>
        <button
          type="button"
          className="der-zoombar__button der-zoombar__button--reset"
          aria-label="Redefinir zoom para 100%"
          title="Redefinir zoom para 100%"
          onClick={resetZoom}
        >
          100%
        </button>
        <button
          type="button"
          className="der-zoombar__button"
          aria-label="Aumentar zoom"
          title="Aumentar zoom"
          onClick={() => zoomBy(1.2)}
        >
          +
        </button>
        <button
          type="button"
          className="der-zoombar__button"
          aria-label="Ajustar diagrama à tela"
          title="Ajustar diagrama à tela"
          onClick={fitStage}
        >
          Ajustar
        </button>
      </div>

      {tooltip !== null && (
        <div
          className="der-tooltip"
          role="tooltip"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <span className="der-tooltip__name">{tooltip.relation.name}</span>
          <span className="der-tooltip__path">{relationTooltip(tooltip.relation)}</span>
          {tooltip.relation.disabled && (
            <span className="der-tooltip__disabled">desabilitada</span>
          )}
        </div>
      )}
    </div>
  );
}
