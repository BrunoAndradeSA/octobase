import type { GridCursor } from './gridCursor';

/** Seleção retangular do grid: âncora onde o gesto começou e foco atual. */
export type GridSelection = { anchor: GridCursor; focus: GridCursor };
export type GridRange = { top: number; bottom: number; left: number; right: number };
export type GridDelimitedFormat = 'tsv' | 'csv';
export type GridDelimitedOptions = { format: GridDelimitedFormat; header: boolean };

function clampIndex(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.trunc(value)));
}

export function startGridSelection(cell: GridCursor): GridSelection {
  return { anchor: cell, focus: cell };
}

export function extendGridSelection(
  selection: GridSelection | null,
  cell: GridCursor,
): GridSelection {
  return selection ? { ...selection, focus: cell } : startGridSelection(cell);
}

export function selectAllGrid(rowCount: number, colCount: number): GridSelection | null {
  if (rowCount <= 0 || colCount <= 0) return null;
  return {
    anchor: { row: 0, col: 0 },
    focus: { row: rowCount - 1, col: colCount - 1 },
  };
}

/** Intervalo normalizado; âncora e foco podem estar em qualquer ordem. */
export function gridSelectionRange(selection: GridSelection | null): GridRange | null {
  if (!selection) return null;
  return {
    top: Math.min(selection.anchor.row, selection.focus.row),
    bottom: Math.max(selection.anchor.row, selection.focus.row),
    left: Math.min(selection.anchor.col, selection.focus.col),
    right: Math.max(selection.anchor.col, selection.focus.col),
  };
}

export function clampGridSelection(
  selection: GridSelection | null,
  rowCount: number,
  colCount: number,
): GridSelection | null {
  if (!selection || rowCount <= 0 || colCount <= 0) return null;
  const clamp = (cell: GridCursor): GridCursor => ({
    row: clampIndex(cell.row, rowCount - 1),
    col: clampIndex(cell.col, colCount - 1),
  });
  return { anchor: clamp(selection.anchor), focus: clamp(selection.focus) };
}

export function isGridCellSelected(
  range: GridRange | null,
  row: number,
  col: number,
): boolean {
  if (!range) return false;
  return row >= range.top && row <= range.bottom && col >= range.left && col <= range.right;
}

function textOf(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

/** TSV não tem quoting: tabs e quebras viram espaço para não deslocar colunas. */
function tsvCell(value: unknown): string {
  return textOf(value).replace(/\t/g, ' ').replace(/\r?\n/g, ' ');
}

function csvCell(value: unknown): string {
  const text = textOf(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Serializa o recorte para o clipboard. Linhas fora do array são ignoradas. */
export function selectionDelimitedText(
  rows: readonly Record<string, any>[],
  columns: readonly string[],
  range: GridRange,
  options: GridDelimitedOptions,
): string {
  const top = Math.max(0, range.top);
  const bottom = Math.min(rows.length - 1, range.bottom);
  const left = Math.max(0, range.left);
  const right = Math.min(columns.length - 1, range.right);
  if (bottom < top || right < left) return '';
  const escape = options.format === 'csv' ? csvCell : tsvCell;
  const separator = options.format === 'csv' ? ',' : '\t';
  const selectedColumns = columns.slice(left, right + 1);
  const lines: string[] = [];
  if (options.header) lines.push(selectedColumns.map(escape).join(separator));
  for (let index = top; index <= bottom; index += 1) {
    const row = rows[index] ?? {};
    lines.push(selectedColumns.map(column => escape(row[column])).join(separator));
  }
  return lines.join('\n');
}
