/* Motor único de parâmetros do SQL Window:
   - `&nome`/`&&nome`: substituição textual, sempre citada/escapada como literal;
   - `:nome`: bind enviado ao driver (nunca interpolado no SQL).
   O scanner é stateful (strings, comentários, identificadores citados e q-quote)
   para não confundir `'&x'`, `:new.col` de trigger ou `::` com parâmetros. */
export type SqlParameterKind = 'bind' | 'substitution';
export type SqlParameter = {
  kind: SqlParameterKind;
  name: string;
};
type Span = { kind: SqlParameterKind; name: string; start: number; end: number };

function isNameStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    (code >= 48 && code <= 57)
  );
}
function isNamePart(code: number): boolean {
  return isNameStart(code) || code === 36 || code === 35;
}
function qQuoteClose(open: string): string {
  if (open === '[') return ']';
  if (open === '{') return '}';
  if (open === '(') return ')';
  if (open === '<') return '>';
  return open;
}
function scan(sql: string): Span[] {
  const spans: Span[] = [];
  const text = String(sql ?? '');
  let inS = false;
  let inD = false;
  let inLC = false;
  let inBC = false;
  let inQ = false;
  let qClose = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (inLC) {
      if (c === '\n') inLC = false;
      continue;
    }
    if (inBC) {
      if (c === '*' && next === '/') {
        inBC = false;
        i++;
      }
      continue;
    }
    if (inS) {
      if (c === "'" && next === "'") i++;
      else if (c === "'") inS = false;
      continue;
    }
    if (inD) {
      if (c === '"' && next === '"') i++;
      else if (c === '"') inD = false;
      continue;
    }
    if (inQ) {
      if (c === qClose && next === "'") {
        inQ = false;
        i++;
      }
      continue;
    }
    if (c === '-' && next === '-') {
      inLC = true;
      i++;
      continue;
    }
    if (c === '/' && next === '*') {
      inBC = true;
      i++;
      continue;
    }
    if (c === "'") {
      inS = true;
      continue;
    }
    if (c === '"') {
      inD = true;
      continue;
    }
    /* q'[...]' / nq'{...}' */
    if (
      (c === 'q' || c === 'Q') &&
      next === "'" &&
      (i === 0 || !isNamePart(text.charCodeAt(i - 1)))
    ) {
      qClose = qQuoteClose(text[i + 2] ?? '');
      inQ = true;
      i += 2;
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (next === 'q' || next === 'Q') &&
      text[i + 2] === "'" &&
      (i === 0 || !isNamePart(text.charCodeAt(i - 1)))
    ) {
      qClose = qQuoteClose(text[i + 3] ?? '');
      inQ = true;
      i += 3;
      continue;
    }
    if (c === '&') {
      const start = i;
      if (next === '&') i++;
      let j = i + 1;
      if (j >= text.length || !isNameStart(text.charCodeAt(j))) continue;
      while (j < text.length && isNamePart(text.charCodeAt(j))) j++;
      spans.push({ kind: 'substitution', name: text.slice(i + 1, j), start, end: j });
      i = j - 1;
      continue;
    }
    if (c === ':') {
      if (next === '=' || next === ':') {
        i++;
        continue;
      }
      let j = i + 1;
      if (j >= text.length || !isNameStart(text.charCodeAt(j))) continue;
      while (j < text.length && isNamePart(text.charCodeAt(j))) j++;
      const name = text.slice(i + 1, j);
      /* :new/:old de triggers são pseudo-records, não binds. */
      if (/^(new|old)$/i.test(name) && text[j] === '.') continue;
      spans.push({ kind: 'bind', name, start: i, end: j });
      i = j - 1;
    }
  }
  return spans;
}

/** Parâmetros na ordem da primeira ocorrência, sem duplicatas. */
export function scanSqlParameters(sql: string): SqlParameter[] {
  const seen = new Set<string>();
  const out: SqlParameter[] = [];
  for (const span of scan(sql)) {
    const key = `${span.kind}\u0000${span.name.toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: span.kind, name: span.name });
  }
  return out;
}

/** Nomes de bind de um statement, na ordem, sem duplicatas. */
export function bindNamesInSql(sql: string): string[] {
  return scanSqlParameters(sql)
    .filter(parameter => parameter.kind === 'bind')
    .map(parameter => parameter.name);
}

function sqlLiteral(value: unknown): string {
  const text = String(value ?? '');
  if (text.trim().toUpperCase() === 'NULL') return 'NULL';
  return `'${text.replace(/'/g, "''")}'`;
}

/** Inline de TODOS os parâmetros (&nome e :nome) como literais citados.
    Uso exclusivo do EXPLAIN PLAN, que não aceita binds no statement explicado;
    o caminho normal de execução continua usando substituteSql + binds. */
export function inlineSqlParameters(sql: string, values: Record<string, unknown>): string {
  const text = String(sql ?? '');
  const spans = scan(text);
  if (!spans.length) return text;
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    const key = Object.keys(values).find(name => name.toUpperCase() === span.name.toUpperCase());
    if (key == null) {
      throw new Error(`Parâmetro ${span.kind === 'bind' ? ':' : '&'}${span.name} não informado.`);
    }
    out += text.slice(cursor, span.start);
    out += sqlLiteral(values[key]);
    cursor = span.end;
  }
  out += text.slice(cursor);
  return out;
}

/** Substitui &nome/&&nome fora de strings/comentários. Texto é sempre citado;
    a única exceção é o literal NULL. */
export function substituteSql(sql: string, values: Record<string, unknown>): string {
  const text = String(sql ?? '');
  const spans = scan(text).filter(span => span.kind === 'substitution');
  if (!spans.length) return text;
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    const key = Object.keys(values).find(name => name.toUpperCase() === span.name.toUpperCase());
    if (key == null) throw new Error(`Parâmetro &${span.name} não informado.`);
    out += text.slice(cursor, span.start);
    out += sqlLiteral(values[key]);
    cursor = span.end;
  }
  out += text.slice(cursor);
  return out;
}
