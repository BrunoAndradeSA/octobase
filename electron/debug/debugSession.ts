/* Orquestração de uma sessão de debug (PRD-002, FR-2/3/4/6/10).

   Fonte: spec §6.5 B1–B5 e PRD-001. O alvo roda INITIALIZE → DEBUG_ON →
   SET_TIMEOUT_BEHAVIOUR(nodebug_on_timeout) → SET_TIMEOUT(300) e executa o
   bloco preparado pelo chamador (o bloco é montado no main, conforme PRD-004).
   A supervisora roda ATTACH_SESSION → SYNCHRONIZE (corrida contra falha do alvo
   e timeout de 30 s) → flush dos breakpoints.

   Teardown (B5): DEBUG_OFF no alvo → DETACH_SESSION na supervisora → close()
   com teto. Suspenso usa CONTINUE(run_info, abort_execution=8192); rodando usa
   break() nas duas conexões. Nunca ALTER SYSTEM KILL SESSION. O teardown é
   idempotente e toda saída passa por finally. */

import { DebugClient, type DebugConnection, type DebugStop } from './debugClient';
import {
  parseBacktraceListing,
  parseBacktraceTable,
  type DebugFrame,
} from './debugModel';
import {
  DEBUG_BREAKFLAGS,
  DEBUG_INFO_DEFAULT,
  DEBUG_INFO_OER_BIT,
  DEBUG_TIMEOUT_BEHAVIOUR,
  DebugError,
  type BreakpointInfo,
  type BreakpointSpec,
  type ProgramRef,
  type RunInfoStatus,
} from './shared';
import {
  DebugRegistry,
  createDebugId,
  type DebugEntryIdentity,
} from './debugRegistry';
import { lineIsExecutable, shouldSkipExternal } from './robustness';
import type { TargetValue } from './target';
import { outParameterSlots } from './outValues';

export type DebugSessionIdentity = {
  sessionId: string;
  sid: number | null;
  serial: number | null;
};

export type DebugConnectionHandle = {
  sessionId: string;
  sid: number | null;
  serial: number | null;
  conn: DebugConnection & { break?: () => Promise<unknown> };
  close(): Promise<void>;
};

export type DebugOpenSession = (
  kind: 'target' | 'supervisor',
  debugId: string,
  input: StartDebugInput,
) => Promise<DebugConnectionHandle>;

export type StartDebugInput = {
  tabId: string;
  connectionId: string;
  /** Senha do prompt (quando a conexão salva não tem senha). */
  password?: string | null;
  owner: string;
  name: string;
  type: string;
  subprogram?: string | null;
  /** Tipo de retorno de function (para normalizar BOOLEAN na saída). */
  returnType?: string | null;
  /** Parâmetros originais (nome/modo/tipo) para expor OUT/IN OUT no fim. */
  values?: TargetValue[];
  /** Bloco PL/SQL e binds já montados no main (PRD-004). */
  targetSql: string;
  targetBinds?: Record<string, unknown>;
  breakpoints?: BreakpointSpec[];
  /** OER breakpoints (PRD-006): reaplicados após o SYNCHRONIZE. */
  oerBreakpoints?: number[];
};

export type DebugState = 'starting' | 'suspended' | 'running' | 'closing' | 'ended' | 'closed';

export type AppliedBreakpoint = {
  spec: BreakpointSpec;
  breakpoint: number | null;
  verified: boolean;
  /** true = criado fora de pausa; será aplicado no próximo stop. */
  pending?: boolean;
  /** GET_LINE_MAP: false = linha sem instrução (fantasma). */
  executable?: boolean | null;
};

export type DebugBreakpointOp = 'set' | 'delete' | 'enable' | 'disable';

/** Operação de breakpoint criada fora de pausa; drenada no próximo stop. */
export type PendingBreakpointOp = {
  op: Exclude<DebugBreakpointOp, 'set'>;
  breakpoint: number | null;
  line?: number;
  program: ProgramRef;
};

export type DebugBreakpointResult = {
  breakpoint: number | null;
  verified: boolean;
  reason?: string;
  /** OCTOBASE_DEBUG_LINE_MAP=1: linha tem instrução? null = GET_LINE_MAP indisponível. */
  executable?: boolean | null;
};

export type DebugVariableResult = {
  name: string;
  value: string | null;
  status: string | null;
};

export type DebugBacktraceResult = {
  source: 'listing' | 'table';
  listing: string | null;
  frames: DebugFrame[];
};

export type DebugSessionEntry = DebugEntryIdentity & {
  /** Objeto depurado, para a lista acionável do teto de 3 (PRD-006/FR-5). */
  owner: string;
  name: string;
  state: DebugState;
  oracleDebugSessionId: string | null;
  target: DebugSessionIdentity | null;
  supervisor: DebugSessionIdentity | null;
  runInfo: RunInfoStatus | null;
  lastBreakflags: number | null;
  breakpoints: AppliedBreakpoint[];
  /** OER breakpoints ativos (número do erro, PRD-006/P2). */
  oerBreakpoints: number[];
  /** Schema da sessão alvo: referência do "Ignorar código externo" (P3). */
  targetSchema: string | null;
  /** `delete/enable/disable` criados fora de pausa (aplicados no próximo stop). */
  pendingOps: PendingBreakpointOp[];
  targetHandle: DebugConnectionHandle | null;
  supervisorHandle: DebugConnectionHandle | null;
  /** Execução do bloco do alvo; o resultado guarda `qc_ret` de functions. */
  targetRun: Promise<any> | null;
  targetResult: any;
  targetError: unknown;
  returnType: string | null;
  /** Parâmetros originais, para correlacionar outBinds p1..pN. */
  targetValues: TargetValue[];
  /** Start em voo: Stop/close marca `abortRequested` e aguarda este sinal. */
  startPromise: Promise<void> | null;
  abortRequested: boolean;
};

export type DebugSessionDeps = {
  registry: DebugRegistry<DebugSessionEntry>;
  openSession: DebugOpenSession;
  synchronizeTimeoutMs?: number;
  teardownTimeoutMs?: number;
  /** OCTOBASE_DEBUG_LINE_MAP=1: consulta GET_LINE_MAP ao setar breakpoint (PRD-006/D). */
  lineMapEnabled?: boolean;
  /** Best-effort após o close: detector de sessão octobase:debug-% vazada. */
  afterTeardown?: (entry: {
    debugId: string;
    connectionId: string;
    owner: string;
    name: string;
  }) => void;
  log?: (line: string) => void;
};

export type DebugStartResult = {
  debugId: string;
  oracleDebugSessionId: string;
  target: DebugSessionIdentity;
  supervisor: DebugSessionIdentity;
  /** Primeiro stop do SYNCHRONIZE (linha/unidade para a UI). */
  runInfo: RunInfoStatus;
  /** OER breakpoints efetivamente aplicados (pode excluir recusados). */
  oerBreakpoints: number[];
};

