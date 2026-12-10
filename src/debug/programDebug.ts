/* Modelo puro do modo debug no Program Window (PRD-003).

   Nada de React/Monaco/IPC aqui: o estado da aba, os breakpoints efêmeros e a
   resolução unit → `program_info` são testáveis em node. Fontes: spec §5
   (UX), §6.3 (chave `owner.unit#line`) e §6.5 B3 (namespace por unidade):

     - procedure/function standalone: namespace_pkgspec_or_toplevel (1)
     - subprograma de package body:  namespace_pkg_body (2)
     - Cabeçalho do package não tem gutter/breakpoint (só o Corpo executa).

   Breakpoints vivem em `tab.debug.breakpoints` e morrem com a aba (Decisão 6). */

import { maskSql } from '../editor/sqlAliases';

export type DebugStatus = 'idle' | 'starting' | 'running' | 'suspended' | 'closing' | 'ended' | 'error';

export type DebugUnitKey = 'spec' | 'body' | 'main';

export type DebugProgram = {
  namespace: number;
  name: string;
  owner: string;
};

export type DebugBreakpoint = {
  /** `owner.unit#line` — spec §6.3. */
  id: string;
  unit: DebugUnitKey;
  line: number;
  program: DebugProgram;
  /** Número devolvido pelo Probe (quando a sessão já estava ativa). */
  breakpoint?: number | null;
  verified?: boolean;
  /** Criado fora de pausa; o main aplica no próximo stop. */
  pending?: boolean;
  /** OCTOBASE_DEBUG_LINE_MAP=1: false = linha sem instrução (fantasma). */
  executable?: boolean | null;
};

export type DebugOutValue = {
  name: string;
  mode: string;
  dataType: string;
  value: unknown;
};

export type DebugTabState = {
  owner: string;
  name: string;
  /** Tipo de entrada: PROCEDURE/FUNCTION/PACKAGE (PACKAGE BODY normaliza). */
  type: string;
  status: DebugStatus;
  breakpoints: DebugBreakpoint[];
  /** F9 com o diálogo de parâmetros já resolvido (PRD-004). */
  pendingF9: boolean;
  /** Subprograma/overload escolhido no seletor da sidebar (P10). */
  subprogram: string | null;
  overload: string | null;
  /** Preenchido quando a sessão do PRD-002 é iniciada (PRD-004). */
  debugId: string | null;
  /** Último stop: unidade/linha para o destaque do editor. */
  current: DebugCurrentLine | null;
  /** Run until Exception (P9): soma `break_exception` aos flags. */
  breakOnException: boolean;
  /** Aviso único de stop em owner externo (P3). */
  externalWarned: boolean;
  /** Assinatura carregada no Start (parâmetros do painel). */
  parameters: DebugParamSnapshot[];
  returnType: string | null;
  /** Watches efêmeros da aba (Decisão 6). */
  watches: string[];
  /** Valor de retorno de function no fim natural. */
  returnValue: unknown;
  /** Parâmetros OUT/IN OUT no fim natural. */
  outValues?: DebugOutValue[];
  /** Exceção do stop para o banner do painel (FR-6). */
  exception: string | null;
  /** Incrementa a cada stop para o painel/hover invalidarem o cache. */
  stopSeq: number;
  /** Frame selecionado na Pilha; 0 = frame atual (GET_VALUE). */
  currentFrame: number;
  /** Valores iniciais do diálogo (fallback no entry stop — FR-3). */
  initialValues: Record<string, unknown>;
  /** OER breakpoints ativos na aba (PRD-006/P2); efêmeros como os de linha. */
  oerBreakpoints: number[];
  /** Stop atual em OER breakpoint (reason_oer_breakpoint=26). */
  oerStop: { oer: number; label: string } | null;
  /** Teto de 3 debugs: abas ativas para o usuário escolher qual encerrar. */
  limitActive: { debugId: string; tabId: string; label: string }[];
  /** Versão do Probe do último pré-voo (OER exige >= 2.4; null = desconhecida). */
  probeVersion: string | null;
};

export type DebugParamSnapshot = {
  name: string;
  dataType: string;
  mode: string;
  supported: boolean;
  unsupportedReason?: string;
};

export type DebugCurrentLine = {
  owner: string;
  unit: string;
  namespace: number | null;
  entrypoint?: string | null;
  line: number;
};

