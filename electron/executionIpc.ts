/* IPC de execução Oracle: status do client, conexão direta, break/disconnect,
   execute simples, executeScript com cursor paginado, exportação da grade e
   cancelamento. Extraído do main.ts no G1. */
import { app, dialog } from 'electron';
import type { SaveDialogOptions } from 'electron';
import path from 'node:path';
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import { getMainWindow } from './appState';
import { dialogWindow } from './ipcUi';
import { showClientFailureDialog } from './appShell';
import {
  assertOracleClientReady,
  getOracleClientState,
} from './connectionRuntime';
import { oracleConfigFiles } from './oracleConfig';
import {
  connectionFingerprint,
  editRegistry,
  identifyOracleSession,
  nextSessionId,
  resultCursors,
  sessionOf,
  sessions,
  withSessionOp,
  type OracleSession,
} from './oracleSessions';
import { closeSession } from './sessionLifecycle';
import {
  cursorFailure,
  cursorRequest,
  isCursorBusy,
  type ResultCursorRequest,
} from './cursorRequest';
import { clearCallParseCache } from './plsqlCallGraph';
import { splitScript } from './sqlSplit';
import { statementOutcome } from './statement-outcome';
import { nextTxDirty, txEffect } from './tx-state';
import { cleanStatement, detectSubstitution, isCommentOnly } from './sqlText';
import {
  describeTarget,
  parseDescribeCommand,
  type DescribeExecutor,
} from './sqlDescribe';
import { pickBinds } from './sqlBinds';
import { wrapExecStatement } from './exec-wrap';
import { ensureDbmsOutput, drainDbmsOutput } from './dbms-output';
import { simpleProjectionTable } from './linkShape';
import {
  editShapeFor,
  extractRowIdentity,
  mapEditColumns,
  type EditShape,
} from './editShape';
import type { EditInfo } from './editTypes';
import { lobRegistry } from './lobRegistry';
import type { LobBudget } from './lobRows';
import { sanitizeResultRows } from './rowSanitize';
import {
  allNumberTextFetcher,
  combineFetchTypeHandlers,
  numberTextFetcher,
} from './numberFetchers';
import {
  columnInfo,
  fkNumberFetcher,
  loadMetaCached,
  loadTableMeta,
  numericFkColumns,
  refreshSessionSchema,
  sessionSchema,
  tablesIn,
} from './objectCatalog';
import {
  metadataKey,
  normalizeFkNumbers,
  type TableMeta,
  type TableRef,
} from './fkMeta';
import {
  RESULT_PAGE_SIZE,
  ResultPager,
  iteratePagerRows,
  type CursorEntry,
} from './resultCursor';
import {
  EXPORT_META,
  defaultExportFileName,
  ensureExportExtension,
  isExportFormat,
  writeResultFile,
  type ExportFormat,
} from './result-export';
import { editTargetLabel, readOnlyEditInfo, resolveEditTarget } from './codeAssistantIpc';

type ConnParams = {
  user: string;
  password: string;
  connectString: string; // host:port/service | TNS alias | EZCONNECT
  privilege?: number; // oracledb.SYSDBA / SYSOPER
};

