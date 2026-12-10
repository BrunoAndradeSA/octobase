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

export function beautify(sql: string, opts: BeautifyOptions = { keywordCase: 'upper', indentSize: 2 }): string {
  let out = sql;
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
  // indent simples BEGIN/END
  const lines = out.split('\n');
  let level = 0;
  const pad = (n: number) => ' '.repeat(n * opts.indentSize);
  return lines
    .map(l => {
      const t = l.trim();
      if (/^END\b/i.test(t)) level = Math.max(0, level - 1);
      const r = pad(level) + t;
      if (/^(BEGIN|IF\b.*THEN|LOOP|DECLARE)\b/i.test(t)) level++;
      return r;
    })
    .join('\n');
}
