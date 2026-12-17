/* Modal de objetos inválidos do schema do usuário (decisão local §2.6).
   Segue o "instrumentation ledger" do modal de conexões ativas (DESIGN.md §4):
   rail com contadores reais, linhas em hairline (sem cards flutuantes), números
   em mono, skeleton no carregamento e empty state composto. A listagem roda na
   sessão da aba; compilar (individual/todos) roda no main em sessão transitória
   — aqui disparamos o IPC e re-listamos após qualquer compilação. Não há
   auto-refresh: a lista atualiza ao abrir, no botão Atualizar e após compilar. */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Modal } from '../connections/Modal';
import { PasswordPrompt } from '../connections/PasswordPrompt';
import { toDraft } from '../connections/draft';
import type { PrivilegeKey, PublicConnection } from '../connections/types';
import { getOctoBaseApi } from '../services/api';
import { objectTypeMeta } from '../explorer/objectTypes';
import {
  IconAlert,
  IconCheck,
  IconCompile,
  IconCrown,
  IconRefresh,
  IconUser,
} from '../ui/icons';
import {
  formatCompileAllSummary,
  formatInvalidRowError,
  formatOracleDateTime,
  invalidCounts,
  invalidObjectKey,
} from './invalidCore';
import type { InvalidObject } from '../../electron/ipcApiTypes';

type Props = {
  sessionId: string;
  connectionName: string;
  schema: string;
  privilege: PrivilegeKey | null;
  /** Conexão salva (para "Salvar senha nesta conexão" no prompt de senha). */
  connection: PublicConnection | null;
  keyringAvailable: boolean;
  onClose: () => void;
  /** Abre o objeto pelo fluxo do Explorer; o App fecha o modal. */
  onOpenObject: (obj: Pick<InvalidObject, 'owner' | 'name' | 'type'>) => void;
};

type PendingCompile = { mode: 'all' } | { mode: 'one'; obj: InvalidObject };

function api() {
  return getOctoBaseApi();
}

function errorText(error: unknown): string {
  return String((error as any)?.message ?? error ?? '').split('\n')[0];
}

export type InvalidObjectListProps = {
  objects: InvalidObject[];
  compilingKey: string | null;
  compilingAll: boolean;
  onOpenObject: (obj: InvalidObject) => void;
  onCompileObject: (obj: InvalidObject) => void;
};

