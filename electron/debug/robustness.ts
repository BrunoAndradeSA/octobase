/* Guards puros de robustez do debug (PRD-006).

   Sem Electron/Oracle: shutdown com teto, detector de reload/crash do
   renderer, aviso de vazamento, classificação de erro de comunicação,
   "Ignorar código externo" e leitura do bitmap de GET_LINE_MAP. O main só
   faz a cola de IPC/eventos; a lógica fica testável aqui. */

export type ShutdownOptions = {
  abortDebugs: () => Promise<number>;
  closeSessions: () => Promise<number>;
  /** Teto de cada fase (PRD-006/FR-4). */
  timeoutMs?: number;
  log?: (line: string) => void;
};

export type ShutdownResult = {
  debugs: number;
  sessions: number;
  timedOut: boolean;
};

type Phase<T> = { ok: true; value: T } | { ok: false; timedOut: boolean };

function phaseWithTimeout<T>(promise: Promise<T>, ms: number): Promise<Phase<T>> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, timedOut: true });
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: true, value });
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, timedOut: false });
      },
    );
  });
}

/** Ordem do before-quit (FR-4): debugs primeiro (DETACH depende do alvo vivo),
    depois as sessões; falha/teto de uma fase nunca pula a seguinte. */
export async function shutdownSequence(
  opts: ShutdownOptions,
): Promise<ShutdownResult> {
  const timeoutMs = opts.timeoutMs ?? 3000;
  const debugPhase = await phaseWithTimeout(
    Promise.resolve().then(opts.abortDebugs).catch(() => 0),
    timeoutMs,
  );
  const sessionPhase = await phaseWithTimeout(
    Promise.resolve().then(opts.closeSessions).catch(() => 0),
    timeoutMs,
  );
  const debugs = debugPhase.ok ? Number(debugPhase.value) || 0 : 0;
  const sessions = sessionPhase.ok ? Number(sessionPhase.value) || 0 : 0;
  const timedOut = !debugPhase.ok && debugPhase.timedOut ||
    !sessionPhase.ok && sessionPhase.timedOut;
  opts.log?.(
    `OctoBase encerrado: ${sessions} sessões fechadas, ${debugs} debugs abortados`,
  );
  return { debugs, sessions, timedOut };
}

export type WebContentsLike = {
  on(event: string, listener: (...args: unknown[]) => void): void;
  removeListener(event: string, listener: (...args: unknown[]) => void): void;
};

export type ReloadAbortReason = 'reload' | 'render-process-gone' | 'destroyed';

/** Aborta todos os debugs no reload/crash do renderer (PRD-006/R2/FR-4).
    O load inicial não conta como reload; após um abort, o guard só volta a
    disparar quando um novo load terminar. */
export function installDebugReloadGuard(
  webContents: WebContentsLike,
  abortAll: (reason: ReloadAbortReason) => void,
): () => void {
  let loaded = false;
  let aborted = false;

  const onFinish = () => {
    loaded = true;
    aborted = false;
  };
  const onStart = () => {
    if (!loaded || aborted) return;
    aborted = true;
    abortAll('reload');
  };
  const onGone = () => {
    if (aborted) return;
    aborted = true;
    abortAll('render-process-gone');
  };
  const onDestroyed = () => {
    if (aborted) return;
    aborted = true;
    abortAll('destroyed');
  };

  webContents.on('did-finish-load', onFinish);
  webContents.on('did-start-loading', onStart);
  webContents.on('render-process-gone', onGone);
  webContents.on('destroyed', onDestroyed);

  return () => {
    webContents.removeListener('did-finish-load', onFinish);
    webContents.removeListener('did-start-loading', onStart);
    webContents.removeListener('render-process-gone', onGone);
    webContents.removeListener('destroyed', onDestroyed);
  };
}

/** Sessões `octobase:debug-%` remanescentes após o teardown (FR-4). */
export function debugLeakWarning(
  count: number,
  debugId: string,
): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return `[debug] vazamento: ${count} sessão(ões) octobase:debug-% ainda viva(s) após o teardown de ${debugId}.`;
}

/** Queda/timeout de comunicação: o main faz teardown e a UI não fica presa
    em "executando…" (PRD-006/FR-6). */
export function isCommunicationError(error: unknown): boolean {
  const err = error as { code?: unknown; message?: unknown } | null | undefined;
  if (!err) return false;
  const code = String(err.code ?? '');
  if (code === 'E_DEBUG_TIMEOUT' || code === 'E_DEBUG_COMMUNICATION') return true;
  const message = String(err.message ?? '');
  if (
    /ORA-(03113|03114|03135|03106|12537|12547|12570|12571)\b/i.test(message)
  ) {
    return true;
  }
  return /communication channel|not connected to ORACLE|connection closed|connection lost/i.test(
    message,
  );
}

/** Regra do P3: nunca pula o próprio schema, owner NULL, OER ou exceção. */
export function shouldSkipExternal(
  owner: string | null | undefined,
  targetSchema: string | null | undefined,
  reason: number | null | undefined,
): boolean {
  if (!owner || !targetSchema) return false;
  if ([11, 16, 26].includes(Number(reason))) return false;
  return String(owner).toUpperCase() !== String(targetSchema).toUpperCase();
}

/** GET_LINE_MAP devolve um bitmap RAW; o primeiro bit é a linha 1, MSB
    primeiro. Fora do mapa devolve `null` (best-effort, PRD-006/D). */
export function lineIsExecutable(
  linemap: Buffer | Uint8Array | null | undefined,
  line: number,
): boolean | null {
  if (linemap == null) return null;
  const bytes = Buffer.isBuffer(linemap) ? linemap : Buffer.from(linemap);
  if (!Number.isInteger(line) || line <= 0) return null;
  const index = line - 1;
  const byte = index >> 3;
  if (byte >= bytes.length) return null;
  const bit = 7 - (index & 7);
  return (bytes[byte] & (1 << bit)) !== 0;
}