/* Limite de entradas por cache de colunas/membros (LRU simples): evita
   crescimento sem teto ao navegar por muitos objetos na mesma sessão. */
const COMPLETION_CACHE_CAP = 200;
function cacheSet<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > COMPLETION_CACHE_CAP) {
    const first = map.keys().next();
    if (first.done) break;
    map.delete(first.value);
  }
}

/* Code Assistant: carrega objetos/colunas/membros do dicionário com cache por
   sessão e invalidação por geração. Extraído do App.tsx no G1; os refs de cache
   continuam no App para preservar a identidade entre renders. */
import { useCallback, useEffect } from 'react';
import type { Ref } from '../app/types';
import { api } from '../app/helpers';
import type { NavigationObject, ObjectDecor } from './objectNavigation';
import type { CompletionColumn, CompletionColumnsLoader } from './columnCompletion';
import type {
  CompletionPackageMember,
  CompletionPackageMembersLoader,
} from './packageCompletion';

export interface CompletionDeps {
  activeTabId: string | null;
  activeTabIdRef: Ref<string | null>;
  objectDecorRef: Ref<ObjectDecor | null>;
  completionCacheRef: Ref<{ key: string; items: NavigationObject[] } | null>;
  completionPromiseRef: Ref<Promise<NavigationObject[]> | null>;
  completionGenRef: Ref<number>;
  completionLoaderRef: Ref<() => Promise<NavigationObject[]>>;
  columnCacheRef: Ref<Map<string, CompletionColumn[]>>;
  columnPromiseRef: Ref<Map<string, Promise<CompletionColumn[]>>>;
  columnLoaderRef: Ref<CompletionColumnsLoader>;
  packageCacheRef: Ref<Map<string, CompletionPackageMember[]>>;
  packagePromiseRef: Ref<Map<string, Promise<CompletionPackageMember[]>>>;
  packageLoaderRef: Ref<CompletionPackageMembersLoader>;
}

