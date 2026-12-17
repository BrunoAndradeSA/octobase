/* Serviço de Explorer no main: sessão de metadados lazy por conexão, cache
   por conexão/epoch, contagens e páginas de objetos. Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import * as connStore from './connections-store';
import { buildExplorerObjectCountsQuery } from './explorerObjects';
import { JOB_GROUP_KEY, buildExplorerJobsCountQuery } from './explorerJobs';
import { openDebugConnection } from './connectionRuntime';
import {
  connectionFingerprint,
  identifyOracleSession,
  type OracleSession,
} from './oracleSessions';

/* ---------------------- Explorer: sessão de metadados ----------------------
 * O Object Browser usa a main connection, fora da sessão das SQL
 * Windows. Aqui há uma sessão read-only lazy por conexão salva: o Explorer não
 * espera uma query longa/transação da aba e mantém o dicionário quente.
 * Sem senha salva (ou conexão direta), cai para a sessão da aba. */
export type MetadataSession = {
  connectionId: string;
  conn: any;
  fingerprint: string;
  user: string;
  lastUsed: number;
};

export const metadataSessions = new Map<string, MetadataSession>();
export const metadataOpening = new Map<string, Promise<MetadataSession | null>>();
export const metadataFallbackLogged = new Set<string>();
/* Depois de falhar (sem senha/erro), não tenta abrir de novo a cada leitura. */
export const metadataCooldown = new Map<string, number>();
export const METADATA_RETRY_MS = 60_000;

export async function ensureMetadataSession(
  session: OracleSession,
  password?: string,
): Promise<MetadataSession | null> {
  const connectionId = session.connectionId;
  if (!connectionId) return null;
  const saved = connStore.get(connectionId);
  if (!saved) return null;
  const fingerprint = connectionFingerprint(saved.user, saved.connectString);
  /* A aba foi aberta antes de a conexão salva ser editada: não mistura alvos. */
  if (session.connectionFingerprint && session.connectionFingerprint !== fingerprint) {
    return null;
  }
  const cooldownUntil = metadataCooldown.get(connectionId) ?? 0;
  if (cooldownUntil > Date.now()) return null;

  const existing = metadataSessions.get(connectionId);
  if (existing) {
    if (existing.fingerprint === fingerprint) {
      existing.lastUsed = Date.now();
      return existing;
    }
    metadataSessions.delete(connectionId);
    try {
      await existing.conn.close();
    } catch {
      /* já caiu */
    }
  }

  const openingKey = `${connectionId}\u0000${fingerprint}`;
  const inFlight = metadataOpening.get(openingKey);
  if (inFlight) return inFlight;

  const promise = (async (): Promise<MetadataSession | null> => {
    try {
      const opened = await openDebugConnection(connectionId, password, {
        /* Teto generoso: dicionários enormes podem passar de 15s. */
        callTimeout: 60000,
        privilege: session.privilege,
      });
      if (opened.status !== 'connected') {
        metadataCooldown.set(connectionId, Date.now() + METADATA_RETRY_MS);
        if (!metadataFallbackLogged.has(connectionId)) {
          metadataFallbackLogged.add(connectionId);
          console.warn(
            `[explorer] metadata session fallback (${opened.status}) for ${connectionId}`,
          );
        }
        return null;
      }
      try {
        await identifyOracleSession(opened.conn, {
          kind: 'metadata',
          connectionName: saved.name,
        });
      } catch {
        /* identificação best-effort */
      }
      const meta: MetadataSession = {
        connectionId,
        conn: opened.conn,
        fingerprint,
        user: String(saved.user || '').toUpperCase(),
        lastUsed: Date.now(),
      };
      metadataSessions.set(connectionId, meta);
      console.log(`[explorer] metadata session opened for ${connectionId}`);
      return meta;
    } catch (e: any) {
      metadataCooldown.set(connectionId, Date.now() + METADATA_RETRY_MS);
      if (!metadataFallbackLogged.has(connectionId)) {
        metadataFallbackLogged.add(connectionId);
        console.warn(
          `[explorer] metadata session unavailable for ${connectionId}: ${String(e?.message ?? e)}`,
        );
      }
      return null;
    }
  })();
  const cleanup = () => {
    if (metadataOpening.get(openingKey) === promise) metadataOpening.delete(openingKey);
  };
  void promise.then(cleanup, cleanup);
  metadataOpening.set(openingKey, promise);
  return promise;
}

export async function closeMetadataSession(connectionId: string): Promise<void> {
  metadataFallbackLogged.delete(connectionId);
  metadataCooldown.delete(connectionId);
  /* Se a sessão está sendo aberta, espera para não deixar conexão órfã. */
  const pending = [...metadataOpening.entries()]
    .filter(([key]) => key.startsWith(`${connectionId}\u0000`))
    .map(([, promise]) => promise);
  if (pending.length) await Promise.allSettled(pending);
  const meta = metadataSessions.get(connectionId);
  if (!meta) return;
  metadataSessions.delete(connectionId);
  try {
    await meta.conn.close();
  } catch {
    /* já caiu */
  }
}

