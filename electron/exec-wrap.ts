/* Transform do EXEC no SQL Window: statement `EXEC <rotina>(...)` é sintaxe SQL*Plus
   executada como bloco PL/SQL anônimo — sem isso o statement cru recebe ORA-00900 do
   driver. A decisão local é wrap em `begin … end;` (docs/GUIDELINES.md). O corpo é
   preservado verbatim, exceto comentários FINAIS do corpo (o `;` do wrap cairia
   dentro de um `--` e deslocaria ORA-06550) — nenhum texto é interpolado além do
   wrap literal. */

/** Strip de comentários iniciais — semântica idêntica ao de statement-outcome.ts
    (duplicado aqui de propósito: módulo autocontido para compilar como arquivo único). */
function stripLeadingComments(sql: string): string {
  let s = sql.trimStart();
  while (s) {
    if (s.startsWith('--')) {
      const nl = s.search(/\r?\n/);
      s = nl < 0 ? '' : s.slice(nl).trimStart();
      continue;
    }
    if (s.startsWith('/*')) {
      const end = s.indexOf('*/', 2);
      s = end < 0 ? '' : s.slice(end + 2).trimStart();
      continue;
    }
    break;
  }
  return s;
}

/** Delimitador de fechamento do q-quote a partir do de abertura. */
function closingDelim(open: string): string {
  if (open === '[') return ']';
  if (open === '{') return '}';
  if (open === '(') return ')';
  if (open === '<') return '>';
  return open;
}

/** `[A-Za-z0-9_$#]` — borda de identificador Oracle. */
function isIdentCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36 ||
    code === 35
  );
}

/** Índice APÓS o último caractere de código (não comentário, não whitespace).
    Strings contam como código; `--` vai até a quebra de linha; `/*…*​/` é bloco.
    q-quote (q'[...]'/nq'{...}') é opaco: apóstrofo interno não fecha a string. */
function codeBodyEnd(s: string): number {
  let inS = false, inD = false, inLC = false, inBC = false, inQ = false, last = 0;
  let qClose = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i], nx = s[i + 1] ?? '';
    if (inLC) { if (c === '\n') inLC = false; continue; }
    if (inBC) { if (c === '*' && nx === '/') { inBC = false; i++; } continue; }
    if (inS) { last = i + 1; if (c === "'") inS = false; continue; }
    if (inD) { last = i + 1; if (c === '"') inD = false; continue; }
    if (inQ) {
      if (c === qClose && nx === "'") {
        last = i + 2; // depois do delimitador e da aspa de fechamento
        inQ = false;
        i++;
      } else {
        last = i + 1;
      }
      continue;
    }
    if (c === '-' && nx === '-') { inLC = true; i++; continue; }
    if (c === '/' && nx === '*') { inBC = true; i++; continue; }
    if (c === "'") { inS = true; last = i + 1; continue; }
    if (c === '"') { inD = true; last = i + 1; continue; }
    if (
      (c === 'q' || c === 'Q') &&
      nx === "'" &&
      (i === 0 || !isIdentCode(s.charCodeAt(i - 1)))
    ) {
      qClose = closingDelim(s[i + 2] ?? '');
      inQ = true;
      last = i + 1;
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (nx === 'q' || nx === 'Q') &&
      s[i + 2] === "'" &&
      (i === 0 || !isIdentCode(s.charCodeAt(i - 1)))
    ) {
      qClose = closingDelim(s[i + 3] ?? '');
      inQ = true;
      last = i + 1;
      continue;
    }
    if (!/\s/.test(c)) last = i + 1;
  }
  return last;
}

/** Statement já limpo (cleanStatement). EXEC/EXECUTE com corpo vira
    `begin\n<corpo>;\nend;`; qualquer outra coisa volta intacta. Comentários finais
    do corpo são descartados; corpo-comment-only volta cru (não vira bloco vazio —
    docs/GUIDELINES.md). */
export function wrapExecStatement(sql: string): string {
  const body = stripLeadingComments(sql);
  const m = /^(exec|execute)\b([\s\S]*)$/i.exec(body);
  if (!m) return sql;
  const rest = m[2];
  const codeEnd = codeBodyEnd(rest);
  if (codeEnd <= 0) return sql; // corpo só de comentários: statement cru (passa cru)
  const code = rest.slice(0, codeEnd).replace(/[\s;]+$/, '').trim();
  if (!code) return sql;
  return `begin\n${code};\nend;`;
}
