/** Tipos compartilhados do modal de conexões ativas (decisão local §7.20). */

export type SessionSituation =
  | 'blocked'
  | 'possible-stuck'
  | 'ending'
  | 'active'
  | 'inactive';

export type ActiveSession = {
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

export type SessionFilters = {
  program: string;
  user: string;
  minSeconds: number;
};
/** Colunas ordenáveis da lista de conexões ativas. */
export type SessionSortKey =
  | 'username'
  | 'sid'
  | 'program'
  | 'situation'
  | 'time'
  | 'wait'
  | 'blocking';
export type SessionSort = { key: SessionSortKey; dir: 'asc' | 'desc' } | null;

export type SessionListResult =
  | { ok: true; sessions: ActiveSession[]; fetchedAt: string }
  | { ok: false; code?: string; error: string };

export type SessionKillResult =
  | {
      ok: true;
      message: string;
      /** CLIENT_IDENTIFIER do alvo (octobase:<sessionId> nas abas). */
      clientIdentifier?: string | null;
      clientInfo?: string | null;
    }
  | { ok: false; code?: string; error: string };
