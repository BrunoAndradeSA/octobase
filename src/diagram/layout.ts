/** Layout puro do DER: colunas visíveis, posições dos cards e arestas.
    Determinístico e sem React — o componente de Task 6 só desenha o resultado. */

import type {
  Rect,
  SchemaDiagram,
  SchemaDiagramColumn,
  SchemaDiagramRelation,
  SchemaDiagramTable,
} from './types';

export const MAX_VISIBLE_COLUMNS: number = 48;
export const CARD_W: number = 236;
export const HEADER_H: number = 30;
export const ROW_H: number = 18;
export const PAD_Y: number = 6;

const GAP_X = 56;
const GAP_Y = 44;
const LEVEL_GAP = 88;
const COMPONENT_GAP = 96;
const BAND_W = 1800;
const CANVAS_PAD = 48;
const SECTION_TITLE_H = 34;
const PARENT_TICK = 7;
const CROW_FOOT_OUT = 12;
const CROW_FOOT_SPREAD = 7;

export type LayoutTable = {
  name: string;
  rect: Rect;
  columns: SchemaDiagramColumn[];
  hiddenColumns: number;
};

export type LayoutEdge = {
  relationId: string;
  relation: SchemaDiagramRelation;
  path: string;
  crowFootPath: string;
  parentTickPath: string;
  /** Ponto médio do caminho principal (texto da aresta na variante join). */
  labelPoint: { x: number; y: number };
  /** Direção preferida para deslocar o label em caso de colisão. */
  labelAxis: 'x' | 'y';
  /** Variante call: seta na ponta de destino e origem marcada. */
  arrowPath?: string;
  originPoint?: { x: number; y: number };
  /** Pontos de controle do path, usados para recalcular bounds sem refazer
      arestas não afetadas por um arrasto. */
  points?: Array<{ x: number; y: number }>;
};

export type LayoutSection = { title: string; rect: Rect };

export type LayoutMode = 'layered' | 'grid' | 'circle';

export type LayoutOptions = {
  expandedTables?: ReadonlySet<string>;
  maxVisibleColumns?: number;
  bandWidth?: number;
  /** 'layered' mantém o DER; 'grid' e 'circle' são o re-layout do Modelo. */
  layout?: LayoutMode;
  /** Posições livres dos cards (Modelo): têm precedência sobre o layout. */
  positions?: ReadonlyMap<string, { x: number; y: number }>;
};

export type SchemaDiagramLayout = {
  tables: Map<string, LayoutTable>;
  edges: LayoutEdge[];
  sections: LayoutSection[];
  bounds: Rect;
};

type CardSpec = {
  table: SchemaDiagramTable;
  columns: SchemaDiagramColumn[];
  hidden: number;
  h: number;
};

type ComponentInfo = {
  names: string[];
  relations: SchemaDiagramRelation[];
};

type ComponentLayout = {
  component: ComponentInfo;
  rects: Map<string, Rect>;
  width: number;
  height: number;
};

type EdgeDraft = {
  edge: LayoutEdge;
  points: Array<{ x: number; y: number }>;
};

type Side = 'left' | 'right' | 'top' | 'bottom';

/** Ordem de string simples (sem locale) para o layout não variar por ambiente. */
function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Âncoras de coluna por tabela: colunas de FK de origem (source) e colunas
    referenciadas (target), pré-computadas em uma passada O(M). O layout calcula
    isso uma vez; daí `visibleColumns` por tabela vira O(colunas), não O(M)
    por tabela (o que era O(N×M) no total em schemas grandes). */
export type AnchorColumns = {
  source: Map<string, string[]>;
  target: Map<string, string[]>;
};

export function buildAnchorColumns(
  names: readonly string[],
  relations: readonly SchemaDiagramRelation[],
): AnchorColumns {
  const source = new Map<string, string[]>();
  const target = new Map<string, string[]>();
  for (const name of names) {
    source.set(name, []);
    target.set(name, []);
  }
  for (const relation of relations) {
    const src = source.get(relation.source);
    if (src) {
      for (const column of relation.sourceColumns) {
        if (!src.includes(column)) src.push(column);
      }
    }
    const dst = target.get(relation.target);
    if (dst) {
      for (const column of relation.targetColumns) {
        if (!dst.includes(column)) dst.push(column);
      }
    }
  }
  return { source, target };
}

