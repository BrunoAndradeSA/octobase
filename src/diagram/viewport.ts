/** Matemática pura de pan, zoom, fit e culling do DER.
    Sem React e sem DOM: o componente de Task 6 só guarda `View` e desenha. */

import type { Rect } from './types';

/** x/y são a translação em pixels de tela; k é a escala mundo → tela. */
export type View = { x: number; y: number; k: number };
export type ViewportSize = { width: number; height: number };

/** Limites de zoom. O mínimo caiu de 0,08 para 0,02 (desvio local registrado
    no docs/GUIDELINES.md): sem isso o “Ajustar” não enquadra schemas de ~300
    tabelas (o fit pediria ~0,048). O LOD/culling assume a leitura. */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 2.5;

/** Padding de 32px por lado no fit (§8.2 usa w-64/h-64). */
const FIT_PADDING = 32;
/** Margem de culling em pixels de tela (§8.3). */
const CULL_MARGIN = 200;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Medida de viewport inválida vira 0 para o resultado continuar finito. */
function safeSize(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function clampZoom(k: number): number {
  return Number.isNaN(k) ? MIN_ZOOM : clamp(k, MIN_ZOOM, MAX_ZOOM);
}

/** Ponto do mundo sob um ponto da tela. */
export function screenToWorld(
  point: { x: number; y: number },
  view: View,
): { x: number; y: number } {
  return {
    x: (point.x - view.x) / view.k,
    y: (point.y - view.y) / view.k,
  };
}

/** Ponto da tela onde o mundo é desenhado. */
export function worldToScreen(
  point: { x: number; y: number },
  view: View,
): { x: number; y: number } {
  return {
    x: point.x * view.k + view.x,
    y: point.y * view.k + view.y,
  };
}

/** Zoom por fator mantendo o mundo sob o cursor fixo.
    O `k` é clampeado; se o fator não for positivo/finito, a view não muda. */
export function zoomAt(view: View, point: { x: number; y: number }, factor: number): View {
  if (!Number.isFinite(factor) || factor <= 0) {
    return { x: view.x, y: view.y, k: view.k };
  }
  const world = screenToWorld(point, view);
  const k = clampZoom(view.k * factor);
  return {
    x: point.x - world.x * k,
    y: point.y - world.y * k,
    k,
  };
}

/** Pan em pixels de tela; a escala é preservada. */
export function panBy(view: View, dx: number, dy: number): View {
  return { x: view.x + dx, y: view.y + dy, k: view.k };
}

/** Enquadra `bounds` centralizado, com padding em pixels de tela.
    `k` fica em `[MIN_ZOOM, maxZoom]` e `maxZoom` nunca passa de `MAX_ZOOM`. */
export function fitView(
  bounds: Rect,
  viewport: ViewportSize,
  padding: number = FIT_PADDING,
  maxZoom: number = 1,
): View {
  const pad = Number.isFinite(padding) ? Math.max(0, padding) : FIT_PADDING;
  const width = safeSize(viewport.width);
  const height = safeSize(viewport.height);
  const upper = clamp(Number.isFinite(maxZoom) ? maxZoom : 1, MIN_ZOOM, MAX_ZOOM);
  const availableW = Math.max(0, width - pad * 2);
  const availableH = Math.max(0, height - pad * 2);
  const fitW = bounds.w > 0 ? availableW / bounds.w : Number.POSITIVE_INFINITY;
  const fitH = bounds.h > 0 ? availableH / bounds.h : Number.POSITIVE_INFINITY;
  const raw = Math.min(fitW, fitH);
  const k = clamp(Number.isFinite(raw) ? raw : upper, MIN_ZOOM, upper);
  const centerX = bounds.x + bounds.w / 2;
  const centerY = bounds.y + bounds.h / 2;
  return {
    x: width / 2 - centerX * k,
    y: height / 2 - centerY * k,
    k,
  };
}

/** Retângulo do mundo coberto pela viewport, expandido por `margin` px de tela.
    É a base do culling de cards e arestas em §8.3. */
export function visibleWorldRect(
  view: View,
  viewport: ViewportSize,
  margin: number = CULL_MARGIN,
): Rect {
  const pad = Number.isFinite(margin) ? Math.max(0, margin) : CULL_MARGIN;
  const width = safeSize(viewport.width);
  const height = safeSize(viewport.height);
  return {
    x: (0 - pad - view.x) / view.k,
    y: (0 - pad - view.y) / view.k,
    w: (width + pad * 2) / view.k,
    h: (height + pad * 2) / view.k,
  };
}

/** Interseção de retângulos; bordas apenas encostando não contam. */
export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
