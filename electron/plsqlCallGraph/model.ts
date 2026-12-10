/* Normalização do call graph: resolve candidatos a chamada contra membros
   locais e ALL_DEPENDENCIES, cria nós/arestas e aplica os limites. Puro. */

import type {
  CallDependency,
  CallEdge,
  CallGraph,
  CallNode,
  CallNodeKind,
  CallParam,
  CallTarget,
  ParsedCall,
  ParsedMember,
  ParsedPackage,
  ParsedPlsqlObject,
} from './types';
import { MAX_CALL_EDGES, MAX_CALL_NODES } from './types';

const SYSTEM_OWNERS = new Set([
  'SYS', 'SYSTEM', 'PUBLIC', 'MDSYS', 'CTXSYS', 'XDB', 'WMSYS', 'ORDSYS',
  'ORDDATA', 'LBACSYS', 'DVSYS', 'OLAPSYS', 'EXFSYS',
]);

type MemberInfo = {
  name: string;
  kind: 'PROCEDURE' | 'FUNCTION';
  visibility: 'PUBLIC' | 'PRIVATE';
  params: CallParam[];
  returnType: string | null;
  calls: ParsedCall[];
  dynamicSql: boolean;
};

type ResolveContext = {
  owner: string;
  packageName: string | null;
  memberNames: Set<string>;
  members: Map<string, MemberInfo>;
  dependencies: Map<string, CallDependency>;
};

function isSystemTarget(target: CallTarget): boolean {
  const owner = target.owner.toUpperCase();
  if (SYSTEM_OWNERS.has(owner)) return true;
  const names = [target.name, target.packageName]
    .filter((value): value is string => Boolean(value))
    .map(value => value.toUpperCase());
  if (names.includes('STANDARD')) return true;
  return names.some(name => name.startsWith('DBMS_') || name.startsWith('UTL_'));
}

class CallGraphBuilder {
  nodes: CallNode[] = [];
  edges: CallEdge[] = [];
  warnings: string[] = [];
  order = 0;
  edgeSeq = 0;
  truncated = false;
  omittedSystem = 0;
  private nodeByKey = new Map<string, CallNode>();
  private edgeKeys = new Set<string>();
  private unresolvedWarnings = new Set<string>();

  constructor(private rootOwner: string) {}

  addNode(input: {
    key: string;
    owner: string;
    packageName: string | null;
    name: string;
    kind: CallNodeKind;
    visibility: CallNode['visibility'];
    params?: CallParam[];
    returnType?: string | null;
    expandable: boolean;
    expanded: boolean;
    external?: boolean;
  }): CallNode {
    const existing = this.nodeByKey.get(input.key);
    if (existing) {
      existing.expanded = existing.expanded || input.expanded;
      existing.expandable = existing.expandable || input.expandable;
      if (input.params && input.params.length > 0) existing.params = input.params;
      if (input.returnType !== undefined && input.returnType !== null) {
        existing.returnType = input.returnType;
      }
      if (input.kind !== 'ROUTINE' || existing.kind === 'ROUTINE') existing.kind = input.kind;
      if (input.visibility !== null) existing.visibility = input.visibility;
      existing.external = input.external === true;
      return existing;
    }
    this.order += 1;
    const node: CallNode = {
      key: input.key,
      owner: input.owner,
      packageName: input.packageName,
      name: input.name,
      kind: input.kind,
      visibility: input.visibility,
      params: input.params ?? [],
      returnType: input.returnType ?? null,
      expandable: input.expandable,
      expanded: input.expanded,
      external: input.external ?? false,
      order: this.order,
    };
    if (this.nodes.length >= MAX_CALL_NODES) {
      this.truncated = true;
      return node;
    }
    this.nodes.push(node);
    this.nodeByKey.set(node.key, node);
    return node;
  }

