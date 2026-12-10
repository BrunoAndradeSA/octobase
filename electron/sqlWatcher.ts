/* Watcher dos arquivos .sql abertos (M10).
 *
 * O renderer registra o arquivo da aba ativa e recebe um push quando ele muda
 * no disco. Observamos o **diretório** (e não o inode): o save atômico do
 * OctoBase e de vários editores troca o arquivo por rename, o que invalidaria
 * um watch preso ao inode antigo. O nome é filtrado pelo basename.
 *
 * O relógio/fs são injetáveis para teste; o main usa o adaptador Node. Eventos
 * do próprio save são suprimidos por alguns instantes via `markSaved`. */

import fs from 'node:fs';
import path from 'node:path';

export type SqlWatchNotice = {
  path: string;
  mtimeMs: number;
  size: number;
  removed: boolean;
};

export type SqlWatchResult = {
  ok: boolean;
  mtimeMs?: number;
  size?: number;
  /** O arquivo não existia no momento do registro (o diretório segue observado). */
  missing?: boolean;
  error?: string;
};

type StatLike = { mtimeMs: number; size: number };
type WatchHandle = { close(): void };

export type SqlWatchAdapter = {
  watch(
    dir: string,
    listener: (eventType: string, filename: string | Buffer | null) => void,
  ): WatchHandle;
  stat(file: string): StatLike | null;
  now(): number;
  schedule(callback: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
};

export function createNodeSqlWatchAdapter(): SqlWatchAdapter {
  return {
    watch(dir, listener) {
      const watcher = fs.watch(dir, { persistent: false }, listener);
      /* FSWatcher é EventEmitter: um 'error' sem listener derrubaria o main. */
      watcher.on('error', () => {
        try {
          watcher.close();
        } catch {
          /* já encerrado */
        }
      });
      return watcher;
    },
    stat(file) {
      try {
        const stat = fs.statSync(file);
        return stat.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : null;
      } catch {
        return null;
      }
    },
    now: () => Date.now(),
    schedule: (callback, ms) => setTimeout(callback, ms),
    cancel: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
}

type Entry = {
  file: string;
  watcher: WatchHandle;
  timer: unknown | null;
  lastMtime: number;
  missing: boolean;
  suppressUntil: number;
};

export class SqlFileWatcher {
  private readonly entries = new Map<number, Entry>();

  constructor(
    private readonly adapter: SqlWatchAdapter,
    private readonly notify: (subscriberId: number, notice: SqlWatchNotice) => void,
    private readonly debounceMs = 120,
    private readonly suppressMs = 1_000,
  ) {}

  /** Troca o arquivo observado por assinante; `file` sempre é absoluto/real. */
  watch(subscriberId: number, file: string): SqlWatchResult {
    this.unwatch(subscriberId);
    const initial = this.adapter.stat(file);
    const dir = path.dirname(file);
    let watcher: WatchHandle;
    try {
      watcher = this.adapter.watch(dir, (_eventType, filename) =>
        this.onFsEvent(subscriberId, filename),
      );
    } catch (error) {
      return {
        ok: false,
        error: String((error as { message?: unknown } | null)?.message ?? error),
      };
    }
    this.entries.set(subscriberId, {
      file,
      watcher,
      timer: null,
      lastMtime: initial?.mtimeMs ?? 0,
      missing: initial === null,
      suppressUntil: 0,
    });
    if (!initial) return { ok: false, missing: true, error: 'Arquivo SQL indisponível no disco.' };
    return { ok: true, mtimeMs: initial.mtimeMs, size: initial.size };
  }

  unwatch(subscriberId: number): void {
    const entry = this.entries.get(subscriberId);
    if (!entry) return;
    if (entry.timer !== null) this.adapter.cancel(entry.timer);
    try {
      entry.watcher.close();
    } catch {
      /* watcher já encerrado */
    }
    this.entries.delete(subscriberId);
  }

  /** Save feito pelo próprio app: o rename não pode virar aviso de alteração. */
  markSaved(file: string, mtimeMs: number): void {
    for (const entry of this.entries.values()) {
      if (entry.file !== file) continue;
      entry.lastMtime = mtimeMs;
      entry.suppressUntil = this.adapter.now() + this.suppressMs;
      entry.missing = false;
    }
  }

  closeAll(): void {
    for (const id of [...this.entries.keys()]) this.unwatch(id);
  }

  private onFsEvent(subscriberId: number, filename: string | Buffer | null): void {
    const entry = this.entries.get(subscriberId);
    if (!entry) return;
    if (filename != null) {
      const changed = path.basename(String(filename));
      if (changed !== path.basename(entry.file)) return;
    }
    if (entry.timer !== null) this.adapter.cancel(entry.timer);
    entry.timer = this.adapter.schedule(() => {
      entry.timer = null;
      this.check(subscriberId);
    }, this.debounceMs);
  }

  private check(subscriberId: number): void {
    const entry = this.entries.get(subscriberId);
    if (!entry) return;
    const stat = this.adapter.stat(entry.file);
    if (!stat) {
      /* Remoção repetida (ou arquivo que já nasceu ausente) avisa uma vez. */
      if (!entry.missing) {
        entry.missing = true;
        this.notify(subscriberId, {
          path: entry.file,
          mtimeMs: 0,
          size: 0,
          removed: true,
        });
      }
      return;
    }
    entry.missing = false;
    if (this.adapter.now() < entry.suppressUntil) {
      entry.lastMtime = stat.mtimeMs;
      return;
    }
    if (stat.mtimeMs <= entry.lastMtime + 1) return;
    entry.lastMtime = stat.mtimeMs;
    this.notify(subscriberId, {
      path: entry.file,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      removed: false,
    });
  }
}
