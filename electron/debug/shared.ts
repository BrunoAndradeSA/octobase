/* Constantes, tipos e serialização de `sys.dbms_debug.runtime_info`.
   Fonte de comportamento: docs/plsql-debugger/functional/debugger-plsql.md §6.5
   (B1–B7) e medições do POC histórico (PRD-001; script aposentado no bloco M). Nenhum valor do
   alvo é interpolado: este módulo só monta binds e blocos PL/SQL fixos. */

/// <reference path="../oracledb.d.ts" />

import oracledb from 'oracledb';

/** Erro do motor com código estável para o IPC (pt-BR na mensagem). */
export class DebugError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DebugError';
  }
}

/** Mapeia erros do driver Oracle para os códigos de negócio do debugger (FR-11).
    Devolve `null` quando o erro não é Oracle (nada a traduzir). */
export function mapOracleDebugError(error: unknown): DebugError | null {
  const err = error as { errorNum?: number | string | null; message?: unknown } | null | undefined;
  if (!err) return null;
  const errorNum = Number(err.errorNum ?? 0) || 0;
  if (!errorNum) return null;
  const ora = `ORA-${String(errorNum).padStart(5, '0')}`;
  const original = String(err.message ?? '').trim();
  const detail = original && original.toUpperCase().startsWith(ora)
    ? original
    : original ? `${ora}: ${original}` : ora;

  if (errorNum === 1031) {
    return new DebugError(
      'E_DEBUG_NO_PRIV',
      `Acesso negado pelo Oracle: falta DEBUG CONNECT SESSION (${detail}). ` +
        'Conceda o privilégio (GRANT DEBUG CONNECT SESSION TO <usuário>;) e reconecte.',
    );
  }
  if (errorNum === 30677) {
    return new DebugError(
      'E_DEBUG_ALREADY_DEBUG',
      `A sessão já está em debug no Oracle (${detail}). ` +
        'Encerre o debug anterior (Stop) antes de iniciar outro.',
    );
  }
  if (errorNum === 4063 || errorNum === 6508) {
    return new DebugError(
      'E_DEBUG_NO_DEBUG_INFO',
      `Objeto inválido ou compilado sem debug info (${detail}). ` +
        'Recompile com debug info (debug:compileForDebug) antes de depurar.',
    );
  }
  return new DebugError('E_DEBUG_ORACLE', `Erro Oracle (${detail}).`);
}

// ---------------------------------------------------------------------------
// máscaras de info_requested (B2)
// ---------------------------------------------------------------------------
export const DEBUG_INFO_STACK_DEPTH = 2;
export const DEBUG_INFO_BREAKPOINT = 4;
export const DEBUG_INFO_LINE_INFO = 8;
export const DEBUG_INFO_OER_BIT = 32;
/** stack depth + breakpoint + line info */
export const DEBUG_INFO_DEFAULT = 14;
/** máscara padrão + OER (usada para capturar exceções) */
export const DEBUG_INFO_OER = 46;

// ---------------------------------------------------------------------------
// constantes do Probe 2.5 / Oracle 21c
// ---------------------------------------------------------------------------
export const DEBUG_NAMESPACE = {
  pkgspecOrToplevel: 1,
  pkgBody: 2,
  trigger: 3,
  none: 255,
} as const;

export const DEBUG_BREAKFLAGS = {
  exception: 2,
  anyCall: 12,
  return: 16,
  nextLine: 32,
  /** Step Out: retorna do entrypoint atual para o chamador (512). */
  breakAnyReturn: 512,
  abortExecution: 8192,
} as const;

export type DebugContinueCommand = 'continue' | 'stepOver' | 'stepInto' | 'stepOut';

/** Mapeia o comando do usuário para as breakflags do CONTINUE. Step Out usa
    `break_any_return` (512), não `break_return` (16): o segundo para no fim do
    subprograma atual, sem voltar ao chamador (PRD-004/FR-3). */
export function breakflagsForDebugCommand(command: DebugContinueCommand): number {
  switch (command) {
    case 'stepOver':
      return DEBUG_BREAKFLAGS.nextLine;
    case 'stepInto':
      return DEBUG_BREAKFLAGS.anyCall;
    case 'stepOut':
      return DEBUG_BREAKFLAGS.breakAnyReturn;
    case 'continue':
      return 0;
  }
}

