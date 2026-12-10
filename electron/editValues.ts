/* Normalização/validação de valores e construção do SQL de UPDATE por ROWID.
   Puro (sem driver): o main aplica os binds e tipos de LOB. */

import type { EditColumn, EditTable } from './editTypes';

export const CLOB_EDIT_MAX_CHARS = 256_000;
export const NUMBER_MAX_DIGITS = 38;
/** Monta o format model a partir de p/s (ou dos dígitos do valor quando a
    coluna não tem precisão). O Oracle limita o formato a 63 caracteres;
    38+1+38 passaria do limite (ORA-01481). */
function numberFormat(column: EditColumn, value: string): string {
  const body = value.replace(/^-/, '');
  const hasFraction = body.includes('.');
  const precision = column.precision;
  const scale = column.scale;
  if (!hasFraction) {
    const digits =
      precision != null
        ? Math.max(1, precision - (scale ?? 0))
        : Math.max(1, body.length);
    return '9'.repeat(digits);
  }
  if (precision != null && scale != null) {
    const intDigits = Math.max(0, precision - scale);
    const intFormat = intDigits > 0 ? '9'.repeat(intDigits) : '0';
    return `${intFormat}D${'9'.repeat(Math.max(1, scale))}`;
  }
  const [intPart, fracPart = ''] = body.split('.');
  return `${'9'.repeat(Math.max(1, intPart.length))}D${'9'.repeat(
    Math.max(1, fracPart.length),
  )}`;
}

export type ValueResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

export type NullableValueResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/** Um único separador (`.` ou `,`) é decimal; milhar não é aceito. O resultado
    é canônico com ponto, sem zeros à esquerda/à direita. */
export function normalizeNumberInput(raw: string): ValueResult {
  let text = String(raw ?? '').trim();
  if (!text) return fail('Informe um número.');

  let negative = false;
  if (text[0] === '+' || text[0] === '-') {
    negative = text[0] === '-';
    text = text.slice(1);
  }
  if (!text) return fail('Número inválido.');

  let exponent = 0;
  const exp = /^([0-9.,]+)[eE]([+-]?\d+)$/.exec(text);
  if (exp) {
    text = exp[1];
    exponent = Number(exp[2]);
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) {
      return fail('Expoente fora do intervalo aceito.');
    }
  } else if (/[eE]/.test(text)) {
    return fail('Número inválido.');
  }

  if (!/^[0-9.,]+$/.test(text)) return fail('Use apenas dígitos e um separador decimal.');

  const separators = (text.match(/[.,]/g) ?? []).length;
  if (separators > 1) {
    return fail('Use um único separador decimal; milhar não é aceito.');
  }

  const sep = text.search(/[.,]/);
  const intPart = sep >= 0 ? text.slice(0, sep) : text;
  const fracPart = sep >= 0 ? text.slice(sep + 1) : '';
  if (!intPart && !fracPart) return fail('Número inválido.');

  const digits = `${intPart}${fracPart}`;
  if (!/^\d+$/.test(digits)) return fail('Número inválido.');

  let point = intPart.length + exponent;
  let lead = 0;
  while (lead < digits.length - 1 && digits[lead] === '0') lead++;
  const significant = digits.slice(lead);
  point -= lead;

  let intOut: string;
  let fracOut: string;
  if (point <= 0) {
    intOut = '0';
    fracOut = `${'0'.repeat(-point)}${significant}`;
  } else if (point >= significant.length) {
    intOut = `${significant}${'0'.repeat(point - significant.length)}`;
    fracOut = '';
  } else {
    intOut = significant.slice(0, point) || '0';
    fracOut = significant.slice(point);
  }
  intOut = intOut.replace(/^0+(?=\d)/, '');
  fracOut = fracOut.replace(/0+$/, '');

  const magnitude = `${intOut}${fracOut ? `.${fracOut}` : ''}`;
  const zero = /^0(?:\.0*)?$/.test(magnitude);
  return { ok: true, value: `${negative && !zero ? '-' : ''}${magnitude}` };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

