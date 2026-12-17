/* IPC de metadados e detalhes de objetos Oracle: tabela, diagrama ER,
   detalhes/seções sob demanda, view sections, call graph e view join graph.
   Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import { sessionOf, withSessionOp } from './oracleSessions';
import { onDictionary } from './explorerService';
import {
  indexDetails,
  indexProperties,
  jobDdl,
  jobProperties,
  objectDdl,
  objectSource,
  packageDetails,
  sectionError,
  sequenceDetails,
  tableConstraints,
  tableData,
  tableDdl,
  tableIndexes,
  tableStructure,
  viewDetails,
  viewTables,
} from './objectCatalog';
import { readSchemaDiagram } from './schemaDiagram';
import { readViewJoinGraph } from './viewJoinGraph';
import { readCallExpansion, readCallGraph } from './plsqlCallGraph';

handleIpc('oracle:tableDetails', async (_e, sessionId: string, owner: string, table: string) => {
  const session = sessionOf(sessionId);
  const o = String(owner ?? '');
  const t = String(table ?? '');
  if (!o || !t) throw new Error('Owner e tabela são obrigatórios');
  // Uma chamada por clique: as cinco seções são independentes e falham isoladas.
  const [structure, data, constraints, indexes, ddl] = await Promise.all([
    tableStructure(session, o, t),
    tableData(session, o, t),
    tableConstraints(session, o, t),
    tableIndexes(session, o, t),
    tableDdl(session, o, t),
  ]);
  return { structure, data, constraints, indexes, ddl };
});

/* Diagrama ER do schema da sessão: o renderer nunca manda owner — o main usa
   `session.schema`. Somente SELECTs de dicionário, na fila da sessão, com
   callTimeout próprio (60s) restaurado mesmo em erro. */
handleIpc('oracle:schemaDiagram', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  const owner = String(session.schema || '');
  if (!owner) return { ok: false, error: 'Sessão sem schema.' };
  return withSessionOp(session, async () => {
    const previousTimeout = session.conn.callTimeout;
    try {
      session.conn.callTimeout = 60000;
      const diagram = await readSchemaDiagram(
        async (sql, binds) => {
          const result = await session.conn.execute(sql, binds, {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
            fetchArraySize: 512,
          });
          return { rows: (result.rows as any[]) ?? [] };
        },
        owner,
        Date.now(),
      );
      return { ok: true, diagram };
    } catch (error: any) {
      return { ok: false, error: error?.message ?? String(error) };
    } finally {
      session.conn.callTimeout = previousTimeout;
    }
  });
});

/* Detalhe unificado do Explorer: o renderer manda o tipo do dicionário e
   recebe as seções daquele tipo. Table/View/Sequence/Index têm DDL canônico;
   Package abre cabeçalho e corpo juntos (Cabeçalho e Corpo). */
type ObjectDetailsKind = 'TABLE' | 'VIEW' | 'SEQUENCE' | 'INDEX' | 'PACKAGE' | 'JOB';

