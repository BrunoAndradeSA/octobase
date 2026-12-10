/* Code Assistant — camada 3: colunas de tables/views depois de `alias.`.
   O popup e o gatilho são decisões locais documentadas em docs/GUIDELINES.md.

   Este módulo é intencionalmente puro (sem Monaco/Electron): recebe o texto do
   buffer e devolve o alias/objeto. O provider em columnCompletion.ts cuida da
   UI; o main consulta o dicionário.

   O scanner entende strings, comentários, identificadores entre aspas e
   q'[...]' para não confundir texto literal com SQL — o mesmo invariante do
   splitter de statements. */

export type SqlTableRef = {
  /** Alias normalizado para lookup: maiúsculo se não citado. */
  alias: string;
  owner?: string;
  table: string;
  /** Offset do token da tabela no texto SQL. */
  at: number;
  /** Sem alias explícito: o próprio nome da tabela qualifica as colunas. */
  implicit: boolean;
};

export type ParsedSql = { masked: string; refs: SqlTableRef[] };

export type SqlQualifier = {
  /** Nome como foi digitado (sem aspas). */
  name: string;
  /** Chave de lookup: valor exato se citado, maiúsculo se não citado. */
  key: string;
  quoted: boolean;
  /** Offset do primeiro caractere do qualificador. */
  start: number;
};

/** Palavras que encerram a referência de tabela: não podem ser alias sem aspas. */
const CLAUSE_WORDS = new Set([
  'WHERE', 'GROUP', 'ORDER', 'HAVING', 'CONNECT', 'START', 'UNION', 'INTERSECT',
  'MINUS', 'MODEL', 'FETCH', 'OFFSET', 'FOR', 'WINDOW', 'RETURNING', 'RETURN',
  'INTO', 'SET', 'VALUES', 'WHEN', 'THEN', 'ELSE', 'END', 'JOIN', 'LEFT',
  'RIGHT', 'FULL', 'INNER', 'CROSS', 'NATURAL', 'OUTER', 'ON', 'USING', 'PIVOT',
  'UNPIVOT', 'SAMPLE', 'TABLESAMPLE', 'AS', 'PARTITION', 'SUBPARTITION', 'OF',
  'NOWAIT', 'WAIT', 'SKIP', 'LOCKED', 'ROWID', 'VERSIONS', 'PERIOD', 'BETWEEN',
  'AND', 'OR', 'SELECT', 'FROM', 'UPDATE', 'DELETE', 'INSERT', 'MERGE', 'WITH',
  'TABLE', 'ONLY', 'LATERAL', 'APPLY', 'PLUS', 'QUALIFY',
]);

/** `(` depois destas palavras é agrupamento/subquery, não chamada de função.
    Sem isso, `EXTRACT(YEAR FROM col)` seria lido como um FROM de verdade. */
const NOT_FUNCTION = new Set([
  ...CLAUSE_WORDS,
  'IN', 'EXISTS', 'NOT', 'ANY', 'ALL', 'SOME', 'CURSOR', 'BY', 'IS', 'LIKE',
  'CASE', 'OVER',
]);

const Q_CLOSE: Record<string, string> = { '[': ']', '{': '}', '(': ')', '<': '>' };

/** Cláusulas que encerram a região do FROM no mesmo nível de parênteses. */
const FROM_END = new Set([
  'WHERE', 'GROUP', 'HAVING', 'CONNECT', 'START', 'UNION', 'INTERSECT', 'MINUS',
  'MODEL', 'FETCH', 'OFFSET', 'FOR', 'WINDOW', 'RETURNING', 'RETURN', 'SET',
  'VALUES', 'WHEN', 'THEN', 'ELSE', 'END',
]);

/** Substitui por espaço o conteúdo de strings/comentários/q-quotes, mantendo
    comprimento, quebras de linha e identificadores entre aspas. Assim offsets
    do texto mascarado são os mesmos do original.
    As partes intocadas entram por `slice` e só os trechos mascarados são
    reescritos: `split('')` criava um array com um objeto string por caractere
    e dominava o custo/GC do parse em buffers grandes (cada tecla do Code
    Assistant chama isto ao menos uma vez). */
