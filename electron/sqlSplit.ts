/* Splitter de statements do SQL Window:
   - `;` termina apenas fora de parênteses e de um bloco BEGIN..END;
   - `/` isolado em uma linha termina spec/body PL/SQL;
   - strings, identificadores citados e comentários são opacos.

   O scanner é uma passada única por linha. A versão anterior fazia
   `line.slice(i).toUpperCase()` + regex a cada caractere para reconhecer
   BEGIN/END — O(n²) em linhas longas (uma única linha de 36 mil colunas
   levava ~41 s). Aqui o reconhecimento é O(1) por caractere: só testa
   quando o caractere é B/E/C e compara os próximos chars sem alocar.

   O `END` de `END IF`/`END LOOP`/`END CASE` não fecha o bloco; uma expressão
   `CASE ... END` também não. `caseDepth` acompanha as expressões/comandos CASE
   e `pendingEnd` cobre `END`/`CASE` separados por quebra de linha. */
export function splitScript(script: string): string[] {
  const out: string[] = [];
  let buf = '';
  let beginDepth = 0;
  let caseDepth = 0;
  let declDepth = 0;
  let paren = 0;
  let pendingEnd = false;
  let skipCaseWord = false;
  /** PACKAGE/TYPE BODY: `;` interno não separa; a unidade termina no `/`. */
  let unitNoSplit = false;
  let inS = false;
  let inD = false;
  let inLC = false;
  let inBC = false;
  let inQ = false;
  let qClose = '';
  /* Já houve token (fora de string/comentário) no statement atual? Usado para
     detectar DECLARE/CREATE só no início do statement. */
  let seenToken = false;

  const flush = () => {
    if (buf.trim()) out.push(buf);
    buf = '';
    beginDepth = 0;
    caseDepth = 0;
    declDepth = 0;
    paren = 0;
    pendingEnd = false;
    skipCaseWord = false;
    inQ = false;
    seenToken = false;
    unitNoSplit = false;
  };

  /* BOM não pode impedir o reconhecimento de CREATE/DECLARE no primeiro token. */
  const lines = script.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];

    /* CREATE OR REPLACE pode estar quebrado em várias linhas; package/type
       body tem `;` em cada procedure interna e só termina no `/` isolado. */
    if (!seenToken && !unitNoSplit && packageBodyAt(lines, li)) unitNoSplit = true;

    /* `END` no fim da linha: decide pela primeira palavra da linha seguinte
       se ele fecha bloco ou é `END IF`/`END LOOP`/`END CASE`. */
    if (pendingEnd && !inBC) {
      const trimmed = line.trimStart();
      if (!trimmed || trimmed.startsWith('--') || trimmed.startsWith('/*')) {
        // Linha vazia/comentário entre END e o fechamento: preserva o texto e
        // continua aguardando a palavra que decide o tipo de END.
        buf += line + '\n';
        continue;
      }
      const next = wordAt(line, 0);
      pendingEnd = false;
      if (next === 'IF' || next === 'LOOP') {
        // fechamento de estrutura de controle: não mexe no bloco
      } else if (next === 'CASE') {
        caseDepth = Math.max(0, caseDepth - 1);
        skipCaseWord = true;
      } else if (caseDepth > 0) {
        caseDepth--;
      } else if (declDepth > 0) {
        declDepth = 0;
      } else {
        beginDepth = Math.max(0, beginDepth - 1);
      }
    }

    /* `/` isolado só termina quando não estamos dentro de literal/comentário. */
    if (!inS && !inD && !inBC && !inQ && line.trim() === '/') {
      flush();
      continue;
    }

    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      const nx = line[i + 1] ?? '';
      if (inLC) break; // resto da linha é comentário

      if (inBC) {
        buf += c;
        if (c === '*' && nx === '/') {
          buf += '/';
          i++;
          inBC = false;
        }
        continue;
      }

      if (inS) {
        buf += c;
        if (c === "'") inS = false;
        continue;
      }
      if (inD) {
        buf += c;
        if (c === '"') inD = false;
        continue;
      }
      if (inQ) {
        buf += c;
        if (c === qClose && nx === "'") {
          buf += "'";
          i++;
          inQ = false;
        }
        continue;
      }

      if (c === '-' && nx === '-') {
        buf += line.slice(i);
        inLC = true;
        break;
      }
      if (c === '/' && nx === '*') {
        buf += '/*';
        i++;
        inBC = true;
        continue;
      }
      if (c === "'") {
        buf += c;
        inS = true;
        continue;
      }
      if (c === '"') {
        buf += c;
        inD = true;
        continue;
      }

      /* q-quote Oracle: q'<delim>...<close>' (e nq'...'). O conteúdo é opaco:
         apóstrofo e ponto e vírgula internos não separam. A borda anterior
         garante que `someq'...'` (identificador + string) não vira q-quote. */
      if (
        (c === 'q' || c === 'Q') &&
        nx === "'" &&
        (i === 0 || !isIdentifierCode(line.charCodeAt(i - 1)))
      ) {
        qClose = closingDelim(line[i + 2] ?? '');
        buf += c + "'";
        i++;
        inQ = true;
        seenToken = true;
        continue;
      }
      if (
        (c === 'n' || c === 'N') &&
        (nx === 'q' || nx === 'Q') &&
        line[i + 2] === "'" &&
        (i === 0 || !isIdentifierCode(line.charCodeAt(i - 1)))
      ) {
        qClose = closingDelim(line[i + 3] ?? '');
        buf += c + nx + "'";
        i += 2;
        inQ = true;
        seenToken = true;
        continue;
      }

      /* Unidades PL/SQL com seção de declaração antes do BEGIN: DECLARE e
         CREATE <unit>. Só no início do statement e no nível 0 — o `;` da
         declaração não separa (fica sob `declDepth`). */
      if (!seenToken && paren === 0 && beginDepth === 0 && declDepth === 0) {
        if ((c === 'D' || c === 'd') && startsWithKeyword(line, i, 'declare')) {
          declDepth = 1;
          buf += c;
          seenToken = true;
          continue;
        }
        if (
          (c === 'C' || c === 'c') &&
          startsWithKeyword(line, i, 'create') &&
          createUnitType(line, i + 6)
        ) {
          declDepth = 1;
          buf += c;
          seenToken = true;
          continue;
        }
      }

      /* BEGIN/END/CASE só contam como palavra; o teste anterior de
         `line.slice(i)` era o gargalo. A borda anterior usa o mesmo conjunto
         de identificador Oracle; a posterior replica o `\b` da regex original
         (sem $/#). Só calcula a borda quando o caractere pode iniciar a
         keyword. */
      if (c === 'B' || c === 'b' || c === 'E' || c === 'e' || c === 'C' || c === 'c') {
        const prevIsIdent = i > 0 && isIdentifierCode(line.charCodeAt(i - 1));
        if (!prevIsIdent) {
          if ((c === 'B' || c === 'b') && startsWithKeyword(line, i, 'begin')) {
            if (declDepth > 0) declDepth = 0;
            beginDepth++;
            buf += c;
            seenToken = true;
            continue;
          }
          if ((c === 'E' || c === 'e') && startsWithKeyword(line, i, 'end')) {
            const next = wordAt(line, i + 3);
            if (next === 'IF' || next === 'LOOP') {
              // fechamento de estrutura de controle: não fecha o bloco
            } else if (next === 'CASE') {
              caseDepth = Math.max(0, caseDepth - 1);
              skipCaseWord = true;
            } else if (next === null && restIsWhitespaceOrComment(line, i + 3)) {
              // END no fim da linha (ou seguido de -- comentário): decide na
              // primeira palavra da próxima linha. `END -- fim` de um bloco
              // comum continua valendo; `END -- fecha if` + `IF` não fecha.
              pendingEnd = true;
            } else if (caseDepth > 0) {
              caseDepth--;
            } else if (declDepth > 0) {
              declDepth = 0;
            } else {
              beginDepth = Math.max(0, beginDepth - 1);
            }
            buf += c;
            seenToken = true;
            continue;
          }
          if ((c === 'C' || c === 'c') && startsWithKeyword(line, i, 'case')) {
            if (skipCaseWord) skipCaseWord = false;
            else caseDepth++;
            buf += c;
            seenToken = true;
            continue;
          }
        }
      }

      if (c === '(') paren++;
      if (c === ')') paren = Math.max(0, paren - 1);
      if (c === ';' && !unitNoSplit && paren === 0 && beginDepth === 0 && declDepth === 0) {
        buf += ';';
        out.push(buf);
        buf = '';
        caseDepth = 0;
        declDepth = 0;
        pendingEnd = false;
        skipCaseWord = false;
        seenToken = false;
        continue;
      }
      if (c !== ' ' && c !== '\t') seenToken = true;
      buf += c;
    }

    buf += '\n';
    inLC = false;
  }

  flush();
  return out.map(statement => statement.trim()).filter(Boolean);
}

