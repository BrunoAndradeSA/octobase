/* Mapeia o ViewJoinGraph (main) para o SchemaDiagram (renderer). Puro: sem
   React/DOM, para testar o contrato da variante join. */

import type {
  SchemaDiagram,
  SchemaDiagramRelation,
  SchemaDiagramTable,
  ViewJoinGraph,
} from './types';

export function joinGraphToSchemaDiagram(graph: ViewJoinGraph): SchemaDiagram {
  const tables: SchemaDiagramTable[] = graph.nodes.map(node => ({
    name: node.key,
    label: node.label,
    comment: null,
    columns: [],
    primaryKey: [],
    externalFkCount: 0,
    kind: node.kind,
    alias: node.alias,
    schema: node.owner,
    order: node.order,
    link: node.link,
    ...(node.linkReason ? { linkReason: node.linkReason } : {}),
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
    kind: 'join',
    label: edge.label,
    joinType: edge.joinType,
    implicit: edge.implicit,
    condition: edge.condition,
  }));

  return {
    owner: graph.view.owner,
    tables,
    relations,
    warnings: graph.warnings,
    fetchedAt: graph.fetchedAt,
    variant: 'join',
    view: graph.view,
    parsed: graph.parsed,
    truncated: graph.truncated,
  };
}
