/* Helpers puros da pré-carga de VIEW: quais seções ainda estão em voo e como
   remover as concluídas sem deixar `…` preso na aba. */

export function isPending(
  pending: readonly string[] | undefined,
  key: string,
): boolean {
  return pending?.includes(key) ?? false;
}

export function pendingAfter(
  pending: readonly string[] | undefined,
  done: readonly string[],
): string[] {
  if (!pending || pending.length === 0) return [];
  const finished = new Set(done);
  return pending.filter(key => !finished.has(key));
}

/** Geração atual da carga de detalhe da aba; descarta lotes antigos. */
export function isCurrentSequence(
  sequences: Record<string, number>,
  tabId: string,
  seq: number,
): boolean {
  return sequences[tabId] === seq;
}
