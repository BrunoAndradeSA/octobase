/* Painel de inspeção do debug (PRD-005): Variáveis | Pilha.

   O Probe não enumera variáveis; Parâmetros vêm da assinatura, Locais do parse
   da seção de declaração e Watches do usuário. Toda leitura usa GET_VALUE e
   acontece apenas nos stops (nunca polling). A Pilha usa a tabela de frames
   validada no POC, com fallback para o listing. */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProgramDoc } from '../services/programDocument';
import { RESERVED_WORDS } from '../theme/monaco';
import {
  IconAlert,
  IconBraces,
  IconBug,
  IconEye,
  IconFunction,
  IconLayers,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconUndo,
} from '../ui/icons';
import {
  parseLocalDeclarations,
  normalizeDebugValue,
  type DebugFrame,
} from '../../electron/debug/debugModel';
import {
  applyVariableResults,
  createLazyVariables,
  eagerVariableNames,
  failedVariableNames,
  LAZY_VALUE_BATCH,
  loadingVariableCount,
  loadedVariableCount,
  markVariablesFailed,
  markVariablesLoading,
  nextVariableBatch,
  pendingVariableCount,
  reconcileVariables,
  uniqueVariableNames,
  type LazyVariables,
} from './lazyVariables';
import {
  debugCommandShortcut,
  type DebugKeymap,
} from './commands';
import {
  debugSubprogramLabel,
  debugSubprogramOptionLabel,
  type DebugParamSnapshot,
  type DebugStatus,
  type DebugTabState,
  type DebugUnitKey,
} from './programDebug';
import { getOctoBaseApi } from '../services/api';

type Props = {
  owner: string;
  name: string;
  sessionId: string;
  connectionId: string;
  debug: DebugTabState;
  program: ProgramDoc;
  keymap: DebugKeymap;
  onSelectSubprogram: (name: string | null, overload: string | null) => void;
  onRemoveBreakpoint: (unit: DebugUnitKey, line: number) => void;
  onAddWatch: (name: string) => void;
  onRemoveWatch: (name: string) => void;
  onNavigateFrame: (frame: DebugFrame) => void;
  onDebugContinue: () => void;
  onRemoveOer: (oer: number) => void;
  /** Queda de comunicação: o main já fez teardown; encerra a aba na UI. */
  onFatalDebug: (res: { message?: string; debugId?: string }) => void;
};

type InspectorTab = 'variables' | 'stack';

type DebugParamsPayload =
  | { ok: false; message: string }
  | {
      ok?: true;
      kind: 'subprograms';
      subprograms: { name: string; subprogramId: number | null; overload: string | null; parameters?: any[] }[];
      parametersUnavailable?: boolean;
    }
  | {
      ok?: true;
      kind: 'parameters';
      parameters: any[];
      overloads: { subprogramId: number | null; overload: string | null }[];
      returnType?: string;
    };

