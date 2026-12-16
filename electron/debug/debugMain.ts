/* Debugger no processo principal: registry, sessões alvo/supervisora,
   conexões transitórias, guardas de teardown e canais IPC SYS.DBMS_DEBUG.
   Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import * as connStore from '../connections-store';
import { handleIpc } from '../ipcRegistry';
import { openDebugConnection, openDebugConnectionError, type OpenedConnection } from '../connectionRuntime';
import { identifyOracleSession, sessionOf } from '../oracleSessions';
import { readOracleSessionIdentity } from '../sessionIdentity';
import { isQuitting } from '../appState';
import { DebugRegistry } from './debugRegistry';
import {
  compileDependenciesForDebug,
  compileForDebug,
} from './compileForDebug';
import {
  closeAllDebugSessions,
  continueDebugSessionWithSkip,
  debugBacktrace,
  debugBreakpoint,
  debugOerBreakpoint,
  debugVariables,
  startDebugSession,
  stopDebugSession,
  type DebugBreakpointOp,
  type DebugConnectionHandle,
  type DebugContinueWithSkipResult,
  type DebugSessionEntry,
  type StartDebugInput,
} from './debugSession';
import { paramDescriptors } from './params';
import { preflight } from './preflight';
import { readTransactionOpen, type TransactionState } from './transaction';
import {
  debugLeakWarning,
  isCommunicationError,
} from './robustness';
import {
  DEBUG_BREAKFLAGS,
  DEBUG_INFO_DEFAULT,
  DEBUG_INFO_OER,
  DebugError,
  breakflagsForDebugCommand,
  mapOracleDebugError,
  type BreakpointSpec,
  type ProgramRef,
} from './shared';
import { buildTargetCall, type TargetValue } from './target';

/* ------------------------------- Debugger -------------------------------- */
/* PRD-002: registry por aba + abertura de sessões alvo/supervisora com
   callTimeout=0 e identificação `octobase:debug-target:<debugId>` /
   `octobase:debug-sup:<debugId>` (FR-3). Nada de UI aqui. */
export const debugRegistry = new DebugRegistry<DebugSessionEntry>();
const DEBUG_SYNC_TIMEOUT_MS = 30000;
const DEBUG_TEARDOWN_TIMEOUT_MS = 3000;
/** Teto da checagem de transação aberta (B6): best-effort, não atrasa o Stop. */
const DEBUG_TRANSACTION_TIMEOUT_MS = 2000;

export async function openDebugSessionHandle(
  kind: 'target' | 'supervisor',
  debugId: string,
  input: StartDebugInput,
): Promise<DebugConnectionHandle> {
  const opened = await openDebugConnection(input.connectionId, input.password ?? undefined);
  if (opened.status !== 'connected') throw openDebugConnectionError(opened.status);
  const conn = opened.conn;
  const label = kind === 'target' ? 'debug-target' : 'debug-sup';
  try {
    await identifyOracleSession(conn, {
      kind: 'debug',
      sessionId: `${label}:${debugId}`,
      connectionName: opened.name,
    });
    const identity = await readOracleSessionIdentity(conn);
    return {
      sessionId: `${label}:${debugId}`,
      sid: identity.sid,
      serial: identity.serial,
      conn,
      close: async () => {
        try { await conn.close(); } catch { /* já caiu */ }
      },
    };
  } catch (error) {
    try { await conn.close(); } catch {}
    throw error;
  }
}

/** Detector de vazamento (PRD-006/FR-4): após o close, conta sessões
    `octobase:debug-%` numa conexão transitória. Best-effort: sem senha,
    V$SESSION ou rede, apenas registra que a checagem foi omitida. */