/** Colunas visíveis a partir das âncoras já pré-computadas (O(colunas)). */
function visibleColumnsFromAnchors(
  table: SchemaDiagramTable,
  sourceAnchors: readonly string[],
  targetAnchors: readonly string[],
  expanded: ReadonlySet<string>,
  maxVisible: number = MAX_VISIBLE_COLUMNS,
): { columns: SchemaDiagramColumn[]; hidden: number } {
  const byName = new Map<string, SchemaDiagramColumn>();
  for (const column of table.columns) byName.set(column.name, column);

  const keys: SchemaDiagramColumn[] = [];
  const seen = new Set<string>();
  const add = (name: string): void => {
    if (seen.has(name)) return;
    const column = byName.get(name);
    if (!column) return;
    seen.add(name);
    keys.push(column);
  };

  for (const name of table.primaryKey) add(name);
  for (const column of table.columns) {
    if (column.pk) add(column.name);
  }
  for (const name of sourceAnchors) add(name);
  for (const name of targetAnchors) add(name);
  for (const column of table.columns) {
    if (column.fk) add(column.name);
  }

  const rest = table.columns.filter(column => !seen.has(column.name));
  if (expanded.has(table.name)) {
    return { columns: [...keys, ...rest], hidden: 0 };
  }

  const limit = Math.max(
    0,
    Math.floor(Number.isFinite(maxVisible) ? maxVisible : MAX_VISIBLE_COLUMNS),
  );
  if (keys.length >= limit) {
    return { columns: keys, hidden: rest.length };
  }
  const shown = rest.slice(0, limit - keys.length);
  return { columns: [...keys, ...shown], hidden: rest.length - shown.length };
}

/** Colunas que precisam de âncora: PK, FK de origem, colunas referenciadas e
    flags pk/fk do modelo; depois as demais na ordem original (COLUMN_ID). */
export function visibleColumns(
  table: SchemaDiagramTable,
  relations: readonly SchemaDiagramRelation[],
  expanded: ReadonlySet<string>,
  maxVisible: number = MAX_VISIBLE_COLUMNS,
): { columns: SchemaDiagramColumn[]; hidden: number } {
  const anchors = buildAnchorColumns([table.name], relations);
  return visibleColumnsFromAnchors(
    table,
    anchors.source.get(table.name) ?? [],
    anchors.target.get(table.name) ?? [],
    expanded,
    maxVisible,
  );
}

/** Altura do card: as 48 linhas visíveis e, quando truncado, a linha `+N colunas`. */
function cardHeight(visibleCount: number, hidden: number): number {
  const rows = visibleCount + (hidden > 0 ? 1 : 0);
  return HEADER_H + PAD_Y * 2 + rows * ROW_H;
}

/** Níveis pai → filho. Ciclos e auto-FK são ignorados no cálculo (mas seguem
    desenhados); pais são percorridos por nome para determinismo.
    Recursivo de propósito: a profundidade é a cadeia de FK mais longa e o
    benchmark local completou uma cadeia de 20.000 sem estouro de pilha — o
    risco real só aparece acima de ~50k de profundidade (irreal para schemas). */
function computeLevels(
  names: readonly string[],
  relations: readonly SchemaDiagramRelation[],
  sourceAtTop: boolean,
): Map<string, number> {
  const parentSets = new Map<string, Set<string>>();
  for (const name of names) parentSets.set(name, new Set());
  for (const relation of relations) {
    if (relation.source === relation.target) continue;
    /* ER/join: alvo (referenciado) acima. Call graph: chamador acima. */
    const below = sourceAtTop ? relation.target : relation.source;
    const above = sourceAtTop ? relation.source : relation.target;
    parentSets.get(below)?.add(above);
  }
  const parents = new Map<string, string[]>();
  for (const name of names) {
    parents.set(name, [...(parentSets.get(name) ?? [])].sort(compareNames));
  }

  const level = new Map<string, number>();
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (name: string): number => {
    state.set(name, 1);
    let value = 0;
    for (const parent of parents.get(name) ?? []) {
      const parentState = state.get(parent) ?? 0;
      if (parentState === 1) continue;
      if (parentState === 0) visit(parent);
      value = Math.max(value, (level.get(parent) ?? 0) + 1);
    }
    state.set(name, 2);
    level.set(name, value);
    return value;
  };
  for (const name of [...names].sort(compareNames)) {
    if ((state.get(name) ?? 0) === 0) visit(name);
  }
  return level;
}

/** Divide uma sequência em linhas que cabem na faixa, sem cortar cards. */
function splitRows(names: readonly string[], bandWidth: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let rowWidth = 0;
  for (const name of names) {
    if (row.length > 0 && rowWidth + GAP_X + CARD_W > bandWidth) {
      rows.push(row);
      row = [];
      rowWidth = 0;
    }
    rowWidth = row.length === 0 ? CARD_W : rowWidth + GAP_X + CARD_W;
    row.push(name);
  }
  if (row.length > 0) rows.push(row);
  return rows;
}