export function maskSql(text: string): string {
  const parts: string[] = [];
  const n = text.length;
  let i = 0;
  let copied = 0;

  const blank = (from: number, to: number) => {
    if (from < copied) return;
    if (copied < from) parts.push(text.slice(copied, from));
    const chunk = text.slice(from, to);
    /* Preserva \r/\n (o comprimento e as quebras são contrato do mascarado). */
    parts.push(chunk.replace(/[^\r\n]/g, ' '));
    copied = to;
  };

  while (i < n) {
    const c = text[i];
    const nx = text[i + 1];

    if (c === '-' && nx === '-') {
      let j = i + 2;
      while (j < n && text[j] !== '\n') j++;
      blank(i, j);
      i = j;
      continue;
    }

    if (c === '/' && nx === '*') {
      let j = i + 2;
      while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j++;
      j = Math.min(n, j + 2);
      blank(i, j);
      i = j;
      continue;
    }

    if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (text[j] === "'") {
          if (text[j + 1] === "'") { j += 2; continue; }
          j++;
          break;
        }
        j++;
      }
      blank(i, j);
      i = j;
      continue;
    }

    // q'[...]' / nq'[...]' — o delimitador pode ser qualquer caractere.
    if ((c === 'q' || c === 'Q') && nx === "'" && !isWordChar(text[i - 1])) {
      const end = qQuoteEnd(text, i);
      blank(i, end);
      i = end;
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (nx === 'q' || nx === 'Q') &&
      text[i + 2] === "'" &&
      !isWordChar(text[i - 1])
    ) {
      const end = qQuoteEnd(text, i + 1);
      blank(i, end);
      i = end;
      continue;
    }

    // Identificador entre aspas é preservado: nome/alias podem ser citados.
    if (c === '"') {
      i++;
      while (i < n) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    i++;
  }

  if (copied < n) parts.push(text.slice(copied));
  return parts.join('');
}

export function parseSql(text: string): ParsedSql {
  const masked = maskSql(text);
  return { masked, refs: tableRefsIn(masked) };
}

export type ParsedStatement = {
  /** Texto do statement, sem o `;` separador. */
  text: string;
  parsed: ParsedSql;
  /** Offset do início do statement no buffer original. */
  start: number;
  /** Offset do fim (o `;` ou o fim do buffer). */
  end: number;
};

/** Parseia só o statement que contém `offset`, com offsets locais.
 *  O Code Assistant não precisa do script inteiro para completar o caret. */
export function parseStatementAt(text: string, offset: number): ParsedStatement {
  const { start, end } = statementSpanAt(text, offset);
  const slice = text.slice(start, end);
  return { text: slice, parsed: parseSql(slice), start, end };
}

/** Intervalo [start, end) do statement que contém `offset`, direto no texto cru.
 *  Strings, comentários, q-quotes e identificadores citados são opacos. É o
 *  mesmo recorte de `statementRangeAt`, mas sem mascarar/tokenizar o script
 *  inteiro: o Code Assistant usa isso para parsear só o statement do caret. */
