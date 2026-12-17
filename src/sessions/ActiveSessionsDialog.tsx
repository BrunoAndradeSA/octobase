/* Modal de conexões ativas (decisão local §7.20).

   A lista lê v$session na sessão da aba (SELECT não commita). O Kill é executado
   pelo main numa conexão transitória, nunca na transação da aba. A sessão atual é
   protegida no renderer e novamente no main (SID/serial).

   A tela segue o DESIGN.md §4: um "instrumentation ledger" — rail de status com
   pulso ao vivo, números em mono, spine de situação na primeira coluna e hairlines
   no lugar de cards. */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from '../connections/ConfirmDialog';
import { Modal } from '../connections/Modal';
import type { PrivilegeKey } from '../connections/types';
import { getOctoBaseApi } from '../services/api';
import {
  IconAlert,
  IconCheck,
  IconChevronDown,
  IconCrown,
  IconPower,
  IconRefresh,
  IconSearch,
  IconUser,
  IconUsers,
  IconX,
} from '../ui/icons';
import {
  canKillSession,
  classifySession,
  formatElapsed,
  isOctoBaseSession,
  matchesSessionFilters,
  nextSessionSort,
  sortSessions,
} from './sessionCore';
import type {
  ActiveSession,
  SessionFilters,
  SessionKillResult,
  SessionListResult,
  SessionSituation,
  SessionSort,
  SessionSortKey,
} from './types';

type Props = {
  sessionId: string;
  connectionName: string;
  privilege: PrivilegeKey;
  onClose: () => void;
  /** Sessão do OctoBase morta: o App marca a aba correspondente. */
  onKilled?: (info: { clientIdentifier: string | null; clientInfo: string | null }) => void;
};

const SITUATION_LABEL: Record<SessionSituation, string> = {
  blocked: 'Bloqueada',
  'possible-stuck': 'Possível trava',
  ending: 'Encerrando',
  active: 'Ativa',
  inactive: 'Inativa',
};

const SORT_COLUMNS: Array<{
  key: SessionSortKey;
  label: string;
  className?: string;
  title?: string;
}> = [
  { key: 'username', label: 'Usuário' },
  { key: 'sid', label: 'SID', className: 'sessions-col-sid', title: 'SID · serial#' },
  { key: 'program', label: 'Programa' },
  { key: 'situation', label: 'Situação' },
  { key: 'time', label: 'Tempo' },
  { key: 'wait', label: 'Espera' },
  { key: 'blocking', label: 'Bloqueio' },
];

const REFRESH_MS = 5000;
const SESSION_ROW_HEIGHT = 46;
const SESSION_ROW_OVERSCAN = 8;
const SESSION_VIRTUALIZE_AFTER = 80;

function sessionWindow(
  total: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
): { start: number; end: number; topPad: number; bottomPad: number } {
  const rows = Math.max(0, total);
  if (rows <= SESSION_VIRTUALIZE_AFTER) {
    return { start: 0, end: rows, topPad: 0, bottomPad: 0 };
  }
  const height = Math.max(20, rowHeight);
  const view = Math.max(1, viewportHeight);
  const first = Math.floor(Math.max(0, scrollTop) / height);
  const visible = Math.ceil(view / height);
  const start = Math.max(0, Math.min(rows, first - SESSION_ROW_OVERSCAN));
  const end = Math.max(start, Math.min(rows, first + visible + SESSION_ROW_OVERSCAN + 1));
  return {
    start,
    end,
    topPad: start * height,
    bottomPad: Math.max(0, (rows - end) * height),
  };
}

function api() {
  return getOctoBaseApi();
}

function errorText(error: unknown): string {
  return String((error as any)?.message ?? error ?? '').split('\n')[0];
}