export const DEBUG_TIMEOUT_BEHAVIOUR = {
  retry: 0,
  continue: 1,
  nodebug: 2,
  abort: 3,
} as const;

export const DEBUG_REASONS: Readonly<Record<number, string>> = {
  0: 'reason_none',
  2: 'reason_interpreter_starting',
  3: 'reason_breakpoint',
  6: 'reason_enter',
  7: 'reason_return',
  8: 'reason_finish',
  9: 'reason_line',
  10: 'reason_interrupt',
  11: 'reason_exception',
  15: 'reason_exit',
  16: 'reason_handler',
  17: 'reason_timeout',
  20: 'reason_instantiate',
  21: 'reason_abort',
  25: 'reason_knl_exit',
  26: 'reason_oer_breakpoint',
};

export const DEBUG_ERRORS: Readonly<Record<number, string>> = {
  0: 'success',
  1: 'error_bogus_frame',
  2: 'error_no_debug_info',
  3: 'error_no_such_object',
  4: 'error_unknown_type',
  5: 'error_illegal_value',
  6: 'error_illegal_null',
  7: 'error_value_malformed',
  8: 'error_other',
  11: 'error_name_incomplete',
  12: 'error_illegal_line',
  13: 'error_no_such_breakpt',
  14: 'error_idle_breakpt',
  15: 'error_stale_breakpt',
  16: 'error_bad_handle',
  17: 'error_unimplemented',
  27: 'error_deferred',
  28: 'error_exception',
  29: 'error_communication',
  31: 'error_timeout',
  32: 'error_nullvalue',
  40: 'error_nullcollection',
};

export const DEBUG_BREAKPOINT_STATUS: Readonly<Record<number, string>> = {
  0: 'unused',
  1: 'active',
  2: 'active2',
  4: 'disabled',
  8: 'remote',
};

// ---------------------------------------------------------------------------
// nomes e códigos
// ---------------------------------------------------------------------------
export function reasonName(reason: number | null | undefined): string | null {
  return reason == null ? null : DEBUG_REASONS[reason] ?? `reason_${reason}`;
}

export function errorName(code: number | null | undefined): string | null {
  return code == null ? null : DEBUG_ERRORS[code] ?? `error_${code}`;
}

export function breakpointStatusName(status: number | null | undefined): string | null {
  return status == null ? null : DEBUG_BREAKPOINT_STATUS[status] ?? `status_${status}`;
}

/** OER do DBMS_DEBUG já é positivo; devolve o SQLCODE Oracle equivalente. */
export function sqlcodeForOer(oer: number | null | undefined): number | null {
  if (oer == null) return null;
  if (oer === 1403) return 100;
  if (oer === 6510) return 1;
  return -oer;
}

// ---------------------------------------------------------------------------
// identificadores (B1): sempre citados, nunca concatenados como valor
// ---------------------------------------------------------------------------
const SIMPLE_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_$#]*$/;
const QUOTED_IDENTIFIER = /^"(?:[^"]|"")+"$/;

export function isValidOracleIdentifier(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (QUOTED_IDENTIFIER.test(value)) {
    return value.slice(1, -1).replace(/""/g, '"').length <= 128;
  }
  return value.length <= 128 && SIMPLE_IDENTIFIER.test(value);
}

/** Cita um nome para uso em SQL (`"A""B"`). Valores nunca passam por aqui. */
export function quoteOracleIdentifier(name: unknown): string {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('identificador Oracle inválido: valor vazio');
  }
  return `"${name.replace(/"/g, '""')}"`;
}

// ---------------------------------------------------------------------------
// formatação de argumentos (extraído de main.ts para não duplicar B7)
// ---------------------------------------------------------------------------
export type ArgumentRow = Record<string, unknown>;

/** Tipo de argumento como aparece na assinatura. ALL_ARGUMENTS usa
    `PL/SQL RECORD`/`PL/SQL TABLE` e separa owner/type_name/type_subname; o
    formato abaixo preserva `%ROWTYPE`, tipos locais do package e SYS_REFCURSOR. */
