/* Formatos de exibição por tipo Oracle — schema, defaults e validação.
   O valor nativo fica no driver e a máscara é aplicada só na
   apresentação/exportação. Este módulo é puro para rodar no renderer e nos
   testes Node (sem React/Electron). */

export type DateFormatKind = 'date' | 'timestamp' | 'timestampTz' | 'timestampLtz';
export type DataFormatKind = DateFormatKind | 'number';

export interface DataFormatMasks {
  date: string;
  timestamp: string;
  timestampTz: string;
  timestampLtz: string;
  number: string;
}

export interface DataFormats extends DataFormatMasks {
  locale: string;
}

export interface DataLocale {
  id: string;
  label: string;
  masks: Readonly<DataFormatMasks>;
}

export const DATA_FORMAT_KINDS: readonly DataFormatKind[] = Object.freeze([
  'date',
  'timestamp',
  'timestampTz',
  'timestampLtz',
  'number',
]);

export const DEFAULT_DATA_LOCALE = 'pt-BR';

function masksFor(date: string, time: string, meridiem = ''): DataFormatMasks {
  const timestamp = `${date} ${time}XFF6${meridiem}`;
  return {
    date: `${date} ${time}${meridiem}`,
    timestamp,
    timestampTz: `${timestamp} TZR`,
    timestampLtz: timestamp,
    number: 'FM999G999G999G999G990D00',
  };
}

/** Catálogo curado de localidades: presets Oracle + Intl da localidade. */
export const DATA_LOCALES: readonly DataLocale[] = Object.freeze(
  [
    { id: 'pt-BR', label: 'Brasil (pt-BR)', masks: masksFor('DD/MM/YYYY', 'HH24:MI:SS') },
    { id: 'en-US', label: 'Estados Unidos (en-US)', masks: masksFor('MM/DD/YYYY', 'HH12:MI:SS', ' AM') },
    { id: 'en-GB', label: 'Reino Unido (en-GB)', masks: masksFor('DD/MM/YYYY', 'HH24:MI:SS') },
    { id: 'es-ES', label: 'Espanha (es-ES)', masks: masksFor('DD/MM/YYYY', 'HH24:MI:SS') },
    { id: 'es-MX', label: 'México (es-MX)', masks: masksFor('DD/MM/YYYY', 'HH12:MI:SS', ' AM') },
    { id: 'fr-FR', label: 'França (fr-FR)', masks: masksFor('DD/MM/YYYY', 'HH24:MI:SS') },
    { id: 'de-DE', label: 'Alemanha (de-DE)', masks: masksFor('DD.MM.YYYY', 'HH24:MI:SS') },
    { id: 'it-IT', label: 'Itália (it-IT)', masks: masksFor('DD/MM/YYYY', 'HH24:MI:SS') },
    { id: 'pt-PT', label: 'Portugal (pt-PT)', masks: masksFor('DD/MM/YYYY', 'HH24:MI:SS') },
    { id: 'ja-JP', label: 'Japão (ja-JP)', masks: masksFor('YYYY/MM/DD', 'HH24:MI:SS') },
    { id: 'zh-CN', label: 'China (zh-CN)', masks: masksFor('YYYY/MM/DD', 'HH24:MI:SS') },
    { id: 'ru-RU', label: 'Rússia (ru-RU)', masks: masksFor('DD.MM.YYYY', 'HH24:MI:SS') },
  ].map(locale => Object.freeze({ ...locale, masks: Object.freeze(locale.masks) })),
);

export function dataLocaleById(id: unknown): DataLocale | null {
  if (typeof id !== 'string') return null;
  return DATA_LOCALES.find(locale => locale.id === id) ?? null;
}

export function isDataLocale(id: unknown): boolean {
  return dataLocaleById(id) !== null;
}

/** Normaliza qualquer tag para o catálogo curado; desconhecida cai em pt-BR. */
export function resolveDataLocale(locale?: unknown): string {
  return dataLocaleById(locale)?.id ?? DEFAULT_DATA_LOCALE;
}

export function dataFormatsForLocale(id: unknown): DataFormats | null {
  const locale = dataLocaleById(id);
  if (!locale) return null;
  return { locale: locale.id, ...locale.masks };
}

export function isLocalePreset(formats: DataFormats): boolean {
  const locale = dataLocaleById(formats.locale);
  if (!locale) return false;
  return DATA_FORMAT_KINDS.every(kind => formats[kind] === locale.masks[kind]);
}

