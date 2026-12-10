/* Tipos compartilhados por main e renderer para edição de resultados.
   Sem dependências de Node/Electron: pode ser importado dos dois lados. */

/** Nome da coluna técnica injetada no SELECT executado (não aparece no grid). */
export const ROW_ID_ALIAS = '__qc_rowid__';
/** Propriedade reservada de cada linha com o ROWID da linha (transporte interno). */
export const ROW_ID_PROPERTY = '__qc_row_id__';

export type EditKind =
  | 'text'
  | 'number'
  | 'date'
  | 'timestamp'
  | 'raw'
  | 'clob'
  | 'blob';

/** Definição de coluna vinda de ALL_TAB_COLUMNS. */
export type ColumnDef = {
  name: string;
  dataType: string;
  dataLength: number;
  charLength: number;
  precision: number | null;
  scale: number | null;
  nullable: boolean;
  virtual: boolean;
  columnId: number;
};

export type EditTable = {
  owner?: string;
  table: string;
  /** Como a tabela é referenciada no SQL (alias ou nome), para o ROWID. */
  qualifier?: string;
};

export type EditColumn = {
  base: string;
  kind: EditKind;
  /** Tipo Oracle bruto (VARCHAR2, NCLOB, TIMESTAMP...). */
  nativeType: string;
  typeLabel: string;
  nullable: boolean;
  editable: boolean;
  reason?: string;
  maxChars?: number;
  maxBytes?: number;
  precision?: number;
  scale?: number;
};

export type EditInfo = {
  id: string;
  editable: boolean;
  reason?: string;
  /** OWNER.TABLE (ou OWNER.TABLE via EMP) para tooltip. */
  table: string;
  source: 'for-update';
  expired?: boolean;
  columns: Record<string, EditColumn>;
};

/** Plano guardado no main; nunca atravessa o IPC. */
export type EditPlan = {
  id: string;
  sessionId: string;
  table: { owner: string; table: string };
  rowIdAlias: string;
  /** true quando o ROWID foi injetado e deve ser removido da linha. */
  rowIdRemove: boolean;
  columns: Record<string, EditColumn>;
};

export type PostCellRequest = {
  sessionId: string;
  editId: string;
  rowId: string;
  column: string;
  value: string | null | { fileToken: string };
};

export type PostCellResult =
  | {
      ok: true;
      row?: Record<string, unknown>;
      lob?: { column: string; ref: { __qcLob: string; kind: 'BLOB' | 'CLOB' | 'NCLOB'; size: number } };
      pendingTx: true;
      rowsAffected: 1;
      refreshWarning?: string;
    }
  | {
      ok: false;
      code: 'validation' | 'stale' | 'oracle' | 'expired' | 'busy';
      error: string;
    };
