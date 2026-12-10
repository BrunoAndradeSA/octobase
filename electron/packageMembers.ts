/* Code Assistant — membros de package.
   O provider considera procedures, functions, types, variables, constants e
   exceptions como elementos de um package. ALL_PROCEDURES/ALL_ARGUMENTS dão os
   subprogramas e suas assinaturas, mas não os demais membros; por isso o spec
   (ALL_SOURCE type = PACKAGE) é lido e as declarações de topo são classificadas
   aqui. O parser é deliberadamente tolerante: strings, comentários, q-quotes e
   identificadores citados são mascarados antes de procurar `;` e `END`.

   Este módulo é puro (sem Electron/Oracle) para poder ser reutilizado pelo
   handler de completion e testado isoladamente. */

import { isWordChar, maskSource, qQuoteEnd } from './debug/mask';

export { maskSource };

export type PackageMemberKind =
  | 'PROCEDURE'
  | 'FUNCTION'
  | 'TYPE'
  | 'VARIABLE'
  | 'CONSTANT'
  | 'EXCEPTION';

export type PackageParameter = {
  name: string;
  type: string;
  mode: string;
  position: number;
};

export type PackageMember = {
  name: string;
  kind: PackageMemberKind;
  /** Declaração completa, em uma linha (ex.: `FUNCTION f(p IN NUMBER) RETURN NUMBER`). */
  signature: string;
  /** Texto curto para o popup; para subprogramas é a própria assinatura. */
  detail?: string;
  parameters: PackageParameter[];
  returnType?: string;
  overload?: string | null;
};

export type PackageDeclaration = {
  name: string;
  kind: 'TYPE' | 'VARIABLE' | 'CONSTANT' | 'EXCEPTION';
  signature: string;
  detail: string;
};

export type ParsedSubprogram = {
  name: string;
  /** Chave de comparação: nome exato se citado; maiúsculo se não citado. */
  key: string;
  kind: 'PROCEDURE' | 'FUNCTION';
  signature: string;
};

export type ParsedPackageSpec = {
  declarations: PackageDeclaration[];
  subprograms: ParsedSubprogram[];
};

type Ident = { name: string; quoted: boolean; start: number; end: number };
type Word = { word: string; start: number; end: number };

/** Remove comentários preservando strings e identificadores citados. */
function stripComments(text: string): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;

  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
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
          if (text[j + 1] === "'") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      i = j;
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
    i++;
  }

  return out.join('');
}

function compact(text: string): string {
  let out = '';
  let quote: '"' | "'" | null = null;
  let lastSpace = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (quote) {
      out += c;
      if (c === quote) {
        if (text[i + 1] === quote) {
          out += text[++i];
        } else {
          quote = null;
        }
      }
      continue;
    }

    if (c === '"' || c === "'") {
      quote = c;
      out += c;
      lastSpace = false;
      continue;
    }

    if (/\s/.test(c)) {
      if (out && !lastSpace) {
        out += ' ';
        lastSpace = true;
      }
      continue;
    }

    out += c;
    lastSpace = false;
  }

  return out.trim();
}

function cleanSql(text: string): string {
  return compact(stripComments(text)).replace(/;\s*$/, '').trim();
}

/** Lê um identificador Oracle (simples ou citado) a partir de `from`.
    Nomes simples são normalizados para maiúsculas, como no dicionário; nomes
    citados preservam a caixa. */