  addEdge(source: string, target: string, type: 'CALLS' | 'DECLARES'): void {
    if (!source || !target) return;
    if (!this.nodeByKey.has(source) || !this.nodeByKey.has(target)) return;
    const key = `${source}\u0000${target}\u0000${type}`;
    if (this.edgeKeys.has(key)) return;
    if (this.edges.length >= MAX_CALL_EDGES) {
      this.truncated = true;
      return;
    }
    this.edgeKeys.add(key);
    this.edgeSeq += 1;
    this.edges.push({ id: `ce${this.edgeSeq}`, source, target, type });
  }

  warn(message: string): void {
    if (this.unresolvedWarnings.has(message)) return;
    this.unresolvedWarnings.add(message);
    this.warnings.push(message);
  }

  packageKey(owner: string, name: string): string {
    return `${owner.toUpperCase()}.${name.toUpperCase()}`;
  }

  memberKey(owner: string, packageName: string, name: string): string {
    return `${owner.toUpperCase()}.${packageName.toUpperCase()}.${name.toUpperCase()}`;
  }

  standaloneKey(owner: string, name: string): string {
    return `${owner.toUpperCase()}.${name.toUpperCase()}`;
  }

  addPackageNode(owner: string, name: string, expanded: boolean): CallNode {
    return this.addNode({
      key: this.packageKey(owner, name),
      owner,
      packageName: null,
      name,
      kind: 'PACKAGE',
      visibility: null,
      expandable: true,
      expanded,
    });
  }

  addMemberNode(
    owner: string,
    packageName: string,
    member: MemberInfo,
    expanded: boolean,
  ): CallNode {
    return this.addNode({
      key: this.memberKey(owner, packageName, member.name),
      owner,
      packageName,
      name: member.name,
      kind: member.kind,
      visibility: member.visibility,
      params: member.params,
      returnType: member.returnType,
      expandable: true,
      expanded,
    });
  }

  addStandaloneNode(
    owner: string,
    name: string,
    kind: 'PROCEDURE' | 'FUNCTION',
    params: CallParam[],
    returnType: string | null,
    expanded: boolean,
  ): CallNode {
    return this.addNode({
      key: this.standaloneKey(owner, name),
      owner,
      packageName: null,
      name,
      kind,
      visibility: null,
      params,
      returnType,
      expandable: true,
      expanded,
    });
  }

  ensureLeaf(target: CallTarget): CallNode | null {
    if (isSystemTarget(target)) {
      this.omittedSystem += 1;
      return null;
    }
    if (target.kind === 'PACKAGE') {
      return this.addPackageNode(target.owner, target.name, false);
    }
    if (target.packageName) {
      return this.addNode({
        key: this.memberKey(target.owner, target.packageName, target.name),
        owner: target.owner,
        packageName: target.packageName,
        name: target.name,
        kind: 'ROUTINE',
        visibility: null,
        params: [],
        returnType: null,
        expandable: true,
        expanded: false,
      });
    }
    return this.addNode({
      key: this.standaloneKey(target.owner, target.name),
      owner: target.owner,
      packageName: null,
      name: target.name,
      kind: target.kind,
      visibility: null,
      params: [],
      returnType: null,
      expandable: true,
      expanded: false,
    });
  }

  dep(context: ResolveContext, owner: string, name: string): CallDependency | null {
    return context.dependencies.get(
      `${owner.toUpperCase()}\u0000${name.toUpperCase()}`,
    ) ?? null;
  }

  /* Sinônimos públicos (DBMS_OUTPUT, UTL_*) não têm chave no schema local;
     procura por nome quando a referência direta não existe. */
  depsByName(
    context: ResolveContext,
    name: string,
    types: ReadonlySet<string>,
  ): CallDependency[] {
    const wanted = name.toUpperCase();
    const found: CallDependency[] = [];
    for (const dep of context.dependencies.values()) {
      if (dep.name.toUpperCase() === wanted && types.has(dep.type)) found.push(dep);
    }
    return found;
  }

