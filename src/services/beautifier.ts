// Beautifier MVP — regras inspiradas em BeautifierPreview.cfg (<General>, <DML>, <Control Structures>).
// Não copia código Delphi; formatação client-side própria.

export type BeautifyOptions = {
  keywordCase: 'upper' | 'lower';
  indentSize: number;
};

const KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
  'DELETE', 'CREATE', 'OR', 'REPLACE', 'PROCEDURE', 'FUNCTION', 'PACKAGE', 'BODY',
  'BEGIN', 'END', 'IF', 'THEN', 'ELSE', 'ELSIF', 'LOOP', 'FOR', 'WHILE', 'DECLARE',
  'EXCEPTION', 'WHEN', 'RETURN', 'IS', 'AS', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON',
  'ORDER', 'BY', 'GROUP', 'HAVING', 'UNION', 'ALL'
];

function qQuoteClose(open: string): string {
  if (open === '[') return ']';
  if (open === '{') return '}';
  if (open === '(') return ')';
  if (open === '<') return '>';
  return open;
}

function isNamePart(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36 ||
    code === 35
  );
}

/** Separa o SQL em trechos de código e trechos protegidos (strings, comentários,
    identificadores citados e q-quotes): só o código recebe caixa/quebras. */
function splitProtected(sql: string): Array<{ text: string; protected: boolean }> {
  const text = String(sql ?? '');
  const segments: Array<{ text: string; protected: boolean }> = [];
  let code = '';
  const flushCode = () => {
    if (code) {
      segments.push({ text: code, protected: false });
      code = '';
    }
  };
  const pushProtected = (value: string) => {
    flushCode();
    segments.push({ text: value, protected: true });
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (c === '-' && next === '-') {
      let j = i + 2;
      while (j < text.length && text[j] !== '\n') j++;
      pushProtected(text.slice(i, j));
      i = j;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const j = end < 0 ? text.length : end + 2;
      pushProtected(text.slice(i, j));
      i = j;
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "'" && text[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (text[j] === "'") {
          j += 1;
          break;
        }
        j += 1;
      }
      pushProtected(text.slice(i, j));
      i = j;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '"' && text[j + 1] === '"') {
          j += 2;
          continue;
        }
        if (text[j] === '"') {
          j += 1;
          break;
        }
        j += 1;
      }
      pushProtected(text.slice(i, j));
      i = j;
      continue;
    }
    const boundary = i === 0 || !isNamePart(text.charCodeAt(i - 1));
    if ((c === 'q' || c === 'Q') && next === "'" && boundary) {
      const close = qQuoteClose(text[i + 2] ?? '');
      let j = i + 3;
      while (j < text.length && !(text[j] === close && text[j + 1] === "'")) j++;
      j = Math.min(text.length, j + 2);
      pushProtected(text.slice(i, j));
      i = j;
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (next === 'q' || next === 'Q') &&
      text[i + 2] === "'" &&
      boundary
    ) {
      const close = qQuoteClose(text[i + 3] ?? '');
      let j = i + 4;
      while (j < text.length && !(text[j] === close && text[j + 1] === "'")) j++;
      j = Math.min(text.length, j + 2);
      pushProtected(text.slice(i, j));
      i = j;
      continue;
    }
    code += c;
    i += 1;
  }
  flushCode();
  return segments;
}

function formatCode(code: string, opts: BeautifyOptions): string {
  let out = code;
  for (const kw of KEYWORDS) {
    const re = new RegExp(`\\b${kw}\\b`, 'gi');
    out = out.replace(re, opts.keywordCase === 'upper' ? kw : kw.toLowerCase());
  }
  // quebras básicas DML
  out = out
    .replace(/\s+FROM\s+/gi, '\nFROM ')
    .replace(/\s+WHERE\s+/gi, '\nWHERE ')
    .replace(/\s+AND\s+/gi, '\n  AND ')
    .replace(/\s+ORDER BY\s+/gi, '\nORDER BY ')
    .replace(/\s*,\s*/g, ', ');
  return out;
}

export function beautify(sql: string, opts: BeautifyOptions = { keywordCase: 'upper', indentSize: 2 }): string {
  const segments = splitProtected(sql).map(segment =>
    segment.protected ? segment : { ...segment, text: formatCode(segment.text, opts) },
  );
  /* Mantém a marcação de protegido ao quebrar em linhas: comentários, strings
     multi-linha e q-quotes não têm espaços internos aparados nem controlam a
     indentação BEGIN/END. */
  type Piece = { text: string; protected: boolean };
  const lines: Piece[][] = [[]];
  for (const segment of segments) {
    const parts = segment.text.split('\n');
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ text: part, protected: segment.protected });
    });
  }
  const trimLine = (pieces: Piece[]): Piece[] => {
    const out = pieces.map(piece => ({ ...piece }));
    while (out.length && !out[0].protected) {
      out[0].text = out[0].text.replace(/^\s+/, '');
      if (!out[0].text) out.shift();
      else break;
    }
    while (out.length && !out[out.length - 1].protected) {
      out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, '');
      if (!out[out.length - 1].text) out.pop();
      else break;
    }
    return out;
  };
  let level = 0;
  const pad = (n: number) => ' '.repeat(n * opts.indentSize);
  return lines
    .map(pieces => {
      const trimmed = trimLine(pieces);
      const startsWithCode = trimmed.length > 0 && !trimmed[0].protected;
      const codeText = startsWithCode
        ? trimmed.filter(piece => !piece.protected).map(piece => piece.text).join('').trim()
        : '';
      if (startsWithCode && /^END\b/i.test(codeText)) level = Math.max(0, level - 1);
      const rendered = trimmed.map(piece => piece.text).join('');
      const r = rendered ? pad(level) + rendered : '';
      if (
        startsWithCode &&
        /^(BEGIN|IF\b.*THEN|LOOP|DECLARE)\b/i.test(codeText)
      ) {
        level++;
      }
      return r;
    })
    .join('\n');
}
