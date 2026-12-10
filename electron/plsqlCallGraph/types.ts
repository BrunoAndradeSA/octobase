/* Contratos do Modelo de chamadas PL/SQL. Puro: sem Electron/oracledb/DOM. */

export type CallNodeKind =
  | 'PACKAGE'
  | 'PROCEDURE'
  | 'FUNCTION'
  | 'ROUTINE'
  | 'EXTERNAL'
  | 'UNRESOLVED';

export type CallVisibility = 'PUBLIC' | 'PRIVATE' | null;

export type CallParam = {
  name: string;
  type: string;
  mode: string | null;
};

export type ParsedCall = {
  parts: string[];
};

export type ParsedMember = {
  name: string;
  kind: 'PROCEDURE' | 'FUNCTION';
  visibility: 'PUBLIC' | 'PRIVATE';
  params: CallParam[];
  returnType: string | null;
  calls: ParsedCall[];
  dynamicSql: boolean;
};

export type ParsedPackage = {
  owner: string;
  name: string;
  spec: ParsedMember[];
  body: ParsedMember[];
  initCalls: ParsedCall[];
  initDynamicSql: boolean;
  warnings: string[];
};

export type ParsedStandalone = {
  owner: string;
  member: ParsedMember;
  warnings: string[];
};

export type ParsedPlsqlObject = {
  type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION';
  owner: string;
  name: string;
  package?: ParsedPackage;
  standalone?: ParsedStandalone;
  warnings: string[];
};

export type CallNode = {
  key: string;
  owner: string;
  packageName: string | null;
  name: string;
  kind: CallNodeKind;
  visibility: CallVisibility;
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

export type CallDependency = {
  owner: string;
  name: string;
  type: string;
};

export type CallRunQuery = (
  sql: string,
  binds: Record<string, string>,
) => Promise<{ rows: any[] }>;

export const MAX_CALL_NODES = 300;
export const MAX_CALL_EDGES = 600;
export const MAX_CALL_SOURCE = 1024 * 1024;
