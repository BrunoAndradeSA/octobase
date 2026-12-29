/* Modelo puro do plano de execução (EXPLAIN PLAN): monta a árvore por
   ID/PARENT_ID a partir das linhas estruturadas da PLAN_TABLE, calcula o
   caminho crítico e formata custo/cardinalidade. Sem React/DOM/banco. */

export type ExplainRow = {
  id: number;
  parentId: number | null;
  position: number;
  depth: number;
  operation: string;
  options: string | null;
  objectOwner: string | null;
  objectName: string | null;
  objectType: string | null;
  cost: number | null;
  cardinality: number | null;
  bytes: number | null;
  accessPredicates: string | null;
  filterPredicates: string | null;
  qblockName: string | null;
};

export type ExplainNode = {
  row: ExplainRow;
  depth: number;
  parent: ExplainNode | null;
  children: ExplainNode[];
};

export type ExplainTree = {
  root: ExplainNode | null;
  nodes: ExplainNode[];
  warnings: string[];
};

export type ExplainPlanData = {
  rows: ExplainRow[];
  text: string | null;
  warnings: string[];
};

const COST_FORMAT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const CARDINALITY_FORMAT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

export function formatCost(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? COST_FORMAT.format(value) : '—';
}

export function formatCardinality(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? CARDINALITY_FORMAT.format(value)
    : '—';
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return null;
}

function costValue(row: ExplainRow): number {
  return numberValue(row.cost) ?? 0;
}

/** Monta a árvore do plano. Linhas com pai inexistente (ou desconectadas da
    raiz) são ignoradas com aviso; filhos são ordenados por POSITION e depois id. */
export function buildExplainTree(rows: ExplainRow[]): ExplainTree {
  const warnings: string[] = [];
  if (!rows.length) return { root: null, nodes: [], warnings: ['plano vazio'] };

  const list = Array.isArray(rows) ? rows : [];
  const byId = new Map<number, ExplainNode>();
  const ordered: ExplainNode[] = [];
  for (const row of list) {
    if (byId.has(row.id)) {
      warnings.push(`Operação #${row.id} duplicada ignorada.`);
      continue;
    }
    const node: ExplainNode = { row, depth: 0, parent: null, children: [] };
    byId.set(row.id, node);
    ordered.push(node);
  }

  const roots: ExplainNode[] = [];
  const missingParent = new Set<number>();
  for (const node of ordered) {
    const parentId = node.row.parentId;
    if (parentId == null) {
      roots.push(node);
      continue;
    }
    const parent = byId.get(parentId);
    if (!parent) {
      warnings.push(`Operação #${node.row.id} ignorada: pai #${parentId} ausente.`);
      missingParent.add(node.row.id);
      continue;
    }
    node.parent = parent;
    parent.children.push(node);
  }

  const sortNodes = (a: ExplainNode, b: ExplainNode) =>
    a.row.position - b.row.position || a.row.id - b.row.id;
  roots.sort(sortNodes);

  const visited = new Set<ExplainNode>();
  const nodes: ExplainNode[] = [];
  const walk = (node: ExplainNode, depth: number) => {
    if (visited.has(node)) return;
    visited.add(node);
    node.depth = depth;
    nodes.push(node);
    node.children.sort(sortNodes);
    for (const child of node.children) walk(child, depth + 1);
  };

  if (!roots.length) {
    warnings.push('plano sem raiz');
  } else {
    if (roots.length > 1) {
      warnings.push(`${roots.length - 1} raiz(es) extra(s) ignorada(s).`);
      for (const extra of roots.slice(1)) visited.add(extra);
    }
    walk(roots[0], 0);
  }

  for (const node of ordered) {
    if (visited.has(node) || missingParent.has(node.row.id)) continue;
    warnings.push(`Operação #${node.row.id} ignorada: não conectada à raiz.`);
  }

  return { root: roots[0] ?? null, nodes, warnings };
}

/** Caminho raiz→folha de maior custo acumulado (custo null conta como 0;
    empate fica com o primeiro filho na ordem da árvore). */
export function criticalPath(root: ExplainNode | null): ExplainNode[] {
  if (!root) return [];
  const visited = new Set<ExplainNode>();
  const best = (node: ExplainNode): { cost: number; path: ExplainNode[] } => {
    if (visited.has(node)) return { cost: costValue(node.row), path: [node] };
    visited.add(node);
    const own = costValue(node.row);
    let bestChild: { cost: number; path: ExplainNode[] } | null = null;
    for (const child of node.children) {
      const candidate = best(child);
      if (!bestChild || candidate.cost > bestChild.cost) bestChild = candidate;
    }
    return bestChild
      ? { cost: own + bestChild.cost, path: [node, ...bestChild.path] }
      : { cost: own, path: [node] };
  };
  return best(root).path;
}
