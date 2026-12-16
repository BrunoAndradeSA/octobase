/* Identidade da sessão Oracle (sid/serial) e do banco/container (DBID/CON_NAME):
   usada pelo debug e pelo Kill de sessões. Extraído do main.ts no G1. */
import oracledb from 'oracledb';

export async function readOracleSessionIdentity(conn: any): Promise<{ sid: number | null; serial: number | null }> {
  try {
    const r = await conn.execute(
      `select sid, serial# from v$session where sid = sys_context('USERENV','SID')`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = (r.rows as any[])?.[0];
    return {
      sid: row?.SID == null ? null : Number(row.SID),
      serial: row?.['SERIAL#'] == null ? null : Number(row['SERIAL#']),
    };
  } catch (e: any) {
    // Best-effort: sem SELECT em V$SESSION o debug funciona; só o aviso de
    // transação aberta (PRD-006) fica indisponível.
    console.warn('[debug] sid/serial indisponível:', e?.message ?? e);
    return { sid: null, serial: null };
  }
}

/** DBID + container: confirma que a transitória do Kill abre o mesmo banco/PDB. */
export async function readDatabaseIdentity(
  conn: any,
): Promise<{ dbid: string | null; conName: string | null }> {
  try {
    const r = await conn.execute(
      `select sys_context('USERENV','DBID') as dbid,
              sys_context('USERENV','CON_NAME') as con_name
         from dual`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = (r.rows as any[])?.[0];
    return {
      dbid: row?.DBID == null ? null : String(row.DBID),
      conName: row?.CON_NAME == null ? null : String(row.CON_NAME),
    };
  } catch {
    return { dbid: null, conName: null };
  }
}