export function statementSpanAt(text: string, offset: number): { start: number; end: number } {
  const at = Math.max(0, Math.min(offset, text.length));
  const n = text.length;
  let start = 0;
  let i = 0;

  while (i < n) {
    const c = text[i];
    const nx = text[i + 1];

    if (c === '-' && nx === '-') {
      i += 2;
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && nx === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i = Math.min(n, i + 2);
      continue;
    }
    if (c === "'") {
      i++;
      while (i < n) {
        if (text[i] === "'") {
          if (text[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if ((c === 'q' || c === 'Q') && nx === "'" && !isWordChar(text[i - 1])) {
      i = qQuoteEnd(text, i);
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (nx === 'q' || nx === 'Q') &&
      text[i + 2] === "'" &&
      !isWordChar(text[i - 1])
    ) {
      i = qQuoteEnd(text, i + 1);
      continue;
    }
    if (c === '"') {
      i++;
      while (i < n) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (c === ';') {
      if (at <= i) return { start, end: i };
      start = i + 1;
    }
    i++;
  }

  return { start, end: n };
}

/** O offset cai dentro de string, comentário, q-quote ou identificador citado?
 *  Mesmo scanner do splitter. Substitui `monaco.editor.tokenize(prefixo)` no
 *  Code Assistant e no keyword casing: tokenizar do início do statement a cada
 *  palavra/completion custava mais que o próprio parse em buffers grandes. */
export function literalAt(text: string, offset: number): boolean {
  const at = Math.max(0, Math.min(offset, text.length));
  const n = text.length;
  let i = 0;

  while (i < at) {
    const c = text[i];
    const nx = text[i + 1];

    if (c === '-' && nx === '-') {
      let j = i + 2;
      while (j < n && text[j] !== '\n') j++;
      if (at < j) return true;
      i = j;
      continue;
    }
    if (c === '/' && nx === '*') {
      let j = i + 2;
      while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j++;
      j = Math.min(n, j + 2);
      if (at < j) return true;
      i = j;
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (text[j] === "'") {
          if (text[j + 1] === "'") { j += 2; continue; }
          j++;
          break;
        }
        j++;
      }
      if (at < j) return true;
      i = j;
      continue;
    }
    if ((c === 'q' || c === 'Q') && nx === "'" && !isWordChar(text[i - 1])) {
      const j = qQuoteEnd(text, i);
      if (at < j) return true;
      i = j;
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (nx === 'q' || nx === 'Q') &&
      text[i + 2] === "'" &&
      !isWordChar(text[i - 1])
    ) {
      const j = qQuoteEnd(text, i + 1);
      if (at < j) return true;
      i = j;
      continue;
    }
    // Identificador citado: o miolo é `identifier`, mas o Code Assistant não
    // completa/navega dentro dele (mesma decisão do tokenizer anterior).
    if (c === '"') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '"') {
          if (text[j + 1] === '"') { j += 2; continue; }
          j++;
          break;
        }
        j++;
      }
      if (at < j) return true;
      i = j;
      continue;
    }

    i++;
  }

  return false;
}

/** Há um ponto antes do caret na linha? Checagem barata para os providers de
 *  coluna/package: o parser só encontraria um qualificador se existir um ponto,
 *  então as teclas de uma linha sem ponto não precisam mascarar/parsear o
 *  statement. Deliberadamente permissivo (comentário/string/número também
 *  liberam o parse); o parser real decide e rejeita o resto. */
export function hasQualifierBeforeCaret(lineBeforeCaret: string): boolean {
  return lineBeforeCaret.includes('.');
}

/** Intervalo [start, end) do statement que contém o caret. `;` dentro de
    string/comentário/q-quote já foi mascarado; aspas duplas são tratadas aqui. */
export function statementRangeAt(masked: string, offset: number): { start: number; end: number } {
  const at = Math.max(0, Math.min(offset, masked.length));
  let start = 0;
  let inQuotedIdent = false;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '"') { inQuotedIdent = !inQuotedIdent; continue; }
    if (!inQuotedIdent && c === ';') {
      if (at <= i) return { start, end: i };
      start = i + 1;
    }
  }
  return { start, end: masked.length };
}

type Token = { text: string; index: number; kind: 'word' | 'quoted' | 'punct' };

const TOKEN_SOURCE = '"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$#]*|[0-9]+|[^\\sA-Za-z0-9_$#"]';

function tokenize(sql: string): Token[] {
  const re = new RegExp(TOKEN_SOURCE, 'g');
  const out: Token[] = [];
  for (const m of sql.matchAll(re)) {
    const text = m[0];
    const kind: Token['kind'] = text.startsWith('"')
      ? 'quoted'
      : /^[A-Za-z_]/.test(text)
        ? 'word'
        : 'punct';
    out.push({ text, index: m.index ?? 0, kind });
  }
  return out;
}

