/* Plano de labels das arestas do diagrama (M17).
 *
 * A lane fixa (16px) separa FKs paralelas, mas labels de pares diferentes
 * ainda podem cair no mesmo ponto, sobre um card ou sobre outro label. Este
 * módulo resolve isso em coordenadas do mundo, uma vez por layout/seleção:
 * pan e zoom apenas mudam a transformação e o LOD, sem recalcular posições.
 *
 * O algoritmo é determinístico: labels priorizados (arestas selecionadas)
 * escolhem primeiro; cada um tenta um pequeno espiral de deslocamentos na
 * direção perpendicular à aresta e, se não houver espaço, é ocultado (o
 * tooltip continua disponível). Nada de DOM/React aqui. */

import type { Rect } from './types';

export type LabelBox = {
  id: string;
  /** Centro do label em coordenadas do mundo. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Deslocamento preferido: labels de arestas horizontais sobem/descem (y). */
  axis?: 'x' | 'y';
};

export type LabelPlacement = {
  x: number;
  y: number;
  hidden: boolean;
};

export type LabelLayoutOptions = {
  /** Cards (ou outros retângulos) que o label não deve cobrir. */
  obstacles?: readonly Rect[];
  /** Arestas selecionadas: escolhem a posição ideal antes das demais. */
  priority?: ReadonlySet<string>;
  /** Passo do espiral em unidades do mundo. */
  step?: number;
  /** Anéis máximos do espiral (0 = só a posição original). */
  rings?: number;
  /** Tamanho da célula do índice espacial. */
  cellSize?: number;
};

export const LABEL_STEP = 18;
export const LABEL_RINGS = 4;
const INDEX_CELL = 64;

function positive(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && (value as number) > 0 ? (value as number) : fallback;
}

function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Índice espacial simples para não comparar cada label com todos os cards. */
class RectIndex {
  private readonly cells = new Map<string, Rect[]>();

  constructor(private readonly cellSize: number) {}

  private cellKeys(rect: Rect): string[] {
    const x0 = Math.floor(rect.x / this.cellSize);
    const y0 = Math.floor(rect.y / this.cellSize);
    const x1 = Math.floor((rect.x + rect.w) / this.cellSize);
    const y1 = Math.floor((rect.y + rect.h) / this.cellSize);
    const keys: string[] = [];
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) keys.push(`${x},${y}`);
    }
    return keys;
  }

  add(rect: Rect): void {
    for (const key of this.cellKeys(rect)) {
      const list = this.cells.get(key);
      if (list) list.push(rect);
      else this.cells.set(key, [rect]);
    }
  }

  collides(rect: Rect): boolean {
    for (const key of this.cellKeys(rect)) {
      const list = this.cells.get(key);
      if (!list) continue;
      for (const other of list) {
        if (overlap(rect, other)) return true;
      }
    }
    return false;
  }
}

/** Deslocamentos em anéis; o eixo preferido vem primeiro em cada anel. */
function candidateOffsets(
  step: number,
  rings: number,
  axis: 'x' | 'y',
): Array<{ dx: number; dy: number }> {
  const out: Array<{ dx: number; dy: number }> = [{ dx: 0, dy: 0 }];
  const seen = new Set<string>(['0,0']);
  const push = (dx: number, dy: number): void => {
    const key = `${dx},${dy}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ dx, dy });
  };
  for (let ring = 1; ring <= rings; ring += 1) {
    const d = ring * step;
    if (axis === 'x') {
      push(-d, 0);
      push(d, 0);
      push(0, -d);
      push(0, d);
    } else {
      push(0, -d);
      push(0, d);
      push(-d, 0);
      push(d, 0);
    }
    for (let a = 1; a < ring; a += 1) {
      const b = ring;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          push(sx * a * step, sy * b * step);
          push(sx * b * step, sy * a * step);
        }
      }
    }
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) push(sx * d, sy * d);
    }
  }
  return out;
}

function boxRect(box: LabelBox, dx: number, dy: number): Rect {
  return {
    x: box.x - box.w / 2 + dx,
    y: box.y - box.h / 2 + dy,
    w: box.w,
    h: box.h,
  };
}

/**
 * Resolve posições dos labels. Retorna um mapa `id → {x,y,hidden}`.
 * Labels priorizados nunca são ocultados: se não houver espaço, voltam à
 * posição original (o usuário precisa ver a aresta selecionada).
 */
export function placeEdgeLabels(
  boxes: readonly LabelBox[],
  options: LabelLayoutOptions = {},
): Map<string, LabelPlacement> {
  const step = positive(options.step, LABEL_STEP);
  const rings = Number.isFinite(options.rings)
    ? Math.max(0, Math.trunc(options.rings as number))
    : LABEL_RINGS;
  const index = new RectIndex(positive(options.cellSize, INDEX_CELL));
  for (const obstacle of options.obstacles ?? []) index.add(obstacle);

  const priority = options.priority ?? new Set<string>();
  const ordered = [
    ...boxes.filter(box => priority.has(box.id)),
    ...boxes.filter(box => !priority.has(box.id)),
  ];

  const placements = new Map<string, LabelPlacement>();
  const seen = new Set<string>();
  for (const box of ordered) {
    if (seen.has(box.id)) continue;
    seen.add(box.id);
    const offsets = candidateOffsets(step, rings, box.axis ?? 'y');
    let chosen: { x: number; y: number } | null = null;
    for (const offset of offsets) {
      const rect = boxRect(box, offset.dx, offset.dy);
      if (index.collides(rect)) continue;
      index.add(rect);
      chosen = { x: box.x + offset.dx, y: box.y + offset.dy };
      break;
    }
    if (chosen !== null) {
      placements.set(box.id, { ...chosen, hidden: false });
      continue;
    }
    if (priority.has(box.id)) {
      /* Seleção visível mesmo em diagrama denso: mantém o ponto original. */
      index.add(boxRect(box, 0, 0));
      placements.set(box.id, { x: box.x, y: box.y, hidden: false });
      continue;
    }
    placements.set(box.id, { x: box.x, y: box.y, hidden: true });
  }
  return placements;
}