/** Executor de dicionário do DESCRIBE dentro da sessão da aba (read-only). */
function describeExecutor(session: OracleSession): DescribeExecutor {
  return async (sql, binds) => {
    const r = await session.conn.execute(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    return (r.rows as any[]) ?? [];
  };
}

/** Metadados sintéticos das colunas do DESCRIBE: todas saem como VARCHAR2
    para o grid formatar como texto e o columnInfo manter o contrato. */
function describeMeta(columns: string[]): any[] {
  return columns.map(name => ({
    name,
    dbType: { name: 'DB_TYPE_VARCHAR', columnTypeName: 'VARCHAR2' },
    nullable: false,
  }));
}

function describeOutcome(target: { name: string }, objectType: string) {
  return {
    kind: 'query' as const,
    verb: 'DESCRIBE',
    objectType,
    objectName: target.name,
  };
}

/* LOBs acionáveis por execução da SQL Window. O registry guarda 5.000 handles
   por sessão; 4.000 deixa folga e cobre as primeiras 2.000 linhas carregadas
   (até dois LOBs por linha). O restante vira <CLOB>/<BLOB> não acionável. */
const RESULT_LOB_BUDGET = 4000;

// ---- Oracle IPC ----
// Derivado do REA: TOracleSession/Logon + OCISessionBegin. Modo "Multi session"
//: cada aba de execução tem a própria sessão, schema e transação.
// Debugger usa sessão dedicada (DUAL) via SYS.DBMS_DEBUG — initialize/attach/breakpoint/continue/synchronize.

handleIpc('oracle:clientStatus', () => {
  const base = getOracleClientState() ?? {
    ok: false,
    code: 'E_ORACLE_CLIENT_PENDING',
    message: 'O Oracle Instant Client ainda não foi inicializado.',
    libDir: '',
    configDir: '',
    missing: [],
    expected: [],
  };
  /* Arquivos de configuração visíveis: sem `sqlnet.ora` na pasta global, um
     banco com NNE obrigatório falha com NJS-500/532 e o usuário não tem pista
     de onde colocar o arquivo. */
  const configFiles = base.configDir ? oracleConfigFiles(base.configDir) : [];
  return { ...base, configFiles };
});

/* O renderer pede o aviso depois de montar o banner: o diálogo é modal e
   bloquearia o IPC de status se abrisse antes. */
handleIpc('oracle:clientFailureDialog', () => showClientFailureDialog());

handleIpc('oracle:connect', async (_e, p: ConnParams) => {
  assertOracleClientReady();
  // Logon cru (sem conexão salva): ainda cria uma sessão própria, sem id associado.
  const conn = await oracledb.getConnection({
    user: p.user,
    password: p.password,
    connectString: p.connectString,
    privilege: p.privilege as any
  });
  try {
    const r = await conn.execute(`select user as u, sys_context('USERENV','DB_NAME') as db from dual`);
    const user = String((r.rows as any[])?.[0]?.[0] ?? '');
    const session: OracleSession = {
      id: nextSessionId(),
      connectionId: null,
      conn,
      privilege:
        p.privilege === (oracledb as any).SYSDBA
          ? 'sysdba'
          : p.privilege === (oracledb as any).SYSOPER
            ? 'sysoper'
            : 'normal',
      connectionFingerprint: connectionFingerprint(p.user, p.connectString),
      schema: user.toUpperCase(),
      currentSchema: user.toUpperCase(),
      txDirty: false,
      opQueue: Promise.resolve(),
    };
    await identifyOracleSession(conn, { kind: 'direct', sessionId: session.id });
    sessions.set(session.id, session);
    return { sessionId: session.id, user, db: (r.rows as any[])?.[0]?.[1] };
  } catch (e) {
    try { await conn.close(); } catch {}
    throw e;
  }
});

/* Break: fora de withSessionOp de propósito — precisa interromper a operação
   que está ocupando a fila, sem destruir a sessão nem a transação. */
handleIpc('oracle:break', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  try {
    await session.conn.breakExecution();
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
});
handleIpc('oracle:disconnect', async (_e, sessionId: string, opts?: { force?: boolean }) => {
  /* Guarda de transação pendente: sem force, avisa a UI em vez de dar rollback
     silencioso. Entra na fila da sessão e recheca depois, para não fechar no
     meio de um post. */
  const s = sessionId ? sessions.get(sessionId) : undefined;
  if (!s) return 'closed';
  /* force: interrompe um statement em voo ANTES de entrar na fila — sem isso o
     close ficaria refém de uma query pendurada (breakExecution não é
     serializado e faz o execute em voo rejeitar). */
  if (opts?.force) {
    try {
      await s.conn.breakExecution();
    } catch {
      /* conexão já caiu ou não há execução em voo: segue para o close */
    }
  }
  return withSessionOp(s, async () => {
    if (s.txDirty && !opts?.force) return 'pending-tx';
    await closeSession(s);
    return 'closed';
  });
});

handleIpc('oracle:execute', async (_e, sessionId: string, sql: string, binds: any = {}, _opts: any = {}) =>
  withSessionOp(sessionOf(sessionId), async () => {
    const session = sessionOf(sessionId);
    /* Opções do driver vêm do renderer; nunca repassar cru (autoCommit,
       resultSet, maxRows sem teto). O caminho suportado é executeScript. */
    const clean = cleanStatement(String(sql ?? ''));
    const describe = parseDescribeCommand(clean);
    if (describe.kind === 'error') {
      return { ok: false, error: describe.message, pendingTx: session.txDirty };
    }
    if (describe.kind === 'describe') {
      try {
        const result = await describeTarget(
          describeExecutor(session),
          describe.target,
          sessionSchema(session),
        );
        if (result.missing) {
          return {
            ok: false,
            error: `Objeto ${result.label} não encontrado.`,
            pendingTx: session.txDirty,
          };
        }
        const meta = describeMeta(result.columns);
        return {
          rows: sanitizeResultRows(result.rows, session.id, meta) as Record<string, unknown>[],
          columns: result.columns,
          rowsAffected: 0,
          outcome: describeOutcome(describe.target, result.objectType),
          pendingTx: session.txDirty,
        };
      } catch (e: any) {
        return {
          ok: false,
          error: String(e?.message ?? e),
          pendingTx: session.txDirty,
        };
      }
    }
    // EXEC/EXECUTE (SQL*Plus) viram bloco anônimo: o outcome mantém o verb do original.
    const execSql = wrapExecStatement(clean);
    const kind = statementOutcome(clean).kind;
    if (kind === 'plsql') await ensureDbmsOutput(session);
    let res: any;
    try {
      res = await session.conn.execute(execSql, binds, {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        autoCommit: false,
        fetchTypeHandler: allNumberTextFetcher,
      });
    } catch (e: any) {
      // Erro do statement: a saída coletada até a falha acompanha o envelope.
      const out =
        kind === 'plsql' || session.dbmsOut === true ? await drainDbmsOutput(session) : null;
      return {
        ok: false,
        error: String(e?.message ?? e),
        output: out && out.lines.length ? { lines: out.lines, capped: out.capped } : undefined,
        pendingTx: session.txDirty,
      };
    }
    session.txDirty = nextTxDirty(session.txDirty, execSql);
    /* ALTER SESSION muda o CURRENT_SCHEMA usado pelo Explorer/Code Assistant;
       atualiza o rastreamento só quando o statement realmente toca nisso. */
    if (/\balter\s+session\b/i.test(clean)) await refreshSessionSchema(session);
    const out =
      kind === 'plsql' || session.dbmsOut === true ? await drainDbmsOutput(session) : null;
    // metaData contém DbType não-clonável via IPC — retorna só colunas + linhas sanitizadas JSON-safe.
    return {
      rows: sanitizeResultRows((res.rows as any[]) ?? [], sessionId, res.metaData ?? []),
      columns: (res.metaData ?? []).map((m: any) => m.name),
      rowsAffected: res.rowsAffected,
      outcome: statementOutcome(clean),
      output: out && out.lines.length ? { lines: out.lines, capped: out.capped } : undefined,
      pendingTx: session.txDirty,
    };
  }));

/* Corpo da execução separado do handler para que QUALQUER rejeição (inclusive
   validação antes do loop) feche os cursores da execução anterior. */
async function runExecuteScript(
  session: OracleSession,
  script: string,
  options: { binds?: Record<string, unknown> } = {},
) {
  // O renderer substitui &nome (citado/escapado) antes do split; um & restante
  // aqui significa chamada direta sem o diálogo de parâmetros.
  const sub = detectSubstitution(script);
  if (sub) {
    throw new Error(
      `Parâmetro ${sub} não informado — execute pela SQL Window (Ctrl+Enter) para preencher os parâmetros.`,
    );
  }
  const bindValues = options.binds ?? {};
  /* Qualquer script pode conter DDL; invalida o cache de fonte do call graph. */
  clearCallParseCache();
  const statements = splitScript(script)
    .map(cleanStatement)
    .filter(s => s && !isCommentOnly(s));
  /* Nova execução na aba invalida os cursores da execução anterior: as abas de
     resultado antigas deixam de ter cursor válido. Os tokens LOB e os planos de
     edição antigos também são descartados. */
  await resultCursors.closeSession(session.id);
  lobRegistry.dropSession(session.id);
  editRegistry.dropSession(session.id);
  const lobBudget: LobBudget = { remaining: RESULT_LOB_BUDGET };
  const executed: Array<{
    result: any;
    /** metaData completo (inclui a coluna técnica de ROWID, para o pager). */
    meta: any[];
    /** metaData sem a coluna técnica (para columns/columnInfo). */
    visibleMeta: any[];
    tables: TableRef[];
    infoTables: TableRef[];
    linkTable: TableRef | null;
    linkMeta: TableMeta | null;
    editMeta: TableMeta | null;
    editInfo?: EditInfo;
    schema: string;
  }> = [];
  /** Planos abertos por este script; um COMMIT/DDL/ROLLBACK TO os expira. */
  const openEdits: Array<{ id: string; info: EditInfo }> = [];
  let txClosed = false;
  const expireOpenEdits = (reason: string) => {
    for (const open of openEdits) {
      editRegistry.expire(open.id);
      open.info.expired = true;
      open.info.reason = reason;
    }
    openEdits.length = 0;
    txClosed = true;
  };
  let schema = sessionSchema(session);
  /* Memoização de metadados por owner.table dentro da execução: SELECTs
     repetidos sobre a mesma tabela não refazem as consultas do dicionário. */
  const metaCache = new Map<string, TableMeta>();

  for (const sql of statements) {
    // EXEC/EXECUTE viram bloco anônimo; o outcome preserva o verb do statement original.
    const cleaned = sql;
    const statementSchema = schema;
    const describe = parseDescribeCommand(cleaned);
    if (describe.kind !== 'none') {
      try {
        if (describe.kind === 'error') throw new Error(describe.message);
        const result = await describeTarget(
          describeExecutor(session),
          describe.target,
          statementSchema,
        );
        if (result.missing) {
          throw new Error(`Objeto ${result.label} não encontrado.`);
        }
        const meta = describeMeta(result.columns);
        executed.push({
          result: {
            sql: sql.slice(0, 200),
            ok: true,
            rows: sanitizeResultRows(result.rows, session.id, meta, lobBudget),
            columns: result.columns,
            rowsAffected: 0,
            outcome: describeOutcome(describe.target, result.objectType),
          },
          meta,
          visibleMeta: meta,
          tables: [],
          infoTables: [],
          linkTable: null,
          linkMeta: null,
          editMeta: null,
          schema: statementSchema,
        });
      } catch (err: any) {
        const out = session.dbmsOut === true ? await drainDbmsOutput(session) : null;
        executed.push({
          result: {
            sql: sql.slice(0, 200),
            ok: false,
            error: String(err?.message ?? err),
            output: out && out.lines.length ? { lines: out.lines, capped: out.capped } : undefined,
          },
          meta: [],
          visibleMeta: [],
          tables: [],
          infoTables: [],
          linkTable: null,
          linkMeta: null,
          editMeta: null,
          schema: statementSchema,
        });
        break;
      }
      continue;
    }
    const outcome0 = statementOutcome(sql);
    /* Só projeção de uma tabela permite mapear coluna -> FK sem ambiguidade. */
    const linkTable = simpleProjectionTable(cleaned);
    let linkMeta: TableMeta | undefined;
    if (linkTable) {
      const key = metadataKey(linkTable.owner ?? statementSchema, linkTable.table);
      try {
        const one = await loadMetaCached(session, [linkTable], statementSchema, metaCache);
        linkMeta = one.get(key);
      } catch {
        /* metadados indisponíveis: a query roda, mas sem link */
      }
    }

    /* Plano de edição: resolve o alvo e carrega os tipos ANTES de executar,
       para as colunas NUMBER editáveis serem buscadas como texto. */
    const shapeResult =
      outcome0.kind === 'query'
        ? editShapeFor(cleaned)
        : ({ kind: 'not-a-query' } as const);
    let editShape: EditShape | null = null;
    let editTarget: { owner: string; table: string; type: string } | null = null;
    let editMeta: TableMeta | null = null;
    let editReadOnly: string | undefined;
    if (shapeResult.kind === 'editable') {
      editTarget = await resolveEditTarget(
        session,
        shapeResult.shape.table,
        statementSchema,
      );
      if (!editTarget) {
        editReadOnly = 'Tabela da consulta não encontrada no dicionário.';
      } else if (editTarget.type.toUpperCase() !== 'TABLE') {
        editReadOnly = 'Somente tabelas são editáveis nesta versão.';
      } else {
        try {
          const one = await loadMetaCached(
            session,
            [{ owner: editTarget.owner, table: editTarget.table }],
            statementSchema,
            metaCache,
          );
          editMeta = one.get(metadataKey(editTarget.owner, editTarget.table)) ?? null;
        } catch {
          editMeta = null;
        }
        if (!editMeta || !editMeta.columnDefs.size) {
          editReadOnly = 'Metadados de coluna indisponíveis para edição.';
        } else {
          editShape = shapeResult.shape;
        }
      }
    } else if (shapeResult.kind === 'read-only') {
      editReadOnly = shapeResult.reason;
    }

    const fkColumns = linkMeta ? [...linkMeta.fksByColumn.keys()] : [];
    const editableNumberColumns =
      editShape && editMeta
        ? [...editMeta.columnDefs.values()]
            .filter(
              def =>
                !def.virtual &&
                /^(NUMBER|FLOAT|BINARY_FLOAT|BINARY_DOUBLE)$/i.test(def.dataType),
            )
            .map(def => def.name)
        : [];
    const fetchTypeHandler = combineFetchTypeHandlers(
      fkNumberFetcher(fkColumns),
      numberTextFetcher(editableNumberColumns),
      allNumberTextFetcher,
    );
    // Saída de PUT_LINE só nasce em PL/SQL — só esses pagam enable/drenagem (spec §Backend 4).
    if (outcome0.kind === 'plsql') await ensureDbmsOutput(session);
    try {
      const isQuery = outcome0.kind === 'query';
      const execOptions = {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        autoCommit: false,
        /* SELECT fica num cursor: primeira página agora, demais sob demanda. DML/DDL/PLSQL não têm grid. */
        ...(isQuery ? { resultSet: true, fetchArraySize: RESULT_PAGE_SIZE + 1 } : {}),
        ...(fetchTypeHandler ? { fetchTypeHandler } : {}),
      };
      let r: any;
      let injected = Boolean(editShape);
      /* Só os binds usados neste statement vão ao driver; o mapa é do script
         inteiro e um bind de outro statement não deve chegar ao Oracle. */
      const statementBinds = pickBinds(
        editShape ? editShape.sql : wrapExecStatement(cleaned),
        bindValues,
      );
      try {
        r = await session.conn.execute(
          editShape ? editShape.sql : wrapExecStatement(cleaned),
          statementBinds,
          execOptions,
        );
      } catch (err: any) {
        const message = String(err?.message ?? err);
        /* Injeção inválida (view/objeto sem ROWID): reexecuta a original uma vez
           e entrega o resultado read-only — erro de injeção não é erro do SQL. */
        if (injected && /ORA-00904|ORA-01445/i.test(message)) {
          editShape = null;
          editReadOnly = 'ROWID não disponível para esta consulta — resultado somente leitura.';
          r = await session.conn.execute(
            wrapExecStatement(cleaned),
            pickBinds(wrapExecStatement(cleaned), bindValues),
            execOptions,
          );
        } else {
          throw err;
        }
      }
      session.txDirty = nextTxDirty(session.txDirty, cleaned);
      const meta = (r.metaData ?? []) as any[];
      const rowIdMetaName = editShape
        ? editShape.suppliedRowId
          ? meta.find((m: any) => String(m.name).toUpperCase() === 'ROWID')?.name ?? null
          : meta.find(
              (m: any) => String(m.name).toLowerCase() === editShape!.rowIdAlias.toLowerCase(),
            )?.name ?? null
        : null;
      if (editShape && !rowIdMetaName) {
        editShape = null;
        editReadOnly = 'ROWID técnico não apareceu no resultado — resultado somente leitura.';
      }
      /* Filtra o alias técnico mesmo se o plano foi descartado depois da
         execução (ex.: ROWID não apareceu no meta), para ele nunca vazar. */
      const injectedAlias =
        shapeResult.kind === 'editable' && !shapeResult.shape.suppliedRowId
          ? shapeResult.shape.rowIdAlias
          : null;
      const visibleMeta = injectedAlias
        ? meta.filter(
            (m: any) =>
              String(m.name).toLowerCase() !== injectedAlias.toLowerCase(),
          )
        : meta;
      const numericFk = numericFkColumns(meta, fkColumns);
      const rowIdAlias = editShape ? rowIdMetaName : null;
      const rowIdRemove = editShape ? !editShape.suppliedRowId : true;
      let rows: any[];
      let fetched = 0;
      let more = false;
      let cursorId: string | undefined;
      if (isQuery) {
        if (!r.resultSet) throw new Error('O driver não devolveu um cursor para o SELECT.');
        const pager = new ResultPager(r.resultSet, RESULT_PAGE_SIZE);
        try {
          const first = await pager.nextPage();
          rows = sanitizeResultRows(first.rows, session.id, meta, lobBudget);
          normalizeFkNumbers(rows, numericFk);
          extractRowIdentity(rows, rowIdAlias, rowIdRemove);
          fetched = first.fetched;
          more = first.more;
          if (first.more) {
            cursorId = resultCursors.add({
              sessionId: session.id,
              pager,
              meta,
              numericFk,
              lobBudget,
              rowIdAlias,
              rowIdRemove,
            });
          } else {
            await pager.close();
          }
        } catch (error) {
          /* Falha antes de o cursor entrar no registry: fecha para não deixar
             um ResultSet aberto no servidor até a próxima execução. */
          await pager.close();
          throw error;
        }
      } else {
        rows = sanitizeResultRows((r.rows as any[]) ?? [], session.id, meta, lobBudget);
        normalizeFkNumbers(rows, numericFk);
      }
      const out =
        outcome0.kind === 'plsql' || session.dbmsOut === true
          ? await drainDbmsOutput(session)
          : null;
      const label =
        editTarget && shapeResult.kind === 'editable'
          ? editTargetLabel(shapeResult.shape.table, editTarget)
          : '';
      let editInfo: EditInfo | undefined;
      if (isQuery) {
        if (editShape && editTarget && editMeta && rowIdAlias) {
          const mapped = mapEditColumns(
            editShape,
            visibleMeta.map((m: any) => String(m.name)),
            [...editMeta.columnDefs.values()],
          );
          if (
            !mapped.reason &&
            Object.values(mapped.columns).some(column => column.editable)
          ) {
            const id = editRegistry.add({
              sessionId: session.id,
              table: { owner: editTarget.owner, table: editTarget.table },
              rowIdAlias,
              rowIdRemove,
              columns: mapped.columns,
            });
            editInfo = {
              id,
              editable: true,
              table: label,
              source: 'for-update',
              columns: mapped.columns,
            };
            openEdits.push({ id, info: editInfo });
          } else {
            editInfo = {
              id: '',
              editable: false,
              reason: mapped.reason ?? 'Nenhuma coluna editável neste resultado.',
              table: label,
              source: 'for-update',
              columns: mapped.columns,
            };
          }
        } else {
          editInfo = readOnlyEditInfo(
            editReadOnly ?? 'Resultado somente leitura.',
            label,
          );
        }
      }
      const tables = tablesIn(sql);
      const infoTables = editTarget
        ? [
            { owner: editTarget.owner, table: editTarget.table },
            ...tables.filter(
              t =>
                metadataKey(t.owner ?? statementSchema, t.table) !==
                metadataKey(editTarget!.owner, editTarget!.table),
            ),
          ]
        : tables;
      executed.push({
        result: {
          sql: sql.slice(0, 200),
          ok: true,
          rows,
          columns: visibleMeta.map((m: any) => m.name),
          rowsAffected: r.rowsAffected,
          outcome: outcome0,
          output: out && out.lines.length ? { lines: out.lines, capped: out.capped } : undefined,
          ...(isQuery
            ? {
                cursorId,
                pageSize: RESULT_PAGE_SIZE,
                fetched,
                more,
              }
            : {}),
        },
        meta,
        visibleMeta,
        tables,
        infoTables,
        linkTable: linkMeta ? linkTable : null,
        linkMeta: linkMeta ?? null,
        editMeta,
        ...(editInfo ? { editInfo } : {}),
        schema: statementSchema,
      });
      if (/\balter\s+session\b/i.test(cleaned)) {
        schema = await refreshSessionSchema(session);
      }
      /* COMMIT/ROLLBACK/DDL (ou ROLLBACK TO) liberam os locks: os planos
         anteriores a este ponto deixam de ser editáveis. */
      const bodyForClauses = cleaned
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/--[^\n]*/g, ' ');
      const rollbackTo = /^\s*rollback\b[\s\S]*\bto\b/i.test(bodyForClauses);
      const closes =
        txEffect(cleaned) === 'close' || rollbackTo || outcome0.kind === 'plsql';
      if (closes) {
        /* DDL (e PL/SQL que pode ter feito DDL via EXECUTE IMMEDIATE) muda o
           dicionário: sem limpar, o SELECT seguinte neste mesmo script leria
           colunas antigas do cache. Rollback também pode ter desfeito DDL. */
        metaCache.clear();
        expireOpenEdits(
          rollbackTo
            ? 'O script executou ROLLBACK TO SAVEPOINT — edições podem ter sido desfeitas.'
            : outcome0.kind === 'plsql'
              ? 'O script executou PL/SQL que pode ter cometido a transação — os locks foram liberados.'
              : 'O script executou COMMIT/ROLLBACK/DDL depois deste SELECT — os locks foram liberados.',
        );
      }
    } catch (err: any) {
      const out =
        outcome0.kind === 'plsql' || session.dbmsOut === true
          ? await drainDbmsOutput(session)
          : null;
      executed.push({
        result: {
          sql: sql.slice(0, 200),
          ok: false,
          error: err.message,
          output: out && out.lines.length ? { lines: out.lines, capped: out.capped } : undefined,
        },
        meta: [],
        visibleMeta: [],
        tables: [],
        infoTables: [],
        linkTable: null,
        linkMeta: null,
        editMeta: null,
        schema: statementSchema,
      });
      if (outcome0.kind === 'plsql') {
        expireOpenEdits(
          'O script executou PL/SQL que pode ter cometido a transação — os locks foram liberados.',
        );
      }
      break; // SQL*Plus-like: para no primeiro erro
    }
  }

  /* Metadados restantes (subqueries etc.); o linkTable de cada statement usa o
     snapshot carregado antes da execução, que é o mesmo usado no fetch. */
  const remaining: TableRef[] = [];
  const seen = new Set<string>();
  for (const e of executed) {
    const linkKey = e.linkTable
      ? metadataKey(e.linkTable.owner ?? e.schema, e.linkTable.table)
      : null;
    if (e.editMeta && e.infoTables.length) {
      const base = e.infoTables[0];
      seen.add(metadataKey(base.owner ?? e.schema, base.table));
    }
    for (const t of e.tables) {
      const owner = t.owner ?? e.schema;
      const key = metadataKey(owner, t.table);
      if (e.linkMeta && key === linkKey) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      remaining.push({ owner, table: t.table });
    }
  }
  let tableMeta = new Map<string, TableMeta>();
  if (remaining.length) {
    try {
      tableMeta = await loadTableMeta(session, remaining);
    } catch {
      /* segue apenas com os snapshots de linkTable */
    }
  }
  const results = executed.map(e => {
    const perEntry = new Map(tableMeta);
    if (e.linkMeta && e.linkTable) {
      perEntry.set(metadataKey(e.linkTable.owner ?? e.schema, e.linkTable.table), e.linkMeta);
    }
    if (e.editMeta && e.infoTables.length) {
      const base = e.infoTables[0];
      perEntry.set(metadataKey(base.owner ?? e.schema, base.table), e.editMeta);
    }
    return {
      ...e.result,
      columnInfo: columnInfo(e.visibleMeta, e.infoTables, perEntry, e.schema, e.linkTable),
      ...(e.editInfo ? { edit: e.editInfo } : {}),
    };
  });
  // A pendência vai junto: o renderer acende Commit/Rollback sem outra ida ao main.
  return { statements: results, pendingTx: session.txDirty, txClosed };
}

