import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { validateEditValue } from '../../electron/editValues';
import type { EditColumn } from '../../electron/editTypes';
import {
  daysInMonth,
  joinWallClock,
  monthMatrix,
  shiftMonth,
  splitIso,
  type CalendarDay,
} from './calendar';
import { usePopoverFocus } from './popoverFocus';

export type DateEditorHandle = {
  commit: () => Promise<boolean>;
  cancel: () => void;
};

type Rect = { left: number; top: number; width: number; height: number };

type Props = {
  column: string;
  rowNumber: number;
  initial: unknown;
  edit: EditColumn;
  anchor: Rect;
  onApply: (value: string | null) => Promise<{ ok: boolean; error?: string }>;
  onCancel: () => void;
};

const WEEKDAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const POPOVER_WIDTH = 300;
/* Formatter é caro de construir e o popover re-renderiza a cada clique de dia;
   constante de módulo (pt-BR, UTC) em vez de instanciar por render. */
const MONTH_YEAR = new Intl.DateTimeFormat('pt-BR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function nowTime(): string {
  const now = new Date();
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function addDays(iso: string, delta: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day + delta);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function shiftDateMonth(iso: string, delta: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const shifted = shiftMonth(year, month, delta);
  const maxDay = daysInMonth(shifted.year, shifted.month);
  const nextDay = Math.min(day, maxDay);
  return `${shifted.year}-${pad(shifted.month)}-${pad(nextDay)}`;
}

/** Calendário DATE/TIMESTAMP em popover portal. O valor só vai ao banco no
    Aplicar; Esc/clique fora cancelam. */
export const DateEditorPopover = forwardRef<DateEditorHandle, Props>(
  function DateEditorPopover(
    { column, rowNumber, initial, edit, anchor, onApply, onCancel },
    ref,
  ) {
    const parts = splitIso(initial === null || initial === undefined ? null : String(initial));
    const [date, setDate] = useState(parts.date || todayIso());
    const [time, setTime] = useState(parts.time || '00:00:00');
    const [fraction, setFraction] = useState(parts.fraction || '');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const panelRef = useRef<HTMLDivElement>(null);
    const inFlightRef = useRef<Promise<boolean> | null>(null);
    const [panelHeight, setPanelHeight] = useState(370);
    const [viewport, setViewport] = useState(() => ({
      width: typeof window === 'undefined' ? 0 : window.innerWidth,
      height: typeof window === 'undefined' ? 0 : window.innerHeight,
    }));

    useEffect(() => {
      const onResize = () =>
        setViewport({ width: window.innerWidth, height: window.innerHeight });
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);
    useLayoutEffect(() => {
      const height = panelRef.current?.getBoundingClientRect().height;
      if (height && Math.abs(height - panelHeight) > 0.5) setPanelHeight(height);
    }, [panelHeight, error]);

    const parsed = date.split('-').map(Number);
    const selected = {
      year: parsed[0] || new Date().getFullYear(),
      month: parsed[1] || 1,
    };
    const [viewYear, setViewYear] = useState(selected.year);
    const [viewMonth, setViewMonth] = useState(selected.month);

    const grid = useMemo(() => monthMatrix(viewYear, viewMonth), [viewYear, viewMonth]);
    const today = todayIso();

    const doCommit = async (value: string | null): Promise<boolean> => {
      if (busy) return false;
      setBusy(true);
      setError(null);
      try {
        const result = await onApply(value);
        if (result.ok) return true;
        setError(result.error ?? 'Falha ao gravar.');
        return false;
      } finally {
        setBusy(false);
      }
    };

    const commit = (): Promise<boolean> => {
      if (inFlightRef.current) return inFlightRef.current;
      const value = joinWallClock(
        date,
        time,
        edit.kind === 'timestamp' ? fraction : undefined,
      );
      const validated = validateEditValue(edit, value);
      if (!validated.ok) {
        setError(validated.error);
        return Promise.resolve(false);
      }
      const promise = doCommit(validated.value);
      inFlightRef.current = promise;
      void promise.finally(() => {
        if (inFlightRef.current === promise) inFlightRef.current = null;
      });
      return promise;
    };

    const cancel = () => {
      if (!busy) onCancel();
    };

    usePopoverFocus(panelRef, cancel);
    useImperativeHandle(ref, () => ({ commit, cancel }));

    const goToDate = (iso: string) => {
      setDate(iso);
      const [year, month] = iso.split('-').map(Number);
      setViewYear(year);
      setViewMonth(month);
      setError(null);
    };

    const chooseDay = (cell: CalendarDay) => {
      setDate(cell.date);
      if (!cell.inMonth) {
        const [year, month] = cell.date.split('-').map(Number);
        setViewYear(year);
        setViewMonth(month);
      }
      setError(null);
    };

    const goMonth = (delta: number) => {
      const next = shiftMonth(viewYear, viewMonth, delta);
      setViewYear(next.year);
      setViewMonth(next.month);
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
        const target = event.target as HTMLElement;
        if (target.tagName === 'BUTTON') return;
        event.preventDefault();
        void commit();
        return;
      }
      const target = event.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        setDate(current => addDays(current, event.key === 'ArrowLeft' ? -1 : 1));
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        setDate(current => addDays(current, event.key === 'ArrowUp' ? -7 : 7));
      } else if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        setDate(current => shiftDateMonth(current, event.key === 'PageUp' ? -1 : 1));
      }
    };

    const below = anchor.top + anchor.height + 8;
    const flip = below + panelHeight > viewport.height;
    const left = Math.min(
      Math.max(8, anchor.left),
      Math.max(8, viewport.width - POPOVER_WIDTH - 8),
    );
    const style: React.CSSProperties = flip
      ? {
          left,
          bottom: Math.max(8, viewport.height - anchor.top + 8),
          width: POPOVER_WIDTH,
        }
      : { left, top: below, width: POPOVER_WIDTH };

    return createPortal(
      <>
        <div className="popover-backdrop" onMouseDown={cancel} aria-hidden="true" />
        <div
          className={`date-popover${flip ? ' is-flipped' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label={`Editar ${column}, linha ${rowNumber}`}
          ref={panelRef}
          tabIndex={-1}
          style={style}
          onKeyDown={onKeyDown}
          onMouseDown={event => event.stopPropagation()}
        >
          <header className="date-popover__head">
            <button
              type="button"
              className="btn btn--ghost btn--compact"
              aria-label="Mês anterior"
              onClick={() => goMonth(-1)}
            >
              ‹
            </button>
            <strong className="date-popover__month">
              {MONTH_YEAR.format(new Date(Date.UTC(viewYear, viewMonth - 1, 1)))}
            </strong>
            <button
              type="button"
              className="btn btn--ghost btn--compact"
              aria-label="Próximo mês"
              onClick={() => goMonth(1)}
            >
              ›
            </button>
          </header>

          <div className="date-popover__weekdays" aria-hidden="true">
            {WEEKDAYS.map((day, index) => (
              <span key={`${day}-${index}`}>{day}</span>
            ))}
          </div>

          <div className="date-popover__grid" role="group" aria-label="Dias do mês">
            {grid.map(cell => {
              const isSelected = cell.date === date;
              const isToday = cell.date === today;
              return (
                <button
                  key={cell.date}
                  type="button"
                  className={[
                    'date-popover__day',
                    cell.inMonth ? '' : 'is-outside',
                    isSelected ? 'is-selected' : '',
                    isToday ? 'is-today' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  aria-label={cell.date}
                  onClick={() => chooseDay(cell)}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="date-popover__time">
            <label>
              <span>Hora</span>
              <input
                className="input input--compact"
                value={time}
                onChange={event => setTime(event.target.value)}
                placeholder="HH:MM:SS"
                aria-label="Hora"
                spellCheck={false}
              />
            </label>
            {edit.kind === 'timestamp' && (
              <label>
                <span>Fração</span>
                <input
                  className="input input--compact"
                  value={fraction}
                  onChange={event => setFraction(event.target.value.replace(/\D/g, '').slice(0, 9))}
                  placeholder="FF"
                  inputMode="numeric"
                  aria-label="Fração de segundos"
                />
              </label>
            )}
          </div>

          {error && (
            <div className="date-popover__error" role="alert">
              {error}
            </div>
          )}

          <footer className="date-popover__foot">
            <div className="date-popover__quick">
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={() => goToDate(today)}
              >
                Hoje
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={() => {
                  goToDate(todayIso());
                  setTime(nowTime());
                }}
              >
                Agora
              </button>
              {edit.nullable && (
                <button
                  type="button"
                  className="btn btn--ghost btn--compact"
                  onClick={() => void doCommit(null)}
                  disabled={busy}
                >
                  NULL
                </button>
              )}
            </div>
            <div className="date-popover__actions">
              <button type="button" className="btn btn--ghost" onClick={cancel} disabled={busy}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void commit()}
                disabled={busy}
              >
                Aplicar
              </button>
            </div>
          </footer>
        </div>
      </>,
      document.body,
    );
  },
);
