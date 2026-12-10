/* Normaliza o grafo do parser: resolve dependências, decide links de view,
   compõe rótulos de aresta e aplica os limites. Função pura. */

import { parseJoinGraph } from './parse';
import type {
  JoinNodeKind,
  JoinType,
  ParsedJoinGraph,
  ParsedJoinNode,
  ViewJoinDependency,
  ViewJoinEdge,
  ViewJoinGraph,
  ViewJoinLink,
  ViewJoinNode,
} from './types';

export const MAX_VIEW_TEXT = 1024 * 1024;
export const MAX_VIEW_NODES = 300;
export const MAX_VIEW_EDGES = 600;
export const MAX_VIEW_DEPTH = 64;

export type BuildViewJoinGraphInput = {
  view: { owner: string; name: string };
  sql: string;
  dependencies: ViewJoinDependency[];
  fetchedAt: number;
  warnings?: string[];
  limits?: {
    maxText?: number;
    maxNodes?: number;
    maxEdges?: number;
    /** Reservado; o parser usa MAX_VIEW_DEPTH fixo (64). */
    maxDepth?: number;
  };
};

const TABLE_LIKE = new Set([
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
]);

const KNOWN_KINDS = new Set<JoinNodeKind>([
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
  'CTE',
  'SUBQUERY',
  'FUNCTION',
  'DERIVED',
]);

function upper(value: string): string {
  return value.toUpperCase();
}

function depKey(owner: string, name: string): string {
  return `${upper(owner)}\u0000${upper(name)}`;
}

function capCondition(condition: string | null): string | null {
  if (!condition) return condition;
  return condition.length > 400 ? `${condition.slice(0, 399)}…` : condition;
}

function joinLabel(joinType: JoinType, condition: string | null): string {
  switch (joinType) {
    case 'INNER':
      return condition ? `INNER JOIN · ${condition}` : 'INNER JOIN';
    case 'LEFT':
      return condition ? `LEFT JOIN · ${condition}` : 'LEFT JOIN';
    case 'RIGHT':
      return condition ? `RIGHT JOIN · ${condition}` : 'RIGHT JOIN';
    case 'FULL':
      return condition ? `FULL JOIN · ${condition}` : 'FULL JOIN';
    case 'CROSS':
      return 'CROSS JOIN';
    case 'NATURAL':
      return 'NATURAL JOIN';
    case 'USING':
      return condition ?? 'USING';
    case 'WHERE':
      return condition ? `WHERE · ${condition}` : 'WHERE';
    default:
      return condition ?? 'JOIN';
  }
}

function kindFromDependency(type: string): JoinNodeKind | null {
  const normalized = upper(type).trim().replace(/\s+/g, ' ');
  return KNOWN_KINDS.has(normalized as JoinNodeKind)
    ? normalized as JoinNodeKind
    : null;
}

function labelFor(
  node: ParsedJoinNode,
  owner: string | null,
  viewOwner: string,
): string {
  if (node.alias) return `${node.name} ${node.alias}`;
  if (owner && upper(owner) !== upper(viewOwner)) return `${owner}.${node.name}`;
  return node.name;
}

function resolveDependency(
  node: ParsedJoinNode,
  dependencies: ViewJoinDependency[],
  viewOwner: string,
): ViewJoinDependency | null {
  if (node.owner) {
    const exact = dependencies.find(
      dep => depKey(dep.owner, dep.name) === depKey(node.owner as string, node.name),
    );
    if (exact) return exact;
  }
  const candidates = dependencies.filter(
    dep => upper(dep.name) === upper(node.name),
  );
  if (candidates.length === 0) return null;
  const sameOwner = candidates.find(
    dep => upper(dep.owner) === upper(viewOwner),
  );
  if (sameOwner) return sameOwner;
  return candidates.length === 1 ? candidates[0] : candidates[0];
}

