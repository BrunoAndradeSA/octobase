/* Objetos inválidos do schema do usuário (decisão local §2.6).
   A listagem roda na sessão da aba (SELECT não commita): USER_OBJECTS sempre
   reflete o usuário conectado, mesmo após ALTER SESSION SET CURRENT_SCHEMA.
   O "compilado por" é best-effort em DBA_AUDIT_TRAIL — o dicionário padrão não
   guarda o OSUSER de quem compilou. A compilação (individual ou todos) roda em
   sessão transitória no IPC; aqui ficam consultas, merge puro e as passadas de
   ALTER <tipo> ... COMPILE. */

import oracledb from 'oracledb';
import { buildCompileDdl } from './compileDdl';
import { oracleMessage } from './sessionErrors';
import type {
  InvalidCompileErrorRow,
  InvalidCompileFailure,
  InvalidObject,
} from './invalidTypes';

export const INVALID_OBJECTS_QUERY = `
  select object_name, object_type,
         to_char(last_ddl_time, 'YYYY-MM-DD HH24:MI:SS') as last_ddl_time
    from user_objects
   where status = 'INVALID'
   order by object_type, object_name`;

export const INVALID_ERRORS_QUERY = `
  select name, type, line, position, text
    from user_errors
   order by name, type, sequence`;

/* Best-effort: DBA_AUDIT_TRAIL costuma exigir privilégio que o usuário da
   conexão não tem (ORA-00942). A consulta restringe aos nomes já inválidos e
   devolve o último ALTER/CREATE bem-sucedido de cada um. */
export const INVALID_COMPILED_BY_QUERY = `
  select obj_name, os_username, username
    from (
      select a.obj_name, a.os_username, a.username,
             row_number() over (
               partition by a.obj_name
               order by a.timestamp desc
             ) as rn
        from dba_audit_trail a
       where a.owner = user
         and a.obj_name in (select object_name from user_objects where status = 'INVALID')
         and (a.action_name like 'ALTER %' or a.action_name like 'CREATE %')
         and a.returncode = 0
    )
   where rn = 1`;

export const ALL_ERRORS_QUERY = `
  select line, position, text, type, sequence
    from all_errors
   where owner = :owner and name = :name and type like :type || '%'
   order by sequence`;

/** Até 3 passadas reconsultam os inválidos entre elas: dependências (spec →
    body → views → procedures) e recompilações encadeadas convergem. */
export const INVALID_COMPILE_PASSES = 3;

/** Tipos que o Oracle recompila via ALTER ... COMPILE (VIEW/MVIEW incluem-se;
    SYNONYM e demais objetos inválidos são listados, mas não compilam). */
export const INVALID_COMPILABLE_TYPES = new Set([
  'PACKAGE',
  'PACKAGE BODY',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
  'VIEW',
  'MATERIALIZED VIEW',
]);

/** Ordem canônica de exibição (mesma do Explorer, com PACKAGE BODY após o spec). */
const DISPLAY_TYPE_ORDER = [
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
  'PACKAGE',
  'PACKAGE BODY',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
  'SEQUENCE',
  'INDEX',
  'LOB',
  'JOB',
];

/* Specs antes dos bodies; views depois do PL/SQL; trigger por último. As
   passadas extra cobrem dependências cruzadas. */
const COMPILE_TYPE_RANK: Record<string, number> = {
  PACKAGE: 1,
  TYPE: 2,
  'PACKAGE BODY': 3,
  'TYPE BODY': 4,
  FUNCTION: 5,
  PROCEDURE: 6,
  VIEW: 7,
  'MATERIALIZED VIEW': 8,
  TRIGGER: 9,
};

const NAME_COLLATOR = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