handleIpc('oracle:executeScript', async (
  _e,
  sessionId: string,
  script: string,
  options?: { binds?: Record<string, unknown> },
) => {
  const session = sessionOf(sessionId);
  try {
    return await withSessionOp(session, () => runExecuteScript(session, script, options));
  } catch (error) {
    /* Rejeição em qualquer ponto (substituição, falha de metadata, etc.) não
       pode deixar cursor/result set da execução anterior vivo no servidor. */
    await resultCursors.closeSession(session.id);
    lobRegistry.dropSession(session.id);
    editRegistry.dropSession(session.id);
    throw error;
  }
});

/* Próxima página do scroll da SQL Window. O cursor pertence à sessão que o
   abriu; qualquer falha de fetch o encerra e pede uma nova execução — nunca
   fica um cursor meio-vivo no registry. */
handleIpc('oracle:resultPage', async (_e, request: ResultCursorRequest) => {
  const req = request ?? {};
  const { session, cursorId, entry } = cursorRequest(req);
  try {
    return await entry.pager.runExclusive(async () => {
      const page = await entry.pager.nextPage(
        typeof req.pageSize === 'number' ? req.pageSize : undefined,
      );
      const rows = sanitizeResultRows(page.rows, session.id, entry.meta ?? [], entry.lobBudget);
      normalizeFkNumbers(rows, entry.numericFk ?? []);
      extractRowIdentity(rows, entry.rowIdAlias ?? null, entry.rowIdRemove !== false);
      if (!page.more) await resultCursors.close(cursorId);
      return { rows, fetched: page.fetched, more: page.more };
    });
  } catch (error) {
    if (!isCursorBusy(error)) await resultCursors.close(cursorId);
    throw cursorFailure(error);
  }
});

