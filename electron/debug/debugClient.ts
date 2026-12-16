/* Cliente DBMS_DEBUG puro (PRD-002, FR-1). Não importa Electron: recebe uma
   conexão estrutural `{ execute(sql, binds) }`, o que permite testar com fake e
   reutilizar tanto a sessão alvo quanto a supervisora.

   Fonte de comportamento: spec §6.5 (B1–B7) e POC do PRD-001 (histórico,
   aposentado no bloco M; cobertura viva em scripts/debug-smoke.mjs). Chamadas de ciclo de vida executam no alvo; as
   demais, na supervisora — a escolha da conexão é do chamador.

   Erros do driver são propagados. Retornos de SYNCHRONIZE/CONTINUE (`ret !== 0`)
   NÃO lançam: o chamador decide entre pausa, timeout e fim de execução. */

import oracledb from 'oracledb';
import {
  DEBUG_INFO_DEFAULT,
  breakpointStatusName,
  errorName,
  runInfoFromOut,
  runInfoInAssignments,
  runInfoInBinds,
  runInfoOutAssignments,
  runInfoOutBinds,
  type BreakpointInfo,
  type BreakpointSpec,
  type ProgramRef,
  type RunInfo,
  type RunInfoStatus,
} from './shared';

export type DebugConnection = {
  execute(sql: string, binds?: Record<string, unknown>): Promise<unknown>;
};

export type DebugStop = {
  ret: number | null;
  retName: string | null;
  reasonName: string | null;
  sqlcode: number | null;
  runInfo: RunInfoStatus;
};

export type DebugVersion = {
  major: number | null;
  minor: number | null;
  version: string;
};

export type DebugStatus = {
  ret: number | null;
  retName: string | null;
};

export type DebugOerStatus = DebugStatus & { oer: number };

export type BreakpointResult = DebugStatus & {
  breakpoint: number | null;
  namespace: number;
  name: string;
  owner: string;
  dblink: string | null;
  line: number;
};

export type ShowBreakpointsResult = {
  count: number;
  listing: string;
  breakpoints: BreakpointInfo[];
};

export type DebugValue = {
  name: string;
  frame: number;
  format: string | null;
  ret: number | null;
  retName: string | null;
  value: string | null;
  length: number | null;
};

export type DebugLineMap = DebugStatus & {
  maxline: number | null;
  numberOfEntryPoints: number | null;
  linemap: Buffer | null;
};

export type DebugExecuteResult = {
  errm: string | null;
  count: number | null;
  listing: string | null;
};

function outBindsOf(result: unknown): Record<string, unknown> {
  const out = (result as { outBinds?: Record<string, unknown> | null } | null)?.outBinds;
  return out ?? {};
}

function numBind(val: unknown) {
  return { val, type: oracledb.NUMBER };
}

function toStop(out: Record<string, unknown>): DebugStop {
  const runInfo = runInfoFromOut(out);
  return {
    ret: runInfo.ret,
    retName: runInfo.retName,
    reasonName: runInfo.reasonName,
    sqlcode: runInfo.sqlcode,
    runInfo,
  };
}

function numeric(v: unknown): number | null {
  return v == null ? null : Number(v);
}

function statusOf(out: Record<string, unknown>): DebugStatus {
  const ret = numeric(out.out_ret);
  return { ret, retName: errorName(ret) };
}

export class DebugClient {
  constructor(private readonly conn: DebugConnection) {}