/** Formatos canônicos do Oracle; DATE ganha hora para não regredir o grid. */
export const DEFAULT_DATA_FORMATS: Readonly<DataFormats> = Object.freeze({
  locale: DEFAULT_DATA_LOCALE,
  date: 'DD-MON-RR HH24:MI:SS',
  timestamp: 'DD-MON-RR HH.MI.SSXFF AM',
  timestampTz: 'DD-MON-RR HH.MI.SSXFF AM TZR',
  timestampLtz: 'DD-MON-RR HH.MI.SSXFF AM',
  number: 'TM9',
});

class MaskError extends Error {}

function fail(message: string): never {
  throw new MaskError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/* --------------------------- Tokenização de data ------------------------- */

type MaskToken = { type: 'element'; value: string } | { type: 'literal'; value: string };

/* Máscaras vêm do usuário e se repetem em todas as células: cachear validação e
   tokenização evita reparsear a mesma string milhares de vezes por grid. */
const VALIDATION_CACHE = new Map<string, string | null>();
const DATE_TOKEN_CACHE = new Map<string, MaskToken[]>();

/* Ordem decrescente de tamanho: o tokenizador sempre consome o elemento mais
   longo primeiro (HH24 antes de HH, FF6 antes de FF, MONTH antes de MON). */
const DATE_ELEMENTS: readonly string[] = [
  'A.M./P.M.',
  'AM/PM',
  'A.M.',
  'P.M.',
  'MONTH',
  'HH24',
  'HH12',
  'RRRR',
  'YYYY',
  'TZH',
  'TZM',
  'TZR',
  'TZD',
  'FF1',
  'FF2',
  'FF3',
  'FF4',
  'FF5',
  'FF6',
  'FF7',
  'FF8',
  'FF9',
  'MON',
  'DAY',
  'DDD',
  'HH',
  'MI',
  'SS',
  'FF',
  'RR',
  'YY',
  'MM',
  'DD',
  'DY',
  'AM',
  'PM',
  'X',
  'FM',
].sort((a, b) => b.length - a.length);

function splitElementRun(run: string): string[] {
  const out: string[] = [];
  let pos = 0;
  while (pos < run.length) {
    const rest = run.slice(pos).toUpperCase();
    const element = DATE_ELEMENTS.find(candidate => rest.startsWith(candidate));
    if (!element) fail(`Elemento de máscara não suportado: ${run}`);
    out.push(run.slice(pos, pos + element.length));
    pos += element.length;
  }
  return out;
}

function tokenizeDateMask(mask: string): MaskToken[] {
  if (!mask.trim()) fail('Máscara de data vazia.');
  const tokens: MaskToken[] = [];
  let i = 0;
  while (i < mask.length) {
    const ch = mask[i];

    if (ch === '"') {
      let j = i + 1;
      let text = '';
      let closed = false;
      while (j < mask.length) {
        if (mask[j] === '"') {
          if (mask[j + 1] === '"') {
            text += '"';
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        text += mask[j];
        j += 1;
      }
      if (!closed) fail('Aspas não fechadas na máscara de data.');
      tokens.push({ type: 'literal', value: text });
      i = j + 1;
      continue;
    }

    /* AM/PM e A.M./P.M. são um único elemento de meridiano; sem isto o
       tokenizador veria "AM" + "/" + "PM" e produziria "PM/PM". */
    const combined = ['A.M./P.M.', 'AM/PM', 'A.M.', 'P.M.'].find(
      candidate => mask.slice(i, i + candidate.length).toUpperCase() === candidate,
    );
    if (combined) {
      tokens.push({ type: 'element', value: mask.slice(i, i + combined.length) });
      i += combined.length;
      continue;
    }

    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i;
      while (j < mask.length && /[A-Za-z0-9]/.test(mask[j])) j += 1;
      const run = mask.slice(i, j);
      for (const element of splitElementRun(run)) {
        tokens.push({ type: 'element', value: element });
      }
      i = j;
      continue;
    }

    tokens.push({ type: 'literal', value: ch });
    i += 1;
  }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== 'element' || token.value.toUpperCase() !== 'FM') continue;
    const next = tokens[index + 1];
    if (!next || next.type !== 'element' || next.value.toUpperCase() === 'FM') {
      fail('FM deve preceder um elemento de máscara.');
    }
  }

  return tokens;
}

/* ------------------------- Tokenização de número ------------------------- */

