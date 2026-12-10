/* `debug:compileForDebug` — recompila o objeto com debug info (FR-9).

   Fonte de comportamento: spec §6.2 (tabela `debug:compileForDebug`), PRD-002
   FR-9 e docs/GUIDELINES.md A DDL é por tipo porque `ALTER <TIPO>` não é
   interpolável; o caminho é o medido no POC (FR-14):

     alter procedure|function "O"."N" compile debug plsql_optimize_level = 1
     alter package   "O"."N" compile debug plsql_optimize_level = 1
     alter package   "O"."N" compile body plsql_debug=true plsql_optimize_level = 1
       (`compile body debug` → ORA-00933, medido)

   Diferente do CREATE OR REPLACE com debug (Program Window), as cláusulas
   `COMPILE ...` valem só para a compilação daquele objeto: nenhum parâmetro de
   sessão é alterado, então não há `ALTER SESSION` nem restore no `finally`. O
   resultado confirma `PLSQL_DEBUG`/`PLSQL_OPTIMIZE_LEVEL` em
   ALL_PLSQL_OBJECT_SETTINGS (tolerante a ORA-00942 ⇒ `unknown`).

   `conn` é estrutural (`execute(sql, binds, opts)`); nada de Electron aqui. */

import oracledb from 'oracledb';
import {
  DebugError,
  isValidOracleIdentifier,
  mapOracleDebugError,
} from './shared';

export type CompileForDebugInput = {
  owner: string;
  name: string;
  type: string;
};

export type DebugCompileErrorRow = {
  line: number;
  position: number;
  text: string;
  type: string;
  sequence: number;
};

export type DebugInfo = {
  /** Valor bruto de ALL_PLSQL_OBJECT_SETTINGS.PLSQL_DEBUG (`'unknown'` sem acesso). */
  plsqlDebug: string;
  optimizeLevel: number | null;
};

export type CompileForDebugResult = {
  ok: boolean;
  executed: boolean;
  errors: DebugCompileErrorRow[];
  debugInfo: DebugInfo;
  error?: string;
  /** Código de negócio quando a falha do DDL é mapeável (FR-11). */
  code?: string;
};

/** Apenas estes tipos têm significado de debug no v1 (§7.14); trigger/type body
    ficam fora. */
const DEBUG_COMPILE_TYPES = new Set([
  'PROCEDURE',
  'FUNCTION',
  'PACKAGE',
  'PACKAGE BODY',
]);