export type StopResult = {
  ok: boolean;
  aborted: boolean;
  targetClosed: boolean;
  supervisorClosed: boolean;
};

export type DebugOutValue = {
  name: string;
  mode: string;
  dataType: string;
  value: unknown;
};
export type DebugContinueResult = {
  debugId: string;
  state: DebugState;
  stop: DebugStop;
  /** `qc_ret` quando o alvo era function e terminou naturalmente. */
  returnValue?: unknown;
  /** Parâmetros OUT/IN OUT no fim natural (nome/modo/tipo/valor). */
  outValues?: DebugOutValue[];
  /** Erro ORA do bloco do alvo, quando ele terminou com exceção. */
  targetError?: string;
};

/** Continue com "Ignorar código externo" (PRD-006/FR-2). */
export type DebugContinueWithSkipResult = DebugContinueResult & {
  /** Último stop externo atravessado (para o aviso único da sessão). */
  skippedExternal?: { owner: string; unit: string | null };
  /** Laço de 20 auto-Continues esgotado: parou e avisa. */
  skipLimit?: boolean;
};

export type DebugOerResult = {
  oers: number[];
  message?: string;
  code?: string;
};

function stateAllowsContinue(state: DebugState): boolean {
  return state !== 'closing' && state !== 'closed';
}

/** Encerramento real do alvo. `reason_finish` (8) com `terminated=0` é o stop
    do Step Out (`break_any_return`): o entrypoint atual terminou, mas o alvo
    continua no chamador — não pode fechar a sessão. */
function isTerminalStop(runInfo: RunInfoStatus): boolean {
  if (Number(runInfo.terminated) === 1) return true;
  return [15, 21, 25].includes(Number(runInfo.reason));
}

const DEFAULT_SYNC_TIMEOUT_MS = 30000;
const DEFAULT_TEARDOWN_TIMEOUT_MS = 3000;
const DEBUG_TIMEOUT_SECONDS = 300;

type StartOutcome =
  | { kind: 'stop'; stop: DebugStop }
  | { kind: 'failed'; error: unknown }
  | { kind: 'exited' }
  | { kind: 'timeout' };

function identityOf(handle: DebugConnectionHandle): DebugSessionIdentity {
  return { sessionId: handle.sessionId, sid: handle.sid, serial: handle.serial };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/** LOB de retorno não atravessa o IPC; lê/trunca no main (PRD-005 exibe). */
async function normalizeReturnValue(value: any): Promise<unknown> {
  if (value && typeof value.getData === 'function') {
    const length = Number(value.length ?? 0);
    const kind = /BLOB/i.test(String(value.constructor?.name ?? '')) ? 'BLOB' : 'CLOB';
    if (kind === 'CLOB') {
      const max = 256000;
      try {
        const text = String(
          (await value.getData(1, Math.min(length || max, max))) ?? '',
        );
        return length > max ? `${text}…` : text;
      } catch {
        return `[CLOB ${Number.isFinite(length) ? length : '?'} caracteres]`;
      }
    }
    return `[BLOB ${Number.isFinite(length) ? length : '?'} bytes]`;
  }
  return value;
}
async function normalizeOutValue(value: any, dataType: string): Promise<unknown> {
  if (value == null) return null;
  if (/^BOOLEAN\b/i.test(dataType)) return Number(value) !== 0;
  return normalizeReturnValue(value);
}

function raceStart(
  synchronize: Promise<DebugStop>,
  targetRun: Promise<unknown>,
  timeoutMs: number,
): Promise<StartOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => finish({ kind: 'timeout' }), timeoutMs);
    function finish(outcome: StartOutcome) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    }
    synchronize.then(
      (stop) => finish({ kind: 'stop', stop }),
      (error) => finish({ kind: 'failed', error }),
    );
    targetRun.then(
      () => finish({ kind: 'exited' }),
      (error) => finish({ kind: 'failed', error }),
    );
  });
}

const TEARDOWNS = new WeakMap<object, Map<string, Promise<StopResult>>>();

function teardownMap(deps: DebugSessionDeps): Map<string, Promise<StopResult>> {
  let map = TEARDOWNS.get(deps.registry);
  if (!map) {
    map = new Map();
    TEARDOWNS.set(deps.registry, map);
  }
  return map;
}

async function breakConnection(
  handle: DebugConnectionHandle | null,
  timeoutMs: number,
): Promise<void> {
  if (!handle?.conn.break) return;
  await withTimeout(
    Promise.resolve(handle.conn.break()).catch(() => undefined),
    timeoutMs,
  );
}

/** DEBUG_OFF é ele próprio depurável (POC/FR-14, B5): inicia no alvo e drena
    o evento na supervisora; sem isso o DEBUG_OFF fica bloqueado esperando
    SYNCHRONIZE e o close do alvo estoura o teto. */
async function debugOffAndDrain(
  target: DebugConnectionHandle | null,
  supervisor: DebugConnectionHandle | null,
  timeoutMs: number,
): Promise<void> {
  if (!target) return;
  const offPromise = new DebugClient(target.conn)
    .debugOff()
    .then(() => undefined, () => undefined);
  if (supervisor) {
    const client = new DebugClient(supervisor.conn);
    const event = await withTimeout(
      client.synchronize(DEBUG_INFO_DEFAULT).catch(() => undefined),
      timeoutMs,
    );
    if (event && Number(event.runInfo.terminated) !== 1) {
      await withTimeout(
        client.continue(event.runInfo, 0, DEBUG_INFO_DEFAULT).catch(() => undefined),
        timeoutMs,
      );
    }
  }
  await withTimeout(offPromise, timeoutMs);
}

/** Fecha handles de um Start cancelado quando o registry já não tem a entrada
    (o teardown concorrente pode tê-la removido). */
async function closeEntryHandles(entry: DebugSessionEntry): Promise<void> {
  const handles = [entry.targetHandle, entry.supervisorHandle].filter(
    (handle): handle is DebugConnectionHandle => handle != null,
  );
  await Promise.allSettled(handles.map((handle) => handle.close()));
}