export function normalizeInvalidType(type: unknown): string {
  return String(type ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

export function isCompilableInvalidType(type: unknown): boolean {
  return INVALID_COMPILABLE_TYPES.has(normalizeInvalidType(type));
}

export function compileOrderRank(type: unknown): number {
  const key = normalizeInvalidType(type);
  return COMPILE_TYPE_RANK[key] ?? Number.MAX_SAFE_INTEGER;
}

function displayOrderRank(type: unknown): number {
  const index = DISPLAY_TYPE_ORDER.indexOf(normalizeInvalidType(type));
  return index < 0 ? DISPLAY_TYPE_ORDER.length : index;
}

export function mapInvalidObjectRow(
  row: Record<string, any>,
  owner: string,
): InvalidObject {
  const type = normalizeInvalidType(row?.OBJECT_TYPE);
  return {
    owner,
    name: String(row?.OBJECT_NAME ?? '').trim(),
    type,
    lastDdlTime: row?.LAST_DDL_TIME == null ? null : String(row.LAST_DDL_TIME),
    compiledBy: null,
    errorLine: null,
    errorText: null,
    compilable: isCompilableInvalidType(type),
  };
}

export type InvalidErrorRow = {
  name: string;
  type: string;
  line: number;
  position: number;
  text: string;
};

export function mapInvalidErrorRow(row: Record<string, any>): InvalidErrorRow {
  return {
    name: String(row?.NAME ?? '').trim(),
    type: normalizeInvalidType(row?.TYPE),
    line: Number(row?.LINE) || 0,
    position: Number(row?.POSITION) || 0,
    text: String(row?.TEXT ?? '').trim(),
  };
}

export type InvalidAuditRow = {
  name: string;
  osUsername: string | null;
  username: string | null;
};

export function mapInvalidAuditRow(row: Record<string, any>): InvalidAuditRow {
  return {
    name: String(row?.OBJ_NAME ?? '').trim(),
    osUsername: row?.OS_USERNAME ? String(row.OS_USERNAME) : null,
    username: row?.USERNAME ? String(row.USERNAME) : null,
  };
}

function errorKey(name: string, type: string): string {
  return `${String(name ?? '').trim().toUpperCase()}|${normalizeInvalidType(type)}`;
}

function objectKey(obj: { name: string; type: string }): string {
  return errorKey(obj.name, obj.type);
}

/** Anexa o primeiro erro de USER_ERRORS (ordem de SEQUENCE) a cada objeto.
    Views, sinônimos e MViews podem não ter linha em USER_ERRORS. */
export function attachInvalidErrors(
  objects: InvalidObject[],
  errors: InvalidErrorRow[],
): InvalidObject[] {
  const first = new Map<string, InvalidErrorRow>();
  for (const error of errors) {
    const key = errorKey(error.name, error.type);
    if (!first.has(key)) first.set(key, error);
  }
  return objects.map(obj => {
    const error = first.get(errorKey(obj.name, obj.type));
    if (!error) return obj;
    return {
      ...obj,
      errorLine: error.line > 0 ? error.line : null,
      errorText: error.text || null,
    };
  });
}

/** Anexa o OSUSER (fallback USERNAME) do último DDL registrado na auditoria.
    A auditoria só existe quando habilitada e legível; sem linha, fica null. */
export function attachInvalidCompiledBy(
  objects: InvalidObject[],
  audit: InvalidAuditRow[],
): InvalidObject[] {
  const byName = new Map<string, string>();
  for (const row of audit) {
    const who = row.osUsername || row.username;
    if (!who || !row.name) continue;
    const key = row.name.toUpperCase();
    if (!byName.has(key)) byName.set(key, who);
  }
  return objects.map(obj => {
    if (obj.compiledBy) return obj;
    return { ...obj, compiledBy: byName.get(obj.name.toUpperCase()) ?? null };
  });
}

export function sortInvalidObjects(objects: InvalidObject[]): InvalidObject[] {
  return [...objects].sort((a, b) => {
    const rankDiff = displayOrderRank(a.type) - displayOrderRank(b.type);
    if (rankDiff) return rankDiff;
    return NAME_COLLATOR.compare(a.name, b.name);
  });
}

export function mergeInvalidObjects(
  objects: InvalidObject[],
  errors: InvalidErrorRow[],
  audit: InvalidAuditRow[] = [],
): InvalidObject[] {
  return sortInvalidObjects(attachInvalidCompiledBy(attachInvalidErrors(objects, errors), audit));
}

/** Só os compiláveis, em ordem de dependência (specs → bodies → views). */
export function sortObjectsForCompile(objects: InvalidObject[]): InvalidObject[] {
  return objects
    .filter(obj => isCompilableInvalidType(obj.type))
    .sort((a, b) => {
      const rankDiff = compileOrderRank(a.type) - compileOrderRank(b.type);
      if (rankDiff) return rankDiff;
      return NAME_COLLATOR.compare(a.name, b.name);
    });
}

export function formatInvalidError(errors: InvalidCompileErrorRow[]): string | null {
  const first = errors.find(error => String(error.text ?? '').trim()) ?? errors[0];
  if (!first) return null;
  const text = String(first.text ?? '').trim();
  if (!text) return null;
  return first.line > 0 ? `linha ${first.line}: ${text}` : text;
}

export async function listInvalidObjects(
  conn: any,
  owner: string,
): Promise<InvalidObject[]> {
  const objectsResult = await conn.execute(INVALID_OBJECTS_QUERY, {}, {
    outFormat: oracledb.OUT_FORMAT_OBJECT,
  });
  const objects = ((objectsResult.rows as Record<string, any>[]) ?? []).map(row =>
    mapInvalidObjectRow(row, owner),
  );
  if (!objects.length) return [];

  const errorsResult = await conn.execute(INVALID_ERRORS_QUERY, {}, {
    outFormat: oracledb.OUT_FORMAT_OBJECT,
  });
  const errors = ((errorsResult.rows as Record<string, any>[]) ?? []).map(mapInvalidErrorRow);

  let audit: InvalidAuditRow[] = [];
  try {
    const auditResult = await conn.execute(INVALID_COMPILED_BY_QUERY, {}, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    audit = ((auditResult.rows as Record<string, any>[]) ?? []).map(mapInvalidAuditRow);
  } catch {
    /* Sem DBA_AUDIT_TRAIL (ORA-00942) ou auditoria desligada: "quem" fica vazio. */
  }

  return mergeInvalidObjects(objects, errors, audit);
}

function mapCompileErrors(rows: Record<string, any>[]): InvalidCompileErrorRow[] {
  return rows.map(row => ({
    line: Number(row?.LINE) || 0,
    position: Number(row?.POSITION) || 0,
    text: String(row?.TEXT ?? '').trim(),
    type: normalizeInvalidType(row?.TYPE),
    sequence: Number(row?.SEQUENCE) || 0,
  }));
}

export type InvalidObjectCompileOutcome = {
  ok: boolean;
  executed: boolean;
  errors: InvalidCompileErrorRow[];
  error?: string;
};

/** Compila um objeto com ALTER ... COMPILE e devolve ALL_ERRORS estruturado.
    ORA-24344 ("success with compilation error") conta como executado. */
export async function compileInvalidObject(
  conn: any,
  obj: { owner: string; name: string; type: string },
): Promise<InvalidObjectCompileOutcome> {
  const type = normalizeInvalidType(obj.type);
  if (!isCompilableInvalidType(type)) {
    return {
      ok: false,
      executed: false,
      errors: [],
      error: `Tipo de objeto não compilável: ${type || '(vazio)'}.`,
    };
  }

  let executeError: any = null;
  try {
    await conn.execute(buildCompileDdl(type, obj.owner, obj.name));
  } catch (error) {
    executeError = error;
  }
  const compileError = Number(executeError?.errorNum) === 24344;
  const executed = !executeError || compileError;

  let errors: InvalidCompileErrorRow[] = [];
  let readError: any = null;
  try {
    const result = await conn.execute(
      ALL_ERRORS_QUERY,
      { owner: obj.owner, name: obj.name, type },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    errors = mapCompileErrors((result.rows as Record<string, any>[]) ?? []);
  } catch (error) {
    readError = error;
  }

  const executionMessage = executeError && !compileError ? oracleMessage(executeError) : null;
  const compileMessage = errors.length
    ? formatInvalidError(errors)
    : compileError && executeError
      ? oracleMessage(executeError)
      : null;
  const readMessage = readError ? `ALL_ERRORS: ${oracleMessage(readError)}` : null;
  const error = executionMessage ?? compileMessage ?? readMessage ?? undefined;

  return {
    ok: !executeError && !readError && errors.length === 0,
    executed,
    errors,
    ...(error ? { error } : {}),
  };
}

export type InvalidCompileAllOutcome = {
  compiled: number;
  remaining: number;
  failures: InvalidCompileFailure[];
};

/** Recompila os inválidos compiláveis em até INVALID_COMPILE_PASSES passadas,
    reconsultando o dicionário entre elas. `compiled` conta objetos que deixaram
    de ser inválidos; `failures` só mantém falhas de objetos ainda inválidos. */
export async function compileAllInvalidObjects(
  conn: any,
  owner: string,
): Promise<InvalidCompileAllOutcome> {
  const initial = await listInvalidObjects(conn, owner);
  const initialCompilable = new Set(
    initial.filter(obj => isCompilableInvalidType(obj.type)).map(objectKey),
  );
  let current = initial;
  const failures = new Map<string, InvalidCompileFailure>();

  for (let pass = 0; pass < INVALID_COMPILE_PASSES; pass++) {
    const pending = sortObjectsForCompile(current);
    if (!pending.length) break;
    for (const obj of pending) {
      const result = await compileInvalidObject(conn, obj);
      const key = objectKey(obj);
      if (result.ok) {
        failures.delete(key);
      } else {
        failures.set(key, {
          owner: obj.owner,
          name: obj.name,
          type: obj.type,
          error: result.error ?? 'Falha ao compilar o objeto.',
        });
      }
    }
    const next = await listInvalidObjects(conn, owner);
    const nextKeys = new Set(next.map(objectKey));
    const progressed = pending.some(obj => !nextKeys.has(objectKey(obj)));
    current = next;
    if (!pending.some(obj => nextKeys.has(objectKey(obj)))) break;
    if (!progressed) break;
  }

  const finalKeys = new Set(current.map(objectKey));
  let compiled = 0;
  for (const key of initialCompilable) {
    if (!finalKeys.has(key)) compiled += 1;
  }
  return {
    compiled,
    remaining: current.length,
    failures: [...failures.values()].filter(failure =>
      finalKeys.has(errorKey(failure.name, failure.type)),
    ),
  };
}