export function packageArgumentType(row: ArgumentRow, schema: string): string {
  const dataType = String(row.DATA_TYPE ?? '').trim().toUpperCase();
  const plsType = String(row.PLS_TYPE ?? '').trim().toUpperCase();
  const typeOwner = String(row.TYPE_OWNER ?? '').trim().toUpperCase();
  const typeName = String(row.TYPE_NAME ?? '').trim();
  const typeSubname = String(row.TYPE_SUBNAME ?? '').trim();

  let base = plsType || dataType || 'UNKNOWN';
  if (typeSubname) {
    base = typeSubname;
  } else if (typeName) {
    if (dataType === 'PL/SQL RECORD') {
      // Sem TYPE_SUBNAME, o dicionário está descrevendo `tabela%ROWTYPE`;
      // TYPE_NAME é a tabela/view, não um tipo de package.
      const rowType = typeOwner && typeOwner !== schema && typeOwner !== 'PUBLIC'
        ? `${typeOwner}.${typeName}`
        : typeName;
      base = `${rowType}%ROWTYPE`;
    } else if (typeOwner && typeOwner !== schema && typeOwner !== 'PUBLIC') {
      base = `${typeOwner}.${typeName}`;
    } else {
      base = typeName;
    }
  } else if (dataType === 'REF CURSOR') {
    // O dicionário não expõe o nome do ref cursor; SYS_REFCURSOR é o caso
    // comum e é o que o OctoBase exibe para parâmetros OUT.
    base = 'SYS_REFCURSOR';
  }

  const charLength = Number(row.CHAR_LENGTH) || 0;
  const precision = row.DATA_PRECISION == null ? null : Number(row.DATA_PRECISION);
  const scale = row.DATA_SCALE == null ? null : Number(row.DATA_SCALE);

  if (/^(VARCHAR2|NVARCHAR2|CHAR|NCHAR|RAW)$/.test(base) && charLength > 0) {
    base = `${base}(${charLength})`;
  } else if (base === 'NUMBER' && precision != null && precision > 0) {
    base = scale != null && scale !== 0 ? `${base}(${precision},${scale})` : `${base}(${precision})`;
  } else if (base.startsWith('TIMESTAMP') && precision != null && precision > 0) {
    base = `${base}(${precision})`;
  }

  return base;
}

export function packageMode(value: unknown): string {
  const mode = String(value ?? 'IN').trim().toUpperCase();
  if (!mode) return 'IN';
  // ALL_ARGUMENTS usa IN/OUT; a sintaxe PL/SQL usa IN OUT.
  return mode === 'IN/OUT' ? 'IN OUT' : mode;
}

// ---------------------------------------------------------------------------
// runtime_info (B2) — record serializado em OUT binds planos
// ---------------------------------------------------------------------------
export type ProgramInfo = {
  namespace: number | null;
  name: string | null;
  owner: string | null;
  dblink: string | null;
  line: number | null;
  libunittype: number | null;
  entrypoint: string | null;
};

export type RunInfo = {
  line: number | null;
  terminated: number | null;
  breakpoint: number | null;
  stackDepth: number | null;
  interpreterDepth: number | null;
  reason: number | null;
  oer: number | null;
  program: ProgramInfo;
};

export type RunInfoStatus = RunInfo & {
  ret: number | null;
  retName: string | null;
  reasonName: string | null;
  sqlcode: number | null;
};

/** Identidade de unidade para operações do Probe (B3). */
export type ProgramRef = {
  namespace: number;
  name: string;
  owner: string;
  dblink?: string | null;
};

export type BreakpointSpec = ProgramRef & {
  line: number;
};

/** Linha de `SHOW_BREAKPOINTS` (breakpoint_table). */
export type BreakpointInfo = {
  index: number;
  owner: string | null;
  name: string | null;
  line: number | null;
  status: number | null;
  statusName: string | null;
  dblink: string | null;
};

export type OutBind = {
  dir?: number;
  type?: number;
  maxSize?: number;
  val?: unknown;
};

export type BindMap = Record<string, OutBind>;

function numeric(v: unknown): number | null {
  return v == null ? null : Number(v);
}

function text(v: unknown): string | null {
  return v == null ? null : String(v);
}

