/* Saneamento de linhas Oracle para IPC: LOBs viram descritores/tokens,
   Date -> ISO, Buffer -> hex e o restante vira primitivo clonável. Extraído do
   main.ts no G1. */
import { isLobRef } from './lobContent';
import { lobRegistry } from './lobRegistry';
import { replaceLobCells, type LobBudget } from './lobRows';

// Converte linhas Oracle em plain-JSON clonável via Electron IPC.
// LOBs NÃO são materializados aqui: `sanitizeResultRows` os troca por descritores
// antes desta função. Buffer de RAW continua hex; Date vira ISO.
export function sanitizeRows(rows: any[]): any[] {
  if (!rows) return [];
  return rows.map(row => {
    if (Array.isArray(row)) return row.map(sanitizeCell);
    const out: any = {};
    for (const k of Object.keys(row)) out[k] = sanitizeCell((row as any)[k]);
    return out;
  });
}

export function sanitizeCell(v: any): any {
  if (v === null || v === undefined) return null;
  /* Descritor de LOB é plain object e precisa atravessar o IPC intacto. */
  if (isLobRef(v)) return v;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString();
  // Buffer = RAW/LONG RAW, ou seja, bytes binários — não texto. Decodificar como
  // UTF-8 gerava NUL e U+FFFD no grid (ex.: v$session.SADDR, P1RAW). Hex é a
  // representação canônica usada pelos clientes Oracle e não corrompe acentos.
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)) return v.toString('hex').toUpperCase();
  try { return String(v); } catch { return '[unclonable]'; }
}

/** Troca colunas LOB por tokens e só então sanitiza o restante da linha. */
export function sanitizeResultRows(
  rows: any[],
  sessionId: string,
  meta: any[],
  lobBudget?: LobBudget,
): any[] {
  const withRefs = replaceLobCells(
    rows,
    meta ?? [],
    (kind, value) => lobRegistry.register(sessionId, kind, value),
    lobBudget,
    value => {
      const lob = value as { destroy?: () => Promise<void> } | null;
      if (!lob || typeof lob.destroy !== 'function') return;
      try {
        void lob.destroy()?.catch?.(() => {
          /* locator já liberado */
        });
      } catch {
        /* LOB inválido/sessão morta */
      }
    },
  );
  return sanitizeRows(withRefs);
}
