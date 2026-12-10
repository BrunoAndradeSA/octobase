/* Coleta de DBMS_OUTPUT por sessão — plsql statements do SQL/Command Window
   habilitam o buffer e drenam a saída com GET_LINE (loop com 1 roundtrip por
   linha, padrão dos docs oficiais do node-oracledb §7.4; não há helper de
   drenagem nem bind de CHARARR: CHARARR é VARRAY e não é bindável simples).
   Política de degradação (spec 2026-10-24-exec-dbms-output-design.md §Backend):
   falha no enable ou na drenagem NUNCA bloqueia o statement — segue sem saída. */

export const OUTPUT_LINE_CAP = 1000;
/** Teto de segurança da drenagem: um buffer anormal não pode prender o main. */
export const OUTPUT_DRAIN_MAX = 50000;

/** Contrato mínimo da sessão (OracleSession de main.ts é estruturalmente compatível).
    dbmsOut tri-estado: undefined = ainda não tentado; true = ativo; false = degradado. */
export type OutputCapableSession = {
  conn: {
    execute(sql: string, binds?: unknown, opts?: unknown): Promise<unknown>;
  };
  dbmsOut?: boolean;
};

import oracledb from 'oracledb';

type GetLineResult = { outBinds?: { ln?: string | null; st?: number } | null };

/** Habilita o buffer de saída uma única vez por sessão (buffer "0 is unlimited"). */
export async function ensureDbmsOutput(session: OutputCapableSession): Promise<void> {
  if (session.dbmsOut !== undefined) return;
  try {
    await session.conn.execute('BEGIN\n  dbms_output.enable(null);\nEND;');
    session.dbmsOut = true;
  } catch (e: any) {
    session.dbmsOut = false; // sem saída, nunca bloqueia
  }
}

/** Drena o buffer do statement corrente: GET_LINE(x, st=0 ⇒ linha; st≠0 ⇒ fim).
    Guarda até OUTPUT_LINE_CAP linhas e **consome o restante** do buffer do
    servidor (capped=true) — senão o excedente apareceria no próximo statement. */
export async function drainDbmsOutput(
  session: OutputCapableSession,
): Promise<{ lines: string[]; capped: boolean }> {
  const lines: string[] = [];
  let total = 0;
  let capped = false;
  try {
    while (total < OUTPUT_DRAIN_MAX) {
      const res = (await session.conn.execute(
        'BEGIN\n  DBMS_OUTPUT.GET_LINE(:ln, :st);\nEND;',
        {
          ln: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 },
          st: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        },
      )) as GetLineResult;
      const ln = res.outBinds?.ln;
      const st = res.outBinds?.st;
      if (typeof st === 'number' && st !== 0) break;
      total++;
      if (lines.length < OUTPUT_LINE_CAP) lines.push(typeof ln === 'string' ? ln : '');
      else capped = true;
    }
    if (total >= OUTPUT_DRAIN_MAX) capped = true;
  } catch {
    return { lines, capped: false }; // degrada: linhas coletadas até a falha
  }
  return { lines, capped };
}