  resolveCall(call: ParsedCall, context: ResolveContext): CallTarget | null {
    const parts = call.parts.map(part => part.toUpperCase());
    if (parts.length === 1) {
      const name = parts[0];
      if (context.memberNames.has(name)) {
        return {
          owner: context.owner,
          packageName: context.packageName,
          name,
          kind: 'ROUTINE',
        };
      }
      /* O owner real vem de ALL_DEPENDENCIES (sinônimos e schema). */
      const dep = this.dep(context, context.owner, name);
      if (dep && (dep.type === 'PROCEDURE' || dep.type === 'FUNCTION')) {
        return { owner: dep.owner, packageName: null, name: dep.name, kind: dep.type };
      }
      if (dep && dep.type === 'PACKAGE') {
        return { owner: dep.owner, packageName: null, name: dep.name, kind: 'PACKAGE' };
      }
      const routines = this.depsByName(
        context,
        name,
        new Set(['PROCEDURE', 'FUNCTION']),
      );
      if (routines.length === 1) {
        const found = routines[0];
        return { owner: found.owner, packageName: null, name: found.name, kind: found.type as any };
      }
      return null;
    }
    if (parts.length === 2) {
      const [first, second] = parts;
      if (context.packageName && first === context.packageName.toUpperCase()) {
        if (context.memberNames.has(second)) {
          return {
            owner: context.owner,
            packageName: context.packageName,
            name: second,
            kind: 'ROUTINE',
          };
        }
      }
      let pkgDep = this.dep(context, context.owner, first);
      if (!pkgDep) {
        const packages = this.depsByName(context, first, new Set(['PACKAGE']));
        if (packages.length === 1) pkgDep = packages[0];
      }
      if (pkgDep && pkgDep.type === 'PACKAGE') {
        return {
          owner: pkgDep.owner,
          packageName: pkgDep.name,
          name: second,
          kind: 'ROUTINE',
        };
      }
      const standaloneDep = this.dep(context, first, second);
      if (
        standaloneDep &&
        (standaloneDep.type === 'PROCEDURE' || standaloneDep.type === 'FUNCTION')
      ) {
        return {
          owner: standaloneDep.owner,
          packageName: null,
          name: standaloneDep.name,
          kind: standaloneDep.type,
        };
      }
      return null;
    }
    if (parts.length === 3) {
      const [owner, pkg, name] = parts;
      let pkgDep = this.dep(context, owner, pkg);
      if (!pkgDep) {
        const packages = this.depsByName(context, pkg, new Set(['PACKAGE']))
          .filter(dep => dep.owner.toUpperCase() === owner);
        if (packages.length === 1) pkgDep = packages[0];
      }
      if (pkgDep && pkgDep.type === 'PACKAGE') {
        return {
          owner: pkgDep.owner,
          packageName: pkgDep.name,
          name,
          kind: 'ROUTINE',
        };
      }
    }
    return null;
  }

  processCalls(
    sourceKey: string,
    calls: readonly ParsedCall[],
    context: ResolveContext,
  ): void {
    for (const call of calls) {
      const target = this.resolveCall(call, context);
      if (!target) continue;
      const leaf = this.ensureLeaf(target);
      if (!leaf) continue;
      /* Chamada a membro local: enriquece a folha com tipo/visibilidade/
         parâmetros mesmo sem declarar os irmãos do package. */
      if (
        context.packageName &&
        target.packageName &&
        target.owner.toUpperCase() === context.owner.toUpperCase() &&
        target.packageName.toUpperCase() === context.packageName.toUpperCase()
      ) {
        const member = context.members.get(target.name.toUpperCase());
        if (member) {
          this.addMemberNode(context.owner, context.packageName, member, leaf.expanded);
        }
      }
      this.addEdge(sourceKey, leaf.key, 'CALLS');
    }
  }

  finish(): CallGraph {
    if (this.omittedSystem > 0) {
      this.warnings.push(
        `${this.omittedSystem} chamada(s) a objetos de sistema foram omitidas.`,
      );
    }
    if (this.truncated) {
      this.warnings.push(
        `Grafo truncado nos limites de ${MAX_CALL_NODES} nós/${MAX_CALL_EDGES} arestas.`,
      );
    }
    return {
      root: { owner: this.rootOwner, name: '', type: 'PACKAGE' },
      nodes: this.nodes,
      edges: this.edges,
      warnings: this.warnings,
      truncated: this.truncated,
      fetchedAt: 0,
    };
  }
}

