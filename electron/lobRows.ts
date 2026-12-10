/* ============================================================================
   Substituição de células LOB por descritores antes do IPC.

   Puro de propósito: recebe as linhas cruas do driver, o metaData e um
   `register` injetado (o registry real no main, um fake nos testes).
   ========================================================================== */
import type { LobKind, LobRef } from './lobContent';

export function lobKindOf(meta: any): LobKind | null {
  const dbType = meta?.dbType;
  const base = String(dbType?.columnTypeName ?? dbType?.name ?? '')
    .toUpperCase()
    .replace(/^DB_TYPE_/, '');
  if (base === 'BLOB') return 'BLOB';
  if (base === 'CLOB') return 'CLOB';
  if (base === 'NCLOB') return 'NCLOB';
  return null;
}

export type LobBudget = { remaining: number };

export function replaceLobCells(
  rows: any[],
  meta: any[],
  register: (kind: LobKind, value: unknown) => LobRef | null,
  budget?: LobBudget,
  discard?: (value: unknown) => void,
): any[] {
  const lobColumns = new Map<string, LobKind>();
  for (const item of meta ?? []) {
    const name = String(item?.name ?? '');
    if (!name) continue;
    const kind = lobKindOf(item);
    if (kind) lobColumns.set(name, kind);
  }
  if (!lobColumns.size) return rows;

  return (rows ?? []).map(row => {
    if (!row || typeof row !== 'object') return row;
    const out: any = { ...row };
    for (const [column, kind] of lobColumns) {
      const value = row[column];
      if (value == null) continue;
      /* Orçamento do resultado: depois do teto, a célula vira marcador
         não acionável em vez de um link que o registry já descartou. */
      if (budget && budget.remaining <= 0) {
        /* O locator não pode ficar aberto só porque o orçamento acabou. */
        discard?.(value);
        out[column] = `<${kind}>`;
        continue;
      }
      const ref = register(kind, value);
      if (ref && budget) budget.remaining -= 1;
      if (!ref) discard?.(value);
      /* Se o registry recusar (limite/valor inesperado), não deixa o LOB cru
         atravessar o IPC: a célula vira um marcador não acionável. */
      out[column] = ref ?? `<${kind}>`;
    }
    return out;
  });
}