async function teardown(
  entry: DebugSessionEntry,
  deps: DebugSessionDeps,
  opts: { running: boolean },
): Promise<StopResult> {
  const map = teardownMap(deps);
  const existing = map.get(entry.debugId);
  if (existing) return existing;

  const promise = (async (): Promise<StopResult> => {
    const timeoutMs = deps.teardownTimeoutMs ?? DEFAULT_TEARDOWN_TIMEOUT_MS;
    const target = entry.targetHandle;
    const supervisor = entry.supervisorHandle;
    let aborted = false;
    let targetClosed = false;
    let supervisorClosed = false;

    try {
      if (opts.running) {
        await Promise.all([
          breakConnection(target, timeoutMs),
          breakConnection(supervisor, timeoutMs),
        ]);
      } else if (
        (entry.state === 'suspended' || entry.state === 'closing') &&
        entry.runInfo &&
        supervisor
      ) {
        aborted = true;
        const client = new DebugClient(supervisor.conn);
        const result = await withTimeout(
          client.continue(entry.runInfo, DEBUG_BREAKFLAGS.abortExecution).catch(() => undefined),
          timeoutMs,
        );
        // Se o alvo não respondeu ao CONTINUE(abort) (timeout/erro), B4 manda
        // quebrar as duas conexões antes de seguir o teardown.
        if (!result || result.ret === 31) {
          await Promise.all([
            breakConnection(target, timeoutMs),
            breakConnection(supervisor, timeoutMs),
          ]);
        }
      }

      await debugOffAndDrain(target, supervisor, timeoutMs);
      if (supervisor) {
        const client = new DebugClient(supervisor.conn);
        await withTimeout(client.detach().catch(() => undefined), timeoutMs);
      }
    } finally {
      // `close()` pode estourar o teto; o resultado precisa refletir a
      // confirmação real, não a existência do handle (FR-4/aceite).
      if (target) {
        targetClosed = (await withTimeout(target.close().then(() => true).catch(() => false), timeoutMs)) === true;
        if (targetClosed) entry.targetHandle = null;
      }
      if (supervisor) {
        supervisorClosed = (await withTimeout(supervisor.close().then(() => true).catch(() => false), timeoutMs)) === true;
        if (supervisorClosed) entry.supervisorHandle = null;
      }
      /* PRD-004 Riscos: não considerar encerrado até o close confirmar. Se
         estourou o teto, mantém a entrada em `closing` para retry do Stop; o
         registry só perde a entrada quando as duas conexões confirmam. */
      const closed = (!target || targetClosed) && (!supervisor || supervisorClosed);
      entry.state = closed ? 'closed' : 'closing';
      if (closed) deps.registry.delete(entry.debugId);
      /* Roda também quando o close não confirmou: é justamente o caso em que
         pode haver sessão viva para o detector apontar. */
      if (deps.afterTeardown) {
        try {
          deps.afterTeardown({
            debugId: entry.debugId,
            connectionId: entry.connectionId,
            owner: entry.owner,
            name: entry.name,
          });
        } catch (error) {
          deps.log?.(
            `[debug] afterTeardown falhou: ${
              (error as { message?: string } | null)?.message ?? String(error)
            }`,
          );
        }
      }
    }

    return {
      ok: (!target || targetClosed) && (!supervisor || supervisorClosed),
      aborted,
      targetClosed,
      supervisorClosed,
    };
  })();

  map.set(entry.debugId, promise);
  /* Mantém o resultado de um teardown confirmado para Stop idempotente; se o
     close estourou, remove a entrada para permitir retry (registry `closing`). */
  promise.then(
    (result) => {
      if (result.ok) {
        /* Serve Stop idempotente com um resultado leve: substitui a promise
           original (que fecha sobre `entry` e reteria targetRun/targetResult/
           breakpoints) por uma resolvida só com o StopResult. */
        map.set(entry.debugId, Promise.resolve(result));
      } else {
        map.delete(entry.debugId);
      }
    },
    () => {
      /* close() síncrono que estourou: permite retry e não deixa rejeição
         não tratada (o chamador recebe o erro pelo allSettled). */
      map.delete(entry.debugId);
    },
  );
  return promise;
}

function sameIdentifier(a: unknown, b: unknown): boolean {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
}

function breakpointRowMatches(
  row: Pick<BreakpointInfo, 'owner' | 'name' | 'line'>,
  spec: BreakpointSpec,
): boolean {
  return (
    Number(row.line) === Number(spec.line) &&
    sameIdentifier(row.owner, spec.owner) &&
    sameIdentifier(row.name, spec.name)
  );
}

/** B3/POC: `SET_BREAKPOINT` pode devolver `breakpoint#=0` em package body; o
    slot efetivo é o índice de `SHOW_BREAKPOINTS(table)`. Só deve ser chamado
    com o alvo suspenso (SYNCHRONIZE/CONTINUE ou operação a quente). */
async function resolveBreakpointSlots(
  entry: DebugSessionEntry,
  client: DebugClient,
  deps: DebugSessionDeps,
): Promise<void> {
  const unresolved = entry.breakpoints.filter(
    (item) =>
      item.pending !== true &&
      (item.breakpoint == null || Number(item.breakpoint) <= 0),
  );
  if (!unresolved.length) return;
  let rows: BreakpointInfo[];
  try {
    rows = (await client.showBreakpoints()).breakpoints;
  } catch (error) {
    deps.log?.(
      `[debug] SHOW_BREAKPOINTS indisponível para resolver slot de breakpoint: ${
        (error as { message?: string } | null)?.message ?? String(error)
      }`,
    );
    return;
  }
  for (const item of unresolved) {
    const row = rows.find((candidate) => breakpointRowMatches(candidate, item.spec));
    if (!row) continue;
    item.breakpoint = Number(row.index);
    item.verified = true;
    deps.log?.(
      `[debug] breakpoint ${item.spec.owner}.${item.spec.name}:${item.spec.line} com slot efetivo ${row.index}`,
    );
  }
}

/** Fallback de B3 ("verified vem de SHOW_BREAKPOINTS **ou do primeiro stop**"):
    quando o hit chega com `breakpoint#` positivo, ele é a prova de que o
    breakpoint existe e o número usado por DELETE/ENABLE. */
function reconcileBreakpointFromStop(
  entry: DebugSessionEntry,
  runInfo: RunInfoStatus,
): void {
  const number = Number(runInfo.breakpoint);
  const line = Number(runInfo.line);
  if (!Number.isInteger(number) || number <= 0 || !Number.isInteger(line)) return;
  const owner = runInfo.program.owner;
  const name = runInfo.program.name;
  if (!owner || !name) return;
  const item = entry.breakpoints.find(
    (breakpoint) =>
      breakpoint.pending !== true &&
      Number(breakpoint.spec.line) === line &&
      sameIdentifier(breakpoint.spec.owner, owner) &&
      sameIdentifier(breakpoint.spec.name, name) &&
      (breakpoint.breakpoint == null ||
        Number(breakpoint.breakpoint) <= 0 ||
        Number(breakpoint.breakpoint) === number),
  );
  if (!item) return;
  item.breakpoint = number;
  item.verified = true;
}