function mergeMembers(parsed: ParsedPackage): MemberInfo[] {
  const map = new Map<string, MemberInfo>();
  const add = (member: ParsedMember, visibility: 'PUBLIC' | 'PRIVATE', withCalls: boolean) => {
    const key = member.name.toUpperCase();
    const existing = map.get(key);
    if (existing) {
      existing.params = existing.params.length ? existing.params : member.params;
      existing.returnType = existing.returnType ?? member.returnType;
      if (withCalls) {
        existing.calls = existing.calls.concat(member.calls);
        existing.dynamicSql = existing.dynamicSql || member.dynamicSql;
      }
      if (visibility === 'PUBLIC') existing.visibility = 'PUBLIC';
      return;
    }
    map.set(key, {
      name: member.name,
      kind: member.kind,
      visibility,
      params: member.params,
      returnType: member.returnType,
      calls: withCalls ? member.calls : [],
      dynamicSql: withCalls ? member.dynamicSql : false,
    });
  };
  for (const member of parsed.spec) add(member, 'PUBLIC', false);
  for (const member of parsed.body) add(member, 'PRIVATE', true);
  return [...map.values()];
}

function contextFor(
  builder: CallGraphBuilder,
  owner: string,
  packageName: string | null,
  members: readonly MemberInfo[],
  dependencies: CallDependency[],
): ResolveContext {
  const deps = new Map<string, CallDependency>();
  for (const dep of dependencies) {
    deps.set(`${dep.owner.toUpperCase()}\u0000${dep.name.toUpperCase()}`, {
      owner: dep.owner,
      name: dep.name,
      type: dep.type.toUpperCase(),
    });
  }
  const memberMap = new Map<string, MemberInfo>();
  for (const member of members) memberMap.set(member.name.toUpperCase(), member);
  return {
    owner,
    packageName,
    memberNames: new Set(memberMap.keys()),
    members: memberMap,
    dependencies: deps,
  };
}

function addPackageMembers(
  builder: CallGraphBuilder,
  parsed: ParsedPackage,
  dependencies: CallDependency[],
  options: { expanded: boolean; includeInit: boolean },
): void {
  const packageName = parsed.name;
  const specCounts = new Map<string, number>();
  const bodyCounts = new Map<string, number>();
  const count = (map: Map<string, number>, name: string) => {
    const key = name.toUpperCase();
    map.set(key, (map.get(key) ?? 0) + 1);
  };
  for (const member of parsed.spec) count(specCounts, member.name);
  for (const member of parsed.body) count(bodyCounts, member.name);
  for (const name of new Set([...specCounts.keys(), ...bodyCounts.keys()])) {
    const total = Math.max(specCounts.get(name) ?? 0, bodyCounts.get(name) ?? 0);
    if (total > 1) {
      builder.warn(
        `Overload de ${packageName}.${name} (${total} assinaturas) exibido como um único nó.`,
      );
    }
  }
  const members = mergeMembers(parsed);
  const packageNode = builder.addPackageNode(
    parsed.owner,
    packageName,
    options.expanded,
  );
  const context = contextFor(builder, parsed.owner, packageName, members, dependencies);
  for (const member of members) {
    const memberNode = builder.addMemberNode(
      parsed.owner,
      packageName,
      member,
      options.expanded,
    );
    builder.addEdge(packageNode.key, memberNode.key, 'DECLARES');
    if (options.expanded) {
      builder.processCalls(memberNode.key, member.calls, context);
      if (member.dynamicSql) {
        builder.warn(`SQL dinâmico em ${packageName}.${member.name}: chamadas não resolvidas.`);
      }
    }
  }
  if (options.includeInit && options.expanded) {
    builder.processCalls(packageNode.key, parsed.initCalls, context);
    if (parsed.initDynamicSql) {
      builder.warn(`SQL dinâmico na inicialização de ${packageName}.`);
    }
  }
}

/* Expansão de um membro: apenas o package (colapsado), o membro alvo e as
   chamadas diretas dele. Os demais membros só entram se forem chamados. */