function resolveNodes(
  parsed: ParsedJoinGraph,
  dependencies: ViewJoinDependency[],
  view: { owner: string; name: string },
  warnings: string[],
): ViewJoinNode[] {
  const resolved: ViewJoinNode[] = [];
  for (const node of parsed.nodes) {
    let kind = node.kind;
    let owner: string | null = node.owner;
    let link: ViewJoinLink | null = null;
    let linkReason: string | undefined;

    if (node.kind === 'TABLE' || node.kind === 'FUNCTION') {
      const dep = resolveDependency(node, dependencies, view.owner);
      if (dep) {
        const depKind = kindFromDependency(dep.type) ?? 'TABLE';
        kind = depKind;
        owner = dep.owner;
        if (depKind === 'VIEW') {
          if (dep.accessible === false) {
            linkReason = 'INACCESSIBLE';
          } else {
            link = { owner: dep.owner, name: dep.name };
          }
        } else if (depKind === 'MATERIALIZED VIEW') {
          linkReason = 'MATERIALIZED VIEW';
        } else if (depKind === 'SYNONYM') {
          linkReason = 'SYNONYM';
        } else if (depKind === 'FUNCTION') {
          linkReason = 'FUNCTION';
        }
      } else if (node.kind === 'TABLE') {
        owner = node.owner ?? view.owner;
        warnings.push(
          `Dependência não encontrada para ${node.name}; assumindo ${owner ?? view.owner}.`,
        );
      }
    }

    resolved.push({
      key: node.key,
      label: kind === 'CTE' || kind === 'SUBQUERY' || kind === 'DERIVED'
        ? node.label
        : labelFor(node, owner, view.owner),
      name: node.name,
      owner,
      alias: node.alias,
      kind,
      order: node.order,
      link,
      ...(linkReason ? { linkReason } : {}),
    });
  }
  return resolved;
}

function resolveEdges(
  parsed: ParsedJoinGraph,
  nodes: ViewJoinNode[],
  warnings: string[],
): ViewJoinEdge[] {
  const byKey = new Map<string, ViewJoinEdge>();
  const nodeKeys = new Set(nodes.map(node => node.key));
  for (const edge of parsed.edges) {
    if (!nodeKeys.has(edge.source) || !nodeKeys.has(edge.target)) continue;
    const key = `${edge.source}\u0000${edge.target}\u0000${edge.joinType}`;
    const existing = byKey.get(key);
    if (existing) {
      if (edge.condition && !existing.condition?.includes(edge.condition)) {
        existing.condition = existing.condition
          ? `${existing.condition} AND ${edge.condition}`
          : edge.condition;
      }
      existing.outer = existing.outer || edge.outer;
      existing.implicit = existing.implicit || edge.implicit;
      continue;
    }
    const condition = capCondition(edge.condition);
    const created: ViewJoinEdge = {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      joinType: edge.joinType,
      condition,
      label: joinLabel(edge.joinType, condition),
      implicit: edge.implicit,
      outer: edge.outer,
    };
    byKey.set(key, created);
  }
  if (byKey.size === 0 && parsed.edges.length > 0) {
    warnings.push('Arestas descartadas: pontas fora do conjunto de nós.');
  }
  return [...byKey.values()];
}

