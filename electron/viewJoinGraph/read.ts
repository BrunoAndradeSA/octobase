/* Leitura Oracle do Modelo: texto da view + dependências diretas. O executor
   é injetado (metadata/aba) e o teste usa um fake; nunca executamos a view. */

import { buildViewJoinGraph, fallbackViewJoinGraph } from './model';
import type {
  ViewJoinDependency,
  ViewJoinGraph,
  ViewJoinRunQuery,
} from './types';

export const VIEW_TEXT_SQL = `select text
  from all_views
 where owner = :owner
   and view_name = :name`;

export const VIEW_DEPENDENCIES_SQL = `select referenced_owner, referenced_name, referenced_type
  from all_dependencies
 where owner = :owner
   and name = :name
   and referenced_type in
       ('TABLE', 'VIEW', 'MATERIALIZED VIEW', 'SYNONYM', 'FUNCTION', 'PACKAGE')
 order by referenced_owner, referenced_name`;

/* ALL_DEPENDENCIES do Oracle reporta a container table de uma MV como TABLE;
   ALL_MVIEWS corrige o tipo para o nó aparecer como MATERIALIZED VIEW. */
export const VIEW_MVIEWS_SQL = `select owner, mview_name
  from all_mviews
 where (owner, mview_name) in (
   select referenced_owner, referenced_name
     from all_dependencies
    where owner = :owner
      and name = :name
 )`;

/* Link de view referenciada só se ALL_VIEWS expõe a definição. */
export const VIEW_ACCESSIBLE_SQL = `select owner, view_name
  from all_views
 where (owner, view_name) in (
   select referenced_owner, referenced_name
     from all_dependencies
    where owner = :owner
      and name = :name
      and referenced_type = 'VIEW'
 )`;

export type ReadViewJoinGraphResult =
  | { ok: true; graph: ViewJoinGraph }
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

function upperType(value: string): string {
  return String(value ?? '').toUpperCase().trim().replace(/\s+/g, ' ');
}

export async function readViewJoinGraph(
  runQuery: ViewJoinRunQuery,
  owner: string,
  name: string,
  fetchedAt: number,
): Promise<ReadViewJoinGraphResult> {
  const binds = { owner, name };
  const [textResult, depsResult, mviewsResult, viewsResult] = await Promise.allSettled([
    runQuery(VIEW_TEXT_SQL, binds),
    runQuery(VIEW_DEPENDENCIES_SQL, binds),
    runQuery(VIEW_MVIEWS_SQL, binds),
    runQuery(VIEW_ACCESSIBLE_SQL, binds),
  ]);

  const warnings: string[] = [];
  let text: string | null = null;
  if (textResult.status === 'fulfilled') {
    const row = textResult.value?.rows?.[0];
    const raw = field(row, 'TEXT');
    text = raw == null ? null : String(raw);
  } else {
    warnings.push(`ALL_VIEWS: ${errorMessage(textResult.reason)}`);
  }

  const mviews = new Set<string>();
  if (mviewsResult.status === 'fulfilled') {
    for (const row of mviewsResult.value?.rows ?? []) {
      const mvOwner = field(row, 'OWNER');
      const mvName = field(row, 'MVIEW_NAME');
      if (mvOwner == null || mvName == null) continue;
      mviews.add(`${String(mvOwner).toUpperCase()}\u0000${String(mvName).toUpperCase()}`);
    }
  } else {
    warnings.push(`ALL_MVIEWS: ${errorMessage(mviewsResult.reason)}`);
  }

  const accessibleViews = new Set<string>();
  let viewsKnown = false;
  if (viewsResult.status === 'fulfilled') {
    viewsKnown = true;
    for (const row of viewsResult.value?.rows ?? []) {
      const viewOwner = field(row, 'OWNER');
      const viewName = field(row, 'VIEW_NAME');
      if (viewOwner == null || viewName == null) continue;
      accessibleViews.add(
        `${String(viewOwner).toUpperCase()}\u0000${String(viewName).toUpperCase()}`,
      );
    }
  } else {
    warnings.push(`ALL_VIEWS (acessibilidade): ${errorMessage(viewsResult.reason)}`);
  }

  const dependencies: ViewJoinDependency[] = [];
  if (depsResult.status === 'fulfilled') {
    for (const row of depsResult.value?.rows ?? []) {
      const depOwner = field(row, 'REFERENCED_OWNER');
      const depName = field(row, 'REFERENCED_NAME');
      const depType = field(row, 'REFERENCED_TYPE');
      if (depOwner == null || depName == null || depType == null) continue;
      const key = `${String(depOwner).toUpperCase()}\u0000${String(depName).toUpperCase()}`;
      const type = mviews.has(key) ? 'MATERIALIZED VIEW' : String(depType);
      dependencies.push({
        owner: String(depOwner),
        name: String(depName),
        type,
        ...(upperType(type) === 'VIEW'
          ? { accessible: viewsKnown && accessibleViews.has(key) }
          : {}),
      });
    }
  } else {
    warnings.push(`ALL_DEPENDENCIES: ${errorMessage(depsResult.reason)}`);
  }

  const view = { owner, name };

  if (text !== null && text.trim() !== '') {
    return {
      ok: true,
      graph: buildViewJoinGraph({
        view,
        sql: text,
        dependencies,
        fetchedAt,
        warnings,
      }),
    };
  }

  if (dependencies.length > 0) {
    const warning = textResult.status === 'rejected'
      ? undefined
      : 'Definição não encontrada em ALL_VIEWS; exibindo dependências.';
    return {
      ok: true,
      graph: fallbackViewJoinGraph({
        view,
        dependencies,
        fetchedAt,
        ...(warning ? { warning } : {}),
        warnings,
      }),
    };
  }

  const reason = textResult.status === 'rejected'
    ? errorMessage(textResult.reason)
    : 'Definição não encontrada em ALL_VIEWS.';
  return {
    ok: false,
    error: `ALL_VIEWS sem definição para ${owner}.${name}: ${reason}`,
  };
}
