/* IPC de compilação e ações DDL de objetos: compilação do buffer do Program
   Window (ALL_ERRORS estruturado), drop reativo e recompile direto do
   Explorer em sessão transitória. Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import * as connStore from './connections-store';
import { assertOracleClientReady } from './connectionRuntime';
import {
  identifyOracleSession,
  prepareConnectionTarget,
  privValue,
  sessionOf,
} from './oracleSessions';
import { clearCallParseCache } from './plsqlCallGraph';
import { buildCompileDdl } from './compileDdl';
import { withDebugSessionSettings } from './debug/sessionCompile';
import { driverConnectOptions } from './connectionOptions';
import { normalizeCompileType } from './codeAssistantIpc';

/* Program Window: compila o buffer atual em uma sessão própria. A fonte vem de
   ALL_SOURCE sem o "CREATE OR REPLACE" inicial; o prefixo é aplicado aqui, na
   mesma linha, para que LINE de ALL_ERRORS continue igual à linha do Monaco.
   O DDL não é "salvo em arquivo": o buffer é a fonte da compilação. A sessão do
   editor é separada da SQL Window, então o commit implícito
   do DDL não confirma uma transação pendente da aba de execução. */
type CompileRequest = {
  owner?: unknown;
  name?: unknown;
  type?: unknown;
  source?: unknown;
  /** PRD-004: compila com PLSQL_DEBUG/PLSQL_OPTIMIZE_LEVEL na sessão do editor. */
  forDebug?: unknown;
};

type CompileErrorRow = {
  line: number;
  position: number;
  text: string;
  type: string;
  sequence: number;
};

const COMPILABLE_SOURCE_TYPES = new Set([
  'PROCEDURE',
  'FUNCTION',
  'PACKAGE',
  'PACKAGE BODY',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
]);

/** Detecta um CREATE já presente, ignorando comentários iniciais. */
function startsWithCreate(source: string): boolean {
  let s = source.replace(/^\uFEFF/, '');
  for (;;) {
    const m = s.match(/^\s*(?:--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)/);
    if (!m) break;
    s = s.slice(m[0].length);
  }
  return /^CREATE\s+(?:OR\s+REPLACE\s+)?/i.test(s);
}

/** Mantém as linhas iniciais intactas (ALL_ERRORS.LINE ↔ editor) e remove só
    um "/" isolado na última linha, que é sintaxe de SQL*Plus, não do driver. */
function cleanCompileDdl(ddl: string): string {
  const lines = ddl.trimEnd().split(/\r?\n/);
  if (lines.length && lines[lines.length - 1].trim() === '/') lines.pop();
  return lines.join('\n');
}