function readIdent(text: string, from: number): Ident | null {
  let i = from;
  while (i < text.length && /\s/.test(text[i])) i++;
  if (i >= text.length) return null;

  if (text[i] === '"') {
    const start = i;
    i++;
    let name = '';
    while (i < text.length) {
      if (text[i] === '"') {
        if (text[i + 1] === '"') {
          name += '"';
          i += 2;
          continue;
        }
        i++;
        return { name, quoted: true, start, end: i };
      }
      name += text[i++];
    }
    return { name, quoted: true, start, end: i };
  }

  const m = /^[A-Za-z_][A-Za-z0-9_$#]*/.exec(text.slice(i));
  if (!m) return null;
  return { name: m[0].toUpperCase(), quoted: false, start: i, end: i + m[0].length };
}

function readWord(text: string, from: number): Word | null {
  let i = from;
  while (i < text.length && /\s/.test(text[i])) i++;
  const m = /^[A-Za-z_][A-Za-z0-9_$#]*/.exec(text.slice(i));
  if (!m) return null;
  return { word: m[0].toUpperCase(), start: i, end: i + m[0].length };
}

function findPackageBodyStart(masked: string): number | null {
  const re = /\bPACKAGE\b/gi;
  let pkg: RegExpExecArray | null;
  while ((pkg = re.exec(masked))) {
    const after = pkg.index + pkg[0].length;
    const maybeBody = readWord(masked, after);
    if (maybeBody?.word === 'BODY') continue;
    const name = readIdent(masked, after);
    if (!name) continue;
    const isAs = /\b(?:IS|AS)\b/i.exec(masked.slice(name.end));
    if (isAs) return name.end + isAs.index + isAs[0].length;
  }
  return null;
}

function splitStatements(
  masked: string,
  start: number,
  end: number,
): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  let statementStart = start;
  let depth = 0;
  let inQuoted = false;

  for (let i = start; i < end; i++) {
    const c = masked[i];
    if (c === '"') {
      inQuoted = !inQuoted;
      continue;
    }
    if (inQuoted) continue;

    if (c === '(') {
      depth++;
    } else if (c === ')') {
      if (depth > 0) depth--;
    } else if (c === ';' && depth === 0) {
      out.push({ start: statementStart, end: i });
      statementStart = i + 1;
    }
  }

  if (masked.slice(statementStart, end).trim()) out.push({ start: statementStart, end });
  return out;
}

function typeDetail(maskedStatement: string, isSubtype: boolean): string {
  if (isSubtype) return 'TYPE · SUBTYPE';
  const up = maskedStatement.toUpperCase();
  if (/\bIS\s+RECORD\b/.test(up)) return 'TYPE · RECORD';
  if (/\bIS\s+TABLE\s+OF\b/.test(up)) return 'TYPE · TABLE';
  if (/\bIS\s+OBJECT\b/.test(up)) return 'TYPE · OBJECT';
  if (/\bIS\s+VARRAY\b/.test(up)) return 'TYPE · VARRAY';
  if (/\bIS\s+REF\s+CURSOR\b/.test(up)) return 'TYPE · REF CURSOR';
  return 'TYPE';
}

/** Interpreta o cabeçalho de package (ALL_SOURCE type = PACKAGE). */
export function parsePackageSpec(source: string): ParsedPackageSpec {
  const result: ParsedPackageSpec = { declarations: [], subprograms: [] };
  if (!source) return result;

  const masked = maskSource(source);
  const bodyStart = findPackageBodyStart(masked);
  if (bodyStart == null) return result;

  const statements = splitStatements(masked, bodyStart, masked.length);
  const seenDeclarations = new Set<string>();

  for (const range of statements) {
    const maskedStatement = masked.slice(range.start, range.end);
    const rawStatement = source.slice(range.start, range.end);
    const first = readIdent(maskedStatement, 0);
    if (!first) continue;

    const firstWord = first.quoted ? '' : first.name;
    if (firstWord === 'BEGIN' || firstWord === 'END') break;

    if (firstWord === 'PROCEDURE' || firstWord === 'FUNCTION') {
      const name = readIdent(maskedStatement, first.end);
      if (!name) continue;
      result.subprograms.push({
        name: name.name,
        key: name.name,
        kind: firstWord,
        signature: cleanSql(rawStatement),
      });
      continue;
    }

    if (firstWord === 'TYPE' || firstWord === 'SUBTYPE') {
      const name = readIdent(maskedStatement, first.end);
      if (!name) continue;
      const key = name.name;
      if (seenDeclarations.has(key)) continue;
      seenDeclarations.add(key);
      result.declarations.push({
        name: key,
        kind: 'TYPE',
        signature: cleanSql(rawStatement),
        detail: typeDetail(maskedStatement, firstWord === 'SUBTYPE'),
      });
      continue;
    }

    if (firstWord === 'CURSOR' || firstWord === 'PRAGMA') continue;

    const second = readWord(maskedStatement, first.end);
    const kind: PackageDeclaration['kind'] =
      second?.word === 'CONSTANT'
        ? 'CONSTANT'
        : second?.word === 'EXCEPTION'
          ? 'EXCEPTION'
          : 'VARIABLE';

    const key = first.name;
    if (seenDeclarations.has(key)) continue;
    seenDeclarations.add(key);

    let typeText = '';
    if (kind !== 'EXCEPTION') {
      const typeStart = second?.word === 'CONSTANT' ? second.end : first.end;
      const rest = maskedStatement.slice(typeStart);
      const init = /(:=|\bDEFAULT\b)/i.exec(rest);
      const typeEnd = init ? typeStart + init.index : maskedStatement.length;
      typeText = cleanSql(rawStatement.slice(typeStart, typeEnd)).trim();
    }

    result.declarations.push({
      name: key,
      kind,
      signature: cleanSql(rawStatement),
      detail: kind === 'EXCEPTION' ? 'EXCEPTION' : `${kind}${typeText ? ` · ${typeText.toUpperCase()}` : ''}`,
    });
  }

  return result;
}
