/* Scheduler puro do commit throttled do SQL Editor (extraído de src/App.tsx).
   Regras: o commit pendente carrega o id capturado na tecla; um commit com id
   diferente faz flush do pendente anterior antes de armar a nova janela; o
   timer só é rearmado quando não há janela em curso (throttle trailing).
   `apply` é a única dependência externa; o agendamento é injetável para testes
   determinísticos. */
export interface SqlCommit {
  id: string | null;
  value: string;
}

export interface SqlCommitSchedulerOptions {
  apply: (commit: SqlCommit) => void;
  delay?: number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export interface SqlCommitScheduler {
  commit: (commit: SqlCommit) => void;
  flush: () => void;
  discard: () => void;
  dispose: () => void;
}

export function createSqlCommitScheduler(options: SqlCommitSchedulerOptions): SqlCommitScheduler {
  const { apply, delay = 150 } = options;
  const schedule = options.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = options.cancel ?? ((handle: unknown) => clearTimeout(handle as NodeJS.Timeout));

  let timer: unknown = null;
  let pending: SqlCommit | null = null;

  function clearTimer(): void {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  }

  function flush(): void {
    clearTimer();
    const p = pending;
    pending = null;
    if (p) apply(p);
  }

  function discard(): void {
    clearTimer();
    pending = null;
  }

  return {
    commit(commit: SqlCommit): void {
      if (pending && pending.id !== commit.id) flush();
      pending = commit;
      if (timer !== null) return;
      timer = schedule(() => {
        timer = null;
        const p = pending;
        pending = null;
        if (p) apply(p);
      }, delay);
    },
    flush,
    discard,
    dispose(): void {
      clearTimer();
      pending = null;
    },
  };
}