export function buildViewJoinGraph(input: BuildViewJoinGraphInput): ViewJoinGraph {
  const warnings = [...(input.warnings ?? [])];
  const maxText = input.limits?.maxText ?? MAX_VIEW_TEXT;
  const maxNodes = input.limits?.maxNodes ?? MAX_VIEW_NODES;
  const maxEdges = input.limits?.maxEdges ?? MAX_VIEW_EDGES;
  const originalText = input.sql ?? '';
  let sql = originalText;
  let truncated = false;

  if (sql.length > maxText) {
    sql = sql.slice(0, maxText);
    truncated = true;
    warnings.push(`Definição truncada em ${maxText} caracteres.`);
  }

  if (sql.trim() === '') {
    return fallbackViewJoinGraph({
      view: input.view,
      dependencies: input.dependencies,
      fetchedAt: input.fetchedAt,
      warnings,
      limits: input.limits,
    });
  }

  let parsed: ParsedJoinGraph;
  try {
    parsed = parseJoinGraph(sql);
  } catch (error: any) {
    warnings.push(`Falha ao interpretar a definição: ${String(error?.message ?? error)}`);
    return fallbackViewJoinGraph({
      view: input.view,
      dependencies: input.dependencies,
      fetchedAt: input.fetchedAt,
      warnings,
      limits: input.limits,
    });
  }
  warnings.push(...parsed.warnings);

  const hasTableDependency = input.dependencies.some(dep =>
    TABLE_LIKE.has(upper(dep.type).trim().replace(/\s+/g, ' ')),
  );
  if (parsed.nodes.length === 0 && (parsed.warnings.length > 0 || hasTableDependency)) {
    return fallbackViewJoinGraph({
      view: input.view,
      dependencies: input.dependencies,
      fetchedAt: input.fetchedAt,
      warning: 'Definição sem FROM reconhecido; exibindo dependências.',
      warnings,
      limits: input.limits,
    });
  }

  let nodes = resolveNodes(parsed, input.dependencies, input.view, warnings);
  let edges = resolveEdges(parsed, nodes, warnings);

  if (nodes.length > maxNodes) {
    nodes = nodes.slice(0, maxNodes);
    truncated = true;
    warnings.push(`Grafo limitado a ${maxNodes} nós.`);
  }
  const kept = new Set(nodes.map(node => node.key));
  edges = edges.filter(edge => kept.has(edge.source) && kept.has(edge.target));
  if (edges.length > maxEdges) {
    edges = edges.slice(0, maxEdges);
    truncated = true;
    warnings.push(`Grafo limitado a ${maxEdges} joins.`);
  }

  return {
    view: input.view,
    nodes,
    edges,
    warnings,
    parsed: true,
    truncated,
    fetchedAt: input.fetchedAt,
    textLength: originalText.length,
  };
}

export function fallbackViewJoinGraph(input: {
  view: { owner: string; name: string };
  dependencies: ViewJoinDependency[];
  fetchedAt: number;
  warning?: string;
  warnings?: string[];
  limits?: BuildViewJoinGraphInput['limits'];
}): ViewJoinGraph {
  const warnings = [...(input.warnings ?? [])];
  const maxNodes = input.limits?.maxNodes ?? MAX_VIEW_NODES;
  const seen = new Set<string>();
  const deps: ViewJoinDependency[] = [];
  for (const dep of input.dependencies) {
    const type = upper(dep.type).trim().replace(/\s+/g, ' ');
    if (!TABLE_LIKE.has(type)) continue;
    const key = depKey(dep.owner, dep.name);
    if (seen.has(key)) continue;
    seen.add(key);
    deps.push(dep);
  }
  deps.sort((a, b) => (
    upper(`${a.owner}.${a.name}`) < upper(`${b.owner}.${b.name}`) ? -1 : 1
  ));

  const nodes: ViewJoinNode[] = [];
  for (const dep of deps) {
    if (nodes.length >= maxNodes) break;
    const kind = kindFromDependency(dep.type) ?? 'TABLE';
    const link = kind === 'VIEW' && dep.accessible !== false
      ? { owner: dep.owner, name: dep.name }
      : null;
    const linkReason = kind === 'SYNONYM'
      ? 'SYNONYM'
      : kind === 'MATERIALIZED VIEW'
        ? 'MATERIALIZED VIEW'
        : kind === 'VIEW' && dep.accessible === false
          ? 'INACCESSIBLE'
          : undefined;
    const label = upper(dep.owner) !== upper(input.view.owner)
      ? `${dep.owner}.${dep.name}`
      : dep.name;
    nodes.push({
      key: `n${nodes.length + 1}`,
      label,
      name: dep.name,
      owner: dep.owner,
      alias: null,
      kind,
      order: nodes.length + 1,
      link,
      ...(linkReason ? { linkReason } : {}),
    });
  }

  if (deps.length > nodes.length) {
    warnings.push(`Grafo limitado a ${maxNodes} nós.`);
  }
  if (input.warning) warnings.push(input.warning);
  else {
    warnings.push(
      'Não foi possível interpretar a definição da view; exibindo dependências.',
    );
  }

  return {
    view: input.view,
    nodes,
    edges: [],
    warnings,
    parsed: false,
    truncated: deps.length > nodes.length,
    fetchedAt: input.fetchedAt,
    textLength: 0,
  };
}
