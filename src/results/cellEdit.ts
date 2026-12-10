/* Estado puro do journal de edição no renderer: a chave é o ROWID da linha, não
   o índice. Assim o journal sobrevive à ordenação local, à paginação e a uma
   reexecução na mesma transação. */

import { ROW_ID_PROPERTY } from '../../electron/editTypes';

export { ROW_ID_PROPERTY };

export type EditJournalEntry = {
  /** Identidade do resultado (tabela + índice do statement) para exibição. */
  resultKey: string;
  rowId: string;
  column: string;
  /** Valor antes da primeira edição da célula nesta transação. */
  original: unknown;
};

export type EditJournal = Record<string, EditJournalEntry>;

export function editKey(rowId: string, column: string): string {
  return `${rowId}\u0000${column}`;
}

/** A primeira edição de uma célula guarda o original; as seguintes não
    sobrescrevem. Devolve um novo journal (não muta o anterior). */
export function captureOriginal(
  journal: EditJournal,
  entry: EditJournalEntry,
): EditJournal {
  const key = editKey(entry.rowId, entry.column);
  if (journal[key]) return journal;
  return { ...journal, [key]: { ...entry } };
}

/** Troca o valor de uma célula pelo ROWID. Devolve o mesmo array quando nada
    muda; caso contrário, um novo array com a linha afetada copiada. */
export function setCellValue(
  rows: any[],
  rowId: string,
  column: string,
  value: unknown,
  rowIdKey: string = ROW_ID_PROPERTY,
): any[] {
  let changed = false;
  const next = rows.map(row => {
    if (!row || row[rowIdKey] !== rowId) return row;
    if (Object.is(row[column], value)) return row;
    changed = true;
    return { ...row, [column]: value };
  });
  return changed ? next : rows;
}

/** Reaplica os originais em todas as linhas cujo ROWID aparece no journal. */
export function restoreJournal(
  rows: any[],
  journal: EditJournal,
  rowIdKey: string = ROW_ID_PROPERTY,
): any[] {
  const entries = Object.values(journal);
  if (!entries.length) return rows;
  /* Índice por rowId numa passada (O(linhas + entradas)): a versão anterior
     varria o journal inteiro por linha — O(linhas × entradas) — e congelava o
     rollback com journal grande e centenas de milhares de linhas. */
  const byRow = new Map<string, EditJournalEntry[]>();
  for (const entry of entries) {
    const list = byRow.get(entry.rowId);
    if (list) list.push(entry);
    else byRow.set(entry.rowId, [entry]);
  }
  let changed = false;
  const next = rows.map(row => {
    if (!row) return row;
    const rowId = row[rowIdKey];
    if (rowId == null) return row;
    const rowEntries = byRow.get(rowId);
    if (!rowEntries) return row;
    let copy = row;
    for (const entry of rowEntries) {
      if (Object.is(copy[entry.column], entry.original)) continue;
      if (copy === row) copy = { ...row };
      copy[entry.column] = entry.original;
      changed = true;
    }
    return copy;
  });
  return changed ? next : rows;
}

export function journalSize(journal: EditJournal): number {
  return Object.keys(journal).length;
}
/** ROWIDs com pelo menos uma entrada no journal. O grid precisa saber, por
    linha, se há alteração pendente; antes varria o journal inteiro em cada
    linha (O(linhas visíveis × entradas)). */
export function journaledRowIds(journal: EditJournal): Set<string> {
  const ids = new Set<string>();
  for (const entry of Object.values(journal)) ids.add(entry.rowId);
  return ids;
}

/** Só as entradas do resultado exibido (vários statements têm journals próprios
    dentro da mesma aba). O rollback continua usando o journal inteiro. */
export function journalForResult(
  journal: EditJournal,
  resultKey: string,
): EditJournal {
  const out: EditJournal = {};
  for (const [key, entry] of Object.entries(journal)) {
    if (entry.resultKey === resultKey) out[key] = entry;
  }
  return out;
}