function validateNumberMask(mask: string): void {
  const trimmed = mask.trim();
  if (!trimmed) return; // vazio = valor nativo
  if (/^TM9?$/i.test(trimmed)) return; // texto mínimo do Oracle

  let digits = 0;
  let decimalDigits = 0;
  let seenDecimal = false;
  for (let i = 0; i < mask.length; i += 1) {
    const ch = mask[i];
    if (ch === '9' || ch === '0') {
      digits += 1;
      if (seenDecimal) decimalDigits += 1;
      continue;
    }
    if (ch === 'G' || ch === 'g' || ch === 'S' || ch === 's') continue;
    if (ch === 'D' || ch === 'd') {
      if (seenDecimal) fail('D aparece mais de uma vez na máscara numérica.');
      seenDecimal = true;
      continue;
    }
    if ((ch === 'F' || ch === 'f') && /^fm/i.test(mask.slice(i, i + 2))) {
      i += 1;
      continue;
    }
    if (/[A-Za-z]/.test(ch)) {
      fail(`Elemento numérico não suportado: ${ch.toUpperCase()}`);
    }
    /* Demais caracteres são literais (sinais, espaço, separadores explícitos). */
  }
  if (!digits) fail('Máscara numérica sem dígitos.');
  if (seenDecimal && decimalDigits === 0) fail('D deve ser seguido de 9 ou 0.');
  if (decimalDigits > 100) fail('Máscara numérica com mais de 100 casas decimais.');
}

/* ----------------------------- API pública ------------------------------ */

export function validateDataFormat(kind: DataFormatKind, mask: string): string | null {
  if (typeof mask !== 'string') return 'Máscara inválida.';
  const cacheKey = `${kind}\u0000${mask}`;
  if (VALIDATION_CACHE.has(cacheKey)) return VALIDATION_CACHE.get(cacheKey) ?? null;
  let result: string | null;
  try {
    if (kind === 'number') validateNumberMask(mask);
    else tokenizeDateMask(mask);
    result = null;
  } catch (error) {
    result = error instanceof MaskError ? error.message : 'Máscara inválida.';
  }
  VALIDATION_CACHE.set(cacheKey, result);
  return result;
}

export function validateDataFormats(formats: DataFormats): Partial<Record<DataFormatKind, string>> {
  const errors: Partial<Record<DataFormatKind, string>> = {};
  for (const kind of DATA_FORMAT_KINDS) {
    const error = validateDataFormat(kind, formats[kind]);
    if (error) errors[kind] = error;
  }
  return errors;
}

export function normalizeDataFormats(raw: unknown): DataFormats {
  const stored = isRecord(raw) ? raw : {};
  const pick = (kind: DataFormatKind, fallback: string): string => {
    const value = stored[kind];
    return typeof value === 'string' && validateDataFormat(kind, value) === null
      ? value
      : fallback;
  };
  return {
    locale: dataLocaleById(stored.locale)?.id ?? DEFAULT_DATA_LOCALE,
    date: pick('date', DEFAULT_DATA_FORMATS.date),
    timestamp: pick('timestamp', DEFAULT_DATA_FORMATS.timestamp),
    timestampTz: pick('timestampTz', DEFAULT_DATA_FORMATS.timestampTz),
    timestampLtz: pick('timestampLtz', DEFAULT_DATA_FORMATS.timestampLtz),
    number: pick('number', DEFAULT_DATA_FORMATS.number),
  };
}

