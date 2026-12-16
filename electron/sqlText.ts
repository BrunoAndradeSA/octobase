/* Utilidades puras de texto SQL: q-quotes, máscara para regex de tabela e
   detecção de substituição (&). Extraído do main.ts no G1. */
/** Fechamento do delimitador de q-quote a partir do de abertura. */
export function qQuoteClose(open: string): string {
  if (open === '[') return ']';
  if (open === '{') return '}';
  if (open === '(') return ')';
  if (open === '<') return '>';
  return open;
}

/** Troca literais q'[...]'/nq'{...}' por espaços (mesmo comprimento) para os
    regex de tabela não enxergarem conteúdo/apóstrofo dentro deles. */
export function maskQQuotes(sql: string): string {
  const chars = sql.split('');
  let inQ = false;
  let qClose = '';
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    const nx = sql[i + 1] ?? '';
    if (inQ) {
      chars[i] = ' ';
      if (c === qClose && nx === "'") {
        chars[i + 1] = ' ';
        i++;
        inQ = false;
      }
      continue;
    }
    const boundary = i === 0 || !/[A-Za-z0-9_$#]/.test(sql[i - 1]);
    if (boundary && (c === 'q' || c === 'Q') && nx === "'") {
      qClose = qQuoteClose(sql[i + 2] ?? '');
      inQ = true;
      continue;
    }
    if (boundary && (c === 'n' || c === 'N') && (nx === 'q' || nx === 'Q') && sql[i + 2] === "'") {
      qClose = qQuoteClose(sql[i + 3] ?? '');
      inQ = true;
      continue;
    }
  }
  return chars.join('');
}

export function detectSubstitution(script: string): string | null {
  // Ignora & dentro de strings/comments/q-quotes; MVP não implementa prompt &<name=...> dos .rep.
  let inS = false, inD = false, inLC = false, inBC = false, inQ = false;
  let qClose = '';
  for (let i = 0; i < script.length; i++) {
    const c = script[i], nx = script[i + 1];
    if (inLC) { if (c === '\n') inLC = false; continue; }
    if (inBC) { if (c === '*' && nx === '/') { inBC = false; i++; } continue; }
    if (inS) { if (c === "'") inS = false; continue; }
    if (inD) { if (c === '"') inD = false; continue; }
    if (inQ) { if (c === qClose && nx === "'") { inQ = false; i++; } continue; }
    if (c === '-' && nx === '-') { inLC = true; i++; continue; }
    if (c === '/' && nx === '*') { inBC = true; i++; continue; }
    if (c === "'") { inS = true; continue; }
    if (c === '"') { inD = true; continue; }
    if ((c === 'q' || c === 'Q') && nx === "'" && (i === 0 || !/[A-Za-z0-9_$#]/.test(script[i - 1]))) {
      qClose = qQuoteClose(script[i + 2] ?? '');
      inQ = true;
      i++;
      continue;
    }
    if ((c === 'n' || c === 'N') && (nx === 'q' || nx === 'Q') && script[i + 2] === "'" && (i === 0 || !/[A-Za-z0-9_$#]/.test(script[i - 1]))) {
      qClose = qQuoteClose(script[i + 3] ?? '');
      inQ = true;
      i += 2;
      continue;
    }
    if (c === '&') {
      const m = script.slice(i, i + 32).match(/^&[A-Za-z_][A-Za-z0-9_$#]*/);
      if (m) return m[0];
      return '&';
    }
  }
  return null;
}

export function cleanStatement(sql: string): string {
  // OCI rejeita terminadores SQL*Plus. SQL/DML/DDL: remove ";" e "/" finais.
  // PL/SQL (BEGIN/DECLARE/CREATE P*) EXIGE ";" final — remove só "/" e whitespace.
  let s = sql.trim();
  if (isPlsql(s)) return s.replace(/[\s/]+$/, '').trim();
  return s.replace(/[\s;/]+$/, '').trim();
}

export function isPlsql(sql: string): boolean {
  return /^\s*(BEGIN|DECLARE)\b/i.test(sql)
    || /^\s*CREATE\s+(OR\s+REPLACE\s+)?(PROCEDURE|FUNCTION|PACKAGE|TRIGGER|TYPE|BODY)\b/i.test(sql);
}

export function isCommentOnly(sql: string): boolean {
  const noComments = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  return noComments.length === 0;
}
