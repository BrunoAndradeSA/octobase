/* Grid de resultados do OctoBase: render virtualizado, seleção/cópia,
   freeze de colunas e edição in-cell. Extraído do App.tsx no G1. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CellEditor,
  type CellCommitResult,
  type CellEditorHandle,
} from './CellEditor';
import { DateEditorPopover, type DateEditorHandle } from './DateEditorPopover';
import { CopyMenu } from './CopyMenu';
import { perfProbe } from '../debug/renderMetrics';
import { ExportMenu, type ResultExportEvent } from './ExportMenu';
import { clampGridCursor, moveGridCursor, type GridCursor } from './gridCursor';
import {
  clampGridSelection,
  extendGridSelection,
  gridSelectionRange,
  isGridCellSelected,
  selectAllGrid,
  selectionDelimitedText,
  startGridSelection,
  type GridSelection,
} from './gridSelection';
import {
  DEFAULT_OVERSCAN,
  DEFAULT_ROW_HEIGHT,
  PAGE_ROWS,
  pageScrollTarget,
  shouldLoadMore,
  virtualWindow,
} from './gridVirtualization';
import {
  editKey,
  journalForResult,
  journaledRowIds,
  type EditJournal,
} from './cellEdit';
import { cachedLinkedQuery, type LinkedQueryRequest } from './linkedQuery';
import { compareNumberText } from './numberText';
import {
  dateKindForType,
  formatCellValue,
  formatRowsForExport,
  type DataFormats,
} from '../services/dataFormats';
import { ROW_ID_PROPERTY, type EditInfo } from '../../electron/editTypes';
import { isLobRef, lobLabel, type LobRef } from '../../electron/lobContent';
import type { ColumnInfo } from '../app/types';
import type {
  CellCommitArgs,
  CellLink,
  CellRect,
  GridDraft,
  LobEditArgs,
  ResultGridHandle,
} from './gridModel';
import { asDate, numericColumns } from './gridModel';
import {
  IconBraces,
  IconChevronDown,
  IconChevronUp,
  IconEye,
  IconHash,
  IconLock,
  IconPencil,
  IconTypeBinary,
  IconTypeBool,
  IconTypeDate,
  IconTypeOther,
  IconTypeText,
  IconX,
} from '../ui/icons';

function gridCellId(row: number, col: number): string {
  return `grid-cell-${row}-${col}`;
}

const Cell = React.memo(function Cell({
  cellId,
  colIndex,
  row,
  column,
  rowNumber,
  value,
  type,
  formats,
  linked,
  onLinkedQuery,
  onLobAction,
  onStartEdit,
  editable,
  posted,
  active,
  selected,
  frozenLeft,
  readOnlyReason,
}: {
  cellId: string;
  colIndex: number;
  row: any;
  column: string;
  rowNumber: number;
  value: any;
  type?: string;
  formats: DataFormats;
  linked?: LinkedQueryRequest | null;
  onLinkedQuery?: (req: LinkedQueryRequest) => void;
  onLobAction?: (ref: LobRef, column: string, rowNumber: number) => void;
  onStartEdit?: (row: any, column: string, rect: CellRect, rowNumber: number) => void;
  editable?: boolean;
  posted?: boolean;
  active?: boolean;
  selected?: boolean;
  frozenLeft?: number;
  readOnlyReason?: string;
}) {
  const start = onStartEdit
    ? (event: React.MouseEvent<HTMLElement>) => {
        const td = (event.currentTarget as HTMLElement).closest('td');
        if (!td) return;
        /* O popover devolve o foco para a célula ao fechar. */
        td.focus({ preventScroll: true });
        const rect = td.getBoundingClientRect();
        onStartEdit(row, column, {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        }, rowNumber);
      }
    : undefined;
  const classes = (base?: string) =>
    [
      base,
      editable ? 'cell--editable' : '',
      active ? 'cell--active' : '',
      selected ? 'cell--selected' : '',
      posted ? 'cell--posted' : '',
      frozenLeft !== undefined ? 'cell--frozen' : '',
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  const cellStyle = frozenLeft !== undefined ? { left: frozenLeft } : undefined;
  const selectedAttr = selected ? 'true' : undefined;
  const mark = posted ? (
    <span className="cell-post-dot" aria-label="alteração nesta transação" title="alteração gravada nesta transação" />
  ) : null;
  const reasonSuffix = readOnlyReason ? ` — ${readOnlyReason}` : '';
  const focusable = editable ? -1 : undefined;

  if (value === null || value === undefined) {
    return (
      <td
        id={cellId}
        role="gridcell"
        aria-colindex={colIndex + 2}
        className={classes('cell--null')}
        title={editable ? 'NULL — clique para editar' : `NULL${reasonSuffix}`}
        tabIndex={focusable}
        style={cellStyle}
        aria-selected={selectedAttr}
        onClick={editable ? start : undefined}
      >
        NULL
        {mark}
      </td>
    );
  }

  if (isLobRef(value)) {
    const label = lobLabel(value);
    const viewHandler = onLobAction
      ? () => onLobAction(value, column, rowNumber)
      : undefined;
    const editHandler = onStartEdit ? start : undefined;
    const handler = viewHandler ?? editHandler;
    if (!handler) {
      return (
        <td
          id={cellId}
          role="gridcell"
          aria-colindex={colIndex + 2}
          className={classes('cell--lob')}
          title={`${value.kind}${reasonSuffix}`}
          tabIndex={focusable}
          style={cellStyle}
          aria-selected={selectedAttr}
        >
          {label}
          {mark}
        </td>
      );
    }
    const primaryIsView = Boolean(viewHandler);
    return (
      <td
        id={cellId}
        role="gridcell"
        aria-colindex={colIndex + 2}
        className={classes('cell--lob')}
        title={`${value.kind} — ${
          primaryIsView ? 'visualizar conteúdo' : 'editar conteúdo'
        }${reasonSuffix}`}
        tabIndex={focusable}
        style={cellStyle}
        aria-selected={selectedAttr}
      >
        <span className="cell-link-wrap">
          <button
            type="button"
            className="cell-link cell-link--lob"
            title={primaryIsView ? `Visualizar ${value.kind}` : `Editar ${value.kind}`}
            onClick={handler}
          >
            <IconEye size={12} />
            {label}
          </button>
          {primaryIsView && editHandler && (
            <button
              type="button"
              className="cell-edit-btn"
              title={`Editar ${value.kind}`}
              aria-label={`Editar conteúdo de ${value.kind}`}
              onClick={event => {
                event.stopPropagation();
                editHandler(event);
              }}
            >
              <IconPencil size={11} />
            </button>
          )}
        </span>
        {mark}
      </td>
    );
  }

  let className = '';
  let title = '';
  let content: React.ReactNode = '';
  /* NUMBER(38) editável chega como string; acima de 15 dígitos significativos a
     máscara arredondaria a exibição. Mostra a string exata, sem milhar. */
  const significantDigits =
    typeof value === 'string'
      ? value.replace(/[^0-9]/g, '').replace(/^0+/, '').length
      : 0;
  const exactBigNumber =
    typeof value === 'string' &&
    /NUMBER|FLOAT|DOUBLE|DECIMAL|INTEGER/.test((type ?? '').toUpperCase()) &&
    significantDigits > 15;
  const formatted = exactBigNumber ? null : formatCellValue(value, type, formats);
  if (exactBigNumber) {
    className = 'is-num';
    title = value;
    content = value;
  } else if (formatted) {
    className = formatted.kind === 'date' ? 'cell--date' : 'is-num';
    title = value instanceof Date ? value.toISOString() : String(value);
    content = formatted.text;
  } else if (
    typeof value === 'number' ||
    (/NUMBER|FLOAT|DOUBLE|DECIMAL|INTEGER/.test((type ?? '').toUpperCase()) &&
      typeof value === 'string')
  ) {
    className = 'is-num';
    title = String(value);
    content = String(value);
  } else {
    /* Tipo de data com máscara inválida: mantém a leitura atual em vez de
       despejar o ISO cru. Tipo conhecido não-data nunca cai aqui (VARCHAR2 com
       texto ISO continua texto; a decisão é pelo tipo da coluna). */
    const dt = !type || dateKindForType(type) ? asDate(value, formats.locale) : null;
    if (dt) {
      className = 'cell--date';
      title = dt.title;
      content = dt.label;
    } else {
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      title = text;
      content = text;
    }
  }

  if (linked && onLinkedQuery) {
    const linkTitle = `Abrir ${linked.label}`;
    return (
      <td
        id={cellId}
        role="gridcell"
        aria-colindex={colIndex + 2}
        className={classes(className)}
        title={`${title} — ${linkTitle}${reasonSuffix}`}
        tabIndex={focusable}
        style={cellStyle}
        aria-selected={selectedAttr}
      >
        <span className="cell-link-wrap">
          <button
            type="button"
            className="cell-link"
            title={linkTitle}
            onClick={() => onLinkedQuery(linked)}
          >
            {content}
          </button>
          {editable && onStartEdit && (
            <button
              type="button"
              className="cell-edit-btn"
              title="Editar valor"
              aria-label={`Editar valor de ${title}`}
              onClick={event => {
                event.stopPropagation();
                start?.(event);
              }}
            >
              <IconPencil size={11} />
            </button>
          )}
        </span>
        {mark}
      </td>
    );
  }
  return (
    <td
      id={cellId}
      role="gridcell"
      aria-colindex={colIndex + 2}
      className={classes(className)}
      title={editable ? `${title} — clique para editar` : `${title}${reasonSuffix}`}
      tabIndex={focusable}
      style={cellStyle}
      aria-selected={selectedAttr}
      onClick={editable ? start : undefined}
    >
      {content}
      {mark}
    </td>
  );
});