function normalizedType(type?: string | null): string {
  return String(type ?? '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tipo de data/hora a partir do rótulo do grid (ex.: `TIMESTAMP(6) WITH TIME ZONE`). */
export function dateKindForType(type?: string | null): DateFormatKind | null {
  const value = normalizedType(type);
  if (!value) return null;
  if (value === 'DATE' || value.startsWith('DATE(') || value.startsWith('DATE ')) return 'date';
  if (value === 'DATETIME') return 'timestamp';
  if (!value.includes('TIMESTAMP')) return null;
  if (value.includes('LOCAL TIME ZONE') || value.includes('LOCAL TZ')) return 'timestampLtz';
  if (value.includes('TIME ZONE') || /\bWITH TZ\b/.test(value)) return 'timestampTz';
  return 'timestamp';
}

/** Colunas numéricas que aceitam máscara; INTERVAL fica de fora. */
export function isNumberType(type?: string | null): boolean {
  const value = normalizedType(type);
  if (!value || value.startsWith('INTERVAL')) return false;
  return /^(NUMBER|NUMERIC|FLOAT|BINARY_FLOAT|BINARY_DOUBLE|DECIMAL|INTEGER|INT|SMALLINT|REAL|DOUBLE PRECISION)\b/.test(
    value,
  );
}

/* --------------------------- Formatação de data -------------------------- */

type LocaleFormatters = {
  locale: string;
  shortMonth: Intl.DateTimeFormat;
  longMonth: Intl.DateTimeFormat;
  shortWeekday: Intl.DateTimeFormat;
  longWeekday: Intl.DateTimeFormat;
  shortZone: Intl.DateTimeFormat;
  decimalSeparator: string;
  groupSeparator: string;
};

const LOCALE_FORMATTERS = new Map<string, LocaleFormatters>();

function localeFormatters(locale?: string): LocaleFormatters {
  const resolved = resolveDataLocale(locale);
  const cached = LOCALE_FORMATTERS.get(resolved);
  if (cached) return cached;
  const number = new Intl.NumberFormat(resolved);
  const parts = number.formatToParts(1234567.89);
  const formatters: LocaleFormatters = {
    locale: resolved,
    shortMonth: new Intl.DateTimeFormat(resolved, { month: 'short' }),
    longMonth: new Intl.DateTimeFormat(resolved, { month: 'long' }),
    shortWeekday: new Intl.DateTimeFormat(resolved, { weekday: 'short' }),
    longWeekday: new Intl.DateTimeFormat(resolved, { weekday: 'long' }),
    shortZone: new Intl.DateTimeFormat(resolved, { timeZoneName: 'short' }),
    decimalSeparator: parts.find(item => item.type === 'decimal')?.value ?? '.',
    groupSeparator: parts.find(item => item.type === 'group')?.value ?? ',',
  };
  LOCALE_FORMATTERS.set(resolved, formatters);
  return formatters;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function numericText(value: number, width: number, fill: boolean): string {
  return fill ? String(value) : pad(value, width);
}

function applyCase(text: string, token: string, locale: string): string {
  if (!text) return text;
  if (token === token.toLocaleUpperCase(locale)) return text.toLocaleUpperCase(locale);
  if (
    token.charAt(0) === token.charAt(0).toLocaleUpperCase(locale) &&
    token.slice(1) === token.slice(1).toLocaleLowerCase(locale)
  ) {
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1).toLocaleLowerCase(locale);
  }
  return text.toLocaleLowerCase(locale);
}

function monthName(date: Date, long: boolean, token: string, locale: string): string {
  const formatters = localeFormatters(locale);
  const value = (long ? formatters.longMonth : formatters.shortMonth).format(date).replace(/\.$/, '');
  return applyCase(value, token, locale);
}

function weekdayName(date: Date, long: boolean, token: string, locale: string): string {
  const formatters = localeFormatters(locale);
  const value = (long ? formatters.longWeekday : formatters.shortWeekday).format(date).replace(/\.$/, '');
  return applyCase(value, token, locale);
}

function offsetParts(date: Date): { sign: string; hours: string; minutes: string; text: string } {
  const total = -date.getTimezoneOffset();
  const sign = total >= 0 ? '+' : '-';
  const absolute = Math.abs(total);
  const hours = pad(Math.floor(absolute / 60), 2);
  const minutes = pad(absolute % 60, 2);
  return { sign, hours, minutes, text: `${sign}${hours}:${minutes}` };
}

function zoneAbbreviation(date: Date, locale: string): string {
  const formatters = localeFormatters(locale);
  const part = formatters.shortZone.formatToParts(date).find(item => item.type === 'timeZoneName');
  return part?.value || offsetParts(date).text;
}

function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getFullYear(), 0, 1);
  const current = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.floor((current - start) / 86_400_000) + 1;
}

function decimalSeparator(locale: string): string {
  return localeFormatters(locale).decimalSeparator;
}

