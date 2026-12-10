/** Estado puro de expansão dos grupos de tipo do Explorer.
 *
 *  O Explorer abre com todos os tipos **colapsados**: o cabeçalho mostra a
 *  contagem real e a query de objetos só roda quando o grupo é expandido
 *.
 *  Este módulo concentra a transição de estado testável; a UI só persiste e
 *  dispara as cargas.
 */

export function isTypeExpanded(expanded: readonly string[], type: string): boolean {
  return expanded.includes(type);
}

/** Alterna um grupo preservando a ordem dos demais. */
export function toggleExpandedType(expanded: readonly string[], type: string): string[] {
  return expanded.includes(type)
    ? expanded.filter(item => item !== type)
    : [...expanded, type];
}

/** "Colapsar tudo": nenhum grupo expandido; os dados carregados podem ficar
 *  em memória, mas não são exibidos até expandir de novo. */
export function collapseAllTypes(): string[] {
  return [];
}

/** "Expandir tudo": marca todos os tipos visíveis, sem duplicatas. */
export function expandAllTypes(types: readonly string[]): string[] {
  return [...new Set(types)];
}

/** Usado pelo botão do header para alternar entre expandir/colapsar tudo. */
export function allTypesExpanded(expanded: readonly string[], types: readonly string[]): boolean {
  if (types.length === 0) return false;
  const set = new Set(expanded);
  return types.every(type => set.has(type));
}

/** O campo Tipo aceita padrões LIKE (`%`/`_`) além do tipo exato. Usado para
 *  decidir quais "pastas" aparecem no recorte atual. */
export function matchesTypePattern(type: string, pattern: string): boolean {
  const value = String(type ?? '').toUpperCase();
  const raw = String(pattern ?? '').trim().toUpperCase();
  if (!raw || raw === '%') return true;
  if (!/[%_]/.test(raw)) return value === raw;
  const escaped = raw
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*')
    .replace(/_/g, '.');
  return new RegExp(`^${escaped}$`).test(value);
}

/** Agrega as contagens cruas do dicionário pela chave canônica do grupo
 *  (PACKAGE BODY → PACKAGE; tipos fora do catálogo → OUTROS). */
export function aggregateCounts(
  counts: Record<string, number>,
  keyOf: (type: string) => string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [type, value] of Object.entries(counts ?? {})) {
    const key = keyOf(type);
    out.set(key, (out.get(key) ?? 0) + (Number(value) || 0));
  }
  return out;
}

/** Total do recorte a partir das contagens já agregadas: soma em `%`, busca
 *  pela chave canônica no tipo exato e soma os tipos que casam no padrão. */
export function totalForType(
  type: string,
  counts: ReadonlyMap<string, number>,
  keyOf: (type: string) => string,
): number {
  const raw = String(type ?? '').trim();
  if (!raw || raw === '%') {
    return [...counts.values()].reduce((sum, value) => sum + value, 0);
  }
  if (!/[%_]/.test(raw)) {
    return counts.get(keyOf(raw)) ?? 0;
  }
  let total = 0;
  for (const [key, value] of counts) {
    if (matchesTypePattern(key, raw)) total += value;
  }
  return total;
}

/** Substitui as linhas de um grupo no array plano do Explorer.
 *
 *  Carregar/recarregar "TABLE" troca apenas as linhas de TABLE; VIEW e os
 *  demais grupos permanecem. `keyOf` recebe o `ObjectRow` e devolve a chave
 *  canônica do grupo (o mesmo `objectTypeMeta(...).key` usado na renderização).
 */
export function replaceTypeRows<T>(
  rows: readonly T[],
  groupKey: string,
  nextRows: readonly T[],
  keyOf: (row: T) => string,
): T[] {
  return [...rows.filter(row => keyOf(row) !== groupKey), ...nextRows];
}