/** Conexão usada pelas leituras do Explorer. `preferTab` evita pagar a abertura
 *  da sessão de metadados na primeira contagem: usa a aba (já aberta) e abre a
 *  metadata em background para as páginas seguintes. */
export async function getExplorerConnection(
  session: OracleSession,
  opts: { preferTab?: boolean } = {},
): Promise<any> {
  if (!session.connectionId) return session.conn;
  if (opts.preferTab) {
    const existing = metadataSessions.get(session.connectionId);
    if (existing) {
      const saved = connStore.get(session.connectionId);
      const fingerprint = saved
        ? connectionFingerprint(saved.user, saved.connectString)
        : null;
      if (
        saved &&
        existing.fingerprint === fingerprint &&
        (!session.connectionFingerprint || session.connectionFingerprint === fingerprint)
      ) {
        return existing.conn;
      }
    }
    void ensureMetadataSession(session);
    return session.conn;
  }
  const meta = await ensureMetadataSession(session);
  return meta?.conn ?? session.conn;
}

export function isOracleConnectionError(error: any): boolean {
  const text = `${String(error?.code ?? '')} ${String(error?.message ?? error ?? '')}`;
  return /ORA-03113|ORA-03114|ORA-03135|ORA-01041|ORA-12537|ORA-12547|ORA-12570|ORA-12571|ORA-12170|NJS-040|NJS-500|NJS-503|NJS-506/i.test(
    text,
  );
}

/** Executa uma leitura do Explorer na conexão de metadados; se ela caiu, fecha
 *  e repete uma vez na sessão da aba (sem trocar o cache). */
export async function runExplorerQuery<T>(
  session: OracleSession,
  preferTab: boolean,
  run: (conn: any) => Promise<T>,
): Promise<T> {
  const conn = await getExplorerConnection(session, { preferTab });
  try {
    return await run(conn);
  } catch (e) {
    if (conn !== session.conn && isOracleConnectionError(e)) {
      if (session.connectionId) await closeMetadataSession(session.connectionId);
      return run(session.conn);
    }
    throw e;
  }
}

/** Leitura de dicionário com sessão de metadados (fallback: aba). As seções
 *  capturam o erro e o devolvem no payload; se for queda de conexão da
 *  metadata, relança para o retry na sessão da aba. */
export function onDictionary<T>(
  session: OracleSession,
  preferTab: boolean,
  run: (s: OracleSession) => Promise<T>,
): Promise<T> {
  return runExplorerQuery(session, preferTab, async conn => {
    const result = await run({ ...session, conn });
    const errorText =
      result && typeof result === 'object' && 'error' in (result as any)
        ? String((result as any).error ?? '')
        : '';
    if (errorText && isOracleConnectionError({ message: errorText })) {
      throw new Error(errorText);
    }
    return result;
  });
}

/* ------------------- Explorer: cache por conexão e paginação ----------------
 * O Object Browser consulta uma pasta por vez e lê o resultado em
 * memória. O Explorer do OctoBase lista por tipo, mas
 * compartilha a página por conexão para que N abas não repitam a consulta.
 * DDL invalida explicitamente (`oracle:objectsInvalidate`, docs/GUIDELINES.md).
 */
export type ExplorerRow = [string, string, string, string, string | null];
export type ExplorerPage = { rows: ExplorerRow[] };
export type ExplorerCounts = Record<string, number>;

/* O Object Browser mantém a listagem em memória até o Refresh manual. O TTL é
   só uma rede de segurança para DDL externo; DDL/compile/refresh do app invalidam. */
export const EXPLORER_CACHE_TTL_MS = 5 * 60_000;
export const EXPLORER_CACHE_MAX = 64;
export const EXPLORER_DEFAULT_LIMIT = 150;
/* Alinhado ao renderer: a lista não é virtualizada; acima disso, filtrar. */
export const EXPLORER_MAX_LIMIT = 600;

export const explorerRowsCache = new Map<string, { value: ExplorerPage; at: number }>();
export const explorerCountsCache = new Map<string, { value: ExplorerCounts; at: number }>();
export const explorerRowsInflight = new Map<string, Promise<ExplorerPage>>();
export const explorerCountsInflight = new Map<string, Promise<ExplorerCounts>>();
let explorerCacheEpoch = 0;

export function explorerCacheKey(parts: Array<string | number>): string {
  return parts.map(part => String(part)).join('\u0000');
}

export function cacheGet<T>(map: Map<string, { value: T; at: number }>, key: string): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > EXPLORER_CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