export function useCompletion(deps: CompletionDeps) {
  const {
    activeTabId,
    activeTabIdRef,
    objectDecorRef,
    completionCacheRef,
    completionPromiseRef,
    completionGenRef,
    completionLoaderRef,
    columnCacheRef,
    columnPromiseRef,
    columnLoaderRef,
    packageCacheRef,
    packagePromiseRef,
    packageLoaderRef,
  } = deps;

const clearCompletionCache = useCallback(() => {
  completionGenRef.current++;
  completionCacheRef.current = null;
  completionPromiseRef.current = null;
  columnCacheRef.current.clear();
  columnPromiseRef.current.clear();
  packageCacheRef.current.clear();
  packagePromiseRef.current.clear();
}, [completionGenRef, completionCacheRef, completionPromiseRef, columnCacheRef, columnPromiseRef, packageCacheRef, packagePromiseRef]);

const completionKey = activeTabId ?? '';
const loadCompletionObjects = useCallback(async (): Promise<NavigationObject[]> => {
  const sessionId = activeTabIdRef.current;
  if (!sessionId) return [];
  if (completionCacheRef.current?.key === sessionId) return completionCacheRef.current.items;
  if (completionPromiseRef.current) return completionPromiseRef.current;

  /* Uma consulta por sessão; chamadas concorrentes do provider reutilizam a
     mesma promise. Se a aba mudar no meio, a geração invalida o resultado. */
  const gen = completionGenRef.current;
  let p: Promise<NavigationObject[]> = Promise.resolve([]);
  p = api()
    .completionObjects(sessionId)
    .then((raw: any) => {
      const list: NavigationObject[] = (Array.isArray(raw) ? raw : [])
        .map((o: any) => ({
          name: String(o?.name ?? ''),
          type: String(o?.type ?? '').toUpperCase(),
          owner: String(o?.owner ?? ''),
          self: Boolean(o?.self),
        }))
        .filter(o => o.name && o.type);
      if (gen !== completionGenRef.current || activeTabIdRef.current !== sessionId) return [];
      completionCacheRef.current = { key: sessionId, items: list };
      return list;
    })
    .finally(() => {
      if (completionPromiseRef.current === p) completionPromiseRef.current = null;
    });
  completionPromiseRef.current = p;
  return p;
}, [activeTabIdRef, completionCacheRef, completionPromiseRef, completionGenRef]);

/* Colunas do alias: uma consulta por tabela/sessão; chamadas concorrentes do
   provider (trigger + digitação) compartilham a mesma promise. */
const loadCompletionColumns = useCallback<CompletionColumnsLoader>(
  async (owner, table) => {
    const sessionId = activeTabIdRef.current;
    if (!sessionId || !table) return [];
    const key = `${sessionId}:${owner ?? ''}.${table}`;
    const cached = columnCacheRef.current.get(key);
    if (cached) return cached;
    const pending = columnPromiseRef.current.get(key);
    if (pending) return pending;

    const gen = completionGenRef.current;
    let p: Promise<CompletionColumn[]> = Promise.resolve([]);
    p = api()
      .completionColumns(sessionId, owner ?? '', table)
      .then((raw: any) => {
        const list: CompletionColumn[] = (Array.isArray(raw) ? raw : [])
          .map((c: any) => ({
            name: String(c?.name ?? ''),
            type: String(c?.type ?? ''),
            nullable: typeof c?.nullable === 'boolean' ? c.nullable : undefined,
            comment: c?.comment == null ? null : String(c.comment),
          }))
          .filter(c => c.name);
        if (gen !== completionGenRef.current || activeTabIdRef.current !== sessionId) return [];
        cacheSet(columnCacheRef.current, key, list);
        return list;
      })
      .finally(() => {
        if (columnPromiseRef.current.get(key) === p) columnPromiseRef.current.delete(key);
      });
    columnPromiseRef.current.set(key, p);
    return p;
  },
  [activeTabIdRef, columnCacheRef, columnPromiseRef, completionGenRef],
);

/* Membros de package: uma consulta por sessão + owner.package. O teste de
   `completionObjects` evita consultar o dicionário em todo `alias.`; se o
   package não está na lista do schema/sinônimos, não há o que completar. */
const loadCompletionPackageMembers = useCallback<CompletionPackageMembersLoader>(
  async (owner, name) => {
    const sessionId = activeTabIdRef.current;
    if (!sessionId || !name) return [];
    if (!owner) {
      const objects = await loadCompletionObjects().catch(() => []);
      const known = objects.some(o => o.type === 'PACKAGE' && o.name === name);
      if (!known) return [];
    }

    const key = `${sessionId}:${owner ?? ''}.${name}`;
    const cached = packageCacheRef.current.get(key);
    if (cached) return cached;
    const pending = packagePromiseRef.current.get(key);
    if (pending) return pending;

    const gen = completionGenRef.current;
    let p: Promise<CompletionPackageMember[]> = Promise.resolve([]);
    p = api()
      .completionPackageMembers(sessionId, owner ?? '', name)
      .then((raw: any) => {
        const list: CompletionPackageMember[] = (Array.isArray(raw) ? raw : [])
          .map((m: any) => {
            const kind = String(m?.kind ?? '').toUpperCase() as CompletionPackageMember['kind'];
            const parameters: CompletionPackageMember['parameters'] = (
              Array.isArray(m?.parameters) ? m.parameters : []
            )
              .map((p: any) => ({
                name: String(p?.name ?? ''),
                type: String(p?.type ?? ''),
                mode: String(p?.mode ?? 'IN'),
                position: Number(p?.position) || 0,
              }))
              .filter((p: CompletionPackageMember['parameters'][number]) => p.name);
            return {
              name: String(m?.name ?? ''),
              kind,
              signature: String(m?.signature ?? ''),
              detail: m?.detail == null ? undefined : String(m.detail),
              parameters,
              returnType: m?.returnType == null ? undefined : String(m.returnType),
              overload: m?.overload == null ? null : String(m.overload),
            };
          })
          .filter(
            (m: CompletionPackageMember) =>
              m.name &&
              m.signature &&
              ['PROCEDURE', 'FUNCTION', 'TYPE', 'VARIABLE', 'CONSTANT', 'EXCEPTION'].includes(
                m.kind,
              ),
          );
        if (gen !== completionGenRef.current || activeTabIdRef.current !== sessionId) return [];
        cacheSet(packageCacheRef.current, key, list);
        return list;
      })
      .finally(() => {
        if (packagePromiseRef.current.get(key) === p) packagePromiseRef.current.delete(key);
      });
    packagePromiseRef.current.set(key, p);
    return p;
  },
  [loadCompletionObjects, activeTabIdRef, packageCacheRef, packagePromiseRef, completionGenRef],
);

useEffect(() => {
  completionLoaderRef.current = loadCompletionObjects;
  columnLoaderRef.current = loadCompletionColumns;
  packageLoaderRef.current = loadCompletionPackageMembers;
  completionCacheRef.current = null;
  completionPromiseRef.current = null;
  columnCacheRef.current.clear();
  columnPromiseRef.current.clear();
  packageCacheRef.current.clear();
  packagePromiseRef.current.clear();
  if (completionKey) void loadCompletionObjects().catch(() => {});
  /* A lista da sessão chegou/trocou: as marcas do glue ressinchronizam já
     (o load ainda vazio do primeiro install não deixa buraco eterno). */
  objectDecorRef.current?.rescan();
}, [
  completionKey,
  loadCompletionObjects,
  loadCompletionColumns,
  loadCompletionPackageMembers,
  objectDecorRef,
  completionCacheRef,
  completionPromiseRef,
  columnCacheRef,
  columnPromiseRef,
  packageCacheRef,
  packagePromiseRef,
  completionLoaderRef,
  columnLoaderRef,
  packageLoaderRef,
]);

  return { clearCompletionCache };
}