function normalizedTimestamp(raw: string, withFraction: boolean): string | null {
  const match = withFraction
    ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?$/.exec(raw)
    : /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1 || year > 9999) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const date = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}`;
  if (!withFraction) return date;
  const fraction = `${match[7] ?? ''}`.padEnd(9, '0');
  return `${date}.${fraction}`;
}

function textBytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function validateEditValue(
  column: EditColumn,
  raw: string | null,
): NullableValueResult {
  if (!column?.editable) return fail('Coluna somente leitura.');
  if (raw === null || raw === undefined) {
    return column.nullable
      ? { ok: true, value: null }
      : fail(`"${column.base}" é obrigatória — não aceita NULL.`);
  }
  if (typeof raw !== 'string') return fail('Valor inválido.');

  switch (column.kind) {
    case 'text': {
      if (raw === '') {
        return column.nullable
          ? { ok: true, value: null }
          : fail(`"${column.base}" é obrigatória — valor vazio vira NULL no Oracle.`);
      }
      if (column.maxChars && Array.from(raw).length > column.maxChars) {
        return fail(`Valor excede ${column.typeLabel} — máximo de ${column.maxChars} caracteres.`);
      }
      if (column.maxBytes && textBytes(raw) > column.maxBytes) {
        return fail(`Valor excede ${column.typeLabel} — máximo de ${column.maxBytes} bytes.`);
      }
      return { ok: true, value: raw };
    }

    case 'number': {
      const trimmed = raw.trim();
      if (!trimmed) {
        return column.nullable
          ? { ok: true, value: null }
          : fail(`"${column.base}" é obrigatória — não aceita valor vazio.`);
      }
      const normalized = normalizeNumberInput(trimmed);
      if (!normalized.ok) return normalized;
      const body = normalized.value.replace(/^-/, '');
      const [intPart, fracPart = ''] = body.split('.');
      /* 0 não conta como dígito inteiro; 0.12 cabe em NUMBER(2,2). */
      const intDigits = intPart === '0' ? 0 : intPart.replace(/^0+/, '').length || 1;
      const fracDigits = fracPart.length;
      /* Zeros à esquerda da fração não são dígitos significativos: 1e-40 tem
         um dígito significativo e é válido em NUMBER sem precisão. */
      const significantFrac = fracPart.replace(/^0+/, '').length;
      const isFloat = /FLOAT|BINARY_FLOAT|BINARY_DOUBLE/.test(
        column.nativeType.toUpperCase(),
      );

      if (column.scale != null) {
        if (column.scale < 0) {
          return fail('NUMBER com escala negativa não é editável nesta versão.');
        }
        if (fracDigits > column.scale) {
          return fail(
            `${column.typeLabel} aceita no máximo ${column.scale} casa(s) decimal(is) — ${fracDigits} informada(s).`,
          );
        }
      }

      if (column.precision != null) {
        const scale = column.scale ?? 0;
        const maxInt = column.precision - scale;
        if (maxInt > 0 && intDigits > maxInt) {
          return fail(
            `${column.typeLabel} aceita no máximo ${maxInt} dígito(s) inteiro(s) — ${intDigits} informado(s).`,
          );
        }
        if (maxInt === 0 && intDigits > 0) {
          return fail(`${column.typeLabel} exige a parte inteira zero.`);
        }
        if (maxInt < 0) {
          /* NUMBER(p,s) com s>p: o valor precisa ter p-s zeros após a vírgula;
             zero puro é sempre aceito. */
          if (intDigits > 0) return fail(`${column.typeLabel} exige a parte inteira zero.`);
          if (!/^0*$/.test(fracPart)) {
            const leadingZeros = (fracPart.match(/^0*/) ?? [''])[0].length;
            if (leadingZeros < -maxInt) {
              return fail(`${column.typeLabel} excede a faixa com ${-maxInt} zero(s) inicial(is).`);
            }
            const significantFrac = fracPart.slice(leadingZeros).length;
            if (significantFrac > column.precision) {
              return fail(
                `${column.typeLabel} aceita no máximo ${column.precision} dígito(s) significativo(s).`,
              );
            }
          }
        } else if (intDigits + fracDigits > column.precision) {
          return fail(
            `${column.typeLabel} aceita no máximo ${column.precision} dígitos significativos.`,
          );
        }
      } else if (!isFloat && intDigits + significantFrac > NUMBER_MAX_DIGITS) {
        return fail(
          `${column.typeLabel} aceita no máximo ${NUMBER_MAX_DIGITS} dígitos significativos.`,
        );
      }
      if (isFloat && !Number.isFinite(Number(normalized.value))) {
        return fail(`${column.typeLabel} não aceita este valor (fora do intervalo).`);
      }
      return { ok: true, value: normalized.value };
    }

    case 'date': {
      if (!raw.trim()) {
        return column.nullable
          ? { ok: true, value: null }
          : fail(`"${column.base}" é obrigatória — não aceita valor vazio.`);
      }
      const normalized = normalizedTimestamp(raw.trim(), false);
      return normalized
        ? { ok: true, value: normalized }
        : fail('Data inválida — use AAAA-MM-DDTHH:MM:SS.');
    }

    case 'timestamp': {
      if (!raw.trim()) {
        return column.nullable
          ? { ok: true, value: null }
          : fail(`"${column.base}" é obrigatória — não aceita valor vazio.`);
      }
      const normalized = normalizedTimestamp(raw.trim(), true);
      return normalized
        ? { ok: true, value: normalized }
        : fail('TIMESTAMP inválido — use AAAA-MM-DDTHH:MM:SS[.FF].');
    }

    case 'raw': {
      let hex = raw.trim();
      if (!hex) {
        return column.nullable
          ? { ok: true, value: null }
          : fail(`"${column.base}" é obrigatória — não aceita valor vazio.`);
      }
      if (/^0x/i.test(hex)) hex = hex.slice(2);
      hex = hex.toUpperCase();
      if (!/^[0-9A-F]+$/.test(hex)) return fail('RAW aceita apenas hexadecimal (0-9, A-F).');
      if (hex.length % 2 !== 0) return fail('RAW precisa de um número par de dígitos hexadecimais.');
      if (column.maxBytes && hex.length / 2 > column.maxBytes) {
        return fail(`${column.typeLabel} aceita no máximo ${column.maxBytes} bytes.`);
      }
      return { ok: true, value: hex };
    }

    case 'clob': {
      if (raw.length > CLOB_EDIT_MAX_CHARS) {
        return fail(
          `CLOB editável até ${CLOB_EDIT_MAX_CHARS.toLocaleString('pt-BR')} caracteres; use Baixar e edite fora.`,
        );
      }
      return { ok: true, value: raw };
    }

    case 'blob':
      return fail('BLOB é editado pelo upload de arquivo.');

    default:
      return fail('Tipo sem editor nesta versão.');
  }
}

function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function qualifiedTable(table: EditTable): string {
  return `${quoteIdent(String(table.owner ?? ''))}.${quoteIdent(table.table)}`;
}

export type UpdateStatement = {
  sql: string;
  binds: Record<string, unknown>;
  lobType?: 'clob' | 'nclob';
};

function isBinaryFloatType(nativeType: string): boolean {
  return /FLOAT|BINARY_FLOAT|BINARY_DOUBLE/.test(nativeType.toUpperCase());
}

function valueExpression(column: EditColumn, value?: string): string {
  switch (column.kind) {
    case 'number': {
      /* Só negativos levam S (o positivo sem sinal segue o formato padrão);
         o formato sai de p/s (ou dos dígitos) e fica <= 63. */
      const sign = value?.startsWith('-') ? 'S' : '';
      const format = `${sign}${numberFormat(column, value ?? '0')}`;
      return `TO_NUMBER(:v, '${format}', 'NLS_NUMERIC_CHARACTERS=''.,''')`;
    }
    case 'date':
      return `TO_DATE(:v, 'YYYY-MM-DD"T"HH24:MI:SS')`;
    case 'timestamp':
      return `TO_TIMESTAMP(:v, 'YYYY-MM-DD"T"HH24:MI:SS.FF9')`;
    case 'raw':
      return 'HEXTORAW(:v)';
    default:
      return ':v';
  }
}

/** UPDATE de uma coluna por ROWID. `value` deve vir de validateEditValue. */
export function buildUpdate(
  table: EditTable,
  column: EditColumn,
  rowId: string,
  value: string | null,
): UpdateStatement {
  const target = `${qualifiedTable(table)} set ${quoteIdent(column.base)}`;
  const where = 'where rowid = :rid';
  if (value === null) {
    return { sql: `update ${target} = NULL ${where}`, binds: { rid: rowId } };
  }
  if (column.kind === 'clob' && value === '') {
    return { sql: `update ${target} = EMPTY_CLOB() ${where}`, binds: { rid: rowId } };
  }
  if (column.kind === 'number' && isBinaryFloatType(column.nativeType)) {
    /* FLOAT/BINARY_* não têm p/s de NUMBER; um bind numérico evita o formato. */
    return {
      sql: `update ${target} = :v ${where}`,
      binds: { v: Number(value), rid: rowId },
    };
  }
  const lobType =
    column.kind === 'clob'
      ? column.nativeType.toUpperCase().startsWith('NCLOB')
        ? 'nclob'
        : 'clob'
      : undefined;
  return {
    sql: `update ${target} = ${valueExpression(column, value)} ${where}`,
    binds: { v: value, rid: rowId },
    ...(lobType ? { lobType } : {}),
  };
}

/** UPDATE de BLOB. `empty` usa EMPTY_BLOB(); caso contrário o chamador adiciona
    `binds.v` com o LOB temporário. */
export function buildBlobUpdate(
  table: EditTable,
  column: EditColumn,
  rowId: string,
  empty: boolean,
): UpdateStatement {
  const target = `${qualifiedTable(table)} set ${quoteIdent(column.base)}`;
  const where = 'where rowid = :rid';
  return {
    sql: empty
      ? `update ${target} = EMPTY_BLOB() ${where}`
      : `update ${target} = :v ${where}`,
    binds: { rid: rowId },
  };
}

/** SELECT para refletir triggers/defaults após o post. */
export function buildRefreshSelect(
  table: EditTable,
  baseColumns: string[],
  rowId: string,
): string {
  void rowId;
  const columns = baseColumns.length
    ? baseColumns.map(quoteIdent).join(', ')
    : 'rowid';
  return `select ${columns} from ${qualifiedTable(table)} where rowid = :rid`;
}
