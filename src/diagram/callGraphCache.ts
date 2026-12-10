/* Cache em memória do grafo de chamadas por aba/objeto. Sobrevive à troca de
   abas do painel; Atualizar limpa a entrada. */

import type { CallGraph } from './types';

export const CALL_GRAPH_TTL_MS = 5 * 60 * 1000;

type Entry = { graph: CallGraph; savedAt: number };

const cache = new Map<string, Entry>();

export function callGraphKey(
  tabId: string,
  owner: string,
  name: string,
  type: string,
): string {
  return `${tabId}|${owner.toUpperCase()}.${name.toUpperCase()}.${type.toUpperCase()}`;
}

export function loadCachedCallGraph(
  key: string,
  now: number = Date.now(),
): CallGraph | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (now - entry.savedAt > CALL_GRAPH_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.graph;
}

export function saveCachedCallGraph(
  key: string,
  graph: CallGraph,
  now: number = Date.now(),
): void {
  cache.set(key, { graph, savedAt: now });
}

export function clearCachedCallGraph(key: string): void {
  cache.delete(key);
}

export function clearCallGraphTab(tabId: string): void {
  const prefix = `${tabId}|`;
  for (const key of [...cache.keys()]) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

export function clearAllCallGraphCache(): void {
  cache.clear();
}