export function cacheSet<T>(map: Map<string, { value: T; at: number }>, key: string, value: T): void {
  if (map.size >= EXPLORER_CACHE_MAX && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { value, at: Date.now() });
}

export function clearExplorerCache(connectionId?: string | null): void {
  explorerCacheEpoch += 1;
  if (!connectionId) {
    explorerRowsCache.clear();
    explorerCountsCache.clear();
    explorerRowsInflight.clear();
    explorerCountsInflight.clear();
    return;
  }
  const prefix = `${connectionId}\u0000`;
  for (const map of [explorerRowsCache, explorerCountsCache]) {
    for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
  }
  for (const map of [explorerRowsInflight, explorerCountsInflight]) {
    for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
  }
}

export function clampExplorerLimit(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return EXPLORER_DEFAULT_LIMIT;
  return Math.min(EXPLORER_MAX_LIMIT, Math.max(1, Math.trunc(n)));
}

export async function loadExplorerCounts(
  key: string,
  run: () => Promise<ExplorerCounts>,
): Promise<ExplorerCounts> {
  const cached = cacheGet(explorerCountsCache, key);
  if (cached) return cached;
  const running = explorerCountsInflight.get(key);
  if (running) return running;

  const epoch = explorerCacheEpoch;
  const promise = run().then(value => {
    if (epoch === explorerCacheEpoch) cacheSet(explorerCountsCache, key, value);
    return value;
  });
  const cleanup = () => {
    if (explorerCountsInflight.get(key) === promise) explorerCountsInflight.delete(key);
  };
  void promise.then(cleanup, cleanup);
  explorerCountsInflight.set(key, promise);
  return promise;
}

export async function loadExplorerRows(
  key: string,
  run: () => Promise<ExplorerPage>,
): Promise<ExplorerPage> {
  const cached = cacheGet(explorerRowsCache, key);
  if (cached) return cached;
  const running = explorerRowsInflight.get(key);
  if (running) return running;

  const epoch = explorerCacheEpoch;
  const promise = run().then(value => {
    if (epoch === explorerCacheEpoch) cacheSet(explorerRowsCache, key, value);
    return value;
  });
  const cleanup = () => {
    if (explorerRowsInflight.get(key) === promise) explorerRowsInflight.delete(key);
  };
  void promise.then(cleanup, cleanup);
  explorerRowsInflight.set(key, promise);
  return promise;
}

/** Contexto comum das duas leituras do Explorer (contagens e página): owner
 *  fixo da sessão, fonte USER_OBJECTS/ALL_OBJECTS e chave de cache. */
export function explorerReadContext(
  session: OracleSession,
  name: string,
): { owner: string; countsKey: string; cacheScope: string } {
  const owner = String(session.schema || '');
  const connectionKey = session.connectionId ?? session.id;
  /* O fingerprint (user@connect string) separa o cache quando a conexão salva
     é editada e uma nova aba abre com o mesmo id para outro alvo. A fonte é
     sempre ALL_OBJECTS com owner fixo: a metadata session e a sessão da aba
     devolvem o mesmo resultado, independentemente de CURRENT_SCHEMA. */
  const cacheScope = `${connectionKey}\u0000${session.connectionFingerprint ?? ''}`;
  return {
    owner,
    countsKey: explorerCacheKey([cacheScope, owner, name]),
    cacheScope,
  };
}

export function readExplorerCounts(
  session: OracleSession,
  owner: string,
  name: string,
  countsKey: string,
  preferTab = true,
): Promise<ExplorerCounts> {
  return loadExplorerCounts(countsKey, () =>
    runExplorerQuery(session, preferTab, async conn => {
      const query = buildExplorerObjectCountsQuery({ owner, name, userObjects: false });
      const r = await conn.execute(query.sql, query.binds, {
        outFormat: oracledb.OUT_FORMAT_ARRAY,
        fetchArraySize: 128,
      });
      const out: ExplorerCounts = {};
      for (const row of (r.rows as any[]) ?? []) {
        const objectType = String(row?.[0] ?? '');
        if (objectType) out[objectType] = Number(row?.[1] ?? 0) || 0;
      }
      /* Categoria sintética Jobs: scheduler + legados, com o mesmo filtro de
         nome do recorte (o count de *_OBJECTS já exclui JOB/SCHEDULER JOB). */
      const jobsQuery = buildExplorerJobsCountQuery({ name });
      const jobsResult = await conn.execute(jobsQuery.sql, jobsQuery.binds, {
        outFormat: oracledb.OUT_FORMAT_ARRAY,
        fetchArraySize: 1,
      });
      const jobsTotal = Number((jobsResult.rows as any[])?.[0]?.[0] ?? 0) || 0;
      out[JOB_GROUP_KEY] = jobsTotal;
      return out;
    }),
  );
}