function normalizeType(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function ddlIdentifier(value: unknown, label: string): string {
  const raw = String(value ?? '').trim();
  if (!isValidOracleIdentifier(raw)) {
    throw new DebugError(
      'E_DEBUG_WRAPPED',
      `${label} inválido: use um identificador Oracle (até 128 caracteres) antes de compilar.`,
    );
  }
  // Nome já citado é preservado; nome simples é normalizado para maiúsculas
  // como o Oracle faz com identificadores não citados (mesma regra do
  // `oracleQuotedIdent` do main).
  if (raw.startsWith('"')) return raw;
  return `"${raw.toUpperCase()}"`;
}

/** DDL de compilação com debug por tipo (medida no POC, FR-14). */
export function debugCompileDdl(type: unknown, owner: unknown, name: unknown): string {
  const t = normalizeType(type);
  if (!DEBUG_COMPILE_TYPES.has(t)) {
    throw new DebugError(
      'E_DEBUG_WRAPPED',
      `debug:compileForDebug não aceita ${t || '(vazio)'}; use PROCEDURE, FUNCTION, PACKAGE ou PACKAGE BODY.`,
    );
  }
  const o = ddlIdentifier(owner, 'owner');
  const n = ddlIdentifier(name, 'objeto');
  if (t === 'PACKAGE BODY') {
    return `alter package ${o}.${n} compile body plsql_debug=true plsql_optimize_level = 1`;
  }
  return `alter ${t.toLowerCase()} ${o}.${n} compile debug plsql_optimize_level = 1`;
}

async function readCompileErrors(
  conn: any,
  owner: string,
  name: string,
  type: string,
): Promise<{ rows: DebugCompileErrorRow[]; error: string | null }> {
  try {
    const r = await conn.execute(
      `select line, position, text, type, sequence
         from all_errors
        where owner = :owner and name = :name and type = :type
        order by sequence`,
      { owner, name, type },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const rows = ((r.rows as any[]) ?? []).map((row) => ({
      line: Number(row.LINE) || 0,
      position: Number(row.POSITION) || 0,
      text: String(row.TEXT ?? ''),
      type: String(row.TYPE ?? type),
      sequence: Number(row.SEQUENCE) || 0,
    }));
    return { rows, error: null };
  } catch (err: any) {
    return { rows: [], error: `ALL_ERRORS: ${String(err?.message ?? err)}` };
  }
}

async function readDebugInfo(conn: any, owner: string, name: string, type: string): Promise<DebugInfo> {
  try {
    const isPackage = type === 'PACKAGE';
    const r = await conn.execute(
      isPackage
        ? `select type, plsql_debug, plsql_optimize_level
             from all_plsql_object_settings
            where owner = :owner and name = :name
              and type in ('PACKAGE', 'PACKAGE BODY')`
        : `select type, plsql_debug, plsql_optimize_level
             from all_plsql_object_settings
            where owner = :owner and name = :name and type = :type`,
      isPackage ? { owner, name } : { owner, name, type },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const rows = (r.rows as any[]) ?? [];
    // No `PACKAGE` quem carrega debug info dos subprogramas é o body; a linha da
    // spec pode estar TRUE sem o corpo ter sido compilado com debug (lacuna de
    // medição — validar no smoke do PRD-007).
    const row = isPackage
      ? rows.find((item) => String(item.TYPE ?? '').toUpperCase() === 'PACKAGE BODY') ?? rows[0]
      : rows[0];
    if (!row) return { plsqlDebug: 'unknown', optimizeLevel: null };
    return {
      plsqlDebug: String(row.PLSQL_DEBUG ?? 'unknown'),
      optimizeLevel:
        row.PLSQL_OPTIMIZE_LEVEL == null ? null : Number(row.PLSQL_OPTIMIZE_LEVEL),
    };
  } catch {
    // Sem SELECT em ALL_PLSQL_OBJECT_SETTINGS o debug segue; o pré-voo já
    // classifica como `unknown` (R1).
    return { plsqlDebug: 'unknown', optimizeLevel: null };
  }
}

/** Nome para lookup no dicionário: nome citado é preservado sem aspas; nome
    simples vira maiúsculas (como o Oracle resolve identificadores não citados). */
function dictionaryName(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/""/g, '"');
  }
  return raw.toUpperCase();
}

export async function compileForDebug(
  conn: any,
  input: CompileForDebugInput,
): Promise<CompileForDebugResult> {
  const type = normalizeType(input?.type);
  const ddl = debugCompileDdl(type, input?.owner, input?.name);
  const owner = dictionaryName(input.owner);
  const name = dictionaryName(input.name);

  let executeError: any = null;
  try {
    await conn.execute(ddl);
  } catch (err: any) {
    executeError = err;
  }
  // ORA-24344 = "success with compilation error": o DDL rodou e ALL_ERRORS tem
  // as mensagens reais (mesma semântica do oracle:objectCompile).
  const executed = !executeError || Number(executeError?.errorNum) === 24344;

  const [errorsRead, debugInfo] = await Promise.all([
    readCompileErrors(conn, owner, name, type),
    readDebugInfo(conn, owner, name, type),
  ]);

  const parts = [
    executeError ? String(executeError?.message ?? executeError) : null,
    errorsRead.error,
  ].filter(Boolean) as string[];
  const mapped = executeError ? mapOracleDebugError(executeError) : null;

  const result: CompileForDebugResult = {
    ok: !executeError && !errorsRead.error && errorsRead.rows.length === 0,
    executed,
    errors: errorsRead.rows,
    debugInfo,
  };
  if (parts.length) result.error = parts.join(' · ');
  if (mapped && !executed) result.code = mapped.code;
  return result;
}

/* ---------------------------------------------------------------------------
   Dependências do alvo (PRD-007): Step Into só entra em unit compilada com
   debug info. O Start compila o alvo; sem compilar as dependências diretas do
   mesmo schema, o Probe devolve `reason_line` na linha seguinte e o Step Into
   “não faz nada”. O docs/GUIDELINES.md descreve debug info automática/Add debug
   information; aqui ela é aplicada às dependências do alvo, com escopo e teto.
   --------------------------------------------------------------------------- */

export type DebugDependency = {
  owner: string;
  name: string;
  type: string;
};

export type DependencyCompileFailure = {
  dependency: DebugDependency;
  message: string;
  code?: string;
};

export type DependencyCompileResult = {
  ok: boolean;
  dependencies: DebugDependency[];
  compiled: DebugDependency[];
  skipped: DebugDependency[];
  failed: DependencyCompileFailure[];
};

const DEBUG_DEPENDENCY_TYPES = new Set([
  'PROCEDURE',
  'FUNCTION',
  'PACKAGE',
  'PACKAGE BODY',
]);

function dependencyKey(dep: DebugDependency): string {
  return `${dep.owner}.${dep.name}.${dep.type}`;
}

async function readDependencyRows(
  conn: any,
  owner: string,
  name: string,
): Promise<DebugDependency[]> {
  const result = await conn.execute(
    `select referenced_owner, referenced_name, referenced_type
       from all_dependencies
      where owner = :owner and name = :name
        and referenced_owner = :owner
        and referenced_type in ('PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY')
      order by referenced_name, referenced_type`,
    { owner, name },
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  return ((result?.rows as any[]) ?? [])
    .map((row) => ({
      owner: dictionaryName(row.REFERENCED_OWNER),
      name: dictionaryName(row.REFERENCED_NAME),
      type: normalizeType(row.REFERENCED_TYPE),
    }))
    .filter((dep) => dep.owner && dep.name && DEBUG_DEPENDENCY_TYPES.has(dep.type));
}

async function packageBodyExists(conn: any, owner: string, name: string): Promise<boolean> {
  try {
    const result = await conn.execute(
      `select 1 as found
         from all_objects
        where owner = :owner and object_name = :name
          and object_type = 'PACKAGE BODY'`,
      { owner, name },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return ((result?.rows as any[]) ?? []).length > 0;
  } catch {
    /* ALL_OBJECTS indisponível: tenta compilar o corpo; se não existir, o
       compileForDebug devolve o erro e ele é registrado como falha. */
    return true;
  }
}

/** Dependências compiláveis do alvo, no mesmo schema, em BFS com teto.
    `PACKAGE` vira `PACKAGE BODY` (é o corpo que carrega o código depurável);
    `SYS`/outro owner e o próprio alvo ficam fora. */
export async function findDebugDependencies(
  conn: any,
  input: CompileForDebugInput,
  options: { maxDepth?: number; maxObjects?: number } = {},
): Promise<DebugDependency[]> {
  const targetOwner = dictionaryName(input?.owner);
  const targetName = dictionaryName(input?.name);
  const maxDepth = Math.max(0, Number(options.maxDepth ?? 2));
  const maxObjects = Math.max(0, Number(options.maxObjects ?? 20));
  const queue: { owner: string; name: string; depth: number }[] = [
    { owner: targetOwner, name: targetName, depth: 0 },
  ];
  const seen = new Set<string>();
  const found: DebugDependency[] = [];

  while (queue.length && found.length < maxObjects) {
    const current = queue.shift()!;
    if (current.depth >= maxDepth) continue;
    let rows: DebugDependency[];
    try {
      rows = await readDependencyRows(conn, current.owner, current.name);
    } catch {
      /* Dicionário negado: o Start segue sem compilar dependências. */
      continue;
    }
    for (const row of rows) {
      if (row.owner !== targetOwner) continue;
      if (row.owner === targetOwner && row.name === targetName) continue;
      let dep = row;
      if (dep.type === 'PACKAGE') {
        if (!(await packageBodyExists(conn, dep.owner, dep.name))) continue;
        dep = { ...dep, type: 'PACKAGE BODY' };
      }
      const key = dependencyKey(dep);
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(dep);
      queue.push({ owner: dep.owner, name: dep.name, depth: current.depth + 1 });
      if (found.length >= maxObjects) break;
    }
  }
  return found;
}

async function readDependencySettings(
  conn: any,
  dep: DebugDependency,
): Promise<{ known: boolean; debug: boolean; optimize: number | null }> {
  try {
    const result = await conn.execute(
      `select plsql_debug, plsql_optimize_level
         from all_plsql_object_settings
        where owner = :owner and name = :name and type = :type`,
      { owner: dep.owner, name: dep.name, type: dep.type },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = ((result?.rows as any[]) ?? [])[0];
    if (!row) return { known: false, debug: false, optimize: null };
    return {
      known: true,
      debug: String(row.PLSQL_DEBUG ?? '').toUpperCase() === 'TRUE',
      optimize:
        row.PLSQL_OPTIMIZE_LEVEL == null ? null : Number(row.PLSQL_OPTIMIZE_LEVEL),
    };
  } catch {
    return { known: false, debug: false, optimize: null };
  }
}

/** Compila com debug info as dependências do alvo que ainda não estão em
    `PLSQL_DEBUG=TRUE`/`PLSQL_OPTIMIZE_LEVEL=1`. Best-effort: falha de uma
    dependência não impede as demais nem o Start; o chamador decide avisar. */
export async function compileDependenciesForDebug(
  conn: any,
  input: CompileForDebugInput,
  options: { maxDepth?: number; maxObjects?: number } = {},
): Promise<DependencyCompileResult> {
  const dependencies = await findDebugDependencies(conn, input, options);
  const compiled: DebugDependency[] = [];
  const skipped: DebugDependency[] = [];
  const failed: DependencyCompileFailure[] = [];

  for (const dependency of dependencies) {
    const settings = await readDependencySettings(conn, dependency);
    if (settings.known && settings.debug && settings.optimize === 1) {
      skipped.push(dependency);
      continue;
    }
    let result: CompileForDebugResult;
    try {
      result = await compileForDebug(conn, dependency);
    } catch (error: any) {
      failed.push({
        dependency,
        message: String(error?.message ?? error),
      });
      continue;
    }
    const debugValue = String(result.debugInfo?.plsqlDebug ?? '').toUpperCase();
    const optimize = result.debugInfo?.optimizeLevel;
    const verified =
      debugValue === 'UNKNOWN' ||
      (debugValue === 'TRUE' && (optimize == null || Number(optimize) === 1));
    if (result.ok && verified) {
      compiled.push(dependency);
      continue;
    }
    const message =
      result.error ??
      result.errors?.[0]?.text ??
      `PLSQL_DEBUG=${debugValue || 'unknown'}, PLSQL_OPTIMIZE_LEVEL=${optimize ?? 'unknown'}`;
    failed.push({
      dependency,
      message,
      ...(result.code ? { code: result.code } : {}),
    });
  }

  return {
    ok: failed.length === 0,
    dependencies,
    compiled,
    skipped,
    failed,
  };
}
