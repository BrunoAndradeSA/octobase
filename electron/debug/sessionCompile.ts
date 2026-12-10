/* Compilação com debug info na sessão do Program Window (PRD-004, FR-1).

   O caminho de buffer sujo usa `CREATE OR REPLACE` na sessão do editor; para o
   Probe enxergar linhas/variáveis, a sessão precisa de `PLSQL_DEBUG=TRUE` e
   `PLSQL_OPTIMIZE_LEVEL=1` durante a compilação. Os valores anteriores são
   capturados de `V$PARAMETER` e restaurados no `finally` (R5) — inclusive se o
   DDL falhar. Nada é interpolado sem validação: `plsql_debug` só aceita
   TRUE/FALSE e `plsql_optimize_level` só 0–3. */

import { DebugError } from './shared';

type SessionConn = {
  execute(
    sql: string,
    binds?: Record<string, unknown>,
    opts?: unknown,
  ): Promise<{ rows?: unknown[] } | null | undefined>;
};

type Captured = {
  plsqlDebug: 'TRUE' | 'FALSE';
  optimizeLevel: number;
};

const CAPTURE_SQL =
  `select name, value from v$parameter where name in ('plsql_debug','plsql_optimize_level')`;

/* `oracledb.OUT_FORMAT_OBJECT` (4002). Não importamos oracledb aqui para manter
   o módulo testável sem o driver nativo; o valor é constante pública do driver
   (o antigo `2` era inválido e derrubava a captura com NJS-007). */
const OUT_FORMAT_OBJECT = 4002;

function normalizeName(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function normalizeDebug(value: unknown): 'TRUE' | 'FALSE' | null {
  const upper = String(value ?? '').trim().toUpperCase();
  return upper === 'TRUE' || upper === 'FALSE' ? upper : null;
}

function normalizeLevel(value: unknown): number | null {
  const raw = String(value ?? '').trim();
  if (!/^[0-3]$/.test(raw)) return null;
  return Number(raw);
}

async function capture(conn: SessionConn): Promise<Captured> {
  let rows: any[];
  try {
    const result = await conn.execute(CAPTURE_SQL, {}, { outFormat: OUT_FORMAT_OBJECT });
    rows = (result?.rows as any[] | undefined) ?? [];
  } catch (error: any) {
    throw new DebugError(
      'E_DEBUG_SESSION_SETTINGS',
      `Não foi possível ler PLSQL_DEBUG/PLSQL_OPTIMIZE_LEVEL da sessão (${String(
        error?.message ?? error,
      )}); o debug não foi iniciado.`,
    );
  }
  let plsqlDebug: 'TRUE' | 'FALSE' | null = null;
  let optimizeLevel: number | null = null;
  for (const row of rows) {
    const name = normalizeName(row?.NAME ?? row?.name);
    if (name === 'plsql_debug') plsqlDebug = normalizeDebug(row?.VALUE ?? row?.value);
    if (name === 'plsql_optimize_level') {
      optimizeLevel = normalizeLevel(row?.VALUE ?? row?.value);
    }
  }
  if (!plsqlDebug || optimizeLevel == null) {
    throw new DebugError(
      'E_DEBUG_SESSION_SETTINGS',
      'V$PARAMETER não devolveu PLSQL_DEBUG/PLSQL_OPTIMIZE_LEVEL válidos; o debug não foi iniciado.',
    );
  }
  return { plsqlDebug, optimizeLevel };
}

async function restore(conn: SessionConn, settings: Captured, log?: (line: string) => void): Promise<void> {
  try {
    await conn.execute(`alter session set plsql_debug = ${settings.plsqlDebug}`);
  } catch (error: any) {
    log?.(`[debug] falha ao restaurar PLSQL_DEBUG: ${String(error?.message ?? error)}`);
  }
  try {
    await conn.execute(
      `alter session set plsql_optimize_level = ${settings.optimizeLevel}`,
    );
  } catch (error: any) {
    log?.(
      `[debug] falha ao restaurar PLSQL_OPTIMIZE_LEVEL: ${String(error?.message ?? error)}`,
    );
  }
}

/** Executa `run` com a sessão em modo debug e restaura os dois parâmetros. */
export async function withDebugSessionSettings<T>(
  conn: SessionConn,
  run: () => Promise<T>,
  log?: (line: string) => void,
): Promise<T> {
  const settings = await capture(conn);
  let mutated = false;
  try {
    await conn.execute('alter session set plsql_debug = true');
    mutated = true;
    await conn.execute('alter session set plsql_optimize_level = 1');
    return await run();
  } finally {
    if (mutated) await restore(conn, settings, log);
  }
}
