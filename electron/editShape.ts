/* Forma editável de um SELECT ... FOR UPDATE: parser stateful, injeção de ROWID
   e mapeamento das colunas do resultado para colunas reais da tabela.
   Conservador de propósito: falso negativo vira read-only; falso positivo é
   proibido. Não conhece o driver nem o banco. */

import {
  ROW_ID_ALIAS,
  ROW_ID_PROPERTY,
  type ColumnDef,
  type EditColumn,
  type EditKind,
} from './editTypes';

export { ROW_ID_ALIAS, ROW_ID_PROPERTY };

export type ProjectionItem =
  | { kind: 'star'; qualifier: string | null }
  | {
      kind: 'column';
      qualifier: string | null;
      column: string;
      alias: string | null;
      /** Identificador citado: a comparação com o dicionário é case-sensitive. */
      quoted: boolean;
    };

export type EditShape = {
  /** SQL a executar, com o ROWID anexado ao fim do select list. */
  sql: string;
  table: { owner?: string; table: string; qualifier: string };
  projection: ProjectionItem[];
  rowIdAlias: string;
  /** 'ROWID' quando o usuário já selecionou o pseudo-coluna sem alias. */
  suppliedRowId: string | null;
};

export type EditShapeResult =
  | { kind: 'editable'; shape: EditShape }
  | { kind: 'read-only'; reason: string }
  | { kind: 'not-a-query' };

type TokenKind = 'word' | 'ident' | 'number' | 'punct';

type Token = {
  kind: TokenKind;
  text: string;
  start: number;
  end: number;
  depth: number;
};

const TABLE_CLAUSES = new Set([
  'WHERE',
  'ORDER',
  'FOR',
  'GROUP',
  'HAVING',
  'CONNECT',
  'START',
  'FETCH',
  'UNION',
  'INTERSECT',
  'MINUS',
  'MODEL',
  'PIVOT',
  'UNPIVOT',
  'JOIN',
  'LEFT',
  'RIGHT',
  'FULL',
  'INNER',
  'CROSS',
  'NATURAL',
  'OUTER',
]);

const FORBIDDEN_TAIL = new Set([
  'JOIN',
  'LEFT',
  'RIGHT',
  'FULL',
  'INNER',
  'CROSS',
  'NATURAL',
  'OUTER',
  'UNION',
  'INTERSECT',
  'MINUS',
  'GROUP',
  'HAVING',
  'CONNECT',
  'START',
  'MODEL',
  'PIVOT',
  'UNPIVOT',
  'FETCH',
]);

const SIMPLE_TYPES = new Set([
  'VARCHAR2',
  'NVARCHAR2',
  'CHAR',
  'NCHAR',
  'NUMBER',
  'FLOAT',
  'BINARY_FLOAT',
  'BINARY_DOUBLE',
  'DATE',
  'RAW',
  'CLOB',
  'NCLOB',
  'BLOB',
]);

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

function word(token: Token | undefined): string | null {
  return token && token.kind === 'word' ? token.text.toUpperCase() : null;
}

function isIdent(token: Token | undefined): boolean {
  return Boolean(token && (token.kind === 'ident' || token.kind === 'word'));
}

function normalizeIdent(raw: string): string {
  if (raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/""/g, '"');
  }
  return raw.toUpperCase();
}

function sameIdent(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  return normalizeIdent(a).toUpperCase() === normalizeIdent(b).toUpperCase();
}

function readOnly(reason: string): EditShapeResult {
  return { kind: 'read-only', reason };
}

function typeLabel(def: ColumnDef): string {
  const dt = def.dataType.toUpperCase();
  if (dt.includes('(')) return dt;
  if (dt === 'NUMBER' && def.precision != null) {
    return def.scale ? `NUMBER(${def.precision},${def.scale})` : `NUMBER(${def.precision})`;
  }
  if (['VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR'].includes(dt)) {
    const size = def.charLength || def.dataLength;
    return size ? `${dt}(${size})` : dt;
  }
  if (dt === 'RAW' && def.dataLength) return `RAW(${def.dataLength})`;
  if (dt.startsWith('TIMESTAMP') && def.precision != null) return `${dt}(${def.precision})`;
  return dt;
}

