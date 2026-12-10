import type {
  ActiveSession,
  SessionFilters,
  SessionSituation,
  SessionSort,
  SessionSortKey,
} from './types';

/** Limiar local para sinalizar execução longa como possível trava (decisão §7.20). */
export const DEFAULT_STUCK_SECONDS = 60;

/** Situação exibida na lista; bloqueio tem prioridade sobre execução longa. */
export function classifySession(
  session: ActiveSession,
  thresholdSeconds: number = DEFAULT_STUCK_SECONDS,
): SessionSituation {
  if (session.status === 'KILLED' || session.status === 'SNIPED') return 'ending';
  if (session.blockingSession != null) return 'blocked';
  if (session.status === 'ACTIVE' && session.lastCallEt >= thresholdSeconds) {
    return 'possible-stuck';
  }
  if (session.status === 'ACTIVE') return 'active';
  return 'inactive';
}

/** Filtro client-side do modal: programa/módulo/ação, usuário (DB ou OS) e tempo mínimo. */
export function matchesSessionFilters(session: ActiveSession, filters: SessionFilters): boolean {
  const program = filters.program.trim().toLowerCase();
  const programMatch =
    !program ||
    [session.program, session.module, session.action].some(value =>
      (value ?? '').toLowerCase().includes(program),
    );

  const user = filters.user.trim().toLowerCase();
  const userMatch =
    !user ||
    [session.username, session.osuser].some(value =>
      (value ?? '').toLowerCase().includes(user),
    );

  const minSeconds =
    Number.isFinite(filters.minSeconds) && filters.minSeconds > 0 ? filters.minSeconds : 0;
  return programMatch && userMatch && session.lastCallEt >= minSeconds;
}

const SESSION_COLLATOR = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

/** Gravidade exibida em Situação; asc coloca a mais grave primeiro. */
const SITUATION_RANK: Record<SessionSituation, number> = {
  blocked: 0,
  'possible-stuck': 1,
  ending: 2,
  active: 3,
  inactive: 4,
};

/** Ciclo do cabeçalho: asc → desc → ordem original (como o grid de resultados). */
export function nextSessionSort(
  current: SessionSort,
  key: SessionSortKey,
): SessionSort {
  if (current?.key !== key) return { key, dir: 'asc' };
  return current.dir === 'asc' ? { key, dir: 'desc' } : null;
}

type SortValue = string | number | null;

function sessionSortValue(session: ActiveSession, key: SessionSortKey): SortValue {
  switch (key) {
    case 'username':
      return session.username;
    case 'sid':
      return session.sid;
    case 'program':
      return session.program;
    case 'situation':
      return SITUATION_RANK[classifySession(session)];
    case 'time':
      return session.lastCallEt;
    case 'wait':
      return session.secondsInWait;
    case 'blocking':
      return session.blockingSession;
  }
}

/** Ordena localmente a lista já carregada; `null` devolve a ordem da consulta.
 *  Mesma convenção do grid: asc joga nulos por último, desc por primeiro. */
export function sortSessions(sessions: ActiveSession[], sort: SessionSort): ActiveSession[] {
  if (!sort) return sessions;
  const sign = sort.dir === 'asc' ? 1 : -1;
  const value = (session: ActiveSession) => sessionSortValue(session, sort.key);
  return [...sessions].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va == null && vb != null) return sign;
    if (va != null && vb == null) return -sign;
    if (va != null && vb != null) {
      const cmp =
        typeof va === 'number' && typeof vb === 'number'
          ? va - vb
          : SESSION_COLLATOR.compare(String(va), String(vb));
      if (cmp) return sign * cmp;
    }
    /* Empates preservam a ordem original (sort estável). SID e Usuário têm
       desempate porque a célula mostra mais de um valor. */
    if (sort.key === 'sid') return sign * (a.serial - b.serial);
    if (sort.key === 'username') {
      return sign * SESSION_COLLATOR.compare(a.osuser ?? '', b.osuser ?? '');
    }
    if (sort.key === 'blocking') return sign * (a.blockingCount - b.blockingCount);
    return 0;
  });
}

/** Tempo curto e legível: 42s, 4m 12s, 1h 03m, 2d 04h. */
export function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  if (total < 60) return `${total}s`;
  if (total < 3600) {
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${minutes}m ${String(rest).padStart(2, '0')}s`;
  }
  if (total < 86400) {
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  return `${days}d ${String(hours).padStart(2, '0')}h`;
}

/** Sessão aberta pelo próprio OctoBase (aba, Program Window ou debug).
 *  Aceita as marcas novas e as antigas: sessões abertas antes do rebrand
 *  continuam sendo reconhecidas e não viram "externas". */
export function isOctoBaseSession(session: ActiveSession): boolean {
  const clientIdentifier = (session.clientIdentifier ?? '').toLowerCase();
  return (
    clientIdentifier.startsWith('octobase:') ||
    clientIdentifier.startsWith('querycraft:') ||
    session.module === 'OctoBase' ||
    session.module === 'QueryCraft'
  );
}

/** Sessão atual e sessões já em encerramento não podem receber Kill. */
export function canKillSession(session: ActiveSession): boolean {
  return !session.isCurrent && session.status !== 'KILLED' && session.status !== 'SNIPED';
}