function layoutComponent(
  component: ComponentInfo,
  levels: ReadonlyMap<string, number>,
  cards: ReadonlyMap<string, CardSpec>,
  bandWidth: number,
): ComponentLayout {
  const parentSets = new Map<string, Set<string>>();
  for (const name of component.names) parentSets.set(name, new Set());
  for (const relation of component.relations) {
    if (relation.source === relation.target) continue;
    parentSets.get(relation.source)?.add(relation.target);
  }
  const parents = new Map<string, string[]>();
  for (const name of component.names) {
    parents.set(name, [...(parentSets.get(name) ?? [])].sort(compareNames));
  }

  const byLevel = new Map<number, string[]>();
  for (const name of component.names) {
    const level = levels.get(name) ?? 0;
    const list = byLevel.get(level);
    if (list) list.push(name);
    else byLevel.set(level, [name]);
  }
  const levelKeys = [...byLevel.keys()].sort((a, b) => a - b);

  /* Uma passada ascendente já usa a ordem final do nível anterior; duas
     passadas dariam a mesma ordem. */
  let previousOrder: string[] = [];
  for (const level of levelKeys) {
    const list = byLevel.get(level) as string[];
    if (level === 0 || previousOrder.length === 0) {
      list.sort(compareNames);
    } else {
      const indexByName = new Map<string, number>();
      for (let index = 0; index < previousOrder.length; index += 1) {
        indexByName.set(previousOrder[index], index);
      }
      const barycenter = new Map<string, number | null>();
      for (const name of list) {
        let sum = 0;
        let count = 0;
        for (const parent of parents.get(name) ?? []) {
          const index = indexByName.get(parent);
          if (index === undefined) continue;
          sum += index;
          count += 1;
        }
        barycenter.set(name, count > 0 ? sum / count : null);
      }
      list.sort((a, b) => {
        const ba = barycenter.get(a) ?? null;
        const bb = barycenter.get(b) ?? null;
        if (ba === null && bb === null) return compareNames(a, b);
        if (ba === null) return 1;
        if (bb === null) return -1;
        return ba - bb || compareNames(a, b);
      });
    }
    byLevel.set(level, list);
    previousOrder = list;
  }

  const rects = new Map<string, Rect>();
  let y = 0;
  for (let levelIndex = 0; levelIndex < levelKeys.length; levelIndex += 1) {
    const rows = splitRows(byLevel.get(levelKeys[levelIndex]) as string[], bandWidth);
    let rowY = y;
    let lastRowHeight = 0;
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      if (rowIndex > 0) rowY += lastRowHeight + GAP_Y;
      let x = 0;
      let rowHeight = 0;
      for (const name of rows[rowIndex]) {
        const card = cards.get(name);
        const height = card ? card.h : HEADER_H + PAD_Y * 2;
        rects.set(name, { x, y: rowY, w: CARD_W, h: height });
        x += CARD_W + GAP_X;
        rowHeight = Math.max(rowHeight, height);
      }
      lastRowHeight = rowHeight;
    }
    y = rowY + lastRowHeight;
    if (levelIndex < levelKeys.length - 1) y += LEVEL_GAP;
  }

  let width = 0;
  let height = 0;
  for (const rect of rects.values()) {
    width = Math.max(width, rect.x + rect.w);
    height = Math.max(height, rect.y + rect.h);
  }
  return { component, rects, width, height };
}

function layoutGrid(
  names: readonly string[],
  cards: ReadonlyMap<string, CardSpec>,
  bandWidth: number,
): { rects: Map<string, Rect>; width: number; height: number } {
  const rects = new Map<string, Rect>();
  const rows = splitRows([...names].sort(compareNames), bandWidth);
  let y = 0;
  for (const row of rows) {
    let x = 0;
    let rowHeight = 0;
    for (const name of row) {
      const card = cards.get(name);
      const height = card ? card.h : HEADER_H + PAD_Y * 2;
      rects.set(name, { x, y, w: CARD_W, h: height });
      x += CARD_W + GAP_X;
      rowHeight = Math.max(rowHeight, height);
    }
    y += rowHeight + GAP_Y;
  }
  let width = 0;
  let height = 0;
  for (const rect of rects.values()) {
    width = Math.max(width, rect.x + rect.w);
    height = Math.max(height, rect.y + rect.h);
  }
  return { rects, width, height };
}

function layoutCircle(
  names: readonly string[],
  cards: ReadonlyMap<string, CardSpec>,
): { rects: Map<string, Rect>; width: number; height: number } {
  const rects = new Map<string, Rect>();
  if (names.length === 0) return { rects, width: 0, height: 0 };
  const heights = names.map(name => cards.get(name)?.h ?? HEADER_H + PAD_Y * 2);
  const maxH = Math.max(...heights);
  if (names.length === 1) {
    rects.set(names[0], { x: 0, y: 0, w: CARD_W, h: heights[0] });
    return { rects, width: CARD_W, height: heights[0] };
  }
  const circumference = names.length * (CARD_W + GAP_X + 40);
  const radius = Math.max(300, circumference / (2 * Math.PI));
  const centerX = radius + CARD_W / 2;
  const centerY = radius + maxH / 2;
  names.forEach((name, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / names.length;
    const height = heights[index];
    rects.set(name, {
      x: centerX + Math.cos(angle) * radius - CARD_W / 2,
      y: centerY + Math.sin(angle) * radius - height / 2,
      w: CARD_W,
      h: height,
    });
  });
  return {
    rects,
    width: 2 * radius + CARD_W,
    height: 2 * radius + maxH,
  };
}

