/* Tokens curtos para arquivos escolhidos no diálogo nativo do BLOB. O renderer
   nunca recebe o caminho antes do "Aplicar"; o token é de uso único e expira. */

import { randomUUID } from 'node:crypto';

export const BLOB_FILE_MAX_BYTES = 512 * 1024 * 1024;
export const BLOB_FILE_TTL_MS = 10 * 60 * 1000;

export type BlobFileEntry = {
  path: string;
  name: string;
  size: number;
};

type StoredBlobFile = BlobFileEntry & {
  sessionId: string;
  createdAt: number;
};

export class BlobFileRegistry {
  private readonly entries = new Map<string, StoredBlobFile>();

  get size(): number {
    return this.entries.size;
  }

  add(
    sessionId: string,
    entry: BlobFileEntry,
    now: number = Date.now(),
  ): string {
    this.prune(now);
    if (!entry?.path || !entry.name) throw new Error('Arquivo inválido.');
    if (entry.size > BLOB_FILE_MAX_BYTES) {
      throw new Error('Arquivo excede o limite de 512 MiB para upload de BLOB.');
    }
    const token = `bf-${randomUUID()}`;
    this.entries.set(token, {
      path: entry.path,
      name: entry.name,
      size: entry.size,
      sessionId: String(sessionId ?? ''),
      createdAt: now,
    });
    return token;
  }

  /** Lê o arquivo sem consumir (permite tentar o post de novo após erro). */
  peek(
    token: string,
    sessionId: string,
    now: number = Date.now(),
  ): BlobFileEntry {
    const entry = this.entries.get(String(token ?? ''));
    if (!entry || entry.sessionId !== String(sessionId ?? '')) {
      throw new Error('Arquivo do upload não está mais disponível; escolha novamente.');
    }
    if (now - entry.createdAt > BLOB_FILE_TTL_MS) {
      this.entries.delete(String(token));
      throw new Error('O token do arquivo expirou; escolha o arquivo novamente.');
    }
    return { path: entry.path, name: entry.name, size: entry.size };
  }

  /** Consome o token depois do UPDATE bem-sucedido. */
  consume(token: string, sessionId: string): void {
    const key = String(token ?? '');
    const entry = this.entries.get(key);
    if (!entry || entry.sessionId !== String(sessionId ?? '')) return;
    this.entries.delete(key);
  }

  /** Uso único: peek + consume. */
  take(
    token: string,
    sessionId: string,
    now: number = Date.now(),
  ): BlobFileEntry {
    const entry = this.peek(token, sessionId, now);
    this.consume(token, sessionId);
    return entry;
  }

  /** Remove tokens vencidos que nunca foram consumidos. */
  prune(now: number = Date.now()): number {
    let removed = 0;
    for (const [token, entry] of this.entries) {
      if (now - entry.createdAt <= BLOB_FILE_TTL_MS) continue;
      this.entries.delete(token);
      removed++;
    }
    return removed;
  }

  dropSession(sessionId: string): number {
    const target = String(sessionId ?? '');
    let removed = 0;
    for (const [token, entry] of this.entries) {
      if (entry.sessionId !== target) continue;
      this.entries.delete(token);
      removed++;
    }
    return removed;
  }

  clear(): void {
    this.entries.clear();
  }
}