async function applyBreakpoints(
  entry: DebugSessionEntry,
  client: DebugClient,
  specs: BreakpointSpec[],
  deps: DebugSessionDeps,
): Promise<void> {
  for (const spec of specs) {
    try {
      const result = await client.setBreakpoint(spec);
      const verified =
        result.ret === 0 && result.breakpoint != null && Number(result.breakpoint) > 0;
      entry.breakpoints.push({
        spec,
        breakpoint: result.breakpoint,
        verified,
      });
      if (!verified) {
        deps.log?.(
          `[debug] breakpoint não verificado ${spec.owner}.${spec.name}:${spec.line} (${result.retName ?? 'sem retorno'})`,
        );
      }
    } catch (error) {
      entry.breakpoints.push({ spec, breakpoint: null, verified: false });
      deps.log?.(
        `[debug] falha ao aplicar breakpoint ${spec.owner}.${spec.name}:${spec.line}: ${
          (error as { message?: string } | null)?.message ?? String(error)
        }`,
      );
    }
  }
  /* B3/POC: package body pode devolver breakpoint#=0 no SET. O slot efetivo
     vem da tabela de SHOW_BREAKPOINTS, consultada com o alvo já suspenso. */
  await resolveBreakpointSlots(entry, client, deps);
}

/** OER breakpoints pedidos no Start: aplicados depois do SYNCHRONIZE. */
async function applyOerBreakpoints(
  entry: DebugSessionEntry,
  client: DebugClient,
  oers: number[] | undefined,
  deps: DebugSessionDeps,
): Promise<void> {
  for (const raw of oers ?? []) {
    const oer = Number(raw);
    if (!Number.isInteger(oer) || oer <= 0 || entry.oerBreakpoints.includes(oer)) continue;
    try {
      const result = await client.setOerBreakpoint(oer);
      if (result.ret === 0) {
        entry.oerBreakpoints.push(oer);
      } else {
        deps.log?.(
          `[debug] OER breakpoint ${oer} não aceito (${result.retName ?? 'sem retorno'})`,
        );
      }
    } catch (error) {
      deps.log?.(
        `[debug] falha ao aplicar OER breakpoint ${oer}: ${
          (error as { message?: string } | null)?.message ?? String(error)
        }`,
      );
    }
  }
}

/** Aplica os breakpoints criados fora de pausa (buffer do `debug:breakpoints`). */
async function flushPendingBreakpoints(
  entry: DebugSessionEntry,
  client: DebugClient,
  deps: DebugSessionDeps,
): Promise<void> {
  for (const item of entry.breakpoints) {
    if (item.pending !== true) continue;
    item.pending = false;
    try {
      const result = await client.setBreakpoint(item.spec);
      throwIfCommunication(result.ret, 'SET_BREAKPOINT');
      item.breakpoint = result.breakpoint;
      item.verified =
        result.ret === 0 && result.breakpoint != null && Number(result.breakpoint) > 0;
      if (!item.verified) {
        deps.log?.(
          `[debug] breakpoint pendente não verificado ${item.spec.owner}.${item.spec.name}:${item.spec.line} (${result.retName ?? 'sem retorno'})`,
        );
      } else if (deps.lineMapEnabled) {
        try {
          const map = await client.getLineMap(item.spec);
          if (map.ret === 0) {
            item.executable = lineIsExecutable(map.linemap, item.spec.line);
          } else {
            deps.log?.(
              `[debug] GET_LINE_MAP indisponível para ${item.spec.owner}.${item.spec.name} (${map.retName ?? 'sem retorno'})`,
            );
          }
        } catch (error) {
          deps.log?.(
            `[debug] GET_LINE_MAP indisponível para ${item.spec.owner}.${item.spec.name}: ${
              (error as { message?: string } | null)?.message ?? String(error)
            }`,
          );
        }
      }
    } catch (error) {
      item.breakpoint = null;
      item.verified = false;
      deps.log?.(
        `[debug] falha ao aplicar breakpoint pendente ${item.spec.owner}.${item.spec.name}:${item.spec.line}: ${
          (error as { message?: string } | null)?.message ?? String(error)
        }`,
      );
    }
  }
  await resolveBreakpointSlots(entry, client, deps);
}

/** Resolve o número do breakpoint por número explícito ou por linha+programa. */
function findBreakpointIndex(
  entry: DebugSessionEntry,
  program: ProgramRef,
  line: number | undefined,
  breakpoint: number | null,
): number {
  /* 0 não é slot válido (POC/B3): package body devolve 0 e o efetivo só vem
     de SHOW_BREAKPOINTS. Nesse caso a identidade é programa + linha. */
  if (breakpoint != null && Number(breakpoint) > 0) {
    return entry.breakpoints.findIndex((b) => b.breakpoint === breakpoint);
  }
  if (line == null) return -1;
  return entry.breakpoints.findIndex(
    (b) =>
      Number(b.spec.line) === Number(line) &&
      sameIdentifier(b.spec.owner, program.owner) &&
      sameIdentifier(b.spec.name, program.name),
  );
}

/** Aplica `delete/enable/disable` criados fora de pausa (FR-14). */
async function flushPendingOps(
  entry: DebugSessionEntry,
  client: DebugClient,
  deps: DebugSessionDeps,
): Promise<void> {
  const ops = entry.pendingOps.splice(0);
  for (const op of ops) {
    const index = findBreakpointIndex(entry, op.program, op.line, op.breakpoint);
    let number = op.breakpoint ?? (index >= 0 ? entry.breakpoints[index].breakpoint : null);
    if (number == null || Number(number) <= 0) {
      /* Slot 0 do package body: resolve pela tabela antes da operação. */
      await resolveBreakpointSlots(entry, client, deps);
      number = op.breakpoint != null && Number(op.breakpoint) > 0
        ? op.breakpoint
        : index >= 0
          ? entry.breakpoints[index].breakpoint
          : null;
    }
    if (number == null || Number(number) <= 0) {
      deps.log?.(
        `[debug] ${op.op} de breakpoint pendente sem número (${op.program.owner}.${op.program.name}:${op.line ?? '?'}); ignorado`,
      );
      continue;
    }
    try {
      if (op.op === 'delete') {
        const result = await client.deleteBreakpoint(number);
        throwIfCommunication(result.ret, 'DELETE_BREAKPOINT');
        /* Só remove do registry quando o Probe confirmou (ou quando ele já
           não tinha o breakpoint). Falha real não pode virar fantasma local. */
        if (index >= 0 && (result.ret === 0 || result.ret === 13)) {
          entry.breakpoints.splice(index, 1);
        }
      } else if (op.op === 'enable') {
        const result = await client.enableBreakpoint(number);
        throwIfCommunication(result.ret, 'ENABLE_BREAKPOINT');
        if (index >= 0) entry.breakpoints[index].verified = result.ret === 0;
      } else {
        const result = await client.disableBreakpoint(number);
        throwIfCommunication(result.ret, 'DISABLE_BREAKPOINT');
        // `verified` aqui significa "operação confirmada" (o modelo não guarda
        // enabled/disabled separado, igual ao caminho síncrono).
        if (index >= 0) entry.breakpoints[index].verified = result.ret === 0;
      }
    } catch (error) {
      deps.log?.(
        `[debug] falha ao aplicar ${op.op} de breakpoint pendente #${number}: ${
          (error as { message?: string } | null)?.message ?? String(error)
        }`,
      );
    }
  }
}