function formatElement(element: string, raw: string, date: Date, fill: boolean, locale: string): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hour24 = date.getHours();
  const hour12 = hour24 % 12 || 12;
  switch (element) {
    case 'YYYY':
    case 'RRRR':
      return fill ? String(year) : pad(year, 4);
    case 'YY':
    case 'RR':
      return pad(year % 100, 2);
    case 'MM':
      return numericText(month, 2, fill);
    case 'MON':
      return monthName(date, false, raw, locale);
    case 'MONTH':
      return monthName(date, true, raw, locale);
    case 'DD':
      return numericText(day, 2, fill);
    case 'DDD':
      return numericText(dayOfYear(date), 3, fill);
    case 'DY':
      return weekdayName(date, false, raw, locale);
    case 'DAY':
      return weekdayName(date, true, raw, locale);
    case 'HH':
    case 'HH12':
      return numericText(hour12, 2, fill);
    case 'HH24':
      return numericText(hour24, 2, fill);
    case 'MI':
      return numericText(date.getMinutes(), 2, fill);
    case 'SS':
      return numericText(date.getSeconds(), 2, fill);
    case 'FF': {
      const value = pad(date.getMilliseconds(), 3);
      return fill ? value.replace(/0+$/, '') || '0' : value;
    }
    case 'X':
      return decimalSeparator(locale);
    case 'AM':
    case 'PM':
    case 'AM/PM':
      return applyCase(hour24 < 12 ? 'AM' : 'PM', raw, locale);
    case 'A.M.':
    case 'P.M.':
    case 'A.M./P.M.': {
      const meridiem = hour24 < 12 ? 'A.M.' : 'P.M.';
      return applyCase(meridiem, raw, locale);
    }
    case 'TZR':
      return offsetParts(date).text;
    case 'TZH':
      return `${offsetParts(date).sign}${offsetParts(date).hours}`;
    case 'TZM':
      return offsetParts(date).minutes;
    case 'TZD':
      return zoneAbbreviation(date, locale);
    default:
      return raw;
  }
}

function formatFraction(element: string, date: Date, fill: boolean, locale: string): string {
  const digits = Number(element.slice(2)) || 0;
  const milliseconds = pad(date.getMilliseconds(), 3);
  if (!digits) return formatElement('FF', element, date, fill, locale);
  const value = digits <= 3 ? milliseconds.slice(0, digits) : milliseconds + '0'.repeat(digits - 3);
  return fill ? value.replace(/0+$/, '') || '0' : value;
}

/** Formata um Date local com a máscara Oracle já validada. */
export function formatDateMask(
  date: Date,
  mask: string,
  locale: string = DEFAULT_DATA_LOCALE,
): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  let tokens = DATE_TOKEN_CACHE.get(mask);
  if (!tokens) {
    try {
      tokens = tokenizeDateMask(mask);
    } catch {
      return '';
    }
    DATE_TOKEN_CACHE.set(mask, tokens);
  }
  const resolved = resolveDataLocale(locale);

  let out = '';
  let fill = false;
  for (const token of tokens) {
    if (token.type === 'literal') {
      out += token.value;
      continue;
    }
    const upper = token.value.toUpperCase();
    if (upper === 'FM') {
      fill = true;
      continue;
    }
    out += /^FF\d$/.test(upper)
      ? formatFraction(upper, date, fill, resolved)
      : formatElement(upper, token.value, date, fill, resolved);
    fill = false;
  }
  return out;
}

/* ------------------------- Formatação de número -------------------------- */

function numericValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Casas decimais necessárias para representar o valor sem preencher zeros. */
function naturalDecimals(value: unknown, numeric: number): number {
  const text = typeof value === 'string' && value.trim() ? value.trim() : String(numeric);
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return 0;
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  const exponent = Number(match[4] ?? '0');
  return Math.max(0, fraction.length - exponent);
}

/** Escala declarada do tipo numérico; `null` = casas do próprio valor. */
function numberScaleForType(type?: string | null): number | null {
  const value = normalizedType(type);
  const decimal = /^(NUMBER|NUMERIC|DECIMAL)\b(?:\s*\(\s*([^)]+)\s*\))?/.exec(value);
  if (decimal) {
    if (!decimal[2]) return null;
    const parts = decimal[2].split(',');
    if (parts.length < 2) return 0;
    const scale = Number(parts[1]);
    return Number.isFinite(scale) ? Math.max(0, Math.trunc(scale)) : 0;
  }
  if (/^(INTEGER|INT|SMALLINT)\b/.test(value)) return 0;
  return null;
}

/**
 * Aplica a máscara numérica. `null` significa "valor nativo" (TM9/TM/vazio).
 * Valor que não cabe na máscara também volta nativo, nunca `####`.
 * `scale`: `undefined` usa as casas da máscara; `null` usa as casas do valor;
 * número usa a escala fixa do campo (ex.: NUMBER(p,s)).
 */
