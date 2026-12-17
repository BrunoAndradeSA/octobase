/* IPC do Explorer: listagem paginada por tipo, contagens, lote expandir tudo e
   invalidação do cache por conexão. Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import { sessionOf } from './oracleSessions';
import {
  clampExplorerLimit,
  clearExplorerCache,
  explorerCacheKey,
  explorerReadContext,
  loadExplorerRows,
  readExplorerCounts,
  runExplorerQuery,
  type ExplorerRow,
} from './explorerService';
import {
  buildExplorerGroupBatchQuery,
  buildExplorerObjectsQuery,
  explorerPatternMatchesType,
  explorerTotalForType,
  normalizeExplorerType,
} from './explorerObjects';
import { JOB_GROUP_KEY, buildExplorerJobsQuery, mapJobRow } from './explorerJobs';
import { sanitizeCell } from './rowSanitize';

handleIpc(
  'oracle:objects',
  async (
    _e,
    sessionId: string,
    p?: { type?: string; name?: string; limit?: number } | string,
  ) => {
    // docs/GUIDELINES.md: a listagem carrega uma pasta
    // por vez, guarda o resultado em memória e empurra filtros para o SQL. Aqui
    // a página é por tipo, com contagem separada e cache por conexão.
    //
    // Package e Package Body são um único objeto no Explorer (popup "View Spec
    // & Body"); o corpo nunca vira uma linha
    // separada. Filtrar por "PACKAGE BODY" lista os packages correspondentes.
    //
    // O owner do Explorer é sempre o usuário do logon da aba (decisão local,
    // docs/GUIDELINES.md): o renderer não escolhe mais owner. Quando o schema
    // corrente coincide, USER_OBJECTS evita o custo de ALL_OBJECTS; caso
    // contrário, ALL_OBJECTS filtra por igualdade (sem LIKE com bind).
    const startedAt = Date.now();
    const session = sessionOf(sessionId);
    /* Compatibilidade com chamadas antigas `(sessionId, type)`; o preload novo
       manda `{ type, name, limit }`. */
    const params = typeof p === 'string' ? { type: p } : p;
    const type = String(params?.type ?? '%');
    const name = String(params?.name ?? '').trim();
    const limit = clampExplorerLimit(params?.limit);
    const { owner, countsKey, cacheScope } = explorerReadContext(session, name);
    const rowsKey = explorerCacheKey([
      cacheScope,
      owner,
      normalizeExplorerType(type),
      name,
      limit,
    ]);
    const counts = await readExplorerCounts(session, owner, name, countsKey);
    const requestedType = normalizeExplorerType(type);
    const jobsOnly = requestedType === JOB_GROUP_KEY;
    const includeJobs = jobsOnly || explorerPatternMatchesType(JOB_GROUP_KEY, type);
    const includeObjects = !jobsOnly;

    const page = await loadExplorerRows(rowsKey, () =>
      /* Page/search usam a sessão de metadados (fallback: sessão da aba). */
      runExplorerQuery(session, false, async conn => {
        const rows: any[] = [];
        if (includeObjects) {
          const query = buildExplorerObjectsQuery({ owner, type, name, userObjects: false, limit });
          const r = await conn.execute(query.sql, query.binds, {
            outFormat: oracledb.OUT_FORMAT_ARRAY,
            fetchArraySize: limit,
          });
          for (const row of (r.rows as any[]) ?? []) {
            rows.push([
              String(row?.[0] ?? ''),
              String(row?.[1] ?? ''),
              String(row?.[2] ?? ''),
              String(row?.[3] ?? ''),
              sanitizeCell(row?.[4]) as string | null,
            ] as ExplorerRow);
          }
        }
        if (includeJobs) {
          /* Categoria Jobs: scheduler + legados (também na busca por nome). */
          const query = buildExplorerJobsQuery({ name, limit });
          const r = await conn.execute(query.sql, query.binds, {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
            fetchArraySize: limit,
          });
          for (const row of (r.rows as any[]) ?? []) rows.push(mapJobRow(row));
        }
        return { rows: rows as unknown as ExplorerRow[] };
      }),
    );

    const total = explorerTotalForType(type, counts);
    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[explorer] all_objects session=${sessionId} owner=${owner} type=${type || '%'} ` +
        `rows=${page.rows.length}/${total} limit=${limit}` +
        `${name ? ` name=${JSON.stringify(name)}` : ''} ${elapsedMs}ms`,
    );
    return {
      rows: page.rows,
      counts,
      total,
      truncated: total > page.rows.length,
      limit,
    };
  },
);

handleIpc(
  'oracle:objectCounts',
  async (_e, sessionId: string, p?: { type?: string; name?: string }) => {
    /* Carga inicial do Explorer: só contagens por tipo, nenhuma linha de
       objeto. A pasta só consulta linhas quando é expandida (§18.1/§18.3). */
    const startedAt = Date.now();
    const session = sessionOf(sessionId);
    const type = String(p?.type ?? '%');
    const name = String(p?.name ?? '').trim();
    const { owner, countsKey } = explorerReadContext(session, name);
    const counts = await readExplorerCounts(session, owner, name, countsKey);
    const total = explorerTotalForType(type, counts);
    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[explorer] counts all_objects session=${sessionId} owner=${owner} ` +
        `type=${type || '%'} types=${Object.keys(counts).length} total=${total}` +
        `${name ? ` name=${JSON.stringify(name)}` : ''} ${elapsedMs}ms`,
    );
    return { counts, total };
  },
);