function requireEntry(deps: DebugSessionDeps, debugId: string): DebugSessionEntry {
  const entry = deps.registry.get(debugId);
  if (!entry) {
    throw new DebugError(
      'E_DEBUG_NOT_FOUND',
      'Sessão de debug não encontrada; ela pode ter sido encerrada.',
    );
  }
  return entry;
}

function requireSupervisor(entry: DebugSessionEntry): DebugConnectionHandle {
  if (!entry.supervisorHandle) {
    throw new DebugError(
      'E_DEBUG_NOT_FOUND',
      'Conexão supervisora do debug não está disponível.',
    );
  }
  return entry.supervisorHandle;
}

/** `error_communication=29` em qualquer operação vira erro fatal, para o main
    fazer teardown em vez de devolver um estado fantasma (PRD-006/FR-6). */
function throwIfCommunication(ret: number | null, channel: string): void {
  if (ret !== 29) return;
  throw new DebugError(
    'E_DEBUG_COMMUNICATION',
    `A conexão caiu durante ${channel}; as sessões serão encerradas.`,
  );
}

/**
 * Operações de breakpoint a quente (FR-14). Suspenso ⇒ imediato na
 * supervisora; rodando/starting ⇒ buffer aplicado no próximo stop.
 */
export async function debugBreakpoint(
  deps: DebugSessionDeps,
  debugId: string,
  op: DebugBreakpointOp,
  program: ProgramRef,
  line?: number,
  breakpoint?: number,
): Promise<DebugBreakpointResult> {
  const entry = requireEntry(deps, debugId);
  const supervisor = requireSupervisor(entry);
  const client = new DebugClient(supervisor.conn);

  if (op === 'set') {
    if (!Number.isInteger(line) || Number(line) <= 0) {
      throw new DebugError('E_DEBUG_WRAPPED', 'Linha do breakpoint inválida.');
    }
    const spec: BreakpointSpec = {
      namespace: program.namespace,
      name: program.name,
      owner: program.owner,
      dblink: program.dblink ?? null,
      line: Number(line),
    };
    if (entry.state !== 'suspended') {
      entry.breakpoints.push({ spec, breakpoint: null, verified: false, pending: true });
      return { breakpoint: null, verified: false, reason: 'buffered' };
    }
    const result = await client.setBreakpoint(spec);
    throwIfCommunication(result.ret, 'SET_BREAKPOINT');
    const item: AppliedBreakpoint = {
      spec,
      breakpoint: result.breakpoint,
      verified:
        result.ret === 0 && result.breakpoint != null && Number(result.breakpoint) > 0,
    };
    entry.breakpoints.push(item);
    if (result.ret === 0 && (item.breakpoint == null || Number(item.breakpoint) <= 0)) {
      await resolveBreakpointSlots(entry, client, deps);
    }
    let executable: boolean | null = null;
    if (deps.lineMapEnabled) {
      try {
        const map = await client.getLineMap(spec);
        if (map.ret === 0) {
          executable = lineIsExecutable(map.linemap, Number(line));
        } else {
          deps.log?.(
            `[debug] GET_LINE_MAP indisponível para ${spec.owner}.${spec.name} (${map.retName ?? 'sem retorno'})`,
          );
        }
      } catch (error) {
        deps.log?.(
          `[debug] GET_LINE_MAP indisponível para ${spec.owner}.${spec.name}: ${
            (error as { message?: string } | null)?.message ?? String(error)
          }`,
        );
      }
    }
    const verified = result.ret === 0 && item.breakpoint != null && Number(item.breakpoint) > 0;
    return {
      breakpoint: verified ? item.breakpoint : null,
      verified,
      reason:
        result.retName ??
        (verified ? undefined : 'slot-unresolved'),
      ...(deps.lineMapEnabled ? { executable } : {}),
    };
  }

  if (entry.state !== 'suspended') {
    // Fora de pausa o `SET_BREAKPOINT` é recusado pelo Probe; a operação fica
    // na fila e é drenada no próximo stop (FR-14), inclusive delete/enable/
    // disable — nunca descartar em silêncio.
    entry.pendingOps.push({ op, breakpoint: breakpoint ?? null, line, program });
    return { breakpoint: breakpoint ?? null, verified: false, reason: 'buffered' };
  }

  const index = findBreakpointIndex(entry, program, line, breakpoint ?? null);
  let resolved =
    breakpoint != null && Number(breakpoint) > 0
      ? breakpoint
      : index >= 0
        ? entry.breakpoints[index].breakpoint
        : null;
  if (resolved == null || Number(resolved) <= 0) {
    /* Package body pode ter slot 0; a tabela de SHOW_BREAKPOINTS tem o
       número que DELETE/ENABLE/DISABLE aceitam (B3/POC). */
    await resolveBreakpointSlots(entry, client, deps);
    resolved =
      breakpoint != null && Number(breakpoint) > 0
        ? breakpoint
        : index >= 0
          ? entry.breakpoints[index].breakpoint
          : null;
  }
  if (resolved == null || Number(resolved) <= 0) {
    return { breakpoint: null, verified: false, reason: 'unknown-breakpoint' };
  }

  let ret: number | null = null;
  let retName: string | null = null;
  if (op === 'delete') {
    const result = await client.deleteBreakpoint(resolved);
    throwIfCommunication(result.ret, 'DELETE_BREAKPOINT');
    ret = result.ret;
    retName = result.retName;
  } else {
    const result =
      op === 'enable'
        ? await client.enableBreakpoint(resolved)
        : await client.disableBreakpoint(resolved);
    throwIfCommunication(result.ret, `${op.toUpperCase()}_BREAKPOINT`);
    ret = result.ret;
    retName = result.retName;
  }

  const verified = ret === 0;
  if (op === 'delete' && index >= 0 && (ret === 0 || ret === 13)) {
    entry.breakpoints.splice(index, 1);
  }
  if ((op === 'enable' || op === 'disable') && index >= 0) {
    entry.breakpoints[index].verified = verified;
    if (Number(entry.breakpoints[index].breakpoint) <= 0) {
      entry.breakpoints[index].breakpoint = resolved;
    }
  }
  return { breakpoint: resolved, verified, reason: retName ?? undefined };
}

/** OER breakpoints (PRD-006/FR-1). O número do erro é a identidade do
    breakpoint; duplicado é no-op e remoção de OER ausente devolve
    `error_no_such_breakpt` sem chamar o Probe. Só é aceito suspenso. */
