/* Preflight do debugger (R1 / FR-13).

   Fonte: spec §6.2 (`debug:preflight`) e §6.5 R1. Verifica:
   1. Probe (SYS.DBMS_DEBUG) presente — ausência ⇒ E_DEBUG_PROBE_MISSING;
   2. privilégio DEBUG CONNECT SESSION via SESSION_PRIVS; se não aparecer,
      USER_SYS_PRIVS serve de diagnóstico e a confirmação é uma chamada real a
      INITIALIZE (ORA-01031 ⇒ E_DEBUG_NO_PRIV com o GRANT);
   3. ALL_PLSQL_OBJECT_SETTINGS para PLSQL_DEBUG/PLSQL_OPTIMIZE_LEVEL
      (ORA-00942 tolerado ⇒ unknown).

   Não exige DEBUG ANY PROCEDURE no v1 (P3). Nenhum valor é interpolado. */

import oracledb from 'oracledb';
import { DebugClient, type DebugConnection, type DebugVersion } from './debugClient';
import { canCompileObject } from './params';
import type { ArgumentRow } from './shared';

export type PreflightConnection = DebugConnection & {
  execute(
    sql: string,
    binds?: Record<string, unknown>,
    opts?: unknown,
  ): Promise<{ rows?: unknown[] } | null | undefined>;
};

export type PreflightInput = {
  owner: string;
  name: string;
  type: string;
};

export type PreflightDebugInfo = 'yes' | 'no' | 'unknown';

export type PreflightResult = {
  ok: boolean;
  canCompile: boolean;
  debugInfo: PreflightDebugInfo;
  optimizeLevel: number | null;
  probe: DebugVersion | null;
  message?: string;
  code?: string;
};

const OBJECT_OPTS = { outFormat: oracledb.OUT_FORMAT_OBJECT };
const PROBE_MISSING_NUMBERS = new Set([904, 942, 4043, 6550, 6553]);

function errorNumber(err: unknown): number | null {
  const num = (err as { errorNum?: unknown } | null)?.errorNum;
  return num == null ? null : Number(num);
}

function errorMessage(err: unknown): string {
  const message = (err as { message?: unknown } | null)?.message;
  return message == null ? String(err) : String(message);
}

function isProbeMissing(err: unknown): boolean {
  const num = errorNumber(err);
  if (num != null && PROBE_MISSING_NUMBERS.has(num)) return true;
  return /PLS-00201|ORA-06550|ORA-04063|DBMS_DEBUG/i.test(errorMessage(err));
}

async function hasSessionPrivilege(conn: PreflightConnection): Promise<boolean> {
  try {
    const result = await conn.execute(
      `select privilege from session_privs where privilege = 'DEBUG CONNECT SESSION'`,
      {},
      OBJECT_OPTS,
    );
    return ((result?.rows as ArgumentRow[] | undefined) ?? []).length > 0;
  } catch {
    // Sem acesso à view, a confirmação cai no INITIALIZE.
    return false;
  }
}

async function userSysPrivileges(conn: PreflightConnection): Promise<string[]> {
  try {
    const result = await conn.execute(
      `select privilege from user_sys_privs
        where privilege in ('DEBUG CONNECT SESSION', 'DEBUG ANY PROCEDURE')`,
      {},
      OBJECT_OPTS,
    );
    return ((result?.rows as ArgumentRow[] | undefined) ?? []).map((row) =>
      String(row.PRIVILEGE ?? ''),
    );
  } catch {
    return [];
  }
}

async function debugInfoOf(
  conn: PreflightConnection,
  owner: string,
  name: string,
  type: string,
): Promise<{ debugInfo: PreflightDebugInfo; optimizeLevel: number | null }> {
  try {
    const isPackage = type === 'PACKAGE';
    const result = await conn.execute(
      isPackage
        ? `select type, plsql_debug, plsql_optimize_level
             from all_plsql_object_settings
            where owner = :owner and name = :name
              and type in ('PACKAGE', 'PACKAGE BODY')`
        : `select type, plsql_debug, plsql_optimize_level
             from all_plsql_object_settings
            where owner = :owner and name = :name and type = :type`,
      isPackage ? { owner, name } : { owner, name, type },
      OBJECT_OPTS,
    );
    const rows = (result?.rows as ArgumentRow[] | undefined) ?? [];
    /* O debug dos subprogramas vem do body; a spec pode estar TRUE sem o
       corpo ter debug info (mesma precedência do compileForDebug). */
    const row = isPackage
      ? rows.find((item) => String(item.TYPE ?? '').toUpperCase() === 'PACKAGE BODY') ??
        rows[0]
      : rows[0];
    if (!row) return { debugInfo: 'unknown', optimizeLevel: null };
    const raw = String(row.PLSQL_DEBUG ?? '').trim().toUpperCase();
    const debugInfo: PreflightDebugInfo =
      raw === 'TRUE' || raw === 'YES' || raw === '1'
        ? 'yes'
        : raw === 'FALSE' || raw === 'NO' || raw === '0'
          ? 'no'
          : 'unknown';
    const optimizeLevel =
      row.PLSQL_OPTIMIZE_LEVEL == null ? null : Number(row.PLSQL_OPTIMIZE_LEVEL);
    return { debugInfo, optimizeLevel };
  } catch {
    // ORA-00942 (e qualquer falha de dicionário) ⇒ unknown, sem bloquear.
    return { debugInfo: 'unknown', optimizeLevel: null };
  }
}

export async function preflight(
  conn: PreflightConnection,
  input: PreflightInput,
): Promise<PreflightResult> {
  const owner = String(input.owner ?? '');
  const name = String(input.name ?? '');
  const type = String(input.type ?? '').trim().toUpperCase().replace(/_/g, ' ');
  const canCompile = canCompileObject(type);
  const client = new DebugClient(conn);

  let probe: DebugVersion;
  try {
    probe = await client.probeVersion();
  } catch (err) {
    if (!isProbeMissing(err)) throw err;
    return {
      ok: false,
      canCompile,
      debugInfo: 'unknown',
      optimizeLevel: null,
      probe: null,
      code: 'E_DEBUG_PROBE_MISSING',
      message:
        'DBMS_DEBUG (Probe) não encontrado no servidor. Execute @pbload ou verifique a instalação do pacote SYS.DBMS_DEBUG.',
    };
  }

  let authorized = await hasSessionPrivilege(conn);
  if (!authorized) {
    // Diagnóstico apenas: DEBUG ANY PROCEDURE não substitui o privilégio
    // habilitado exigido pelo INITIALIZE no v1.
    await userSysPrivileges(conn);
    try {
      await client.initialize();
      await client.debugOff().catch(() => undefined);
      authorized = true;
    } catch (err) {
      if (errorNumber(err) === 1031) {
        return {
          ok: false,
          canCompile,
          debugInfo: 'unknown',
          optimizeLevel: null,
          probe,
          code: 'E_DEBUG_NO_PRIV',
          message:
            'Sem privilégio DEBUG CONNECT SESSION. Execute: GRANT DEBUG CONNECT SESSION TO <usuário>;',
        };
      }
      return {
        ok: false,
        canCompile,
        debugInfo: 'unknown',
        optimizeLevel: null,
        probe,
        message: errorMessage(err),
      };
    }
  }

  const info = await debugInfoOf(conn, owner, name, type);
  return { ok: true, canCompile, ...info, probe };
}
