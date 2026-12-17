import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconChevronDown, IconDownload } from '../ui/icons';
import { getOctoBaseApi } from '../services/api';

/* Exportação da grade de resultados.
 * O botão só aparece quando há um result set; o menu oferece os quatro formatos
 * implementados no OctoBase. JSON é uma decisão local (docs/GUIDELINES.md). */

export type ExportFormat = 'csv' | 'json' | 'xml' | 'html';

export type ResultExportEvent =
  | {
      kind: 'done';
      format: ExportFormat;
      path: string;
      rows: number;
      bytes?: number;
      /** O cursor do servidor foi consumido; o grid deve limpar `more`. */
      cursorConsumed?: boolean;
    }
  | { kind: 'canceled'; format: ExportFormat }
  | { kind: 'error'; format: ExportFormat; error: unknown };

type Props = {
  columns: string[];
  rows: Array<Record<string, any>>;
  /** Formata as linhas só no momento da exportação (evita cópia eager). */
  getRows: (format: ExportFormat) => Array<Record<string, any>>;
  /** Sincroniza em blocos (yield ao main thread) com progresso/cancelamento. */
  getRowsAsync?: (
    format: ExportFormat,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
  ) => Promise<Array<Record<string, any>>>;
  /** Sessão e cursor abertos: exporta todas as linhas no main, sem IPC de rows. */
  sessionId?: string;
  cursorId?: string;
  /** Uma página falhou: o resultado carregado não é o total da query. */
  incomplete?: boolean;
  /** Há mais linhas no cursor: exportar agora levaria só as carregadas. */
  more?: boolean;
  /** Aplica/flusha edição pendente antes de formatar; false cancela. */
  beforeExport?: () => Promise<boolean> | boolean;
  /** Chamado quando o main consumiu o cursor do servidor. */
  onCursorConsumed?: () => void;
  onEvent: (event: ResultExportEvent) => void;
};

const FORMATS: Array<{ format: ExportFormat; label: string; description: string }> = [
  { format: 'csv', label: 'CSV', description: 'Valores separados por vírgula, com cabeçalho' },
  { format: 'json', label: 'JSON', description: 'Array de objetos, um registro por item' },
  { format: 'xml', label: 'XML', description: 'Documento ROWSET/ROW, uma coluna por elemento' },
  { format: 'html', label: 'HTML', description: 'Tabela autônoma pronta para o navegador' },
];

const MENU_WIDTH = 304;
const MENU_HEIGHT = 250;