export function ActiveSessionsDialog({
  sessionId,
  connectionName,
  privilege,
  onClose,
  onKilled,
}: Props) {
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filters, setFilters] = useState<SessionFilters>({
    program: '',
    user: '',
    minSeconds: 0,
  });
  const [programInput, setProgramInput] = useState('');
  const [userInput, setUserInput] = useState('');
  const [secondsInput, setSecondsInput] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters({
        program: programInput,
        user: userInput,
        minSeconds: Number(secondsInput) || 0,
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [programInput, userInput, secondsInput]);
  const [sort, setSort] = useState<SessionSort>(null);
  const [killTarget, setKillTarget] = useState<ActiveSession | null>(null);
  const [killing, setKilling] = useState(false);
  const [killError, setKillError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const pendingRefresh = useRef(false);
  const pendingFocusRef = useRef(false);
  const aliveRef = useRef(true);
  const refreshRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const firstRowRef = useRef<HTMLTableRowElement>(null);
  const scrollRafRef = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);
  const [rowHeight, setRowHeight] = useState(SESSION_ROW_HEIGHT);
  useEffect(
    () => () => {
      aliveRef.current = false;
    },
    [],
  );

  const focusRefresh = useCallback(() => {
    window.requestAnimationFrame(() => refreshRef.current?.focus({ preventScroll: true }));
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (inFlight.current) {
        /* Um refresh manual/pós-Kill não pode ser descartado por um silent
           em andamento: agenda a próxima passada. */
        pendingRefresh.current = true;
        return;
      }
      inFlight.current = true;
      if (!silent) setLoading(true);
      try {
        const result: SessionListResult = await api().sessionsList(sessionId);
        if (!aliveRef.current) return;
        if (!result?.ok) {
          setError(result?.error ?? 'Falha ao consultar as conexões ativas.');
          return;
        }
        setSessions(result.sessions);
        setFetchedAt(result.fetchedAt);
        setError(null);
      } catch (e: unknown) {
        if (!aliveRef.current) return;
        setError(errorText(e) || 'Falha ao consultar as conexões ativas.');
      } finally {
        inFlight.current = false;
        if (!aliveRef.current) return;
        setLoading(false);
        if (pendingRefresh.current) {
          pendingRefresh.current = false;
          void load(true);
        }
      }
    },
    [sessionId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden || killTarget || killing) return;
      void load(true);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load, killTarget, killing]);

  /* A confirmação/portal desmonta e o botão que a abriu pode sumir com o refresh.
     Espera o fim do Kill e devolve o foco a um controle estável do modal. */
  useEffect(() => {
    if (killTarget) {
      pendingFocusRef.current = true;
      return;
    }
    if (pendingFocusRef.current && !killing) {
      pendingFocusRef.current = false;
      focusRefresh();
    }
  }, [killTarget, killing, focusRefresh]);

  const filtered = useMemo(
    () => sessions.filter(session => matchesSessionFilters(session, filters)),
    [sessions, filters],
  );
  const ordered = useMemo(() => sortSessions(filtered, sort), [filtered, sort]);
  const rowWindow = sessionWindow(ordered.length, scrollTop, viewportHeight, rowHeight);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    setScrollTop(0);
  }, [filters, sort]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportHeight(el.clientHeight || 480);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ordered.length]);

  useLayoutEffect(() => {
    const el = firstRowRef.current;
    if (!el) return;
    const measure = () => {
      const height = el.getBoundingClientRect().height;
      if (height > 0 && Math.abs(height - rowHeight) > 0.5) setRowHeight(height);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [rowHeight, ordered.length, viewportHeight]);

  useEffect(
    () => () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    },
    [],
  );

  const counts = useMemo(() => {
    let blocked = 0;
    let possible = 0;
    let octobase = 0;
    for (const session of filtered) {
      const situation = classifySession(session);
      if (situation === 'blocked') blocked += 1;
      if (situation === 'possible-stuck') possible += 1;
      if (isOctoBaseSession(session)) octobase += 1;
    }
    return { blocked, possible, octobase };
  }, [filtered]);

  const filtersActive = Boolean(
    filters.program.trim() || filters.user.trim() || filters.minSeconds > 0,
  );

  function clearFilters() {
    setProgramInput('');
    setUserInput('');
    setSecondsInput('');
    setFilters({ program: '', user: '', minSeconds: 0 });
  }

  function requestKill(session: ActiveSession) {
    if (!canKillSession(session) || killing) return;
    setKillTarget(session);
    setKillError(null);
    setNotice(null);
  }

  function cancelKill() {
    if (killing) return;
    setKillTarget(null);
    setKillError(null);
  }

  async function confirmKill() {
    if (!killTarget || killing) return;
    setKilling(true);
    setKillError(null);
    try {
      const result: SessionKillResult = await api().sessionsKill({
        sessionId,
        sid: killTarget.sid,
        serial: killTarget.serial,
      });
      if (!result?.ok) {
        setKillError(result?.error ?? 'Falha ao encerrar a sessão.');
        return;
      }
      onKilled?.({
        clientIdentifier: result.clientIdentifier ?? null,
        clientInfo: result.clientInfo ?? null,
      });
      setKillTarget(null);
      setNotice(result.message);
      await load(true);
    } catch (e: unknown) {
      setKillError(errorText(e) || 'Falha ao encerrar a sessão.');
    } finally {
      setKilling(false);
    }
  }

  const close = () => {
    if (!killing) onClose();
  };

  const updatedLabel = fetchedAt
    ? new Date(fetchedAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';

  return (
    <>
      <Modal
        title="Conexões ativas"
        className="dialog--sessions"
        onClose={close}
        footer={
          <div className="sessions-foot">
            <span className="sessions-foot__meta">
              {filtered.length} de {sessions.length} sessão(ões) · atualizado {updatedLabel}
            </span>
            <div className="dialog__actions">
              <button
                type="button"
                className="btn"
                ref={refreshRef}
                onClick={() => void load()}
                disabled={loading || killing}
                title="Recarregar v$session agora"
              >
                <IconRefresh />
                Atualizar
              </button>
              <button type="button" className="btn btn--ghost" onClick={close} disabled={killing}>
                Fechar
              </button>
            </div>
          </div>
        }
      >
        <div className="sessions-body">
          <header className="sessions-rail">
            <div className="sessions-rail__identity">
              <span className="sessions-live" title="Atualização automática a cada 5 s">
                <span className="sessions-live__dot" aria-hidden="true" />
                ao vivo
              </span>
              <span className="sessions-rail__conn" title={connectionName}>
                {connectionName}
              </span>
              <span className="chip chip--accent sessions-rail__priv">
                <IconCrown size={12} />
                {privilege.toUpperCase()}
              </span>
            </div>
            <div className="sessions-stats" aria-label="Resumo das sessões filtradas">
              <span className="sessions-stat">
                <b>{filtered.length}</b>
                <em>sessões</em>
              </span>
              <span className={`sessions-stat${counts.blocked ? ' sessions-stat--danger' : ''}`}>
                <b>{counts.blocked}</b>
                <em>bloqueadas</em>
              </span>
              <span className={`sessions-stat${counts.possible ? ' sessions-stat--warn' : ''}`}>
                <b>{counts.possible}</b>
                <em>possíveis</em>
              </span>
              <span className="sessions-stat">
                <b>{counts.octobase}</b>
                <em>OctoBase</em>
              </span>
            </div>
          </header>

          <div className="sessions-filters">
            <label className="filter">
              <IconSearch size={13} />
              <input
                value={programInput}
                onChange={e => setProgramInput(e.target.value)}
                placeholder="programa, módulo ou ação…"
                aria-label="Filtrar por programa"
              />
            </label>
            <label className="filter">
              <IconUser size={13} />
              <input
                value={userInput}
                onChange={e => setUserInput(e.target.value)}
                placeholder="usuário ou OS user…"
                aria-label="Filtrar por usuário ou OS user"
              />
            </label>
            <label
              className="sessions-seconds"
              title="last_call_et — execução atual ou tempo desde a última chamada"
            >
              <span aria-hidden="true">≥</span>
              <input
                className="input input--mono"
                type="number"
                min={0}
                step={1}
                value={secondsInput}
                onChange={e => setSecondsInput(e.target.value)}
                placeholder="0"
                aria-label="Tempo mínimo em segundos"
              />
              <span>s</span>
            </label>
            {filtersActive && (
              <button
                type="button"
                className="btn btn--ghost sessions-clear"
                onClick={clearFilters}
                title="Limpar os três filtros"
              >
                <IconX size={12} />
                Limpar
              </button>
            )}
          </div>

          {error && (
            <div className="sessions-notice">
              <div className="notice notice--danger" role="alert">
                <IconAlert size={14} />
                <span>{error}</span>
              </div>
            </div>
          )}

          {notice && (
            <div className="sessions-notice">
              <div className="notice notice--ok" role="status" aria-live="polite">
                <IconCheck size={14} />
                <span>{notice}</span>
              </div>
            </div>
          )}

          <div
            className="sessions-scroll"
            ref={scrollRef}
            tabIndex={0}
            aria-label="Lista de sessões ativas"
            aria-busy={loading && !sessions.length}
            onScroll={event => {
              const el = event.currentTarget;
              if (scrollRafRef.current) return;
              scrollRafRef.current = requestAnimationFrame(() => {
                scrollRafRef.current = 0;
                setScrollTop(el.scrollTop);
              });
            }}
          >
            {loading && !sessions.length ? (
              <div className="sessions-skeleton" aria-label="Consultando v$session">
                {[0, 1, 2, 3, 4].map(index => (
                  <div className="sessions-skeleton__row" key={index}>
                    <span className="sk" style={{ width: '14%' }} />
                    <span className="sk" style={{ width: '28%' }} />
                    <span className="sk" style={{ width: '18%' }} />
                    <span className="sk" style={{ width: '12%' }} />
                    <span className="sk" style={{ width: '20%' }} />
                  </div>
                ))}
              </div>
            ) : error && !sessions.length ? null : !filtered.length ? (
              <div className="sessions-empty">
                <div className="sessions-empty__art" aria-hidden="true">
                  <IconUsers size={28} />
                </div>
                <div>
                  <p className="sessions-empty__title">
                    {sessions.length
                      ? 'Nenhuma sessão corresponde aos filtros'
                      : 'Nenhuma sessão de usuário visível'}
                  </p>
                  <p className="sessions-empty__hint">
                    {sessions.length
                      ? 'Ajuste os filtros ou limpe a busca.'
                      : 'Atualize a lista ou verifique os privilégios da conexão.'}
                  </p>
                </div>
              </div>
            ) : (
              <table className="sessions-table">
                <thead>
                  <tr>
                    {SORT_COLUMNS.map(column => {
                      const dir = sort?.key === column.key ? sort.dir : null;
                      const className = [
                        column.className,
                        'sessions-th--sort',
                        dir ? 'is-sorted' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <th
                          key={column.key}
                          scope="col"
                          aria-sort={
                            dir === 'asc'
                              ? 'ascending'
                              : dir === 'desc'
                                ? 'descending'
                                : 'none'
                          }
                          className={className}
                          title={column.title}
                        >
                          <button
                            type="button"
                            className="sessions-sort"
                            onClick={() =>
                              setSort(current => nextSessionSort(current, column.key))
                            }
                            title={`${column.label} — clique para ordenar (asc · desc · original)`}
                          >
                            <span>{column.label}</span>
                            <span className="sessions-caret" aria-hidden="true">
                              <IconChevronDown />
                            </span>
                          </button>
                        </th>
                      );
                    })}
                    <th className="sessions-col-actions">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {rowWindow.topPad > 0 && (
                    <tr className="sessions-spacer" aria-hidden="true">
                      <td colSpan={8} style={{ height: rowWindow.topPad }} />
                    </tr>
                  )}
                  {ordered
                    .slice(rowWindow.start, rowWindow.end)
                    .map((session, windowIndex) => {
                    const index = rowWindow.start + windowIndex;
                    const situation = classifySession(session);
                    const octobase = isOctoBaseSession(session);
                    const killable = canKillSession(session);
                    return (
                      <tr
                        key={`${session.sid}:${session.serial}`}
                        ref={windowIndex === 0 ? firstRowRef : undefined}
                        className={`sessions-row is-${situation}${
                          session.isCurrent ? ' is-current' : ''
                        }`}
                        style={{ '--i': Math.min(index, 16) } as React.CSSProperties}
                        aria-current={session.isCurrent ? 'true' : undefined}
                        title={
                          session.isCurrent
                            ? 'Sessão atual — conexão da aba ativa'
                            : undefined
                        }
                      >
                        <td>
                          <div className="sessions-user">
                            <span
                              className="sessions-user__name"
                              title={session.username ?? undefined}
                            >
                              {session.username ?? '—'}
                            </span>
                            {session.isCurrent && (
                              <span className="sessions-sr">
                                Sessão atual, conexão da aba ativa.
                              </span>
                            )}
                          </div>
                          <div
                            className="sessions-sub"
                            title={[session.osuser, session.module, session.action]
                              .filter(Boolean)
                              .join(' · ')}
                          >
                            {session.osuser ?? '—'}
                            {octobase && <span className="sessions-ob">OctoBase</span>}
                          </div>
                        </td>
                        <td className="sessions-col-sid">
                          <span className="sessions-sid">{session.sid}</span>
                          <span className="sessions-serial">{session.serial}</span>
                        </td>
                        <td>
                          <div
                            className="sessions-program"
                            title={session.program ?? undefined}
                          >
                            {session.program ?? '—'}
                          </div>
                          <div
                            className="sessions-sub"
                            title={[session.module, session.action].filter(Boolean).join(' · ')}
                          >
                            {session.module ?? '—'}
                            {session.action ? ` · ${session.action}` : ''}
                          </div>
                        </td>
                        <td>
                          <span className={`sessions-status sessions-status--${situation}`}>
                            <span className="sessions-status__dot" aria-hidden="true" />
                            {SITUATION_LABEL[situation]}
                          </span>
                        </td>
                        <td
                          className="sessions-time"
                          title={`${session.lastCallEt}s · logon ${session.logonTime ?? '—'}`}
                        >
                          {formatElapsed(session.lastCallEt)}
                        </td>
                        <td>
                          <div className="sessions-event" title={session.event ?? undefined}>
                            {session.event ?? '—'}
                          </div>
                          <div className="sessions-sub">
                            {session.waitClass ?? '—'}
                            {session.secondsInWait != null ? ` · ${session.secondsInWait}s` : ''}
                          </div>
                        </td>
                        <td>
                          {session.blockingSession != null && (
                            <div className="sessions-block sessions-block--danger">
                              por SID {session.blockingSession}
                            </div>
                          )}
                          {session.blockingCount > 0 && (
                            <div className="sessions-block">
                              bloqueando {session.blockingCount}
                            </div>
                          )}
                          {session.blockingSession == null && session.blockingCount === 0 && (
                            <span className="sessions-muted">—</span>
                          )}
                        </td>
                        <td className="sessions-actions">
                          <button
                            type="button"
                            className="btn btn--icon btn--ghost sessions-kill"
                            onClick={() => requestKill(session)}
                            disabled={!killable || killing}
                            title={
                              !killable
                                ? session.isCurrent
                                  ? 'Esta sessão não pode ser encerrada por este modal'
                                  : 'A sessão já está sendo encerrada'
                                : `Matar sessão ${session.sid},${session.serial}`
                            }
                            aria-label={`Matar sessão ${session.sid},${session.serial}`}
                          >
                            <IconPower />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {rowWindow.bottomPad > 0 && (
                    <tr className="sessions-spacer" aria-hidden="true">
                      <td colSpan={8} style={{ height: rowWindow.bottomPad }} />
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </Modal>

      {killTarget &&
        createPortal(
          <ConfirmDialog
            tone="danger"
            title="Matar sessão?"
            cancelLabel="Não"
            confirmLabel="Sim, matar"
            busy={killing}
            onClose={cancelKill}
            onConfirm={() => void confirmKill()}
            body={
              <div className="kill-confirm">
                <div className="kill-confirm__head">
                  <IconAlert size={16} />
                  <span>Esta ação encerra a sessão no servidor e não pode ser desfeita.</span>
                </div>
                <div className="kill-confirm__target">
                  <span className="kill-confirm__sid">
                    SID {killTarget.sid},{killTarget.serial}
                  </span>
                  <span className="kill-confirm__user">{killTarget.username ?? '—'}</span>
                  <span
                    className="kill-confirm__program"
                    title={killTarget.program ?? undefined}
                  >
                    {killTarget.program ?? 'programa desconhecido'}
                  </span>
                </div>
                <p>A transação em andamento será desfeita.</p>
                {isOctoBaseSession(killTarget) && (
                  <p className="kill-confirm__warn">
                    Esta sessão pertence ao OctoBase
                    {killTarget.clientInfo ? ` (${killTarget.clientInfo})` : ''}; a aba
                    correspondente será marcada como encerrada pelo servidor.
                  </p>
                )}
                {killError && <p className="kill-confirm__error">{killError}</p>}
              </div>
            }
          />,
          document.body,
        )}
    </>
  );
}
