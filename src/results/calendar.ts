/* Matemática do calendário em wall-clock, sem timezone do usuário. Usado pelo
   DateEditorPopover para DATE/TIMESTAMP. */

export type CalendarDay = {
  /** Dia do mês (1–31). */
  day: number;
  /** Se pertence ao mês exibido (senão é o preenchimento do mês vizinho). */
  inMonth: boolean;
  /** AAAA-MM-DD. */
  date: string;
};

function utcDate(year: number, monthIndex: number, day: number): Date {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, monthIndex, day);
  return date;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

function isoDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 42 células (6×7), começando no domingo. */
export function monthMatrix(year: number, month: number): CalendarDay[] {
  const first = utcDate(year, month - 1, 1);
  const startDay = first.getUTCDay(); // 0 = domingo (pt-BR)
  const out: CalendarDay[] = [];
  for (let i = 0; i < 42; i++) {
    const date = utcDate(year, month - 1, 1 + (i - startDay));
    out.push({
      day: date.getUTCDate(),
      inMonth: date.getUTCMonth() === month - 1 && date.getUTCFullYear() === year,
      date: isoDate(date),
    });
  }
  return out;
}

export function shiftMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

const ISO_DAY = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?/;

export type WallClockParts = {
  date: string;
  time: string;
  fraction: string;
};

/** Extrai as partes de um valor ISO vindo do grid.
    O main serializa DATE/TIMESTAMP como ISO **UTC** (`toISOString`). O grid
    exibe no fuso local; o editor precisa dos mesmos componentes locais, senão
    um Aplicar sem mudança grava o horário deslocado. Strings sem Z/offset já
    são wall-clock e são lidas literalmente. Inválido → vazio/00:00:00. */
export function splitIso(value: string | null | undefined): WallClockParts {
  const text = String(value ?? '');
  const match = ISO_DAY.exec(text);
  if (!match) return { date: '', time: '00:00:00', fraction: '' };
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    return { date: match[1], time: match[2], fraction: match[3] ?? '' };
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return { date: match[1], time: match[2], fraction: match[3] ?? '' };
  }
  const localDate = `${date.getFullYear()}-${pad2(String(date.getMonth() + 1))}-${pad2(String(date.getDate()))}`;
  const localTime = `${pad2(String(date.getHours()))}:${pad2(String(date.getMinutes()))}:${pad2(String(date.getSeconds()))}`;
  const fraction = String(date.getMilliseconds()).padStart(3, '0').replace(/0+$/, '');
  return { date: localDate, time: localTime, fraction };
}

function pad2(value: string): string {
  return value.padStart(2, '0');
}

/** Monta o ISO wall-clock sem timezone. Aceita HH:MM ou HH:MM:SS. */
export function joinWallClock(
  date: string,
  time: string,
  fraction?: string,
): string {
  const parts = time.split(':');
  const hour = pad2((parts[0] ?? '0').replace(/\D/g, '') || '0');
  const minute = pad2((parts[1] ?? '0').replace(/\D/g, '') || '0');
  const second = pad2((parts[2] ?? '0').replace(/\D/g, '') || '0');
  const digits = String(fraction ?? '').replace(/\D/g, '').slice(0, 9);
  return `${date}T${hour}:${minute}:${second}${digits ? `.${digits}` : ''}`;
}
