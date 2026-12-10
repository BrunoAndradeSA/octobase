/* Modelo puro da inspeção do debug (PRD-005).

   O Probe não enumera variáveis: a lista vem de ALL_ARGUMENTS (parâmetros),
   do parse tolerante da seção de declaração do fonte (locais) e dos watches.
   Aqui ficam o parser da pilha (tabela validada no POC; listing como fallback),
   a normalização da matriz P5 para exibição e o parse de declarações locais.
   Nada de React/Monaco/Oracle. */

import { maskSource } from './mask';

export type DebugFrameNamespace = 'PACKAGE BODY' | 'TOPLEVEL' | null;

export type DebugFrame = {
  index: number;
  namespace: DebugFrameNamespace;
  owner: string;
  name: string;
  line: number;
  entrypoint: string | null;
  sourceLine?: string;
  hidden?: boolean;
};

export type DebugValueDisplay = {
  text: string;
  length: number | null;
  truncated: boolean;
  unsupported: boolean;
  tone: 'ok' | 'null' | 'error' | 'unsupported';
};

export type LocalDeclaration = {
  name: string;
  type: string;
  position: number;
  constant?: boolean;
};

export type LocalParseResult = {
  locals: LocalDeclaration[];
  unidentified: number;
  /** Package body sem subprograma escolhido: globais ficam fora do v1 (P8). */
  packageGlobals: boolean;
};

const FRAME_TABLE_RE = /^(\d+)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|(.*)$/;
const FRAME_TABLE_NS_RE = /^(\d+)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|(.*)$/;
const FRAME_LINE_RE = /^\s*\[Line\s+(\d+)\]\s*(.*)$/i;

/** Formato da tabela validada no POC:
    `index|owner|name|line|libunittype|entrypoint`. */