export type DebugEntryInput = {
  owner: string;
  name: string;
  type: string;
};

export type DebugDocLike = {
  owner: string;
  name: string;
  units: { type: string }[];
};

const DEBUG_TYPES = new Set(['PROCEDURE', 'FUNCTION', 'PACKAGE']);

function normalizeType(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

/** Tipo exibido no botão Debug: PACKAGE BODY vira PACKAGE (regra §7.5). */
export function debugEntryType(type: unknown): string | null {
  const normalized = normalizeType(type);
  if (normalized === 'PACKAGE BODY') return 'PACKAGE';
  return DEBUG_TYPES.has(normalized) ? normalized : null;
}

/** FR-2: só bloqueia o botão Debug quando o corpo do package é **conhecido** e
    vazio. Alvo vindo da aba Fonte sem companion ainda não sabe o corpo — a
    checagem definitiva acontece depois do fetch em `createSourceTab`. */
export function debugBlockedForPackage(target: {
  type: string;
  companion?: { source: string };
}): boolean {
  return (
    debugEntryType(target.type) === 'PACKAGE' &&
    target.companion !== undefined &&
    !String(target.companion.source ?? '').trim()
  );
}

export function createDebugState(input: DebugEntryInput): DebugTabState {
  return {
    owner: String(input.owner ?? ''),
    name: String(input.name ?? ''),
    type: debugEntryType(input.type) ?? normalizeType(input.type),
    status: 'idle',
    breakpoints: [],
    pendingF9: false,
    subprogram: null,
    overload: null,
    debugId: null,
    current: null,
    breakOnException: false,
    externalWarned: false,
    parameters: [],
    returnType: null,
    watches: [],
    returnValue: undefined,
    exception: null,
    stopSeq: 0,
    currentFrame: 0,
    initialValues: {},
    oerBreakpoints: [],
    oerStop: null,
    limitActive: [],
    probeVersion: null,
  };
}

/** OER do menu "Parar em erro…": número ORA positivo de até 5 dígitos. */
export function parseOerNumber(value: unknown): number | null {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const number = Number(text);
  if (!Number.isInteger(number) || number <= 0 || number > 99999) return null;
  return number;
}

/** Rótulo principal do OER: ORA-01403 NO_DATA_FOUND; 6510 não tem nome
    (usuário); os demais usam 5 dígitos (B2/PRD-006). */
export function debugOerLabel(oer: number): string {
  const number = Number(oer);
  if (!Number.isInteger(number) || number <= 0) return '';
  const padded = String(number).padStart(5, '0');
  return number === 1403 ? `ORA-${padded} NO_DATA_FOUND` : `ORA-${padded}`;
}

/** OER exige Probe >= 2.4 (PRD-006/A); versão desconhecida não bloqueia. */
export function probeSupportsOer(version: string | null | undefined): boolean {
  if (!version) return false;
  const match = /^(\d+)\.(\d+)/.exec(String(version).trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 2 || (major === 2 && minor >= 4);
}

/** Rótulo de exceção: `run_info.oer` é a fonte principal (1403 → ORA-01403);
    o SQLCODE só entra como fallback, nunca como rótulo (PRD-006/B2). */
export function debugExceptionLabel(
  exception: { oer?: number | null; sqlcode?: number | null } | null | undefined,
): string | null {
  if (!exception) return null;
  const oer = Number(exception.oer);
  if (Number.isInteger(oer) && oer > 0) return debugOerLabel(oer);
  const sqlcode = Number(exception.sqlcode);
  if (Number.isInteger(sqlcode) && sqlcode !== 0) {
    return `ORA-${String(Math.abs(sqlcode)).padStart(5, '0')}`;
  }
  return null;
}

/** Stop de OER breakpoint: reason_oer_breakpoint=26 com run_info.oer. */
export function debugOerStop(stop: {
  reason?: number | null;
  oer?: number | null;
}): { oer: number; label: string } | null {
  const oer = Number(stop.oer);
  if (Number(stop.reason) !== 26 || !Number.isInteger(oer) || oer <= 0) return null;
  return { oer, label: debugOerLabel(oer) };
}

/** Unit do editor que aceita gutter/breakpoint; `null` no Cabeçalho. */
export function debugUnitForEditor(doc: DebugDocLike, unitIdx: number): DebugUnitKey | null {
  const unit = doc?.units?.[unitIdx];
  if (!unit) return null;
  const type = normalizeType(unit.type);
  if (type === 'PACKAGE') return null;
  if (type === 'PACKAGE BODY') return 'body';
  return 'main';
}

/** `program_info` do breakpoint para a unit (B3). */
export function breakpointProgramForUnit(
  doc: DebugDocLike,
  unit: DebugUnitKey,
): DebugProgram | null {
  if (unit === 'spec') return null;
  return {
    namespace: unit === 'body' ? 2 : 1,
    name: doc.name,
    owner: doc.owner,
  };
}

export function breakpointKey(owner: string, unit: DebugUnitKey, line: number): string {
  return `${owner}.${unit}#${line}`;
}

export function breakpointsForUnit(
  debug: Pick<DebugTabState, 'breakpoints'> | null | undefined,
  unit: DebugUnitKey,
): DebugBreakpoint[] {
  return (debug?.breakpoints ?? [])
    .filter((breakpoint) => breakpoint.unit === unit)
    .slice()
    .sort((a, b) => a.line - b.line);
}

export type ToggleBreakpointInput = {
  unit: DebugUnitKey;
  line: number;
  program: DebugProgram | null;
};

export type ToggleBreakpointResult = {
  state: DebugTabState;
  added: boolean;
  breakpoint: DebugBreakpoint | null;
};

/** Alterna um breakpoint no estado da aba. Nunca toca no banco (FR-5). */
export function toggleBreakpoint(
  debug: DebugTabState,
  input: ToggleBreakpointInput,
): ToggleBreakpointResult {
  const line = Number(input?.line);
  if (!input?.program || !Number.isInteger(line) || line <= 0) {
    return { state: debug, added: false, breakpoint: null };
  }
  const id = breakpointKey(input.program.owner, input.unit, line);
  const existing = debug.breakpoints.find((breakpoint) => breakpoint.id === id);
  if (existing) {
    return {
      state: {
        ...debug,
        breakpoints: debug.breakpoints.filter((breakpoint) => breakpoint.id !== id),
      },
      added: false,
      breakpoint: existing,
    };
  }
  const breakpoint: DebugBreakpoint = {
    id,
    unit: input.unit,
    line,
    program: input.program,
  };
  return {
    state: { ...debug, breakpoints: [...debug.breakpoints, breakpoint] },
    added: true,
    breakpoint,
  };
}

/** Remove breakpoints da unit que ficaram depois do fim do buffer; devolve a
    mesma referência quando nada mudou (evita re-render/decoração à toa). */
export function pruneBreakpoints(
  debug: DebugTabState,
  unit: DebugUnitKey,
  lineCount: number,
): DebugTabState {
  const kept = debug.breakpoints.filter(
    (breakpoint) => breakpoint.unit !== unit || breakpoint.line <= lineCount,
  );
  return kept.length === debug.breakpoints.length
    ? debug
    : { ...debug, breakpoints: kept };
}

export type DebugStopDisposition =
  | 'ended'
  | 'entry'
  | 'external-owner'
  | 'external-unit'
  | 'current';

/** Decide o que fazer com um stop: encerrar, auto-continuar (P3), abrir unit
    externa read-only ou destacar a linha na janela atual. */
export function classifyDebugStop(
  stop: {
    ended: boolean;
    owner: string;
    unit: string;
    line?: number | null;
  },
  doc: { owner: string; name: string } | null,
): DebugStopDisposition {
  if (stop.ended) return 'ended';
  /* O entry do SYNCHRONIZE vem sem program_info e sem linha (POC FR-3). Um
     cursor block pode ter owner/unit nulos, mas mantém a linha: continua sendo
     um stop normal (PRD-006/B). */
  if (!stop.owner && !stop.unit) {
    return stop.line == null ? 'entry' : 'current';
  }
  if (!doc) return 'current';
  if (stop.owner !== doc.owner) return 'external-owner';
  if (stop.unit !== doc.name) return 'external-unit';
  return 'current';
}

/** Sessão iniciada/suspensa/rodando: exige guarda no fechamento da aba (FR-4). */
export function isDebugActive(status: DebugStatus | null | undefined): boolean {
  return (
    status === 'starting' ||
    status === 'running' ||
    status === 'suspended' ||
    status === 'closing'
  );
}

export type SignatureParameter = {
  name: string;
  dataType: string;
  mode: string;
};

/** Assinatura legível do seletor (P10): `PRC(num IN NUMBER, v OUT VARCHAR2)`. */
export function formatSubprogramSignature(
  name: string,
  parameters: SignatureParameter[],
): string {
  const args = (parameters ?? [])
    .map((parameter) => `${parameter.name} ${parameter.mode} ${parameter.dataType}`.trim())
    .join(', ');
  return args ? `${name}(${args})` : String(name ?? '');
}

/** Rótulo curto do subprograma escolhido, com o overload quando houver. */
export function debugSubprogramLabel(
  debug: Pick<DebugTabState, 'subprogram' | 'overload'> | null | undefined,
): string {
  const name = String(debug?.subprogram ?? '').trim();
  if (!name) return '';
  const overload = debug?.overload == null ? '' : String(debug.overload).trim();
  return overload ? `${name} (overload ${overload})` : name;
}

/** Rótulo de uma opção do seletor: assinatura quando há parâmetros. */
export function debugSubprogramOptionLabel(item: {
  name: string;
  overload?: string | null;
  parameters?: { name: string; mode: string; dataType: string }[];
}): string {
  const name = String(item?.name ?? '');
  const args = (item?.parameters ?? [])
    .map((parameter) => `${parameter.name} ${parameter.mode} ${parameter.dataType}`.trim())
    .join(', ');
  const signature = args ? `${name} (${args})` : name;
  const overload = item?.overload == null ? '' : String(item.overload).trim();
  return overload ? `${signature} · overload ${overload}` : signature;
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Nome do subprograma e a ocorrência entre homônimos (overloads) no fonte.
    `occurrence` é 0-based na ordem em que os cabeçalhos aparecem. */
export type DebugSubprogramAtLineInfo = {
  name: string;
  occurrence: number;
};

/** Nome do subprograma (procedure/function) cuja declaração ou corpo contém a
    linha do cursor. Serve de default para o Start de um package: o usuário
    confirma/ajusta no diálogo, mas não precisa procurar o nome na sidebar.
    Puro e tolerante (strings/comentários mascarados); não é um parser PL/SQL. */
export function debugSubprogramAtLineInfo(
  source: string,
  line: number,
): DebugSubprogramAtLineInfo | null {
  const text = String(source ?? '');
  const target = Number(line);
  if (!text.trim() || !Number.isInteger(target) || target <= 0) return null;

  const masked = maskSql(text);
  const headerRe = /\b(PROCEDURE|FUNCTION)\s+("(?:[^"]|"")+"|[A-Za-z][A-Za-z0-9_$#]*)/gi;
  const headers: { name: string; raw: string; start: number; line: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(masked))) {
    const raw = match[2];
    const name = raw.startsWith('"')
      ? raw.slice(1, -1).replace(/""/g, '"')
      : raw.toUpperCase();
    headers.push({
      name,
      raw: raw.startsWith('"') ? raw : raw.toUpperCase(),
      start: match.index + match[0].length,
      line: lineAt(masked, match.index),
    });
  }
  if (!headers.length) return null;

  const nextHeaderLine = (fromLine: number): number | null => {
    const next = headers.find((header) => header.line > fromLine);
    return next ? next.line : null;
  };

  let best: { name: string; line: number } | null = null;
  for (const header of headers) {
    if (header.line > target) continue;

    /* Corpo nomeado: END <nome>; é o limite confiável (overloads inclusos). */
    const endNamed = new RegExp(
      `\\bEND\\s+${escapeRegExp(header.raw)}\\s*;`,
      'i',
    ).exec(masked.slice(header.start));
    let endLine: number;
    if (endNamed) {
      endLine = lineAt(masked, header.start + endNamed.index + endNamed[0].length - 1);
    } else {
      const firstSemi = masked.indexOf(';', header.start);
      const head = firstSemi < 0 ? masked.slice(header.start) : masked.slice(header.start, firstSemi);
      const hasBody = /\b(?:IS|AS)\b/i.test(head);
      if (!hasBody && firstSemi >= 0) {
        /* Declaração do Cabeçalho (ou forward): termina no primeiro `;`. */
        endLine = lineAt(masked, firstSemi);
      } else {
        /* Corpo sem END nomeado: limitar pelo próximo cabeçalho. */
        endLine = nextHeaderLine(header.line) == null
          ? Number.POSITIVE_INFINITY
          : (nextHeaderLine(header.line) as number) - 1;
      }
    }

    if (header.line <= target && target <= endLine) {
      if (!best || header.line >= best.line) {
        best = { name: header.name, line: header.line };
      }
    }
  }
  if (!best) return null;
  const sameNameBefore = headers.filter(
    (header) => header.name === best!.name && header.line <= best!.line,
  ).length;
  return {
    name: best.name,
    occurrence: Math.max(0, sameNameBefore - 1),
  };
}

/** Compat: devolve só o nome (o chamador que precisa desambiguar overloads usa
    `debugSubprogramAtLineInfo`). */
export function debugSubprogramAtLine(source: string, line: number): string | null {
  return debugSubprogramAtLineInfo(source, line)?.name ?? null;
}

export type DebugBreakpointRef = {
  unit: DebugUnitKey;
  line: number;
};

export type DebugSubprogramBreakpointResult<T> = {
  /** Subprograma público que contém o primeiro breakpoint utilizável. */
  subprogram: T | null;
  /** Nome do primeiro breakpoint em subprograma não público (para a dica). */
  privateName: string | null;
};

/** Resolve o subprograma de entrada a partir dos breakpoints do corpo/main.
    Breakpoints em overloads são desambiguados pela ordem no fonte; um breakpoint
    privado não vira entrada, mas o nome fica para a UI explicar. Função pura:
    a leitura do fonte por unit é injetada (testável sem Monaco/Oracle). */
export function debugSubprogramForBreakpoints<
  T extends { name: string; overload: string | null },
>(
  subprograms: T[],
  breakpoints: DebugBreakpointRef[],
  sourceForUnit: (unit: DebugUnitKey) => string,
): DebugSubprogramBreakpointResult<T> {
  const sameName = (a: string | null | undefined, b: string | null | undefined) =>
    Boolean(a && b && String(a).toUpperCase() === String(b).toUpperCase());
  let privateName: string | null = null;
  const ordered = (breakpoints ?? [])
    .filter((breakpoint) => breakpoint.unit === 'body' || breakpoint.unit === 'main')
    .slice()
    .sort((a, b) => a.line - b.line);
  for (const breakpoint of ordered) {
    const source = sourceForUnit(breakpoint.unit);
    if (!source) continue;
    const info = debugSubprogramAtLineInfo(source, breakpoint.line);
    if (!info) continue;
    const matches = (subprograms ?? []).filter((item) => sameName(item.name, info.name));
    if (matches.length) {
      return {
        subprogram: matches[Math.min(info.occurrence, matches.length - 1)] ?? matches[0],
        privateName: null,
      };
    }
    if (!privateName) privateName = info.name;
  }
  return { subprogram: null, privateName };
}

/** Identificador que o Probe aceita em GET_VALUE: nome PL/SQL simples ou
    citado. Evita disparar GET_VALUE para operadores/palavras do editor. */
export function isDebugIdentifier(value: string): boolean {
  return (
    /^[A-Za-z][A-Za-z0-9_$#]*$/.test(value) ||
    /^"(?:[^"]|"")+"$/.test(value)
  );
}

export type DebugHoverContents = {
  contents: { value: string }[];
};

/** Conteúdo do hover de variável, compartilhado entre o Program Window e a
    unit externa read-only. `text` já vem normalizado por `normalizeDebugValue`;
    valores longos são truncados em 1024 chars, como no editor principal. */
export function debugHoverContents(
  word: string,
  text: string,
  options: { type?: string; frameLabel?: string } = {},
): DebugHoverContents {
  const clipped = text.length > 1024 ? `${text.slice(0, 1024)}…` : text;
  const contents: { value: string }[] = [
    { value: `**${word}**  \`${clipped}\`` },
  ];
  if (options.type) contents.push({ value: `tipo: \`${options.type}\`` });
  contents.push({ value: options.frameLabel ?? 'frame atual' });
  return { contents };
}