/** `[A-Za-z0-9_$#]` — o mesmo conjunto do check anterior de palavra. */
function isIdentifierCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 || // $
    code === 35 // #
  );
}

/** Primeira palavra a partir de `from`, ignorando espaços/tabs; null se não houver. */
function wordAt(line: string, from: number): string | null {
  let i = from;
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
  const start = i;
  while (i < line.length && isIdentifierCode(line.charCodeAt(i))) i++;
  return i === start ? null : line.slice(start, i).toUpperCase();
}

/** `END` seguido só de espaços/comentário de linha também é “END no fim”:
    `END -- fecha if` + `IF` na linha seguinte é válido em PL/SQL. */
function restIsWhitespaceOrComment(line: string, from: number): boolean {
  for (let i = from; i < line.length; i++) {
    if (line[i] === '-' && line[i + 1] === '-') return true;
    if (line[i] !== ' ' && line[i] !== '\t') return false;
  }
  return true;
}

/** `BEGIN`/`END`/`CASE` case-insensitive, com borda de identificador Oracle.
 *  `$`/`#` fazem parte do identificador: `BEGIN$X` não é a keyword BEGIN. */
function startsWithKeyword(line: string, index: number, keyword: string): boolean {
  if (index + keyword.length > line.length) return false;
  for (let k = 0; k < keyword.length; k++) {
    // `| 32` dobra A-Z para minúsculas; os demais bytes não casam com o keyword.
    if ((line.charCodeAt(index + k) | 32) !== keyword.charCodeAt(k)) return false;
  }
  const after = index + keyword.length;
  return after >= line.length || !isIdentifierCode(line.charCodeAt(after));
}