function columnAnchorY(table: LayoutTable, names: readonly string[]): number {
  const name = names[0];
  if (name) {
    const index = table.columns.findIndex(column => column.name === name);
    if (index >= 0) {
      return table.rect.y + HEADER_H + PAD_Y + index * ROW_H + ROW_H / 2;
    }
  }
  /* Modelo parcial: ancora no centro do header. */
  return table.rect.y + HEADER_H / 2;
}

function crowFoot(
  x: number,
  y: number,
  side: Side,
  track: (x: number, y: number) => void,
): string {
  let prongs: Array<[number, number]>;
  if (side === 'right') {
    prongs = [
      [x + CROW_FOOT_OUT, y - CROW_FOOT_SPREAD],
      [x + CROW_FOOT_OUT, y],
      [x + CROW_FOOT_OUT, y + CROW_FOOT_SPREAD],
    ];
  } else if (side === 'left') {
    prongs = [
      [x - CROW_FOOT_OUT, y - CROW_FOOT_SPREAD],
      [x - CROW_FOOT_OUT, y],
      [x - CROW_FOOT_OUT, y + CROW_FOOT_SPREAD],
    ];
  } else if (side === 'bottom') {
    prongs = [
      [x - CROW_FOOT_SPREAD, y + CROW_FOOT_OUT],
      [x, y + CROW_FOOT_OUT],
      [x + CROW_FOOT_SPREAD, y + CROW_FOOT_OUT],
    ];
  } else {
    prongs = [
      [x - CROW_FOOT_SPREAD, y - CROW_FOOT_OUT],
      [x, y - CROW_FOOT_OUT],
      [x + CROW_FOOT_SPREAD, y - CROW_FOOT_OUT],
    ];
  }
  track(x, y);
  const parts: string[] = [];
  for (const [prongX, prongY] of prongs) {
    track(prongX, prongY);
    parts.push(`M ${formatNumber(x)} ${formatNumber(y)} L ${formatNumber(prongX)} ${formatNumber(prongY)}`);
  }
  return parts.join(' ');
}

function parentTick(
  x: number,
  y: number,
  side: Side,
  track: (x: number, y: number) => void,
): string {
  if (side === 'left' || side === 'right') {
    const from = y - PARENT_TICK;
    const to = y + PARENT_TICK;
    track(x, from);
    track(x, to);
    return `M ${formatNumber(x)} ${formatNumber(from)} L ${formatNumber(x)} ${formatNumber(to)}`;
  }
  const from = x - PARENT_TICK;
  const to = x + PARENT_TICK;
  track(from, y);
  track(to, y);
  return `M ${formatNumber(from)} ${formatNumber(y)} L ${formatNumber(to)} ${formatNumber(y)}`;
}

function midpointOfPath(points: Array<{ x: number; y: number }>): { x: number; y: number } {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 4) {
    const [p0, p1, p2, p3] = points;
    return {
      x: 0.125 * p0.x + 0.375 * p1.x + 0.375 * p2.x + 0.125 * p3.x,
      y: 0.125 * p0.y + 0.375 * p1.y + 0.375 * p2.y + 0.125 * p3.y,
    };
  }
  let total = 0;
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    const length = Math.hypot(dx, dy);
    lengths.push(length);
    total += length;
  }
  if (total === 0) return points[0];
  let remaining = total / 2;
  for (let i = 0; i < lengths.length; i += 1) {
    if (remaining <= lengths[i]) {
      const ratio = lengths[i] === 0 ? 0 : remaining / lengths[i];
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * ratio,
        y: points[i].y + (points[i + 1].y - points[i].y) * ratio,
      };
    }
    remaining -= lengths[i];
  }
  return points[points.length - 1];
}