function objectDetailsKind(type: string): ObjectDetailsKind | null {
  const t = String(type ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (t === 'PACKAGE BODY') return 'PACKAGE';
  if (t === 'JOB' || t === 'SCHEDULER JOB') return 'JOB';
  if (t === 'TABLE' || t === 'VIEW' || t === 'SEQUENCE' || t === 'INDEX' || t === 'PACKAGE') return t;
  return null;
}

handleIpc('oracle:objectDetails', async (_e, sessionId: string, owner: string, name: string, type: string) => {
  const session = sessionOf(sessionId);
  const o = String(owner ?? '');
  const n = String(name ?? '');
  const kind = objectDetailsKind(type);
  if (!o || !n) throw new Error('Owner e nome do objeto são obrigatórios');
  if (!kind) throw new Error(`Detalhe não suportado para o tipo "${type}".`);

  if (kind === 'TABLE') {
    const [structure, data, constraints, indexes, ddl] = await Promise.all([
      tableStructure(session, o, n),
      tableData(session, o, n),
      tableConstraints(session, o, n),
      tableIndexes(session, o, n),
      tableDdl(session, o, n),
    ]);
    return { kind, structure, data, constraints, indexes, ddl };
  }
  if (kind === 'VIEW') {
    return { kind, ...(await viewDetails(session, o, n)) };
  }
  if (kind === 'SEQUENCE') {
    return { kind, ...(await sequenceDetails(session, o, n)) };
  }
  if (kind === 'INDEX') {
    return { kind, ...(await indexDetails(session, o, n)) };
  }
  if (kind === 'JOB') {
    const [properties, ddl] = await Promise.all([
      jobProperties(session, o, n),
      jobDdl(session, o, n),
    ]);
    return { kind, properties, ddl };
  }
  return { kind, ...(await packageDetails(session, o, n)) };
});

type ObjectSectionKey =
  | 'structure'
  | 'data'
  | 'constraints'
  | 'indexes'
  | 'tables'
  | 'properties'
  | 'ddl'
  | 'spec'
  | 'body';

/* Detalhe sob demanda: o clique na tabela carrega só Estrutura; Dados,
   Constraints, Índices e Script só consultam o dicionário quando a aba abre. */
handleIpc(
  'oracle:objectSection',
  async (
    _e,
    sessionId: string,
    owner: string,
    name: string,
    type: string,
    section: string,
  ) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '');
    const n = String(name ?? '');
    const kind = objectDetailsKind(type);
    const s = String(section ?? '').trim().toLowerCase() as ObjectSectionKey;
    if (!o || !n) throw new Error('Owner e nome do objeto são obrigatórios');
    if (!kind) throw new Error(`Detalhe não suportado para o tipo "${type}".`);

    /* Estrutura/constraints/índices/DDL são leituras de dicionário: usam a
       sessão de metadados (fallback: aba). "Dados" fica na aba para enxergar a
       transação corrente. */
    if (kind === 'TABLE') {
      /* A primeira aba pode usar a aba se a metadata ainda estiver abrindo;
         as demais já esperam a metadata. */
      if (s === 'structure') return onDictionary(session, true, sc => tableStructure(sc, o, n));
      if (s === 'data') return tableData(session, o, n);
      if (s === 'constraints') return onDictionary(session, false, sc => tableConstraints(sc, o, n));
      if (s === 'indexes') return onDictionary(session, false, sc => tableIndexes(sc, o, n));
      if (s === 'ddl') return onDictionary(session, false, sc => tableDdl(sc, o, n));
    }
    if (kind === 'VIEW') {
      if (s === 'structure') return onDictionary(session, true, sc => tableStructure(sc, o, n));
      if (s === 'data') return tableData(session, o, n);
      if (s === 'constraints') return onDictionary(session, false, sc => tableConstraints(sc, o, n));
      if (s === 'tables') return onDictionary(session, false, sc => viewTables(sc, o, n));
      if (s === 'ddl') return onDictionary(session, false, sc => objectDdl(sc, 'VIEW', o, n));
    }
    if (kind === 'PACKAGE') {
      if (s === 'spec') return onDictionary(session, true, sc => objectSource(sc.conn, o, n, 'PACKAGE'));
      if (s === 'body') return onDictionary(session, false, sc => objectSource(sc.conn, o, n, 'PACKAGE BODY'));
    }
    if (kind === 'INDEX') {
      if (s === 'properties') return onDictionary(session, true, sc => indexProperties(sc, o, n));
      if (s === 'ddl') return onDictionary(session, false, sc => objectDdl(sc, 'INDEX', o, n));
    }
    if (kind === 'JOB') {
      if (s === 'properties') return onDictionary(session, true, sc => jobProperties(sc, o, n));
      if (s === 'ddl') return onDictionary(session, false, sc => jobDdl(sc, o, n));
    }
    throw new Error(`Seção "${section}" não suportada para ${kind}.`);
  },
);

