import React, { useEffect, useState } from 'react';
import { IconAlert, IconCheck, IconFolder, IconPlug, IconRefresh, IconUnlock } from '../ui/icons';
import { FieldHelp } from '../ui/FieldHelp';
import { CONNECTION_COLORS, connectionColorVar } from './colors';
import { Modal } from './Modal';
import { draftConnectString, type FolderRecord, type SaveDraft, type TestResult, type TnsAliasesResult } from './types';

type Props = {
  mode: 'new' | 'edit';
  initial: SaveDraft;
  hasStoredPassword: boolean;
  /** true quando a senha salva não abre mais (keyring de outro nome de app). */
  passwordNeedsReentry?: boolean;
  existingNames: string[];
  folders: FolderRecord[];
  keyringAvailable: boolean;
  hasOpenSessions: boolean;
  busy: boolean;
  testing: boolean;
  /** Oracle Client thick indisponível: bloqueia testar/conectar, mas deixa salvar. */
  clientBlocked?: boolean;
  testResult: TestResult | null;
  error: string | null;
  onSubmit: (draft: SaveDraft, action: 'save' | 'saveConnect' | 'saveNewTab') => void;
  /** Alteração local invalida o resultado de um teste anterior. */
  onDraftChange?: () => void;
  onTest: (draft: SaveDraft) => void;
  /** Lista os aliases do tnsnames.ora (tipo TNS); null = TNS_ADMIN do ambiente. */
  onLoadTnsAliases: (tnsAdmin: string | null) => Promise<TnsAliasesResult>;
  /** Escolhe a pasta do tnsnames.ora; null = cancelado. */
  onPickTnsAdmin: (current: string | null) => Promise<string | null>;
  onClose: () => void;
};

/** Ações de conexão bloqueadas quando o Instant Client não inicializou (PRD-003). */
const CLIENT_BLOCKED_HINT =
  'Oracle Instant Client indisponível — corrigir o cliente para testar ou conectar. Salvar continua disponível.';