function api() {
  return getOctoBaseApi();
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Tempo esgotado.')), ms);
    promise.then(
      value => {
        window.clearTimeout(timer);
        resolve(value);
      },
      error => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function modeLabel(mode: string): string {
  return mode === 'IN OUT' ? 'IN·OUT' : mode;
}

function statusLabel(status: DebugStatus): string {
  switch (status) {
    case 'idle':
      return 'aguardando início';
    case 'starting':
      return 'iniciando…';
    case 'running':
      return 'executando';
    case 'suspended':
      return 'pausado';
    case 'closing':
      return 'encerrando…';
    case 'ended':
      return 'encerrado';
    case 'error':
      return 'erro';
    default:
      return status;
  }
}

function unitLabel(unit: DebugUnitKey): string {
  return unit === 'body' ? 'Corpo' : unit === 'spec' ? 'Cabeçalho' : 'Unit';
}

function validIdentifier(value: string): boolean {
  return /^(?:[A-Za-z][A-Za-z0-9_$#]*|"(?:[^"]|"")+")$/.test(value.trim());
}

function paramType(parameters: DebugParamSnapshot[], name: string): string {
  return parameters.find(parameter => parameter.name === name)?.dataType ?? '';
}

function unsupportedLocalType(type: string): boolean {
  return /RECORD|%ROWTYPE|TABLE OF|VARRAY|REF\s*CURSOR|SYS_REFCURSOR|OBJECT/i.test(type);
}

export function DebugInspector({
  owner,
  name,
  sessionId,
  connectionId,
  debug,
  program,
  keymap,
  onSelectSubprogram,
  onRemoveBreakpoint,
  onAddWatch,
  onRemoveWatch,
  onNavigateFrame,
  onDebugContinue,
  onRemoveOer,
  onFatalDebug,
}: Props) {
  const [tab, setTab] = useState<InspectorTab>('variables');
  const [lazy, setLazy] = useState<LazyVariables>(() => createLazyVariables('', []));
  const [valuesError, setValuesError] = useState<string | null>(null);
  const [noDebugInfo, setNoDebugInfo] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [frames, setFrames] = useState<DebugFrame[]>([]);
  const [stackError, setStackError] = useState<string | null>(null);
  const [stackLoading, setStackLoading] = useState(false);
  const [watchInput, setWatchInput] = useState('');
  const [watchError, setWatchError] = useState<string | null>(null);

  const [subprograms, setSubprograms] = useState<
    { name: string; subprogramId: number | null; overload: string | null; parameters?: any[] }[]
  >([]);
  const [subprogramsLoading, setSubprogramsLoading] = useState(false);
  const [subprogramsError, setSubprogramsError] = useState<string | null>(null);
  const [subprogramsReload, setSubprogramsReload] = useState(0);
  const [signaturesUnavailable, setSignaturesUnavailable] = useState(false);

  const isPackage = debug.type === 'PACKAGE';
  const noSubprogram = isPackage && !debug.subprogram;
  const activeUnit = program.units[program.unitIdx] ?? program.units[0];
  const debugSubprogram = debug.subprogram;
  const currentEntrypoint = debug.current?.entrypoint ?? null;
  const currentLine = debug.current?.line ?? null;
  const localsAvailable =
    !debug.current ||
    (debug.current.namespace === 2
      ? activeUnit?.type === 'PACKAGE BODY'
      : activeUnit?.type !== 'PACKAGE BODY');
  const localsResult = useMemo(
    () =>
      localsAvailable
        ? parseLocalDeclarations(activeUnit?.text ?? '', {
            packageBody: program.units.length > 1,
            subprogram: currentEntrypoint ?? debugSubprogram,
            line: currentLine,
          })
        : { locals: [], unidentified: 0, packageGlobals: false },
    [
      activeUnit?.text,
      program.units.length,
      debugSubprogram,
      currentEntrypoint,
      currentLine,
      localsAvailable,
    ],
  );
  const entryStop = debug.status === 'suspended' && debug.current == null;
  const parameterNames = debug.parameters
    .filter(parameter => parameter.supported)
    .map(parameter => parameter.name);
  const localNames = entryStop
    ? []
    : localsResult.locals
        .filter(local => !unsupportedLocalType(local.type))
        .map(local => local.name);
  const namesKey = `${parameterNames.join('\u0000')}|${localNames.join('\u0000')}|${debug.watches.join('\u0000')}`;
  const orderedNames = useMemo(
    () => uniqueVariableNames([parameterNames, localNames, debug.watches]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [namesKey],
  );
  const stopKey = `${debug.debugId ?? ''}|${debug.stopSeq}|${debug.currentFrame ?? 0}|${debug.status}|${refresh}`;
  /* Enquanto o efeito do novo stop não roda, o estado ainda é do stop anterior:
     não mostrar valor velho nem botão "Ler" antes da leitura automática. */
  const valuesCurrent = lazy.key === stopKey;

  /* Refs espelham o render atual para que respostas em voo sejam descartadas
     quando o stop/frame/refresh muda, sem recriar o callback a cada tecla. */
  const lazyRef = useRef(lazy);
  const stopKeyRef = useRef(stopKey);
  const debugIdRef = useRef(debug.debugId);
  const frameRef = useRef(debug.currentFrame ?? 0);
  const statusRef = useRef(debug.status);
  const orderedNamesRef = useRef(orderedNames);
  const typesRef = useRef(new Map<string, string>());
  const onFatalDebugRef = useRef(onFatalDebug);
  stopKeyRef.current = stopKey;
  debugIdRef.current = debug.debugId;
  frameRef.current = debug.currentFrame ?? 0;
  statusRef.current = debug.status;
  orderedNamesRef.current = orderedNames;
  onFatalDebugRef.current = onFatalDebug;
  const valueTypes = useMemo(() => {
    const types = new Map<string, string>();
    for (const parameter of debug.parameters) types.set(parameter.name, parameter.dataType);
    for (const local of localsResult.locals) types.set(local.name, local.type);
    return types;
  }, [debug.parameters, localsResult.locals]);
  typesRef.current = valueTypes;

  /** Lê apenas os nomes pedidos; cada item tem estado próprio (PRD-005 FR-1).
      `requestKey` vem do render do clique: se o stop já mudou, a leitura é
      descartada antes de qualquer GET_VALUE. */
  const loadVariables = useCallback((requested: string[], requestKey = stopKeyRef.current) => {
    const key = requestKey;
    if (!key || key !== stopKeyRef.current) return;
    const debugId = debugIdRef.current;
    if (!debugId || statusRef.current !== 'suspended') return;
    const unique = uniqueVariableNames([requested]);
    if (!unique.length) return;
    const base =
      lazyRef.current.key === key
        ? lazyRef.current
        : createLazyVariables(key, orderedNamesRef.current);
    const names = unique.filter(name => {
      const entry = base.entries[name];
      return !entry || entry.status === 'idle' || entry.status === 'error';
    });
    if (!names.length) return;
    const loading = markVariablesLoading(base, names);
    lazyRef.current = loading;
    setLazy(loading);
    setValuesError(null);
    void withTimeout(
      api().debugVariables({ debugId, names, frame: frameRef.current }),
      30000,
    )
      .then(result => {
        if (stopKeyRef.current !== key) return;
        if (!Array.isArray(result)) {
          const message = String(result?.message ?? 'Falha ao ler variáveis.');
          if (result?.code === 'E_DEBUG_COMMUNICATION') onFatalDebugRef.current(result);
          setValuesError(message);
          const failed = markVariablesFailed(lazyRef.current, names, message);
          lazyRef.current = failed;
          setLazy(failed);
          return;
        }
        const applied = applyVariableResults(lazyRef.current, result);
        lazyRef.current = applied;
        setLazy(applied);
        const types = typesRef.current;
        /* No entry o Probe ainda não tem frame/linha; o fallback do diálogo
           continua no render. Aqui basta sinalizar a falta de debug info. */
        const unsupported = result.some((item: any) =>
          normalizeDebugValue(
            item.value,
            types.get(String(item.name)) ?? '',
            item.status,
          ).unsupported,
        );
        if (unsupported) setNoDebugInfo(true);
      })
      .catch((error: any) => {
        if (stopKeyRef.current !== key) return;
        const message = String(error?.message ?? error);
        if (error?.code === 'E_DEBUG_COMMUNICATION') onFatalDebugRef.current(error);
        setValuesError(message);
        const failed = markVariablesFailed(lazyRef.current, names, message);
        lazyRef.current = failed;
        setLazy(failed);
      });
  }, []);

  /* Reset no stop/frame/refresh; nomes novos (watch) entram sem apagar valores. */
  useEffect(() => {
    const key = stopKey;
    if (debug.status !== 'suspended' || !debug.debugId || !orderedNames.length) {
      const empty = createLazyVariables(key, []);
      lazyRef.current = empty;
      setLazy(empty);
      setValuesError(null);
      setNoDebugInfo(false);
      return;
    }
    if (lazyRef.current.key === key) {
      const reconciled = reconcileVariables(lazyRef.current, orderedNames);
      lazyRef.current = reconciled;
      setLazy(reconciled);
      /* Nomes que chegaram depois do primeiro render do stop (ex.: watch ou
         parâmetros recém-carregados) não podem ficar órfãos em "Ler". */
      const eager = eagerVariableNames(parameterNames, debug.watches, localNames);
      const missingEager = eager.filter(name => {
        const entry = reconciled.entries[name];
        return !entry || entry.status === 'idle';
      });
      if (missingEager.length) loadVariables(missingEager, key);
      return;
    }
    const base = createLazyVariables(key, orderedNames);
    lazyRef.current = base;
    setLazy(base);
    setValuesError(null);
    setNoDebugInfo(false);
    loadVariables(eagerVariableNames(parameterNames, debug.watches, localNames), key);
    // Refs espelham o render; stopKey/namesKey cobrem stop, frame e watches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopKey, namesKey, debug.status, loadVariables]);

  /* Seletor de subprograma/overload (P10). Fica desabilitado durante a sessão
     para o alvo do Start não mudar no meio do debug. */
  useEffect(() => {
    if (!isPackage) {
      setSubprograms([]);
      return;
    }
    let cancelled = false;
    setSubprograms([]);
    setSubprogramsLoading(true);
    setSubprogramsError(null);
    setSignaturesUnavailable(false);
    void withTimeout(
      api().debugParams({
        connectionId,
        sessionId,
        owner,
        name,
        type: 'PACKAGE',
      }) as Promise<DebugParamsPayload>,
      30000,
    )
      .then((res: DebugParamsPayload) => {
        if (cancelled) return;
        if (res.ok === false) {
          setSubprograms([]);
          setSubprogramsError(res.message);
          return;
        }
        if (res.kind !== 'subprograms') {
          setSubprograms([]);
          setSubprogramsError('Resposta inesperada do dicionário.');
          return;
        }
        setSubprograms(res.subprograms ?? []);
        setSignaturesUnavailable(Boolean(res.parametersUnavailable));
      })
      .catch((error: any) => {
        if (!cancelled) {
          setSubprograms([]);
          setSubprogramsError(String(error?.message ?? error));
        }
      })
      .finally(() => {
        if (!cancelled) setSubprogramsLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // A sessão do Program Window é resolvida pelo tab; o painel usa o mesmo id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, name, isPackage, subprogramsReload, sessionId, connectionId]);

  /* Pilha: carregada ao abrir a aba ou no stop seguinte. */
  useEffect(() => {
    if (tab !== 'stack' || debug.status !== 'suspended' || !debug.debugId) {
      setFrames([]);
      setStackError(null);
      setStackLoading(false);
      return;
    }
    let cancelled = false;
    setFrames([]);
    setStackLoading(true);
    setStackError(null);
    void withTimeout(api().debugBacktrace({ debugId: debug.debugId }), 30000)
      .then((result: any) => {
        if (cancelled) return;
        if (!Array.isArray(result?.frames)) {
          setFrames([]);
          const message = String(result?.message ?? 'Pilha indisponível.');
          if (result?.code === 'E_DEBUG_COMMUNICATION') onFatalDebugRef.current(result);
          setStackError(message);
          return;
        }
        setFrames(result.frames);
      })
      .catch((error: any) => {
        if (!cancelled) {
          setFrames([]);
          setStackError(String(error?.message ?? error));
        }
      })
      .finally(() => {
        if (!cancelled) setStackLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, debug.debugId, debug.status, debug.stopSeq, refresh]);

  const addWatch = () => {
    const value = watchInput.trim();
    if (!validIdentifier(value) || RESERVED_WORDS.has(value.toUpperCase())) {
      setWatchError('Use um identificador Oracle (sem expressões/palavras reservadas).');
      return;
    }
    if (debug.watches.some(item => item.toUpperCase() === value.toUpperCase())) {
      setWatchError('Variável já adicionada.');
      return;
    }
    setWatchError(null);
    setWatchInput('');
    onAddWatch(value);
    loadVariables([value], stopKey);
  };

  const status = debug.status;
  const scopeVisible =
    status === 'suspended' || status === 'ended' || status === 'error';
  const suspended = status === 'suspended';
  const exception = debug.exception;
  const current = debug.current;
  /* O dicionário pode divergir no OVERLOAD entre ALL_PROCEDURES e
     ALL_ARGUMENTS (cópias spec × body). Se a chave exata não existir na lista,
     cai para o item de mesmo nome; nunca deixa o select em branco. */
  const selectedSubprogramKey = useMemo(() => {
    const name = String(debug.subprogram ?? '').trim();
    if (!name) return '';
    const same = (a: string | null | undefined, b: string | null | undefined) =>
      String(a ?? '').toUpperCase() === String(b ?? '').toUpperCase();
    const exact = subprograms.find(
      item =>
        same(item.name, name) &&
        String(item.overload ?? '') === String(debug.overload ?? ''),
    );
    const chosen = exact ?? subprograms.find(item => same(item.name, name));
    return chosen ? `${chosen.name}::${chosen.overload ?? ''}` : `${name}::${debug.overload ?? ''}`;
  }, [debug.subprogram, debug.overload, subprograms]);

  const variableCount =
    debug.parameters.length + localsResult.locals.length + debug.watches.length;
  const pendingValues = valuesCurrent ? pendingVariableCount(lazy, localNames) : 0;
  const failedValues = valuesCurrent ? failedVariableNames(lazy) : [];
  const initialValuesLoading =
    (suspended && !valuesCurrent && orderedNames.length > 0) ||
    (valuesCurrent && loadingVariableCount(lazy) > 0 && loadedVariableCount(lazy) === 0);
  const targetLabel = debug.subprogram
    ? `${owner}.${name}.${debugSubprogramLabel(debug)}`
    : `${owner}.${name}`;
  const startShortcut = debugCommandShortcut('debug.start', keymap);
  const breakpointShortcut = debugCommandShortcut('debug.toggleBreakpoint', keymap);
  const statusHint =
    status === 'starting'
      ? 'Preparando a sessão de debug…'
      : status === 'running'
        ? 'Executando — os valores aparecem no próximo stop.'
        : status === 'closing'
          ? 'Encerrando a sessão de debug…'
          : status === 'ended'
            ? 'Sessão encerrada — os valores não são mais atualizados.'
            : status === 'error'
              ? 'Sessão em erro — inicie novamente para inspecionar.'
              : null;
  const footer = suspended
    ? `suspenso em ${current?.owner ?? owner}.${current?.unit ?? name}${
        current?.line != null ? `, linha ${current.line}` : ''
      } · ${orderedNames.length} variáveis`
    : statusLabel(status);

  const renderValue = (variable: string, dataType: string) => {
    if (status !== 'suspended') {
      return (
        <span className="debug-value" title="Disponível apenas durante a suspensão.">
          —
        </span>
      );
    }
    const entry = valuesCurrent
      ? lazy.entries[variable]
      : { status: 'loading' as const };
    if (!entry || entry.status === 'idle') {
      return (
        <button
          type="button"
          className="debug-value debug-value--lazy"
          title="Ler o valor desta variável no stop atual"
          onClick={() => loadVariables([variable], stopKey)}
        >
          Ler
        </button>
      );
    }
    if (entry.status === 'loading') {
      return (
        <span
          className="debug-value debug-value--loading"
          role="status"
          aria-label={`Lendo ${variable}`}
        >
          …
        </span>
      );
    }
    if (entry.status === 'error') {
      return (
        <button
          type="button"
          className="debug-value debug-value--lazy is-error"
          title={`${entry.message} — clique para tentar novamente`}
          onClick={() => loadVariables([variable], stopKey)}
        >
          tentar
        </button>
      );
    }
    let display = normalizeDebugValue(entry.value, dataType, entry.probeStatus);
    /* No entry o Probe ainda não tem frame/linha; FR-3 pede os valores
       iniciais do diálogo como fallback para os parâmetros. */
    if (
      debug.current == null &&
      entry.probeStatus !== 'success' &&
      Object.prototype.hasOwnProperty.call(debug.initialValues, variable)
    ) {
      display = normalizeDebugValue(debug.initialValues[variable], dataType, 'success');
    }
    return (
      <span
        className={`debug-value debug-value--${display.tone}${
          display.truncated ? ' is-truncated' : ''
        }`}
        title={display.text}
      >
        {display.text}
      </span>
    );
  };

  return (
    <section className="panel debug-sidebar debug-inspector" style={{ '--i': 1 } as React.CSSProperties}>
      <header className="panel__head">
        <div className="panel__titles">
          <IconBug />
          <span className="panel__title">Debug</span>
        </div>
        <span
          className="chip debug-inspector__probe"
          title="Probe DBMS_DEBUG usado pelo debugger"
        >
          {debug.probeVersion ? `PROBE ${debug.probeVersion}` : 'DBMS_DEBUG'}
        </span>
      </header>

      <div className="debug-inspector__targetbar">
        <div className="debug-inspector__target">
          <span className="debug-inspector__kicker">alvo</span>
          <span className="debug-inspector__target-name" title={targetLabel}>
            {targetLabel}
          </span>
          <span className="debug-inspector__target-meta">
            {debug.type}
            {debug.stopSeq > 0 ? ` · stop ${debug.stopSeq}` : ''}
            {suspended ? ` · frame ${debug.currentFrame}` : ''}
          </span>
        </div>
        <span
          className={`debug-toolbar__status debug-toolbar__status--${status} debug-inspector__status`}
        >
          <span className="debug-inspector__status-dot" aria-hidden="true" />
          {statusLabel(status)}
        </span>
      </div>

      {isPackage && (
        <div className="debug-inspector__selector">
          <label className="field">
            <span className="field__label">Subprograma</span>
            <select
              className="input input--mono"
              value={selectedSubprogramKey}
              disabled={
                subprogramsLoading ||
                status === 'starting' ||
                status === 'running' ||
                status === 'suspended' ||
                status === 'closing'
              }
              onChange={event => {
                const chosen = subprograms.find(
                  item => `${item.name}::${item.overload ?? ''}` === event.target.value,
                );
                onSelectSubprogram(chosen?.name ?? null, chosen?.overload ?? null);
              }}
            >
              <option value="">Selecione…</option>
              {subprograms.map(item => {
                const key = `${item.name}::${item.overload ?? ''}`;
                return (
                  <option key={key} value={key}>
                    {debugSubprogramOptionLabel(item)}
                  </option>
                );
              })}
            </select>
            {subprogramsError && (
              <span className="debug-inspector__error">
                {subprogramsError}{' '}
                <button
                  type="button"
                  className="btn btn--compact btn--ghost"
                  onClick={() => setSubprogramsReload(value => value + 1)}
                >
                  Tentar novamente
                </button>
              </span>
            )}
            {signaturesUnavailable && (
              <span className="field__hint">Assinaturas indisponíveis (ALL_ARGUMENTS).</span>
            )}
          </label>
        </div>
      )}

      <div className="debug-inspector__tabsbar">
        <div
          className="debug-inspector__tabs"
          role="tablist"
          aria-label="Inspeção do debug"
          onKeyDown={event => {
            if (
              event.key !== 'ArrowRight' &&
              event.key !== 'ArrowLeft' &&
              event.key !== 'Home' &&
              event.key !== 'End'
            ) {
              return;
            }
            event.preventDefault();
            const next =
              event.key === 'Home'
                ? 'variables'
                : event.key === 'End'
                  ? 'stack'
                  : tab === 'variables'
                    ? 'stack'
                    : 'variables';
            setTab(next);
            requestAnimationFrame(() => {
              document
                .getElementById(next === 'variables' ? 'debug-tab-variables' : 'debug-tab-stack')
                ?.focus({ preventScroll: true });
            });
          }}
        >
          <button
            type="button"
            role="tab"
            id="debug-tab-variables"
            aria-controls="debug-panel-variables"
            aria-selected={tab === 'variables'}
            tabIndex={tab === 'variables' ? 0 : -1}
            className={`debug-inspector__tab${tab === 'variables' ? ' is-active' : ''}`}
            onClick={() => setTab('variables')}
          >
            <IconBraces size={12} />
            Variáveis
            <span className="debug-inspector__count">{variableCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            id="debug-tab-stack"
            aria-controls="debug-panel-stack"
            aria-selected={tab === 'stack'}
            tabIndex={tab === 'stack' ? 0 : -1}
            className={`debug-inspector__tab${tab === 'stack' ? ' is-active' : ''}`}
            onClick={() => setTab('stack')}
          >
            <IconLayers size={12} />
            Pilha
            <span className="debug-inspector__count">{frames.length || '·'}</span>
          </button>
        </div>
        <button
          type="button"
          className="btn btn--compact btn--ghost debug-inspector__refresh"
          onClick={() => setRefresh(value => value + 1)}
          disabled={!suspended}
          title="Atualizar valores no stop atual"
        >
          <IconRefresh size={13} />
          Atualizar
        </button>
      </div>

      <div
        className="debug-inspector__body"
        id={tab === 'variables' ? 'debug-panel-variables' : 'debug-panel-stack'}
        role="tabpanel"
        aria-labelledby={tab === 'variables' ? 'debug-tab-variables' : 'debug-tab-stack'}
      >
        {debug.oerStop && (
          <div className="notice notice--danger debug-oer-banner" role="alert">
            <IconAlert />
            <span>
              <strong>{debug.oerStop.label}</strong> levantada — parada em OER
              breakpoint.
            </span>
            <div className="debug-oer-banner__actions">
              <button
                type="button"
                className="btn btn--compact btn--primary"
                onClick={onDebugContinue}
              >
                Continuar
              </button>
              <button
                type="button"
                className="btn btn--compact"
                onClick={() => onRemoveOer(debug.oerStop!.oer)}
              >
                Remover este breakpoint
              </button>
            </div>
          </div>
        )}
        {exception && (
          <div className="notice notice--danger" role="alert">
            <IconAlert />
            <span>{exception}</span>
          </div>
        )}

        {tab === 'variables' ? (
          <>
            {status === 'idle' && !exception && (
              <div className="debug-inspector__idle">
                <span className="debug-inspector__idle-icon" aria-hidden="true">
                  <IconPlay size={13} />
                </span>
                <div>
                  <strong>Pronto para depurar</strong>
                  <span>
                    {startShortcut ? (
                      <>
                        {isPackage ? 'Escolha o subprograma e pressione' : 'Pressione'}{' '}
                        <kbd>{startShortcut}</kbd> para iniciar.
                      </>
                    ) : (
                      'Use o botão Iniciar para começar.'
                    )}
                  </span>
                </div>
              </div>
            )}
            {statusHint && (
              <p className="debug-inspector__statehint">{statusHint}</p>
            )}
            {valuesCurrent && noDebugInfo && (
              <div className="notice notice--warn" role="status">
                <span>
                  O frame atual não tem debug info; recompile o objeto com debug info
                  (debug:compileForDebug).
                </span>
              </div>
            )}
            {valuesCurrent && valuesError && (
              <div className="notice notice--warn" role="status">
                <span>{valuesError}</span>
                <button
                  type="button"
                  className="btn btn--compact btn--ghost"
                  onClick={() => loadVariables(failedValues, stopKey)}
                  disabled={!failedValues.length}
                >
                  Tentar novamente
                </button>
              </div>
            )}
            {initialValuesLoading && (
              <div className="debug-inspector__skeleton" aria-label="Lendo variáveis" role="status">
                <span /><span /><span />
              </div>
            )}

            {scopeVisible && (
              <>
                <section className="debug-inspector__section">
                  <h3 className="debug-inspector__heading">
                    <IconFunction size={12} />
                    <span>Parâmetros</span>
                    <span className="debug-inspector__count">{debug.parameters.length}</span>
                  </h3>
                  {debug.parameters.length ? (
                    <ul className="debug-var-list">
                      {debug.parameters.map(parameter => (
                        <li key={parameter.name} className="debug-var" data-kind="param">
                          <span className="debug-var__rail" aria-hidden="true" />
                          <div className="debug-var__body">
                            <div className="debug-var__line">
                              <span className="debug-var__name" title={parameter.name}>
                                {parameter.name}
                              </span>
                              {parameter.supported ? (
                                renderValue(parameter.name, parameter.dataType)
                              ) : (
                                <span
                                  className="debug-value debug-value--unsupported"
                                  title={parameter.unsupportedReason || 'tipo não suportado no v1'}
                                >
                                  não suportado
                                </span>
                              )}
                            </div>
                            <div className="debug-var__meta">
                              <span className="debug-var__type">{parameter.dataType || '—'}</span>
                              <span
                                className={`chip chip--param chip--param-${parameter.mode.replace(
                                  /\s+/g,
                                  '-',
                                )} debug-var__mode`}
                              >
                                {modeLabel(parameter.mode)}
                              </span>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="debug-empty">
                      <IconFunction size={14} />
                      <span>
                        {noSubprogram
                          ? 'Escolha um subprograma para ver os parâmetros.'
                          : 'Sem parâmetros neste subprograma.'}
                      </span>
                    </div>
                  )}
                </section>

                <section className="debug-inspector__section">
                  <h3 className="debug-inspector__heading">
                    <IconBraces size={12} />
                    <span>Locais</span>
                    <span className="debug-inspector__count">{localsResult.locals.length}</span>
                  </h3>
                  {entryStop ? (
                    <div className="debug-empty">
                      <IconPlay size={14} />
                      <span>Locais aparecem depois da primeira linha executada.</span>
                    </div>
                  ) : !localsAvailable ? (
                    <div className="debug-empty">
                      <IconBraces size={14} />
                      <span>
                        A unit visível não é a unit parada. Volte à sub-aba do stop para
                        ver os locais.
                      </span>
                    </div>
                  ) : localsResult.packageGlobals ? (
                    <div className="debug-empty" title="GET_VALUE(handle) fica para v1.1 (P8).">
                      <IconBraces size={14} />
                      <span>
                        {noSubprogram
                          ? 'Escolha um subprograma para inspecionar os locais.'
                          : 'Globais de package não são suportadas no v1.'}
                      </span>
                    </div>
                  ) : localsResult.locals.length ? (
                    <ul className="debug-var-list">
                      {localsResult.locals.map(local => (
                        <li key={local.name} className="debug-var" data-kind="local">
                          <span className="debug-var__rail" aria-hidden="true" />
                          <div className="debug-var__body">
                            <div className="debug-var__line">
                              <span className="debug-var__name" title={local.name}>
                                {local.name}
                              </span>
                              {unsupportedLocalType(local.type) ? (
                                <span
                                  className="debug-value debug-value--unsupported"
                                  title="RECORD/coleção/REF CURSOR/object type não suportado no v1"
                                >
                                  não suportado
                                </span>
                              ) : (
                                renderValue(local.name, local.type)
                              )}
                            </div>
                            <div className="debug-var__meta">
                              <span className="debug-var__type">{local.type || '(local)'}</span>
                              {local.constant && <span className="debug-var__tag">const</span>}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="debug-empty">
                      <IconBraces size={14} />
                      <span>Nenhum local nesta unit.</span>
                    </div>
                  )}
                  {localsResult.unidentified > 0 && (
                    <p className="debug-inspector__note">
                      {localsResult.unidentified} local(is) não identificado(s) no fonte.
                    </p>
                  )}
                  {pendingValues > 0 && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--compact"
                      onClick={() =>
                        loadVariables(nextVariableBatch(lazy, localNames), stopKey)
                      }
                    >
                      Carregar {Math.min(LAZY_VALUE_BATCH, pendingValues)} de {pendingValues}{' '}
                      local(is)
                    </button>
                  )}
                </section>

                {debug.returnType && (
                  <section className="debug-inspector__section">
                    <h3 className="debug-inspector__heading">
                      <IconUndo size={12} />
                      <span>Retorno</span>
                      <span className="debug-inspector__type">{debug.returnType}</span>
                    </h3>
                    <div className="debug-return">
                      <span className="debug-return__value">
                        {debug.returnValue !== undefined
                          ? String(debug.returnValue)
                          : status === 'ended' || status === 'error'
                            ? '—'
                            : 'disponível ao término'}
                      </span>
                    </div>
                  </section>
                )}
                {debug.outValues?.length ? (
                  <section className="debug-inspector__section">
                    <h3 className="debug-inspector__heading">
                      <IconUndo size={12} />
                      <span>Parâmetros de saída</span>
                    </h3>
                    <div className="debug-return">
                      {debug.outValues.map(item => (
                        <div className="debug-return__value" key={`${item.mode}-${item.name}`}>
                          <span className="debug-inspector__name">{item.name}</span>
                          <span className="debug-inspector__type">
                            {item.mode} · {item.dataType}
                          </span>
                          <span>{String(item.value ?? 'NULL')}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}
              </>
            )}

            <section className="debug-inspector__section">
              <h3 className="debug-inspector__heading">
                <IconEye size={12} />
                <span>Watches</span>
                <span className="debug-inspector__count">{debug.watches.length}</span>
              </h3>
              <div className="debug-watch-add">
                <input
                  className="input input--mono"
                  value={watchInput}
                  placeholder="Adicionar variável…"
                  aria-label="Adicionar watch"
                  onChange={event => {
                    setWatchInput(event.target.value);
                    setWatchError(null);
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addWatch();
                    }
                  }}
                />
                <button type="button" className="btn btn--compact" onClick={addWatch}>
                  <IconPlus size={13} />
                  Adicionar
                </button>
              </div>
              {watchError && <span className="debug-inspector__error">{watchError}</span>}
              {debug.watches.length ? (
                <ul className="debug-var-list">
                  {debug.watches.map(watch => (
                    <li key={watch} className="debug-var" data-kind="watch">
                      <span className="debug-var__rail" aria-hidden="true" />
                      <div className="debug-var__body">
                        <div className="debug-var__line">
                          <span className="debug-var__name" title={watch}>
                            {watch}
                          </span>
                          {renderValue(watch, paramType(debug.parameters, watch))}
                        </div>
                        <div className="debug-var__meta">
                          <span className="debug-var__type">watch</span>
                          <button
                            type="button"
                            className="btn btn--compact btn--ghost debug-var__remove"
                            aria-label={`Remover watch ${watch}`}
                            title={`Remover watch ${watch}`}
                            onClick={() => onRemoveWatch(watch)}
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="debug-empty">
                  <IconEye size={14} />
                  <span>Digite um nome e Enter para acompanhar.</span>
                </div>
              )}
            </section>

            <section className="debug-inspector__section debug-inspector__bps">
              <h3 className="debug-inspector__heading">
                <span className="debug-inspector__bp-glyph" aria-hidden="true" />
                <span>Breakpoints</span>
                <span className="debug-inspector__count">{debug.breakpoints.length}</span>
              </h3>
              {debug.breakpoints.length ? (
                <ul className="debug-bp-list">
                  {[...debug.breakpoints]
                    .sort((a, b) => a.unit.localeCompare(b.unit) || a.line - b.line)
                    .map(breakpoint => {
                      const meta = breakpoint.pending
                        ? 'aguardando stop'
                        : breakpoint.executable === false
                          ? 'linha sem instrução'
                          : breakpoint.verified === false
                            ? 'não confirmado'
                            : 'ativo';
                      return (
                        <li key={breakpoint.id} className="debug-bp">
                          <span
                            className={`debug-bp__dot${
                              breakpoint.executable === false ? ' is-ghost' : ''
                            }${
                              breakpoint.verified === false && !breakpoint.pending
                                ? ' is-unverified'
                                : ''
                            }`}
                            aria-hidden="true"
                          />
                          <div className="debug-bp__body">
                            <span className="debug-bp__title">
                              {unitLabel(breakpoint.unit)}
                              <span className="debug-bp__line">linha {breakpoint.line}</span>
                            </span>
                            <span
                              className={`debug-bp__meta${
                                breakpoint.executable === false ||
                                (breakpoint.verified === false && !breakpoint.pending)
                                  ? ' is-warn'
                                  : ''
                              }`}
                            >
                              {meta}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn--compact btn--ghost debug-bp__remove"
                            aria-label={`Remover breakpoint da linha ${breakpoint.line}`}
                            title={`Remover breakpoint da linha ${breakpoint.line}`}
                            onClick={() =>
                              onRemoveBreakpoint(breakpoint.unit, breakpoint.line)
                            }
                          >
                            <IconTrash size={12} />
                          </button>
                        </li>
                      );
                    })}
                </ul>
              ) : (
                <div className="debug-empty">
                  <span className="debug-inspector__bp-glyph is-muted" aria-hidden="true" />
                  <span>
                    {breakpointShortcut ? (
                      <>
                        Nenhum breakpoint. Clique no gutter ou use{' '}
                        <kbd>{breakpointShortcut}</kbd>.
                      </>
                    ) : (
                      'Nenhum breakpoint. Clique no gutter para criar.'
                    )}
                  </span>
                </div>
              )}
            </section>
          </>
        ) : (
          <>
            {stackError && (
              <div className="notice notice--warn" role="status">
                <span>{stackError}</span>
                <button
                  type="button"
                  className="btn btn--compact btn--ghost"
                  onClick={() => setRefresh(value => value + 1)}
                >
                  Tentar novamente
                </button>
              </div>
            )}
            {statusHint && (
              <p className="debug-inspector__statehint">{statusHint}</p>
            )}
            {stackLoading && (
              <div className="debug-inspector__skeleton" aria-label="Lendo pilha" role="status">
                <span /><span /><span />
              </div>
            )}
            {frames.length ? (
              <ul className="debug-stack">
                {frames.map((frame, index) => {
                  const currentFrame = index === frames.length - 1;
                  const root = index === 0;
                  const label = frame.hidden
                    ? 'raiz oculta'
                    : frame.name
                      ? `${frame.owner ? `${frame.owner}.` : ''}${frame.name}${
                          frame.entrypoint ? `.${frame.entrypoint}` : ''
                        }`
                      : `linha ${frame.line}`;
                  const namespace = frame.hidden
                    ? null
                    : frame.namespace ?? (frame.entrypoint ? 'PACKAGE BODY' : 'TOPLEVEL');
                  const meta = [
                    namespace,
                    frame.line ? `linha ${frame.line}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <li
                      key={`${frame.index}-${frame.line}-${index}`}
                      className={`debug-stack__item${currentFrame ? ' is-current' : ''}${
                        root ? ' is-root' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className={`debug-stack__frame${currentFrame ? ' is-current' : ''}${
                          root ? ' is-root' : ''
                        }`}
                        disabled={frame.hidden}
                        aria-current={currentFrame ? 'true' : undefined}
                        title={
                          frame.sourceLine ||
                          (frame.hidden
                            ? 'Frame raiz oculto pelo Probe'
                            : `Ir para ${label}:${frame.line}`)
                        }
                        onClick={() => onNavigateFrame(frame)}
                      >
                        <span className="debug-stack__index">{frame.index}</span>
                        <span className="debug-stack__body">
                          <span className="debug-stack__name">{label}</span>
                          <span className="debug-stack__meta">{meta}</span>
                        </span>
                        <span className="debug-stack__badges">
                          {currentFrame && <span className="debug-stack__badge">atual</span>}
                          {root && <span className="debug-stack__badge">raiz</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              !stackLoading &&
              !stackError && (
                <div className="debug-empty">
                  <IconLayers size={14} />
                  <span>Pilha indisponível neste stop.</span>
                </div>
              )
            )}
          </>
        )}
      </div>

      <footer className="debug-inspector__footer">
        <span
          className={`debug-inspector__footer-dot debug-inspector__footer-dot--${status}`}
          aria-hidden="true"
        />
        <span>{footer}</span>
      </footer>
    </section>
  );
}
