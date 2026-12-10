/* Registry de debugs ativos (FR-4/FR-6).

   Um `debugId` por aba; teto de 3 debugs simultâneos. A entrada guarda as
   identidades do alvo/supervisor, o último `run_info` e os breakpoints. A
   remoção só acontece depois que o teardown resolve (ou pelo teto de tempo no
   `debugSession`). */

import { randomUUID } from 'node:crypto';
import { DebugError } from './shared';

export const DEBUG_MAX_SESSIONS = 3;

export type DebugEntryIdentity = {
  debugId: string;
  tabId: string;
  connectionId: string;
};

export function createDebugId(): string {
  return `dbg_${randomUUID()}`;
}

export class DebugRegistry<T extends DebugEntryIdentity> {
  private readonly entries = new Map<string, T>();

  get size(): number {
    return this.entries.size;
  }

  add(entry: T): void {
    if (this.entries.has(entry.debugId)) {
      throw new DebugError(
        'E_DEBUG_LIMIT',
        `debugId duplicado: ${entry.debugId}`,
      );
    }
    if (this.entries.size >= DEBUG_MAX_SESSIONS) {
      throw new DebugError(
        'E_DEBUG_LIMIT',
        `Limite de ${DEBUG_MAX_SESSIONS} debugs simultâneos atingido (${this.entries.size} ativos). Encerre um debug ativo antes de abrir outro.`,
      );
    }
    this.entries.set(entry.debugId, entry);
  }

  get(debugId: string): T | undefined {
    return this.entries.get(debugId);
  }

  has(debugId: string): boolean {
    return this.entries.has(debugId);
  }

  delete(debugId: string): boolean {
    return this.entries.delete(debugId);
  }

  values(): T[] {
    return [...this.entries.values()];
  }

  findByTab(tabId: string): T | undefined {
    for (const entry of this.entries.values()) {
      if (entry.tabId === tabId) return entry;
    }
    return undefined;
  }

  listByConnection(connectionId: string): T[] {
    return this.values().filter((entry) => entry.connectionId === connectionId);
  }

  clear(): void {
    this.entries.clear();
  }
}
