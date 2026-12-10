/* Leitura Oracle do call graph: ALL_SOURCE + ALL_DEPENDENCIES, parser e modelo.
   O executor é injetado; nenhuma rotina é executada. */

import { parsePlsqlObject } from './parse';
import { buildCallExpansion, buildCallRoot } from './model';
import type {
  CallDependency,
  CallExpansion,
  CallGraph,
  CallRunQuery,
  CallTarget,
} from './types';
import { MAX_CALL_SOURCE } from './types';

export const CALL_SOURCE_SQL = `select type, line, text
  from all_source
 where owner = :owner
   and name = :name
   and type in ('PACKAGE', 'PACKAGE BODY', 'PROCEDURE', 'FUNCTION')
 order by type, line`;

export const CALL_DEPENDENCIES_SQL = `select referenced_owner, referenced_name, referenced_type
  from all_dependencies
 where owner = :owner
   and name = :name
   and referenced_type in ('PACKAGE', 'PROCEDURE', 'FUNCTION')
 order by referenced_owner, referenced_name`;
/** Cache curto de fonte+parse do package: expandir vários nós do mesmo package
    não relê/parseia ALL_SOURCE a cada nó. Invalidado por DDL/compile. */
const CALL_PARSE_TTL_MS = 60_000;
const CALL_PARSE_MAX = 100;
type ParsedCacheEntry = {
  parsed: ReturnType<typeof parsePlsqlObject>;
  warnings: string[];
  at: number;
};
const parsedCache = new Map<string, ParsedCacheEntry>();
export function clearCallParseCache(): void {
  parsedCache.clear();
}
function parseCacheKey(
  cacheKey: string | undefined,
  owner: string,
  name: string,
  type: string,
): string {
  return `${cacheKey ?? ''}|${owner.toUpperCase()}.${name.toUpperCase()}.${type}`;
}

export type CallResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function field(row: any, name: string): any {
  if (!row || typeof row !== 'object') return undefined;
  if (name in row) return row[name];
  const upper = name.toUpperCase();
  if (upper in row) return row[upper];
  const lower = name.toLowerCase();
  if (lower in row) return row[lower];
  return undefined;
}

function errorMessage(error: unknown): string {
  return String((error as any)?.message ?? error ?? 'erro desconhecido');
}

type SourceTexts = {
  source: string;
  bodySource: string;
  warnings: string[];
};

async function readSource(
  runQuery: CallRunQuery,
  owner: string,
  name: string,
  type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION',
): Promise<SourceTexts | null> {
  const result = await runQuery(CALL_SOURCE_SQL, { owner, name });
  const rows = result?.rows ?? [];
  if (rows.length === 0) return null;
  const byType = new Map<string, Array<{ line: number; text: string }>>();
  for (const row of rows) {
    const rowType = String(field(row, 'TYPE') ?? '').toUpperCase();
    const line = Number(field(row, 'LINE') ?? 0);
    const text = String(field(row, 'TEXT') ?? '');
    const list = byType.get(rowType) ?? [];
    list.push({ line, text });
    byType.set(rowType, list);
  }
  const join = (list: Array<{ line: number; text: string }>): string =>
    list.sort((a, b) => a.line - b.line).map(item => item.text).join('\n');
  const warnings: string[] = [];
  let source = '';
  let bodySource = '';
  if (type === 'PACKAGE') {
    source = byType.has('PACKAGE') ? join(byType.get('PACKAGE') as any) : '';
    bodySource = byType.has('PACKAGE BODY') ? join(byType.get('PACKAGE BODY') as any) : '';
  } else if (type === 'PROCEDURE') {
    source = byType.has('PROCEDURE') ? join(byType.get('PROCEDURE') as any) : '';
  } else {
    source = byType.has('FUNCTION') ? join(byType.get('FUNCTION') as any) : '';
  }
  if (!source && !bodySource) return null;
  if (source.length > MAX_CALL_SOURCE) {
    source = source.slice(0, MAX_CALL_SOURCE);
    warnings.push('Fonte do objeto truncada em 1 MiB.');
  }
  if (bodySource.length > MAX_CALL_SOURCE) {
    bodySource = bodySource.slice(0, MAX_CALL_SOURCE);
    warnings.push('Corpo do package truncado em 1 MiB.');
  }
  return { source, bodySource, warnings };
}