export function parseBacktraceTable(listing: string | null | undefined): DebugFrame[] {
  const frames: DebugFrame[] = [];
  for (const rawLine of String(listing ?? '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const withNs = FRAME_TABLE_NS_RE.exec(trimmed);
    const match = withNs ?? FRAME_TABLE_RE.exec(trimmed);
    if (!match) continue;
    const index = Number(match[1]);
    const owner = match[2].trim();
    const name = match[3].trim();
    const line = Number(match[4]) || 0;
    const namespaceRaw = withNs ? Number(match[6]) : null;
    const entrypointRaw = (withNs ? match[7] : match[6]).trim();
    const hidden = !owner && !name && (!entrypointRaw || entrypointRaw === '<hidden>');
    const namespace: DebugFrameNamespace = hidden
      ? null
      : namespaceRaw === 2
        ? 'PACKAGE BODY'
        : namespaceRaw === 1
          ? 'TOPLEVEL'
          : namespaceRaw === 0 || namespaceRaw === 255
            ? null
            : entrypointRaw && entrypointRaw !== '<hidden>'
              ? 'PACKAGE BODY'
              : 'TOPLEVEL';
    frames.push({
      index,
      namespace,
      owner,
      name: hidden ? '<hidden>' : name,
      line,
      entrypoint: entrypointRaw || null,
      hidden,
    });
  }
  return frames.sort((a, b) => a.index - b.index);
}

/** Fallback quando a tabela não está disponível: o listing só traz linhas de
    fonte, sem owner/name. */
export function parseBacktraceListing(listing: string | null | undefined): DebugFrame[] {
  const parsed: DebugFrame[] = [];
  for (const rawLine of String(listing ?? '').split(/\r?\n/)) {
    const match = FRAME_LINE_RE.exec(rawLine);
    if (!match) continue;
    parsed.push({
      index: parsed.length + 1,
      namespace: null,
      owner: '',
      name: '',
      line: Number(match[1]) || 0,
      entrypoint: null,
      sourceLine: match[2].trim(),
    });
  }
  /* O listing do POC vem do frame atual para o mais antigo; a tabela e a UI
     usam raiz → atual. Normaliza para a mesma ordem. */
  return parsed.reverse().map((frame, index) => ({ ...frame, index: index + 1 }));
}

function baseType(dataType: unknown): string {
  return String(dataType ?? '')
    .trim()
    .toUpperCase()
    .replace(/^SYS\./, '')
    .replace(/\(.*\)\s*$/, '')
    .trim();
}

function statusText(status: unknown): string {
  return String(status ?? '').trim().toLowerCase();
}

function errorDisplay(status: string): string | null {
  if (status.includes('nullvalue')) return 'NULL';
  if (status.includes('no_such_object')) return 'não encontrada';
  if (status.includes('bogus_frame')) return 'fora de escopo';
  if (status.includes('no_debug_info')) return 'sem debug info';
  if (status.includes('communication')) return 'não disponível';
  if (status && status !== 'success') return 'não disponível';
  return null;
}

function truncate(text: string, limit: number, suffix: string): {
  text: string;
  truncated: boolean;
} {
  if (text.length <= limit) return { text, truncated: false };
  return { text: `${text.slice(0, limit)}… (${suffix})`, truncated: true };
}

/** Apresentação P5: BOOLEAN normalizado, LOB/RAW/texto truncados com tamanho,
    DATE/TIMESTAMP/ROWID como texto. */
export function normalizeDebugValue(
  raw: unknown,
  dataType: unknown,
  status: unknown,
): DebugValueDisplay {
  const state = statusText(status);
  const error = errorDisplay(state);
  if (error) {
    return {
      text: error,
      length: error === 'NULL' ? 0 : null,
      truncated: false,
      unsupported: state.includes('no_debug_info'),
      tone:
        error === 'NULL'
          ? 'null'
          : state.includes('no_debug_info')
            ? 'unsupported'
            : 'error',
    };
  }
  if (raw == null) {
    return { text: 'NULL', length: 0, truncated: false, unsupported: false, tone: 'null' };
  }
  const text = String(raw);
  const base = baseType(dataType);

  if (base === 'BOOLEAN') {
    const upper = text.trim().toUpperCase();
    const normalized =
      upper === '1' || upper === 'TRUE'
        ? 'TRUE'
        : upper === '0' || upper === 'FALSE'
          ? 'FALSE'
          : upper === 'NULL'
            ? 'NULL'
            : text;
    return {
      text: normalized,
      length: normalized.length,
      truncated: false,
      unsupported: false,
      tone: normalized === 'NULL' ? 'null' : 'ok',
    };
  }

  /* O Probe devolve CLOB/BLOB como descritor textual com data truncado e o
     length real (POC FR-5). Exibe só o data, nunca o descritor cru. */
  const descriptor =
    /^open=([^,]+),\s*temp=([^,]+),\s*length=(\d+),\s*chunksize=(\d+),\s*data=([\s\S]*)$/i.exec(
      text,
    );
  if (descriptor && (base === 'CLOB' || base === 'NCLOB' || base === 'RAW' || base === 'BLOB' || base === 'LONG RAW')) {
    const realLength = Number(descriptor[3]);
    const data = descriptor[5];
    if (base === 'CLOB' || base === 'NCLOB') {
      const shown = data.length > 2048 ? `${data.slice(0, 2048)}…` : data;
      const rest = realLength > data.length ? `; ${realLength - data.length} restantes` : '';
      return {
        text: `${shown}… (${realLength} caracteres${rest})`,
        truncated: realLength > data.length || data.length > 2048,
        length: realLength,
        unsupported: false,
        tone: 'ok',
      };
    }
    const hex = data.replace(/^0x/i, '').replace(/^x'|'$/gi, '').toUpperCase();
    const bytes = Math.floor(hex.length / 2);
    const shown = hex.length > 4096 ? `${hex.slice(0, 4096)}…` : hex;
    const rest = realLength > bytes ? `; ${realLength - bytes} restantes` : '';
    return {
      text: `${shown}… (${realLength} bytes${rest})`,
      truncated: realLength > bytes || hex.length > 4096,
      length: realLength,
      unsupported: false,
      tone: 'ok',
    };
  }

  if (base === 'CLOB' || base === 'NCLOB') {
    const out = truncate(text, 2048, `${text.length} caracteres`);
    return { ...out, length: text.length, unsupported: false, tone: 'ok' };
  }

  if (base === 'RAW' || base === 'BLOB' || base === 'LONG RAW') {
    const hex = text.replace(/^0x/i, '').replace(/^x'|'$/gi, '').toUpperCase();
    if (/^[0-9a-f]+$/i.test(hex)) {
      const bytes = Math.floor(hex.length / 2);
      const out = truncate(hex, 4096, `${bytes} bytes`);
      return { ...out, length: bytes, unsupported: false, tone: 'ok' };
    }
    const out = truncate(text, 4096, `${text.length} caracteres`);
    return { ...out, length: text.length, unsupported: false, tone: 'ok' };
  }

  if (
    base === 'DATE' ||
    base.startsWith('TIMESTAMP') ||
    base.startsWith('INTERVAL') ||
    base === 'ROWID' ||
    base === 'UROWID'
  ) {
    return { text, length: text.length, truncated: false, unsupported: false, tone: 'ok' };
  }

  const out = truncate(text, 4096, `${text.length} caracteres`);
  return { ...out, length: text.length, unsupported: false, tone: 'ok' };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function sectionBounds(
  masked: string,
  subprogram: string | null,
  line?: number | null,
): { start: number; end: number } | null {
  const headerRe = /\b(?:PROCEDURE|FUNCTION)\s+("(?:[^"]|"")+"|[A-Za-z][A-Za-z0-9_$#]*)/gi;
  const headers: {
    index: number;
    end: number;
    raw: string;
    name: string;
  }[] = [];
  let header: RegExpExecArray | null;
  while ((header = headerRe.exec(masked))) {
    const raw = header[1];
    headers.push({
      index: header.index,
      end: header.index + header[0].length,
      raw,
      name: raw.startsWith('"')
        ? raw.slice(1, -1).replace(/""/g, '"')
        : raw.toUpperCase(),
    });
  }
  if (!headers.length) return null;

  const wanted = subprogram == null ? null : String(subprogram);
  const sameName = (name: string, raw: string): boolean => {
    if (wanted == null) return true;
    if (wanted.startsWith('"')) {
      return raw === wanted || name === wanted.slice(1, -1).replace(/""/g, '"');
    }
    return name.toUpperCase() === wanted.toUpperCase();
  };

  const pickByLine = (
    pool: typeof headers,
    target: number,
  ): (typeof headers)[number] | null => {
    let best: { header: (typeof headers)[number]; line: number } | null = null;
    for (const candidate of pool) {
      const headerLine = lineNumberAt(masked, candidate.index);
      if (headerLine > target) continue;
      /* Overloads têm o mesmo nome: END <nome>; delimita a cópia certa. */
      const endRe = new RegExp(`\\bEND\\s+${escapeRegex(candidate.raw)}\\s*;`, 'i');
      const end = endRe.exec(masked.slice(candidate.end));
      const endLine = end
        ? lineNumberAt(masked, candidate.end + end.index + end[0].length - 1)
        : Number.POSITIVE_INFINITY;
      if (target <= endLine && (!best || headerLine >= best.line)) {
        best = { header: candidate, line: headerLine };
      }
    }
    return best?.header ?? null;
  };

  let chosen: (typeof headers)[number] | null = null;
  const target = line == null ? null : Number(line);
  if (target != null && Number.isInteger(target) && target > 0) {
    const named = headers.filter((candidate) => sameName(candidate.name, candidate.raw));
    /* `entrypointname` pode vir nulo em stops de package: se o nome escolhido
       não contém a linha, o cabeçalho mais interno dela ainda é a unit atual. */
    chosen = pickByLine(named, target) ?? pickByLine(headers, target);
    if (!chosen) return null;
  } else {
    const named = headers.filter((candidate) => sameName(candidate.name, candidate.raw));
    chosen = named[0] ?? headers[0];
  }

  const isAs = /\b(?:IS|AS)\b/i.exec(masked.slice(chosen.end));
  if (!isAs) return null;
  const start = chosen.end + isAs.index + isAs[0].length;
  const begin = /\bBEGIN\b/i.exec(masked.slice(start));
  if (!begin) return null;
  return { start, end: start + begin.index };
}

const SKIP_DECLARATION =
  /^(?:PROCEDURE|FUNCTION|TYPE|SUBTYPE|CURSOR|PRAGMA|BEGIN|END|EXCEPTION|IF|LOOP|CASE|RETURN|RAISE|NULL|EXECUTE|SELECT|INSERT|UPDATE|DELETE|MERGE|COMMIT|ROLLBACK|SAVEPOINT|OPEN|CLOSE|FETCH|FOR|WHILE|DECLARE)\b/i;

/** Parse conservador da seção `IS/AS … BEGIN` do subprograma. Strings,
    comentários e q-quotes são mascarados antes do split por `;`. */
export function parseLocalDeclarations(
  source: string,
  opts: { subprogram?: string | null; packageBody?: boolean; line?: number | null } = {},
): LocalParseResult {
  const text = String(source ?? '');
  const packageGlobals = Boolean(opts.packageBody && !opts.subprogram);
  if (!text.trim() || packageGlobals) {
    return { locals: [], unidentified: 0, packageGlobals };
  }
  const masked = maskSource(text);
  const bounds = sectionBounds(masked, opts.subprogram ?? null, opts.line ?? null);
  if (!bounds) {
    return { locals: [], unidentified: 0, packageGlobals };
  }
  const section = masked.slice(bounds.start, bounds.end);
  const locals: LocalDeclaration[] = [];
  const seen = new Set<string>();
  let unidentified = 0;

  for (const statement of section.split(';')) {
    const trimmed = statement.trim();
    if (!trimmed) continue;
    if (SKIP_DECLARATION.test(trimmed)) continue;
    const match = /^("[^"]+"|[A-Za-z][A-Za-z0-9_$#]*)\s+([\s\S]+)$/.exec(trimmed);
    if (!match) {
      unidentified += 1;
      continue;
    }
    const name = match[1];
    let rest = match[2].trim();
    let constant = false;
    if (/^CONSTANT\b/i.test(rest)) {
      constant = true;
      rest = rest.replace(/^CONSTANT\b/i, '').trim();
    }
    const init = /:=|\bDEFAULT\b/i.exec(rest);
    const type = (init ? rest.slice(0, init.index) : rest).trim();
    if (!type || !/^[A-Za-z"']/.test(type)) {
      unidentified += 1;
      continue;
    }
    const key = name.startsWith('"') ? name : name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    locals.push({
      name,
      type,
      position: locals.length,
      ...(constant ? { constant: true } : {}),
    });
  }

  return { locals, unidentified, packageGlobals };
}