/** Todas as referências de tabela do texto (FROM/JOIN/UPDATE), com alias. */
export function tableRefsIn(sql: string): SqlTableRef[] {
  const tokens = tokenize(sql);
  const refs: SqlTableRef[] = [];
  /* Nomes de CTE do statement: não são tabelas do dicionário. */
  const ctes = new Set<string>();
  /* `call` impede que EXTRACT(... FROM ...) vire uma tabela; `group` permite a
     subquery (FROM (SELECT ...)) e IN (SELECT ...). */
  const parens: Array<'call' | 'group'> = [];
  /* Região do FROM no nível de parênteses atual; cada `(` suspende a região e
     cada `)` restaura. Assim `FROM a JOIN b ON ..., c` e subqueries funcionam. */
  const savedFrom: Array<number | null> = [];
  let fromDepth: number | null = null;
  const atFromLevel = () => fromDepth !== null && fromDepth === parens.length;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.text === ';') {
      ctes.clear();
      if (!parens.length) fromDepth = null;
      continue;
    }

    if (tok.text === '(') {
      const prev = tokens[i - 1];
      const isCall =
        Boolean(prev && isIdent(prev) && !(prev.kind === 'word' && NOT_FUNCTION.has(word(prev))));
      parens.push(isCall ? 'call' : 'group');
      savedFrom.push(fromDepth);
      fromDepth = null;
      continue;
    }
    if (tok.text === ')') {
      parens.pop();
      fromDepth = savedFrom.pop() ?? null;
      continue;
    }

    if (tok.kind !== 'word') {
      if (tok.text === ',' && atFromLevel()) {
        const r = parseRef(tokens, i + 1, ctes);
        if (r) refs.push(r);
      }
      continue;
    }
    if (word(tok) === 'WITH') collectCteNames(tokens, i, ctes);
    if (parens.length && parens[parens.length - 1] === 'call') continue;

    switch (word(tok)) {
      case 'FROM':
        fromDepth = parens.length;
        {
          const r = parseRef(tokens, i + 1, ctes);
          if (r) refs.push(r);
        }
        break;
      case 'JOIN':
        if (atFromLevel()) {
          const r = parseRef(tokens, i + 1, ctes);
          if (r) refs.push(r);
        }
        break;
      case 'UPDATE': {
        // `FOR UPDATE [OF ...|NOWAIT|SKIP LOCKED]` não é alvo de UPDATE.
        const next = tokens[i + 1];
        if (next && !(next.kind === 'word' && /^(OF|NOWAIT|WAIT|SKIP|SET)$/.test(word(next)))) {
          const r = parseRef(tokens, i + 1, ctes);
          if (r) refs.push(r);
        }
        break;
      }
      default:
        if (atFromLevel() && FROM_END.has(word(tok))) fromDepth = null;
    }
  }

  return refs;
}

/** Alias/objeto do statement atual. Se o mesmo alias aparece em subqueries,
    vale a definição mais próxima antes do caret; na SELECT list (FROM depois do
    caret) vale a mais próxima depois. */
export function resolveTableRef(
  parsed: ParsedSql,
  offset: number,
  key: string,
): SqlTableRef | null {
  const { start, end } = statementRangeAt(parsed.masked, offset);
  const inStatement = parsed.refs.filter(r => r.at >= start && r.at < end && r.alias === key);
  if (!inStatement.length) return null;
  const before = inStatement.filter(r => r.at <= offset);
  return before.length ? before[before.length - 1] : inStatement[0];
}

/** Procura `alias.`/`alias.prefixo` imediatamente antes do caret. */
export function qualifierBeforeCaret(text: string, offset: number): SqlQualifier | null {
  const at = Math.max(0, Math.min(offset, text.length));
  const before = text.slice(0, at);
  const m = before.match(
    /(?:"((?:[^"]|"")*)"|([A-Za-z_][A-Za-z0-9_$#]*))[ \t]*\.[ \t]*[A-Za-z0-9_$#]*$/,
  );
  if (!m) return null;
  const start = m.index ?? 0;
  const prev = start > 0 ? text[start - 1] : '';
  // Bind, substituição e script não têm colunas de tabela.
  if (prev && /[:&@]/.test(prev)) return null;
  const quoted = m[1] !== undefined;
  const name = quoted ? m[1].replace(/""/g, '"') : m[2];
  return { name, key: quoted ? name : name.toUpperCase(), quoted, start };
}

/** O trecho do qualificador está dentro de string/comentário? O mascaramento
    cobre também q'[...]', que o tokenizer do Monaco pode não reconhecer. */