export function formatNumberMask(
  value: unknown,
  mask: string,
  locale: string = DEFAULT_DATA_LOCALE,
  scale?: number | null,
): string | null {
  const trimmed = mask.trim();
  if (!trimmed || /^TM9?$/i.test(trimmed)) return null;
  if (validateDataFormat('number', mask) !== null) return null;
  const numeric = numericValue(value);
  if (numeric === null) return null;
  const formatters = localeFormatters(locale);

  const upper = mask.toUpperCase();
  /* Como no Oracle, vírgula/ponto na máscara são placeholders de grupo/decimal
     (convertidos para G/D antes de montar o padrão), não literais. */
  const pattern = upper.replace(/,/g, 'G').replace(/\./g, 'D');
  const decimalIndex = pattern.indexOf('D');
  const integerPattern = decimalIndex >= 0 ? pattern.slice(0, decimalIndex) : pattern;
  const decimalPattern = decimalIndex >= 0 ? pattern.slice(decimalIndex + 1) : '';
  const integerDigits = (integerPattern.match(/[90]/g) ?? []).length;
  const minIntegerDigits = (integerPattern.match(/0/g) ?? []).length;
  const maskDecimals = (decimalPattern.match(/[90]/g) ?? []).length;
  const decimals =
    decimalIndex < 0
      ? 0
      : scale === undefined
        ? maskDecimals
        : scale === null
          ? naturalDecimals(value, numeric)
          : Math.max(0, Math.trunc(scale));
  const hasGroup = integerPattern.includes('G');
  const hasSign = upper.includes('S');
  const integerLimit = Math.max(1, integerDigits);

  const fixed = (() => {
    try {
      return Math.abs(numeric).toFixed(decimals);
    } catch {
      /* toFixed aceita no máximo 100 casas; máscara extrema cai no nativo. */
      return null;
    }
  })();
  if (fixed === null) return null;
  const [rawInteger, rawFraction = ''] = fixed.split('.');
  if (rawInteger.length > integerLimit) return null;

  let integer = rawInteger.padStart(Math.max(1, minIntegerDigits), '0');
  if (hasGroup) integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, formatters.groupSeparator);
  const fraction = decimals > 0 ? formatters.decimalSeparator + rawFraction.padEnd(decimals, '0') : '';
  const sign = hasSign ? (numeric < 0 ? '-' : '+') : numeric < 0 ? '-' : '';
  return `${sign}${integer}${fraction}`;
}

/* --------------------------- Célula e exportação ------------------------- */

export type FormattedCell = { text: string; kind: 'date' | 'number' };

function parseDateLike(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?/.test(raw)) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? `${raw}T00:00:00`
    : raw.replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T');
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formata uma célula apenas quando o tipo da coluna pede; `null` = valor bruto. */
export function formatCellValue(
  value: unknown,
  type: string | null | undefined,
  formats: DataFormats,
): FormattedCell | null {
  if (value === null || value === undefined) return null;

  const dateKind = dateKindForType(type);
  if (dateKind) {
    const date = parseDateLike(value);
    if (!date) return null;
    const mask = formats[dateKind];
    if (validateDataFormat(dateKind, mask) !== null) return null;
    const text = formatDateMask(date, mask, formats.locale);
    return text ? { text, kind: 'date' } : null;
  }

  if (isNumberType(type)) {
    const mask = formats.number;
    if (validateDataFormat('number', mask) !== null) return null;
    const text = formatNumberMask(value, mask, formats.locale, numberScaleForType(type));
    return text === null ? null : { text, kind: 'number' };
  }

  return null;
}

/** Descritor de LOB do IPC. A checagem estrutural evita importar o módulo do
 *  Electron neste serviço puro (o `tsc` dos testes usa `--rootDir src`). */
function isLobDescriptor(value: unknown): value is { kind: string } {
  return Boolean(value) && typeof value === 'object' && typeof (value as any).__qcLob === 'string';
}

/** Copia as linhas aplicando a máscara de apresentação; `null` e tipos sem
 *  máscara permanecem intactos. Não muta a origem (o grid ordena por ela). */
export function formatRowsForExport(
  rows: Array<Record<string, unknown>>,
  columns: string[],
  typeOf: (column: string) => string | null | undefined,
  formats: DataFormats,
): Array<Record<string, unknown>> {
  return rows.map(row => {
    const out: Record<string, unknown> = {};
    for (const column of columns) {
      const value = row?.[column];
      if (isLobDescriptor(value)) {
        /* Nunca leva o token para o arquivo exportado; o conteúdo também não
           é baixado implicitamente. */
        out[column] = `<${value.kind}>`;
        continue;
      }
      const formatted = formatCellValue(value, typeOf(column), formats);
      out[column] = formatted ? formatted.text : value;
    }
    return out;
  });
}
