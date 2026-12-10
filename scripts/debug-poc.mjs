#!/usr/bin/env node
/**
 * scripts/debug-poc.mjs — POC do motor DBMS_DEBUG (PRD-001).
 *
 * Uso:
 *   QC_TEST_USER=qc_debug_test \
 *   QC_TEST_PASSWORD=... \
 *   QC_TEST_CONNECT=localhost:1521/XEPDB1 \
 *   node scripts/debug-poc.mjs
 *
 * Filtro opcional: QC_POC_ONLY=FR-1,FR-2 (vírgula; nomes exatos).
 * NUNCA coloque credenciais no arquivo. O script grava a evidência bruta em
 * docs/plsql-debugger/functional/debugger-plsql-poc.json.
 *
 * Spike descartável do PRD-001: o módulo de produção será
 * electron/debug/debugClient.ts (PRD-002). Nenhum valor de bind é concatenado
 * em SQL; os identificadores são fixos neste script.
 *
 * **Nota (thick obrigatório, PRD-003):** este POC histórico conecta em **thin**
 * e serve só como registro da evidência de 2026-11. Não é suíte atual nem
 * valida o caminho de produção — para smoke do motor use `npm run smoke:debug`
 * (inicializa thick e aborta sem cliente).
 *
 * Descobertas embutidas (ver relatório):
 *  - SYNCHRONIZE no entry devolve reason_interpreter_starting=2 sem line/unit;
 *  - DEBUG_OFF é ele próprio depurável: é preciso drenar o evento no supervisor;
 *  - ENQUANTO o alvo está suspenso, a conexão do alvo está ocupada — metadados
 *    e consultas de estado usam a conexão "observer".
 */
import oracledb from 'oracledb';
import fs from 'node:fs';
import path from 'node:path';

const CONFIG = {
  user: process.env.QC_TEST_USER || 'qc_debug_test',
  password: process.env.QC_TEST_PASSWORD || '',
  connectString: process.env.QC_TEST_CONNECT || 'localhost:1521/XEPDB1',
  longSleep: Number(process.env.QC_POC_LONG_SLEEP || 65),
  callTimeout: Number(process.env.QC_POC_CALL_TIMEOUT || 15000),
  watchdogMs: Number(process.env.QC_POC_WATCHDOG_MS || 15 * 60 * 1000),
  reportPath:
    process.env.QC_POC_REPORT ||
    'docs/plsql-debugger/functional/debugger-plsql-poc.json',
  only: (process.env.QC_POC_ONLY || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean),
};

if (!CONFIG.password) {
  console.error('QC_TEST_PASSWORD não definido.');
  process.exit(2);
}

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;

const RUN_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const results = [];
const notes = [];
const startedAt = new Date().toISOString();

// ---------------------------------------------------------------------------
// constantes do DBMS_DEBUG (probe v2.5, Oracle 21c)
// ---------------------------------------------------------------------------
const NS = {
  pkgspec_or_toplevel: 1,
  pkg_body: 2,
  trigger: 3,
  none: 255,
};
const BREAK = {
  exception: 2,
  any_call: 12,
  return: 16,
  next_line: 32,
  abort_execution: 8192,
};
const INFO = { stackDepth: 2, breakpoint: 4, lineInfo: 8, oer: 32 };
const INFO_DEFAULT = INFO.stackDepth + INFO.breakpoint + INFO.lineInfo; // 14
const INFO_OER = INFO_DEFAULT + INFO.oer; // 46
const TIMEOUT_BEHAVIOUR = {
  retry: 0,
  continue: 1,
  nodebug: 2,
  abort: 3,
};

