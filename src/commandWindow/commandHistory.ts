/* Histórico em memória da Command Window. Não persiste nada: fechar a aba
   descarta o histórico, então nenhuma senha ou comando sensível sobrevive à
   sessão (docs/GUIDELINES.md §1.6). */

/** Adiciona uma entrada não vazia, sem duplicar a imediatamente anterior e com
    teto de memória. */
export function pushCommandHistory(
  history: readonly string[],
  entry: string,
  limit = 100,
): string[] {
  const text = entry.trim();
  if (!text) return [...history];
  if (history[history.length - 1] === text) return [...history];
  const next = [...history, text];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** Move no histórico: -1 sobe (mais antigo → mais novo), +1 desce e devolve
    `index: null` com texto vazio ao passar do fim (rascunho novo). */
export function historyStep(
  history: readonly string[],
  index: number | null,
  delta: -1 | 1,
): { index: number | null; value: string } {
  if (!history.length) return { index: null, value: '' };
  if (delta < 0) {
    const next = index === null ? history.length - 1 : Math.max(0, index - 1);
    return { index: next, value: history[next] };
  }
  if (index === null) return { index: null, value: '' };
  const next = index + 1;
  return next >= history.length
    ? { index: null, value: '' }
    : { index: next, value: history[next] };
}