function buildEdge(
  relation: SchemaDiagramRelation,
  source: LayoutTable,
  target: LayoutTable,
  lane: number,
): EdgeDraft {
  const points: Array<{ x: number; y: number }> = [];
  const mainPoints: Array<{ x: number; y: number }> = [];
  const track = (x: number, y: number): void => {
    points.push({ x, y });
  };
  const trackMain = (x: number, y: number): void => {
    mainPoints.push({ x, y });
  };
  const isJoin = relation.kind === 'join';

  const sourceCenterX = source.rect.x + source.rect.w / 2;
  const sourceCenterY = source.rect.y + source.rect.h / 2;
  const targetCenterX = target.rect.x + target.rect.w / 2;
  const targetCenterY = target.rect.y + target.rect.h / 2;

  let side: Side;
  if (source.name === target.name) side = 'right';
  else if (targetCenterX > sourceCenterX) side = 'right';
  else if (targetCenterX < sourceCenterX) side = 'left';
  else if (targetCenterY > sourceCenterY) side = 'bottom';
  else side = 'top';

  /* Lane de 16px: o label de aresta tem ~14px de altura; 10px sobrepunha
     labels de FKs paralelas. */
  const laneShift = lane * 16;
  let path: string;
  let crowFootPath: string;
  let parentTickPath: string;
  let labelPoint: { x: number; y: number };
  let labelAxis: 'x' | 'y';
  let pathStart: { x: number; y: number };
  let pathTangent: { x: number; y: number };
  let pathEnd: { x: number; y: number };

  if (source.name === target.name) {
    /* Auto-FK: laço de três segmentos à direita; lanes abrem laços paralelos. */
    const edgeX = source.rect.x + source.rect.w;
    const startY = columnAnchorY(source, relation.sourceColumns);
    let endY = columnAnchorY(target, relation.targetColumns);
    if (Math.abs(endY - startY) < 1) endY = startY + ROW_H;
    const loopX = edgeX + 40 + laneShift;
    path = `M ${formatNumber(edgeX)} ${formatNumber(startY)}`
      + ` L ${formatNumber(loopX)} ${formatNumber(startY)}`
      + ` L ${formatNumber(loopX)} ${formatNumber(endY)}`
      + ` L ${formatNumber(edgeX)} ${formatNumber(endY)}`;
    track(edgeX, startY);
    track(loopX, startY);
    track(loopX, endY);
    track(edgeX, endY);
    pathStart = { x: edgeX, y: startY };
    pathTangent = { x: loopX, y: endY };
    pathEnd = { x: edgeX, y: endY };
    labelPoint = { x: loopX, y: (startY + endY) / 2 };
    labelAxis = 'x';
    crowFootPath = isJoin ? '' : crowFoot(edgeX, startY, 'right', track);
    parentTickPath = isJoin ? '' : parentTick(edgeX, endY, 'right', track);
  } else if (side === 'right' || side === 'left') {
    const direction = side === 'right' ? 1 : -1;
    const startX = side === 'right' ? source.rect.x + source.rect.w : source.rect.x;
    const endX = side === 'right' ? target.rect.x : target.rect.x + target.rect.w;
    const startY = columnAnchorY(source, relation.sourceColumns);
    const endY = columnAnchorY(target, relation.targetColumns);
    const control = Math.max(40, Math.abs(endX - startX) / 2);
    const c1x = startX + direction * control;
    const c1y = startY + laneShift;
    const c2x = endX - direction * control;
    const c2y = endY + laneShift;
    path = `M ${formatNumber(startX)} ${formatNumber(startY)}`
      + ` C ${formatNumber(c1x)} ${formatNumber(c1y)}`
      + ` ${formatNumber(c2x)} ${formatNumber(c2y)}`
      + ` ${formatNumber(endX)} ${formatNumber(endY)}`;
    track(startX, startY);
    track(c1x, c1y);
    track(c2x, c2y);
    track(endX, endY);
    trackMain(startX, startY);
    trackMain(c1x, c1y);
    trackMain(c2x, c2y);
    trackMain(endX, endY);
    pathStart = { x: startX, y: startY };
    pathTangent = { x: c2x, y: c2y };
    pathEnd = { x: endX, y: endY };
    labelPoint = midpointOfPath(mainPoints);
    labelAxis = 'y';
    crowFootPath = isJoin ? '' : crowFoot(startX, startY, side, track);
    parentTickPath = isJoin ? '' : parentTick(endX, endY, side, track);
  } else {
    const downward = side === 'bottom';
    const direction = downward ? 1 : -1;
    const startY = downward ? source.rect.y + source.rect.h : source.rect.y;
    const endY = downward ? target.rect.y : target.rect.y + target.rect.h;
    const startX = clamp(
      source.rect.x + source.rect.w / 2,
      source.rect.x,
      source.rect.x + source.rect.w,
    );
    const endX = clamp(
      target.rect.x + target.rect.w / 2,
      target.rect.x,
      target.rect.x + target.rect.w,
    );
    const control = Math.max(36, Math.abs(endY - startY) / 2);
    const c1x = startX + laneShift;
    const c1y = startY + direction * control;
    const c2x = endX + laneShift;
    const c2y = endY - direction * control;
    path = `M ${formatNumber(startX)} ${formatNumber(startY)}`
      + ` C ${formatNumber(c1x)} ${formatNumber(c1y)}`
      + ` ${formatNumber(c2x)} ${formatNumber(c2y)}`
      + ` ${formatNumber(endX)} ${formatNumber(endY)}`;
    track(startX, startY);
    track(c1x, c1y);
    track(c2x, c2y);
    track(endX, endY);
    trackMain(startX, startY);
    trackMain(c1x, c1y);
    trackMain(c2x, c2y);
    trackMain(endX, endY);
    pathStart = { x: startX, y: startY };
    pathTangent = { x: c2x, y: c2y };
    pathEnd = { x: endX, y: endY };
    labelPoint = midpointOfPath(mainPoints);
    labelAxis = 'x';
    crowFootPath = isJoin ? '' : crowFoot(startX, startY, side, track);
    parentTickPath = isJoin ? '' : parentTick(endX, endY, side, track);
  }

  let arrowPath: string | undefined;
  let originPoint: { x: number; y: number } | undefined;
  if (relation.kind === 'call' || relation.kind === 'declares') {
    const end = pathEnd;
    const previous = pathTangent;
    const origin = pathStart;
    originPoint = { x: origin.x, y: origin.y };
    let dx = end.x - previous.x;
    let dy = end.y - previous.y;
    const length = Math.hypot(dx, dy);
    if (length > 0.01) {
      dx /= length;
      dy /= length;
      const size = relation.kind === 'call' ? 12 : 8;
      const half = relation.kind === 'call' ? 6 : 4;
      const baseX = end.x - dx * size;
      const baseY = end.y - dy * size;
      const perpX = -dy;
      const perpY = dx;
      arrowPath = `M ${formatNumber(end.x)} ${formatNumber(end.y)}`
        + ` L ${formatNumber(baseX + perpX * half)} ${formatNumber(baseY + perpY * half)}`
        + ` L ${formatNumber(baseX - perpX * half)} ${formatNumber(baseY - perpY * half)} Z`;
    }
  }
  return {
    edge: {
      relationId: relation.id,
      relation,
      path,
      crowFootPath,
      parentTickPath,
      labelPoint,
      labelAxis,
      arrowPath,
      originPoint,
      points,
    },
    points,
  };
}