export async function debugOerBreakpoint(
  deps: DebugSessionDeps,
  debugId: string,
  op: 'add' | 'remove' | 'list',
  oer?: number,
): Promise<DebugOerResult> {
  const entry = requireEntry(deps, debugId);
  const current = () => [...entry.oerBreakpoints].sort((a, b) => a - b);
  if (op === 'list') return { oers: current() };
  if (entry.state !== 'suspended') {
    throw new DebugError(
      'E_DEBUG_NOT_SUSPENDED',
      'OER breakpoints só estão disponíveis com a sessão suspensa.',
    );
  }
  const value = Number(oer);
  if (!Number.isInteger(value) || value <= 0 || value > 99999) {
    throw new DebugError(
      'E_DEBUG_WRAPPED',
      'Informe um número ORA positivo (ex.: 1403).',
    );
  }
  const supervisor = requireSupervisor(entry);
  const client = new DebugClient(supervisor.conn);

  if (op === 'add') {
    if (entry.oerBreakpoints.includes(value)) return { oers: current() };
    const result = await client.setOerBreakpoint(value);
    throwIfCommunication(result.ret, 'SET_OER_BREAKPOINT');
    if (result.ret === 0) entry.oerBreakpoints.push(value);
    return {
      oers: current(),
      ...(result.ret === 0 ? {} : { message: result.retName ?? undefined }),
    };
  }

  if (!entry.oerBreakpoints.includes(value)) {
    return { oers: current(), message: 'error_no_such_breakpt' };
  }
  const result = await client.deleteOerBreakpoint(value);
  throwIfCommunication(result.ret, 'DELETE_OER_BREAKPOINT');
  /* error_no_such_breakpt (13) significa que o Probe já não o tinha: a lista
     local também é limpa para não virar estado fantasma. */
  if (result.ret === 0 || result.ret === 13) {
    entry.oerBreakpoints = entry.oerBreakpoints.filter((item) => item !== value);
  }
  return {
    oers: current(),
    ...(result.ret === 0 || result.ret === 13
      ? {}
      : { message: result.retName ?? undefined }),
  };
}

