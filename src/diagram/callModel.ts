/* Mapeamento do CallGraph PL/SQL para o SchemaDiagram e merge de expansões.
   Puro: sem React/DOM/banco. */

import type {
  CallEdge,
  CallExpansion,
  CallGraph,
  CallNode,
  SchemaDiagram,
  SchemaDiagramColumn,
  SchemaDiagramRelation,
  SchemaDiagramTable,
} from './types';

function labelFor(node: CallNode, rootOwner: string): string {
  const sameOwner = node.owner.toUpperCase() === rootOwner.toUpperCase();
  if (node.packageName) {
    const pkg = sameOwner ? node.packageName : `${node.owner}.${node.packageName}`;
    return `${pkg}.${node.name}`;
  }
  return sameOwner ? node.name : `${node.owner}.${node.name}`;
}

function paramColumns(node: CallNode): SchemaDiagramColumn[] {
  const columns: SchemaDiagramColumn[] = node.params.map(param => ({
    name: param.name,
    type: param.mode ? `${param.mode} ${param.type}` : param.type,
    nullable: true,
    virtual: false,
    pk: false,
    fk: false,
  }));
  if (node.kind === 'FUNCTION' && node.returnType) {
    columns.push({
      name: 'RETURN',
      type: node.returnType,
      nullable: true,
      virtual: false,
      pk: false,
      fk: false,
    });
  }
  return columns;
}

export function callGraphToSchemaDiagram(
  graph: CallGraph,
  expanding: ReadonlySet<string> = new Set(),
): SchemaDiagram {
  const tables: SchemaDiagramTable[] = graph.nodes.map(node => ({
    name: node.key,
    label: labelFor(node, graph.root.owner),
    comment: null,
    columns: paramColumns(node),
    primaryKey: [],
    externalFkCount: 0,
    kind: node.kind,
    alias: node.packageName,
    schema: node.owner,
    order: node.order,
    link: null,
    expandable: node.expandable,
    expanded: node.expanded,
    expanding: expanding.has(node.key),
    visibility: node.visibility,
  }));

  const relations: SchemaDiagramRelation[] = graph.edges.map(edge => ({
    id: edge.id,
    name: edge.id,
    source: edge.source,
    target: edge.target,
    sourceColumns: [],
    targetColumns: [],
    disabled: false,
    validated: true,
    kind: edge.type === 'CALLS' ? 'call' : 'declares',
    label: edge.type === 'CALLS' ? 'calls' : 'declares',
  }));

  return {
    owner: graph.root.owner,
    tables,
    relations,
    warnings: graph.warnings,
    fetchedAt: graph.fetchedAt,
    variant: 'call',
    call: graph.root,
    parsed: true,
    truncated: graph.truncated,
  };
}

function mergeNode(existing: CallNode, incoming: CallNode): CallNode {
  const incomingKind = incoming.kind !== 'ROUTINE' || existing.kind === 'ROUTINE'
    ? incoming.kind
    : existing.kind;
  return {
    ...existing,
    ...incoming,
    kind: incomingKind,
    params: incoming.params.length > 0 ? incoming.params : existing.params,
    returnType: incoming.returnType ?? existing.returnType,
    visibility: incoming.visibility ?? existing.visibility,
    expanded: existing.expanded || incoming.expanded,
    expandable: incoming.external ? false : (existing.expandable || incoming.expandable),
    external: incoming.external,
    order: Math.min(existing.order, incoming.order),
  };
}

export function mergeCallExpansion(
  graph: CallGraph,
  expansion: CallExpansion,
  expandedKey: string | null = null,
): CallGraph {
  const byKey = new Map<string, CallNode>();
  for (const node of graph.nodes) byKey.set(node.key, node);
  for (const node of expansion.nodes) {
    const existing = byKey.get(node.key);
    byKey.set(node.key, existing ? mergeNode(existing, node) : node);
  }
  if (expandedKey) {
    const node = byKey.get(expandedKey);
    if (node) byKey.set(expandedKey, { ...node, expanded: true });
  }

  /* Expansões também reiniciam order em 1. Preserva a ordem já exibida e
     anexa os nós novos ao fim, sem colidir com os existentes. */
  const nodes: CallNode[] = graph.nodes.map(node => byKey.get(node.key) as CallNode);
  const appended = new Set(nodes.map(node => node.key));
  let nextOrder = nodes.reduce((max, node) => Math.max(max, node.order), 0);
  for (const node of expansion.nodes) {
    if (appended.has(node.key)) continue;
    appended.add(node.key);
    nextOrder += 1;
    nodes.push({ ...(byKey.get(node.key) as CallNode), order: nextOrder });
  }

  /* Expansões reiniciam a numeração das arestas (ce1...); renomeia colisões
     para que cada relation.id identifique uma única aresta no diagrama. */
  const edgeKeys = new Set<string>();
  for (const edge of graph.edges) {
    edgeKeys.add(`${edge.source}\u0000${edge.target}\u0000${edge.type}`);
  }
  const edges: CallEdge[] = [...graph.edges];
  const usedIds = new Set(edges.map(edge => edge.id));
  let edgeSeq = 0;
  for (const edge of expansion.edges) {
    const key = `${edge.source}\u0000${edge.target}\u0000${edge.type}`;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);
    let id = edge.id;
    while (usedIds.has(id)) {
      edgeSeq += 1;
      id = `${edge.id}-x${edgeSeq}`;
    }
    usedIds.add(id);
    edges.push(id === edge.id ? edge : { ...edge, id });
  }

  const warnings = [...graph.warnings];
  for (const warning of expansion.warnings) {
    if (!warnings.includes(warning)) warnings.push(warning);
  }

  return {
    ...graph,
    nodes,
    edges,
    warnings,
    truncated: graph.truncated || expansion.truncated,
    fetchedAt: Math.max(graph.fetchedAt, expansion.fetchedAt),
  };
}
