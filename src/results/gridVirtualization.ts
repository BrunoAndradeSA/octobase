/* Janela virtual do grid de resultados e gatilho de carregamento por scroll.
   O grid deixa no DOM só as linhas próximas da viewport; espaçadores acima e
   abaixo preservam a altura total e a posição da barra de rolagem. */

export type VirtualWindow = {
  start: number;
  end: number;
  topPad: number;
  bottomPad: number;
};

export const DEFAULT_ROW_HEIGHT = 26;
export const DEFAULT_OVERSCAN = 8;
/** Distância do fim (px) que dispara a próxima página. */
export const SCROLL_LOAD_THRESHOLD = 320;
/** Page Up/Page Down rolam uma página de 200 linhas. */
export const PAGE_ROWS = 200;

/** Calcula o intervalo [start, end) de linhas a renderizar. */
export function virtualWindow(
  total: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  overscan = DEFAULT_OVERSCAN,
): VirtualWindow {
  const rows = Math.max(0, Math.floor(Number(total) || 0));
  const height = Math.max(1, Number(rowHeight) || DEFAULT_ROW_HEIGHT);
  const view = Math.max(0, Number(viewportHeight) || 0);
  const top = Math.max(0, Number(scrollTop) || 0);
  const over = Math.max(0, Math.floor(Number(overscan) || 0));

  const first = Math.floor(top / height);
  const visible = Math.ceil(view / height);
  const start = Math.max(0, Math.min(rows, first - over));
  /* +1 cobre a linha parcialmente visível no fim da viewport. */
  const end = Math.max(start, Math.min(rows, first + visible + over + 1));

  return {
    start,
    end,
    topPad: start * height,
    bottomPad: Math.max(0, (rows - end) * height),
  };
}

export type ScrollMetrics = {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
};

/** Verdadeiro quando o usuário chegou perto do fim e ainda há páginas. */
export function shouldLoadMore(
  metrics: ScrollMetrics,
  more: boolean | undefined,
  loading: boolean | undefined,
  threshold = SCROLL_LOAD_THRESHOLD,
): boolean {
  if (!more || loading) return false;
  const top = Number(metrics?.scrollTop);
  const client = Number(metrics?.clientHeight);
  const total = Number(metrics?.scrollHeight);
  if (!Number.isFinite(top) || !Number.isFinite(client) || !Number.isFinite(total)) {
    return false;
  }
  const remaining = total - top - client;
  return remaining <= Math.max(0, Number(threshold) || 0);
}

/** Alvo do Page Up/Page Down: uma página de linhas, limitado ao conteúdo. */
export function pageScrollTarget(
  currentTop: number,
  direction: 'up' | 'down',
  rowHeight: number,
  maxTop: number,
  rows = PAGE_ROWS,
): number {
  const height = Math.max(1, Number(rowHeight) || DEFAULT_ROW_HEIGHT);
  const count = Math.max(1, Math.floor(Number(rows) || PAGE_ROWS));
  const max = Math.max(0, Number(maxTop) || 0);
  const top = Math.max(0, Number(currentTop) || 0);
  const delta = count * height;
  return Math.max(0, Math.min(max, top + (direction === 'up' ? -delta : delta)));
}