/** `GET_VALUE` para cada nome; status preserva `error_nullvalue` sem lançar. */
export async function debugVariables(
  deps: DebugSessionDeps,
  debugId: string,
  names: string[],
  frame = 0,
): Promise<DebugVariableResult[]> {
  const entry = requireEntry(deps, debugId);
  if (entry.state !== 'suspended') {
    throw new DebugError(
      'E_DEBUG_NOT_SUSPENDED',
      'Variáveis só podem ser lidas com a sessão pausada.',
    );
  }
  const supervisor = requireSupervisor(entry);
  const client = new DebugClient(supervisor.conn);
  const list = names ?? [];
  const out: DebugVariableResult[] = new Array(list.length);
  let next = 0;

  /* Até 8 GET_VALUE concorrentes; um item ruim nunca invalida os demais. */
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= list.length) return;
      const name = list[index];
      try {
        const value = await client.getValue(name, frame);
        if (value.ret === 29) {
          throw new DebugError(
            'E_DEBUG_COMMUNICATION',
            'A conexão caiu ao ler variáveis; as sessões serão encerradas.',
          );
        }
        out[index] = {
          name,
          value: value.value,
          status: value.ret === 0 ? 'success' : value.retName,
        };
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code === 'E_DEBUG_COMMUNICATION') {
          throw error;
        }
        out[index] = { name, value: null, status: 'error_communication' };
      }
    }
  };
  const workers = Math.min(8, list.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

/** Pilha: tabela de frames (nomes/linhas) e fallback para o listing. */
export async function debugBacktrace(
  deps: DebugSessionDeps,
  debugId: string,
): Promise<DebugBacktraceResult> {
  const entry = requireEntry(deps, debugId);
  if (entry.state !== 'suspended') {
    throw new DebugError(
      'E_DEBUG_NOT_SUSPENDED',
      'A pilha só pode ser lida com a sessão pausada.',
    );
  }
  const supervisor = requireSupervisor(entry);
  const client = new DebugClient(supervisor.conn);
  /* O listing de PRINT_BACKTRACE não traz owner/name; a tabela validada no
     POC traz e é o caminho primário. O listing fica como fallback de linhas. */
  const tableListing = await client.printBacktraceTable().catch(() => null);
  const tableFrames = parseBacktraceTable(tableListing);
  if (tableFrames.length) {
    return { source: 'table', listing: tableListing, frames: tableFrames };
  }
  const listing = await client.printBacktrace();
  return {
    source: 'listing',
    listing,
    frames: parseBacktraceListing(listing),
  };
}



export async function startDebugSession(
  deps: DebugSessionDeps,
  input: StartDebugInput,
): Promise<DebugStartResult> {
  if (!input.targetSql || !String(input.targetSql).trim()) {
    throw new DebugError('E_DEBUG_WRAPPED', 'Bloco de execução do alvo não informado.');
  }

  const debugId = createDebugId();
  const entry: DebugSessionEntry = {
    debugId,
    tabId: input.tabId,
    connectionId: input.connectionId,
    owner: input.owner,
    name: input.name,
    state: 'starting',
    oracleDebugSessionId: null,
    target: null,
    supervisor: null,
    runInfo: null,
    lastBreakflags: null,
    breakpoints: [],
    oerBreakpoints: [],
    targetSchema: null,
    pendingOps: [],
    targetHandle: null,
    supervisorHandle: null,
    targetRun: null,
    targetResult: undefined,
    targetError: undefined,
    returnType: input.returnType ?? null,
    targetValues: input.values ?? [],
    startPromise: null,
    abortRequested: false,
  };
  // Reserva a vaga antes de qualquer I/O: o teto é atômico e o quarto start
  // não abre sessões (FR-6).
  deps.registry.add(entry);
  let settleStart!: () => void;
  entry.startPromise = new Promise<void>((resolve) => {
    settleStart = resolve;
  });
  const aborted = () =>
    entry.abortRequested || deps.registry.get(debugId) !== entry;
  const ensureAlive = () => {
    if (aborted()) {
      throw new DebugError(
        'E_DEBUG_ABORTED',
        'Start do debug cancelado antes de assumir a execução.',
      );
    }
  };

  try {
    const target = await deps.openSession('target', debugId, input);
    if (aborted()) {
      await target.close().catch(() => undefined);
      throw new DebugError(
        'E_DEBUG_ABORTED',
        'Start do debug cancelado antes de assumir a execução.',
      );
    }
    entry.targetHandle = target;
    entry.target = identityOf(target);
    const targetClient = new DebugClient(target.conn);

    const oracleDebugSessionId = await targetClient.initialize();
    entry.oracleDebugSessionId = oracleDebugSessionId;
    ensureAlive();
    /* docs/GUIDELINES.md/FR-15: timeout armado nas duas sessões; o behaviour do
       alvo é definido antes do DEBUG_ON. */
    await targetClient.setTimeoutBehaviour(DEBUG_TIMEOUT_BEHAVIOUR.nodebug);
    await targetClient.setTimeout(DEBUG_TIMEOUT_SECONDS);
    await targetClient.debugOn();
    ensureAlive();
    /* Schema do alvo é a referência do "Ignorar código externo" (P3); o
       fallback é o owner do objeto, caso o dicionário não responda. */
    entry.targetSchema = (await targetClient.currentSchema()) ?? input.owner;

    const supervisor = await deps.openSession('supervisor', debugId, input);
    if (aborted()) {
      await supervisor.close().catch(() => undefined);
      throw new DebugError(
        'E_DEBUG_ABORTED',
        'Start do debug cancelado antes de assumir a execução.',
      );
    }
    entry.supervisorHandle = supervisor;
    entry.supervisor = identityOf(supervisor);
    const supervisorClient = new DebugClient(supervisor.conn);
    await supervisorClient.attach(oracleDebugSessionId);
    await supervisorClient.setTimeout(DEBUG_TIMEOUT_SECONDS);
    ensureAlive();

    entry.state = 'running';
    /* Não mantém `input` (que pode conter password) na closure da execução. */
    const targetSql = input.targetSql;
    const targetBinds = input.targetBinds ?? {};
    const targetRun = Promise.resolve().then(() =>
      target.conn.execute(targetSql, targetBinds),
    );
    entry.targetRun = targetRun;
    targetRun.then(
      (result) => {
        entry.targetResult = result;
      },
      (error) => {
        entry.targetError = error;
      },
    );
    const outcome = await raceStart(
      supervisorClient.synchronize(),
      targetRun,
      deps.synchronizeTimeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS,
    );
    ensureAlive();

    if (outcome.kind === 'stop') {
      const stop = outcome.stop;
      if (stop.ret !== 0) {
        entry.state = 'running';
        await teardown(entry, deps, { running: true });
        const code =
          stop.ret === 31
            ? 'E_DEBUG_TIMEOUT'
            : stop.ret === 2 || stop.ret === 3
              ? 'E_DEBUG_NO_DEBUG_INFO'
              : 'E_DEBUG_SYNCHRONIZE';
        throw new DebugError(
          code,
          `SYNCHRONIZE retornou ${stop.retName ?? stop.ret}; o debug não foi iniciado.`,
        );
      }
      const endedReason = isTerminalStop(stop.runInfo);
      if (endedReason) {
        entry.state = 'ended';
        if (entry.targetResult === undefined && entry.targetRun) {
          await withTimeout(entry.targetRun, 200);
        }
        const detail = entry.targetError
          ? String(
              (entry.targetError as { message?: unknown } | null)?.message ??
                entry.targetError,
            )
          : `motivo ${stop.runInfo.reasonName ?? stop.runInfo.reason}`;
        await teardown(entry, deps, { running: false });
        throw new DebugError(
          'E_DEBUG_TARGET_GONE',
          `O alvo terminou antes de o debugger assumir a execução (${detail}); verifique o debug info e a linha de entrada.`,
        );
      }
      entry.runInfo = stop.runInfo;
      await applyBreakpoints(entry, supervisorClient, input.breakpoints ?? [], deps);
      await applyOerBreakpoints(entry, supervisorClient, input.oerBreakpoints, deps);
      /* Um Stop durante applyBreakpoints/applyOerBreakpoints faz o teardown e
         tira a entrada do registry; sem esta checagem o Start escreveria
         `suspended` por cima de `closed` e devolveria "ok" para uma sessão morta. */
      ensureAlive();
      entry.state = 'suspended';
      return {
        debugId,
        oracleDebugSessionId,
        target: identityOf(target),
        supervisor: identityOf(supervisor),
        runInfo: stop.runInfo,
        oerBreakpoints: [...entry.oerBreakpoints],
      };
    }

    if (outcome.kind === 'timeout') {
      entry.state = 'running';
      await teardown(entry, deps, { running: true });
      throw new DebugError(
        'E_DEBUG_TIMEOUT',
        'SYNCHRONIZE não respondeu em 30 s. O alvo pode ter encerrado ou estar sem debug info; as sessões foram fechadas.',
      );
    }

    entry.state = 'ended';
    await teardown(entry, deps, { running: false });

    if (outcome.kind === 'failed') throw outcome.error;
    throw new DebugError(
      'E_DEBUG_TARGET_GONE',
      'O alvo terminou antes do entry do debugger. Verifique se o objeto está válido e compilado com debug info.',
    );
  } catch (error) {
    if (deps.registry.has(debugId)) {
      entry.state = entry.state === 'suspended' ? 'ended' : entry.state;
      await teardown(entry, deps, { running: entry.state === 'running' });
      /* Se o close não confirmou, a entrada fica `closing`; expõe o id para o
         renderer poder oferecer retry do Stop (PRD-004). */
      if (deps.registry.has(debugId)) {
        (error as { debugId?: string }).debugId = debugId;
      }
    } else {
      /* Stop/reload concorrente já removeu a entrada: fecha qualquer handle
         que o Start tenha aberto depois do teardown. */
      await closeEntryHandles(entry);
    }
    throw error;
  } finally {
    settleStart();
  }
}

/**
 * Retoma a execução de uma sessão pausada (`CONTINUE`). Stepping é o mesmo
 * caminho com `breakflags` (`nextLine`/`anyCall`/`return`/`exception`).
 *
 * Nunca envia `CONTINUE(0)`: exige o `run_info` real do registry e estado
 * `suspended`. Atualiza `runInfo` com o novo stop; `reason_knl_exit` ou
 * `terminated=1` encerram a sessão. Se o Probe não confirmar a pausa
 * (`error_timeout`), a sessão volta a `running` para que o Encerrar possa
 * quebrar as conexões.
 */
export async function continueDebugSession(
  deps: DebugSessionDeps,
  debugId: string,
  breakflags: number = 0,
  infoRequested: number = DEBUG_INFO_DEFAULT,
): Promise<DebugContinueResult> {
  const entry = deps.registry.get(debugId);
  if (!entry) {
    throw new DebugError(
      'E_DEBUG_NOT_FOUND',
      'Sessão de debug não encontrada; ela pode ter sido encerrada.',
    );
  }
  if (entry.state !== 'suspended' || !entry.runInfo || !entry.supervisorHandle) {
    throw new DebugError(
      'E_DEBUG_NOT_SUSPENDED',
      'A sessão não está pausada; não há run_info para continuar. CONTINUE(0) nunca é enviado.',
    );
  }

  const client = new DebugClient(entry.supervisorHandle.conn);
  entry.lastBreakflags = breakflags;
  entry.state = 'running';

  /* Com OER ativo o CONTINUE precisa de info_getOerInfo (bit 32), mesmo que o
     chamador não tenha pedido break_exception (PRD-006/FR-1). */
  const effectiveInfoRequested =
    entry.oerBreakpoints.length > 0
      ? infoRequested | DEBUG_INFO_OER_BIT
      : infoRequested;

  let stop: DebugStop;
  try {
    stop = await client.continue(entry.runInfo, breakflags, effectiveInfoRequested);
  } catch (error) {
    // Falha de driver (não retorno do Probe): a pausa anterior continua válida,
    // salvo se um Stop concorrente já levou a entrada para closing/closed.
    if (stateAllowsContinue(entry.state)) {
      entry.state = 'suspended';
    }
    throw error;
  }

  entry.runInfo = stop.runInfo;

  if (stop.ret === 31) {
    // error_timeout: o alvo pode seguir rodando; Encerrar usará break().
    if (stateAllowsContinue(entry.state)) {
      entry.state = 'running';
    }
    throw new DebugError(
      'E_DEBUG_TIMEOUT',
      'CONTINUE não retornou a tempo; a pausa não foi confirmada. Encerre o debug para interromper a execução.',
    );
  }
  if (stop.ret === 29) {
    /* error_communication: o alvo/supervisora perderam a conexão; o chamador
       faz teardown (PRD-006/FR-6). */
    if (stateAllowsContinue(entry.state)) {
      entry.state = 'running';
    }
    throw new DebugError(
      'E_DEBUG_COMMUNICATION',
      'A conexão caiu durante o CONTINUE; as sessões serão encerradas.',
    );
  }
  if (stop.ret !== 0) {
    if (stateAllowsContinue(entry.state)) {
      entry.state = 'running';
    }
    throw new DebugError(
      'E_DEBUG_CONTINUE',
      `CONTINUE retornou ${stop.retName ?? stop.ret}; a pausa não foi confirmada.`,
    );
  }

  const ended = isTerminalStop(stop.runInfo);
  reconcileBreakpointFromStop(entry, stop.runInfo);
  if (ended) {
    if (stateAllowsContinue(entry.state)) {
      entry.state = 'ended';
    }
    /* O bloco do alvo terminou; espera curta para capturar `qc_ret` de uma
       function antes do teardown fechar a conexão. */
    if (entry.targetResult === undefined && entry.targetRun) {
      await withTimeout(entry.targetRun, 200);
    }
    const outBinds = entry.targetResult?.outBinds;
    const outValues = await Promise.all(
      outParameterSlots(entry.targetValues).map(async slot => ({
        name: slot.name,
        mode: slot.mode,
        dataType: slot.dataType,
        value: await normalizeOutValue(
          outBinds?.[slot.bindName] ?? outBinds?.[slot.bindName.toUpperCase()],
          slot.dataType,
        ),
      })),
    );
    let returnValue = await normalizeReturnValue(outBinds?.qc_ret ?? outBinds?.QC_RET);
    if (
      returnValue != null &&
      /^BOOLEAN\b/i.test(String(entry.returnType ?? ''))
    ) {
      returnValue = Number(returnValue) !== 0;
    }
    const targetError =
      entry.targetError == null
        ? undefined
        : String(
            (entry.targetError as { message?: unknown } | null)?.message ??
              entry.targetError,
          );
    /* Encerramento natural também faz teardown (FR-10): nenhuma sessão
       alvo/supervisora fica viva após o fim da execução. */
    await teardown(entry, deps, { running: false });
    return {
      debugId,
      state: 'ended',
      stop,
      ...(returnValue !== undefined ? { returnValue } : {}),
      ...(outValues.length ? { outValues } : {}),
      ...(targetError ? { targetError } : {}),
    };
  }
  if (stateAllowsContinue(entry.state)) {
    entry.state = 'suspended';
    await flushPendingBreakpoints(entry, client, deps);
    await flushPendingOps(entry, client, deps);
  }
  return { debugId, state: entry.state, stop };
}

/** Continue com "Ignorar código externo" (PRD-006/FR-2): atravessa stops cujo
    owner difere do schema alvo, preservando breakflags/máscara, com teto de 20
    iterações. Owner NULL (cursor blocks), OER e exceções nunca são pulados. */
export async function continueDebugSessionWithSkip(
  deps: DebugSessionDeps,
  debugId: string,
  breakflags: number = 0,
  infoRequested: number = DEBUG_INFO_DEFAULT,
  skipExternal = true,
): Promise<DebugContinueWithSkipResult> {
  let skippedExternal: { owner: string; unit: string | null } | undefined;
  let last: DebugContinueResult | null = null;

  for (let iteration = 0; iteration < 20; iteration++) {
    const result = await continueDebugSession(deps, debugId, breakflags, infoRequested);
    last = result;
    const withSkip = (): DebugContinueWithSkipResult => ({
      ...result,
      ...(skippedExternal ? { skippedExternal } : {}),
    });
    if (result.state !== 'suspended' || !skipExternal) return withSkip();

    const reason = Number(result.stop.runInfo.reason);
    /* OER (26), exceção (11) e handler (16) são paradas explícitas. */
    if ([11, 16, 26].includes(reason)) return withSkip();

    const owner = result.stop.runInfo.program.owner;
    const entry = deps.registry.get(debugId);
    const targetSchema = entry?.targetSchema ?? null;
    if (!shouldSkipExternal(owner, targetSchema, reason)) return withSkip();

    skippedExternal = {
      owner: String(owner),
      unit: result.stop.runInfo.program.name ?? null,
    };
  }

  return {
    ...(last as DebugContinueResult),
    ...(skippedExternal ? { skippedExternal } : {}),
    skipLimit: true,
  };
}

export async function stopDebugSession(
  deps: DebugSessionDeps,
  debugId: string,
): Promise<StopResult> {
  const entry = deps.registry.get(debugId);
  if (!entry) {
    const existing = teardownMap(deps).get(debugId);
    if (existing) return existing;
    return {
      ok: true,
      aborted: false,
      targetClosed: false,
      supervisorClosed: false,
    };
  }
  /* Start em voo: marca o cancelamento e espera o Start fechar o que abriu.
     Sem isso, um Stop/close durante `openSession` deixaria alvo/supervisora
     órfãos (PRD-006/FR-3/FR-4). */
  if (entry.state === 'starting') {
    entry.abortRequested = true;
    await withTimeout(
      entry.startPromise ?? Promise.resolve(),
      deps.teardownTimeoutMs ?? DEFAULT_TEARDOWN_TIMEOUT_MS,
    );
    if (!deps.registry.has(debugId)) {
      return {
        ok: true,
        aborted: true,
        targetClosed: true,
        supervisorClosed: true,
      };
    }
  }
  const running = entry.state === 'running' || entry.state === 'starting';
  return teardown(entry, deps, { running });
}

export async function closeAllDebugSessions(deps: DebugSessionDeps): Promise<number> {
  const entries = deps.registry.values();
  /* Uma falha individual de close não pode impedir o teardown das demais
     (PRD-006/FR-3/FR-4). O retorno conta somente as entradas efetivamente
     removidas do registry (close confirmado). */
  await Promise.allSettled(entries.map((entry) => stopDebugSession(deps, entry.debugId)));
  return entries.filter((entry) => !deps.registry.has(entry.debugId)).length;
}