/** Lista pura (exportada para o smoke SSR): uma linha de duas faixas por objeto. */
export function InvalidObjectList({
  objects,
  compilingKey,
  compilingAll,
  onOpenObject,
  onCompileObject,
}: InvalidObjectListProps) {
  return (
    <ul className="invalid-list" aria-label="Objetos inválidos do schema">
      {objects.map((obj, index) => {
        const meta = objectTypeMeta(obj.type);
        const TypeIcon = meta.Icon;
        const key = invalidObjectKey(obj);
        const compiling = compilingKey === key;
        const hasError = Boolean(String(obj.errorText ?? '').trim());
        const errorLabel = formatInvalidRowError(obj);
        const dateLabel = formatOracleDateTime(obj.lastDdlTime);
        return (
          <li
            key={key}
            className="invalid-row"
            style={{ '--i': Math.min(index, 16) } as CSSProperties}
          >
            <div className="invalid-row__main">
              <button
                type="button"
                className="invalid-row__open"
                onClick={() => onOpenObject(obj)}
                title={`Abrir ${obj.name} — ${meta.label}`}
              >
                <span
                  className="invalid-row__icon"
                  style={{ color: meta.color }}
                  aria-hidden="true"
                >
                  <TypeIcon size={16} />
                </span>
                <span className="invalid-row__name">{obj.name}</span>
              </button>
              <span className="chip invalid-row__type" title={`Tipo: ${obj.type}`}>
                {obj.type}
              </span>
              <span
                className="invalid-row__when"
                title={`last_ddl_time: ${obj.lastDdlTime ?? '—'}`}
              >
                última compilação <b>{dateLabel}</b>
              </span>
              <span
                className="invalid-row__who"
                title={
                  obj.compiledBy
                    ? 'OSUSER do último ALTER/CREATE bem-sucedido em DBA_AUDIT_TRAIL (best-effort)'
                    : 'Sem registro em DBA_AUDIT_TRAIL — auditoria DDL desabilitada ou sem permissão (best-effort)'
                }
              >
                por <b>{obj.compiledBy ?? '—'}</b>
              </span>
              <button
                type="button"
                className="btn btn--ghost invalid-row__compile"
                onClick={() => onCompileObject(obj)}
                disabled={!obj.compilable || compiling || compilingAll}
                title={
                  obj.compilable
                    ? `Compilar ${obj.name} (${obj.type}) em sessão transitória`
                    : `${obj.type} não compila por ALTER ... COMPILE`
                }
              >
                <IconCompile size={13} />
                {compiling ? 'Compilando…' : 'Compilar'}
              </button>
            </div>
            <div
              className={`invalid-row__error${hasError ? '' : ' invalid-row__error--none'}`}
              title={errorLabel}
            >
              {hasError ? <IconAlert size={12} /> : null}
              <span>{errorLabel}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function InvalidObjectsDialog({
  sessionId,
  connectionName,
  schema,
  privilege,
  connection,
  keyringAvailable,
  onClose,
  onOpenObject,
}: Props) {
  const [objects, setObjects] = useState<InvalidObject[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [compilingAll, setCompilingAll] = useState(false);
  const [compilingKey, setCompilingKey] = useState<string | null>(null);
  const [pw, setPw] = useState<PendingCompile | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const pendingRefresh = useRef(false);
  const refreshRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(
    async (silent = false) => {
      if (inFlight.current) {
        pendingRefresh.current = true;
        return;
      }
      inFlight.current = true;
      if (!silent) setLoading(true);
      try {
        const result = await api().invalidObjectsList(sessionId);
        if (!result?.ok) {
          setError(result?.error ?? 'Falha ao consultar os objetos inválidos.');
          return;
        }
        setObjects(result.objects);
        setFetchedAt(result.fetchedAt);
        /* Recarga silenciosa pós-compilação preserva o notice/erro da ação. */
        if (!silent) setError(null);
      } catch (e: unknown) {
        setError(errorText(e) || 'Falha ao consultar os objetos inválidos.');
      } finally {
        inFlight.current = false;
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

  const counts = useMemo(() => invalidCounts(objects), [objects]);

  async function refreshAfterCompile() {
    try {
      await api().objectsInvalidate(connection?.id ?? null);
    } catch {
      /* cache é otimização */
    }
    await load(true);
  }

  function requestPassword(pending: PendingCompile): boolean {
    if (!connection) {
      setError(
        'A senha da conexão não está guardada e a conexão salva não foi encontrada; informe a senha ao conectar para compilar.',
      );
      return false;
    }
    setPwError(null);
    setPw(pending);
    return true;
  }

  async function runCompileAll(password?: string) {
    if (compilingAll || compilingKey) return;
    setCompilingAll(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api().invalidObjectsCompileAll(
        password ? { sessionId, password } : { sessionId },
      );
      if (!result) {
        setError('Falha ao compilar os objetos inválidos.');
        return;
      }
      if (!result.ok) {
        if ('status' in result) {
          requestPassword({ mode: 'all' });
          return;
        }
        setError(result.error || 'Falha ao compilar os objetos inválidos.');
        return;
      }
      setNotice(formatCompileAllSummary(result));
      await refreshAfterCompile();
    } catch (e: unknown) {
      setError(errorText(e) || 'Falha ao compilar os objetos inválidos.');
    } finally {
      setCompilingAll(false);
    }
  }

  async function runCompileOne(obj: InvalidObject, password?: string) {
    if (compilingAll || compilingKey) return;
    const key = invalidObjectKey(obj);
    setCompilingKey(key);
    setError(null);
    setNotice(null);
    try {
      const result = await api().invalidObjectCompile(
        password
          ? { sessionId, name: obj.name, type: obj.type, password }
          : { sessionId, name: obj.name, type: obj.type },
      );
      if (!result) {
        setError(`Falha ao compilar ${obj.name}.`);
        return;
      }
      if (!result.ok) {
        if ('status' in result) {
          requestPassword({ mode: 'one', obj });
          return;
        }
        const first = result.errors?.[0];
        const detail = first
          ? formatInvalidRowError({ errorLine: first.line, errorText: first.text })
          : result.error || 'falha sem detalhes do Oracle.';
        setError(`Falha ao compilar ${obj.name}: ${detail}`);
      } else {
        setNotice(`Compilado: ${obj.name} (${obj.type}).`);
      }
      await refreshAfterCompile();
    } catch (e: unknown) {
      setError(errorText(e) || `Falha ao compilar ${obj.name}.`);
    } finally {
      setCompilingKey(null);
    }
  }

  async function submitPassword(password: string, save: boolean) {
    if (!pw || pwBusy) return;
    setPwBusy(true);
    setPwError(null);
    try {
      if (save && connection) {
        await api().connectionsSave({ ...toDraft(connection), savePassword: true, password });
      }
      const pending = pw;
      setPw(null);
      if (pending.mode === 'all') await runCompileAll(password);
      else await runCompileOne(pending.obj, password);
    } catch (e: unknown) {
      setPwError(errorText(e) || 'Falha ao salvar a senha.');
    } finally {
      setPwBusy(false);
    }
  }

  const busy = compilingAll || Boolean(compilingKey);
  const close = () => {
    if (!busy && !pwBusy) onClose();
  };

  const updatedLabel = fetchedAt
    ? new Date(fetchedAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';

  const privileged = privilege === 'sysdba' || privilege === 'sysoper';

  return (
    <>
      <Modal
        title="Objetos inválidos"
        className="dialog--invalid"
        onClose={close}
        footer={
          <div className="invalid-foot">
            <span className="invalid-foot__meta">
              {objects.length} inválido(s) · atualizado {updatedLabel}
            </span>
            <div className="dialog__actions">
              <button
                type="button"
                className="btn"
                ref={refreshRef}
                onClick={() => void load()}
                disabled={loading || busy}
                title="Recarregar USER_OBJECTS agora"
              >
                <IconRefresh />
                Atualizar
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void runCompileAll()}
                disabled={loading || busy || counts.compilable === 0}
                title={
                  counts.compilable === 0
                    ? 'Nenhum objeto inválido compilável por ALTER ... COMPILE'
                    : 'Compilar todos os objetos inválidos compiláveis em sessão transitória'
                }
              >
                <IconCompile />
                {compilingAll ? 'Compilando…' : 'Compilar todos'}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={close}
                disabled={busy}
              >
                Fechar
              </button>
            </div>
          </div>
        }
      >
        <div className="invalid-body">
          <header className="invalid-rail">
            <div className="invalid-rail__identity">
              <span className="invalid-rail__conn" title={connectionName}>
                {connectionName || 'conexão'}
              </span>
              <span
                className="chip invalid-rail__schema"
                title="Schema do usuário conectado (USER_OBJECTS)"
              >
                <IconUser size={12} />
                {schema || '—'}
              </span>
              {privileged && privilege ? (
                <span className="chip chip--accent invalid-rail__priv">
                  <IconCrown size={12} />
                  {privilege.toUpperCase()}
                </span>
              ) : null}
            </div>
            <div className="invalid-stats" aria-label="Resumo dos objetos inválidos">
              <span className={`invalid-stat${counts.total ? ' invalid-stat--danger' : ''}`}>
                <b>{counts.total}</b>
                <em>inválidos</em>
              </span>
              <span className="invalid-stat">
                <b>{counts.compilable}</b>
                <em>compiláveis</em>
              </span>
              <span className="invalid-stat">
                <b>{counts.nonCompilable}</b>
                <em>não compiláveis</em>
              </span>
            </div>
          </header>

          {error && (
            <div className="invalid-notice">
              <div className="notice notice--danger" role="alert">
                <IconAlert size={14} />
                <span>{error}</span>
              </div>
            </div>
          )}

          {notice && (
            <div className="invalid-notice">
              <div className="notice notice--ok" role="status" aria-live="polite">
                <IconCheck size={14} />
                <span>{notice}</span>
              </div>
            </div>
          )}

          <div
            className="invalid-scroll"
            tabIndex={0}
            aria-label="Lista de objetos inválidos"
            aria-busy={loading && !objects.length}
          >
            {loading && !objects.length ? (
              <div className="invalid-skeleton" aria-label="Consultando USER_OBJECTS">
                {[0, 1, 2, 3].map(index => (
                  <div className="invalid-skeleton__row" key={index}>
                    <div className="invalid-skeleton__main">
                      <span
                        className="sk"
                        style={{ width: 24, height: 24, borderRadius: 7 }}
                      />
                      <span className="sk" style={{ width: '24%' }} />
                      <span className="sk" style={{ width: '12%' }} />
                      <span className="sk" style={{ width: '22%' }} />
                    </div>
                    <span
                      className="sk invalid-skeleton__err"
                      style={{ width: '56%' }}
                    />
                  </div>
                ))}
              </div>
            ) : error && !objects.length ? null : !objects.length ? (
              <div className="invalid-empty">
                <div className="invalid-empty__art" aria-hidden="true">
                  <IconCheck size={26} />
                </div>
                <div>
                  <p className="invalid-empty__title">
                    Nenhum objeto inválido em {schema || 'seu schema'}
                  </p>
                  <p className="invalid-empty__hint">
                    Todos os objetos do usuário estão válidos no dicionário.
                  </p>
                </div>
              </div>
            ) : (
              <InvalidObjectList
                objects={objects}
                compilingKey={compilingKey}
                compilingAll={compilingAll}
                onOpenObject={onOpenObject}
                onCompileObject={obj => void runCompileOne(obj)}
              />
            )}
          </div>
        </div>
      </Modal>

      {pw && connection && (
        <PasswordPrompt
          connection={connection}
          keyringAvailable={keyringAvailable}
          busy={pwBusy}
          error={pwError}
          onSubmit={(password, save) => void submitPassword(password, save)}
          onClose={() => {
            if (pwBusy) return;
            setPw(null);
            setPwError(null);
          }}
        />
      )}
    </>
  );
}
