/* Helpers de infraestrutura do renderer: API tipada, erros de IPC, formatação
   de valores e localização do statement sob o cursor. Extraídos do App.tsx (G1). */
import { splitScript } from '../../electron/sqlSplit';
import { getOctoBaseApi } from '../services/api';
import type { ObjectRow } from './types';

/* ------------------------------ Helpers -------------------------------- */

export function api(): import('../types/octobaseApi').OctoBaseApi {
  return getOctoBaseApi();
}

/** Bytes de preview chegam do IPC como Uint8Array (Buffer vira Uint8Array). */
export function asPreviewBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return undefined;
}

/** Erros de IPC chegam prefixados pelo Electron ("Error invoking remote method ..."). */
export function withUiTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error('Tempo esgotado ao consultar o dicionário.')),
      ms,
    );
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

export function formatDebugReturn(value: unknown): string {
  if (value == null) return 'NULL';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const bufferLike = value as { type?: unknown; data?: unknown };
  if (
    bufferLike?.type === 'Buffer' &&
    Array.isArray(bufferLike.data)
  ) {
    return (bufferLike.data as number[])
      .map(byte => Number(byte).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export function ipcMessage(e: any): string {
  const raw = e?.message ?? String(e);
  return String(raw).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

export function pick(row: any, keys: string[]): any {
  for (const k of keys) {
    if (row && row[k] !== undefined && row[k] !== null) return row[k];
  }
  return undefined;
}

export function formatWhen(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString('pt-BR');
}

/** Statement sob o cursor usando o MESMO splitter stateful da execução; assim
    um bloco PL/SQL não é cortado no primeiro `;` interno. */
export function statementAtOffset(script: string, offset: number): string | null {
  let cursor = 0;
  for (const statement of splitScript(script)) {
    const start = script.indexOf(statement, cursor);
    if (start < 0) continue;
    const end = start + statement.length;
    if (offset >= start && offset <= end) return statement;
    cursor = end;
  }
  return null;
}

/** Cor de token do tema para APIs do Monaco que exigem hex (overviewRuler). */
export function tokenColor(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/* "Ignorar código externo" (PRD-006/P3): preferência global do app, default
   ligado. Agora vive no schema versionado (behavior.debugSkipExternal). */

/* O main devolve a página como tuplas [owner, name, type, status, last_ddl]
   (§18.1: lista estreita); aceita objeto também para não quebrar chamadas
   antigas/testes. */
export function toObjectRow(raw: any, fallbackOwner: string): ObjectRow {
  if (Array.isArray(raw)) {
    const [owner, name, type, status, lastDdl] = raw;
    const st = String(status ?? '').toUpperCase();
    const when = lastDdl == null ? null : String(lastDdl);
    return {
      owner: String(owner ?? fallbackOwner ?? '').toUpperCase(),
      name: String(name ?? ''),
      type: String(type ?? ''),
      invalid: st === 'INVALID',
      lastDdl: when ? formatWhen(when) : null,
    };
  }
  const rawType = String(pick(raw, ['OBJECT_TYPE', 'object_type', 'type']) ?? '');
  if (rawType.toUpperCase() === 'JOB') {
    const kindRaw = String(pick(raw, ['kind', 'KIND']) ?? '').toLowerCase();
    const enabledRaw = pick(raw, ['enabled', 'ENABLED']);
    const runningRaw = pick(raw, ['running', 'RUNNING']);
    return {
      owner: String(pick(raw, ['OWNER', 'owner']) ?? fallbackOwner ?? '').toUpperCase(),
      name: String(pick(raw, ['NAME', 'name', 'OBJECT_NAME', 'object_name']) ?? ''),
      type: 'JOB',
      invalid: false,
      lastDdl: null,
      job: {
        kind: kindRaw === 'legacy' ? 'legacy' : 'scheduler',
        enabled: enabledRaw === true || String(enabledRaw ?? '').toUpperCase() === 'TRUE',
        running: runningRaw === true || String(runningRaw ?? '').toUpperCase() === 'TRUE',
      },
    };
  }
  const status = String(pick(raw, ['STATUS', 'status']) ?? '').toUpperCase();
  const lastDdl = pick(raw, ['LAST_DDL_TIME', 'last_ddl_time', 'CREATED', 'created']);
  const when = lastDdl === undefined ? null : String(lastDdl);
  return {
    owner: String(pick(raw, ['OWNER', 'owner']) ?? fallbackOwner ?? '').toUpperCase(),
    name: String(pick(raw, ['OBJECT_NAME', 'object_name']) ?? ''),
    type: String(pick(raw, ['OBJECT_TYPE', 'object_type']) ?? ''),
    invalid: status === 'INVALID',
    lastDdl: when ? formatWhen(when) : null,
  };
}