function editKindFor(def: ColumnDef): EditKind | null {
  const dt = def.dataType.toUpperCase().replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (dt.startsWith('TIMESTAMP')) {
    return dt.includes('WITH TIME ZONE') || dt.includes('WITH LOCAL TIME ZONE')
      ? null
      : 'timestamp';
  }
  if (!SIMPLE_TYPES.has(dt)) return null;
  if (['VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR'].includes(dt)) return 'text';
  if (['NUMBER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE'].includes(dt)) return 'number';
  if (dt === 'DATE') return 'date';
  if (dt === 'RAW') return 'raw';
  if (dt === 'CLOB' || dt === 'NCLOB') return 'clob';
  if (dt === 'BLOB') return 'blob';
  return null;
}

function columnFromDef(def: ColumnDef): EditColumn {
  const kind = editKindFor(def);
  const base: EditColumn = {
    base: def.name,
    kind: kind ?? 'text',
    nativeType: def.dataType.toUpperCase(),
    typeLabel: typeLabel(def),
    nullable: def.nullable,
    editable: Boolean(kind) && !def.virtual,
  };
  if (kind === 'text') {
    base.maxChars = def.charLength || undefined;
    base.maxBytes = def.dataLength || undefined;
  }
  if (kind === 'raw') base.maxBytes = def.dataLength || undefined;
  if (kind === 'number') {
    base.precision = def.precision ?? undefined;
    base.scale = def.scale ?? undefined;
  }
  if (def.virtual) base.reason = 'Coluna virtual — recalculada pelo banco.';
  else if (!kind) base.reason = `Tipo ${def.dataType} sem editor nesta versão.`;
  else if (kind === 'number' && def.scale != null && def.scale < 0) {
    base.editable = false;
    base.reason = 'NUMBER com escala negativa não é editável nesta versão.';
  }
  return base;
}

function readOnlyColumn(def: ColumnDef | null, reason: string): EditColumn {
  if (def) {
    const column = columnFromDef(def);
    column.editable = false;
    column.reason = reason;
    return column;
  }
  return {
    base: '',
    kind: 'text',
    nativeType: 'UNKNOWN',
    typeLabel: 'UNKNOWN',
    nullable: true,
    editable: false,
    reason,
  };
}

type ParsedItem = {
  item: ProjectionItem;
  raw: string;
  start: number;
  end: number;
  tokens: Token[];
  starToken?: Token;
};

function parseProjectionItem(
  raw: string,
  tokens: Token[],
): ProjectionItem | null {
  if (tokens.some(t => t.kind === 'punct' && t.text === '(')) return null;
  if (tokens.some(t => t.kind === 'number')) return null;
  if (!tokens.length) return null;

  // *
  if (tokens.length === 1 && tokens[0].kind === 'punct' && tokens[0].text === '*') {
    return { kind: 'star', qualifier: null };
  }
  // qual.*
  if (
    tokens.length === 3 &&
    isIdent(tokens[0]) &&
    tokens[1].kind === 'punct' &&
    tokens[1].text === '.' &&
    tokens[2].kind === 'punct' &&
    tokens[2].text === '*'
  ) {
    return { kind: 'star', qualifier: tokens[0].text };
  }

  const identAt = (i: number) => isIdent(tokens[i]);
  const dotAt = (i: number) =>
    tokens[i]?.kind === 'punct' && tokens[i].text === '.';
  const asAt = (i: number) => word(tokens[i]) === 'AS';

  // [qual.]column
  const readColumn = (
    i: number,
  ): {
    qualifier: string | null;
    column: string;
    quoted: boolean;
    next: number;
  } | null => {
    if (!identAt(i)) return null;
    if (dotAt(i + 1) && identAt(i + 2)) {
      return {
        qualifier: tokens[i].text,
        column: tokens[i + 2].text,
        quoted: tokens[i + 2].kind === 'ident',
        next: i + 3,
      };
    }
    return {
      qualifier: null,
      column: tokens[i].text,
      quoted: tokens[i].kind === 'ident',
      next: i + 1,
    };
  };

  const base = readColumn(0);
  if (!base) return null;

  let alias: string | null = null;
  let next = base.next;
  if (next < tokens.length) {
    if (asAt(next) && identAt(next + 1) && next + 2 === tokens.length) {
      alias = tokens[next + 1].text;
      next += 2;
    } else if (identAt(next) && next + 1 === tokens.length && !asAt(next)) {
      alias = tokens[next].text;
      next += 1;
    } else {
      return null;
    }
  }
  if (next !== tokens.length) return null;

  // Um item com operador/pontuação extra não é coluna simples.
  const allowedPunct = new Set(['.']);
  if (tokens.some(t => t.kind === 'punct' && !allowedPunct.has(t.text))) return null;
  if (!raw.trim()) return null;

  return {
    kind: 'column',
    qualifier: base.qualifier,
    column: base.column,
    alias,
    quoted: base.quoted,
  };
}