/* Categoria do tipo → glifo do cabeçalho. O rótulo completo (com tamanho) fica no title. */
type ColKind = 'text' | 'number' | 'date' | 'bool' | 'json' | 'binary' | 'other';

function colKind(type: string): ColKind {
  const t = (type || '').toUpperCase();
  if (/NUMBER|FLOAT|DOUBLE|DECIMAL|INTEGER|VECTOR/.test(t)) return 'number';
  if (/DATE|TIMESTAMP|INTERVAL/.test(t)) return 'date';
  if (/BOOLEAN/.test(t)) return 'bool';
  if (/JSON/.test(t)) return 'json';
  if (/RAW|BLOB|BFILE/.test(t)) return 'binary';
  if (/CHAR|CLOB|LONG|ROWID|XML|OBJECT/.test(t)) return 'text';
  return 'other';
}

function TypeGlyph({ type }: { type: string }) {
  switch (colKind(type)) {
    case 'number':
      return <IconHash size={12} />;
    case 'date':
      return <IconTypeDate />;
    case 'bool':
      return <IconTypeBool />;
    case 'json':
      return <IconBraces size={12} />;
    case 'binary':
      return <IconTypeBinary />;
    case 'text':
      return <IconTypeText />;
    default:
      return <IconTypeOther />;
  }
}

type SortState = { col: string; dir: 'asc' | 'desc' } | null;