function buildEdges(
  relations: readonly SchemaDiagramRelation[],
  tables: ReadonlyMap<string, LayoutTable>,
): EdgeDraft[] {
  const drafts: EdgeDraft[] = [];
  const lanes = new Map<string, number>();
  for (const relation of relations) {
    const source = tables.get(relation.source);
    const target = tables.get(relation.target);
    if (!source || !target) continue;
    const pairKey = relation.source < relation.target
      ? `${relation.source}\u0000${relation.target}`
      : `${relation.target}\u0000${relation.source}`;
    const lane = lanes.get(pairKey) ?? 0;
    lanes.set(pairKey, lane + 1);
    drafts.push(buildEdge(relation, source, target, lane));
  }
  return drafts;
}

/** Layout do DER: componentes conexos, níveis com quebra de ciclo, faixas,
    seção de isoladas, empacotamento e arestas com âncoras por coluna. */
export function buildSchemaDiagramLayout(
  diagram: SchemaDiagram,
  options: LayoutOptions = {},
): SchemaDiagramLayout {
  const expanded = options.expandedTables ?? new Set<string>();
  const bandWidth = options.bandWidth != null && options.bandWidth > 0
    ? options.bandWidth
    : BAND_W;
  const maxVisible = options.maxVisibleColumns;

  const tableByName = new Map<string, SchemaDiagramTable>();
  for (const table of diagram.tables) {
    if (!tableByName.has(table.name)) tableByName.set(table.name, table);
  }
  const names = [...tableByName.keys()].sort(compareNames);
  if (names.length === 0) {
    return { tables: new Map(), edges: [], sections: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
  }

  const anchors = buildAnchorColumns(names, diagram.relations);
  const cards = new Map<string, CardSpec>();
  for (const name of names) {
    const table = tableByName.get(name) as SchemaDiagramTable;
    const visible = visibleColumnsFromAnchors(
      table,
      anchors.source.get(name) ?? [],
      anchors.target.get(name) ?? [],
      expanded,
      maxVisible,
    );
    cards.set(name, {
      table,
      columns: visible.columns,
      hidden: visible.hidden,
      h: cardHeight(visible.columns.length, visible.hidden),
    });
  }

  if (options.positions && options.positions.size > 0) {
    const fallback = layoutGrid(names, cards, bandWidth);
    const tables = new Map<string, LayoutTable>();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const name of names) {
      const card = cards.get(name);
      const base = fallback.rects.get(name);
      if (!card || !base) continue;
      const position = options.positions.get(name);
      const rect: Rect = position
        ? { x: position.x, y: position.y, w: CARD_W, h: card.h }
        : base;
      tables.set(name, {
        name,
        rect,
        columns: card.columns,
        hiddenColumns: card.hidden,
      });
      minX = Math.min(minX, rect.x);
      minY = Math.min(minY, rect.y);
      maxX = Math.max(maxX, rect.x + rect.w);
      maxY = Math.max(maxY, rect.y + rect.h);
    }
    if (tables.size === 0) {
      return { tables, edges: [], sections: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
    }
    const relations = diagram.relations.filter(
      relation => tables.has(relation.source) && tables.has(relation.target),
    );
    const edges = buildEdges(relations, tables).map(draft => draft.edge);
    return {
      tables,
      edges,
      sections: [],
      bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    };
  }

  const layoutMode = options.layout ?? 'layered';
  if (layoutMode === 'grid' || layoutMode === 'circle') {
    const placed = layoutMode === 'grid'
      ? layoutGrid(names, cards, bandWidth)
      : layoutCircle(names, cards);
    const tables = new Map<string, LayoutTable>();
    for (const name of names) {
      const card = cards.get(name);
      const rect = placed.rects.get(name);
      if (!card || !rect) continue;
      tables.set(name, {
        name,
        rect,
        columns: card.columns,
        hiddenColumns: card.hidden,
      });
    }
    const relations = diagram.relations.filter(
      relation => tables.has(relation.source) && tables.has(relation.target),
    );
    const edges = buildEdges(relations, tables).map(draft => draft.edge);
    return {
      tables,
      edges,
      sections: [],
      bounds: { x: 0, y: 0, w: placed.width, h: placed.height },
    };
  }

  /* Só relações com as duas pontas no conjunto são desenhadas/consideradas. */
  const internalRelations = diagram.relations.filter(
    relation => tableByName.has(relation.source) && tableByName.has(relation.target),
  );

  const adjacency = new Map<string, Set<string>>();
  for (const name of names) adjacency.set(name, new Set());
  for (const relation of internalRelations) {
    adjacency.get(relation.source)?.add(relation.target);
    adjacency.get(relation.target)?.add(relation.source);
  }

  const components: ComponentInfo[] = [];
  const visited = new Set<string>();
  for (const name of names) {
    if (visited.has(name)) continue;
    const queue: string[] = [name];
    visited.add(name);
    const members: string[] = [];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      members.push(current);
      for (const neighbor of adjacency.get(current) ?? []) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
    members.sort(compareNames);
    const memberSet = new Set(members);
    components.push({
      names: members,
      relations: internalRelations.filter(
        relation => memberSet.has(relation.source) && memberSet.has(relation.target),
      ),
    });
  }

  const levels = computeLevels(
    names,
    internalRelations,
    diagram.variant === 'call',
  );
  const touched = new Set<string>();
  for (const relation of internalRelations) {
    touched.add(relation.source);
    touched.add(relation.target);
  }

  const relatedComponents = components.filter(
    component => component.names.length > 1 || touched.has(component.names[0]),
  );
  const isolatedNames = components
    .filter(component => component.names.length === 1 && !touched.has(component.names[0]))
    .map(component => component.names[0])
    .sort(compareNames);

  const componentLayouts = relatedComponents.map(component => (
    layoutComponent(component, levels, cards, bandWidth)
  ));

  const placements = new Map<string, Rect>();
  let packWidth = 0;
  let packHeight = 0;

  if (componentLayouts.length > 0) {
    /* Componentes maiores primeiro; empate pelo nome da primeira tabela. */
    const ordered = [...componentLayouts].sort((a, b) => {
      const areaA = a.width * a.height;
      const areaB = b.width * b.height;
      return areaB - areaA || compareNames(a.component.names[0], b.component.names[0]);
    });
    const targetWidth = bandWidth * 1.25;
    let shelfX = 0;
    let shelfY = 0;
    let shelfHeight = 0;
    for (const item of ordered) {
      if (shelfX > 0 && shelfX + item.width > targetWidth) {
        shelfY += shelfHeight + COMPONENT_GAP;
        shelfX = 0;
        shelfHeight = 0;
      }
      for (const [name, rect] of item.rects) {
        placements.set(name, {
          x: shelfX + rect.x,
          y: shelfY + rect.y,
          w: rect.w,
          h: rect.h,
        });
      }
      shelfX += item.width + COMPONENT_GAP;
      shelfHeight = Math.max(shelfHeight, item.height);
      packWidth = Math.max(packWidth, shelfX - COMPONENT_GAP);
    }
    packHeight = shelfY + shelfHeight;
  }

  const sections: LayoutSection[] = [];
  if (isolatedNames.length > 0) {
    const grid = layoutGrid(isolatedNames, cards, bandWidth);
    if (componentLayouts.length > 0) {
      const sectionTop = packHeight + COMPONENT_GAP;
      for (const [name, rect] of grid.rects) {
        placements.set(name, {
          x: rect.x,
          y: sectionTop + SECTION_TITLE_H + rect.y,
          w: rect.w,
          h: rect.h,
        });
      }
      sections.push({
        title: 'TABELAS SEM RELACIONAMENTOS',
        rect: {
          x: 0,
          y: sectionTop,
          w: Math.max(grid.width, packWidth),
          h: SECTION_TITLE_H + grid.height,
        },
      });
    } else {
      /* Sem nenhuma relação o diagrama inteiro é o grid, sem título. */
      for (const [name, rect] of grid.rects) {
        placements.set(name, { x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      }
    }
  }

  const tables = new Map<string, LayoutTable>();
  for (const name of names) {
    const rect = placements.get(name);
    const card = cards.get(name);
    if (!rect || !card) continue;
    tables.set(name, {
      name,
      rect: {
        x: rect.x + CANVAS_PAD,
        y: rect.y + CANVAS_PAD,
        w: rect.w,
        h: rect.h,
      },
      columns: card.columns,
      hiddenColumns: card.hidden,
    });
  }

  const shiftedSections = sections.map(section => ({
    title: section.title,
    rect: {
      x: section.rect.x + CANVAS_PAD,
      y: section.rect.y + CANVAS_PAD,
      w: section.rect.w,
      h: section.rect.h,
    },
  }));

  const edgeDrafts = buildEdges(diagram.relations, tables);

  /* Bounds cobrem cards e também os controles/laços das arestas. */
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const table of tables.values()) {
    minX = Math.min(minX, table.rect.x);
    minY = Math.min(minY, table.rect.y);
    maxX = Math.max(maxX, table.rect.x + table.rect.w);
    maxY = Math.max(maxY, table.rect.y + table.rect.h);
  }
  for (const draft of edgeDrafts) {
    for (const point of draft.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  const left = Math.min(0, minX - CANVAS_PAD);
  const top = Math.min(0, minY - CANVAS_PAD);
  const right = maxX + CANVAS_PAD;
  const bottom = maxY + CANVAS_PAD;

  return {
    tables,
    edges: edgeDrafts.map(draft => draft.edge),
    sections: shiftedSections,
    bounds: {
      x: left,
      y: top,
      w: Math.max(0, right - left),
      h: Math.max(0, bottom - top),
    },
  };
}

/** Aplica posições manuais sobre um layout base já calculado. Reutiliza os
    objetos dos cards que não mudaram (memoização do renderer) e reconstrói
    apenas as arestas internas. Não recalcula colunas, seções nem o layout. */
export function applySchemaDiagramPositions(
  layout: SchemaDiagramLayout,
  relations: readonly SchemaDiagramRelation[],
  positions: ReadonlyMap<string, { x: number; y: number }>,
): SchemaDiagramLayout {
  if (positions.size === 0) return layout;
  const changedTables = new Set<string>();
  const tables = new Map(layout.tables);
  for (const [name, position] of positions) {
    const table = tables.get(name);
    if (!table) continue;
    if (table.rect.x === position.x && table.rect.y === position.y) continue;
    changedTables.add(name);
    tables.set(name, {
      ...table,
      rect: { ...table.rect, x: position.x, y: position.y },
    });
  }
  if (!changedTables.size) return layout;
  /* Só arestas incidentes às tabelas movidas são reconstruídas; as demais
     reutilizam o objeto do layout base (cache do renderer por identidade).
     A numeração de lanes percorre as relações na mesma ordem do buildEdges. */
  const lanes = new Map<string, number>();
  const rebuilt = new Map<string, LayoutEdge>();
  for (const relation of relations) {
    const source = tables.get(relation.source);
    const target = tables.get(relation.target);
    if (!source || !target) continue;
    const pairKey = relation.source < relation.target
      ? `${relation.source}\u0000${relation.target}`
      : `${relation.target}\u0000${relation.source}`;
    const lane = lanes.get(pairKey) ?? 0;
    lanes.set(pairKey, lane + 1);
    if (
      changedTables.has(relation.source) ||
      changedTables.has(relation.target)
    ) {
      rebuilt.set(relation.id, buildEdge(relation, source, target, lane).edge);
    }
  }
  const edges = layout.edges.map(edge => rebuilt.get(edge.relationId) ?? edge);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const table of tables.values()) {
    minX = Math.min(minX, table.rect.x);
    minY = Math.min(minY, table.rect.y);
    maxX = Math.max(maxX, table.rect.x + table.rect.w);
    maxY = Math.max(maxY, table.rect.y + table.rect.h);
  }
  for (const edge of edges) {
    for (const point of edge.points ?? []) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  return {
    tables,
    edges,
    sections: [],
    bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
  };
}
