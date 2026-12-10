/* Tokenizer Oracle compartilhado do main e do renderer (módulo puro).
   Strings, comentários, q-quotes e identificadores citados são opacos; palavras,
   números e pontuação saem com offsets e profundidade de parênteses. */

export type TokenKind = 'word' | 'ident' | 'number' | 'punct';

export type Token = {
  kind: TokenKind;
  text: string;
  start: number;
  end: number;
  depth: number;
};

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function isWordStart(ch: string): boolean {
  return /[A-Za-z_$#]/.test(ch);
}

function isWordPart(ch: string): boolean {
  return /[A-Za-z0-9_$#]/.test(ch);
}

/** Literal q'[...]' / nq'{...}': devolve o índice depois do fechamento. */
function skipQQuote(sql: string, index: number): number {
  let at = index;
  if (sql[at] === 'n' || sql[at] === 'N') at++;
  // at está no q/Q
  const openIndex = at + 2;
  if (openIndex >= sql.length) return sql.length;
  const open = sql[openIndex];
  const close =
    open === '['
      ? ']'
      : open === '{'
        ? '}'
        : open === '('
          ? ')'
          : open === '<'
            ? '>'
            : open;
  for (let i = openIndex + 1; i < sql.length; i++) {
    if (sql[i] === close) {
      /* O literal q'X...X' termina no delimitador + aspas simples. */
      return Math.min(sql.length, i + 2);
    }
  }
  return sql.length;
}

function isQQuoteAt(sql: string, index: number): boolean {
  const ch = sql[index];
  if ((ch === 'q' || ch === 'Q') && sql[index + 1] === "'") return true;
  if (
    (ch === 'n' || ch === 'N') &&
    (sql[index + 1] === 'q' || sql[index + 1] === 'Q') &&
    sql[index + 2] === "'"
  ) {
    return true;
  }
  return false;
}

function skipString(sql: string, index: number): number {
  let i = index + 1;
  while (i < sql.length) {
    if (sql[i] === "'") {
      if (sql[i + 1] === "'") {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return sql.length;
}

function skipQuotedIdent(sql: string, index: number): number {
  let i = index + 1;
  while (i < sql.length) {
    if (sql[i] === '"') {
      if (sql[i + 1] === '"') {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return sql.length;
}

/** Tokeniza só o que importa para a forma: palavras, identificadores, números e
    pontuação, com profundidade de parênteses. Strings/comentários/q-quotes são
    descartados. */
export function scanSql(sql: string): Token[] {
  const tokens: Token[] = [];
  let depth = 0;
  for (let i = 0; i < sql.length; ) {
    const ch = sql[i];
    if (isSpace(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i = Math.min(sql.length, i + 2);
      continue;
    }
    if (isQQuoteAt(sql, i)) {
      i = skipQQuote(sql, i);
      continue;
    }
    if (ch === "'") {
      i = skipString(sql, i);
      continue;
    }
    if (ch === '"') {
      const start = i;
      i = skipQuotedIdent(sql, i);
      tokens.push({ kind: 'ident', text: sql.slice(start, i), start, end: i, depth });
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'punct', text: '(', start: i, end: i + 1, depth });
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      tokens.push({ kind: 'punct', text: ')', start: i, end: i + 1, depth });
      i++;
      continue;
    }
    if (isWordStart(ch)) {
      const start = i;
      i++;
      while (i < sql.length && isWordPart(sql[i])) i++;
      tokens.push({ kind: 'word', text: sql.slice(start, i), start, end: i, depth });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      i++;
      while (i < sql.length && /[0-9]/.test(sql[i])) i++;
      tokens.push({ kind: 'number', text: sql.slice(start, i), start, end: i, depth });
      continue;
    }
    tokens.push({ kind: 'punct', text: ch, start: i, end: i + 1, depth });
    i++;
  }
  return tokens;
}
