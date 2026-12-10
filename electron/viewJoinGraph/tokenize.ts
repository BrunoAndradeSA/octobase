/* Tokenizer Oracle tolerante para o Modelo de joins. Não valida a gramática:
   só separa palavras, strings (inclusive q-quote), números, binds, operadores e
   pontuação. Comentários viram tokens próprios e o parser os descarta. */

export type TokenType =
  | 'word'
  | 'string'
  | 'number'
  | 'op'
  | 'punct'
  | 'bind'
  | 'comment';

export type Token = {
  type: TokenType;
  /** Valor sem as aspas externas (string/identifier), ou o texto cru nos demais. */
  value: string;
  raw: string;
  start: number;
  end: number;
  quoted?: boolean;
};

const IDENT_START = /[\p{L}_#$]/u;
const IDENT_PART = /[\p{L}\p{N}_$#]/u;
const DIGIT = /[0-9]/;
const SPACE = /\s/;

function isQuoteDelimiter(ch: string): boolean {
  return ch === '[' || ch === '{' || ch === '(' || ch === '<';
}

function closingDelimiter(ch: string): string {
  if (ch === '[') return ']';
  if (ch === '{') return '}';
  if (ch === '(') return ')';
  if (ch === '<') return '>';
  return ch;
}

function scanQuotedString(
  sql: string,
  quoteAt: number,
): { value: string; end: number } {
  /* quoteAt aponta para a aspa inicial. `''` é escape; o retorno aponta uma
     posição depois da aspa final. */
  let j = quoteAt + 1;
  let value = '';
  while (j < sql.length) {
    if (sql[j] === "'" && sql[j + 1] === "'") {
      value += "'";
      j += 2;
      continue;
    }
    if (sql[j] === "'") return { value, end: j + 1 };
    value += sql[j];
    j += 1;
  }
  return { value, end: sql.length };
}

function scanQQuote(
  sql: string,
  start: number,
): { value: string; end: number; prefixLength: number } | null {
  /* start aponta para `q` ou `n` de `q'`/`nq'`. Retorna null se não for
     q-quote; o chamador decide entre string nacional e palavra. */
  let i = start;
  let prefixLength = 0;
  if (sql[i] === 'n' || sql[i] === 'N') {
    if ((sql[i + 1] === 'q' || sql[i + 1] === 'Q') && sql[i + 2] === "'") {
      prefixLength = 3;
      i += 2;
    } else {
      return null;
    }
  } else if ((sql[i] === 'q' || sql[i] === 'Q') && sql[i + 1] === "'") {
    prefixLength = 2;
    i += 1;
  } else {
    return null;
  }

  const delimiterAt = i + 1;
  if (delimiterAt >= sql.length) return null;
  const delimiter = sql[delimiterAt];
  const closing = closingDelimiter(delimiter);
  const bodyStart = delimiterAt + 1;
  let j = bodyStart;
  while (j < sql.length) {
    if (sql[j] === closing && sql[j + 1] === "'") {
      return {
        value: sql.slice(bodyStart, j),
        end: j + 2,
        prefixLength,
      };
    }
    j += 1;
  }
  return {
    value: sql.slice(bodyStart),
    end: sql.length,
    prefixLength,
  };
}

function scanNumber(sql: string, start: number): number {
  let j = start;
  if (sql[j] === '0' && (sql[j + 1] === 'x' || sql[j + 1] === 'X')) {
    j += 2;
    while (j < sql.length && /[0-9a-fA-F]/.test(sql[j])) j += 1;
    return j;
  }
  while (j < sql.length && DIGIT.test(sql[j])) j += 1;
  if (sql[j] === '.' && (DIGIT.test(sql[j + 1] ?? '') || j === start)) {
    j += 1;
    while (j < sql.length && DIGIT.test(sql[j])) j += 1;
  }
  if (sql[j] === 'e' || sql[j] === 'E') {
    j += 1;
    if (sql[j] === '+' || sql[j] === '-') j += 1;
    while (j < sql.length && DIGIT.test(sql[j])) j += 1;
  }
  if (sql[j] === 'f' || sql[j] === 'F' || sql[j] === 'd' || sql[j] === 'D') {
    j += 1;
  }
  return j;
}

export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  const push = (
    type: TokenType,
    start: number,
    end: number,
    value: string,
    quoted?: boolean,
  ): void => {
    tokens.push({
      type,
      value,
      raw: sql.slice(start, end),
      start,
      end,
      ...(quoted ? { quoted: true } : {}),
    });
  };

  while (i < sql.length) {
    const ch = sql[i];

    if (SPACE.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === '-' && sql[i + 1] === '-') {
      let end = sql.indexOf('\n', i);
      if (end === -1) end = sql.length;
      push('comment', i, end, sql.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2);
      const end = close === -1 ? sql.length : close + 2;
      push('comment', i, end, sql.slice(i, end));
      i = end;
      continue;
    }

    /* q'...' / nq'...' / n'...' precisam vir antes da leitura de palavra. */
    if (ch === 'q' || ch === 'Q' || ch === 'n' || ch === 'N') {
      const q = scanQQuote(sql, i);
      if (q) {
        push('string', i, q.end, q.value);
        i = q.end;
        continue;
      }
      if (
        (ch === 'n' || ch === 'N') &&
        sql[i + 1] === "'"
      ) {
        const s = scanQuotedString(sql, i + 1);
        push('string', i, s.end, s.value);
        i = s.end;
        continue;
      }
    }

    if (ch === "'") {
      const s = scanQuotedString(sql, i);
      push('string', i, s.end, s.value);
      i = s.end;
      continue;
    }

    if (ch === '"') {
      let j = i + 1;
      let value = '';
      while (j < sql.length) {
        if (sql[j] === '"' && sql[j + 1] === '"') {
          value += '"';
          j += 2;
          continue;
        }
        if (sql[j] === '"') {
          j += 1;
          break;
        }
        value += sql[j];
        j += 1;
      }
      push('word', i, j, value, true);
      i = j;
      continue;
    }

    if (DIGIT.test(ch) || (ch === '.' && DIGIT.test(sql[i + 1] ?? ''))) {
      const end = scanNumber(sql, i);
      push('number', i, end, sql.slice(i, end));
      i = end;
      continue;
    }

    if (ch === ':' && sql[i + 1] === '=') {
      push('op', i, i + 2, ':=');
      i += 2;
      continue;
    }

    if (ch === ':') {
      let j = i + 1;
      if (sql[j] === '"') {
        j += 1;
        while (j < sql.length) {
          if (sql[j] === '"' && sql[j + 1] === '"') {
            j += 2;
            continue;
          }
          if (sql[j] === '"') {
            j += 1;
            break;
          }
          j += 1;
        }
      } else {
        while (j < sql.length && IDENT_PART.test(sql[j])) j += 1;
      }
      if (j > i + 1) {
        push('bind', i, j, sql.slice(i, j));
        i = j;
        continue;
      }
    }

    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < sql.length && IDENT_PART.test(sql[j])) j += 1;
      push('word', i, j, sql.slice(i, j));
      i = j;
      continue;
    }

    if (ch === '(' && sql[i + 1] === '+' && sql[i + 2] === ')') {
      push('op', i, i + 3, '(+)');
      i += 3;
      continue;
    }

    const two = sql.slice(i, i + 2);
    if (two === '||' || two === '<=' || two === '>=' || two === '<>' ||
        two === '!=' || two === '=>') {
      push('op', i, i + 2, two);
      i += 2;
      continue;
    }

    if ('=<>+-*/%'.includes(ch)) {
      push('op', i, i + 1, ch);
      i += 1;
      continue;
    }

    if ('(),.;@'.includes(ch)) {
      push('punct', i, i + 1, ch);
      i += 1;
      continue;
    }

    /* Qualquer outro caractere vira pontuação para o parser poder pular. */
    push('punct', i, i + 1, ch);
    i += 1;
  }

  return tokens;
}