export function runInfoOutBinds(): BindMap {
  return {
    out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_line: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_terminated: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_breakpoint: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_stackdepth: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_interp: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_reason: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_oer: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_p_ns: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_p_name: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 128 },
    out_p_owner: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 128 },
    out_p_dblink: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 128 },
    out_p_line: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_p_libunit: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    out_p_entry: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 512 },
  };
}

export function runInfoOutAssignments(): string {
  return `
  :out_ret := l_ret;
  :out_line := l_ri.line#;
  :out_terminated := l_ri.terminated;
  :out_breakpoint := l_ri.breakpoint;
  :out_stackdepth := l_ri.stackdepth;
  :out_interp := l_ri.interpreterdepth;
  :out_reason := l_ri.reason;
  :out_oer := l_ri.oer;
  :out_p_ns := l_ri.program.namespace;
  :out_p_name := l_ri.program.name;
  :out_p_owner := l_ri.program.owner;
  :out_p_dblink := l_ri.program.dblink;
  :out_p_line := l_ri.program.line#;
  :out_p_libunit := l_ri.program.libunittype;
  :out_p_entry := l_ri.program.entrypointname;
`;
}

export function runInfoInBinds(runInfo: RunInfo | null | undefined): BindMap {
  const program = runInfo?.program ?? ({} as Partial<ProgramInfo>);
  const str = (val: unknown): OutBind => ({
    val: val ?? null,
    type: oracledb.STRING,
    maxSize: 512,
  });
  return {
    in_line: { val: runInfo?.line ?? null, type: oracledb.NUMBER },
    in_terminated: { val: runInfo?.terminated ?? null, type: oracledb.NUMBER },
    in_breakpoint: { val: runInfo?.breakpoint ?? null, type: oracledb.NUMBER },
    in_stackdepth: { val: runInfo?.stackDepth ?? null, type: oracledb.NUMBER },
    in_interp: { val: runInfo?.interpreterDepth ?? null, type: oracledb.NUMBER },
    in_reason: { val: runInfo?.reason ?? null, type: oracledb.NUMBER },
    in_oer: { val: runInfo?.oer ?? null, type: oracledb.NUMBER },
    in_p_ns: { val: program.namespace ?? null, type: oracledb.NUMBER },
    in_p_name: str(program.name),
    in_p_owner: str(program.owner),
    in_p_dblink: str(program.dblink),
    in_p_line: { val: program.line ?? null, type: oracledb.NUMBER },
    in_p_libunit: { val: program.libunittype ?? null, type: oracledb.NUMBER },
    in_p_entry: str(program.entrypoint),
  };
}

export function runInfoInAssignments(): string {
  return `
  l_ri.line# := :in_line;
  l_ri.terminated := :in_terminated;
  l_ri.breakpoint := :in_breakpoint;
  l_ri.stackdepth := :in_stackdepth;
  l_ri.interpreterdepth := :in_interp;
  l_ri.reason := :in_reason;
  l_ri.oer := :in_oer;
  l_ri.program.namespace := :in_p_ns;
  l_ri.program.name := :in_p_name;
  l_ri.program.owner := :in_p_owner;
  l_ri.program.dblink := :in_p_dblink;
  l_ri.program.line# := :in_p_line;
  l_ri.program.libunittype := :in_p_libunit;
  l_ri.program.entrypointname := :in_p_entry;
`;
}

export function runInfoFromOut(out: Record<string, unknown>): RunInfoStatus {
  const ret = numeric(out.out_ret);
  const reason = numeric(out.out_reason);
  const oer = numeric(out.out_oer);
  return {
    ret,
    retName: errorName(ret),
    line: numeric(out.out_line),
    terminated: numeric(out.out_terminated),
    breakpoint: numeric(out.out_breakpoint),
    stackDepth: numeric(out.out_stackdepth),
    interpreterDepth: numeric(out.out_interp),
    reason,
    reasonName: reasonName(reason),
    oer,
    sqlcode: sqlcodeForOer(oer),
    program: {
      namespace: numeric(out.out_p_ns),
      name: text(out.out_p_name),
      owner: text(out.out_p_owner),
      dblink: text(out.out_p_dblink),
      line: numeric(out.out_p_line),
      libunittype: numeric(out.out_p_libunit),
      entrypoint: text(out.out_p_entry),
    },
  };
}
