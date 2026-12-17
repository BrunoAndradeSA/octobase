/* Modelo do grid de resultados: helpers puros e tipos do editor in-cell.
   Extraído do App.tsx no G1 para separar render de resultado de orquestração. */
import type { EditColumn } from '../../electron/editTypes';
import type { LobRef } from '../../electron/lobContent';
import { resolveDataLocale } from '../services/dataFormats';


export function asDate(
  value: any,
  locale?: string,
): { label: string; title: string } | null {
  const resolvedLocale = resolveDataLocale(locale);
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return { label: value.toLocaleString(resolvedLocale), title: value.toISOString() };
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
    const d = new Date(value);
    if (isNaN(d.getTime())) return null;
    return { label: d.toLocaleString(resolvedLocale), title: value };
  }
  return null;
}

export function numericColumns(cols: string[], rows: any[]): Set<string> {
  const sample = rows.slice(0, 40);
  const out = new Set<string>();
  for (const c of cols) {
    let seen = false;
    let allNum = true;
    for (const r of sample) {
      const v = r?.[c];
      if (v === null || v === undefined) continue;
      seen = true;
      if (typeof v !== 'number') {
        allNum = false;
        break;
      }
    }
    if (seen && allNum) out.add(c);
  }
  return out;
}

/* ---------------------------- Subcomponentes --------------------------- */

export type CellRect = { left: number; top: number; width: number; height: number };
export type CellLink = { title: string; onClick: () => void };

/** Argumentos da edição in-cell: o App resolve o original no statement. */
export type CellCommitArgs = {
  row: any;
  rowId: string;
  column: string;
  value: string | null;
};

export type LobEditArgs = {
  row: any;
  rowId: string;
  rowNumber: number;
  column: string;
  columnEdit: EditColumn;
  ref: LobRef | null;
  anchor: CellRect;
};

export type GridDraft = {
  rowId: string;
  column: string;
  kind: EditColumn['kind'];
  anchor: CellRect;
  value: unknown;
};

export type ResultGridHandle = {
  commitDraft: () => Promise<boolean>;
  cancelDraft: () => void;
};

export type ClobEditState = {
  tabId: string;
  statementIndex: number;
  rowId: string;
  rowNumber: number;
  column: string;
  edit: EditColumn;
  loading: boolean;
  error: string | null;
  text?: string;
  mime?: string;
  size: number;
  truncated: boolean;
  ref: LobRef | null;
};

export type BlobEditState = {
  tabId: string;
  statementIndex: number;
  rowId: string;
  rowNumber: number;
  column: string;
  edit: EditColumn;
  ref: LobRef | null;
  currentNull: boolean;
  anchor: CellRect;
};
