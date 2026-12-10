/* Cursor de célula do grid: movimentação/clamp puros para o keydown. */
export type GridCursor = { row: number; col: number };

/** Move o cursor (sem wrap), partindo da primeira linha visível quando null. */
export function moveGridCursor(
  cursor: GridCursor | null,
  deltaRow: number,
  deltaCol: number,
  rowCount: number,
  colCount: number,
  fallbackRow = 0,
): GridCursor | null {
  if (rowCount <= 0 || colCount <= 0) return null;
  const base = cursor ?? { row: fallbackRow, col: 0 };
  return {
    row: Math.max(0, Math.min(rowCount - 1, base.row + deltaRow)),
    col: Math.max(0, Math.min(colCount - 1, base.col + deltaCol)),
  };
}

/** Corrige um cursor que apontava para linha/coluna removida. */
export function clampGridCursor(
  cursor: GridCursor | null,
  rowCount: number,
  colCount: number,
): GridCursor | null {
  if (!cursor) return null;
  if (rowCount <= 0 || colCount <= 0) return null;
  const row = Math.max(0, Math.min(rowCount - 1, cursor.row));
  const col = Math.max(0, Math.min(colCount - 1, cursor.col));
  return row === cursor.row && col === cursor.col ? cursor : { row, col };
}
