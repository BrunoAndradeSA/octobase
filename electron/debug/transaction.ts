/* Aviso de transação aberta no alvo (B6 / FR-12).

   Certo: `V$SESSION.TADDR` é `VARCHAR2(16)` e não nulo ⇒ transação aberta.
   Consulta canônica por `sid`/`serial#` do alvo:

     select taddr from v$session where sid = :sid and serial# = :serial

   Best-effort: sem SELECT em V$SESSION (ORA-00942) o aviso é omitido e o
   chamador registra no log — nunca pode impedir o Stop/encerramento. */

import oracledb from 'oracledb';

export type TransactionState = {
  /** false ⇒ a consulta não pôde ser feita (sem privilégio/erro). */
  available: boolean;
  /** null quando `available` é false. */
  open: boolean | null;
  taddr: string | null;
};

const UNAVAILABLE: TransactionState = { available: false, open: null, taddr: null };

export async function readTransactionOpen(
  conn: any,
  sid: number | null | undefined,
  serial: number | null | undefined,
  log?: (line: string) => void,
): Promise<TransactionState> {
  if (sid == null || serial == null) {
    log?.('[debug] transação aberta: sid/serial do alvo indisponíveis; aviso omitido.');
    return UNAVAILABLE;
  }
  try {
    const r = await conn.execute(
      `select taddr from v$session where sid = :sid and serial# = :serial`,
      { sid: Number(sid), serial: Number(serial) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = ((r.rows as any[]) ?? [])[0];
    const taddr = row?.TADDR == null ? null : String(row.TADDR);
    return { available: true, open: taddr != null, taddr };
  } catch (err: any) {
    log?.(`[debug] transação aberta indisponível (V$SESSION): ${String(err?.message ?? err)}`);
    return UNAVAILABLE;
  }
}