export function isMaskedSpan(text: string, masked: string, start: number, end: number): boolean {
  const from = Math.max(0, start);
  const to = Math.min(end, text.length);
  for (let i = from; i < to; i++) {
    if (/\s/.test(masked[i]) && !/\s/.test(text[i])) return true;
  }
  return false;
}

function collectCteNames(tokens: Token[], withIndex: number, out: Set<string>): void {
  let i = withIndex + 1;
  if (isWord(tokens[i], 'RECURSIVE')) i++;
  if (isWord(tokens[i], 'FUNCTION') || isWord(tokens[i], 'PROCEDURE')) return;

  for (;;) {
    const name = tokens[i];
    if (!isIdent(name)) return;
    let j = i + 1;
    if (tokens[j]?.text === '(') j = skipParens(tokens, j); // lista de colunas do CTE
    if (!isWord(tokens[j], 'AS') || tokens[j + 1]?.text !== '(') return;
    out.add(normalize(name));
    j = skipParens(tokens, j + 1);
    if (tokens[j]?.text !== ',') return;
    i = j + 1;
  }
}

function parseRef(tokens: Token[], start: number, ctes: Set<string>): SqlTableRef | null {
  const first = tokens[start];
  if (!first || !isIdent(first) || isClause(first)) return null;

  let owner: string | undefined;
  let table = normalize(first);
  let i = start + 1;

  if (tokens[i]?.text === '.' && isIdent(tokens[i + 1])) {
    owner = table;
    table = normalize(tokens[i + 1]);
    i += 2;
  }

  // CTE/derived table: sem metadados de colunas no dicionário.
  if (!owner && ctes.has(table)) return null;

  // Objeto remoto: o dicionário local não conhece as colunas.
  if (tokens[i]?.text === '@' && isIdent(tokens[i + 1])) return null;

  while (
    isWord(tokens[i], 'PARTITION') ||
    isWord(tokens[i], 'SUBPARTITION') ||
    isWord(tokens[i], 'SAMPLE') ||
    isWord(tokens[i], 'TABLESAMPLE')
  ) {
    i++;
    if (isWord(tokens[i], 'BLOCK')) i++;
    if (tokens[i]?.text === '(') i = skipParens(tokens, i);
  }

  let aliasToken: Token | undefined;
  if (isWord(tokens[i], 'AS')) {
    if (isIdent(tokens[i + 1]) && !isClause(tokens[i + 1])) aliasToken = tokens[i + 1];
  } else if (isIdent(tokens[i]) && !isClause(tokens[i])) {
    aliasToken = tokens[i];
  }

  return {
    alias: aliasToken ? normalize(aliasToken) : table,
    owner,
    table,
    at: first.index,
    implicit: !aliasToken,
  };
}

function skipParens(tokens: Token[], start: number): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    if (tokens[i].text === '(') depth++;
    else if (tokens[i].text === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return tokens.length;
}

function normalize(tok: Token): string {
  if (tok.kind === 'quoted') return tok.text.slice(1, -1).replace(/""/g, '"');
  return tok.text.toUpperCase();
}

function word(tok: Token): string {
  return tok.text.toUpperCase();
}

function isIdent(tok: Token | undefined): tok is Token {
  return Boolean(tok && (tok.kind === 'word' || tok.kind === 'quoted'));
}

function isWord(tok: Token | undefined, value: string): boolean {
  return Boolean(tok && tok.kind === 'word' && word(tok) === value);
}

function isClause(tok: Token): boolean {
  return tok.kind === 'word' && CLAUSE_WORDS.has(word(tok));
}

function isWordChar(c: string | undefined): boolean {
  return Boolean(c && /[A-Za-z0-9_$#]/.test(c));
}

function qQuoteEnd(text: string, qIndex: number): number {
  const open = text[qIndex + 2];
  if (open === undefined) return text.length;
  const close = Q_CLOSE[open] ?? open;
  let j = qIndex + 3;
  while (j < text.length) {
    if (text[j] === close && text[j + 1] === "'") return j + 2;
    j++;
  }
  return text.length;
}