function addFocusedMember(
  builder: CallGraphBuilder,
  parsed: ParsedPackage,
  memberName: string,
  dependencies: CallDependency[],
): void {
  const packageName = parsed.name;
  const members = mergeMembers(parsed);
  const member = members.find(
    item => item.name.toUpperCase() === memberName.toUpperCase(),
  );
  if (!member) {
    builder.warn(`Membro ${packageName}.${memberName} não encontrado na fonte atual.`);
    return;
  }
  const packageNode = builder.addPackageNode(parsed.owner, packageName, false);
  const context = contextFor(builder, parsed.owner, packageName, members, dependencies);
  const memberNode = builder.addMemberNode(parsed.owner, packageName, member, true);
  builder.addEdge(packageNode.key, memberNode.key, 'DECLARES');
  builder.processCalls(memberNode.key, member.calls, context);
  if (member.dynamicSql) {
    builder.warn(`SQL dinâmico em ${packageName}.${member.name}: chamadas não resolvidas.`);
  }
}

export function buildCallRoot(
  parsed: ParsedPlsqlObject,
  dependencies: CallDependency[],
  rootOwner: string,
  fetchedAt: number,
): CallGraph {
  const builder = new CallGraphBuilder(rootOwner);
  if (parsed.type === 'PACKAGE' && parsed.package) {
    addPackageMembers(builder, parsed.package, dependencies, {
      expanded: true,
      includeInit: true,
    });
  } else if (parsed.standalone) {
    const member = parsed.standalone.member;
    const node = builder.addStandaloneNode(
      parsed.owner,
      member.name,
      member.kind,
      member.params,
      member.returnType,
      true,
    );
    const context = contextFor(builder, parsed.owner, null, [{
      name: member.name,
      kind: member.kind,
      visibility: 'PUBLIC',
      params: member.params,
      returnType: member.returnType,
      calls: member.calls,
      dynamicSql: member.dynamicSql,
    }], dependencies);
    builder.processCalls(node.key, member.calls, context);
    if (member.dynamicSql) {
      builder.warn(`SQL dinâmico em ${member.name}: chamadas não resolvidas.`);
    }
  } else {
    builder.warn(`Fonte de ${parsed.owner}.${parsed.name} sem rotina reconhecida.`);
  }
  const graph = builder.finish();
  return {
    ...graph,
    root: {
      owner: parsed.owner,
      name: parsed.name,
      type: parsed.type,
    },
    fetchedAt,
  };
}

export function buildCallExpansion(
  target: CallTarget,
  parsed: ParsedPlsqlObject,
  dependencies: CallDependency[],
  rootOwner: string,
  fetchedAt: number,
): { nodes: CallNode[]; edges: CallEdge[]; warnings: string[]; truncated: boolean; fetchedAt: number } {
  const builder = new CallGraphBuilder(rootOwner);
  if (target.kind === 'PACKAGE' && parsed.package) {
    addPackageMembers(builder, parsed.package, dependencies, {
      expanded: true,
      includeInit: true,
    });
  } else if (target.packageName && parsed.package) {
    addFocusedMember(builder, parsed.package, target.name, dependencies);
  } else if (parsed.standalone) {
    const member = parsed.standalone.member;
    const node = builder.addStandaloneNode(
      parsed.owner,
      member.name,
      member.kind,
      member.params,
      member.returnType,
      true,
    );
    const context = contextFor(builder, parsed.owner, null, [{
      name: member.name,
      kind: member.kind,
      visibility: 'PUBLIC',
      params: member.params,
      returnType: member.returnType,
      calls: member.calls,
      dynamicSql: member.dynamicSql,
    }], dependencies);
    builder.processCalls(node.key, member.calls, context);
    if (member.dynamicSql) {
      builder.warn(`SQL dinâmico em ${member.name}: chamadas não resolvidas.`);
    }
  } else {
    builder.warn(`Expansão de ${target.owner}.${target.name} sem rotina reconhecida.`);
  }
  const graph = builder.finish();
  return {
    nodes: graph.nodes,
    edges: graph.edges,
    warnings: graph.warnings,
    truncated: graph.truncated,
    fetchedAt,
  };
}
