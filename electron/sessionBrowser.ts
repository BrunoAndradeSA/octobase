/* Modal de conexões ativas (decisão local §7.20).
   A listagem roda na sessão da aba (SELECT não commita); o Kill roda numa conexão
   transitória aberta pelo main, para não executar ALTER SYSTEM na transação da aba.
   Este módulo não depende de Electron: recebe a conexão pronta. */

import oracledb from 'oracledb';

export type ActiveSessionRow = {
  sid: number;
  serial: number;
  username: string | null;
  osuser: string | null;
  program: string | null;
  module: string | null;
  action: string | null;
  status: string;
  state: string | null;
  lastCallEt: number;
  blockingSession: number | null;
  blockingSessionStatus: string | null;
  blockingCount: number;
  event: string | null;
  waitClass: string | null;
  secondsInWait: number | null;
  machine: string | null;
  clientIdentifier: string | null;
  clientInfo: string | null;
  logonTime: string | null;
  isCurrent: boolean;
};

export type KillSessionResult =
  | { ok: true; clientIdentifier: string | null; clientInfo: string | null }
  | { ok: false; code: string; error: string };

export const SESSIONS_QUERY = `
  select s.sid, s.serial#, s.username, s.osuser, s.program, s.module, s.action,
         s.status, s.state, s.last_call_et, s.blocking_session,
         s.blocking_session_status, s.event, s.wait_class, s.seconds_in_wait,
         s.machine, s.client_identifier, s.client_info,
         to_char(s.logon_time, 'YYYY-MM-DD HH24:MI:SS') as logon_time,
         case when s.sid = to_number(sys_context('USERENV','SID')) then 1 else 0 end as is_current,
         (select count(*) from v$session b where b.blocking_session = s.sid) as blocking_count
  from v$session s
  where s.type = 'USER'
    and (s.client_identifier is null
         or (s.client_identifier not like 'octobase:sessions%'
             and s.client_identifier not like 'querycraft:sessions%'))
  order by s.last_call_et desc`;

/** Mapeia a linha Oracle (chaves em maiúsculas) para o contrato do renderer. */
export function mapSessionRow(row: Record<string, any>): ActiveSessionRow {
  return {
    sid: Number(row.SID),
    serial: Number(row['SERIAL#']),
    username: row.USERNAME ?? null,
    osuser: row.OSUSER ?? null,
    program: row.PROGRAM ?? null,
    module: row.MODULE ?? null,
    action: row.ACTION ?? null,
    status: String(row.STATUS ?? '').toUpperCase(),
    state: row.STATE ?? null,
    lastCallEt: Number(row.LAST_CALL_ET ?? 0),
    blockingSession:
      row.BLOCKING_SESSION == null ? null : Number(row.BLOCKING_SESSION),
    blockingSessionStatus: row.BLOCKING_SESSION_STATUS ?? null,
    blockingCount: Number(row.BLOCKING_COUNT ?? 0),
    event: row.EVENT ?? null,
    waitClass: row.WAIT_CLASS ?? null,
    secondsInWait: row.SECONDS_IN_WAIT == null ? null : Number(row.SECONDS_IN_WAIT),
    machine: row.MACHINE ?? null,
    clientIdentifier: row.CLIENT_IDENTIFIER ?? null,
    clientInfo: row.CLIENT_INFO ?? null,
    logonTime: row.LOGON_TIME ?? null,
    isCurrent: Number(row.IS_CURRENT ?? 0) === 1,
  };
}

export async function listActiveSessions(conn: any): Promise<ActiveSessionRow[]> {
  const result = await conn.execute(
    SESSIONS_QUERY,
    {},
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  return ((result.rows ?? []) as Record<string, any>[]).map(mapSessionRow);
}

function validId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/** Valida o alvo (type USER) e executa o Kill com SID/serial numéricos. */
export async function killUserSession(
  conn: any,
  sid: number,
  serial: number,
): Promise<KillSessionResult> {
  if (!validId(sid) || !validId(serial)) {
    return { ok: false, code: 'E_INVALID_TARGET', error: 'SID/serial inválidos.' };
  }
  const found = await conn.execute(
    `select sid, serial#, client_identifier, client_info from v$session
      where sid = :sid and serial# = :serial and type = 'USER'`,
    { sid, serial },
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  const row = (found.rows as any[])?.[0];
  if (!row) {
    return {
      ok: false,
      code: 'E_NO_SESSION',
      error: 'A sessão não existe mais (ou não é uma sessão de usuário).',
    };
  }
  // SID/serial já são inteiros validados; o literal não recebe texto do usuário.
  await conn.execute(`alter system kill session '${sid},${serial}' immediate`);
  return {
    ok: true,
    clientIdentifier: row.CLIENT_IDENTIFIER ?? null,
    clientInfo: row.CLIENT_INFO ?? null,
  };
}