/** Delimitador de fechamento do q-quote a partir do de abertura. */
function closingDelim(open: string): string {
  if (open === '[') return ']';
  if (open === '{') return '}';
  if (open === '(') return ')';
  if (open === '<') return '>';
  return open;
}

/** PACKAGE/TYPE BODY no início do statement, olhando até 3 linhas à frente
    (CREATE OR REPLACE pode vir quebrado). */
function packageBodyAt(lines: string[], lineIndex: number): boolean {
  const head = lines
    .slice(lineIndex, lineIndex + 3)
    .join(' ')
    .replace(/^\s+/, '');
  return /^create\s+(?:or\s+replace\s+)?(?:editionable\s+|noneditionable\s+)?(?:package\s+body|type\s+body)\b/i.test(
    head,
  );
}
/** Tipo de unidade PL/SQL de um `CREATE` (PROCEDURE/FUNCTION/PACKAGE/TRIGGER/
 *  TYPE BODY), pulando OR/REPLACE/EDITIONABLE/NONEDITIONABLE. `null` se o CREATE
 *  não for de unidade (TABLE/VIEW/INDEX/TYPE objecto etc.). */
function createUnitType(line: string, from: number): string | null {
  const words: string[] = [];
  let i = from;
  while (i < line.length && words.length < 8) {
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
    const start = i;
    while (i < line.length && isIdentifierCode(line.charCodeAt(i))) i++;
    if (i === start) break;
    words.push(line.slice(start, i).toUpperCase());
  }
  const filtered = words.filter(
    word => word !== 'OR' && word !== 'REPLACE' && word !== 'EDITIONABLE' && word !== 'NONEDITIONABLE',
  );
  const first = filtered[0];
  if (first === 'PROCEDURE' || first === 'FUNCTION' || first === 'PACKAGE' || first === 'TRIGGER') {
    return first.toLowerCase();
  }
  if (first === 'TYPE' && filtered[1] === 'BODY') return 'typebody';
  return null;
}