async function checkDebugLeaks(connectionId: string, debugId: string): Promise<void> {
  if (suppressDebugLeakCheck || isQuitting()) return;
  let opened: OpenedConnection | null = null;
  try {
    opened = await openDebugConnection(connectionId, undefined, { callTimeout: 2000 });
    if (opened.status !== 'connected') {
      console.warn(
        `[debug] detector de vazamento omitido para ${debugId}: conexão ${opened.status}.`,
      );
      return;
    }
    const conn = opened.conn;
    await identifyOracleSession(conn, { kind: 'compile' }).catch(() => undefined);
    /* Só as duas sessões deste debug: outros debugs ativos não são vazamento
       deste teardown (docs/GUIDELINES.md). */
    const result = await conn.execute(
      `select count(*) as n from v$session
        where client_identifier in (:target, :sup)`,
      {
        target: `octobase:debug-target:${debugId}`,
        sup: `octobase:debug-sup:${debugId}`,
      },
    );
    const row = (result as { rows?: unknown[] } | null)?.rows?.[0];
    const count = Number(
      Array.isArray(row) ? row[0] : (row as Record<string, unknown> | undefined)?.N ?? 0,
    );
    const warning = debugLeakWarning(count, debugId);
    if (warning) console.warn(warning);
  } catch (error: any) {
    console.warn(
      `[debug] detector de vazamento indisponível (${error?.message ?? error}); checagem omitida.`,
    );
  } finally {
    if (opened?.status === 'connected') {
      try { await opened.conn.close(); } catch {}
    }
  }
}

/** Durante quit/reload não abre conexão transitória para o detector. */
let suppressDebugLeakCheck = false;

export function setSuppressDebugLeakCheck(value: boolean): void {
  suppressDebugLeakCheck = value;
}

export async function closeAllDebugs(): Promise<number> {
  return closeAllDebugSessions(debugDeps);
}

export const debugDeps = {
  registry: debugRegistry,
  synchronizeTimeoutMs: DEBUG_SYNC_TIMEOUT_MS,
  teardownTimeoutMs: DEBUG_TEARDOWN_TIMEOUT_MS,
  lineMapEnabled:
    process.env.OCTOBASE_DEBUG_LINE_MAP === '1' || process.env.QC_DEBUG_LINE_MAP === '1',
  afterTeardown: (entry: { debugId: string; connectionId: string }) => {
    if (!suppressDebugLeakCheck) {
      void checkDebugLeaks(entry.connectionId, entry.debugId);
    }
  },
  log: (line: string) => console.log(line),
  openSession: openDebugSessionHandle,
};

/** Conexão transitória para preflight/params/compile/transação: identifica como
    compile e sempre fecha no finally — nunca usa a sessão de uma aba. Teto
    finito (30 s): uma compilação presa em library cache lock não pode pendurar
    o IPC indefinidamente (FR-9). */
const DEBUG_TRANSIENT_TIMEOUT_MS = 30000;

export async function withTransientConnection<T>(
  connectionId: string,
  password: string | undefined,
  fn: (conn: any) => Promise<T>,
): Promise<T> {
  const opened = await openDebugConnection(connectionId, password, {
    callTimeout: DEBUG_TRANSIENT_TIMEOUT_MS,
  });
  if (opened.status !== 'connected') throw openDebugConnectionError(opened.status);
  const conn = opened.conn;
  try {
    await identifyOracleSession(conn, { kind: 'compile', connectionName: opened.name }).catch(() => undefined);
    return await fn(conn);
  } finally {
    try { await conn.close(); } catch {}
  }
}

/** Fecha/aborta os debugs de uma conexão antes das sessões das abas (FR-5). */
export async function closeDebugForConnection(
  connectionId: string,
): Promise<{ count: number; failed: number }> {
  const entries = debugRegistry.listByConnection(connectionId);
  if (!entries.length) return { count: 0, failed: 0 };
  /* Falha individual não bloqueia as demais nem o fechamento das sessões
     (PRD-006/FR-3). */
  const results = await Promise.allSettled(
    entries.map((entry) => stopDebugSession(debugDeps, entry.debugId)),
  );
  const failed = results.filter(
    (result) =>
      result.status === 'rejected' ||
      (result.status === 'fulfilled' && !result.value.ok),
  ).length;
  return { count: entries.length, failed };
}

// ---- Debugger (SYS.DBMS_DEBUG) — PRD-002, sem UI -------------------------
// Contratos B1–B7 da spec §6.5. O renderer usa apenas `debugId` depois do
// start; os IDs Oracle ficam no registry. Erros de negócio saem como
// `{ ok:false, code, message }` porque o `code` não sobrevive ao IPC do
// Electron de outra forma.
type DebugIpcError = { ok: false; code: string; message: string };