handleIpc(
  'oracle:objectsBatch',
  async (
    _e,
    sessionId: string,
    p?: { types?: string[]; name?: string; limit?: number },
  ) => {
    /* "Expandir tudo" em um round trip: primeiras `limit` linhas de cada tipo
       visível, com um único scan/sort do dicionário. */
    const startedAt = Date.now();
    const session = sessionOf(sessionId);
    const rawTypes = Array.isArray(p?.types) ? p.types.map(String) : [];
    const types = [
      ...new Set(
        rawTypes
          .map(type => normalizeExplorerType(type))
          .filter(type => type && type !== '%' && !/[%_]/.test(type)),
      ),
    ];
    const name = String(p?.name ?? '').trim();
    const limit = clampExplorerLimit(p?.limit);
    const { owner, countsKey, cacheScope } = explorerReadContext(session, name);
    const rowsKey = explorerCacheKey([
      'batch',
      cacheScope,
      owner,
      [...types].sort().join(','),
      name,
      limit,
    ]);
    const counts = await readExplorerCounts(session, owner, name, countsKey);

    const wantsJobs = types.includes(JOB_GROUP_KEY);
    const dictionaryTypes = types.filter(type => type !== JOB_GROUP_KEY);
    const page = await loadExplorerRows(rowsKey, () =>
      runExplorerQuery(session, false, async conn => {
        const rows: any[] = [];
        if (dictionaryTypes.length) {
          const query = buildExplorerGroupBatchQuery({
            owner,
            types: dictionaryTypes,
            name,
            userObjects: false,
            limit,
          });
          const fetchSize = Math.max(128, Math.min(10000, dictionaryTypes.length * limit));
          const r = await conn.execute(query.sql, query.binds, {
            outFormat: oracledb.OUT_FORMAT_ARRAY,
            fetchArraySize: fetchSize,
          });
          for (const row of (r.rows as any[]) ?? []) {
            rows.push([
              String(row?.[0] ?? ''),
              String(row?.[1] ?? ''),
              String(row?.[2] ?? ''),
              String(row?.[3] ?? ''),
              sanitizeCell(row?.[4]) as string | null,
            ] as ExplorerRow);
          }
        }
        if (wantsJobs) {
          const query = buildExplorerJobsQuery({ name, limit });
          const r = await conn.execute(query.sql, query.binds, {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
            fetchArraySize: limit,
          });
          for (const row of (r.rows as any[]) ?? []) rows.push(mapJobRow(row));
        }
        return { rows: rows as unknown as ExplorerRow[] };
      }),
    );

    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[explorer] batch all_objects session=${sessionId} owner=${owner} ` +
        `types=${types.length} rows=${page.rows.length} limit=${limit}` +
        `${name ? ` name=${JSON.stringify(name)}` : ''} ${elapsedMs}ms`,
    );
    return { rows: page.rows, counts };
  },
);

handleIpc('oracle:objectsInvalidate', async (_e, connectionId: string | null) => {
  clearExplorerCache(connectionId ? String(connectionId) : null);
  return { ok: true };
});

// Code Assistant — camada 2. a consulta de nomes consulta o schema
// corrente e sinônimos públicos/do schema; aqui o recorte são os tipos pedidos.
// Sinônimos remotos ficam fora (não há dicionário local para resolver o tipo).
