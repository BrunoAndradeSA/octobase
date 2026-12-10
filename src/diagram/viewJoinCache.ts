/* Cache em memória do popup de Modelo. Puro para testar o cancelamento de uma
   busca sem deixar `loading` preso na chave. */

import type { ViewJoinGraph } from './types';

export type ViewJoinCacheEntry = {
  loading: boolean;
  graph?: ViewJoinGraph;
  error?: string;
};

export type ViewJoinCache = Record<string, ViewJoinCacheEntry>;

export function discardLoading(
  cache: ViewJoinCache,
  key: string,
): ViewJoinCache {
  if (!cache[key]?.loading) return cache;
  const next = { ...cache };
  delete next[key];
  return next;
}