async function loadParsed(
  runQuery: CallRunQuery,
  owner: string,
  name: string,
  type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION',
  cacheKey?: string,
): Promise<{ parsed: ReturnType<typeof parsePlsqlObject>; warnings: string[] } | null> {
  const key = parseCacheKey(cacheKey, owner, name, type);
  const now = Date.now();
  const cached = parsedCache.get(key);
  if (cached && now - cached.at <= CALL_PARSE_TTL_MS) {
    return { parsed: cached.parsed, warnings: cached.warnings };
  }
  const source = await readSource(runQuery, owner, name, type);
  if (!source) return null;
  const parsed = parsePlsqlObject({
    owner,
    name,
    type,
    source: source.source,
    bodySource: source.bodySource,
  });
  if (parsedCache.size >= CALL_PARSE_MAX) {
    const oldest = [...parsedCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) parsedCache.delete(oldest[0]);
  }
  parsedCache.set(key, { parsed, warnings: source.warnings, at: now });
  return { parsed, warnings: source.warnings };
}

async function readDependencies(
  runQuery: CallRunQuery,
  owner: string,
  name: string,
): Promise<CallDependency[]> {
  const result = await runQuery(CALL_DEPENDENCIES_SQL, { owner, name });
  const deps: CallDependency[] = [];
  for (const row of result?.rows ?? []) {
    const depOwner = field(row, 'REFERENCED_OWNER');
    const depName = field(row, 'REFERENCED_NAME');
    const depType = field(row, 'REFERENCED_TYPE');
    if (depOwner == null || depName == null || depType == null) continue;
    deps.push({
      owner: String(depOwner),
      name: String(depName),
      type: String(depType).toUpperCase(),
    });
  }
  return deps;
}

function includeWarnings<T extends { warnings: string[] }>(graph: T, warnings: string[]): T {
  for (const warning of warnings) {
    if (!graph.warnings.includes(warning)) graph.warnings.push(warning);
  }
  return graph;
}

function dependencyWarning(error: string): string {
  return `ALL_DEPENDENCIES indisponível (${error}); chamadas qualificadas podem faltar.`;
}

export async function readCallGraph(
  runQuery: CallRunQuery,
  owner: string,
  name: string,
  type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION',
  fetchedAt: number,
): Promise<{ ok: true; graph: CallGraph } | { ok: false; error: string }> {
  try {
    const [source, dependencyResult] = await Promise.all([
      readSource(runQuery, owner, name, type),
      readDependencies(runQuery, owner, name)
        .then(dependencies => ({ dependencies, error: null as string | null }))
        .catch((error: unknown) => ({ dependencies: [], error: errorMessage(error) })),
    ]);
    if (!source) {
      return { ok: false, error: `Fonte de ${owner}.${name} não encontrada em ALL_SOURCE.` };
    }
    const parsed = parsePlsqlObject({
      owner,
      name,
      type,
      source: source.source,
      bodySource: source.bodySource,
    });
    const graph = buildCallRoot(parsed, dependencyResult.dependencies, owner, fetchedAt);
    if (dependencyResult.error) {
      graph.warnings.push(dependencyWarning(dependencyResult.error));
    }
    includeWarnings(graph, source.warnings);
    includeWarnings(graph, parsed.warnings);
    return { ok: true, graph };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function readCallExpansion(
  runQuery: CallRunQuery,
  target: CallTarget,
  fetchedAt: number,
  cacheKey?: string,
): Promise<{ ok: true; expansion: CallExpansion } | { ok: false; error: string }> {
  try {
    const packageTarget = target.kind === 'PACKAGE' || target.packageName !== null;
    const sourceType: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION' = packageTarget
      ? 'PACKAGE'
      : target.kind === 'FUNCTION'
        ? 'FUNCTION'
        : 'PROCEDURE';
    const sourceName = target.packageName ?? target.name;
    const [loaded, dependencyResult] = await Promise.all([
      loadParsed(runQuery, target.owner, sourceName, sourceType, cacheKey),
      readDependencies(runQuery, target.owner, sourceName)
        .then(dependencies => ({ dependencies, error: null as string | null }))
        .catch((error: unknown) => ({ dependencies: [], error: errorMessage(error) })),
    ]);
    if (!loaded) {
      return {
        ok: false,
        error: `Fonte de ${target.owner}.${sourceName} não encontrada em ALL_SOURCE.`,
      };
    }
    const expansion = buildCallExpansion(
      target,
      loaded.parsed,
      dependencyResult.dependencies,
      target.owner,
      fetchedAt,
    );
    if (dependencyResult.error) {
      expansion.warnings.push(dependencyWarning(dependencyResult.error));
    }
    for (const warning of [...loaded.warnings, ...loaded.parsed.warnings]) {
      if (!expansion.warnings.includes(warning)) expansion.warnings.push(warning);
    }
    return { ok: true, expansion };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
