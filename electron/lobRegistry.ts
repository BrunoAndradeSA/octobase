/* ============================================================================
   Registry de LOBs por sessão do editor SQL.

   A execução registra o handle/valor e devolve um token opaco ao renderer.
   O conteúdo só é lido quando o usuário clica na célula. O registry é
   descartável: fechar a sessão (ou exceder os limites) invalida os tokens.
   ========================================================================== */
import { randomUUID } from 'node:crypto';
import type { LobKind, LobRef } from './lobContent';

export type LobEntry = {
  token: string;
  sessionId: string;
  kind: LobKind;
  /** Bytes para BLOB; caracteres para CLOB/NCLOB. */
  size: number;
  text?: string;
  buffer?: Buffer;
  lob?: any;
};

export type LobRegistryOptions = {
  maxEntriesPerSession?: number;
  maxTextBytesPerSession?: number;
};

type SessionBucket = {
  entries: Map<string, LobEntry>;
  textBytes: number;
};

const DEFAULT_MAX_ENTRIES = 5_000;
const DEFAULT_MAX_TEXT_BYTES = 32 * 1024 * 1024;

function entryBytes(entry: LobEntry): number {
  if (entry.text != null) return Buffer.byteLength(entry.text, 'utf8');
  if (entry.buffer) return entry.buffer.length;
  return 0;
}

function isLobHandle(value: unknown): value is { length?: unknown; getData: () => unknown } {
  return Boolean(value) && typeof (value as any).getData === 'function';
}

/** Fecha o locator descartado; o driver libera o handle OCI sem esperar o GC. */
function disposeEntry(entry: LobEntry): void {
  if (entry.lob && typeof entry.lob.destroy === 'function') {
    try {
      /* destroy() pode emitir 'error' se a conexão já estiver caindo. */
      if (typeof entry.lob.once === 'function') entry.lob.once('error', () => {});
      entry.lob.destroy();
    } catch {
      /* handle já fechado/expirado */
    }
  }
}

export class LobRegistry {
  private readonly maxEntries: number;
  private readonly maxTextBytes: number;
  private readonly buckets = new Map<string, SessionBucket>();

  constructor(options: LobRegistryOptions = {}) {
    this.maxEntries = Math.max(1, Number(options.maxEntriesPerSession) || DEFAULT_MAX_ENTRIES);
    this.maxTextBytes = Math.max(1, Number(options.maxTextBytesPerSession) || DEFAULT_MAX_TEXT_BYTES);
  }

  register(sessionId: string, kind: LobKind, value: unknown): LobRef | null {
    if (!sessionId || value == null) return null;

    let entry: LobEntry;
    if (typeof value === 'string') {
      entry = {
        token: randomUUID(),
        sessionId,
        kind,
        size: value.length,
        text: value,
      };
    } else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
      entry = {
        token: randomUUID(),
        sessionId,
        kind: 'BLOB',
        size: value.length,
        buffer: value,
      };
    } else if (isLobHandle(value)) {
      entry = {
        token: randomUUID(),
        sessionId,
        kind,
        size: Math.max(0, Number((value as any).length) || 0),
        lob: value,
      };
    } else {
      return null;
    }

    const bucket = this.bucketOf(sessionId);
    bucket.entries.set(entry.token, entry);
    bucket.textBytes += entryBytes(entry);
    this.evict(bucket);

    /* Se a própria entrada recém-criada foi descartada (texto sozinho acima do
       orçamento), o token já nasce inválido. Melhor devolver null e deixar a
       célula mostrar o fallback do que prometer um link quebrado. */
    if (!bucket.entries.has(entry.token)) return null;

    return { __qcLob: entry.token, kind: entry.kind, size: entry.size };
  }

  get(sessionId: string, token: string): LobEntry | null {
    if (!sessionId || !token) return null;
    return this.buckets.get(sessionId)?.entries.get(token) ?? null;
  }

  dropSession(sessionId: string): void {
    const bucket = this.buckets.get(sessionId);
    if (bucket) {
      for (const entry of bucket.entries.values()) disposeEntry(entry);
      bucket.entries.clear();
    }
    this.buckets.delete(sessionId);
  }

  clear(): void {
    for (const sessionId of [...this.buckets.keys()]) this.dropSession(sessionId);
  }

  stats(sessionId: string): { entries: number; textBytes: number } {
    const bucket = this.buckets.get(sessionId);
    return bucket
      ? { entries: bucket.entries.size, textBytes: bucket.textBytes }
      : { entries: 0, textBytes: 0 };
  }

  private bucketOf(sessionId: string): SessionBucket {
    let bucket = this.buckets.get(sessionId);
    if (!bucket) {
      bucket = { entries: new Map(), textBytes: 0 };
      this.buckets.set(sessionId, bucket);
    }
    return bucket;
  }

  private evict(bucket: SessionBucket): void {
    /* Map preserva a ordem de inserção: o primeiro token é sempre o mais
       antigo, sem varredura nem ordenação. */
    while (
      bucket.entries.size > this.maxEntries || bucket.textBytes > this.maxTextBytes
    ) {
      const oldest = bucket.entries.values().next().value as LobEntry | undefined;
      if (!oldest) break;
      bucket.entries.delete(oldest.token);
      bucket.textBytes -= entryBytes(oldest);
      disposeEntry(oldest);
    }
  }
}

/** Instância única do processo principal; o renderer nunca a importa. */
export const lobRegistry = new LobRegistry();
