/* Chaves canônicas do Explorer — movidas de App.tsx (Task 7): agrupamento e
   contagens por chave canônica (PACKAGE BODY absorvido; fora do catálogo →
   OUTROS). Puro em runtime; nenhum teste compila este módulo isolado. */
import { normalizeType, objectTypeMeta } from './objectTypes';
import { aggregateCounts } from './groupExpansion';

/** Chave canônica do grupo (o corpo de package é exibido dentro de PACKAGE;
 *  tipos fora do catálogo caem em OUTROS, igual à renderização). */
export function explorerGroupKey(type: string): string {
  const normalized = normalizeType(type);
  if (normalized === 'PACKAGE BODY') return 'PACKAGE';
  return objectTypeMeta(normalized).key;
}

/** Contagens cruas do dicionário agregadas pela chave canônica dos grupos. */
export function canonicalTypeCounts(rawCounts: Record<string, number>): Map<string, number> {
  return aggregateCounts(rawCounts, explorerGroupKey);
}