/** Diálogo de criar/editar conexão (CONNECTIONS.md §5). */
export function ConnectionDialog({
  mode,
  initial,
  hasStoredPassword,
  passwordNeedsReentry = false,
  existingNames,
  folders,
  keyringAvailable,
  hasOpenSessions,
  busy,
  testing,
  clientBlocked = false,
  testResult,
  error,
  onSubmit,
  onDraftChange,
  onTest,
  onLoadTnsAliases,
  onPickTnsAdmin,
  onClose,
}: Props) {
  const [draft, setDraft] = useState<SaveDraft>({ ...initial });
  const [fields, setFields] = useState<{
    name?: string;
    user?: string;
    host?: string;
    port?: string;
    serviceName?: string;
    tnsAlias?: string;
    password?: string;
  }>({});
  const [tnsInfo, setTnsInfo] = useState<TnsAliasesResult | null>(null);
  const [tnsLoading, setTnsLoading] = useState(false);
  const tnsLoadedFor = React.useRef<string | null>(null);
  const tnsReqRef = React.useRef(0);
  const loadTnsRef = React.useRef(onLoadTnsAliases);
  loadTnsRef.current = onLoadTnsAliases;

  const set = (patch: Partial<SaveDraft>) => {
    onDraftChange?.();
    setDraft(d => ({ ...d, ...patch }));
  };
  const guardClose = () => {
    if (!busy) onClose();
  };
  const isServiceName = draft.connectionType === 'serviceName';

  /** Setas/Home/End no padrão ARIA de radiogroup (seleciona e foca o próximo). */
  const onRadioGroupKeyDown: React.KeyboardEventHandler<HTMLDivElement> = event => {
    if (
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])'),
    );
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (current < 0) next = 0;
    else {
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      next = (current + step + items.length) % items.length;
    }
    event.preventDefault();
    const target = items[next];
    target.focus({ preventScroll: true });
    target.click();
  };

  /** Uma leitura por pasta TNS (evita IPC a cada tecla); force = botão Atualizar. */
  async function loadTnsAliases(tnsAdmin: string | null, force = false) {
    if (!force && tnsLoadedFor.current === (tnsAdmin ?? '')) return;
    tnsLoadedFor.current = tnsAdmin ?? '';
    const request = ++tnsReqRef.current;
    setTnsLoading(true);
    try {
      const info = await loadTnsRef.current(tnsAdmin);
      if (tnsReqRef.current !== request) return;
      setTnsInfo(info);
    } catch (e: any) {
      if (tnsReqRef.current !== request) return;
      setTnsInfo({ ok: false, dir: tnsAdmin, path: null, aliases: [], error: e?.message ?? 'falha ao ler o tnsnames.ora' });
    } finally {
      if (tnsReqRef.current === request) setTnsLoading(false);
    }
  }

  useEffect(() => {
    // Só ao montar/ao trocar para TNS: a pasta é relida no blur, no Atualizar e no Selecionar.
    if (draft.connectionType === 'tns') void loadTnsAliases(draft.tnsAdmin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.connectionType]);

  async function pickTnsAdmin() {
    const picked = await onPickTnsAdmin(draft.tnsAdmin);
    if (picked) {
      set({ tnsAdmin: picked });
      void loadTnsAliases(picked, true);
    }
  }

  function validate(): boolean {
    const fe: typeof fields = {};
    const name = draft.name.trim();
    if (!name) fe.name = 'Informe um nome.';
    else if (existingNames.some(n => n.trim().toUpperCase() === name.toUpperCase())) fe.name = 'Já existe uma conexão com este nome.';
    if (!draft.user.trim()) fe.user = 'Informe o usuário.';
    if (isServiceName) {
      const host = draft.host.trim();
      if (!host) fe.host = 'Informe o host.';
      const port = String(draft.port ?? '').trim();
      if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) fe.port = 'Porta 1–65535.';
      if (!draft.serviceName.trim()) fe.serviceName = 'Informe o service name.';
    } else if (!draft.tnsAlias.trim()) {
      fe.tnsAlias = 'Informe o alias TNS.';
    }
    if (draft.savePassword && !(draft.password ?? '').length && (!hasStoredPassword || passwordNeedsReentry)) {
      fe.password = 'Informe a senha ou desmarque "Salvar senha".';
    }
    setFields(fe);
    return Object.keys(fe).length === 0;
  }

  const submit = (action: 'save' | 'saveConnect' | 'saveNewTab') => {
    if (!validate()) return;
    onSubmit(
      {
        ...draft,
        name: draft.name.trim(),
        user: draft.user.trim(),
        host: draft.host.trim(),
        serviceName: draft.serviceName.trim(),
        tnsAlias: draft.tnsAlias.trim(),
        tnsAdmin: (draft.tnsAdmin ?? '').trim() || null,
      },
      action,
    );
  };

  const preview = draftConnectString(draft);
  /* Status curto: o caminho já aparece no campo "Pasta do tnsnames.ora" (ou no
     placeholder do TNS_ADMIN global); aqui basta a contagem. */
  const tnsStatus = tnsLoading
    ? 'lendo tnsnames.ora…'
    : tnsInfo?.ok
      ? tnsInfo.aliases.length
        ? `${tnsInfo.aliases.length} ${tnsInfo.aliases.length === 1 ? 'alias' : 'aliases'}`
        : 'nenhum alias'
      : tnsInfo?.error ?? '';

  return (
    <Modal
      title={mode === 'new' ? 'Nova conexão' : 'Editar conexão'}
      className="dialog--connection"
      onClose={guardClose}
      onBodyKeyDown={event => {
        if (event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
          return;
        }
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT') return;
        event.preventDefault();
        if (busy || testing) return;
        /* Em "nova conexão" o CTA primário é Salvar e conectar; se o cliente
           Oracle está bloqueado, o caminho possível é salvar sem conectar. */
        submit(mode === 'new' && !clientBlocked ? 'saveConnect' : 'save');
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={() => onTest(draft)} disabled={busy || testing || clientBlocked}
            title={clientBlocked ? CLIENT_BLOCKED_HINT : undefined}>
            <IconCheck />
            {testing ? 'Testando…' : 'Testar'}
          </button>
          <div className="dialog__actions">
            <button type="button" className="btn btn--ghost" onClick={guardClose} disabled={busy}>
              Cancelar
            </button>
            {mode === 'new' ? (
              <>
                <button type="button" className="btn" onClick={() => submit('save')} disabled={busy || testing}>
                  Só salvar
                </button>
                <button type="button" className="btn btn--primary" onClick={() => submit('saveConnect')} disabled={busy || testing || clientBlocked}
                  title={clientBlocked ? CLIENT_BLOCKED_HINT : undefined}>
                  <IconPlug />
                  Salvar e conectar
                </button>
              </>
            ) : (
              <>
                {hasOpenSessions && (
                  <button type="button" className="btn" onClick={() => submit('saveNewTab')} disabled={busy || testing || clientBlocked}
                    title={clientBlocked ? CLIENT_BLOCKED_HINT : undefined}>
                    <IconPlug />
                    Salvar e abrir nova aba
                  </button>
                )}
                <button type="button" className="btn btn--primary" onClick={() => submit('save')} disabled={busy || testing}>
                  Salvar
                </button>
              </>
            )}
          </div>
        </>
      }
    >
      {busy && <span className="busyline" />}
      {error && (
        <div className="notice notice--danger" role="alert">
          <IconAlert />
          <span>{error}</span>
        </div>
      )}
      {mode === 'edit' && hasOpenSessions && (
        <div className="notice notice--info">
          <IconPlug size={14} />
          <span>Conexão com abas abertas: usuário/senha/destino valem na próxima aba; salvar não derruba as sessões atuais.</span>
        </div>
      )}

      <Field
        label="Nome"
        htmlFor="conn-name"
        help="Como a conexão aparece na árvore e nas abas. É só um rótulo — não precisa ser o usuário do banco."
        error={fields.name}
      >
        <input
          id="conn-name"
          className="input"
          value={draft.name}
          autoFocus
          placeholder="PROD — XE"
          onChange={e => set({ name: e.target.value })}
        />
      </Field>

      <div className="field-row">
        <Field label="Usuário" htmlFor="conn-user" help="Usuário Oracle usado no logon." error={fields.user}>
          <input
            id="conn-user"
            className="input input--mono"
            value={draft.user}
            placeholder="user"
            onChange={e => set({ user: e.target.value })}
          />
        </Field>
        <Field
          label="Senha"
          htmlFor="conn-password"
          help={
            passwordNeedsReentry
              ? 'A senha guardada antes da atualização não pôde ser lida neste sistema. Digite novamente para salvar.'
              : 'Senha do usuário. Com “Salvar senha” marcado, fica no keyring do sistema.'
          }
          hint={
            passwordNeedsReentry ? 'Senha antiga ilegível — digite novamente.' : undefined
          }
          error={fields.password}
        >
          <input
            id="conn-password"
            className="input input--mono"
            type="password"
            value={draft.password ?? ''}
            placeholder={
              passwordNeedsReentry
                ? 'digite novamente'
                : hasStoredPassword && !(draft.password ?? '').length
                  ? '•••••••• (guardada)'
                  : 'senha'
            }
            onChange={e => set({ password: e.target.value })}
          />
        </Field>
      </div>

      <Field
        label="Tipo de conexão"
        help="Service Name monta o destino como host:porta/serviço (EZCONNECT). TNS usa um alias do tnsnames.ora ou um connect string completo."
      >
        <div
          className="tabs"
          role="radiogroup"
          aria-label="Tipo de conexão"
          onKeyDown={onRadioGroupKeyDown}
        >
          <button
            type="button"
            className="tab"
            role="radio"
            aria-checked={isServiceName}
            tabIndex={isServiceName ? 0 : -1}
            data-on={isServiceName}
            onClick={() => set({ connectionType: 'serviceName' })}
          >
            Service Name
          </button>
          <button
            type="button"
            className="tab"
            role="radio"
            aria-checked={!isServiceName}
            tabIndex={!isServiceName ? 0 : -1}
            data-on={!isServiceName}
            onClick={() => set({ connectionType: 'tns' })}
          >
            TNS
          </button>
        </div>
      </Field>

      {isServiceName ? (
        <>
          <div className="field-row field-row--host">
            <Field
              label="Host"
              htmlFor="conn-host"
              help="Hostname ou IP do listener. Para IPv6, use [endereço]."
              error={fields.host}
            >
              <input
                id="conn-host"
                className="input input--mono"
                value={draft.host}
                placeholder="localhost"
                onChange={e => set({ host: e.target.value })}
              />
            </Field>
            <Field
              label="Porta"
              htmlFor="conn-port"
              help="Porta do listener. O padrão do Oracle é 1521."
              error={fields.port}
            >
              <input
                id="conn-port"
                className="input input--mono"
                inputMode="numeric"
                value={String(draft.port ?? '')}
                placeholder="1521"
                onChange={e => set({ port: e.target.value })}
              />
            </Field>
          </div>
          <Field
            label="Service name"
            htmlFor="conn-service"
            help="Serviço registrado no listener. Não é o SID da instância."
            error={fields.serviceName}
          >
            <input
              id="conn-service"
              className="input input--mono"
              value={draft.serviceName}
              placeholder="XEPDB1"
              onChange={e => set({ serviceName: e.target.value })}
            />
          </Field>
        </>
      ) : (
        <>
          <Field
            label="Alias TNS"
            htmlFor="conn-tns-alias"
            help="Alias do tnsnames.ora ou connect string completo (descriptor ou EZCONNECT). O valor é enviado ao driver sem alteração."
            error={fields.tnsAlias}
            hint={tnsStatus}
          >
            <input
              id="conn-tns-alias"
              className="input input--mono"
              list="qc-tns-aliases"
              value={draft.tnsAlias}
              placeholder="XEPDB1"
              autoComplete="off"
              onChange={e => set({ tnsAlias: e.target.value })}
            />
            {tnsInfo?.ok && tnsInfo.aliases.length > 0 && (
              <datalist id="qc-tns-aliases">
                {tnsInfo.aliases.map(a => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            )}
          </Field>
          <Field
            label="Pasta do tnsnames.ora"
            htmlFor="conn-tns-admin"
            help="Pasta com o tnsnames.ora desta conexão, usada só para resolver o alias. Vazia = TNS_ADMIN do sistema. sqlnet.ora e wallet continuam globais."
          >
            <div className="field-inline">
              <input
                id="conn-tns-admin"
                className="input input--mono"
                value={draft.tnsAdmin ?? ''}
                placeholder="TNS_ADMIN do sistema"
                onChange={e => set({ tnsAdmin: e.target.value })}
                onBlur={() => void loadTnsAliases(draft.tnsAdmin)}
              />
              <button
                type="button"
                className="btn btn--icon btn--ghost"
                title="Selecionar a pasta do tnsnames.ora"
                aria-label="Selecionar a pasta do tnsnames.ora"
                onClick={() => void pickTnsAdmin()}
              >
                <IconFolder />
              </button>
              <button
                type="button"
                className="btn btn--icon btn--ghost"
                title="Reler o tnsnames.ora"
                aria-label="Reler o tnsnames.ora"
                onClick={() => void loadTnsAliases(draft.tnsAdmin, true)}
                disabled={tnsLoading}
              >
                <IconRefresh />
              </button>
            </div>
          </Field>
        </>
      )}

      <div className="conn-dest" title={preview || undefined}>
        <span className="conn-dest__label">Destino</span>
        <span className={preview ? 'conn-dest__value' : 'conn-dest__value is-empty'}>{preview || '—'}</span>
      </div>

      <Field
        label="Conectar como"
        help="SYSDBA e SYSOPER exigem password file no servidor e privilégio adequado para o usuário."
      >
        <div
          className="tabs"
          role="radiogroup"
          aria-label="Privilégio de conexão"
          onKeyDown={onRadioGroupKeyDown}
        >
          {(['normal', 'sysdba', 'sysoper'] as const).map(p => (
            <button
              key={p}
              type="button"
              className="tab"
              role="radio"
              aria-checked={draft.privilege === p}
              tabIndex={draft.privilege === p ? 0 : -1}
              data-on={draft.privilege === p}
              onClick={() => set({ privilege: p })}
            >
              {p === 'normal' ? 'Normal' : p.toUpperCase()}
            </button>
          ))}
        </div>
      </Field>

      <div className="field-row field-row--meta">
        <Field
          label="Cor da conexão"
          help="Marca a conexão na árvore, nas abas e na barra de status. Não indica o estado da sessão."
        >
          <div
            className="swatches"
            role="radiogroup"
            aria-label="Cor da conexão"
            onKeyDown={onRadioGroupKeyDown}
          >
            {CONNECTION_COLORS.map(cc => (
              <button
                key={cc.key}
                type="button"
                className="swatch"
                role="radio"
                aria-checked={draft.color === cc.key}
                tabIndex={draft.color === cc.key ? 0 : -1}
                data-on={draft.color === cc.key}
                aria-label={cc.label}
                title={cc.label}
                style={{ '--conn-color': connectionColorVar(cc.key) } as React.CSSProperties}
                onClick={() => set({ color: cc.key })}
              >
                <span className="swatch__dot" />
              </button>
            ))}
          </div>
        </Field>
        <Field
          label="Pasta"
          htmlFor="conn-folder"
          help="Agrupa a conexão no painel Conexões. Crie pastas pelo menu ⋯ do painel."
        >
          <select
            id="conn-folder"
            className="input"
            value={draft.folderId ?? ''}
            onChange={e => set({ folderId: e.target.value || null })}
          >
            <option value="">— Sem pasta —</option>
            {folders.map(f => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="check-row">
        <label className="check">
          <input type="checkbox" checked={draft.savePassword} onChange={e => set({ savePassword: e.target.checked })} />
          Salvar senha
        </label>
        <FieldHelp label="Salvar senha">
          Guarda a senha no keyring do sistema. Sem keyring disponível, ela fica apenas ofuscada no arquivo local.
        </FieldHelp>
      </div>
      {!keyringAvailable && draft.savePassword && (
        <div className="notice notice--warn">
          <IconUnlock size={14} />
          <span>Keyring do sistema indisponível — a senha será guardada ofuscada (não criptografada).</span>
        </div>
      )}

      {testResult && (
        <div className={testResult.ok ? 'test-strip test-strip--ok' : 'test-strip test-strip--err'} role="status">
          {testResult.ok ? <IconCheck /> : <IconAlert />}
          <span title={testResult.ok ? testResult.serverVersion ?? '' : testResult.error ?? ''}>
            {testResult.ok
              ? `OK em ${testResult.latencyMs} ms${testResult.serverVersion ? ` — ${testResult.serverVersion}` : ''}`
              : testResult.error ?? 'falha no teste'}
          </span>
        </div>
      )}
    </Modal>
  );
}

/* Campo do formulário: label + ajuda contextual (?) + erro/status inline.
   O texto instrutivo fica no popover do FieldHelp, não no corpo do diálogo. */
type FieldProps = {
  label: string;
  help: React.ReactNode;
  htmlFor?: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
};

function Field({ label, help, htmlFor, error, hint, children }: FieldProps) {
  const errorId = error && htmlFor ? `${htmlFor}-error` : undefined;
  const hintId = hint && htmlFor ? `${htmlFor}-hint` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  let control = children;
  if (React.isValidElement(children) && (errorId || hintId)) {
    const existing = (children.props as { 'aria-describedby'?: string })['aria-describedby'];
    control = React.cloneElement(children as React.ReactElement<any>, {
      'aria-invalid': error ? true : undefined,
      'aria-describedby': [describedBy, existing].filter(Boolean).join(' ') || undefined,
    });
  }
  return (
    <div className="field">
      <div className="field__head">
        {htmlFor ? (
          <label className="field__label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="field__label">{label}</span>
        )}
        <FieldHelp label={label}>{help}</FieldHelp>
      </div>
      {control}
      {error && (
        <span className="field__error" id={errorId} role="alert">
          {error}
        </span>
      )}
      {hint && (
        <span className="field__hint field__hint--ellipsis" id={hintId} title={hint}>
          {hint}
        </span>
      )}
    </div>
  );
}
