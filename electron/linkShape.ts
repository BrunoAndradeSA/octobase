/* Forma segura para navegação por FK: apenas projeção de uma tabela.
   O link da grade só pode existir quando o nome da coluna do resultado
   corresponde à coluna da tabela; por isso joins, CTEs, uniões, derivadas,
   expressões e alias de coluna ficam de fora. */

export type SimpleTableRef = { owner?: string; table: string };

const QUOTED = '"(?:[^"]|"")*"';
const WORD = '[A-Za-z_][A-Za-z0-9_$#]*';
const IDENT = `(?:${QUOTED}|${WORD})`;
const COLUMN = `${IDENT}(?:\\s*\\.\\s*${IDENT})?`;
const STAR = `(?:\\*|${IDENT}\\s*\\.\\s*\\*)`;
const SELECT_LIST = `(?:${STAR}|${COLUMN})(?:\\s*,\\s*(?:${STAR}|${COLUMN}))*`;

const CLAUSE =
  '(?:where|order|fetch|for|connect|start|group|having|union|intersect|minus|model|pivot|unpivot|join|left|right|full|inner|cross|natural|outer)';
const TABLE = `${IDENT}(?:\\s*\\.\\s*${IDENT})?`;
const ALIAS = `(?:\\s+(?!${CLAUSE}\\b)${IDENT})?`;
const TAIL = '(?:\\s+where\\s+[\\s\\S]*?)?(?:\\s+order\\s+by\\s+[\\s\\S]*?)?';

const SHAPE = new RegExp(
  `^\\s*select\\s+${SELECT_LIST}\\s+from\\s+(${TABLE})${ALIAS}${TAIL}\\s*$`,
  'i',
);

/* Conservador de propósito: palavras que mudam a origem/forma do resultado
   desqualificam a projeção. Falso negativo é aceitável; falso positivo não. */
const FORBIDDEN =
  /\b(?:with|union|intersect|minus|group\s+by|having|connect\s+by|start\s+with|model|pivot|unpivot|join|distinct|for\s+update)\b/i;

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Separa `owner.table` sem quebrar identificadores citados que contenham ponto. */
function splitQualified(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        i++;
        continue;
      }
      quoted = !quoted;
      continue;
    }
    if (c === '.' && !quoted) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

function unquote(ident: string): string {
  if (ident.startsWith('"') && ident.endsWith('"')) {
    return ident.slice(1, -1).replace(/""/g, '"');
  }
  return ident.toUpperCase();
}

/** Devolve a única tabela de uma projeção simples, ou `null` se a query não
    permite mapear com segurança o nome da coluna do resultado. */
export function simpleProjectionTable(sql: string): SimpleTableRef | null {
  const cleaned = stripComments(String(sql ?? ''))
    .trim()
    .replace(/;\s*$/, '')
    .trim();
  if (!cleaned || FORBIDDEN.test(cleaned)) return null;

  const match = SHAPE.exec(cleaned);
  if (!match) return null;

  const parts = splitQualified(match[1]).map(part => part.trim());
  if (parts.length === 1) {
    const table = unquote(parts[0]);
    return table && table !== 'DUAL' ? { table } : null;
  }
  if (parts.length === 2) {
    const owner = unquote(parts[0]);
    const table = unquote(parts[1]);
    return owner && table && table !== 'DUAL' ? { owner, table } : null;
  }
  return null;
}