/** Adaptador do executor do Modelo para a conexão do dicionário. */
function viewJoinRunQuery(conn: any) {
  return async (sql: string, binds: Record<string, string>) => {
    const result = await conn.execute(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    return { rows: (result.rows as any[]) ?? [] };
  };
}

/* Pré-carga de VIEW: Constraints, Tabelas e Script num lote. O Modelo tem
   chamada própria (oracle:viewJoinGraph) para não esperar a expansão recursiva
   de Tabelas nem o DBMS_METADATA. Cada seção falha isolada. */
handleIpc(
  'oracle:viewSections',
  async (_e, sessionId: string, owner: string, name: string) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '');
    const n = String(name ?? '');
    if (!o || !n) throw new Error('Owner e nome da view são obrigatórios');

    const errorSection = (error: unknown) => ({
      columns: [] as string[],
      rows: [] as any[],
      error: sectionError(error),
    });
    const errorDdl = (error: unknown) => ({
      text: '',
      error: sectionError(error),
    });

    const [constraints, tables, ddl] = await Promise.all([
      onDictionary(session, false, sc => tableConstraints(sc, o, n)).catch(errorSection),
      onDictionary(session, false, sc => viewTables(sc, o, n)).catch(errorSection),
      onDictionary(session, false, sc => objectDdl(sc, 'VIEW', o, n)).catch(errorDdl),
    ]);
    return { constraints, tables, ddl };
  },
);

function callObjectType(type: string): 'PACKAGE' | 'PROCEDURE' | 'FUNCTION' | null {
  const normalized = String(type ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (normalized === 'PACKAGE' || normalized === 'PACKAGE BODY') return 'PACKAGE';
  if (normalized === 'PROCEDURE') return 'PROCEDURE';
  if (normalized === 'FUNCTION') return 'FUNCTION';
  return null;
}

/* Call graph de package/procedure/function. Primeiro nível automático; as
   expansões são chamadas por nó. Somente ALL_SOURCE/ALL_DEPENDENCIES. */
handleIpc(
  'oracle:callGraph',
  async (_e, sessionId: string, owner: string, name: string, type: string) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '') || session.schema;
    const n = String(name ?? '');
    const kind = callObjectType(type);
    if (!o || !n || !kind) {
      return { ok: false, error: 'Owner, nome e tipo PL/SQL são obrigatórios' };
    }
    try {
      return await onDictionary(session, false, sc =>
        readCallGraph(viewJoinRunQuery(sc.conn), o, n, kind, Date.now()),
      );
    } catch (error) {
      return { ok: false, error: sectionError(error) };
    }
  },
);

handleIpc(
  'oracle:callExpand',
  async (
    _e,
    sessionId: string,
    target: {
      owner?: string;
      packageName?: string | null;
      name?: string;
      kind?: string;
    },
  ) => {
    const session = sessionOf(sessionId);
    const owner = String(target?.owner ?? '') || session.schema;
    const packageName = target?.packageName == null
      ? null
      : String(target.packageName);
    const name = String(target?.name ?? '');
    const kind = String(target?.kind ?? '').toUpperCase();
    if (!owner || !name || !['PACKAGE', 'PROCEDURE', 'FUNCTION', 'ROUTINE'].includes(kind)) {
      return { ok: false, error: 'Alvo de expansão inválido' };
    }
    try {
      return await onDictionary(session, false, sc =>
        readCallExpansion(
          viewJoinRunQuery(sc.conn),
          { owner, packageName, name, kind: kind as any },
          Date.now(),
          session.id,
        ),
      );
    } catch (error) {
      return { ok: false, error: sectionError(error) };
    }
  },
);

/* Grafo de joins da view (aba Modelo e popup de views referenciadas). Somente
   SELECTs em ALL_VIEWS/ALL_DEPENDENCIES/ALL_MVIEWS; a view nunca é executada. */
handleIpc(
  'oracle:viewJoinGraph',
  async (_e, sessionId: string, owner: string, name: string) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '') || session.schema;
    const n = String(name ?? '');
    if (!o || !n) {
      return { ok: false, error: 'Owner e nome da view são obrigatórios' };
    }
    try {
      return await onDictionary(session, false, sc =>
        readViewJoinGraph(viewJoinRunQuery(sc.conn), o, n, Date.now()),
      );
    } catch (error) {
      return { ok: false, error: sectionError(error) };
    }
  },
);