// Exportação da grade de resultados — docs/GUIDELINES.md O renderer já tem as linhas
// exibidas (o grid é alimentado por uma execução anterior); aqui só serializamos
// e gravamos em streaming no caminho escolhido no diálogo nativo. Nenhum SQL roda.
type ResultExportRequest = {
  format?: unknown;
  columns?: unknown;
  rows?: unknown;
  includeHeader?: unknown;
  /** Token de results:pickExportPath (destino escolhido antes da formatação). */
  token?: unknown;
  /** Exporta todas as linhas do cursor em vez do array já carregado. */
  cursorId?: unknown;
  sessionId?: unknown;
};

/** Exportações em voo por token; `results:cancelExport` aborta o stream. */
const exportCancels = new Map<string, AbortController>();

/** Itera o cursor do servidor em páginas, sanitizando cada lote como o grid. */
async function* cursorExportRows(
  sessionId: string,
  entry: CursorEntry,
): AsyncGenerator<Record<string, unknown>> {
  yield* iteratePagerRows(entry.pager, RESULT_PAGE_SIZE, rows => {
    const sanitized = sanitizeResultRows(rows, sessionId, entry.meta ?? [], entry.lobBudget);
    normalizeFkNumbers(sanitized, entry.numericFk ?? []);
    extractRowIdentity(sanitized, entry.rowIdAlias ?? null, entry.rowIdRemove !== false);
    return sanitized;
  });
}

