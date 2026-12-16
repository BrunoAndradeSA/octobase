/* IPC do Code Assistant: nomes do schema, colunas de tabela/view, membros de
   package, fonte e erros de compilação. Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import { sessionOf, type OracleSession } from './oracleSessions';
import { objectSource, sessionSchema } from './objectCatalog';
import { catalogColumnType } from './catalogType';
import {
  parsePackageSpec,
  type PackageMember,
  type PackageParameter,
} from './packageMembers';
import { packageArgumentType, packageMode } from './debug/shared';
import type { EditInfo } from './editTypes';

handleIpc('oracle:completionObjects', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  const types = `('TABLE','VIEW','PACKAGE','PROCEDURE','FUNCTION','TRIGGER','TYPE','TYPE BODY')`;
  const sql = `
    select object_name, object_type, owner as object_owner, 1 as self_flag
      from sys.all_objects
     where owner = :schema
       and object_type in ${types}
     union
    select s.synonym_name as object_name, o.object_type,
           s.table_owner as object_owner, 0 as self_flag
      from all_synonyms s
      join sys.all_objects o
        on o.owner = s.table_owner
       and o.object_name = s.table_name
     where s.owner in ('PUBLIC', :schema)
       and s.db_link is null
       and o.object_type in ${types}
     order by 1`;
  const r = await session.conn.execute(
    sql,
    { schema: sessionSchema(session) },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  return (r.rows as any[]).map(row => ({
    name: String(row[0] ?? ''),
    type: String(row[1] ?? '').toUpperCase(),
    owner: String(row[2] ?? ''),
    self: Number(row[3] ?? 0) > 0,
  }));
});

// Code Assistant — camada 3: colunas de uma table/view depois
// do alias. A ordem/tooltip é decisão local (docs/GUIDELINES.md).
// Nome sem owner resolve como o Oracle: schema corrente, sinônimo privado e,
// por último, sinônimo público. Sinônimo remoto fica fora, como na consulta de nomes.
export async function resolveTableTarget(
  session: OracleSession,
  name: string,
  schema: string = sessionSchema(session),
): Promise<{ owner: string; table: string; type: string } | null> {
  const r = await session.conn.execute(
    `select owner, object_name, object_type
       from (
         select owner, object_name, object_type
           from (
             select o.owner, o.object_name, o.object_type, 1 as prio
               from all_objects o
              where o.owner = :schema
                and o.object_name = :name
                and o.object_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
             union all
             select o.owner, o.object_name, o.object_type,
                    case when s.owner = :schema then 2 else 3 end as prio
               from all_synonyms s
               join all_objects o
                 on o.owner = s.table_owner
                and o.object_name = s.table_name
              where s.owner in ('PUBLIC', :schema)
                and s.synonym_name = :name
                and s.db_link is null
                and o.object_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
           )
          order by prio
       )
      where rownum = 1`,
    { schema, name },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  const row = (r.rows as any[])?.[0];
  return row
    ? {
        owner: String(row[0]),
        table: String(row[1]),
        type: String(row[2] ?? ''),
      }
    : null;
}

/** Alvo do plano de edição: nome qualificado vem do dicionário; nome simples
    passa pela resolução do CURRENT_SCHEMA → sinônimo privado → público. */