  // -------------------------------------------------------------------------
  // ciclo de vida (B1) — alvo para INITIALIZE/DEBUG_ON/OFF, supervisora para
  // ATTACH_SESSION/DETACH_SESSION
  // -------------------------------------------------------------------------
  async probeVersion(): Promise<DebugVersion> {
    const r = await this.conn.execute(
      `declare
         l_major binary_integer;
         l_minor binary_integer;
       begin
         sys.dbms_debug.probe_version(l_major, l_minor);
         :out_major := l_major;
         :out_minor := l_minor;
       end;`,
      {
        out_major: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_minor: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    const out = outBindsOf(r);
    const major = out.out_major == null ? null : Number(out.out_major);
    const minor = out.out_minor == null ? null : Number(out.out_minor);
    return { major, minor, version: `${major}.${minor}` };
  }

  /** Schema corrente da sessão alvo (referência do "Ignorar código externo",
      PRD-006/P3). Best-effort: qualquer falha devolve `null`. */
  async currentSchema(): Promise<string | null> {
    try {
      const r = (await this.conn.execute(
        `select sys_context('USERENV','CURRENT_SCHEMA') as schema from dual`,
      )) as { rows?: unknown[] } | null | undefined;
      const row = r?.rows?.[0];
      if (row == null) return null;
      const value = Array.isArray(row)
        ? row[0]
        : (row as Record<string, unknown>).SCHEMA ??
          (row as Record<string, unknown>).schema;
      const text = value == null ? '' : String(value).trim();
      return text || null;
    } catch {
      return null;
    }
  }

  async initialize(): Promise<string> {
    const r = await this.conn.execute(
      `declare
         l_id varchar2(32767);
       begin
         l_id := sys.dbms_debug.initialize();
         :out_id := l_id;
       end;`,
      { out_id: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 } },
    );
    const id = outBindsOf(r).out_id;
    if (id == null || String(id).length === 0) {
      throw new Error('INITIALIZE não retornou debug_session_id');
    }
    return String(id);
  }

  async attach(debugSessionId: string): Promise<void> {
    if (typeof debugSessionId !== 'string' || debugSessionId.length === 0) {
      throw new Error('debug_session_id obrigatório para ATTACH_SESSION');
    }
    await this.conn.execute(`begin sys.dbms_debug.attach_session(:id, 0); end;`, {
      id: debugSessionId,
    });
  }

  async detach(): Promise<void> {
    await this.conn.execute(`begin sys.dbms_debug.detach_session(); end;`);
  }

  async debugOn(): Promise<void> {
    await this.conn.execute(`begin sys.dbms_debug.debug_on(true, false); end;`);
  }

  async debugOff(): Promise<void> {
    await this.conn.execute(`begin sys.dbms_debug.debug_off(); end;`);
  }

  async setTimeoutBehaviour(behaviour: number): Promise<void> {
    await this.conn.execute(
      `begin sys.dbms_debug.set_timeout_behaviour(:behaviour); end;`,
      { behaviour: numBind(behaviour) },
    );
  }

  async setTimeout(seconds: number): Promise<number | null> {
    const r = await this.conn.execute(
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.set_timeout(:seconds);
         :out_ret := l_ret;
       end;`,
      {
        seconds: numBind(seconds),
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    const ret = outBindsOf(r).out_ret;
    return ret == null ? null : Number(ret);
  }

  // -------------------------------------------------------------------------
  // SYNCHRONIZE / CONTINUE (B2) — supervisora
  // -------------------------------------------------------------------------
  async synchronize(infoRequested: number = DEBUG_INFO_DEFAULT): Promise<DebugStop> {
    const r = await this.conn.execute(
      `declare
         l_ri  sys.dbms_debug.runtime_info;
         l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.synchronize(l_ri, :info_requested);
         ${runInfoOutAssignments()}
       end;`,
      { info_requested: numBind(infoRequested), ...runInfoOutBinds() },
    );
    return toStop(outBindsOf(r));
  }

  async continue(
    runInfo: RunInfo | null | undefined,
    breakflags = 0,
    infoRequested: number = DEBUG_INFO_DEFAULT,
  ): Promise<DebugStop> {
    if (!runInfo) {
      throw new Error('run_info obrigatório para CONTINUE (nunca CONTINUE(0))');
    }
    const r = await this.conn.execute(
      `declare
         l_ri  sys.dbms_debug.runtime_info;
         l_ret binary_integer;
       begin
         ${runInfoInAssignments()}
         l_ret := sys.dbms_debug.continue(l_ri, :breakflags, :info_requested);
         ${runInfoOutAssignments()}
       end;`,
      {
        ...runInfoInBinds(runInfo),
        breakflags: numBind(breakflags),
        info_requested: numBind(infoRequested),
        ...runInfoOutBinds(),
      },
    );
    return toStop(outBindsOf(r));
  }

  // -------------------------------------------------------------------------
  // breakpoints (B3) — supervisora
  // -------------------------------------------------------------------------
  async setBreakpoint(spec: BreakpointSpec): Promise<BreakpointResult> {
    const r = await this.conn.execute(
      `declare
         l_prog sys.dbms_debug.program_info;
         l_bp   binary_integer;
         l_ret  binary_integer;
       begin
         l_prog.namespace := :ns;
         l_prog.name := :name;
         l_prog.owner := :owner;
         l_prog.dblink := :dblink;
         l_ret := sys.dbms_debug.set_breakpoint(l_prog, :line, l_bp, :fuzzy, :iterations);
         :out_bp := l_bp;
         :out_ret := l_ret;
       end;`,
      {
        ns: spec.namespace,
        name: spec.name,
        owner: spec.owner,
        dblink: spec.dblink ?? null,
        line: spec.line,
        fuzzy: 0,
        iterations: 0,
        out_bp: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    const out = outBindsOf(r);
    return {
      ...statusOf(out),
      breakpoint: numeric(out.out_bp),
      namespace: spec.namespace,
      name: spec.name,
      owner: spec.owner,
      dblink: spec.dblink ?? null,
      line: spec.line,
    };
  }

  async deleteBreakpoint(breakpoint: number): Promise<DebugStatus & { breakpoint: number }> {
    const r = await this.conn.execute(
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.delete_breakpoint(:bp);
         :out_ret := l_ret;
       end;`,
      {
        bp: breakpoint,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    return { ...statusOf(outBindsOf(r)), breakpoint };
  }

  /** OER breakpoint: o próprio número do erro é a identidade; não há
      breakpoint# nem enable/disable (PRD-006/P2). */
  async setOerBreakpoint(oer: number): Promise<DebugOerStatus> {
    const r = await this.conn.execute(
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.set_oer_breakpoint(:oer);
         :out_ret := l_ret;
       end;`,
      {
        oer,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    return { ...statusOf(outBindsOf(r)), oer };
  }

  async deleteOerBreakpoint(oer: number): Promise<DebugOerStatus> {
    const r = await this.conn.execute(
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.delete_oer_breakpoint(:oer);
         :out_ret := l_ret;
       end;`,
      {
        oer,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    return { ...statusOf(outBindsOf(r)), oer };
  }

  async enableBreakpoint(breakpoint: number): Promise<DebugStatus & { breakpoint: number }> {
    const r = await this.conn.execute(
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.enable_breakpoint(:bp);
         :out_ret := l_ret;
       end;`,
      {
        bp: breakpoint,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    return { ...statusOf(outBindsOf(r)), breakpoint };
  }

  async disableBreakpoint(breakpoint: number): Promise<DebugStatus & { breakpoint: number }> {
    const r = await this.conn.execute(
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.disable_breakpoint(:bp);
         :out_ret := l_ret;
       end;`,
      {
        bp: breakpoint,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    return { ...statusOf(outBindsOf(r)), breakpoint };
  }

  async showBreakpoints(): Promise<ShowBreakpointsResult> {
    const r = await this.conn.execute(
      `declare
         l_bt  sys.dbms_debug.breakpoint_table;
         l_out varchar2(32767) := '';
       begin
         sys.dbms_debug.show_breakpoints(l_bt);
         :out_count := l_bt.count;
         for i in 1 .. l_bt.count loop
           l_out := l_out || i || '|' || l_bt(i).owner || '|' || l_bt(i).name
                    || '|' || l_bt(i).line# || '|' || l_bt(i).status
                    || '|' || nvl(l_bt(i).dblink, '') || chr(10);
         end loop;
         :out_listing := l_out;
       end;`,
      {
        out_count: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_listing: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 },
      },
    );
    const out = outBindsOf(r);
    const listing = out.out_listing == null ? '' : String(out.out_listing);
    const breakpoints: BreakpointInfo[] = listing
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [index, owner, name, lineNo, status, dblink] = line.split('|');
        const statusNo = numeric(status);
        return {
          index: Number(index),
          owner: owner || null,
          name: name || null,
          line: numeric(lineNo),
          status: statusNo,
          statusName: breakpointStatusName(statusNo),
          dblink: dblink || null,
        };
      });
    return { count: numeric(out.out_count) ?? 0, listing, breakpoints };
  }

  // -------------------------------------------------------------------------
  // inspeção — supervisora
  // -------------------------------------------------------------------------
  async getValue(
    name: string,
    frame = 0,
    format: string | null = null,
  ): Promise<DebugValue> {
    const r = await this.conn.execute(
      `declare
         l_val varchar2(32767);
         l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.get_value(:name, :frame, l_val, :format);
         :out_val := l_val;
         :out_ret := l_ret;
       end;`,
      {
        name,
        frame,
        format: { val: format, type: oracledb.STRING, maxSize: 128 },
        out_val: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 },
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    const out = outBindsOf(r);
    const value = out.out_val == null ? null : String(out.out_val);
    return {
      name,
      frame,
      format,
      ...statusOf(out),
      value,
      length: value == null ? null : value.length,
    };
  }

  /** Tabela de frames (validada no POC): owner/name/line/lib/namespace/entry.
      Versões antigas do Probe podem não expor `namespace`; nesse caso cai para
      o formato de 6 campos. */
  async printBacktraceTable(): Promise<string | null> {
    const run = (withNamespace: boolean) =>
      this.conn.execute(
        `declare
           l_bt  sys.dbms_debug.backtrace_table;
           l_out varchar2(32767) := '';
         begin
           sys.dbms_debug.print_backtrace(l_bt);
           for i in 1 .. l_bt.count loop
             l_out := l_out || i || '|' || l_bt(i).owner || '|' || l_bt(i).name
                      || '|' || l_bt(i).line# || '|' || l_bt(i).libunittype
                      ${withNamespace ? "|| '|' || l_bt(i).namespace" : ''}
                      || '|' || nvl(l_bt(i).entrypointname, '') || chr(10);
           end loop;
           :out_listing := l_out;
         end;`,
        {
          out_listing: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 },
        },
      );
    let r: any;
    try {
      r = await run(true);
    } catch {
      r = await run(false);
    }
    const listing = outBindsOf(r).out_listing;
    return listing == null ? null : String(listing);
  }

  async printBacktrace(): Promise<string | null> {
    const r = await this.conn.execute(
      `declare
         l_listing varchar2(32767);
       begin
         sys.dbms_debug.print_backtrace(l_listing);
         :out_listing := l_listing;
       end;`,
      {
        out_listing: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 },
      },
    );
    const listing = outBindsOf(r).out_listing;
    return listing == null ? null : String(listing);
  }

  async getRuntimeInfo(infoRequested: number = DEBUG_INFO_DEFAULT): Promise<DebugStop> {
    const r = await this.conn.execute(
      `declare
         l_ri  sys.dbms_debug.runtime_info;
         l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.get_runtime_info(:info_requested, l_ri);
         ${runInfoOutAssignments()}
       end;`,
      { info_requested: numBind(infoRequested), ...runInfoOutBinds() },
    );
    return toStop(outBindsOf(r));
  }

  // -------------------------------------------------------------------------
  // primitivas gated (GET_LINE_MAP/EXECUTE) — não usadas no v1
  // -------------------------------------------------------------------------
  async getLineMap(program: Pick<ProgramRef, 'namespace' | 'name' | 'owner'>): Promise<DebugLineMap> {
    const r = await this.conn.execute(
      `declare
         l_prog sys.dbms_debug.program_info;
         l_maxline binary_integer;
         l_n binary_integer;
         l_map raw(32767);
         l_ret binary_integer;
       begin
         l_prog.namespace := :ns;
         l_prog.name := :name;
         l_prog.owner := :owner;
         l_ret := sys.dbms_debug.get_line_map(l_prog, l_maxline, l_n, l_map);
         :out_maxline := l_maxline;
         :out_n := l_n;
         :out_map := l_map;
         :out_ret := l_ret;
       end;`,
      {
        ns: program.namespace,
        name: program.name,
        owner: program.owner,
        out_maxline: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_n: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_map: { dir: oracledb.BIND_OUT, type: oracledb.BUFFER, maxSize: 32767 },
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    const out = outBindsOf(r);
    const raw = out.out_map;
    return {
      ...statusOf(out),
      maxline: numeric(out.out_maxline),
      numberOfEntryPoints: numeric(out.out_n),
      linemap: raw == null ? null : Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array),
    };
  }

  async execute(
    what: string,
    frame = -1,
    bindResults = 0,
  ): Promise<DebugExecuteResult> {
    const r = await this.conn.execute(
      `declare
         l_res sys.dbms_debug_vc2coll := sys.dbms_debug_vc2coll();
         l_err varchar2(4000);
         l_out varchar2(32767) := '';
       begin
         sys.dbms_debug.execute(:what, :frame, :bind_results, l_res, l_err);
         :out_err := l_err;
         :out_count := l_res.count;
         if l_res.count > 0 then
           for i in 1 .. l_res.count loop
             l_out := l_out || '[' || i || ']' || l_res(i) || chr(10);
           end loop;
         end if;
         :out_listing := l_out;
       end;`,
      {
        what,
        frame,
        bind_results: bindResults,
        out_err: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 4000 },
        out_count: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_listing: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 },
      },
    );
    const out = outBindsOf(r);
    return {
      errm: out.out_err == null ? null : String(out.out_err),
      count: numeric(out.out_count),
      listing: out.out_listing == null ? null : String(out.out_listing),
    };
  }
}
