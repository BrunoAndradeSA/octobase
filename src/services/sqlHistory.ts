/* Histórico/Recall de statements do SQL Window. Persistido em localStorage,
   mais recente primeiro, sem credenciais: statements com IDENTIFIED BY (DDL de
   usuário/senha) não entram no histórico. */
export type SqlHistoryEntry = {
  sql: string;
  at: number;
  connectionName: string;
};

export const SQL_HISTORY_CAP = 50;
export const SQL_HISTORY_STORAGE_KEY = 'octobase.sqlHistory.v1';
const PASSWORD_DDL = /\bidentified\s+by\b/i;

export interface HistoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function defaultStorage(): HistoryStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function safeEntry(value: unknown): SqlHistoryEntry | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { sql?: unknown; at?: unknown; connectionName?: unknown };
  if (typeof raw.sql !== 'string') return null;
  const sql = raw.sql.trim();
  if (!sql || PASSWORD_DDL.test(sql)) return null;
  return {
    sql,
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
    connectionName: String(raw.connectionName ?? ''),
  };
}

export function normalizeSqlHistory(raw: unknown): SqlHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SqlHistoryEntry[] = [];
  for (const item of raw) {
    const entry = safeEntry(item);
    if (!entry || seen.has(entry.sql)) continue;
    seen.add(entry.sql);
    out.push(entry);
    if (out.length >= SQL_HISTORY_CAP) break;
  }
  return out;
}

export function addSqlHistory(
  entries: SqlHistoryEntry[],
  entry: Omit<SqlHistoryEntry, 'connectionName'> & { connectionName?: string },
  cap = SQL_HISTORY_CAP,
): SqlHistoryEntry[] {
  const clean = safeEntry(entry);
  if (!clean) return entries;
  const next = [clean, ...entries.filter(item => item.sql !== clean.sql)];
  return next.slice(0, Math.max(1, cap));
}

export function loadSqlHistory(storage: HistoryStorage | null = defaultStorage()): SqlHistoryEntry[] {
  try {
    const raw = storage?.getItem(SQL_HISTORY_STORAGE_KEY);
    return raw ? normalizeSqlHistory(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveSqlHistory(
  entries: SqlHistoryEntry[],
  storage: HistoryStorage | null = defaultStorage(),
): void {
  try {
    storage?.setItem(SQL_HISTORY_STORAGE_KEY, JSON.stringify(normalizeSqlHistory(entries)));
  } catch {
    /* modo privado/quota: mantém só em memória */
  }
}