export async function resolveEditTarget(
  session: OracleSession,
  table: { owner?: string; table: string },
  schema: string,
): Promise<{ owner: string; table: string; type: string } | null> {
  if (table.owner) {
    try {
      const r = await session.conn.execute(
        `select object_type
           from all_objects
          where owner = :owner
            and object_name = :table
            and object_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')`,
        { owner: table.owner, table: table.table },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      const type = (r.rows as any[])?.[0]?.OBJECT_TYPE;
      return type
        ? { owner: table.owner, table: table.table, type: String(type) }
        : null;
    } catch {
      return null;
    }
  }
  try {
    const resolved = await resolveTableTarget(session, table.table, schema);
    return resolved ? { owner: resolved.owner, table: resolved.table, type: resolved.type } : null;
  } catch {
    return null;
  }
}

export function readOnlyEditInfo(reason: string, table = ''): EditInfo {
  return {
    id: '',
    editable: false,
    reason,
    table,
    source: 'for-update',
    columns: {},
  };
}

export function editTargetLabel(
  shape: { owner?: string; table: string },
  target: { owner: string; table: string },
): string {
  const base = `${target.owner}.${target.table}`;
  const literal = shape.owner ? `${shape.owner}.${shape.table}` : shape.table;
  return literal.toUpperCase() === base.toUpperCase()
    ? base
    : `${literal} → ${base}`;
}

handleIpc('oracle:completionColumns', async (_e, sessionId: string, owner: string, table: string) => {
  const session = sessionOf(sessionId);
  const name = String(table ?? '');
  if (!name) return [];

  let target: { owner: string; table: string };
  const ownerName = String(owner ?? '');
  if (ownerName) {
    target = { owner: ownerName, table: name };
  } else {
    const resolved = await resolveTableTarget(session, name);
    if (!resolved) return [];
    target = resolved;
  }

  const r = await session.conn.execute(
    `select c.column_name, c.data_type, c.data_length, c.char_length,
            c.data_precision, c.data_scale, c.nullable, cc.comments
       from all_tab_columns c
       left join all_col_comments cc
         on cc.owner = c.owner
        and cc.table_name = c.table_name
        and cc.column_name = c.column_name
      where c.owner = :o and c.table_name = :t
      order by c.column_id`,
    { o: target.owner, t: target.table },
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  return ((r.rows as any[]) ?? []).map(row => ({
    name: String(row.COLUMN_NAME ?? ''),
    type: catalogColumnType(row),
    nullable: row.NULLABLE === 'Y',
    comment: row.COMMENTS == null ? null : String(row.COMMENTS),
  }));
});

// Code Assistant — camada 4: membros de package depois de
// `package.`. O provider completa procedures, functions, types, variables,
// constants e exceptions. ALL_PROCEDURES/ALL_ARGUMENTS dão os subprogramas e as
// assinaturas exatas (incluindo overloads); o spec em ALL_SOURCE completa os
// demais membros, que não existem no dicionário de argumentos. O parser fica em
// packageMembers.ts para não misturar SQL/transporte com classificação de fonte.
export async function resolvePackageTarget(
  session: OracleSession,
  owner: string,
  name: string,
): Promise<{ owner: string; packageName: string } | null> {
  if (!name) return null;
  if (owner) {
    const r = await session.conn.execute(
      `select owner, object_name
         from all_objects
        where owner = :o and object_name = :n and object_type = 'PACKAGE'`,
      { o: owner, n: name },
      { outFormat: oracledb.OUT_FORMAT_ARRAY },
    );
    const row = (r.rows as any[])?.[0];
    return row ? { owner: String(row[0]), packageName: String(row[1]) } : null;
  }

  const r = await session.conn.execute(
    `select owner, object_name
       from (
         select owner, object_name
           from (
             select o.owner, o.object_name, 1 as prio
               from all_objects o
              where o.owner = :schema
                and o.object_name = :name
                and o.object_type = 'PACKAGE'
             union all
             select o.owner, o.object_name,
                    case when s.owner = :schema then 2 else 3 end as prio
               from all_synonyms s
               join all_objects o
                 on o.owner = s.table_owner
                and o.object_name = s.table_name
              where s.owner in ('PUBLIC', :schema)
                and s.synonym_name = :name
                and s.db_link is null
                and o.object_type = 'PACKAGE'
           )
          order by prio
       )
      where rownum = 1`,
    { schema: sessionSchema(session), name },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  const row = (r.rows as any[])?.[0];
  return row ? { owner: String(row[0]), packageName: String(row[1]) } : null;
}

export function packageSignature(
  name: string,
  kind: 'PROCEDURE' | 'FUNCTION',
  parameters: PackageParameter[],
  returnType?: string,
): string {
  const args = parameters.length
    ? `(${parameters.map(p => `${p.name} ${p.mode} ${p.type}`).join(', ')})`
    : '';
  return `${kind} ${name}${args}${kind === 'FUNCTION' && returnType ? ` RETURN ${returnType}` : ''}`;
}

handleIpc('oracle:completionPackageMembers', async (_e, sessionId: string, owner: string, name: string) => {
  const session = sessionOf(sessionId);
  const requestedOwner = String(owner ?? '');
  const requestedName = String(name ?? '');
  if (!requestedName) return [];

  let target: { owner: string; packageName: string } | null = null;
  try {
    target = await resolvePackageTarget(session, requestedOwner, requestedName);
  } catch {
    // Sem package resolvido não há lista; o provider apenas omite o popup.
    return [];
  }
  if (!target) return [];

  /* As três consultas são independentes. Uma falha de privilégio em ALL_SOURCE,
     por exemplo, não pode apagar os subprogramas que ALL_PROCEDURES fornece. */
  const [proceduresResult, argumentsResult, sourceResult] = await Promise.all([
    session.conn
      .execute(
        `select procedure_name, subprogram_id, overload
           from all_procedures
          where owner = :o and object_name = :p
            and procedure_name is not null
          order by procedure_name, overload nulls first, subprogram_id`,
        { o: target.owner, p: target.packageName },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      )
      .catch(() => null),
    session.conn
      .execute(
        `select object_name, subprogram_id, position, argument_name,
                data_type, pls_type, type_owner, type_name, type_subname,
                char_length, data_precision, data_scale, in_out, overload
           from all_arguments
          where owner = :o and package_name = :p and data_level = 0
          order by subprogram_id, position`,
        { o: target.owner, p: target.packageName },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      )
      .catch(() => null),
    session.conn
      .execute(
        `select text
           from all_source
          where owner = :o and name = :p and type = 'PACKAGE'
          order by line`,
        { o: target.owner, p: target.packageName },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      )
      .catch(() => null),
  ]);

  const parsed = parsePackageSpec(
    ((sourceResult?.rows as any[]) ?? [])
      .map(row => String(row.TEXT ?? ''))
      .join(''),
  );

  const argsBySubprogram = new Map<string, any[]>();
  const argsByName = new Map<string, any[]>();
  for (const row of ((argumentsResult?.rows as any[]) ?? [])) {
    if (row.SUBPROGRAM_ID != null) {
      const key = `id:${row.SUBPROGRAM_ID}`;
      const list = argsBySubprogram.get(key);
      if (list) list.push(row);
      else argsBySubprogram.set(key, [row]);
    }
    const nameKey = `${String(row.OBJECT_NAME ?? '')}|${row.OVERLOAD ?? ''}`;
    const nameList = argsByName.get(nameKey);
    if (nameList) nameList.push(row);
    else argsByName.set(nameKey, [row]);
  }

  const parsedKindByKey = new Map(parsed.subprograms.map(s => [s.key, s.kind]));
  const members: PackageMember[] = [];
  const subprogramNames = new Set<string>();

  const procedureRows = (proceduresResult?.rows as any[]) ?? [];
  for (const row of procedureRows) {
    const procedureName = String(row.PROCEDURE_NAME ?? '');
    if (!procedureName) continue;
    const subKey = row.SUBPROGRAM_ID != null
      ? `id:${row.SUBPROGRAM_ID}`
      : `name:${procedureName}|${row.OVERLOAD ?? ''}`;
    let args = argsBySubprogram.get(subKey);
    if (!args) args = argsByName.get(`${procedureName}|${row.OVERLOAD ?? ''}`) ?? [];
    args = [...args].sort((a, b) => Number(a.POSITION) - Number(b.POSITION));

    const returnRow = args.find(a => Number(a.POSITION) === 0 && a.ARGUMENT_NAME == null);
    const parameterRows = args.filter(a => Number(a.POSITION) > 0 && a.ARGUMENT_NAME != null);
    const parameters: PackageParameter[] = parameterRows.map(a => ({
      name: String(a.ARGUMENT_NAME),
      type: packageArgumentType(a, target.owner),
      mode: packageMode(a.IN_OUT),
      position: Number(a.POSITION) || 0,
    }));
    const kind: 'PROCEDURE' | 'FUNCTION' = returnRow
      ? 'FUNCTION'
      : parsedKindByKey.get(procedureName) ?? 'PROCEDURE';
    const returnType = returnRow ? packageArgumentType(returnRow, target.owner) : undefined;
    const signature = packageSignature(procedureName, kind, parameters, returnType);

    members.push({
      name: procedureName,
      kind,
      signature,
      parameters,
      returnType,
      overload: row.OVERLOAD == null ? null : String(row.OVERLOAD),
    });
    subprogramNames.add(procedureName);
  }

  /* Se ALL_PROCEDURES não estiver disponível, o spec ainda permite listar os
     subprogramas (sem parâmetros detalhados). A assinatura vem da fonte. */
  if (!members.length) {
    for (const sub of parsed.subprograms) {
      if (subprogramNames.has(sub.name)) continue;
      members.push({
        name: sub.name,
        kind: sub.kind,
        signature: sub.signature,
        detail: sub.signature,
        parameters: [],
        overload: null,
      });
      subprogramNames.add(sub.name);
    }
  }

  for (const declaration of parsed.declarations) {
    if (subprogramNames.has(declaration.name)) continue;
    members.push({
      name: declaration.name,
      kind: declaration.kind,
      signature: declaration.signature,
      detail: declaration.detail,
      parameters: [],
      overload: null,
    });
  }

  members.sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (byName) return byName;
    const byKind = a.kind.localeCompare(b.kind);
    if (byKind) return byKind;
    return String(a.overload ?? '').localeCompare(String(b.overload ?? ''));
  });
  return members;
});

handleIpc('oracle:source', async (_e, sessionId: string, owner: string, name: string, type: string) => {
  // Consulta: 'select text from sys.all_source'
  return objectSource(sessionOf(sessionId).conn, owner, name, type);
});

handleIpc('oracle:errors', async (_e, sessionId: string, owner: string, name: string, type?: string) => {
  // Reports/PL SQL/Compilation errors.rep. O tipo é opcional para manter a
  // consulta por nome; package usa PACKAGE/PACKAGE BODY para separar as listas.
  const session = sessionOf(sessionId);
  const t = normalizeCompileType(type);
  const sql = `select line, position, text, type, sequence
                 from all_errors
                where owner=:o and name=:n${t ? " and type like :t || '%'" : ''}
                order by sequence`;
  /* Nomes citados são case-sensitive; não upperquear aqui. */
  const binds: Record<string, string> = { o: owner.trim(), n: name.trim() };
  if (t) binds.t = t;
  const r = await session.conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
  return r.rows;
});

export function normalizeCompileType(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}