export async function debugIpc<T>(run: () => Promise<T>): Promise<T | DebugIpcError> {
  try {
    return await run();
  } catch (error: any) {
    // FR-11: erros Oracle viram pt-BR com o ORA e o GRANT sugerido.
    const mapped = mapOracleDebugError(error);
    const code = mapped?.code ?? (error?.code ? String(error.code) : 'E_DEBUG_INTERNAL');
    const message = mapped?.message ?? (error?.message ? String(error.message) : String(error));
    console.error(`[debug] ${code}: ${message}`);
    return {
      ok: false,
      code,
      message,
      ...(error?.debugId ? { debugId: String(error.debugId) } : {}),
    };
  }
}

/** PRD-006/FR-6: queda/timeout de comunicação encerra o debug e devolve um
    erro estável; a UI nunca fica presa em "executando…". */
async function debugFatalGuard<T>(
  debugId: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isCommunicationError(error)) throw error;
    try {
      await stopDebugSession(debugDeps, debugId);
    } catch (teardownError: any) {
      console.warn(
        `[debug] teardown após queda de comunicação falhou: ${teardownError?.message ?? teardownError}`,
      );
    }
    const fatal = new DebugError(
      'E_DEBUG_COMMUNICATION',
      'A conexão caiu durante o debug; as sessões foram encerradas (rollback implícito).',
    );
    /* Close não confirmado: mantém o id para o retry do Stop na UI. */
    if (debugRegistry.has(debugId)) {
      (fatal as { debugId?: string }).debugId = debugId;
    }
    throw fatal;
  }
}

type DebugStartPayload = {
  tabId: string;
  connectionId: string;
  password?: string;
  owner: string;
  name: string;
  type: string;
  subprogram?: string | null;
  returnType?: string | null;
  values?: TargetValue[];
  breakpoints?: BreakpointSpec[];
  /** OER breakpoints reaplicados no Start (PRD-006/P2). */
  oerBreakpoints?: number[];
  /** Caminho de teste/harness: bloco já montado (o PRD-004 usa values[]). */
  targetSql?: string;
  targetBinds?: Record<string, unknown>;
};

export function debugRunInfoPayload(ri: any, ended: boolean) {
  return {
    reason: ri.reason,
    reasonName: ri.reasonName,
    unit: ri.program.name,
    owner: ri.program.owner,
    namespace: ri.program.namespace,
    entrypoint: ri.program.entrypointname ?? null,
    line: ri.line ?? ri.program.line,
    stackDepth: ri.stackDepth,
    breakpoint: ri.breakpoint,
    oer: ri.oer,
    ended,
    exception: ri.reason === 11 ? { oer: ri.oer, sqlcode: ri.sqlcode } : null,
  };
}

export function debugStoppedPayload(result: DebugContinueWithSkipResult) {
  const entry = debugRegistry.get(result.debugId);
  const applied = entry?.breakpoints.map((breakpoint) => ({
    owner: breakpoint.spec.owner,
    name: breakpoint.spec.name,
    namespace: breakpoint.spec.namespace,
    line: breakpoint.spec.line,
    breakpoint: breakpoint.breakpoint ?? null,
    verified: Boolean(breakpoint.verified),
    pending: Boolean(breakpoint.pending),
    ...(breakpoint.executable !== undefined ? { executable: breakpoint.executable ?? null } : {}),
  }));
  return {
    ...debugRunInfoPayload(result.stop.runInfo, result.state === 'ended'),
    ...(result.returnValue !== undefined ? { returnValue: result.returnValue } : {}),
    ...(result.outValues?.length ? { outValues: result.outValues } : {}),
    ...(result.targetError ? { targetError: result.targetError } : {}),
    ...(result.skippedExternal ? { skippedExternal: result.skippedExternal } : {}),
    ...(result.skipLimit ? { skipLimit: true } : {}),
    ...(applied?.length ? { breakpoints: applied } : {}),
  };
}

export function debugContinueHandler(breakflags: number) {
  return (
    _e: unknown,
    p: { debugId: string; breakOnException?: boolean; skipExternal?: boolean },
  ) =>
    debugIpc(async () => {
      const flags = breakflags | (p.breakOnException ? DEBUG_BREAKFLAGS.exception : 0);
      const infoRequested = p.breakOnException ? DEBUG_INFO_OER : DEBUG_INFO_DEFAULT;
      const result = await debugFatalGuard(p.debugId, () =>
        continueDebugSessionWithSkip(
          debugDeps,
          p.debugId,
          flags,
          infoRequested,
          p.skipExternal !== false,
        ),
      );
      return debugStoppedPayload(result);
    });
}