export function ExportMenu({
  columns,
  rows,
  getRows,
  getRowsAsync,
  sessionId,
  cursorId,
  incomplete,
  more,
  beforeExport,
  onCursorConsumed,
  onEvent,
}: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [progress, setProgress] = useState<{ rows: number; bytes: number } | null>(null);
  const [preparing, setPreparing] = useState<{ done: number; total: number } | null>(null);
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();
  const cursorExport = Boolean(cursorId && sessionId && columns.length);

  function openMenu() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    const below = rect.bottom + 6;
    const top = below + MENU_HEIGHT > window.innerHeight ? Math.max(8, rect.top - MENU_HEIGHT - 6) : below;
    setPos({ left, top });
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    // Fora do menu/botão fecha; Escape devolve o foco ao gatilho. Scroll/resize
    // fecham para o popover não descolar do botão (mesmo padrão da árvore).
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onReflow = () => setOpen(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    first?.focus({ preventScroll: true });
  }, [open]);

  async function choose(format: ExportFormat) {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
    if (!window.api) {
      onEvent({
        kind: 'error',
        format,
        error: new Error('Exportação indisponível — rode via Electron (npm run dev:electron).'),
      });
      return;
    }
    const api = getOctoBaseApi();
    const controller = new AbortController();
    prepareAbortRef.current = controller;
    setBusy(format);
    setProgress({ rows: 0, bytes: 0 });
    setPreparing(null);
    let unsubscribe: (() => void) | undefined;
    try {
      /* Escolhe o destino ANTES de formatar/clonar; o token opaco evita que o
         caminho volte ao renderer. O flush da edição não clona as linhas. */
      if (beforeExport && (await beforeExport()) === false) {
        onEvent({ kind: 'canceled', format });
        return;
      }
      let token: string | undefined;
      if (api.pickExportPath) {
        const picked = await api.pickExportPath({ format });
        if (!picked || picked.canceled) {
          onEvent({ kind: 'canceled', format });
          return;
        }
        token = picked.token;
        setActiveToken(token);
        if (api.onExportProgress) {
          unsubscribe = api.onExportProgress(event => {
            if (event.token === token) setProgress({ rows: event.rows, bytes: event.bytes });
          });
        }
      }
      if (controller.signal.aborted) {
        onEvent({ kind: 'canceled', format });
        return;
      }
      const data = cursorExport
        ? []
        : getRowsAsync
          ? await getRowsAsync(
              format,
              (done, total) => setPreparing({ done, total }),
              controller.signal,
            )
          : getRows(format);
      if (controller.signal.aborted) {
        onEvent({ kind: 'canceled', format });
        return;
      }
      setPreparing(null);
      const result = await api.exportResults({
        format,
        columns,
        rows: data,
        token,
        ...(cursorExport ? { sessionId, cursorId } : {}),
      });
      if (result?.canceled) {
        if (cursorExport) onCursorConsumed?.();
        onEvent({ kind: 'canceled', format });
        return;
      }
      if (result?.cursorConsumed) onCursorConsumed?.();
      onEvent({
        kind: 'done',
        format,
        path: String(result?.path ?? ''),
        rows: Number(result?.rows ?? data.length),
        bytes: typeof result?.bytes === 'number' ? result.bytes : undefined,
        cursorConsumed: Boolean(result?.cursorConsumed),
      });
    } catch (error) {
      if (controller.signal.aborted) {
        onEvent({ kind: 'canceled', format });
        return;
      }
      onEvent({ kind: 'error', format, error });
    } finally {
      unsubscribe?.();
      if (prepareAbortRef.current === controller) prepareAbortRef.current = null;
      setPreparing(null);
      setProgress(null);
      setActiveToken(null);
      setBusy(null);
    }
  }

  async function cancelExport() {
    prepareAbortRef.current?.abort();
    if (!activeToken) return;
    try {
      await getOctoBaseApi().cancelExport({ token: activeToken });
    } catch {
      /* o export em voo vai reportar o erro */
    }
  }

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[current < 0 ? 0 : (current + 1) % items.length].focus({ preventScroll: true });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length].focus({
        preventScroll: true,
      });
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0].focus({ preventScroll: true });
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1].focus({ preventScroll: true });
    } else if (event.key === 'Tab') {
      // Mantém o foco no gatilho; o próximo Tab segue a ordem normal da página.
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn--ghost export-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={Boolean(busy)}
        disabled={Boolean(busy)}
        title={cursorExport
          ? `Exportar todas as linhas do cursor — CSV, JSON, XML ou HTML`
          : `Exportar ${rows.length} linha(s)${more ? ' carregadas' : ''} — CSV, JSON, XML ou HTML`}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) openMenu();
          }
        }}
      >
        <IconDownload />
        <span>{busy ? 'Exportando…' : 'Exportar'}</span>
        <span className="export-trigger__caret" aria-hidden="true">
          <IconChevronDown size={12} />
        </span>
      </button>

      {busy && (
        <span className="export-progress" role="status" aria-live="polite">
          {preparing
            ? `Preparando ${preparing.done} de ${preparing.total} linha(s)…`
            : progress
              ? `${progress.rows} linha(s)…`
              : 'Exportando…'}
          <button
            type="button"
            className="btn btn--ghost export-cancel"
            onClick={() => void cancelExport()}
            title="Cancelar a exportação em andamento"
          >
            Cancelar
          </button>
        </span>
      )}

      {open &&
        pos &&
        createPortal(
          <div
            id={menuId}
            ref={menuRef}
            className="popmenu export-menu"
            style={{ left: pos.left, top: pos.top }}
            role="menu"
            aria-label="Exportar resultados da consulta"
            onKeyDown={onMenuKeyDown}
          >
            <div className="export-menu__head">
              <span>Exportar resultados</span>
              <span className="export-menu__count">{rows.length} linha(s)</span>
            </div>
            {incomplete && (
              <p className="export-menu__note">
                Resultado incompleto: uma página falhou. Reexecute a consulta antes de exportar.
              </p>
            )}
            {!incomplete && more && !cursorExport && (
              <p className="export-menu__note">
                Há mais linhas no cursor: exporta as {rows.length} carregadas. Role (ou use
                Page Down) até o fim do resultado antes de exportar para incluir o restante.
              </p>
            )}
            {!incomplete && more && cursorExport && (
              <p className="export-menu__note">
                Exporta todas as linhas do cursor, inclusive as ainda não carregadas no grid.
              </p>
            )}
            {FORMATS.map(item => (
              <button
                key={item.format}
                type="button"
                role="menuitem"
                className="popmenu__item export-menu__item"
                title={item.description}
                onClick={() => void choose(item.format)}
              >
                <span className="export-menu__ext">{item.label}</span>
                <span className="export-menu__body">
                  <span className="export-menu__desc">{item.description}</span>
                </span>
                <span className="popmenu__hint">.{item.format}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