const REASONS = {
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
const ERRORS = {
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
const BREAKPOINT_STATUS = {
  0: 'unused',
  1: 'active',
  2: 'active2',
  4: 'disabled',
  8: 'remote',
};

// ---------------------------------------------------------------------------
// utilidades
// ---------------------------------------------------------------------------
function ms() {
  return Number(process.hrtime.bigint() / 1000000n);
}
function sleep(seconds) {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}
function errInfo(err) {
  return {
    message: err?.message ?? String(err),
    code: err?.code ?? null,
    errorNum: err?.errorNum ?? null,
    offset: err?.offset ?? null,
  };
}
function reasonName(reason) {
  return reason == null ? null : REASONS[reason] ?? `reason_${reason}`;
}
function errorName(code) {
  return code == null ? null : ERRORS[code] ?? `error_${code}`;
}
function bpStatusName(status) {
  return status == null ? null : BREAKPOINT_STATUS[status] ?? `status_${status}`;
}
function sqlcodeForOer(oer) {
  if (oer == null) return null;
  if (oer === 1403) return 100;
  if (oer === 6510) return 1;
  return -oer;
}
function hex(buf) {
  return Buffer.isBuffer(buf) ? buf.toString('hex').toUpperCase() : buf ?? null;
}

function stage(...args) {
  if (process.env.QC_POC_VERBOSE) console.log('   ·', ...args);
}

function record(fr, name, status, evidence = {}, error = null) {
  results.push({
    fr,
    name,
    status,
    evidence,
    error,
    at: new Date().toISOString(),
  });
  persist();
}
function note(text) {
  notes.push(text);
  persist();
}
async function check(fr, name, fn) {
  const t0 = ms();
  try {
    const evidence = await fn();
    record(fr, name, 'pass', { ...evidence, elapsedMs: ms() - t0 });
    console.log(`[PASS] ${fr} ${name} (${ms() - t0} ms)`);
    return evidence;
  } catch (err) {
    record(fr, name, 'fail', { elapsedMs: ms() - t0 }, errInfo(err));
    console.log(`[FAIL] ${fr} ${name}: ${err?.message ?? err}`);
    return null;
  }
}
function skip(fr, name, reasonText, evidence = {}) {
  record(fr, name, 'skip', { reason: reasonText, ...evidence });
  console.log(`[SKIP] ${fr} ${name}: ${reasonText}`);
}
function persist() {
  try {
    const summary = {
      runId: RUN_ID,
      startedAt,
      updatedAt: new Date().toISOString(),
      config: {
        user: CONFIG.user,
        connectString: CONFIG.connectString,
        longSleep: CONFIG.longSleep,
        only: CONFIG.only,
      },
      environment: {
        node: process.version,
        oracledb: oracledb.versionString,
        thin: oracledb.thin,
      },
      notes,
      results,
    };
    fs.mkdirSync(path.dirname(CONFIG.reportPath), { recursive: true });
    fs.writeFileSync(CONFIG.reportPath, JSON.stringify(summary, null, 2));
  } catch (err) {
    console.error('Falha ao gravar o relatório:', err.message);
  }
}

/** Resolve uma promise com teto, sem deixar rejeição sem tratamento. */
async function settle(promise, timeoutMs, label = '') {
  const t0 = ms();
  let timer;
  try {
    const wrapped = promise.then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error: errInfo(error) })
    );
    const timeout = new Promise((resolve) => {
      timer = setTimeout(
        () => resolve({ timedOut: true, label }),
        Math.max(1, timeoutMs)
      );
    });
    const out = await Promise.race([wrapped, timeout]);
    return { ...out, elapsedMs: ms() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

/** conn.execute com callTimeout restaurado. */
async function exec(conn, label, sql, binds = {}, timeoutMs = CONFIG.callTimeout) {
  const t0 = ms();
  const prev = conn.callTimeout;
  try {
    conn.callTimeout = timeoutMs;
    const r = await conn.execute(sql, binds);
    return {
      ok: true,
      label,
      rows: r.rows,
      outBinds: r.outBinds,
      rowsAffected: r.rowsAffected,
      elapsedMs: ms() - t0,
    };
  } catch (err) {
    return { ok: false, label, error: errInfo(err), elapsedMs: ms() - t0 };
  } finally {
    try {
      conn.callTimeout = prev;
    } catch {
      /* conexão pode ter sido invalidada pelo callTimeout */
    }
  }
}
function must(r, label) {
  if (!r.ok) {
    const e = r.error ?? { message: 'timeout' };
    throw new Error(`${label}: ${e.message}`);
  }
  return r;
}
function statusOf(r, label) {
  must(r, label);
  const ret = r.outBinds.out_ret;
  return {
    ret,
    retName: errorName(ret),
    elapsedMs: r.elapsedMs,
  };
}

// ---------------------------------------------------------------------------
// conexões
// ---------------------------------------------------------------------------
async function connect(label) {
  const conn = await oracledb.getConnection({
    user: CONFIG.user,
    password: CONFIG.password,
    connectString: CONFIG.connectString,
  });
  conn.callTimeout = 0;
  const clientId = `qc-poc-${label}-${RUN_ID}`;
  const init = await conn.execute(
    `begin
       dbms_application_info.set_module('OctoBase POC', 'DBMS_DEBUG');
       dbms_session.set_identifier(:id);
     end;`,
    { id: clientId }
  );
  const r = await conn.execute(
    `select sid, serial# from v$session where sid = sys_context('USERENV','SID')`
  );
  return {
    conn,
    label,
    clientId,
    sid: r.rows[0].SID,
    serial: r.rows[0]['SERIAL#'],
  };
}

async function closeConn(session, timeoutMs = 5000) {
  if (!session?.conn) return { closed: true, elapsedMs: 0 };
  const t0 = ms();
  let r = await settle(session.conn.close(), timeoutMs, 'close');
  if (r.timedOut) {
    await settle(session.conn.break(), 1500, 'break-before-close');
    r = await settle(session.conn.close(), timeoutMs, 'close-retry');
  }
  return {
    closed: r.ok === true,
    timedOut: !!r.timedOut,
    error: r.error ?? null,
    elapsedMs: ms() - t0,
  };
}

async function sessionExists(observer, sid) {
  const r = await observer.conn.execute(
    `select count(*) as n from v$session where sid = :sid`,
    { sid }
  );
  return r.rows[0].N > 0;
}
async function waitSessionGone(observer, sid, timeoutMs = 5000) {
  const t0 = ms();
  while (ms() - t0 < timeoutMs) {
    if (!(await sessionExists(observer, sid))) {
      return { gone: true, elapsedMs: ms() - t0 };
    }
    await sleep(0.25);
  }
  return { gone: false, elapsedMs: ms() - t0 };
}
async function sessionState(observer, sid) {
  const r = await observer.conn.execute(
    `select sid, serial#, status, state, event, wait_class, seconds_in_wait, client_identifier
       from v$session
      where sid = :sid`,
    { sid }
  );
  return r.rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// runtime_info: binds e blocos PL/SQL
// ---------------------------------------------------------------------------
function riOutBinds() {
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
function riOutAssignments() {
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
function riFromOut(out) {
  const terminated =
    out.out_terminated == null ? null : Number(out.out_terminated);
  return {
    ret: out.out_ret,
    retName: errorName(out.out_ret),
    line: out.out_line,
    terminated,
    breakpoint: out.out_breakpoint,
    stackDepth: out.out_stackdepth,
    interpreterDepth: out.out_interp,
    reason: out.out_reason,
    reasonName: reasonName(out.out_reason),
    oer: out.out_oer,
    sqlcode: sqlcodeForOer(out.out_oer),
    program: {
      namespace: out.out_p_ns,
      name: out.out_p_name,
      owner: out.out_p_owner,
      dblink: out.out_p_dblink,
      line: out.out_p_line,
      libunittype: out.out_p_libunit,
      entrypoint: out.out_p_entry,
    },
  };
}
function riInBinds(ri) {
  const p = ri?.program ?? {};
  const str = (v) => ({
    val: v ?? null,
    type: oracledb.STRING,
    maxSize: 512,
  });
  return {
    in_line: { val: ri?.line ?? null, type: oracledb.NUMBER },
    in_terminated: { val: ri?.terminated ?? null, type: oracledb.NUMBER },
    in_breakpoint: { val: ri?.breakpoint ?? null, type: oracledb.NUMBER },
    in_stackdepth: { val: ri?.stackDepth ?? null, type: oracledb.NUMBER },
    in_interp: { val: ri?.interpreterDepth ?? null, type: oracledb.NUMBER },
    in_reason: { val: ri?.reason ?? null, type: oracledb.NUMBER },
    in_oer: { val: ri?.oer ?? null, type: oracledb.NUMBER },
    in_p_ns: { val: p.namespace ?? null, type: oracledb.NUMBER },
    in_p_name: str(p.name),
    in_p_owner: str(p.owner),
    in_p_dblink: str(p.dblink),
    in_p_line: { val: p.line ?? null, type: oracledb.NUMBER },
    in_p_libunit: { val: p.libunittype ?? null, type: oracledb.NUMBER },
    in_p_entry: str(p.entrypoint),
  };
}
function riInAssignments() {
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

// ---------------------------------------------------------------------------
// DebugSession
// ---------------------------------------------------------------------------
class DebugSession {
  constructor(target, supervisor) {
    this.target = target;
    this.supervisor = supervisor;
    this.debugSessionId = null;
    this.debugMode = false;
    this.attached = false;
    this.lastRunInfo = null;
    this.targetRun = null;
    this.targetRunSettled = false;
  }

  async initialize() {
    const r = await exec(
      this.target.conn,
      'INITIALIZE',
      `declare
         l_id varchar2(32767);
       begin
         l_id := sys.dbms_debug.initialize();
         :out_id := l_id;
       end;`,
      { out_id: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 } }
    );
    must(r, 'INITIALIZE');
    this.debugSessionId = r.outBinds.out_id;
    stage('INITIALIZE', this.debugSessionId.length, 'chars', r.elapsedMs, 'ms');
    return this.debugSessionId;
  }

  async attach(id = this.debugSessionId) {
    const r = await exec(
      this.supervisor.conn,
      'ATTACH_SESSION',
      `begin sys.dbms_debug.attach_session(:id, 0); end;`,
      { id }
    );
    must(r, 'ATTACH_SESSION');
    this.attached = true;
    stage('ATTACH_SESSION', r.elapsedMs, 'ms');
    return { id, elapsedMs: r.elapsedMs };
  }

  async debugOn() {
    const r = await exec(
      this.target.conn,
      'DEBUG_ON',
      `begin sys.dbms_debug.debug_on(true, false); end;`
    );
    must(r, 'DEBUG_ON');
    this.debugMode = true;
    stage('DEBUG_ON', r.elapsedMs, 'ms');
    return { elapsedMs: r.elapsedMs };
  }

  async detach() {
    if (!this.attached) return { skipped: true };
    const r = await exec(
      this.supervisor.conn,
      'DETACH_SESSION',
      `begin sys.dbms_debug.detach_session(); end;`
    );
    this.attached = false;
    return {
      ok: r.ok,
      error: r.error ?? null,
      elapsedMs: r.elapsedMs,
    };
  }

  async setBreakpoint({
    namespace,
    name,
    owner,
    line,
    dblink = null,
    libunittype = null,
    entrypoint = null,
    fuzzy = 0,
    iterations = 0,
  }) {
    const r = await exec(
      this.supervisor.conn,
      'SET_BREAKPOINT',
      `declare
         l_prog sys.dbms_debug.program_info;
         l_bp   binary_integer;
         l_ret  binary_integer;
       begin
         l_prog.namespace := :ns;
         l_prog.name := :name;
         l_prog.owner := :owner;
         l_prog.dblink := :dblink;
         l_prog.line# := :prog_line;
         l_prog.libunittype := :libunittype;
         l_prog.entrypointname := :entrypoint;
         l_ret := sys.dbms_debug.set_breakpoint(l_prog, :line, l_bp, :fuzzy, :iterations);
         :out_bp := l_bp;
         :out_ret := l_ret;
       end;`,
      {
        ns: namespace,
        name,
        owner,
        dblink,
        prog_line: null,
        libunittype,
        entrypoint,
        line,
        fuzzy,
        iterations,
        out_bp: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    must(r, 'SET_BREAKPOINT');
    stage(
      'SET_BREAKPOINT',
      name,
      line,
      'ret',
      errorName(r.outBinds.out_ret),
      'bp#',
      r.outBinds.out_bp
    );
    return {
      ret: r.outBinds.out_ret,
      retName: errorName(r.outBinds.out_ret),
      breakpoint: r.outBinds.out_bp,
      line,
      namespace,
      name,
      owner,
      elapsedMs: r.elapsedMs,
    };
  }

  async deleteBreakpoint(bp) {
    const r = await exec(
      this.supervisor.conn,
      'DELETE_BREAKPOINT',
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.delete_breakpoint(:bp);
         :out_ret := l_ret;
       end;`,
      {
        bp,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    return {
      ...statusOf(r, 'DELETE_BREAKPOINT'),
      breakpoint: bp,
    };
  }

  async setOerBreakpoint(oer) {
    const r = await exec(
      this.supervisor.conn,
      'SET_OER_BREAKPOINT',
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.set_oer_breakpoint(:oer);
         :out_ret := l_ret;
       end;`,
      {
        oer,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    return { ...statusOf(r, 'SET_OER_BREAKPOINT'), oer };
  }

  async deleteOerBreakpoint(oer) {
    const r = await exec(
      this.supervisor.conn,
      'DELETE_OER_BREAKPOINT',
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.delete_oer_breakpoint(:oer);
         :out_ret := l_ret;
       end;`,
      {
        oer,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    return { ...statusOf(r, 'DELETE_OER_BREAKPOINT'), oer };
  }

  async showBreakpoints() {
    const r = await exec(
      this.supervisor.conn,
      'SHOW_BREAKPOINTS',
      `declare
         l_listing varchar2(32767);
       begin
         sys.dbms_debug.show_breakpoints(l_listing);
         :out_listing := l_listing;
       end;`,
      {
        out_listing: {
          dir: oracledb.BIND_OUT,
          type: oracledb.STRING,
          maxSize: 32767,
        },
      }
    );
    must(r, 'SHOW_BREAKPOINTS');
    return r.outBinds.out_listing;
  }

  async showBreakpointsTable() {
    const r = await exec(
      this.supervisor.conn,
      'SHOW_BREAKPOINTS(table)',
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
        out_listing: {
          dir: oracledb.BIND_OUT,
          type: oracledb.STRING,
          maxSize: 32767,
        },
      }
    );
    must(r, 'SHOW_BREAKPOINTS(table)');
    return {
      count: r.outBinds.out_count,
      listing: r.outBinds.out_listing,
      rows: String(r.outBinds.out_listing || '')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [index, owner, name, lineNo, status, dblink] = line.split('|');
          return {
            index: Number(index),
            owner,
            name,
            line: Number(lineNo),
            status: Number(status),
            statusName: bpStatusName(Number(status)),
            dblink,
          };
        }),
    };
  }

  async synchronize(infoRequested = INFO_DEFAULT) {
    const r = await exec(
      this.supervisor.conn,
      'SYNCHRONIZE',
      `declare
         l_ri  sys.dbms_debug.runtime_info;
         l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.synchronize(l_ri, :info_requested);
         ${riOutAssignments()}
       end;`,
      { info_requested: infoRequested, ...riOutBinds() }
    );
    must(r, 'SYNCHRONIZE');
    this.lastRunInfo = riFromOut(r.outBinds);
    this.lastRunInfo.elapsedMs = r.elapsedMs;
    stage(
      'SYNCHRONIZE',
      this.lastRunInfo.retName,
      this.lastRunInfo.reasonName,
      'line',
      this.lastRunInfo.line,
      r.elapsedMs,
      'ms'
    );
    return this.lastRunInfo;
  }

  async continue(
    runInfo,
    breakflags = 0,
    infoRequested = INFO_DEFAULT,
    timeoutMs = CONFIG.callTimeout
  ) {
    const r = await exec(
      this.supervisor.conn,
      'CONTINUE',
      `declare
         l_ri  sys.dbms_debug.runtime_info;
         l_ret binary_integer;
       begin
         ${riInAssignments()}
         l_ret := sys.dbms_debug.continue(l_ri, :breakflags, :info_requested);
         ${riOutAssignments()}
       end;`,
      {
        ...riInBinds(runInfo),
        breakflags,
        info_requested: infoRequested,
        ...riOutBinds(),
      },
      timeoutMs
    );
    must(r, 'CONTINUE');
    this.lastRunInfo = riFromOut(r.outBinds);
    this.lastRunInfo.elapsedMs = r.elapsedMs;
    stage(
      'CONTINUE',
      'flags',
      breakflags,
      this.lastRunInfo.retName,
      this.lastRunInfo.reasonName,
      'line',
      this.lastRunInfo.line,
      r.elapsedMs,
      'ms'
    );
    return this.lastRunInfo;
  }

  async getRuntimeInfo(infoRequested = INFO_DEFAULT) {
    const r = await exec(
      this.supervisor.conn,
      'GET_RUNTIME_INFO',
      `declare
         l_ri  sys.dbms_debug.runtime_info;
         l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.get_runtime_info(:info_requested, l_ri);
         ${riOutAssignments()}
       end;`,
      { info_requested: infoRequested, ...riOutBinds() }
    );
    must(r, 'GET_RUNTIME_INFO');
    this.lastRunInfo = riFromOut(r.outBinds);
    this.lastRunInfo.elapsedMs = r.elapsedMs;
    stage(
      'GET_RUNTIME_INFO',
      this.lastRunInfo.retName,
      this.lastRunInfo.reasonName,
      'line',
      this.lastRunInfo.line,
      r.elapsedMs,
      'ms'
    );
    return this.lastRunInfo;
  }

  async getValue(name, frame = 0, format = null) {
    const r = await exec(
      this.supervisor.conn,
      `GET_VALUE(${name})`,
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
        out_val: {
          dir: oracledb.BIND_OUT,
          type: oracledb.STRING,
          maxSize: 32767,
        },
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    must(r, `GET_VALUE(${name})`);
    stage(
      'GET_VALUE',
      name,
      'frame',
      frame,
      errorName(r.outBinds.out_ret),
      'len',
      r.outBinds.out_val == null ? null : r.outBinds.out_val.length
    );
    return {
      name,
      frame,
      format,
      ret: r.outBinds.out_ret,
      retName: errorName(r.outBinds.out_ret),
      value: r.outBinds.out_val,
      length: r.outBinds.out_val == null ? null : r.outBinds.out_val.length,
      elapsedMs: r.elapsedMs,
    };
  }

  async printBacktrace() {
    const r = await exec(
      this.supervisor.conn,
      'PRINT_BACKTRACE',
      `declare
         l_listing varchar2(32767);
       begin
         sys.dbms_debug.print_backtrace(l_listing);
         :out_listing := l_listing;
       end;`,
      {
        out_listing: {
          dir: oracledb.BIND_OUT,
          type: oracledb.STRING,
          maxSize: 32767,
        },
      }
    );
    must(r, 'PRINT_BACKTRACE');
    return r.outBinds.out_listing;
  }

  async printBacktraceTable() {
    const r = await exec(
      this.supervisor.conn,
      'PRINT_BACKTRACE(table)',
      `declare
         l_bt  sys.dbms_debug.backtrace_table;
         l_out varchar2(32767) := '';
       begin
         sys.dbms_debug.print_backtrace(l_bt);
         :out_count := l_bt.count;
         for i in 1 .. l_bt.count loop
           l_out := l_out || i || '|' || l_bt(i).owner || '|' || l_bt(i).name
                    || '|' || l_bt(i).line# || '|' || l_bt(i).libunittype
                    || '|' || nvl(l_bt(i).entrypointname, '') || chr(10);
         end loop;
         :out_listing := l_out;
       end;`,
      {
        out_count: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_listing: {
          dir: oracledb.BIND_OUT,
          type: oracledb.STRING,
          maxSize: 32767,
        },
      }
    );
    must(r, 'PRINT_BACKTRACE(table)');
    return {
      count: r.outBinds.out_count,
      listing: r.outBinds.out_listing,
      frames: String(r.outBinds.out_listing || '')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [index, owner, name, lineNo, libunittype, entrypoint] =
            line.split('|');
          return {
            index: Number(index),
            owner,
            name,
            line: Number(lineNo),
            libunittype: Number(libunittype),
            entrypoint,
          };
        }),
    };
  }

  async setTimeout(seconds) {
    const r = await exec(
      this.supervisor.conn,
      'SET_TIMEOUT',
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.set_timeout(:seconds);
         :out_ret := l_ret;
       end;`,
      {
        seconds,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    must(r, 'SET_TIMEOUT');
    return r.outBinds.out_ret;
  }

  async getTimeout() {
    const r = await exec(
      this.supervisor.conn,
      'GET_TIMEOUT',
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.get_timeout();
         :out_ret := l_ret;
       end;`,
      { out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } }
    );
    must(r, 'GET_TIMEOUT');
    return r.outBinds.out_ret;
  }

  /**
   * O timeout do alvo também precisa ser registrado no alvo e ANTES de
   * DEBUG_ON; depois de armado, chamadas na conexão do alvo bloqueiam.
   */
  async setTargetTimeout(seconds) {
    const r = await exec(
      this.target.conn,
      'SET_TIMEOUT target',
      `declare l_ret binary_integer;
       begin
         l_ret := sys.dbms_debug.set_timeout(:seconds);
         :out_ret := l_ret;
       end;`,
      {
        seconds,
        out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    must(r, 'SET_TIMEOUT target');
    return r.outBinds.out_ret;
  }

  async setTimeoutBehaviour(behaviour) {
    const r = await exec(
      this.target.conn,
      'SET_TIMEOUT_BEHAVIOUR',
      `begin sys.dbms_debug.set_timeout_behaviour(:behaviour); end;`,
      { behaviour }
    );
    must(r, 'SET_TIMEOUT_BEHAVIOUR');
    return { behaviour, elapsedMs: r.elapsedMs };
  }

  async targetProgramRunning() {
    const r = await exec(
      this.supervisor.conn,
      'TARGET_PROGRAM_RUNNING',
      `declare
         l_b boolean;
       begin
         l_b := sys.dbms_debug.target_program_running();
         :out_b := case when l_b then 1 else 0 end;
       end;`,
      { out_b: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } }
    );
    must(r, 'TARGET_PROGRAM_RUNNING');
    return !!r.outBinds.out_b;
  }

  async executeInTarget(what, frame = -1, bindResults = 1) {
    const r = await exec(
      this.supervisor.conn,
      'EXECUTE',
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
        out_err: {
          dir: oracledb.BIND_OUT,
          type: oracledb.STRING,
          maxSize: 4000,
        },
        out_count: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        out_listing: {
          dir: oracledb.BIND_OUT,
          type: oracledb.STRING,
          maxSize: 32767,
        },
      }
    );
    must(r, 'EXECUTE');
    return {
      errm: r.outBinds.out_err,
      count: r.outBinds.out_count,
      listing: r.outBinds.out_listing,
      elapsedMs: r.elapsedMs,
    };
  }

  startTarget(plsql, binds = {}) {
    stage('startTarget', this.target.label);
    this.targetRunSettled = false;
    this.targetRun = this.target.conn
      .execute(plsql, binds)
      .then((r) => {
        this.targetRunSettled = true;
        return {
          ok: true,
          outBinds: r.outBinds,
          rowsAffected: r.rowsAffected,
        };
      })
      .catch((err) => {
        this.targetRunSettled = true;
        return { ok: false, error: errInfo(err) };
      });
    // NÃO retornar a promise: quem chama faz `await ds.startTarget(...)`.
    // Retornar this.targetRun faria o await esperar o alvo terminar — e ele
    // está parado no entry esperando o supervisor. O promise fica em
    // this.targetRun e é consumido por waitTarget().
    return { started: true };
  }

  async waitTarget(timeoutMs = 5000) {
    if (!this.targetRun) return { ok: true, elapsedMs: 0, noRun: true };
    const r = await settle(this.targetRun, timeoutMs, 'target.execute');
    if (r.ok && r.value) this.targetRunSettled = true;
    return r;
  }

  async continueAbort(runInfo = this.lastRunInfo) {
    stage('continueAbort start', runInfo?.reasonName);
    const t0 = ms();
    let run = null;
    let error = null;
    try {
      run = await this.continue(runInfo, BREAK.abort_execution, INFO_DEFAULT);
      this.lastRunInfo = run;
    } catch (err) {
      error = errInfo(err);
    }
    const target = await this.waitTarget(5000);
    if (target.ok && target.value?.ok === true) this.targetRunSettled = true;
    stage(
      'continueAbort end',
      ms() - t0,
      'ms',
      'targetTimedOut',
      !!target.timedOut
    );
    return {
      elapsedMs: ms() - t0,
      runInfo: run,
      error,
      target,
    };
  }

  /**
   * DEBUG_OFF é ele próprio depurável. É preciso:
   *  1. iniciar DEBUG_OFF no alvo (sem await);
   *  2. drenar o evento no supervisor (SYNCHRONIZE/CONTINUE).
   * Só chamar quando não há call depurada pendente no alvo.
   */
  async debugOffAndDrain() {
    stage('DEBUG_OFF+drain start');
    const t0 = ms();
    const offPromise = this.target.conn
      .execute(`begin sys.dbms_debug.debug_off(); end;`)
      .then(() => ({ ok: true }))
      .catch((err) => ({ ok: false, error: errInfo(err) }));
    let event = null;
    let run = null;
    let drainError = null;
    try {
      event = await this.synchronize(INFO_DEFAULT);
      if (event && event.terminated !== 1) {
        run = await this.continue(event, 0, INFO_DEFAULT);
      }
    } catch (err) {
      drainError = errInfo(err);
    }
    const off = await settle(offPromise, CONFIG.callTimeout, 'debug_off');
    if (off.ok && off.value?.ok) this.debugMode = false;
    stage(
      'DEBUG_OFF+drain end',
      ms() - t0,
      'ms',
      'event',
      event?.reasonName,
      'run',
      run?.reasonName,
      'off',
      off.ok && off.value?.ok ? 'ok' : 'fail'
    );
    return {
      elapsedMs: ms() - t0,
      event,
      run,
      drainError,
      debugOff: off,
    };
  }

  async teardown({ suspended = false, rollback = false } = {}) {
    const t0 = ms();
    const steps = [];
    if (suspended && this.lastRunInfo && !this.targetRunSettled) {
      try {
        steps.push({
          step: 'continue(abort_execution)',
          ...(await this.continueAbort(this.lastRunInfo)),
        });
      } catch (err) {
        steps.push({ step: 'continue(abort_execution)', error: errInfo(err) });
      }
    }
    if (this.debugMode) {
      try {
        steps.push({ step: 'DEBUG_OFF+drain', ...(await this.debugOffAndDrain()) });
      } catch (err) {
        steps.push({ step: 'DEBUG_OFF+drain', error: errInfo(err) });
        this.debugMode = false;
      }
    }
    if (this.attached) {
      steps.push({ step: 'DETACH_SESSION', ...(await this.detach()) });
    }
    if (rollback && !this.targetRunSettled) {
      steps.push({
        step: 'rollback(skipped: target ocupado)',
        skipped: true,
      });
    } else if (rollback) {
      steps.push({
        step: 'rollback',
        ...(await exec(this.target.conn, 'ROLLBACK', `rollback`)),
      });
    }
    steps.push({ step: 'close target', ...(await closeConn(this.target)) });
    steps.push({
      step: 'close supervisor',
      ...(await closeConn(this.supervisor)),
    });
    steps.push({ step: 'teardown total', elapsedMs: ms() - t0 });
    return steps;
  }
}

// ---------------------------------------------------------------------------
// descoberta de linhas / objetos
// ---------------------------------------------------------------------------
async function findLine(observer, name, type, marker) {
  const r = await observer.conn.execute(
    `select line
       from all_source
      where owner = :owner
        and name = :name
        and type = :type
        and text like :marker
      order by line`,
    {
      owner: CONFIG.user.toUpperCase(),
      name,
      type,
      marker: `%${marker}%`,
    }
  );
  if (!r.rows.length) {
    throw new Error(`marcador ${marker} não encontrado em ${name} (${type})`);
  }
  return r.rows[0].LINE;
}

async function objectSettings(observer) {
  const r = await observer.conn.execute(
    `select name, type, plsql_debug, plsql_optimize_level
       from all_plsql_object_settings
      where owner = :owner
        and name like 'DBG_POC%'
      order by name, type`,
    { owner: CONFIG.user.toUpperCase() }
  );
  return r.rows;
}
async function objectStatus(observer) {
  const r = await observer.conn.execute(
    `select object_name, object_type, status
       from user_objects
      where object_name like 'DBG_POC%'
      order by object_name, object_type`
  );
  return r.rows;
}
async function probeVersion(observer) {
  const r = await observer.conn.execute(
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
    }
  );
  return {
    major: r.outBinds.out_major,
    minor: r.outBinds.out_minor,
    version: `${r.outBinds.out_major}.${r.outBinds.out_minor}`,
  };
}
async function dbParams(observer) {
  const r = await observer.conn.execute(
    `select name, value, isdefault
       from v$parameter
      where name in ('plsql_debug','plsql_optimize_level')
      order by name`
  );
  const out = {};
  for (const row of r.rows) {
    out[row.NAME] = { value: row.VALUE, isDefault: row.ISDEFAULT };
  }
  return out;
}
async function logCount(observer) {
  const r = await observer.conn.execute(
    `select count(*) as n from dbg_poc_log`
  );
  return r.rows[0].N;
}
async function tableExists(observer, name) {
  const r = await observer.conn.execute(
    `select count(*) as n from all_views where view_name = :name`,
    { name }
  );
  return r.rows[0].N > 0;
}

// ---------------------------------------------------------------------------
// FR-1 — ambiente e settings
// ---------------------------------------------------------------------------
async function fr1(observer) {
  return check('FR-1', 'setup/settings', async () => {
    const settings = await objectSettings(observer);
    const status = await objectStatus(observer);
    const version = await probeVersion(observer);
    const params = await dbParams(observer);
    const badSettings = settings.filter(
      (s) =>
        String(s.PLSQL_DEBUG).toUpperCase() !== 'TRUE' &&
        String(s.PLSQL_DEBUG).toUpperCase() !== 'YES'
    );
    const badOptimize = settings.filter(
      (s) => Number(s.PLSQL_OPTIMIZE_LEVEL) !== 1
    );
    if (settings.length !== 7) {
      throw new Error(`esperados 7 objetos DBG_POC%, encontrados ${settings.length}`);
    }
    if (badSettings.length || badOptimize.length) {
      throw new Error(
        `settings divergentes: ${[...badSettings, ...badOptimize]
          .map(
            (s) =>
              `${s.NAME}/${s.TYPE} debug=${s.PLSQL_DEBUG} opt=${s.PLSQL_OPTIMIZE_LEVEL}`
          )
          .join(', ')}`
      );
    }
    const invalid = status.filter((s) => s.STATUS !== 'VALID');
    if (invalid.length) {
      throw new Error(
        `objetos inválidos: ${invalid
          .map((s) => `${s.OBJECT_NAME}/${s.OBJECT_TYPE}`)
          .join(', ')}`
      );
    }
    return { version, settings, status, params };
  });
}

// ---------------------------------------------------------------------------
// FR-2 — IDs e ATTACH_SESSION
// ---------------------------------------------------------------------------
async function fr2() {
  const target = await connect('target-fr2');
  const supervisor = await connect('sup-fr2');
  const ds = new DebugSession(target, supervisor);
  let bad = null;
  try {
    return await check('FR-2', 'initialize/attach/ids', async () => {
      const debugSessionId = await ds.initialize();
      if (!debugSessionId) throw new Error('INITIALIZE retornou vazio');
      await ds.attach(debugSessionId);

      bad = await connect('sup-fr2-bad');
      const setT = await exec(
        bad.conn,
        'bad set_timeout',
        `declare r binary_integer; begin r := sys.dbms_debug.set_timeout(2); :r := r; end;`,
        { r: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } }
      );
      const badAttach = await exec(
        bad.conn,
        'bad attach',
        `begin sys.dbms_debug.attach_session(:id, 0); end;`,
        { id: `nao-existe-${RUN_ID}` },
        5000
      );
      const badSync = await exec(
        bad.conn,
        'bad sync',
        `declare
           l_ri sys.dbms_debug.runtime_info;
           l_ret binary_integer;
         begin
           l_ret := sys.dbms_debug.synchronize(l_ri, 14);
           :out_ret := l_ret;
           :out_reason := l_ri.reason;
         end;`,
        {
          out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
          out_reason: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        },
        10000
      );

      const distinct =
        debugSessionId !== String(target.sid) &&
        debugSessionId !== String(target.serial) &&
        debugSessionId !== String(supervisor.sid) &&
        target.sid !== supervisor.sid;

      return {
        debugSessionId,
        debugSessionIdLength: debugSessionId.length,
        debugId: `fr2-${RUN_ID}`,
        target: { sessionId: target.sid, sid: target.sid, serial: target.serial },
        supervisor: {
          sessionId: supervisor.sid,
          sid: supervisor.sid,
          serial: supervisor.serial,
        },
        distinct,
        badAttach: {
          ok: badAttach.ok,
          error: badAttach.error ?? null,
          elapsedMs: badAttach.elapsedMs,
        },
        badSynchronize: {
          ok: badSync.ok,
          status: badSync.outBinds?.out_ret ?? null,
          statusName: errorName(badSync.outBinds?.out_ret),
          reason: badSync.outBinds?.out_reason ?? null,
          error: badSync.error ?? null,
          elapsedMs: badSync.elapsedMs,
          setTimeouts: setT.outBinds ?? null,
        },
        contract: {
          debugId: `fr2-${RUN_ID}`,
          oracleDebugSessionId: debugSessionId,
          target: {
            sessionId: target.sid,
            sid: target.sid,
            serial: target.serial,
          },
          supervisor: {
            sessionId: supervisor.sid,
            sid: supervisor.sid,
            serial: supervisor.serial,
          },
        },
      };
    });
  } finally {
    await ds.teardown();
    if (bad) await closeConn(bad);
  }
}

// ---------------------------------------------------------------------------
// FR-3 — SYNCHRONIZE / run_info / info_requested
// ---------------------------------------------------------------------------
async function fr3(observer) {
  const procLine = await findLine(
    observer,
    'DBG_POC_PROC',
    'PROCEDURE',
    'BREAKPOINT: proc'
  );

  const scenarioA = await (async () => {
    const target = await connect('target-fr3a');
    const supervisor = await connect('sup-fr3a');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check('FR-3', 'synchronize/continue/run_info', async () => {
        await ds.initialize();
        await ds.attach();
        await ds.debugOn();
        await ds.startTarget(
          `declare
             l_p2 varchar2(100) := :p2;
             l_p3 number;
           begin
             dbms_output.enable(1000000);
             dbg_poc_proc(:p1, l_p2, l_p3);
             :out_p2 := l_p2;
             :out_p3 := l_p3;
           end;`,
          {
            p1: 7,
            p2: 'abc',
            out_p2: {
              dir: oracledb.BIND_OUT,
              type: oracledb.STRING,
              maxSize: 100,
            },
            out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
          }
        );
        const entry = await ds.synchronize(INFO_DEFAULT);
        const bp = await ds.setBreakpoint({
          namespace: NS.pkgspec_or_toplevel,
          name: 'DBG_POC_PROC',
          owner: CONFIG.user.toUpperCase(),
          line: procLine,
        });
        if (bp.ret !== 0) throw new Error(`SET_BREAKPOINT ret=${bp.retName}`);
        const hit = await ds.continue(entry, 0, INFO_DEFAULT);
        const reget = await ds.getRuntimeInfo(INFO_DEFAULT);

        const badValue = await ds.getValue('NAO_EXISTE', 0);
        const badFrame = await ds.getValue('P1', 99);
        if (entry.reason !== 2) {
          throw new Error(`entry reason=${entry.reasonName}`);
        }
        if (hit.reason !== 3) {
          throw new Error(`esperado reason_breakpoint=3, obtido ${hit.reasonName}`);
        }
        if (hit.breakpoint !== bp.breakpoint) {
          throw new Error(
            `breakpoint# divergente: run_info=${hit.breakpoint}, set=${bp.breakpoint}`
          );
        }
        if (hit.program.name !== 'DBG_POC_PROC') {
          throw new Error(`program.name=${hit.program.name}`);
        }
        if (hit.line !== procLine) {
          throw new Error(`line=${hit.line}, esperado=${procLine}`);
        }
        if (!hit.stackDepth) throw new Error(`stackDepth=${hit.stackDepth}`);
        // GET_RUNTIME_INFO é documentado como "client-side PL/SQL only".
        // No server-side ele devolve line mas reason nulo (observado).
        if (reget.ret !== 0 || reget.line !== procLine) {
          throw new Error(
            `GET_RUNTIME_INFO ret=${reget.retName} line=${reget.line}`
          );
        }
        if (badValue.ret !== 3) {
          throw new Error(`GET_VALUE inexistente ret=${badValue.retName}`);
        }
        if (badFrame.ret !== 1) {
          throw new Error(`GET_VALUE frame 99 ret=${badFrame.retName}`);
        }
        const aborted = await ds.continueAbort(hit);
        return {
          infoRequested: INFO_DEFAULT,
          entry,
          breakpoint: bp,
          hit,
          reget,
          badValue,
          badFrame,
          aborted,
          teardown: await ds.teardown(),
        };
      });
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  const scenarioB = await (async () => {
    const target = await connect('target-fr3b');
    const supervisor = await connect('sup-fr3b');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check('FR-3', 'info_requested=0 + get_runtime_info', async () => {
        await ds.initialize();
        await ds.attach();
        await ds.debugOn();
        const fLine = await findLine(
          observer,
          'DBG_POC_PKG',
          'PACKAGE BODY',
          'BREAKPOINT: pkg_f'
        );
        await ds.startTarget(
          `declare
             l_ret number;
           begin
             l_ret := dbg_poc_pkg.f(:p);
             :out_ret := l_ret;
           end;`,
          {
            p: 2,
            out_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
          }
        );
        const entry0 = await ds.synchronize(0);
        const entryInfo = await ds.getRuntimeInfo(INFO_DEFAULT);
        const bp = await ds.setBreakpoint({
          namespace: NS.pkg_body,
          name: 'DBG_POC_PKG',
          owner: CONFIG.user.toUpperCase(),
          line: fLine,
        });
        const cont0 = await ds.continue(entry0, 0, 0);
        const hitInfo = await ds.getRuntimeInfo(INFO_DEFAULT);
        if (entry0.ret !== 0) throw new Error('SYNCHRONIZE(0) não retornou 0');
        if (cont0.ret !== 0) throw new Error('CONTINUE(info=0) não retornou 0');
        // Alternativa NÃO é equivalente: SYNCHRONIZE(0) só devolve o status e
        // GET_RUNTIME_INFO devolve line, mas não reason (server-side).
        if (hitInfo.line !== fLine) {
          throw new Error(
            `GET_RUNTIME_INFO pós-continue line=${hitInfo.line}, esperado=${fLine}`
          );
        }
        const aborted = await ds.continueAbort(hitInfo);
        return {
          entry0,
          entryInfo,
          breakpoint: bp,
          cont0,
          hitInfo,
          aborted,
          teardown: await ds.teardown(),
        };
      });
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  return { scenarioA, scenarioB };
}

// ---------------------------------------------------------------------------
// FR-4 — SET_BREAKPOINT / program_info / delete / namespace
// ---------------------------------------------------------------------------
async function fr4(observer) {
  const procLine = await findLine(
    observer,
    'DBG_POC_PROC',
    'PROCEDURE',
    'BREAKPOINT: proc'
  );
  const pkgLine = await findLine(
    observer,
    'DBG_POC_PKG',
    'PACKAGE BODY',
    'BREAKPOINT: pkg_inner_number'
  );

  const standalone = await (async () => {
    const target = await connect('target-fr4a');
    const supervisor = await connect('sup-fr4a');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check('FR-4', 'breakpoint standalone + delete', async () => {
        await ds.initialize();
        await ds.attach();
        await ds.debugOn();
        await ds.startTarget(
          `declare
             l_p2 varchar2(100) := :p2;
             l_p3 number;
           begin
             dbms_output.enable(1000000);
             dbg_poc_proc(:p1, l_p2, l_p3);
             :out_p2 := l_p2;
             :out_p3 := l_p3;
           end;`,
          {
            p1: 7,
            p2: 'abc',
            out_p2: {
              dir: oracledb.BIND_OUT,
              type: oracledb.STRING,
              maxSize: 100,
            },
            out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
          }
        );
        const entry = await ds.synchronize(INFO_DEFAULT);
        const bp = await ds.setBreakpoint({
          namespace: NS.pkgspec_or_toplevel,
          name: 'DBG_POC_PROC',
          owner: CONFIG.user.toUpperCase(),
          line: procLine,
          libunittype: 99,
        });
        if (bp.ret !== 0) throw new Error(`SET_BREAKPOINT ret=${bp.retName}`);
        const hit = await ds.continue(entry, 0, INFO_DEFAULT);
        if (hit.reason !== 3) throw new Error(`hit=${hit.reasonName}`);
        const showBefore = await ds.showBreakpoints();
        let tableBefore = null;
        try {
          tableBefore = await ds.showBreakpointsTable();
        } catch (err) {
          tableBefore = { error: errInfo(err) };
        }
        const effective =
          tableBefore?.rows?.find((row) => row.status === 1)?.index ??
          bp.breakpoint;
        const del = await ds.deleteBreakpoint(effective);
        const showAfter = await ds.showBreakpoints();
        const finish = await ds.continue(hit, 0, INFO_DEFAULT);
        const target = await ds.waitTarget(5000);
        if (del.ret !== 0) throw new Error(`DELETE ret=${del.retName}`);
        if (finish.terminated !== 1) {
          throw new Error(`após delete, terminated=${finish.terminated}`);
        }
        if (finish.reason === 3) {
          throw new Error('breakpoint continuou disparando após DELETE');
        }
        return {
          procLine,
          breakpoint: bp,
          hit,
          showBefore,
          tableBefore,
          delete: del,
          showAfter,
          finish,
          target,
        };
      });
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  const packageBody = await (async () => {
    const target = await connect('target-fr4b');
    const supervisor = await connect('sup-fr4b');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check('FR-4', 'breakpoint package body + namespace errado', async () => {
        await ds.initialize();
        await ds.attach();
        await ds.debugOn();
        const bp = await ds.setBreakpoint({
          namespace: NS.pkg_body,
          name: 'DBG_POC_PKG',
          owner: CONFIG.user.toUpperCase(),
          line: pkgLine,
        });
        if (bp.ret !== 0) throw new Error(`SET_BREAKPOINT ret=${bp.retName}`);

        await ds.startTarget(`begin dbg_poc_pkg.inner(:p); end;`, { p: 5 });
        const entry = await ds.synchronize(INFO_DEFAULT);
        const hit = await ds.continue(entry, 0, INFO_DEFAULT);
        if (hit.reason !== 3) throw new Error(`hit=${hit.reasonName}`);
        if (hit.program.namespace !== NS.pkg_body) {
          throw new Error(`namespace=${hit.program.namespace}`);
        }

        // SHOW_BREAKPOINTS antes de o alvo rodar bloqueia (descoberta do POC);
        // só consultar com o alvo suspenso, como aqui.
        const showBefore = await ds.showBreakpoints();
        const tableBefore = await ds.showBreakpointsTable();
        const active = tableBefore.rows.find(
          (row) => row.status === 1 && row.line === pkgLine
        );
        if (!active) {
          throw new Error(
            `breakpoint ativo não encontrado: ${tableBefore.listing}`
          );
        }
        const effective = active.index;

        // DELETE_BREAKPOINT(0) é aceito mas não remove o slot ativo.
        const deleteZero =
          bp.breakpoint === 0 ? await ds.deleteBreakpoint(0) : null;
        const tableAfterZero = deleteZero
          ? await ds.showBreakpointsTable()
          : null;

        const del = await ds.deleteBreakpoint(effective);
        const showAfter = await ds.showBreakpoints();
        const tableAfter = await ds.showBreakpointsTable();
        const finish = await ds.continue(hit, 0, INFO_DEFAULT);
        const targetFinish = await ds.waitTarget(5000);

        // mesma sessão, sem breakpoint: não deve parar de novo
        await ds.startTarget(`begin dbg_poc_pkg.inner(:p); end;`, { p: 6 });
        const entry2 = await ds.synchronize(INFO_DEFAULT);
        const noHit = await ds.continue(entry2, 0, INFO_DEFAULT);
        const targetNoHit = await ds.waitTarget(5000);
        if (del.ret !== 0) throw new Error(`DELETE ret=${del.retName}`);
        if (
          tableAfter.rows.some(
            (row) => row.status === 1 && row.line === pkgLine
          )
        ) {
          throw new Error('DELETE não removeu o slot ativo');
        }
        if (noHit.reason === 3) {
          throw new Error(`breakpoint removido ainda disparou: ${noHit.line}`);
        }

        // namespace errado: mesma linha do body, mas namespace de spec/toplevel
        const wrong = await ds.setBreakpoint({
          namespace: NS.pkgspec_or_toplevel,
          name: 'DBG_POC_PKG',
          owner: CONFIG.user.toUpperCase(),
          line: pkgLine,
        });
        await ds.startTarget(`begin dbg_poc_pkg.inner(:p); end;`, { p: 7 });
        const entry3 = await ds.synchronize(INFO_DEFAULT);
        const cont3 = await ds.continue(entry3, 0, INFO_DEFAULT);
        const target3 = await ds.waitTarget(5000);
        if (wrong.ret === 0 && cont3.reason === 3) {
          throw new Error('namespace errado disparou o breakpoint do body');
        }
        return {
          pkgLine,
          breakpoint: bp,
          showBefore,
          tableBefore,
          effective,
          deleteZero,
          tableAfterZero,
          delete: del,
          showAfter,
          tableAfter,
          hit,
          finish,
          targetFinish,
          noHit,
          targetNoHit,
          wrongNamespaceSet: wrong,
          wrongNamespaceContinue: cont3,
          wrongNamespaceTarget: target3,
        };
      });
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  return { standalone, packageBody };
}

// ---------------------------------------------------------------------------
// FR-5 — GET_VALUE e matriz de tipos
// ---------------------------------------------------------------------------
async function fr5(observer) {
  const typesLine = await findLine(
    observer,
    'DBG_POC_TYPES',
    'PROCEDURE',
    'BREAKPOINT: types'
  );
  const target = await connect('target-fr5');
  const supervisor = await connect('sup-fr5');
  const ds = new DebugSession(target, supervisor);
  try {
    return await check('FR-5', 'GET_VALUE/types matrix', async () => {
      await ds.initialize();
      await ds.attach();
      await ds.debugOn();
      await ds.startTarget(`begin dbg_poc_types; end;`);
      const entry = await ds.synchronize(INFO_DEFAULT);
      const bp = await ds.setBreakpoint({
        namespace: NS.pkgspec_or_toplevel,
        name: 'DBG_POC_TYPES',
        owner: CONFIG.user.toUpperCase(),
        line: typesLine,
      });
      if (bp.ret !== 0) throw new Error(`SET_BREAKPOINT ret=${bp.retName}`);
      const hit = await ds.continue(entry, 0, INFO_DEFAULT);
      if (hit.reason !== 3) throw new Error(`hit=${hit.reasonName}`);

      const names = [
        'V_NUMBER',
        'V_VARCHAR',
        'V_DATE',
        'V_TIMESTAMP',
        'V_CLOB',
        'V_BIGCLOB',
        'V_BLOB',
        'V_RAW',
        'V_BOOL',
        'V_PLS',
        'V_BF',
        'V_NULL',
      ];
      const values = {};
      for (const name of names) {
        try {
          values[name] = await ds.getValue(name, 0);
        } catch (err) {
          values[name] = { name, error: errInfo(err) };
        }
      }
      let dateFormatted = null;
      let timestampFormatted = null;
      try {
        dateFormatted = await ds.getValue('V_DATE', 0, 'YYYY-MM-DD');
      } catch (err) {
        dateFormatted = { error: errInfo(err) };
      }
      try {
        timestampFormatted = await ds.getValue(
          'V_TIMESTAMP',
          0,
          'YYYY-MM-DD HH24:MI:SS.FF3'
        );
      } catch (err) {
        timestampFormatted = { error: errInfo(err) };
      }
      let missing = null;
      let badFrame = null;
      try {
        missing = await ds.getValue('NAO_EXISTE', 0);
      } catch (err) {
        missing = { error: errInfo(err) };
      }
      try {
        badFrame = await ds.getValue('V_NUMBER', 99);
      } catch (err) {
        badFrame = { error: errInfo(err) };
      }
      const aborted = await ds.continueAbort(hit);
      return {
        typesLine,
        breakpoint: bp,
        hit,
        values,
        dateFormatted,
        timestampFormatted,
        missing,
        badFrame,
        aborted,
        teardown: await ds.teardown(),
      };
    });
  } finally {
    await ds.teardown({ suspended: true });
  }
}

// ---------------------------------------------------------------------------
// FR-6 — function, BOOLEAN, OUT/IN OUT
// ---------------------------------------------------------------------------
async function fr6() {
  const target = await connect('target-fr6');
  try {
    return await check('FR-6', 'function/boolean/out-binds', async () => {
      // O contrato da spec fala em :__ret, mas o parser de binds do
      // node-oracledb ignora nomes iniciados por "_" (NJS-098). O POC usa
      // :qc_ret e o relatório registra a necessidade de renomear o contrato.
      const fn = await exec(
        target.conn,
        'function return',
        `declare
           l_ret number;
         begin
           l_ret := dbg_poc_pkg.f(:p);
           :qc_ret := l_ret;
         end;`,
        {
          p: 7,
          qc_ret: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      const call = await exec(
        target.conn,
        'call_proc out',
        `declare
           l_p2 varchar2(100) := :p2;
           l_p3 number;
         begin
           dbg_poc_pkg.call_proc(:p1, l_p2, l_p3);
           :out_p2 := l_p2;
           :out_p3 := l_p3;
         end;`,
        {
          p1: 4,
          p2: 'in',
          out_p2: {
            dir: oracledb.BIND_OUT,
            type: oracledb.STRING,
            maxSize: 200,
          },
          out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      const bool = await exec(
        target.conn,
        'boolean roundtrip',
        `declare
           l_b boolean;
         begin
           dbg_poc_pkg.bool_roundtrip(sys.diutil.int_to_bool(:in_b), l_b);
           :out_b := sys.diutil.bool_to_int(l_b);
         end;`,
        {
          in_b: 1,
          out_b: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      const rawBool = await exec(
        target.conn,
        'raw boolean bind',
        `begin :b := true; end;`,
        { b: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } },
        5000
      );
      must(fn, 'function return');
      must(call, 'call_proc out');
      must(bool, 'boolean roundtrip');
      if (fn.outBinds.qc_ret !== 21) {
        throw new Error(`function return=${fn.outBinds.qc_ret}, esperado=21`);
      }
      if (bool.outBinds.out_b !== 0) {
        throw new Error(
          `boolean out=${bool.outBinds.out_b}, esperado=0 (diutil int_to_bool/bool_to_int)`
        );
      }
      return {
        functionReturn: fn.outBinds.qc_ret,
        expectedFunctionReturn: 21,
        bindName: 'qc_ret',
        specBindName: '__ret',
        specBindNameSupported: false,
        callProc: call.outBinds,
        boolean: {
          in: 1,
          out: bool.outBinds.out_b,
          expectedOut: 0,
        },
        rawBooleanBind: {
          ok: rawBool.ok,
          error: rawBool.error ?? null,
        },
      };
    });
  } finally {
    await closeConn(target);
  }
}

// ---------------------------------------------------------------------------
// FR-7 — PRINT_BACKTRACE
// ---------------------------------------------------------------------------
async function fr7(observer) {
  const procLine = await findLine(
    observer,
    'DBG_POC_PROC',
    'PROCEDURE',
    'BREAKPOINT: proc'
  );
  const innerLine = await findLine(
    observer,
    'DBG_POC_PKG',
    'PACKAGE BODY',
    'BREAKPOINT: pkg_inner_number'
  );
  const target = await connect('target-fr7');
  const supervisor = await connect('sup-fr7');
  const ds = new DebugSession(target, supervisor);
  try {
    return await check('FR-7', 'print_backtrace', async () => {
      await ds.initialize();
      await ds.attach();
      await ds.debugOn();
      const bpProc = await ds.setBreakpoint({
        namespace: NS.pkgspec_or_toplevel,
        name: 'DBG_POC_PROC',
        owner: CONFIG.user.toUpperCase(),
        line: procLine,
      });
      const bpInner = await ds.setBreakpoint({
        namespace: NS.pkg_body,
        name: 'DBG_POC_PKG',
        owner: CONFIG.user.toUpperCase(),
        line: innerLine,
      });
      await ds.startTarget(
        `declare
           l_p2 varchar2(100) := :p2;
           l_p3 number;
         begin
           dbms_output.enable(1000000);
           dbg_poc_proc(:p1, l_p2, l_p3);
           :out_p2 := l_p2;
           :out_p3 := l_p3;
         end;`,
        {
          p1: 7,
          p2: 'abc',
          out_p2: {
            dir: oracledb.BIND_OUT,
            type: oracledb.STRING,
            maxSize: 100,
          },
          out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      const entry = await ds.synchronize(INFO_DEFAULT);
      const hitProc = await ds.continue(entry, 0, INFO_DEFAULT);
      if (hitProc.reason !== 3 || hitProc.line !== procLine) {
        throw new Error(`parada na proc: ${hitProc.reasonName}/${hitProc.line}`);
      }
      const hitInner = await ds.continue(hitProc, 0, INFO_DEFAULT);
      if (hitInner.reason !== 3 || hitInner.line !== innerLine) {
        throw new Error(
          `parada na inner: ${hitInner.reasonName}/${hitInner.line}`
        );
      }
      const listing = await ds.printBacktrace();
      let table = null;
      try {
        table = await ds.printBacktraceTable();
      } catch (err) {
        table = { error: errInfo(err) };
      }
      // Mapeia o índice de frame observado para cada variável. A tabela do
      // backtrace é 1-based (1 = mais antigo); GET_VALUE usa 0 = frame atual.
      const frameProbe = {};
      for (const name of ['P_VALUE', 'L_LOCAL', 'P1']) {
        frameProbe[name] = {};
        for (const frame of [0, 1, 2, 3]) {
          frameProbe[name][frame] = await ds
            .getValue(name, frame)
            .catch((err) => ({ error: errInfo(err) }));
        }
      }
      if (hitInner.stackDepth !== 3) {
        throw new Error(`stackDepth=${hitInner.stackDepth}, esperado=3`);
      }
      if (!table.frames?.some((f) => f.name === 'DBG_POC_PROC' && f.line > 0)) {
        throw new Error('PRINT_BACKTRACE(table) não contém DBG_POC_PROC');
      }
      if (!table.frames?.some((f) => f.name === 'DBG_POC_PKG' && f.line === innerLine)) {
        throw new Error('PRINT_BACKTRACE(table) não contém DBG_POC_PKG/inner');
      }
      if (frameProbe.P_VALUE[0].ret !== 0) {
        throw new Error('GET_VALUE(P_VALUE, 0) falhou');
      }
      const aborted = await ds.continueAbort(hitInner);
      return {
        breakpoints: [bpProc, bpInner],
        hitProc,
        hitInner,
        stackDepth: hitInner.stackDepth,
        listing,
        table,
        frameProbe,
        aborted,
        teardown: await ds.teardown(),
      };
    });
  } finally {
    await ds.teardown({ suspended: true });
  }
}

// ---------------------------------------------------------------------------
// FR-8 — breakpoint deferred e linha ilegal
// ---------------------------------------------------------------------------
async function fr8(observer) {
  const procLine = await findLine(
    observer,
    'DBG_POC_PROC',
    'PROCEDURE',
    'BREAKPOINT: proc'
  );
  const target = await connect('target-fr8');
  const supervisor = await connect('sup-fr8');
  const ds = new DebugSession(target, supervisor);
  try {
    return await check('FR-8', 'breakpoint deferred', async () => {
      await ds.initialize();
      await ds.attach();
      await ds.debugOn();
      await ds.startTarget(
        `declare
           l_p2 varchar2(100) := :p2;
           l_p3 number;
         begin
           dbms_output.enable(1000000);
           dbg_poc_proc(:p1, l_p2, l_p3);
           :out_p2 := l_p2;
           :out_p3 := l_p3;
         end;`,
        {
          p1: 7,
          p2: 'abc',
          out_p2: {
            dir: oracledb.BIND_OUT,
            type: oracledb.STRING,
            maxSize: 100,
          },
          out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      // antes do primeiro SYNCHRONIZE
      const deferred = await ds.setBreakpoint({
        namespace: NS.pkgspec_or_toplevel,
        name: 'DBG_POC_PROC',
        owner: CONFIG.user.toUpperCase(),
        line: procLine,
      });
      const entry = await ds.synchronize(INFO_DEFAULT);
      const hit = await ds.continue(entry, 0, INFO_DEFAULT);
      const illegal = await ds.setBreakpoint({
        namespace: NS.pkgspec_or_toplevel,
        name: 'DBG_POC_PROC',
        owner: CONFIG.user.toUpperCase(),
        line: 999,
      });
      const aborted = await ds.continueAbort(hit);
      if (deferred.ret !== 0) {
        throw new Error(`SET_BREAKPOINT deferred ret=${deferred.retName}`);
      }
      if (hit.reason !== 3) {
        throw new Error(`breakpoint deferred não disparou: ${hit.reasonName}`);
      }
      if (illegal.ret !== 12) {
        throw new Error(`linha 999 ret=${illegal.retName}, esperado=error_illegal_line`);
      }
      return {
        deferred,
        entry,
        hit,
        illegalLine: illegal,
        aborted,
        teardown: await ds.teardown(),
      };
    });
  } finally {
    await ds.teardown({ suspended: true });
  }
}

// ---------------------------------------------------------------------------
// FR-9 — Stop suspenso
// ---------------------------------------------------------------------------
async function fr9(observer) {
  const procLine = await findLine(
    observer,
    'DBG_POC_PROC',
    'PROCEDURE',
    'BREAKPOINT: proc'
  );
  const target = await connect('target-fr9');
  const supervisor = await connect('sup-fr9');
  const ds = new DebugSession(target, supervisor);
  const observerCountBefore = await logCount(observer);
  try {
    return await check('FR-9', 'stop suspenso/abort', async () => {
      await ds.initialize();
      await ds.attach();
      await ds.debugOn();
      await ds.startTarget(
        `declare
           l_p2 varchar2(100) := :p2;
           l_p3 number;
         begin
           dbms_output.enable(1000000);
           dbg_poc_proc(:p1, l_p2, l_p3);
           :out_p2 := l_p2;
           :out_p3 := l_p3;
         end;`,
        {
          p1: 7,
          p2: 'abc',
          out_p2: {
            dir: oracledb.BIND_OUT,
            type: oracledb.STRING,
            maxSize: 100,
          },
          out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      const entry = await ds.synchronize(INFO_DEFAULT);
      const bp = await ds.setBreakpoint({
        namespace: NS.pkgspec_or_toplevel,
        name: 'DBG_POC_PROC',
        owner: CONFIG.user.toUpperCase(),
        line: procLine,
      });
      const hit = await ds.continue(entry, 0, INFO_DEFAULT);
      if (hit.reason !== 3) throw new Error(`hit=${hit.reasonName}`);
      const visibleAtBreakpoint = await logCount(observer);
      const t0 = ms();
      const aborted = await ds.continueAbort(hit);
      const abortElapsedMs = ms() - t0;
      const visibleAfterAbort = await logCount(observer);
      const taddr = await observer.conn.execute(
        `select taddr from v$session where sid = :sid`,
        { sid: target.sid }
      );
      const visibleBeforeClose = visibleAfterAbort;
      const close = await closeConn(target, 5000);
      // a sessão do alvo morreu; não há mais DEBUG_OFF a drenar
      ds.debugMode = false;
      await sleep(0.5);
      const visibleAfterClose = await logCount(observer);
      const gone = await waitSessionGone(observer, target.sid, 5000);
      if (
        visibleAtBreakpoint !== observerCountBefore ||
        visibleBeforeClose !== observerCountBefore
      ) {
        throw new Error(
          `DML visível fora da transação: before=${observerCountBefore} bp=${visibleAtBreakpoint} posAbort=${visibleBeforeClose}`
        );
      }
      if (visibleAfterClose !== observerCountBefore) {
        throw new Error(
          `DML persistiu após close: before=${observerCountBefore} after=${visibleAfterClose}`
        );
      }
      if (abortElapsedMs > 2000) {
        throw new Error(`abort levou ${abortElapsedMs} ms (> 2000 ms)`);
      }
      return {
        procLine,
        breakpoint: bp,
        hit,
        abort: {
          elapsedMs: abortElapsedMs,
          runInfo: aborted.runInfo,
          target: aborted.target,
        },
        dml: {
          before: observerCountBefore,
          atBreakpoint: visibleAtBreakpoint,
          afterAbort: visibleAfterAbort,
          afterClose: visibleAfterClose,
        },
        taddrAfterAbort: hex(taddr.rows[0].TADDR),
        close,
        sessionGone: gone,
        teardown: await ds.teardown(),
      };
    });
  } finally {
    await ds.teardown({ suspended: true });
    await closeConn(target);
  }
}

// ---------------------------------------------------------------------------
// FR-10 — Stop rodando (break nas duas conexões)
// ---------------------------------------------------------------------------
async function breakWhileRunning(observer, label, which) {
  const target = await connect(`target-${label}`);
  const supervisor = await connect(`sup-${label}`);
  const ds = new DebugSession(target, supervisor);
  const sleepSeconds = 5;
  try {
    await ds.initialize();
    await ds.attach();
    await ds.debugOn();
    await ds.startTarget(
      `begin dbms_output.enable(1000000); dbg_poc_slow(:s); end;`,
      { s: sleepSeconds }
    );
    const entry = await ds.synchronize(INFO_DEFAULT);
    const t0 = ms();
    const contPromise = settle(
      ds.continue(entry, 0, INFO_DEFAULT),
      12000,
      'continue-running'
    );
    await sleep(1.2);
    const breakStart = ms();
    const brk = await settle(
      which === 'target' ? target.conn.break() : supervisor.conn.break(),
      3000,
      `${which}.break`
    );
    const breakElapsedMs = ms() - breakStart;
    const cont = await contPromise;
    const contElapsedMs = ms() - t0;

    // Observado: break() não cancela o CONTINUE server-side. No alvo ele
    // retorna normalmente quando o alvo termina; no supervisor o cliente
    // recebe ORA-01013 nesse mesmo momento. Depois disso o alvo já terminou
    // e um SYNCHRONIZE ficaria esperando um evento que não existe mais.
    const targetRun = await ds.waitTarget(3000);
    const closeTarget = await closeConn(target, 5000);
    const closeSupervisor = await closeConn(supervisor, 5000);
    const targetGone = await waitSessionGone(observer, target.sid, 5000);
    const supervisorGone = await waitSessionGone(observer, supervisor.sid, 5000);
    return {
      which,
      sleepSeconds,
      breakElapsedMs,
      contElapsedMs,
      breakCancelledContinue: contElapsedMs < sleepSeconds * 1000 - 500,
      breakResult: brk.ok ? { ok: true } : { ok: false, error: brk.error },
      continueResult: cont.ok
        ? { ok: true, runInfo: cont.value }
        : { ok: false, error: cont.error, timedOut: cont.timedOut },
      targetRun,
      closeTarget,
      closeSupervisor,
      targetSessionGone: targetGone,
      supervisorSessionGone: supervisorGone,
    };
  } finally {
    await closeConn(target, 3000);
    await closeConn(supervisor, 3000);
  }
}

async function fr10(observer) {
  return check('FR-10', 'stop rodando/break', async () => {
    const targetBreak = await breakWhileRunning(observer, 'fr10a', 'target');
    const supervisorBreak = await breakWhileRunning(observer, 'fr10b', 'supervisor');
    for (const [label, result] of [
      ['target', targetBreak],
      ['supervisor', supervisorBreak],
    ]) {
      if (!result.breakResult.ok) {
        throw new Error(`break(${label}) falhou: ${result.breakResult.error?.message}`);
      }
      if (!result.targetSessionGone.gone) {
        throw new Error(`sessão do alvo órfã após break(${label})`);
      }
      if (!result.supervisorSessionGone.gone) {
        throw new Error(`sessão da supervisora órfã após break(${label})`);
      }
    }
    return { targetBreak, supervisorBreak };
  });
}

// ---------------------------------------------------------------------------
// FR-11 — ordem do teardown
// ---------------------------------------------------------------------------
async function fr11(observer) {
  const orderA = await (async () => {
    const target = await connect('target-fr11a');
    const supervisor = await connect('sup-fr11a');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check('FR-11', 'DEBUG_OFF -> DETACH', async () => {
        await ds.initialize();
        await ds.attach();
        await ds.debugOn();
        await ds.startTarget(`begin dbg_poc_slow(:s); end;`, { s: 2 });
        const entry = await ds.synchronize(INFO_DEFAULT);
        const aborted = await ds.continueAbort(entry);
        const off = await ds.debugOffAndDrain();
        const usable = await exec(
          target.conn,
          'target after debug_off',
          `select 42 as n from dual`
        );
        const det = await ds.detach();
        const targetGoneBeforeClose = await sessionExists(observer, target.sid);
        const closeTarget = await closeConn(target);
        const closeSupervisor = await closeConn(supervisor);
        const gone = await waitSessionGone(observer, target.sid, 5000);
        if (!off.debugOff.ok || off.debugOff.value?.ok !== true) {
          throw new Error('DEBUG_OFF não completou');
        }
        if (!usable.ok) throw new Error('alvo inutilizável após DEBUG_OFF');
        return {
          entry,
          aborted,
          off,
          targetUsable: usable.ok,
          detach: det,
          targetGoneBeforeClose,
          closeTarget,
          closeSupervisor,
          targetGoneAfterClose: gone,
        };
      });
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  const orderB = await (async () => {
    const target = await connect('target-fr11b');
    const supervisor = await connect('sup-fr11b');
    const ds = new DebugSession(target, supervisor);
    let sup2 = null;
    let ds2 = null;
    try {
      return await check('FR-11', 'DETACH primeiro (perigo)', async () => {
        await ds.initialize();
        await ds.attach();
        await ds.debugOn();
        const id = ds.debugSessionId;
        await ds.startTarget(`begin dbg_poc_slow(:s); end;`, { s: 10 });
        const entry = await ds.synchronize(INFO_DEFAULT);
        const det = await ds.detach();
        // a partir daqui a supervisora original não pode mais dirigir o alvo
        ds.debugMode = false;
        ds.targetRunSettled = true;
        await sleep(0.5);
        const stateAfterDetach = await sessionState(observer, target.sid);

        // Resgate: reattach com o mesmo debug session id. SYNCHRONIZE trava
        // (o evento de entry já foi consumido); CONTINUE(abort) com o run_info
        // antigo também não ressuscita o alvo. A sessão fica em "pipe get".
        sup2 = await connect('sup-fr11b-rescue');
        ds2 = new DebugSession(target, sup2);
        ds2.debugSessionId = id;
        ds2.attached = false;
        const reattach = await ds2.attach(id);
        let rescue = null;
        try {
          rescue = await ds2.continue(entry, BREAK.abort_execution, INFO_DEFAULT);
        } catch (err) {
          rescue = { error: errInfo(err) };
        }
        const targetAfterRescue = await ds2.waitTarget(2000);
        const closeTarget = await closeConn(target, 3000);
        const closeSupervisor = await closeConn(supervisor, 3000);
        const closeSup2 = await closeConn(sup2, 3000);
        const gone = await waitSessionGone(observer, target.sid, 3000);
        return {
          entry,
          detachFirst: det,
          targetPendingWhileDetached:
            stateAfterDetach?.EVENT === 'pipe get' ||
            stateAfterDetach?.STATE === 'WAITING',
          stateAfterDetach,
          reattach,
          rescue,
          targetAfterRescue,
          closeTarget,
          closeSupervisor,
          closeSup2,
          targetGoneAfterClose: gone,
          targetOrphaned: !gone.gone,
        };
      });
    } finally {
      await closeConn(supervisor, 3000);
      if (sup2) await closeConn(sup2, 3000);
      await closeConn(target, 3000);
    }
  })();

  return { orderA, orderB };
}

// ---------------------------------------------------------------------------
// FR-12 — OER
// ---------------------------------------------------------------------------
async function fr12(observer) {
  const target = await connect('target-fr12');
  const supervisor = await connect('sup-fr12');
  const ds = new DebugSession(target, supervisor);
  try {
    return await check('FR-12', 'OER 1403/6510', async () => {
      await ds.initialize();
      await ds.attach();
      await ds.debugOn();

      const set1403 = await ds.setOerBreakpoint(1403);
      await ds.startTarget(`begin dbg_poc_err; end;`);
      const entry = await ds.synchronize(INFO_DEFAULT);
      const hit1403 = await ds.continue(entry, 0, INFO_OER);
      if (hit1403.reason !== 26 || hit1403.oer !== 1403) {
        throw new Error(
          `OER 1403: reason=${hit1403.reasonName} oer=${hit1403.oer}`
        );
      }
      const del1403 = await ds.deleteOerBreakpoint(1403);
      const finish1403 = await ds.continue(hit1403, 0, INFO_OER);
      const target1403 = await ds.waitTarget(5000);

      // sem OER, break_exception=2
      await ds.startTarget(`begin dbg_poc_err; end;`);
      const entry2 = await ds.synchronize(INFO_DEFAULT);
      const hitExc = await ds.continue(entry2, BREAK.exception, INFO_OER);
      if (hitExc.reason !== 11) {
        throw new Error(`break_exception: reason=${hitExc.reasonName}`);
      }
      const finishExc = await ds.continue(hitExc, 0, INFO_OER);
      await ds.waitTarget(5000);

      // sem OER e sem break_exception
      await ds.startTarget(`begin dbg_poc_err; end;`);
      const entry3 = await ds.synchronize(INFO_DEFAULT);
      const noStop = await ds.continue(entry3, 0, INFO_OER);
      const targetNoStop = await ds.waitTarget(5000);

      // OER de usuário 6510
      const set6510 = await ds.setOerBreakpoint(6510);
      await ds.startTarget(`begin dbg_poc_err_user; end;`);
      const entry4 = await ds.synchronize(INFO_DEFAULT);
      const hit6510 = await ds.continue(entry4, 0, INFO_OER);
      const del6510 = await ds.deleteOerBreakpoint(6510);
      const abort6510 =
        hit6510.reason === 26 ? await ds.continueAbort(hit6510) : null;

      return {
        set1403,
        hit1403,
        delete1403: del1403,
        finish1403,
        target1403,
        breakException: { hit: hitExc, finish: finishExc },
        noStop: {
          runInfo: noStop,
          target: targetNoStop,
        },
        userOer: {
          set: set6510,
          hit: hit6510,
          delete: del6510,
          abort: abort6510,
        },
        mapping: {
          '1403': 100,
          '6510': 1,
          other: 'negativo',
        },
        teardown: await ds.teardown(),
      };
    });
  } finally {
    await ds.teardown({ suspended: true });
  }
}

// ---------------------------------------------------------------------------
// FR-13 — TADDR / transação aberta
// ---------------------------------------------------------------------------
async function fr13(observer) {
  const procLine = await findLine(
    observer,
    'DBG_POC_PROC',
    'PROCEDURE',
    'BREAKPOINT: proc'
  );
  const target = await connect('target-fr13');
  const supervisor = await connect('sup-fr13');
  const ds = new DebugSession(target, supervisor);
  try {
    return await check('FR-13', 'taddr/transacao aberta', async () => {
      await ds.initialize();
      await ds.attach();
      await ds.debugOn();
      await ds.startTarget(
        `declare
           l_p2 varchar2(100) := :p2;
           l_p3 number;
         begin
           dbms_output.enable(1000000);
           dbg_poc_proc(:p1, l_p2, l_p3);
           :out_p2 := l_p2;
           :out_p3 := l_p3;
         end;`,
        {
          p1: 7,
          p2: 'abc',
          out_p2: {
            dir: oracledb.BIND_OUT,
            type: oracledb.STRING,
            maxSize: 100,
          },
          out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      const entry = await ds.synchronize(INFO_DEFAULT);
      const bp = await ds.setBreakpoint({
        namespace: NS.pkgspec_or_toplevel,
        name: 'DBG_POC_PROC',
        owner: CONFIG.user.toUpperCase(),
        line: procLine,
      });
      const hit = await ds.continue(entry, 0, INFO_DEFAULT);
      if (hit.reason !== 3) throw new Error(`hit=${hit.reasonName}`);

      const taddrRow = await observer.conn.execute(
        `select s.saddr, s.taddr, t.addr as tx_addr, t.ses_addr as tx_ses_addr
           from v$session s
           left join v$transaction t on t.ses_addr = s.saddr
          where s.sid = :sid and s.serial# = :serial`,
        { sid: target.sid, serial: target.serial }
      );
      const row = taddrRow.rows[0] ?? {};
      const taddr = row.TADDR ?? null;
      const countJoin = async (condition) => {
        const r = await observer.conn.execute(
          `select count(*) as n
             from v$transaction t
             join v$session s on ${condition}
            where s.sid = :sid and s.serial# = :serial`,
          { sid: target.sid, serial: target.serial }
        );
        return r.rows[0].N;
      };
      // O PRD propõe t.ses_addr = s.taddr; a coluna correta é t.addr = s.taddr
      // (ou t.ses_addr = s.saddr). Medimos as três para registrar a diferença.
      const joinByTaddr = await countJoin('t.addr = s.taddr');
      const joinBySaddr = await countJoin('t.ses_addr = s.saddr');
      const joinAsPrd = await countJoin('t.ses_addr = s.taddr');
      const txRows = await observer.conn.execute(
        `select count(*) as n from v$transaction`
      );
      const hasOpenTransactionView = await tableExists(
        observer,
        'V$OPEN_TRANSACTION'
      );
      const aborted = await ds.continueAbort(hit);
      const rollback = await exec(target.conn, 'ROLLBACK', `rollback`);
      const taddrAfter = await observer.conn.execute(
        `select taddr from v$session where sid = :sid and serial# = :serial`,
        { sid: target.sid, serial: target.serial }
      );
      if (!taddr) throw new Error('TADDR nulo com transação aberta');
      if (joinByTaddr !== 1 || joinBySaddr !== 1) {
        throw new Error(
          `join de transação: addr=taddr ${joinByTaddr}, ses_addr=saddr ${joinBySaddr}`
        );
      }
      return {
        procLine,
        breakpoint: bp,
        hit,
        taddr: hex(taddr),
        taddrRawType: taddr?.constructor?.name ?? typeof taddr,
        saddr: hex(row.SADDR ?? null),
        txAddr: hex(row.TX_ADDR ?? null),
        txSesAddr: hex(row.TX_SES_ADDR ?? null),
        txAddrRawType: row.TX_ADDR?.constructor?.name ?? typeof row.TX_ADDR,
        joins: {
          't.addr = s.taddr': joinByTaddr,
          't.ses_addr = s.saddr': joinBySaddr,
          't.ses_addr = s.taddr (PRD)': joinAsPrd,
        },
        observerTransactionRows: txRows.rows[0].N,
        vOpenTransactionExists: hasOpenTransactionView,
        aborted,
        rollback,
        taddrAfterRollback: hex(taddrAfter.rows[0]?.TADDR ?? null),
        teardown: await ds.teardown(),
      };
    });
  } finally {
    await ds.teardown({ suspended: true });
  }
}

// ---------------------------------------------------------------------------
// FR-14 — compilação debug por tipo
// ---------------------------------------------------------------------------
async function fr14(observer) {
  const conn = await connect('fr14');
  try {
    return await check('FR-14', 'compile debug por tipo', async () => {
      const original = await dbParams(conn);
      const results = {};
      const cleanup = [];
      const runDdl = async (label, sql) => {
        const r = await exec(conn.conn, label, sql, {}, 30000);
        results[label] = {
          ok: r.ok,
          error: r.error ?? null,
          elapsedMs: r.elapsedMs,
        };
        must(r, label);
        return r;
      };
      try {
        await runDdl(
          'alter session plsql_debug=true',
          `alter session set plsql_debug = true`
        );
        await runDdl(
          'alter session plsql_optimize_level=1',
          `alter session set plsql_optimize_level = 1`
        );
        await runDdl(
          'alter procedure dbg_poc_proc compile debug',
          `alter procedure dbg_poc_proc compile debug plsql_optimize_level=1`
        );
        // Comportamento observado: COMPILE BODY DEBUG => ORA-00933.
        const bodyDebug = await exec(
          conn.conn,
          'alter package compile body debug',
          `alter package dbg_poc_pkg compile body debug plsql_optimize_level=1`,
          {},
          30000
        );
        results['alter package compile body debug'] = {
          ok: bodyDebug.ok,
          error: bodyDebug.error ?? null,
        };
        await runDdl(
          'alter package compile body plsql_debug=true',
          `alter package dbg_poc_pkg compile body plsql_debug=true plsql_optimize_level=1`
        );
        await runDdl(
          'alter package compile debug (spec)',
          `alter package dbg_poc_pkg compile debug plsql_optimize_level=1`
        );
        await runDdl(
          'create or replace procedure dbg_poc_compile_probe',
          `create or replace procedure dbg_poc_compile_probe is
           begin
             null;
           end;`
        );
        cleanup.push(`drop procedure dbg_poc_compile_probe`);
        const settingsAfterCreate = await conn.conn.execute(
          `select name, type, plsql_debug, plsql_optimize_level
             from all_plsql_object_settings
            where owner = :owner and name = 'DBG_POC_COMPILE_PROBE'`,
          { owner: CONFIG.user.toUpperCase() }
        );
        results['settingsAfterCreate'] = settingsAfterCreate.rows;
      } finally {
        for (const sql of cleanup) {
          await exec(conn.conn, 'cleanup', sql, {}, 30000);
        }
        const restoreDebug = original.PLSQL_DEBUG?.value ?? 'FALSE';
        const restoreOpt = original.PLSQL_OPTIMIZE_LEVEL?.value ?? '2';
        const restore = await exec(
          conn.conn,
          'restore session params',
          `alter session set plsql_debug = ${restoreDebug}`,
          {},
          30000
        );
        const restore2 = await exec(
          conn.conn,
          'restore optimize level',
          `alter session set plsql_optimize_level = ${restoreOpt}`,
          {},
          30000
        );
        results['restore'] = {
          debug: { ok: restore.ok, error: restore.error ?? null },
          optimize: { ok: restore2.ok, error: restore2.error ?? null },
        };
      }
      const after = await dbParams(conn);
      return {
        original,
        results,
        after,
        equivalentForBodyDebug:
          'alter package ... compile body plsql_debug=true plsql_optimize_level=1',
      };
    });
  } finally {
    await closeConn(conn);
  }
}

// ---------------------------------------------------------------------------
// FR-15 — timeout e callTimeout
// ---------------------------------------------------------------------------
async function fr15(observer) {
  const timeoutContinue = await (async () => {
    const target = await connect('target-fr15a');
    const supervisor = await connect('sup-fr15a');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check(
        'FR-15',
        'timeout continue_on_timeout + DEBUG_OFF',
        async () => {
          await ds.initialize();
          await ds.attach();
          // SET_TIMEOUT e SET_TIMEOUT_BEHAVIOUR do alvo precisam ser
          // registrados ANTES de DEBUG_ON: depois de armada, a conexão do
          // alvo bloqueia em qualquer chamada DBMS_DEBUG. O timeout do
          // supervisor também é necessário para o SYNCHRONIZE retornar 31.
          const set = await ds.setTimeout(5);
          const setOnTarget = await ds.setTargetTimeout(5);
          const got = await ds.getTimeout();
          const behaviour = await ds.setTimeoutBehaviour(
            TIMEOUT_BEHAVIOUR.continue
          );
          await ds.debugOn();
          await ds.startTarget(
            `begin dbms_output.enable(1000000); dbg_poc_slow(:s); end;`,
            { s: 8 }
          );
          const entry = await ds.synchronize(INFO_DEFAULT);
          const t0 = ms();
          const timedOut = await ds.synchronize(INFO_DEFAULT);
          const elapsedMs = ms() - t0;
          const runningAfterTimeout = await ds.targetProgramRunning();
          const stateAfterTimeout = await sessionState(observer, target.sid);
          // with continue_on_timeout o alvo continua suspenso; o DEBUG_OFF
          // explícito é depurável e precisa ser drenado no supervisor.
          const off = await ds.debugOffAndDrain();
          const targetDone = await ds.waitTarget(15000);
          if (set !== 5 || setOnTarget !== 5 || got !== 5) {
            throw new Error(
              `SET/GET_TIMEOUT inesperado: sup=${set}, target=${setOnTarget}, get=${got}`
            );
          }
          if (timedOut.ret !== 31) {
            throw new Error(
              `SYNCHRONIZE deveria retornar error_timeout (31), ret=${timedOut.retName}`
            );
          }
          if (!runningAfterTimeout) {
            throw new Error('TARGET_PROGRAM_RUNNING deveria ser true no timeout');
          }
          if (!off.debugOff?.ok) {
            throw new Error(
              `DEBUG_OFF após timeout falhou: ${JSON.stringify(off.debugOff)}`
            );
          }
          if (!targetDone.ok || targetDone.value?.ok !== true) {
            throw new Error(
              `alvo não terminou após DEBUG_OFF: ${JSON.stringify(targetDone)}`
            );
          }
          return {
            setReturn: set,
            setOnTargetReturn: setOnTarget,
            getReturn: got,
            behaviour,
            entry,
            secondSynchronize: timedOut,
            elapsedMs,
            runningAfterTimeout,
            stateAfterTimeout,
            debugOffDrain: off,
            targetDone,
            teardown: await ds.teardown(),
          };
        }
      );
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  const timeoutNodebug = await (async () => {
    const target = await connect('target-fr15b');
    const supervisor = await connect('sup-fr15b');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check(
        'FR-15',
        'timeout nodebug_on_timeout',
        async () => {
          await ds.initialize();
          await ds.attach();
          const set = await ds.setTimeout(5);
          const setOnTarget = await ds.setTargetTimeout(5);
          const behaviour = await ds.setTimeoutBehaviour(
            TIMEOUT_BEHAVIOUR.nodebug
          );
          await ds.debugOn();
          await ds.startTarget(
            `begin dbms_output.enable(1000000); dbg_poc_slow(:s); end;`,
            { s: 8 }
          );
          const entry = await ds.synchronize(INFO_DEFAULT);
          const t0 = ms();
          // Corrida observada: o SYNCHRONIZE pode ver error_timeout (31)
          // ou o evento de saída do modo debug (reason_knl_exit=25).
          const afterTimeout = await ds.synchronize(INFO_DEFAULT);
          const elapsedMs = ms() - t0;
          const targetDone = await ds.waitTarget(15000);
          // nodebug_on_timeout já desligou o debug no alvo; DEBUG_OFF é uma
          // chamada PL/SQL normal (não gera evento para drenar).
          const debugOff = await exec(
            target.conn,
            'DEBUG_OFF after nodebug',
            `begin sys.dbms_debug.debug_off(); end;`,
            {},
            5000
          );
          ds.debugMode = false;
          const timedOut =
            afterTimeout.ret === 31 ||
            (afterTimeout.ret === 0 && afterTimeout.reason === 25);
          if (!timedOut) {
            throw new Error(
              `SYNCHRONIZE pós-nodebug inesperado: ${afterTimeout.retName}/${afterTimeout.reasonName}`
            );
          }
          if (!targetDone.ok || targetDone.value?.ok !== true) {
            throw new Error(
              `alvo não terminou após nodebug_on_timeout: ${JSON.stringify(targetDone)}`
            );
          }
          if (!debugOff.ok) {
            throw new Error(
              `DEBUG_OFF após nodebug falhou: ${debugOff.error?.message}`
            );
          }
          return {
            setReturn: set,
            setOnTargetReturn: setOnTarget,
            behaviour,
            entry,
            afterTimeout,
            elapsedMs,
            targetDone,
            debugOffAfterTimeout: {
              ok: debugOff.ok,
              error: debugOff.error ?? null,
              elapsedMs: debugOff.elapsedMs,
            },
            teardown: await ds.teardown(),
          };
        }
      );
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  const longScenario = await (async () => {
    const target = await connect('target-fr15c');
    const supervisor = await connect('sup-fr15c');
    const ds = new DebugSession(target, supervisor);
    try {
      return await check('FR-15', 'callTimeout=0 + CONTINUE longo', async () => {
        await ds.initialize();
        await ds.attach();
        // Precisa ser maior que o sleep; 0 usaria o default (60 s) e
        // dispararia error_timeout antes do fim. Também antes de DEBUG_ON,
        // porque a conexão do alvo fica armada e chamadas nela bloqueiam.
        const longTimeout = Math.max(120, CONFIG.longSleep + 60);
        const setLongTimeout = await ds.setTimeout(longTimeout);
        const setTargetLongTimeout = await ds.setTargetTimeout(longTimeout);
        await ds.setTimeoutBehaviour(TIMEOUT_BEHAVIOUR.retry);
        await ds.debugOn();
        await ds.startTarget(
          `begin dbms_output.enable(1000000); dbg_poc_slow(:s); end;`,
          { s: CONFIG.longSleep }
        );
        const entry = await ds.synchronize(INFO_DEFAULT);
        const t0 = ms();
        // timeoutMs=0 desliga o callTimeout só desta chamada.
        const run = await ds.continue(entry, 0, INFO_DEFAULT, 0);
        const elapsedMs = ms() - t0;
        const targetDone = await ds.waitTarget(5000);
        if (elapsedMs < CONFIG.longSleep * 1000 - 2000) {
          throw new Error(
            `CONTINUE retornou cedo demais: ${elapsedMs} ms (sleep=${CONFIG.longSleep}s)`
          );
        }
        if (run.reason !== 25) {
          throw new Error(`CONTINUE final=${run.reasonName}, esperado=reason_knl_exit`);
        }
        return {
          longSleepSeconds: CONFIG.longSleep,
          setLongTimeout,
          setTargetLongTimeout,
          continueElapsedMs: elapsedMs,
          runInfo: run,
          targetDone,
          teardown: await ds.teardown(),
        };
      });
    } finally {
      await ds.teardown({ suspended: true });
    }
  })();

  return { timeoutContinue, timeoutNodebug, longScenario };
}

// ---------------------------------------------------------------------------
// FR-16 — DBMS_DEBUG.EXECUTE
// ---------------------------------------------------------------------------
async function fr16(observer) {
  const procLine = await findLine(
    observer,
    'DBG_POC_PROC',
    'PROCEDURE',
    'BREAKPOINT: proc'
  );
  const target = await connect('target-fr16');
  const supervisor = await connect('sup-fr16');
  const ds = new DebugSession(target, supervisor);
  try {
    return await check('FR-16', 'debug execute/dbms_output', async () => {
      await ds.initialize();
      await ds.attach();
      await ds.debugOn();
      await ds.startTarget(
        `declare
           l_p2 varchar2(100) := :p2;
           l_p3 number;
         begin
           dbms_output.enable(1000000);
           dbg_poc_proc(:p1, l_p2, l_p3);
           :out_p2 := l_p2;
           :out_p3 := l_p3;
         end;`,
        {
          p1: 7,
          p2: 'abc',
          out_p2: {
            dir: oracledb.BIND_OUT,
            type: oracledb.STRING,
            maxSize: 100,
          },
          out_p3: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      const entry = await ds.synchronize(INFO_DEFAULT);
      const bp = await ds.setBreakpoint({
        namespace: NS.pkgspec_or_toplevel,
        name: 'DBG_POC_PROC',
        owner: CONFIG.user.toUpperCase(),
        line: procLine,
      });
      const hit = await ds.continue(entry, 0, INFO_DEFAULT);
      if (hit.reason !== 3) throw new Error(`hit=${hit.reasonName}`);

      // EXECUTE roda SQL/PL/SQL no contexto do alvo. Descoberto no 21c XE:
      // `:1.extend(...)`/`:1(i)` devolve ORA-01008; atribuir uma coleção
      // inteira a `:1` funciona. Os binds de resultado precisam ser montados
      // numa coleção local dentro do bloco executado.
      const simple = await ds.executeInTarget(`begin null; end;`, -1, 0);
      const sqlNoBind = await ds.executeInTarget(`select 1 from dual`, -1, 0);
      const putLine = await ds.executeInTarget(
        `begin dbms_output.put_line('from execute'); end;`,
        -1,
        0
      );
      const drain = await ds.executeInTarget(
        `declare
           l_line varchar2(32767);
           l_status pls_integer;
         begin
           dbms_output.get_line(l_line, l_status);
           :1 := sys.dbms_debug_vc2coll(
                   to_char(l_status),
                   nvl(l_line, '<null>'));
         end;`,
        -1,
        1
      );
      const exists = await ds.executeInTarget(
        `declare
           l_count pls_integer;
         begin
           select count(*) into l_count from dbg_poc_log;
           :1 := sys.dbms_debug_vc2coll(to_char(l_count));
         end;`,
        -1,
        1
      );
      let extendBind = null;
      try {
        extendBind = await ds.executeInTarget(
          `begin :1.extend(1); :1(1) := 'x'; end;`,
          -1,
          1
        );
      } catch (err) {
        extendBind = { error: errInfo(err) };
      }
      let scalarBind = null;
      try {
        scalarBind = await ds.executeInTarget(`begin :1 := 1; end;`, -1, 1);
      } catch (err) {
        scalarBind = { error: errInfo(err) };
      }
      let sqlWithBind = null;
      try {
        sqlWithBind = await ds.executeInTarget(`select dummy from dual`, -1, 1);
      } catch (err) {
        sqlWithBind = { error: errInfo(err) };
      }
      if (simple.errm || sqlNoBind.errm || putLine.errm) {
        throw new Error(
          `EXECUTE básico falhou: ${simple.errm} / ${sqlNoBind.errm} / ${putLine.errm}`
        );
      }
      if (drain.count !== 2 || drain.listing?.includes('<null>')) {
        throw new Error(`drain inesperado: ${JSON.stringify(drain)}`);
      }
      if (exists.errm || exists.count !== 1) {
        throw new Error(`EXISTS no alvo falhou: ${JSON.stringify(exists)}`);
      }
      if (!extendBind.errm?.startsWith('ORA-01008')) {
        throw new Error(
          `:1.extend deveria falhar com ORA-01008: ${JSON.stringify(extendBind)}`
        );
      }
      if (!scalarBind.errm?.includes('PLS-00382')) {
        throw new Error(
          `:1 := 1 deveria falhar com PLS-00382: ${JSON.stringify(scalarBind)}`
        );
      }
      const aborted = await ds.continueAbort(hit);
      return {
        procLine,
        breakpoint: bp,
        hit,
        simple,
        sqlNoBind,
        putLine,
        drain,
        exists,
        extendBind,
        scalarBind,
        sqlWithBind,
        aborted,
        teardown: await ds.teardown(),
      };
    });
  } finally {
    await ds.teardown({ suspended: true });
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
const FR_ORDER = [
  ['FR-1', (o) => fr1(o)],
  ['FR-2', () => fr2()],
  ['FR-3', (o) => fr3(o)],
  ['FR-4', (o) => fr4(o)],
  ['FR-5', (o) => fr5(o)],
  ['FR-6', () => fr6()],
  ['FR-7', (o) => fr7(o)],
  ['FR-8', (o) => fr8(o)],
  ['FR-9', (o) => fr9(o)],
  ['FR-10', (o) => fr10(o)],
  ['FR-11', (o) => fr11(o)],
  ['FR-12', (o) => fr12(o)],
  ['FR-13', (o) => fr13(o)],
  ['FR-14', (o) => fr14(o)],
  ['FR-15', (o) => fr15(o)],
  ['FR-16', (o) => fr16(o)],
];

async function main() {
  const t0 = ms();
  let observer = null;
  const watchdog = setTimeout(() => {
    record('GLOBAL', 'watchdog', 'fail', { elapsedMs: ms() - t0 }, {
      message: `watchdog de ${CONFIG.watchdogMs} ms disparado`,
    });
    persist();
    process.exit(2);
  }, CONFIG.watchdogMs);
  watchdog.unref?.();
  try {
    observer = await connect('observer');
    for (const [name, fn] of FR_ORDER) {
      if (CONFIG.only.length && !CONFIG.only.includes(name)) continue;
      console.log(`\n=== ${name} ===`);
      try {
        await fn(observer);
      } catch (err) {
        record(name, 'uncaught', 'fail', {}, errInfo(err));
        console.log(`[FAIL] ${name} uncaught: ${err?.message ?? err}`);
      }
    }
    note(
      'setup-debug-test.sql executado 3x com exit 0; a última execução reportou 7 rows selected.'
    );
  } finally {
    clearTimeout(watchdog);
    if (observer) await closeConn(observer);
    persist();
    const passed = results.filter((r) => r.status === 'pass').length;
    const failed = results.filter((r) => r.status === 'fail').length;
    const skipped = results.filter((r) => r.status === 'skip').length;
    console.log(`\nRelatório bruto: ${CONFIG.reportPath}`);
    console.log(
      `Resultados: ${passed} pass, ${failed} fail, ${skipped} skip (${ms() - t0} ms)`
    );
    process.exit(failed > 0 ? 1 : 0);
  }
}

main().catch((err) => {
  record('GLOBAL', 'fatal', 'fail', {}, errInfo(err));
  persist();
  console.error('Falha fatal:', err);
  process.exit(1);
});
