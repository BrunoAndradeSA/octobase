/** Índice de tabelas e relações da sidebar do DER. Puro e sem React:
    o painel de Task 7 só ordena/formata o que estas funções devolvem. */

import type { SchemaDiagram, SchemaDiagramRelation } from './types';

export type DiagramTableIndexEntry = { name: string; columns: number; relations: number };

/** Limite do DOM da sidebar (§5.8): sem filtro, lista no máximo 200 tabelas. */
const DEFAULT_INDEX_LIMIT = 200;

/** Ordem de string simples (sem locale) para o índice não variar por ambiente. */
function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Conta colunas e relações internas distintas de cada tabela (saída ou entrada).
    Auto-FK conta uma vez; relação para tabela fora do conjunto é ignorada. */
export function buildTableIndex(diagram: SchemaDiagram): DiagramTableIndexEntry[] {
  const entries = new Map<string, DiagramTableIndexEntry>();
  const relationIds = new Map<string, Set<string>>();
  for (const table of diagram.tables) {
    entries.set(table.name, { name: table.name, columns: table.columns.length, relations: 0 });
    relationIds.set(table.name, new Set());
  }
  for (const relation of diagram.relations) {
    relationIds.get(relation.source)?.add(relation.id);
    relationIds.get(relation.target)?.add(relation.id);
  }
  for (const entry of entries.values()) {
    entry.relations = relationIds.get(entry.name)?.size ?? 0;
  }
  return [...entries.values()].sort((a, b) => compareNames(a.name, b.name));
}

/** Substring case-insensitive no nome; `query` vazia devolve o início da lista.
    O limite default protege o DOM da sidebar e nunca é negativo. */
export function filterTableIndex(
  entries: DiagramTableIndexEntry[],
  query: string,
  limit: number = DEFAULT_INDEX_LIMIT,
): DiagramTableIndexEntry[] {
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : DEFAULT_INDEX_LIMIT;
  const needle = query.trim().toLowerCase();
  const result: DiagramTableIndexEntry[] = [];
  for (const entry of entries) {
    if (result.length >= max) break;
    if (needle === '' || entry.name.toLowerCase().includes(needle)) result.push(entry);
  }
  return result;
}

/** Relações da tabela nas duas direções, preservando a ordem determinística
    do modelo. Auto-FK é descrita como entrada (§5.8), não duplicada em saída. */
export function relationsForTable(
  diagram: SchemaDiagram,
  table: string,
): { outgoing: SchemaDiagramRelation[]; incoming: SchemaDiagramRelation[] } {
  const outgoing: SchemaDiagramRelation[] = [];
  const incoming: SchemaDiagramRelation[] = [];
  for (const relation of diagram.relations) {
    if (relation.source === table && relation.target !== table) outgoing.push(relation);
    if (relation.target === table) incoming.push(relation);
  }
  return { outgoing, incoming };
}

/** Texto mono da sidebar (§5.8) com constraint, colunas e sentido.
    O sufixo `(desabilitada)` é responsabilidade do painel, não do texto base. */
export function relationText(relation: SchemaDiagramRelation, direction: 'out' | 'in'): string {
  if (direction === 'out') {
    return `${relation.name}  ${relation.sourceColumns.join(',')} → `
      + `${relation.target}.${relation.targetColumns.join(',')}`;
  }
  return `${relation.name}  ${relation.source}.${relation.sourceColumns.join(',')} → `
    + `${relation.targetColumns.join(',')}`;
}
