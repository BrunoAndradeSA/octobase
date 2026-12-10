/** Contrato do renderer do DER. Espelha manualmente `electron/schemaDiagram.ts`
    (o main não importa `src` e o renderer não importa `electron`). Os campos
    opcionais abaixo também espelham `electron/viewJoinGraph/types.ts`; mantenha
    os dois em sincronia. */

export type Rect = { x: number; y: number; w: number; h: number };

export type JoinNodeKind =
  | 'TABLE'
  | 'VIEW'
  | 'MATERIALIZED VIEW'
  | 'SYNONYM'
  | 'CTE'
  | 'SUBQUERY'
  | 'FUNCTION'
  | 'DERIVED'
  | 'PACKAGE'
  | 'PROCEDURE'
  | 'ROUTINE'
  | 'EXTERNAL'
  | 'UNRESOLVED';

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
  parsed: boolean;
  truncated: boolean;
  fetchedAt: number;
  textLength: number;
};

export type ViewJoinGraphSection = {
  graph?: ViewJoinGraph;
  error?: string;
};

export type SchemaDiagramColumn = {
  name: string;
  type: string;
  nullable: boolean;
  virtual: boolean;
  pk: boolean;
  fk: boolean;
};

export type SchemaDiagramTable = {
  name: string;
  comment: string | null;
  columns: SchemaDiagramColumn[];
  primaryKey: string[];
  externalFkCount: number;
  /** Variante join: texto exibido no card (alias/owner.name). */
  label?: string;
  kind?: JoinNodeKind;
  alias?: string | null;
  schema?: string | null;
  order?: number;
  link?: ViewJoinLink | null;
  linkReason?: string;
  /** Variante call: expansão sob clique. */
  expandable?: boolean;
  expanded?: boolean;
  expanding?: boolean;
  visibility?: 'PUBLIC' | 'PRIVATE' | null;
};

export type SchemaDiagramRelation = {
  id: string;
  name: string;
  source: string;
  target: string;
  sourceColumns: string[];
  targetColumns: string[];
  disabled: boolean;
  validated: boolean;
  /** Variante join: rótulo, tipo e condição da aresta. */
  label?: string;
  joinType?: JoinType;
  implicit?: boolean;
  condition?: string | null;
  kind?: 'fk' | 'join' | 'call' | 'declares';
};

export type SchemaDiagramVariant = 'er' | 'join' | 'call';

export type CallNodeKind =
  | 'PACKAGE'
  | 'PROCEDURE'
  | 'FUNCTION'
  | 'ROUTINE'
  | 'EXTERNAL'
  | 'UNRESOLVED';

export type CallParam = { name: string; type: string; mode: string | null };

export type CallNode = {
  key: string;
  owner: string;
  packageName: string | null;
  name: string;
  kind: CallNodeKind;
  visibility: 'PUBLIC' | 'PRIVATE' | null;
  params: CallParam[];
  returnType: string | null;
  expandable: boolean;
  expanded: boolean;
  external: boolean;
  order: number;
};

export type CallEdge = {
  id: string;
  source: string;
  target: string;
  type: 'CALLS' | 'DECLARES';
};

export type CallGraph = {
  root: { owner: string; name: string; type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION' };
  nodes: CallNode[];
  edges: CallEdge[];
  warnings: string[];
  truncated: boolean;
  fetchedAt: number;
};

export type CallExpansion = {
  nodes: CallNode[];
  edges: CallEdge[];
  warnings: string[];
  truncated: boolean;
  fetchedAt: number;
};

export type CallTarget = {
  owner: string;
  packageName: string | null;
  name: string;
  kind: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION' | 'ROUTINE';
};

export type CallGraphSection = { graph?: CallGraph; error?: string };

export type SchemaDiagram = {
  owner: string;
  tables: SchemaDiagramTable[];
  relations: SchemaDiagramRelation[];
  warnings: string[];
  fetchedAt: number;
  /** Default 'er' para preservar o DER existente. */
  variant?: SchemaDiagramVariant;
  view?: { owner: string; name: string };
  call?: { owner: string; name: string; type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION' };
  parsed?: boolean;
  truncated?: boolean;
};

export type DiagramTabState = {
  owner: string;
  data: SchemaDiagram | null;
  loading: boolean;
  error: string | null;
  fetchedAt: number | null;
  stale: boolean;
  selected: string | null;
  focusToken: number;
};