export function editShapeFor(sql: string): EditShapeResult {
  const cleaned = String(sql ?? '')
    .trim()
    .replace(/;\s*$/, '')
    .trim();
  if (!cleaned) return { kind: 'not-a-query' };

  const tokens = scanSql(cleaned);
  const top = tokens.filter(t => t.depth === 0);
  const first = top[0];
  if (!first || first.kind !== 'word') return { kind: 'not-a-query' };

  const firstWord = first.text.toUpperCase();
  if (firstWord === 'WITH') {
    return readOnly('Consulta com WITH não é editável nesta versão.');
  }
  if (firstWord !== 'SELECT') return { kind: 'not-a-query' };

  if (cleaned.toUpperCase().includes(ROW_ID_ALIAS.toUpperCase())) {
    return readOnly('A query já usa o alias técnico de edição.');
  }

  const fromPos = top.findIndex(
    (t, i) => i > 0 && t.kind === 'word' && t.text.toUpperCase() === 'FROM',
  );
  if (fromPos < 0) return readOnly('A consulta não tem FROM de uma tabela.');

  const fromToken = top[fromPos];
  const selectEnd = first.end;
  const selectRaw = cleaned.slice(selectEnd, fromToken.start);

  const selectTokens = top.slice(1, fromPos);
  const firstSelectWord = selectTokens.find(t => t.kind === 'word');
  if (firstSelectWord && ['DISTINCT', 'UNIQUE'].includes(firstSelectWord.text.toUpperCase())) {
    return readOnly('A consulta não é uma projeção editável (DISTINCT/UNIQUE).');
  }

  const commaPositions = selectTokens
    .filter(t => t.kind === 'punct' && t.text === ',')
    .map(t => t.start);
  const itemCount = commaPositions.length + 1;
  const itemSpans = Array.from({ length: itemCount }, (_, i) => ({
    start: i === 0 ? selectEnd : commaPositions[i - 1] + 1,
    end: i < commaPositions.length ? commaPositions[i] : fromToken.start,
  }));
  const items: ParsedItem[] = [];
  for (const { start, end } of itemSpans) {
    const raw = cleaned.slice(start, end);
    if (!raw.trim()) return readOnly('Select list vazio não é editável.');
    const itemTokens = selectTokens.filter(t => t.start >= start && t.end <= end);
    const item = parseProjectionItem(raw, itemTokens);
    if (!item) {
      return readOnly('Edição disponível apenas para colunas simples de uma tabela.');
    }
    const starToken =
      item.kind === 'star'
        ? itemTokens.find(t => t.kind === 'punct' && t.text === '*')
        : undefined;
    items.push({ item, raw, start, end, tokens: itemTokens, starToken });
  }

  const stars = items.filter(i => i.item.kind === 'star');
  if (stars.length > 1) return readOnly('A projeção tem mais de um * — não é editável.');
  if (stars.length === 1) {
    const star = stars[0].item as { kind: 'star'; qualifier: string | null };
    const siblings = items.length - 1;
    if (siblings > 0) {
      const onlyRowIdSiblings = items
        .filter(i => i !== stars[0])
        .every(
          i =>
            i.item.kind === 'column' &&
            !i.item.quoted &&
            normalizeIdent(i.item.column).toUpperCase() === 'ROWID' &&
            !i.item.alias,
        );
      if (!onlyRowIdSiblings) {
        return readOnly('Edição com * e outras colunas não é suportada nesta versão.');
      }
    }
    if (!star.qualifier && siblings > 0) {
      return readOnly('O * sem qualificador precisa ser o único item do select list.');
    }
  }

  // FROM: uma tabela, sem join/vírgula/subquery/db link.
  let index = fromPos + 1;
  const tableToken = top[index];
  if (!isIdent(tableToken)) {
    return readOnly('Edição disponível apenas para projeção de uma tabela.');
  }
  let ownerRaw: string | null = null;
  let tableRaw = tableToken.text;
  index++;
  if (top[index]?.kind === 'punct' && top[index].text === '.') {
    if (!isIdent(top[index + 1])) {
      return readOnly('Edição disponível apenas para projeção de uma tabela.');
    }
    ownerRaw = tableToken.text;
    tableRaw = top[index + 1].text;
    index += 2;
  }
  if (top[index]?.kind === 'punct' && (top[index].text === '@' || top[index].text === ',')) {
    return readOnly('Edição disponível apenas para projeção de uma tabela.');
  }

  let aliasRaw: string | null = null;
  const afterTable = top[index];
  if (
    afterTable &&
    isIdent(afterTable) &&
    !(afterTable.kind === 'word' && TABLE_CLAUSES.has(afterTable.text.toUpperCase()))
  ) {
    aliasRaw = afterTable.text;
    index++;
  }
  const afterAlias = top[index];
  if (
    afterAlias &&
    !(afterAlias.kind === 'word' && TABLE_CLAUSES.has(afterAlias.text.toUpperCase()))
  ) {
    return readOnly('Edição disponível apenas para projeção de uma tabela.');
  }

  const tail = top.slice(index);
  for (const token of tail) {
    const w = word(token);
    if (w && FORBIDDEN_TAIL.has(w)) {
      return readOnly('Edição disponível apenas para projeção de uma tabela.');
    }
  }

  // FOR UPDATE ... precisa ser a última cláusula.
  let forUpdate = -1;
  for (let i = index; i < top.length - 1; i++) {
    if (word(top[i]) === 'FOR' && word(top[i + 1]) === 'UPDATE') {
      forUpdate = i;
      break;
    }
  }

  const tableQualifier = aliasRaw ?? tableRaw;
  const tableIdent = normalizeIdent(tableRaw);
  if (tableIdent === 'DUAL') {
    return readOnly('DUAL não tem linhas editáveis.');
  }
  if (!ownerRaw && !aliasRaw && !tableRaw) {
    return readOnly('Edição disponível apenas para projeção de uma tabela.');
  }

  // Todas as colunas/estrelas precisam pertencer à mesma tabela.
  for (const item of items) {
    if (item.item.kind === 'star') {
      if (item.item.qualifier && !sameIdent(item.item.qualifier, tableQualifier)) {
        return readOnly('A projeção referencia uma tabela diferente do FROM.');
      }
      continue;
    }
    if (item.item.qualifier && !sameIdent(item.item.qualifier, tableQualifier)) {
      return readOnly('A projeção referencia uma tabela diferente do FROM.');
    }
  }

  const rowIdItems = items.filter(
    i =>
      i.item.kind === 'column' &&
      !i.item.quoted &&
      normalizeIdent(i.item.column).toUpperCase() === 'ROWID' &&
      !i.item.alias &&
      (!i.item.qualifier || sameIdent(i.item.qualifier, tableQualifier)),
  );
  if (rowIdItems.length > 1) {
    return readOnly('A consulta tem mais de um ROWID no select list.');
  }
  const suppliedRowId = rowIdItems.length ? 'ROWID' : null;

  if (forUpdate < 0) {
    return suppliedRowId
      ? readOnly('ROWID sem FOR UPDATE fica somente leitura nesta versão (evita lost update).')
      : readOnly('A consulta não tem FOR UPDATE — resultado somente leitura.');
  }

  // Valida a cauda depois de FOR UPDATE.
  {
    let i = forUpdate + 2;
    if (word(top[i]) === 'OF') {
      i++;
      while (i < top.length) {
        const w = word(top[i]);
        /* WAIT/NOWAIT/SKIP encerram a lista de colunas do OF. Uma coluna
           chamada "wait" precisa vir citada (kind ident), que não é `word`. */
        if (w === 'WAIT' || w === 'NOWAIT' || w === 'SKIP') break;
        if (
          isIdent(top[i]) ||
          (top[i].kind === 'punct' && (top[i].text === '.' || top[i].text === ','))
        ) {
          i++;
          continue;
        }
        break;
      }
    }
    if (word(top[i]) === 'NOWAIT') {
      i++;
    } else if (word(top[i]) === 'WAIT') {
      i++;
      if (top[i]?.kind === 'number') i++;
    } else if (word(top[i]) === 'SKIP' && word(top[i + 1]) === 'LOCKED') {
      i += 2;
    }
    if (i !== top.length) {
      return readOnly('A cláusula FOR UPDATE não é a última da consulta.');
    }
  }

  // Reescreve a SQL: normaliza * e anexa o ROWID ao fim do select list.
  let selectText = selectRaw;
  const bareStar = items.find(
    i => i.item.kind === 'star' && !(i.item as { qualifier: string | null }).qualifier,
  );
  if (bareStar?.starToken) {
    const rel = bareStar.starToken.start - selectEnd;
    selectText =
      selectText.slice(0, rel) +
      `${tableQualifier}.*` +
      selectText.slice(rel + bareStar.starToken.text.length);
  }
  let newSelect = selectText.replace(/\s+$/, '');
  if (!suppliedRowId) {
    const lastLine = newSelect.slice(newSelect.lastIndexOf('\n') + 1);
    const needsNewline = /--/.test(lastLine);
    newSelect += `${needsNewline ? '\n' : ''}, ${tableQualifier}.ROWID as "${ROW_ID_ALIAS}"`;
  }
  const rewritten = `${cleaned.slice(0, selectEnd)}${newSelect} ${cleaned.slice(fromToken.start)}`;

  return {
    kind: 'editable',
    shape: {
      sql: rewritten,
      table: {
        ...(ownerRaw ? { owner: normalizeIdent(ownerRaw) } : {}),
        table: tableIdent,
        qualifier: tableQualifier,
      },
      projection: items.map(i => i.item),
      rowIdAlias: ROW_ID_ALIAS,
      suppliedRowId,
    },
  };
}