export function ResultGrid({
  rows,
  columns,
  info,
  formats,
  dim,
  incomplete,
  more,
  cursorId,
  sessionId,
  loadingMore,
  onLoadMore,
  onExportEvent,
  onCursorConsumed,
  onLinkedQuery,
  onLobAction,
  resetToken,
  edit,
  editJournal,
  editResultKey,
  onCellCommit,
  onLobEdit,
  gridRef,
}: {
  rows: any[];
  columns?: string[];
  info?: ColumnInfo[];
  formats: DataFormats;
  dim?: boolean;
  /** Plano de edição do resultado (FOR UPDATE); ausente = sem edição. */
  edit?: EditInfo;
  /** Originais por rowid+coluna das edições já postadas nesta transação. */
  editJournal?: EditJournal;
  /** Identidade do resultado para filtrar o journal (tabela#índice). */
  editResultKey?: string;
  onCellCommit?: (args: CellCommitArgs) => Promise<CellCommitResult>;
  onLobEdit?: (args: LobEditArgs) => void;
  /** Handle imperativo para Commit/Executar (commitDraft) e Rollback (cancelDraft). */
  gridRef?: React.MutableRefObject<ResultGridHandle | null>;
  /** Uma página falhou; o grid/exportação precisam avisar. */
  incomplete?: boolean;
  /** Há mais linhas no cursor; o scroll pede a próxima página. */
  more?: boolean;
  cursorId?: string;
  /** Sessão dona do cursor; habilita exportação por cursor no main. */
  sessionId?: string;
  loadingMore?: boolean;
  /** Pede a próxima página de 200 ao chegar perto do fim. */
  onLoadMore?: () => void;
  onExportEvent?: (event: ResultExportEvent) => void;
  /** Cursor consumido pela exportação; limpa `more` na aba. */
  onCursorConsumed?: () => void;
  onLinkedQuery?: (req: LinkedQueryRequest) => void;
  onLobAction?: (ref: LobRef, column: string, row?: number) => void;
  /** Muda quando uma nova execução começa; páginas anexadas não resetam o sort. */
  resetToken?: unknown;
}) {
  const cols = useMemo(
    () => (columns?.length ? columns : rows.length ? Object.keys(rows[0]) : []),
    [columns, rows],
  );
  const colsKey = useMemo(() => cols.join('\u0000'), [cols]);
  const nums = useMemo(() => numericColumns(cols, rows), [cols, rows]);
  const [sort, setSort] = useState<SortState>(null);
  /** Cursor de célula (linha absoluta em `sorted`, coluna em `cols`). */
  const [cursor, setCursor] = useState<GridCursor | null>(null);
  /** Intervalo selecionado; null = só o cursor (ou nada). */
  const [selection, setSelection] = useState<GridSelection | null>(null);
  const selectionDragRef = useRef(false);
  const selectionRafRef = useRef(0);
  const pendingSelectionCellRef = useRef<GridCursor | null>(null);
  const pendingActivateRef = useRef<GridCursor | null>(null);
  const copyNoticeTimerRef = useRef<number | null>(null);
  const [frozenCols, setFrozenCols] = useState(0);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const firstRowRef = useRef<HTMLTableRowElement | null>(null);
  const rafRef = useRef(0);
  /** Alvo do Page Down que depende de carregar a próxima página. */
  const pendingPageScrollRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const [widthState, setWidthState] = useState<{ key: string; widths: number[] } | null>(null);
  const [draft, setDraft] = useState<GridDraft | null>(null);
  const draftRef = useRef<GridDraft | null>(null);
  const cellEditorRef = useRef<CellEditorHandle | null>(null);
  const dateEditorRef = useRef<DateEditorHandle | null>(null);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const resetKey = resetToken ?? rows;
  /* Nova execução/aba = ordem original e topo; páginas anexadas não resetam. */
  useLayoutEffect(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingPageScrollRef.current = null;
    setSort(null);
    setCursor(null);
    setSelection(null);
    setFrozenCols(0);
    setCopyNotice(null);
    selectionDragRef.current = false;
    setDraft(null);
    draftRef.current = null;
    const el = wrapRef.current;
    if (el) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    }
    setScrollTop(0);
  }, [resetKey]);

  /* Page Down que caiu além do carregado: após a página chegar, rola até o alvo. */
  useLayoutEffect(() => {
    const pending = pendingPageScrollRef.current;
    if (pending == null || loadingMore) return;
    if (incomplete) {
      pendingPageScrollRef.current = null;
      return;
    }
    const el = wrapRef.current;
    if (!el) return;
    pendingPageScrollRef.current = null;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const target = Math.min(pending, maxTop);
    el.scrollTop = target;
    setScrollTop(target);
  }, [rows.length, loadingMore, incomplete, more]);

  const metaOf = useMemo(() => {
    const byName = new Map((info ?? []).map(item => [item.name, item] as const));
    return (c: string) => byName.get(c);
  }, [info]);
  const kindOf = useCallback((c: string): ColKind => {
    const m = metaOf(c);
    return m ? colKind(m.type) : nums.has(c) ? 'number' : 'text';
  }, [metaOf, nums]);

  const startEdit = useCallback(
    (row: any, column: string, anchor: CellRect, rowNumber: number) => {
      if (!edit?.editable || edit.expired) return;
      const columnEdit = edit.columns[column];
      if (!columnEdit?.editable) return;
      const rowId = row?.[ROW_ID_PROPERTY];
      if (!rowId) return;
      if (columnEdit.kind === 'clob' || columnEdit.kind === 'blob') {
        onLobEdit?.({
          row,
          rowId: String(rowId),
          rowNumber,
          column,
          columnEdit,
          ref: isLobRef(row[column]) ? row[column] : null,
          anchor,
        });
        return;
      }
      setDraft({
        rowId: String(rowId),
        column,
        kind: columnEdit.kind,
        anchor,
        value: row[column],
      });
    },
    [edit, onLobEdit],
  );

  const commitCell = useCallback(
    async (value: string | null): Promise<CellCommitResult> => {
      const current = draftRef.current;
      if (!current || !onCellCommit) return { ok: false, error: 'Edição indisponível.' };
      const row = (rows ?? []).find(r => r?.[ROW_ID_PROPERTY] === current.rowId);
      if (!row) return { ok: false, error: 'Linha não encontrada.' };
      /* Sem alteração efetiva: fecha o editor sem DML. DATE/TIMESTAMP comparam
         o instante (o grid recebe ISO UTC e o editor devolve wall-clock). */
      const kind = edit?.columns[current.column]?.kind;
      const original = row[current.column];
      /* Só compara como número quando o original é number (FLOAT/BINARY).
         NUMBER(38) editável chega como string; Number() arredondaria e um
         último dígito alterado viraria no-op falso. */
      const numericSame =
        kind === 'number' &&
        typeof original === 'number' &&
        value !== null &&
        Number.isFinite(Number(value)) &&
        original === Number(value);
      const dateSame =
        (kind === 'date' || kind === 'timestamp') &&
        typeof original === 'string' &&
        typeof value === 'string' &&
        Number.isFinite(Date.parse(original)) &&
        Date.parse(original) === Date.parse(value);
      if (Object.is(original, value) || numericSame || dateSame) {
        setDraft(null);
        draftRef.current = null;
        requestAnimationFrame(() => {
          if (!document.activeElement || document.activeElement === document.body) {
            wrapRef.current?.focus({ preventScroll: true });
          }
        });
        return { ok: true };
      }
      const result = await onCellCommit({
        row,
        rowId: current.rowId,
        column: current.column,
        value,
      });
      if (result.ok) {
        /* O usuário pode ter começado a editar outra célula durante o post;
           só fecha o rascunho que ainda é o desta requisição. */
        const active = draftRef.current;
        if (
          active &&
          active.rowId === current.rowId &&
          active.column === current.column
        ) {
          setDraft(null);
          draftRef.current = null;
          requestAnimationFrame(() => {
            if (!document.activeElement || document.activeElement === document.body) {
              wrapRef.current?.focus({ preventScroll: true });
            }
          });
        }
      }
      return result;
    },
    [rows, onCellCommit, edit],
  );

  const commitDraft = useCallback(async () => {
    const current = draftRef.current;
    if (!current) return true;
    if (current.kind === 'date' || current.kind === 'timestamp') {
      return (await dateEditorRef.current?.commit()) ?? false;
    }
    if (cellEditorRef.current) {
      return cellEditorRef.current.commit();
    }
    /* Linha saiu da janela virtual: o rascunho vive no grid; posta direto. */
    const result = await commitCell(String(current.value ?? ''));
    return result.ok;
  }, [commitCell]);

  const cancelDraft = useCallback(() => {
    if (
      draftRef.current?.kind === 'date' ||
      draftRef.current?.kind === 'timestamp'
    ) {
      dateEditorRef.current?.cancel();
    } else {
      cellEditorRef.current?.cancel();
    }
    setDraft(null);
    draftRef.current = null;
  }, []);

  useEffect(() => {
    const endSelection = () => {
      selectionDragRef.current = false;
      pendingSelectionCellRef.current = null;
      if (selectionRafRef.current) {
        cancelAnimationFrame(selectionRafRef.current);
        selectionRafRef.current = 0;
      }
    };
    window.addEventListener('mouseup', endSelection);
    return () => {
      window.removeEventListener('mouseup', endSelection);
      if (selectionRafRef.current) cancelAnimationFrame(selectionRafRef.current);
      if (copyNoticeTimerRef.current) {
        window.clearTimeout(copyNoticeTimerRef.current);
        copyNoticeTimerRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!gridRef) return;
    gridRef.current = { commitDraft, cancelDraft };
    return () => {
      if (gridRef.current?.commitDraft === commitDraft) gridRef.current = null;
    };
  }, [gridRef, commitDraft, cancelDraft]);

  const resultJournal = useMemo(
    () =>
      editJournal && editResultKey
        ? journalForResult(editJournal, editResultKey)
        : {},
    [editJournal, editResultKey],
  );

  const postedRowIds = useMemo(() => journaledRowIds(resultJournal), [resultJournal]);
  const postedCount = useMemo(() => {
    const ids = new Set(
      (rows ?? []).map(row => row?.[ROW_ID_PROPERTY]).filter(Boolean),
    );
    return Object.values(resultJournal).filter(entry => ids.has(entry.rowId)).length;
  }, [resultJournal, rows]);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const sortStartedAt = performance.now();
    const kind = kindOf(sort.col);
    const sign = sort.dir === 'asc' ? 1 : -1;
    const missing = (v: any) => v === null || v === undefined;
    const compare = (a: any, b: any) => {
      switch (kind) {
        case 'number': {
          /* NUMBER chega como string para preservar 38 dígitos; BigInt compara
             sem passar pelo double. */
          const exact = compareNumberText(a, b);
          if (exact !== null) return exact;
          const na = Number(a);
          const nb = Number(b);
          return Number.isFinite(na) && Number.isFinite(nb)
            ? na - nb
            : String(a).localeCompare(String(b), 'pt-BR');
        }
        case 'date': {
          const da = Date.parse(String(a));
          const db = Date.parse(String(b));
          return Number.isFinite(da) && Number.isFinite(db)
            ? da - db
            : String(a).localeCompare(String(b), 'pt-BR');
        }
        case 'bool':
          return Number(a) - Number(b);
        default:
          return String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' });
      }
    };
    const result = [...rows].sort((ra, rb) => {
      const a = ra?.[sort.col];
      const b = rb?.[sort.col];
      /* Oracle: ASC joga NULL por último; DESC joga NULL primeiro. */
      if (missing(a) || missing(b)) {
        if (missing(a) && missing(b)) return 0;
        return (missing(a) ? 1 : -1) * (sort.dir === 'asc' ? 1 : -1);
      }
      return sign * compare(a, b);
    });
    perfProbe.record('query.sort', performance.now() - sortStartedAt);
    return result;
  }, [rows, sort, kindOf]);

  /* Cursor não pode apontar para linha/coluna que sumiu (sort/página nova). */
  useEffect(() => {
    setCursor(current => clampGridCursor(current, sorted.length, cols.length));
    setSelection(current => clampGridSelection(current, sorted.length, cols.length));
  }, [sorted.length, cols.length]);
  useEffect(() => {
    setFrozenCols(current => Math.min(current, cols.length));
  }, [cols.length]);
  /* Viewport do scroll: ResizeObserver cobre troca de painel/altura da janela. */
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      setViewportHeight(el.clientHeight);
      setScrollTop(el.scrollTop);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [colsKey]);

  /* Altura real de uma linha (todas são nowrap); medida por resultado e
     reobservada para acompanhar zoom de fonte. */
  useLayoutEffect(() => {
    const el = firstRowRef.current;
    if (!el) return;
    const measure = () => {
      const height = el.getBoundingClientRect().height;
      if (height > 0 && Math.abs(height - rowHeight) > 0.5) setRowHeight(height);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [colsKey, resetToken, rowHeight, viewportHeight]);

  /* Congela as larguras na primeira página para o corpo virtual não "pular". */
  const widthKey = `${String(resetToken ?? '')}|${colsKey}`;
  const widthsFor = widthState?.key === widthKey ? widthState.widths : null;
  useLayoutEffect(() => {
    if (widthsFor || !viewportHeight) return;
    const el = wrapRef.current;
    if (!el) return;
    const ths = [...el.querySelectorAll<HTMLElement>('thead th')];
    if (!ths.length) return;
    const values = ths.map(th => th.getBoundingClientRect().width);
    if (!values.every(width => Number.isFinite(width) && width > 0)) return;
    setWidthState({ key: widthKey, widths: values });
  }, [widthKey, widthsFor, viewportHeight]);

  /* Altura total do conteúdo após o commit: mantém Page Down correto no fim. */
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (el) setContentHeight(el.scrollHeight);
  }, [rows.length, rowHeight, viewportHeight, widthsFor]);

  const selectionRange = useMemo(() => gridSelectionRange(selection), [selection]);
  /* Offsets sticky: índice 0 é o rownum; 1..N são as colunas congeladas. */
  const frozenOffsets = useMemo(() => {
    if (!widthsFor || frozenCols <= 0) return null;
    const offsets = [0];
    let left = widthsFor[0] ?? 0;
    for (let index = 0; index < frozenCols; index += 1) {
      offsets.push(left);
      left += widthsFor[index + 1] ?? 0;
    }
    return offsets;
  }, [widthsFor, frozenCols]);

  const copySelection = useCallback(
    async (format: 'tsv' | 'csv', header: boolean) => {
      const range = selection
        ? gridSelectionRange(selection)
        : cursor
          ? { top: cursor.row, bottom: cursor.row, left: cursor.col, right: cursor.col }
          : null;
      if (!range) return;
      const top = Math.max(0, range.top);
      const bottom = Math.min(sorted.length - 1, range.bottom);
      const left = Math.max(0, range.left);
      const right = Math.min(cols.length - 1, range.right);
      if (bottom < top || right < left) return;
      const totalCells = (bottom - top + 1) * (right - left + 1);
      /* Seleções grandes (Ctrl+A) serializam em blocos para não travar a UI;
         o aviso aparece antes do primeiro yield. */
      const CHUNK_ROWS = 400;
      const LARGE_CELLS = 20_000;
      if (totalCells > LARGE_CELLS) {
        setCopyNotice(
          `Copiando ${totalCells.toLocaleString('pt-BR')} células em blocos…`,
        );
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      const chunks: string[] = [];
      for (let start = top; start <= bottom; start += CHUNK_ROWS) {
        const end = Math.min(bottom, start + CHUNK_ROWS - 1);
        const slice = sorted.slice(start, end + 1);
        const part = selectionDelimitedText(
          slice,
          cols,
          { top: 0, bottom: slice.length - 1, left, right },
          { format, header: header && start === top },
        );
        if (part) chunks.push(part);
        if (end < bottom) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
      }
      const text = chunks.join('\n');
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      const count = (range.bottom - range.top + 1) * (range.right - range.left + 1);
      setCopyNotice(
        `${count} célula(s) copiada(s) — ${format.toUpperCase()}${header ? ' com' : ' sem'} cabeçalho`,
      );
      if (copyNoticeTimerRef.current) window.clearTimeout(copyNoticeTimerRef.current);
      copyNoticeTimerRef.current = window.setTimeout(() => {
        copyNoticeTimerRef.current = null;
        setCopyNotice(null);
      }, 2400);
    },
    [selection, cursor, sorted, cols],
  );

  const virtual = useMemo(
    () =>
      virtualWindow(
        sorted.length,
        scrollTop,
        viewportHeight || 600,
        rowHeight,
        DEFAULT_OVERSCAN,
      ),
    [sorted.length, scrollTop, viewportHeight, rowHeight],
  );
  /* Antes de congelar as larguras, renderiza uma linha-probe para a medição;
     depois só a janela virtual. */
  const measuringWidths = !widthsFor;
  const visible = measuringWidths
    ? sorted.slice(0, Math.min(sorted.length, 1))
    : sorted.slice(virtual.start, virtual.end);
  const visibleStart = measuringWidths ? 0 : virtual.start;
  const topPad = measuringWidths ? 0 : virtual.topPad;
  const bottomPad = measuringWidths
    ? Math.max(0, (sorted.length - visible.length) * rowHeight)
    : virtual.bottomPad;

  /* Mantém a célula do cursor visível e com foco visual (cell--active). */
  useLayoutEffect(() => {
    if (!cursor) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    const top = cursor.row * rowHeight;
    if (top < wrap.scrollTop) wrap.scrollTop = top;
    else if (top + rowHeight > wrap.scrollTop + wrap.clientHeight) {
      wrap.scrollTop = top + rowHeight - wrap.clientHeight;
    }
  }, [cursor, rowHeight]);
  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      /* Rolagem manual cancela um Page Down que aguardava a página. */
      pendingPageScrollRef.current = null;
      setScrollTop(el.scrollTop);
      if (
        shouldLoadMore(
          {
            scrollTop: el.scrollTop,
            clientHeight: el.clientHeight,
            scrollHeight: el.scrollHeight,
          },
          Boolean(more && cursorId),
          loadingMore,
        )
      ) {
        onLoadMore?.();
      }
    });
  };

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const pageBy = (direction: 'up' | 'down') => {
    const el = wrapRef.current;
    if (!el) return;
    if (direction === 'up') {
      pendingPageScrollRef.current = null;
      const target = pageScrollTarget(el.scrollTop, 'up', rowHeight, Math.max(0, el.scrollHeight - el.clientHeight));
      el.scrollTop = target;
      setScrollTop(target);
      moveCursor(-PAGE_ROWS, 0, false);
      return;
    }
    if (loadingMore) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const desired = el.scrollTop + PAGE_ROWS * rowHeight;
    if (desired > maxTop + 1 && more && cursorId) {
      pendingPageScrollRef.current = desired;
      onLoadMore?.();
      return;
    }
    const target = pageScrollTarget(el.scrollTop, 'down', rowHeight, maxTop);
    el.scrollTop = target;
    setScrollTop(target);
    moveCursor(PAGE_ROWS, 0, false);
    if (
      shouldLoadMore(
        { scrollTop: target, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight },
        Boolean(more && cursorId),
        loadingMore,
      )
    ) {
      onLoadMore?.();
    }
  };

  const cellAtEvent = (target: EventTarget | null): GridCursor | null => {
    const td = (target as HTMLElement | null)?.closest('td') as HTMLTableCellElement | null;
    const tr = td?.closest('tr[data-row]') as HTMLTableRowElement | null;
    if (!td || !tr) return null;
    const row = Number(tr.dataset.row);
    const col = td.cellIndex - 1;
    if (!Number.isFinite(row) || col < 0 || col >= cols.length) return null;
    return { row, col };
  };

  const handleGridMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const cell = cellAtEvent(event.target);
    if (!cell) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select')) return;
    wrapRef.current?.focus({ preventScroll: true });
    selectionDragRef.current = true;
    setCursor(cell);
    setSelection(current => {
      if (event.shiftKey) {
        return extendGridSelection(current ?? startGridSelection(cursor ?? cell), cell);
      }
      return startGridSelection(cell);
    });
  };

  const handleGridMouseOver = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!selectionDragRef.current || (event.buttons & 1) === 0) return;
    const cell = cellAtEvent(event.target);
    if (!cell) return;
    pendingSelectionCellRef.current = cell;
    if (selectionRafRef.current) return;
    selectionRafRef.current = requestAnimationFrame(() => {
      selectionRafRef.current = 0;
      const pending = pendingSelectionCellRef.current;
      pendingSelectionCellRef.current = null;
      if (!pending || !selectionDragRef.current) return;
      setCursor(pending);
      setSelection(current => current ? { ...current, focus: pending } : startGridSelection(pending));
    });
  };

  const moveCursor = (deltaRow: number, deltaCol: number, extend = false) => {
    const next = moveGridCursor(
      cursor,
      deltaRow,
      deltaCol,
      sorted.length,
      cols.length,
      visibleStart,
    );
    if (!next) return;
    setCursor(next);
    setSelection(current => extend ? extendGridSelection(current, next) : null);
  };
  const moveCursorTo = (row: number, col: number, extend: boolean) => {
    const next = clampGridCursor({ row, col }, sorted.length, cols.length);
    if (!next) return;
    setCursor(next);
    setSelection(current => extend ? extendGridSelection(current, next) : null);
  };
  const clickCellAt = (point: GridCursor): boolean => {
    const wrap = wrapRef.current;
    if (!wrap) return false;
    const row = wrap.querySelector<HTMLTableRowElement>(`tr[data-row="${point.row}"]`);
    const cell = row?.children[point.col + 1] as HTMLElement | undefined;
    const clickTarget = (cell?.querySelector('button') as HTMLElement | null) ?? cell;
    if (!clickTarget) return false;
    /* O clique da própria célula inicia edição/LOB com o mesmo caminho do mouse. */
    clickTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return true;
  };
  const activateCursor = () => {
    const current = cursor;
    if (!current) {
      moveCursor(0, 0);
      return;
    }
    if (clickCellAt(current)) return;
    /* Cursor fora da janela virtual: rola até a linha e tenta de novo após o render. */
    const wrap = wrapRef.current;
    if (wrap) {
      const top = current.row * rowHeight;
      if (top < wrap.scrollTop) wrap.scrollTop = top;
      else if (top + rowHeight > wrap.scrollTop + wrap.clientHeight) {
        wrap.scrollTop = top + rowHeight - wrap.clientHeight;
      }
      setScrollTop(wrap.scrollTop);
    }
    pendingActivateRef.current = current;
  };
  useLayoutEffect(() => {
    const pending = pendingActivateRef.current;
    if (!pending) return;
    if (clickCellAt(pending)) pendingActivateRef.current = null;
  }, [visibleStart, visible, rowHeight, cursor]);
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      void copySelection(event.altKey ? 'csv' : 'tsv', !event.shiftKey);
      return;
    }
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      const all = selectAllGrid(sorted.length, cols.length);
      setSelection(all);
      if (all) setCursor(all.anchor);
      return;
    }
    if (event.key === 'Escape') {
      setSelection(null);
      return;
    }
    if (event.altKey || mod) return;
    if (event.key === 'PageDown') {
      event.preventDefault();
      pageBy('down');
    } else if (event.key === 'PageUp') {
      event.preventDefault();
      pageBy('up');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveCursor(1, 0, event.shiftKey);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveCursor(-1, 0, event.shiftKey);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveCursor(0, 1, event.shiftKey);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveCursor(0, -1, event.shiftKey);
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveCursorTo(cursor?.row ?? visibleStart, 0, event.shiftKey);
    } else if (event.key === 'End') {
      event.preventDefault();
      moveCursorTo(cursor?.row ?? visibleStart, cols.length - 1, event.shiftKey);
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      activateCursor();
    }
  };

  if (!cols.length) return null;

  const maxTop = Math.max(0, contentHeight - (viewportHeight || 0));
  const canPageUp = scrollTop > 0;
  const canPageDown =
    sorted.length > 0 &&
    !loadingMore &&
    (Boolean(more && cursorId) || scrollTop < maxTop - 1);

  const sortPartialNote =
    sort && more && cursorId
      ? ' A ordenação local cobre apenas as linhas já carregadas.'
      : '';
  const footerNote = !onLoadMore && !incomplete
    ? ''
    : loadingMore
      ? 'Carregando mais linhas…'
      : incomplete
        ? 'Resultado incompleto — reexecute a consulta para carregar o restante.'
        : more && cursorId
          ? `Role ou use Page Down para carregar mais linhas.${sortPartialNote}`
          : sorted.length
            ? `Fim do resultado.${sortPartialNote}`
            : '';

  const toggle = (c: string) =>
    setSort(s => (s?.col !== c ? { col: c, dir: 'asc' } : s.dir === 'asc' ? { col: c, dir: 'desc' } : null));
  const freezeToCursor = () => {
    const column = cursor?.col ?? 0;
    setFrozenCols(Math.max(1, Math.min(cols.length, column + 1)));
  };

  return (
    <div className={dim ? 'grid-scroll is-dim' : 'grid-scroll'}>
      {onExportEvent && (
        <div className="grid-toolbar">
          <span className="grid-toolbar__meta">
            {rows.length} linha(s)
            {incomplete ? ' · incompleto' : ''}
            {sort ? ` · ordenado por ${sort.col} (${sort.dir})` : ''}
            {copyNotice && (
              <span className="grid-copy-note" role="status" aria-live="polite">
                {' '}· {copyNotice}
              </span>
            )}
          </span>
          <span className="grid-toolbar__state">
            {edit && !edit.expired && (
              <span
                className={`grid-edit-state${edit.editable ? ' is-editable' : ' is-readonly'}`}
                title={
                  edit.editable
                    ? `Edição habilitada${edit.table ? ` — ${edit.table}` : ''}`
                    : edit.reason ?? 'Resultado somente leitura.'
                }
                aria-label={
                  edit.editable
                    ? `Editável${edit.table ? ` — ${edit.table}` : ''}`
                    : `Somente leitura — ${edit.reason ?? 'sem plano de edição'}`
                }
              >
                {edit.editable ? <IconPencil size={12} /> : <IconLock size={12} />}
                {edit.editable ? 'editável · FOR UPDATE' : 'somente leitura'}
              </span>
            )}
            {postedCount > 0 && (
              <span
                className="grid-edit-count"
                title={`${postedCount} célula(s) gravada(s) nesta transação; use Commit ou Rollback.`}
              >
                · {postedCount} alteração(ões) nesta transação
              </span>
            )}
          </span>
          <div className="grid-toolbar__actions">
            <div className="grid-freeze-actions" role="group" aria-label="Congelamento de colunas">
              <button
                type="button"
                className="btn btn--ghost grid-freeze-btn"
                onClick={freezeToCursor}
                title="Congelar colunas até a coluna do cursor (ou a primeira)"
                aria-label="Congelar colunas até a coluna do cursor"
              >
                <IconLock size={13} />
                <span>Congelar</span>
              </button>
              {frozenCols > 0 && (
                <button
                  type="button"
                  className="btn btn--ghost grid-freeze-btn"
                  onClick={() => setFrozenCols(0)}
                  title="Descongelar todas as colunas"
                  aria-label="Descongelar colunas"
                >
                  <IconX size={13} />
                  <span>Descongelar</span>
                </button>
              )}
            </div>
            <CopyMenu
              disabled={!selection && !cursor}
              onCopy={(format, header) => void copySelection(format, header)}
            />
            <div className="grid-page-actions" role="group" aria-label="Rolagem por página">
              <button
                type="button"
                className="btn btn--ghost grid-page-btn"
                disabled={!canPageUp}
                onClick={() => pageBy('up')}
                title="Rolar 200 linhas para cima (Page Up)"
                aria-label="Page Up — rolar 200 linhas para cima"
                aria-keyshortcuts="PageUp"
              >
                <IconChevronUp size={14} />
              </button>
              <button
                type="button"
                className="btn btn--ghost grid-page-btn"
                disabled={!canPageDown}
                onClick={() => pageBy('down')}
                title="Rolar 200 linhas para baixo (Page Down)"
                aria-label="Page Down — rolar 200 linhas para baixo"
                aria-keyshortcuts="PageDown"
              >
                <IconChevronDown size={14} />
              </button>
            </div>
            <ExportMenu
              rows={sorted}
              getRows={format =>
                /* JSON/XML são dados, não relatório: preserva ISO/valor bruto.
                   CSV/HTML continuam usando a máscara de exibição escolhida. */
                format === 'json' || format === 'xml'
                  ? sorted
                  : formatRowsForExport(sorted, cols, c => metaOf(c)?.type, formats)
              }
              getRowsAsync={async (format, onProgress, signal) => {
                if (format === 'json' || format === 'xml') {
                  onProgress?.(sorted.length, sorted.length);
                  return sorted;
                }
                const CHUNK = 400;
                const out: Array<Record<string, any>> = [];
                for (let start = 0; start < sorted.length; start += CHUNK) {
                  if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
                  const slice = sorted.slice(start, start + CHUNK);
                  out.push(...formatRowsForExport(slice, cols, c => metaOf(c)?.type, formats));
                  onProgress?.(Math.min(start + CHUNK, sorted.length), sorted.length);
                  if (start + CHUNK < sorted.length) {
                    await new Promise<void>(resolve => setTimeout(resolve, 0));
                  }
                }
                return out;
              }}
              columns={cols}
              sessionId={sessionId}
              cursorId={cursorId}
              incomplete={incomplete}
              more={more}
              beforeExport={commitDraft}
              onCursorConsumed={onCursorConsumed}
              onEvent={onExportEvent}
            />
          </div>
        </div>
      )}
      <div
        className="grid-wrap"
        ref={wrapRef}
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        onMouseDown={handleGridMouseDown}
        onMouseOver={handleGridMouseOver}
        onClickCapture={event => {
          const target = event.target as HTMLElement | null;
          const td = target?.closest('td') as HTMLTableCellElement | null;
          const tr = td?.closest('tr[data-row]') as HTMLTableRowElement | null;
          if (!td || !tr) return;
          const row = Number(tr.dataset.row);
          const col = td.cellIndex - 1;
          if (Number.isFinite(row) && col >= 0 && col < cols.length) setCursor({ row, col });
        }}
        tabIndex={0}
        role="region"
        aria-label="Resultados da consulta"
        aria-activedescendant={cursor ? gridCellId(cursor.row, cursor.col) : undefined}
      >
        <table
          className="grid"
          role="grid"
          aria-label="Resultados da consulta"
          aria-multiselectable="true"
          aria-rowcount={sorted.length + 1}
          aria-colcount={cols.length + 1}
          style={widthsFor ? { tableLayout: 'fixed' } : undefined}
        >
          {widthsFor && (
            <colgroup>
              {widthsFor.map((width, i) => (
                <col key={i} style={{ width: `${width}px` }} />
              ))}
            </colgroup>
          )}
          <thead>
            <tr role="row">
              <th
                className={`rownum${frozenOffsets ? ' is-frozen' : ''}`}
                scope="col"
                role="columnheader"
                aria-colindex={1}
                style={frozenOffsets ? { left: 0 } : undefined}
              >
                #
              </th>
              {cols.map((c, ci) => {
                const m = metaOf(c);
                const dir = sort?.col === c ? sort.dir : null;
                const columnEdit = edit?.columns[c];
                const frozenLeft = frozenOffsets && ci < frozenCols
                  ? frozenOffsets[ci + 1]
                  : undefined;
                const readOnly = Boolean(
                  columnEdit && !columnEdit.editable && !edit?.expired,
                );
                const title = [
                  c,
                  m?.type,
                  m?.pk ? 'PK' : null,
                  m?.fk ? 'FK' : null,
                  m?.nullable === false ? 'NOT NULL' : null,
                  readOnly && columnEdit?.reason ? columnEdit.reason : null,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <th
                    key={c}
                    scope="col"
                    role="columnheader"
                    aria-colindex={ci + 2}
                    aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
                    className={
                      [
                        kindOf(c) === 'number' ? 'is-num' : '',
                        dir ? 'is-sorted' : '',
                        frozenLeft !== undefined ? 'is-frozen' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                    style={frozenLeft !== undefined ? { left: frozenLeft } : undefined}
                  >
                    <button
                      type="button"
                      className="grid__sort"
                      onClick={() => toggle(c)}
                      title={`${title} — clique para ordenar (asc · desc · original)`}
                    >
                      {m?.type && (
                        <span className="grid__icon" aria-hidden="true">
                          <TypeGlyph type={m.type} />
                        </span>
                      )}
                      <span className="grid__col">{c}</span>
                      {m?.pk && <span className="colflag colflag--pk">PK</span>}
                      {m?.fk && <span className="colflag colflag--fk">FK</span>}
                      {readOnly && (
                        <span
                          className="grid__lock"
                          title={columnEdit?.reason ?? 'Somente leitura'}
                          aria-label={`Somente leitura: ${columnEdit?.reason ?? ''}`}
                        >
                          <IconLock size={10} />
                        </span>
                      )}
                      <span className="grid__caret" aria-hidden="true">
                        <IconChevronDown />
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {topPad > 0 && (
              <tr className="grid-spacer" aria-hidden="true">
                <td colSpan={cols.length + 1} style={{ height: topPad }} />
              </tr>
            )}
            {visible.map((r: any, i: number) => {
              const absolute = visibleStart + i;
              const rowId = r?.[ROW_ID_PROPERTY] ? String(r[ROW_ID_PROPERTY]) : '';
              const postedRow = Boolean(rowId && postedRowIds.has(rowId));
              return (
                <tr
                  key={absolute}
                  ref={i === 0 ? firstRowRef : undefined}
                  data-row={absolute}
                  role="row"
                  style={{ height: rowHeight }}
                  aria-rowindex={absolute + 2}
                >
                  <td
                    className={`rownum${frozenOffsets ? ' is-frozen' : ''}`}
                    role="rowheader"
                    aria-colindex={1}
                    style={frozenOffsets ? { left: 0 } : undefined}
                  >
                    {absolute + 1}
                    {postedRow && (
                      <span
                        className="cell-post-dot"
                        title="linha com alteração nesta transação"
                        aria-label="linha com alteração nesta transação"
                      />
                    )}
                  </td>
                  {cols.map((c, ci) => {
                    const column = metaOf(c);
                    const selected = isGridCellSelected(selectionRange, absolute, ci);
                    const frozenLeft = frozenOffsets && ci < frozenCols
                      ? frozenOffsets[ci + 1]
                      : undefined;
                    const columnEdit =
                      edit?.editable && !edit.expired ? edit.columns[c] : undefined;
                    const editable = Boolean(columnEdit?.editable && rowId);
                    const journalEntry = rowId
                      ? resultJournal[editKey(rowId, c)]
                      : undefined;
                    const posted = Boolean(
                      journalEntry && !Object.is(r?.[c], journalEntry.original),
                    );
                    const isEditing = draft?.rowId === rowId && draft.column === c;
                    const linked =
                      column?.fkRef && onLinkedQuery
                        ? cachedLinkedQuery(column.fkRef, r, name => metaOf(name)?.type)
                        : null;
                    if (
                      isEditing &&
                      columnEdit &&
                      (columnEdit.kind === 'text' ||
                        columnEdit.kind === 'number' ||
                        columnEdit.kind === 'raw')
                    ) {
                      return (
                        <td
                          key={c}
                          id={gridCellId(absolute, ci)}
                          role="gridcell"
                          aria-colindex={ci + 2}
                          className={[
                            'cell--editing',
                            selected ? 'cell--selected' : '',
                            frozenLeft !== undefined ? 'cell--frozen' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          style={frozenLeft !== undefined ? { left: frozenLeft } : undefined}
                          aria-selected={selected ? 'true' : undefined}
                        >
                          <CellEditor
                            ref={cellEditorRef}
                            column={c}
                            rowNumber={absolute + 1}
                            value={draftRef.current?.value ?? draft?.value}
                            edit={columnEdit}
                            onCommit={commitCell}
                            onDraftChange={next => {
                              const active = draftRef.current;
                              if (!active) return;
                              /* Só o ref: teclar não re-renderiza o grid inteiro. */
                              draftRef.current = { ...active, value: next };
                            }}
                            onCancel={() => {
                              setDraft(null);
                              draftRef.current = null;
                            }}
                          />
                        </td>
                      );
                    }
                    return (
                      <Cell
                        key={c}
                        cellId={gridCellId(absolute, ci)}
                        colIndex={ci}
                        row={r}
                        column={c}
                        rowNumber={absolute + 1}
                        value={r?.[c]}
                        type={column?.type}
                        formats={formats}
                        editable={editable}
                        posted={posted}
                        active={isEditing || (cursor?.row === absolute && cursor?.col === ci)}
                        selected={selected}
                        frozenLeft={frozenLeft}
                        readOnlyReason={
                          !editable && columnEdit ? columnEdit.reason : undefined
                        }
                        linked={linked}
                        onLinkedQuery={onLinkedQuery}
                        onStartEdit={editable ? startEdit : undefined}
                        onLobAction={onLobAction}
                      />
                    );
                  })}
                </tr>
              );
            })}
            {bottomPad > 0 && (
              <tr className="grid-spacer" aria-hidden="true">
                <td colSpan={cols.length + 1} style={{ height: bottomPad }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {footerNote && (
        <p className="grid-note" role="status" aria-live="polite">
          {footerNote}
        </p>
      )}
      {draft &&
        (draft.kind === 'date' || draft.kind === 'timestamp') &&
        edit?.columns[draft.column] && (
          <DateEditorPopover
            ref={dateEditorRef}
            column={draft.column}
            rowNumber={sorted.findIndex(row => row?.[ROW_ID_PROPERTY] === draft.rowId) + 1}
            initial={draft.value}
            edit={edit.columns[draft.column]}
            anchor={draft.anchor}
            onApply={commitCell}
            onCancel={() => {
              setDraft(null);
              draftRef.current = null;
            }}
          />
        )}
    </div>
  );
}


/* Abas de execução (janelas SQL): cada uma é uma sessão Oracle própria.
   O nome e a cor vêm da conexão salva; a mesma conexão pode ter N abas. */
/** Hora local HH:MM para o title das abas; vazio enquanto não há carga. */
