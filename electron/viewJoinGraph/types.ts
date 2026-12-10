/* Contratos do grafo de joins de views. Puro: sem Electron, oracledb ou DOM.
   O espelho do renderer vive em src/diagram/types.ts — mantenha os dois em
   sincronia (o main e o renderer têm tsconfigs separados). */

export type JoinNodeKind =
  | 'TABLE'
  | 'VIEW'
  | 'MATERIALIZED VIEW'
  | 'SYNONYM'
  | 'CTE'
  | 'SUBQUERY'
  | 'FUNCTION'
  | 'DERIVED';

export type JoinType =
  | 'INNER'
  | 'LEFT'
  | 'RIGHT'
  | 'FULL'
  | 'CROSS'
  | 'NATURAL'
  | 'USING'
  | 'WHERE';

export type ViewJoinLink = { owner: string; name: string };

export type ParsedJoinNode = {
  /** Chave estável do nó no grafo (n1, n2, ...). */
  key: string;
  name: string;
  owner: string | null;
  alias: string | null;
  kind: JoinNodeKind;
  /** 1-based, ordem de leitura do FROM. */
  order: number;
  label: string;
};

export type ParsedJoinEdge = {
  id: string;
  source: string;
  target: string;
  joinType: JoinType;
  condition: string | null;
  implicit: boolean;
  outer: boolean;
};

export type ParsedJoinGraph = {
  nodes: ParsedJoinNode[];
  edges: ParsedJoinEdge[];
  warnings: string[];
};

export type ViewJoinNode = {
  key: string;
  label: string;
  name: string;
  owner: string | null;
  alias: string | null;
  kind: JoinNodeKind;
  order: number;
  link: ViewJoinLink | null;
  linkReason?: string;
};

export type ViewJoinEdge = {
  id: string;
  source: string;
  target: string;
  joinType: JoinType;
  condition: string | null;
  label: string;
  implicit: boolean;
  outer: boolean;
};

export type ViewJoinGraph = {
  view: { owner: string; name: string };
  nodes: ViewJoinNode[];
  edges: ViewJoinEdge[];
  warnings: string[];
  /** false = fallback de dependências (não foi possível interpretar o SQL). */
  parsed: boolean;
  truncated: boolean;
  fetchedAt: number;
  textLength: number;
};

export type ViewJoinGraphSection = {
  graph?: ViewJoinGraph;
  error?: string;
};

export type ViewJoinDependency = {
  owner: string;
  name: string;
  type: string;
  /** VIEW referenciada visível em ALL_VIEWS; false bloqueia o link. */
  accessible?: boolean;
};

export type ViewJoinQueryResult = { rows: any[] };
export type ViewJoinRunQuery = (
  sql: string,
  binds: Record<string, string>,
) => Promise<ViewJoinQueryResult>;