/**
 * Aviso de transação aberta (B6/FR-12). A consulta usa uma **conexão
 * transitória** (kind `compile`): as duas conexões do debug ficam ocupadas pelo
 * bloco do alvo/`CONTINUE`, então consultar nelas enfileiraria a requisição até
 * o debug terminar. Sem a senha salva (conexão com prompt) a checagem é omitida
 * com log — best-effort, nunca impede o Stop.
 */
export async function debugTransactionWarning(debugId: string): Promise<TransactionState | null> {
  const entry = debugRegistry.get(debugId);
  const sid = entry?.target?.sid ?? null;
  const serial = entry?.target?.serial ?? null;
  if (!entry || sid == null || serial == null) return null;
  const attempt = withTransientConnection(entry.connectionId, undefined, (conn) =>
    readTransactionOpen(conn, sid, serial, debugDeps.log),
  ).catch((e: any) => {
    debugDeps.log?.(
      `[debug] transação aberta: checagem indisponível (${e?.message ?? e}); aviso omitido.`,
    );
    return null;
  });
  // Orçamento curto: a checagem é best-effort e nunca pode atrasar o Stop.
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DEBUG_TRANSACTION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([attempt, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * `debug:stop` inclui o aviso de transação aberta no alvo (B6/FR-12): a
 * consulta é feita **antes** do teardown, porque depois as conexões fecham.
 * `debug:end`/`debug:abort` não avisam — contrato só `{ ok }`.
 */
export function makeDebugStopHandler(includeTransaction: boolean) {
  return (_e: unknown, p: { debugId: string; confirmTx?: boolean }) =>
    debugIpc(async () => {
      const tx = includeTransaction
        ? await debugTransactionWarning(p.debugId).catch(() => null)
        : null;
      /* PRD-004/FR-9: TADDR aberto pede confirmação ANTES do teardown; o
         renderer repete a chamada com confirmTx=true. */
      if (includeTransaction && tx?.available && tx.open && !p.confirmTx) {
        return {
          ok: false,
          code: 'E_DEBUG_TX_OPEN',
          message:
            'Há alterações não commitadas no alvo — serão desfeitas (rollback) ao encerrar.',
          transactionOpen: true,
        };
      }
      const result = await stopDebugSession(debugDeps, p.debugId);
      const warning =
        tx?.available && tx.open
          ? 'Há alterações não commitadas no alvo — a transação foi revertida ao encerrar o debug.'
          : undefined;
      return {
        ok: result.ok,
        aborted: result.aborted,
        targetClosed: result.targetClosed,
        supervisorClosed: result.supervisorClosed,
        ...(warning ? { message: warning, transactionOpen: true } : {}),
      };
    });
}

handleIpc('debug:preflight', (_e, p: {
  connectionId: string;
  password?: string;
  /** Sessão do Program Window: evita abrir conexão extra no Start (PRD-004). */
  sessionId?: string;
  owner: string;
  name: string;
  type: string;
}) =>
  debugIpc(() => {
    const input = { owner: p.owner, name: p.name, type: p.type };
    if (p.sessionId) return preflight(sessionOf(p.sessionId).conn, input);
    return withTransientConnection(p.connectionId, p.password, (conn) =>
      preflight(conn, input));
  }));

handleIpc('debug:params', (_e, p: {
  connectionId: string;
  password?: string;
  /** Sessão do Program Window: leitura de dicionário sem abrir conexão extra. */
  sessionId?: string;
  owner: string;
  name: string;
  type: string;
  subprogram?: string | null;
  overload?: string | null;
}) =>
  debugIpc(() => {
    const input = {
      owner: p.owner,
      name: p.name,
      type: p.type,
      subprogram: p.subprogram ?? null,
      overload: p.overload ?? null,
    };
    const withLog = async (conn: any) => {
      const payload = await paramDescriptors(conn, input);
      if (payload.kind === 'subprograms' && payload.parametersUnavailable) {
        console.warn(
          `[debug] ALL_ARGUMENTS indisponível para ${p.owner}.${p.name}; seletor só com nomes.`,
        );
      }
      return payload;
    };
    if (p.sessionId) {
      /* O seletor da sidebar roda na sessão já aberta do Program Window:
         dispensa a senha do fluxo need-password e não abre conexão transitória
         a cada troca de aba (PRD-003/P10). */
      return withLog(sessionOf(p.sessionId).conn);
    }
    return withTransientConnection(p.connectionId, p.password, withLog);
  }));

handleIpc('debug:start', async (_e, p: DebugStartPayload) => {
  const res = await debugIpc(async () => {
    const target = p.targetSql
      ? { sql: p.targetSql, binds: p.targetBinds ?? {} }
      : buildTargetCall({
          owner: p.owner,
          name: p.name,
          type: p.type,
          subprogram: p.subprogram ?? null,
          returnType: p.returnType ?? null,
          values: p.values ?? [],
        });
    const result = await startDebugSession(debugDeps, {
      tabId: p.tabId,
      connectionId: p.connectionId,
      password: p.password ?? null,
      owner: p.owner,
      name: p.name,
      type: p.type,
      subprogram: p.subprogram ?? null,
      returnType: p.returnType ?? null,
      values: p.values ?? [],
      targetSql: target.sql,
      targetBinds: target.binds,
      breakpoints: p.breakpoints ?? [],
      oerBreakpoints: p.oerBreakpoints ?? [],
    });
    /* A UI precisa da primeira linha para o destaque e para o estado
       suspended (PRD-004, FR-5). */
    return { ok: true, ...result, stop: debugRunInfoPayload(result.runInfo, false) };
  });
  if ((res as any)?.ok === false && (res as any).code === 'E_DEBUG_LIMIT') {
    return {
      ...(res as any),
      active: debugRegistry.values().map(entry => ({
        debugId: entry.debugId,
        tabId: entry.tabId,
        label: `${entry.owner}.${entry.name}`,
      })),
    };
  }
  return res;
});

handleIpc('debug:continue', debugContinueHandler(breakflagsForDebugCommand('continue')));
handleIpc('debug:stepOver', debugContinueHandler(breakflagsForDebugCommand('stepOver')));
handleIpc('debug:stepInto', debugContinueHandler(breakflagsForDebugCommand('stepInto')));
handleIpc('debug:stepOut', debugContinueHandler(breakflagsForDebugCommand('stepOut')));

handleIpc('debug:stop', makeDebugStopHandler(true));
handleIpc('debug:end', makeDebugStopHandler(false));
handleIpc('debug:abort', makeDebugStopHandler(false));

/* Compila as dependências do alvo com debug info antes do Start (PRD-007).
   Sem isso, o Probe não gera `reason_enter` na unit chamada e o Step Into
   “não faz nada” (volta para a linha seguinte). A sessão do Program Window é
   usada para não abrir conexão transitória nem pedir senha de novo. */
handleIpc('debug:compileDependencies', (_e, p: {
  sessionId: string;
  owner: string;
  name: string;
  type: string;
}) =>
  debugIpc(() =>
    compileDependenciesForDebug(sessionOf(p.sessionId).conn, {
      owner: p.owner,
      name: p.name,
      type: p.type,
    })));

handleIpc('debug:compileForDebug', (_e, p: {
  connectionId: string;
  password?: string;
  /** Sessão do Program Window: compila sem exigir senha/conexão transitória. */
  sessionId?: string;
  owner: string;
  name: string;
  type: string;
}) => {
  if (p.sessionId) {
    return debugIpc(() =>
      compileForDebug(sessionOf(p.sessionId).conn, {
        owner: p.owner,
        name: p.name,
        type: p.type,
      }),
    );
  }
  // Mesmo shape de oracle:objectCompile no caminho sem senha (FR-9): o
  // renderer precisa do `status` para abrir o prompt da conexão.
  const resolved = connStore.resolve(p.connectionId, p.password);
  if (!resolved) return { ok: false, status: 'not-found', errors: [] };
  if (!resolved.password) {
    return { ok: false, status: 'need-password', connectionId: p.connectionId, errors: [] };
  }
  return debugIpc(() => withTransientConnection(p.connectionId, resolved.password ?? undefined, (conn) =>
    compileForDebug(conn, { owner: p.owner, name: p.name, type: p.type })));
});

handleIpc('debug:variables', (_e, p: { debugId: string; names?: string[]; frame?: number }) =>
  debugIpc(() =>
    debugFatalGuard(p.debugId, () =>
      debugVariables(debugDeps, p.debugId, p.names ?? [], p.frame ?? 0),
    ),
  ));

handleIpc('debug:backtrace', (_e, p: { debugId: string }) =>
  debugIpc(() => debugFatalGuard(p.debugId, () => debugBacktrace(debugDeps, p.debugId))));

/** Fonte de uma unit externa para a janela read-only (PRD-004, FR-8). A
    consulta usa a conexão supervisora, que está ociosa durante a pausa. */
handleIpc('debug:sourceUnit', (_e, p: {
  debugId: string;
  owner: string;
  name: string;
  namespace?: number | null;
  line?: number | null;
}) =>
  debugIpc(async () =>
    debugFatalGuard(p.debugId, async () => {
      const entry = debugRegistry.get(p.debugId);
      if (!entry) {
        throw new DebugError('E_DEBUG_NOT_FOUND', 'Sessão de debug não encontrada.');
      }
      const conn = entry.supervisorHandle?.conn ?? entry.targetHandle?.conn;
      if (!conn) {
        throw new DebugError('E_DEBUG_NOT_FOUND', 'Conexão da sessão de debug indisponível.');
      }
      const type = p.namespace === 2 ? 'PACKAGE BODY' : null;
      const result = await (conn as any).execute(
        type
          ? `select type, line, text from all_source
              where owner = :owner and name = :name and type = :type
              order by line`
          : `select type, line, text from all_source
              where owner = :owner and name = :name
                and type in ('PROCEDURE', 'FUNCTION')
              order by line`,
        type ? { owner: p.owner, name: p.name, type } : { owner: p.owner, name: p.name },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      const rows = ((result?.rows as any[]) ?? []);
      if (!rows.length) {
        throw new DebugError(
          'E_DEBUG_SOURCE_NOT_FOUND',
          `Fonte de ${p.owner}.${p.name} não encontrada em ALL_SOURCE.`,
        );
      }
      return {
        owner: p.owner,
        name: p.name,
        type: String(rows[0].TYPE ?? type ?? 'PROCEDURE'),
        source: rows.map((row) => String(row.TEXT ?? '')).join(''),
        line: p.line ?? null,
      };
    }),
  ));

handleIpc('debug:breakpoints', (_e, p: {
  debugId: string;
  op: DebugBreakpointOp;
  program: ProgramRef;
  line?: number;
  breakpoint?: number;
}) =>
  debugIpc(() =>
    debugFatalGuard(p.debugId, () =>
      debugBreakpoint(debugDeps, p.debugId, p.op, p.program, p.line, p.breakpoint),
    ),
  ));

handleIpc('debug:oerBreakpoints', (_e, p: {
  debugId: string;
  op: 'add' | 'remove' | 'list';
  oer?: number;
}) =>
  debugIpc(() =>
    debugFatalGuard(p.debugId, () =>
      debugOerBreakpoint(debugDeps, p.debugId, p.op, p.oer),
    ),
  ));

/* PRD-006/R2: reload/crash do renderer não pode deixar alvo+supervisora vivos
   sem UI. Aborta tudo com o mesmo teardown do quit (teto 3 s) e limpa o
   registry antes de qualquer reidratação; não há reattach no v1. */
let rendererAbortInFlight = false;

export async function abortAllDebugsForRenderer(reason: string): Promise<void> {
  if (rendererAbortInFlight) return;
  rendererAbortInFlight = true;
  suppressDebugLeakCheck = true;
  const count = debugRegistry.size;
  try {
    await Promise.race([
      closeAllDebugSessions(debugDeps),
      new Promise<void>(resolve => setTimeout(resolve, 3000)),
    ]);
  } catch (error: any) {
    console.warn(`[debug] falha ao abortar no ${reason}: ${error?.message ?? error}`);
  } finally {
    /* Sem UI não há retry de Stop: limpa mesmo se um close estourou o teto. */
    debugRegistry.clear();
    rendererAbortInFlight = false;
    suppressDebugLeakCheck = isQuitting();
    if (count) console.warn(`[debug] renderer ${reason}: ${count} debug(s) abortado(s).`);
  }
}