/* Destino de exportação escolhido antes de formatar as linhas. O renderer só
   recebe um token opaco; o caminho nunca volta pelo IPC (evita path cru). */
const exportTargets = new Map<string, { path: string; format: string; at: number }>();
let exportTargetSeq = 0;
async function pickExportTarget(format: ExportFormat): Promise<string | null> {
  let dir = '';
  try { dir = app.getPath('downloads'); } catch {}
  if (!dir) dir = app.getPath('home');
  const meta = EXPORT_META[format];
  const opts: SaveDialogOptions = {
    title: `Exportar resultados — ${meta.label}`,
    defaultPath: path.join(dir, defaultExportFileName(format)),
    filters: [{ name: meta.label, extensions: [meta.extension] }],
  };
  const win = dialogWindow();
  const picked = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (picked.canceled || !picked.filePath) return null;
  return ensureExportExtension(picked.filePath, format);
}
handleIpc('results:pickExportPath', async (_e, request: { format?: string }) => {
  const format = String(request?.format ?? '').toLowerCase();
  if (!isExportFormat(format)) {
    throw new Error(`Formato de exportação inválido: ${format || '(vazio)'}`);
  }
  const target = await pickExportTarget(format);
  if (!target) return { canceled: true };
  const now = Date.now();
  for (const [token, entry] of exportTargets) {
    if (now - entry.at > 5 * 60_000) exportTargets.delete(token);
  }
  const token = `export-${++exportTargetSeq}`;
  exportTargets.set(token, { path: target, format, at: now });
  return { canceled: false, token };
});
handleIpc('results:cancelExport', async (_e, request: { token?: unknown }) => {
  const token = String(request?.token ?? '');
  const controller = exportCancels.get(token);
  if (!controller) return { canceled: false };
  controller.abort();
  exportCancels.delete(token);
  return { canceled: true };
});
handleIpc('results:exportFile', async (_e, request: ResultExportRequest) => {
  const format = String(request?.format ?? '').toLowerCase();
  if (!isExportFormat(format)) {
    throw new Error(`Formato de exportação inválido: ${format || '(vazio)'}`);
  }
  const columns = Array.isArray(request?.columns) ? request.columns.map(column => String(column)) : [];
  if (!columns.length) throw new Error('O resultado não possui colunas para exportar.');
  const cursorId = String(request?.cursorId ?? '');
  const sessionId = String(request?.sessionId ?? '');
  let cursorEntry: CursorEntry | null = null;
  let cursorSessionId = '';
  if (cursorId) {
    if (!sessionId) throw new Error('Sessão do cursor não informada.');
    const session = sessionOf(sessionId);
    cursorSessionId = session.id;
    cursorEntry = resultCursors.get(cursorId, session.id);
  }
  const rows = cursorEntry
    ? []
    : Array.isArray(request?.rows)
      ? request.rows
          .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object' && !Array.isArray(row))
          .map(row => row as Record<string, unknown>)
      : [];

  let target: string;
  if (request?.token) {
    const entry = exportTargets.get(String(request.token));
    if (!entry || entry.format !== format) {
      throw new Error('Destino de exportação expirado — escolha o arquivo novamente.');
    }
    exportTargets.delete(String(request.token));
    target = entry.path;
  } else {
    const picked = await pickExportTarget(format);
    if (!picked) return { canceled: true };
    target = picked;
  }

  const token = request?.token ? String(request.token) : '';
  const controller = new AbortController();
  let closeCursor = Boolean(cursorEntry);
  if (token) exportCancels.set(token, controller);
  const onProgress = (count: number, bytes: number) => {
    const win = getMainWindow();
    if (!token || !win || win.isDestroyed()) return;
    win.webContents.send('results:exportProgress', { token, rows: count, bytes });
  };
  try {
    const summary = cursorEntry
      ? await cursorEntry.pager.runExclusive(async () => {
          const entry = cursorEntry as CursorEntry;
          return writeResultFile(
            target,
            {
              format,
              columns,
              rows: cursorExportRows(cursorSessionId, entry),
              includeHeader: request.includeHeader !== false,
            },
            { signal: controller.signal, onProgress },
          );
        })
      : await writeResultFile(
          target,
          {
            format,
            columns,
            rows,
            includeHeader: request.includeHeader !== false,
          },
          { signal: controller.signal, onProgress },
        );
    return {
      canceled: false,
      format,
      path: target,
      ...summary,
      cursorConsumed: Boolean(cursorEntry),
    };
  } catch (error) {
    if (String((error as any)?.name) === 'AbortError') return { canceled: true };
    if (cursorEntry) {
      if (isCursorBusy(error)) closeCursor = false;
      throw cursorFailure(error);
    }
    throw error;
  } finally {
    if (token) exportCancels.delete(token);
    if (cursorEntry && closeCursor) await resultCursors.close(cursorId);
  }
});