export type ColumnMapResult = {
  columns: Record<string, EditColumn>;
  reason?: string;
};

/** Mapeia as colunas visíveis do resultado para as colunas reais da tabela.
    `tableColumns` deve conter apenas colunas visíveis (ALL_TAB_COLUMNS). */
export function mapEditColumns(
  shape: EditShape,
  resultColumns: string[],
  tableColumns: ColumnDef[],
): ColumnMapResult {
  const defs = [...tableColumns].sort((a, b) => a.columnId - b.columnId);
  const byExact = new Map(defs.map(def => [def.name, def] as const));
  const byUpper = new Map(
    defs.map(def => [def.name.toUpperCase(), def] as const),
  );
  const columns: Record<string, EditColumn> = {};
  let position = 0;
  let reason: string | undefined;

  const takeResult = (fallback: string): string => resultColumns[position++] ?? fallback;

  for (const item of shape.projection) {
    if (item.kind === 'star') {
      for (const def of defs) {
        const resultName = takeResult(def.name);
        columns[resultName] = columnFromDef(def);
      }
      continue;
    }

    const name = item.quoted
      ? normalizeIdent(item.column)
      : item.column.toUpperCase();
    const def = item.quoted
      ? byExact.get(name) ?? null
      : byUpper.get(name) ?? byExact.get(name) ?? null;
    const resultName = takeResult(item.alias ?? item.column);

    if (!item.quoted && normalizeIdent(item.column).toUpperCase() === 'ROWID') {
      columns[resultName] = readOnlyColumn(
        null,
        'ROWID é a chave da linha — coluna somente leitura.',
      );
      continue;
    }
    if (item.alias) {
      columns[resultName] = readOnlyColumn(
        def,
        'Coluna com alias é somente leitura.',
      );
      continue;
    }
    if (!def) {
      columns[resultName] = readOnlyColumn(
        null,
        'Coluna não pertence à tabela do FROM — somente leitura.',
      );
      continue;
    }
    columns[resultName] = columnFromDef(def);
  }

  if (position !== resultColumns.length) {
    reason = `Mapeamento de colunas divergente (resultado ${resultColumns.length}, projeção ${position}).`;
  }

  const editable = Object.values(columns).some(column => column.editable);
  if (!reason && !editable) {
    reason = 'Nenhuma coluna editável neste resultado.';
  }
  return { columns, ...(reason ? { reason } : {}) };
}

/** Move o ROWID para a propriedade reservada. `remove` é true para o ROWID
    técnico injetado; false quando o usuário selecionou ROWID e ele continua
    visível. */
export function extractRowIdentity(
  rows: any[],
  alias: string | null,
  remove = true,
): void {
  if (!alias) return;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const value = row[alias];
    if (value !== undefined && value !== null) {
      (row as any)[ROW_ID_PROPERTY] = String(value);
    }
    if (remove) delete row[alias];
  }
}