handleIpc('oracle:compile', async (_e, sessionId: string, request: CompileRequest) => {
  clearCallParseCache();
  const session = sessionOf(sessionId);
  /* Nome citado preserva a caixa real; simples segue a regra do Oracle. */
  const dictionaryName = (value: unknown): string => {
    const raw = String(value ?? '').trim();
    if (raw.startsWith('"') && raw.endsWith('"')) {
      return raw.slice(1, -1).replace(/""/g, '"');
    }
    return raw.toUpperCase();
  };
  const owner = dictionaryName(request?.owner);
  const name = dictionaryName(request?.name);
  const type = normalizeCompileType(request?.type);
  const source = String(request?.source ?? '');

  if (!owner || !name) throw new Error('Objeto inválido para compilação.');
  if (!COMPILABLE_SOURCE_TYPES.has(type)) {
    throw new Error(`Tipo de objeto não compilável: ${type || '(vazio)'}.`);
  }
  if (!source.trim()) {
    return { ok: false, executed: false, errors: [], error: 'A fonte está vazia — não há o que compilar.', pendingTx: session.txDirty };
  }

  // A fonte de ALL_SOURCE começa em "PROCEDURE ..."/"PACKAGE ..."; se o usuário
  // colou um DDL completo, não duplica o prefixo.
  const ddl = cleanCompileDdl(startsWithCreate(source) ? source : `CREATE OR REPLACE ${source}`);

  let executeError: any = null;
  try {
    if (request.forDebug === true) {
      /* Compilação para debug (PRD-004): PLSQL_DEBUG/OPTIMIZE só durante este
         DDL; o finally interno restaura os valores da sessão. */
      await withDebugSessionSettings(
        session.conn,
        () => session.conn.execute(ddl),
        (line) => console.warn(line),
      );
    } else {
      await session.conn.execute(ddl);
    }
  } catch (err: any) {
    executeError = err;
  }
  /* O Oracle resolve o DDL mesmo quando o PL/SQL fica inválido: nesse caso os
     erros vêm de ALL_ERRORS, não de uma exceção. `executed` separa esse caso de
     uma falha de transporte/parse em que o buffer não chegou a ser compilado. */
  const executed = !executeError || Number(executeError?.errorNum) === 24344;
  // DDL faz commit implícito; a sessão do Program Window não carrega a transação
  // pendente da SQL Window.
  session.txDirty = false;

  let errorRows: CompileErrorRow[] = [];
  let errorsReadError: any = null;
  try {
    const r = await session.conn.execute(
      `select line, position, text, type, sequence
         from all_errors
        where owner=:o and name=:n and type=:t
        order by sequence`,
      { o: owner, n: name, t: type },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    errorRows = ((r.rows as any[]) ?? []).map(row => ({
      line: Number(row.LINE) || 0,
      position: Number(row.POSITION) || 0,
      text: String(row.TEXT ?? ''),
      type: String(row.TYPE ?? type),
      sequence: Number(row.SEQUENCE) || 0,
    }));
  } catch (err: any) {
    errorsReadError = err;
  }

  const executeMessage = executeError ? String(executeError?.message ?? executeError) : null;
  const readMessage = errorsReadError ? String(errorsReadError?.message ?? errorsReadError) : null;
  // Se a execução falhou e ALL_ERRORS não tem linhas, a mensagem ORA é a
  // informação disponível. Se ambas falharam, preserva as duas.
  const error = [executeMessage, readMessage ? `ALL_ERRORS: ${readMessage}` : null].filter(Boolean).join(' · ') || undefined;
  return {
    ok: !executeMessage && !readMessage && errorRows.length === 0,
    executed,
    errors: errorRows,
    error,
    pendingTx: session.txDirty,
  };
});

// ---- Ações de objeto do Explorer: Compilar e Dropar ----
// O DDL roda numa SESSÃO TRANSITÓRIA própria, nunca na sessão da SQL Window:
// DDL faz commit implícito e confirmaria a transação pendente da aba
//.
// A sessão é aberta e fechada pela própria chamada — nenhuma sessão fica pendurada.

type ObjectActionRequest = {
  connectionId?: unknown;
  owner?: unknown;
  name?: unknown;
  type?: unknown;
  password?: unknown;
  /* Drop: sufixo reativo confirmado pelo usuário após ORA-2449/ORA-2273. */
  cascade?: unknown;
};

/** Sessão efêmera de compilação/ddl: open → DDL → close, sem registro na
    tabela de sessões. Sem senha guardada devolve `need-password` e o renderer
    passa a reabir o fluxo via prompt (CONNECTIONS.md §5). */
async function openTransientDdlSession(connectionId: string, password?: string): Promise<any> {
  assertOracleClientReady();
  const target = connStore.resolve(connectionId, password);
  if (!target) throw new Error('Conexão não encontrada.');
  if (!target.password) {
    return { status: 'need-password' as const, connectionId };
  }
  const conn = await oracledb.getConnection(
    driverConnectOptions(prepareConnectionTarget(connStore.targetInputOf(target.rec)), target.rec.user, target.password, privValue(target.rec.privilege)),
  );
  try {
    await identifyOracleSession(conn, { kind: 'compile', connectionName: target.rec.name });
  } catch {
    // identificação é best-effort e o DDL segue mesmo assim
  }
  return { status: 'connected' as const, conn };
}

/** Nome já no formato de banco; sempre citado por segurança de caixa e
    palavras reservadas — `"SCOTT"."EMP"` é aceito pelo Oracle em todos os
    comandos DDL desta lista. */
function oracleQuotedIdent(value: unknown): string {
  /* Preserva a caixa de objetos citados ("MyPackage"); os nomes unquoted do
     dicionário já chegam em maiúsculas. */
  return `"${String(value ?? '').trim().replace(/"/g, '""')}"`;
}

/* Tipos com DDL de drop direto e único — sufixos `drop `, `drop public `,
   `BODY`, `cascade constraint`, ` cascade`. Tipos especiais (AQ, scheduler,
   job, dblink) e itens de sistema (LOB) ficam fora: exigem blocos PL/SQL
   diferentes ou dono diferente (registrado como lacuna em docs/GUIDELINES.md). */
const DROP_DDL_TYPES = new Set<string>([
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
  'PACKAGE',
  'PACKAGE BODY',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
  'SEQUENCE',
  'INDEX',
]);

/* Sufixos de dependência: `cascade constraints` em ORA-2449 (drop de TABLE
   referenciada por FKs) e `force` em ORA-2303 (drop de TYPE com
   tabelas/objetos dependentes). O próximo sufixo é confirmado pelo usuário no
   diálogo. */
function buildDropDdl(
  type: string,
  owner: string,
  name: string,
  cascade: string,
): string {
  const t = normalizeCompileType(type);
  const o = oracleQuotedIdent(owner);
  const n = oracleQuotedIdent(name);
  let ddl: string;
  switch (t) {
    case 'TABLE':
      ddl = `drop table ${o}.${n}`;
      break;
    case 'VIEW':
      ddl = `drop view ${o}.${n}`;
      break;
    case 'MATERIALIZED VIEW':
      ddl = `drop materialized view ${o}.${n}`;
      break;
    case 'SYNONYM':
      // all_objects lista sinônimos públicos com owner PUBLIC — "drop public synonym"
      ddl = owner.trim().toUpperCase() === 'PUBLIC' ? `drop public synonym ${n}` : `drop synonym ${o}.${n}`;
      break;
    case 'PACKAGE':
      ddl = `drop package ${o}.${n}`;
      break;
    case 'PACKAGE BODY':
      ddl = `drop package body ${o}.${n}`;
      break;
    case 'PROCEDURE':
      ddl = `drop procedure ${o}.${n}`;
      break;
    case 'FUNCTION':
      ddl = `drop function ${o}.${n}`;
      break;
    case 'TRIGGER':
      ddl = `drop trigger ${o}.${n}`;
      break;
    case 'TYPE':
      ddl = `drop type ${o}.${n}`;
      break;
    case 'TYPE BODY':
      ddl = `drop type body ${o}.${n}`;
      break;
    case 'SEQUENCE':
      ddl = `drop sequence ${o}.${n}`;
      break;
    case 'INDEX':
      ddl = `drop index ${o}.${n}`;
      break;
    default:
      throw new Error(`Tipo de objeto não droppável: ${t || '(vazio)'}.`);
  }
  if (cascade) {
    if (t === 'TABLE') ddl += ' cascade constraints';
    else if (t === 'TYPE') ddl += ' force';
  }
  return ddl;
}

handleIpc('oracle:objectDrop', async (_e, p: ObjectActionRequest) => {
  clearCallParseCache();
  const connectionId = String(p?.connectionId ?? '');
  const owner = String(p?.owner ?? '').trim();
  const name = String(p?.name ?? '').trim();
  const type = normalizeCompileType(p?.type);
  const password = p?.password ? String(p.password) : undefined;
  const cascade = p?.cascade === 'constraints' || p?.cascade === 'force' ? String(p.cascade) : '';

  if (!connectionId) throw new Error('Conexão indefinida para o drop.');
  if (!owner || !name) throw new Error('Objeto inválido para drop.');
  if (!DROP_DDL_TYPES.has(type)) {
    throw new Error(`Tipo de objeto não droppável pelo Explorer: ${type || '(vazio)'}.`);
  }

  let opened: any;
  try {
    opened = await openTransientDdlSession(connectionId, password);
  } catch (e: any) {
    return { ok: false, executed: false, error: e?.message ?? String(e) };
  }
  if (opened.status === 'need-password') return { ok: false, status: 'need-password', connectionId };
  const conn = opened.conn;

  try {
    const ddl = buildDropDdl(type, owner, name, cascade);
    try {
      await conn.execute(ddl);
      /* Vocabulário de feedback da tabela de strings ("Table dropped" etc.);
         o texto pt-BR é tradução local. */
      return { ok: true, executed: true, ddl, pendingTx: false };
    } catch (err: any) {
      const code = Number(err?.errorNum) || 0;
      /* Fluxo reativo: o DROP simples vai primeiro; os erros de
         dependência pedem confirmação e reexecução com sufixo:
         - ORA-2449 (FKs apontando para a TABLE) → `cascade constraints`;
         - ORA-2303 (TYPE com dependentes) → `force` (o Oracle moderno devolve
           2303 para `drop type` dependente; o sufixo ` cascade` se refere a FK
           de CONSTRAINT (`alter/drop constraint`), não disparável pelos DDLs
           `drop <tipo>` do popup, e `drop type ... cascade` é inválido
           (ORA-00933) no Oracle atual);
         - qualquer outro (ex.: ORA-2429 de `drop index` que sustenta unique/PK
           referenciado por FK, sem retentativa válida) → mensagem de erro. */
      if (!cascade && code === 2449) {
        return { ok: false, status: 'referenced-fk', executed: true, error: String(err?.message ?? err) };
      }
      if (!cascade && code === 2303) {
        return { ok: false, status: 'referenced-type', executed: true, error: String(err?.message ?? err) };
      }
      return { ok: false, executed: true, error: String(err?.message ?? err) };
    }
  } finally {
    try { await conn.close(); } catch {}
  }
});

/** Recompile direto do Explorer: lê ALL_SOURCE do objeto e reexecuta como
    "CREATE OR REPLACE" na sessão transitória (mesma preparação do compile do
    Program Window) e devolve ALL_ERRORS estruturado. Objeto *wrapped*
    (`ssWrapped`) não é recompilado: a fonte hex não recompila como texto comum. */
handleIpc('oracle:objectCompile', async (_e, p: ObjectActionRequest) => {
  clearCallParseCache();
  const connectionId = String(p?.connectionId ?? '');
  const owner = String(p?.owner ?? '').trim();
  const name = String(p?.name ?? '').trim();
  const type = normalizeCompileType(p?.type);
  const password = p?.password ? String(p.password) : undefined;

  if (!connectionId) throw new Error('Conexão indefinida para a compilação.');
  if (!owner || !name) throw new Error('Objeto inválido para compilação.');
  if (!COMPILABLE_SOURCE_TYPES.has(type)) {
    throw new Error(`Tipo de objeto não compilável: ${type || '(vazio)'}.`);
  }

  let opened: any;
  try {
    opened = await openTransientDdlSession(connectionId, password);
  } catch (e: any) {
    return { ok: false, executed: false, errors: [], error: e?.message ?? String(e) };
  }
  if (opened.status === 'need-password') return { ok: false, status: 'need-password', connectionId };
  const conn = opened.conn;

  try {
    /* ALTER ... COMPILE relê o fonte armazenado (inclusive package body e
       wrapped) com os mesmos privilégios; não depende de montar um CREATE. */
    const ddl = buildCompileDdl(type, owner, name);
    let executeError: any = null;
    try {
      await conn.execute(ddl);
    } catch (err: any) {
      executeError = err;
    }
    const executed = !executeError || Number(executeError?.errorNum) === 24344;
    let errorRows: CompileErrorRow[] = [];
    let errorsReadError: any = null;
    try {
      const r = await conn.execute(
        `select line, position, text, type, sequence
           from all_errors
          where owner=:o and name=:n and type like :t || '%'
          order by sequence`,
        { o: owner.trim(), n: name.trim(), t: type },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      errorRows = ((r.rows as any[]) ?? []).map(row => ({
        line: Number(row.LINE) || 0,
        position: Number(row.POSITION) || 0,
        text: String(row.TEXT ?? ''),
        type: String(row.TYPE ?? type),
        sequence: Number(row.SEQUENCE) || 0,
      }));
    } catch (err: any) {
      errorsReadError = err;
    }
    const executeMessage = executeError ? String(executeError?.message ?? executeError) : null;
    const readMessage = errorsReadError ? `ALL_ERRORS: ${String(errorsReadError?.message ?? errorsReadError)}` : null;
    const error = [executeMessage, readMessage].filter(Boolean).join(' · ') || undefined;
    return {
      ok: !executeMessage && !readMessage && errorRows.length === 0,
      executed,
      errors: errorRows,
      error,
      pendingTx: false,
    };
  } finally {
    try { await conn.close(); } catch {}
  }
});
