import { app, BrowserWindow, dialog, ipcMain, Menu, shell, webContents } from 'electron';
import type { IpcMainInvokeEvent, MenuItemConstructorOptions, OpenDialogOptions, SaveDialogOptions, WebContents } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import util from 'node:util';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import oracledb from 'oracledb';
import * as connStore from './connections-store';
import { migrateUserDataDir } from './userDataMigration';
import { killUserSession, listActiveSessions } from './sessionBrowser';
import { nextTxDirty, txEffect } from './tx-state';
import { statementOutcome } from './statement-outcome';
import { splitScript } from './sqlSplit';
import { assertIpcChannel, validateIpcArgs } from './ipcSchema';
import { SqlFileWatcher, createNodeSqlWatchAdapter } from './sqlWatcher';
import { buildCompileDdl } from './compileDdl';
import { pickBinds } from './sqlBinds';
import { wrapExecStatement } from './exec-wrap';
import { ensureDbmsOutput, drainDbmsOutput } from './dbms-output';
import { simpleProjectionTable } from './linkShape';
import { catalogColumnType } from './catalogType';
import { readSchemaDiagram } from './schemaDiagram';
import { readViewJoinGraph } from './viewJoinGraph';
import { clearCallParseCache, readCallExpansion, readCallGraph } from './plsqlCallGraph';
import {
  editShapeFor,
  extractRowIdentity,
  mapEditColumns,
  type EditShape,
} from './editShape';
import { EditExpiredError, EditRegistry } from './editRegistry';
import {
  buildBlobUpdate,
  buildRefreshSelect,
  buildUpdate,
  validateEditValue,
  CLOB_EDIT_MAX_CHARS,
} from './editValues';
import { BlobFileRegistry, BLOB_FILE_MAX_BYTES } from './blobFiles';
import type { EditColumn, EditInfo, EditPlan, PostCellRequest, PostCellResult } from './editTypes';
import {
  buildTableMeta,
  columnKeyInfo,
  isNumericDbType,
  metadataKey,
  normalizeFkNumbers,
  uniqueTableRefs,
  type ColumnRow,
  type ConstraintRow,
  type TableMeta,
} from './fkMeta';
import { parsePackageSpec, type PackageMember, type PackageParameter } from './packageMembers';
import { isLobRef, extensionForMime, LOB_BLOB_PREVIEW_MAX_BYTES, suggestedLobFileName, type LobRef } from './lobContent';
import { lobRegistry, type LobEntry } from './lobRegistry';
import {
  LOB_EXPIRED_MESSAGE,
  LOB_PREVIEW_MAX_CHARS,
  readBlobPreview,
  readLobPreview,
  readLobText,
  sniffLobMime,
  writeLobFile,
} from './lob-io';
import { replaceLobCells, type LobBudget } from './lobRows';
import {
  EXPORT_META,
  defaultExportFileName,
  ensureExportExtension,
  isExportFormat,
  writeResultFile,
  type ExportFormat,
} from './result-export';
import { DebugRegistry } from './debug/debugRegistry';
import {
  compileDependenciesForDebug,
  compileForDebug,
} from './debug/compileForDebug';
import { withDebugSessionSettings } from './debug/sessionCompile';
import {
  closeAllDebugSessions,
  continueDebugSession,
  continueDebugSessionWithSkip,
  debugBacktrace,
  debugBreakpoint,
  debugOerBreakpoint,
  debugVariables,
  startDebugSession,
  stopDebugSession,
  type DebugBreakpointOp,
  type DebugConnectionHandle,
  type DebugContinueWithSkipResult,
  type DebugSessionEntry,
  type StartDebugInput,
} from './debug/debugSession';
import { paramDescriptors } from './debug/params';
import { preflight } from './debug/preflight';
import { readTransactionOpen, type TransactionState } from './debug/transaction';
import {
  debugLeakWarning,
  installDebugReloadGuard,
  isCommunicationError,
  shutdownSequence,
} from './debug/robustness';
import {
  DEBUG_BREAKFLAGS,
  DEBUG_INFO_DEFAULT,
  DEBUG_INFO_OER,
  DebugError,
  breakflagsForDebugCommand,
  mapOracleDebugError,
  packageArgumentType,
  packageMode,
  type BreakpointSpec,
  type ProgramRef,
} from './debug/shared';
import { buildTargetCall, type TargetValue } from './debug/target';
import { listTnsAliases, parseTnsnames, readTnsnamesFile } from './tnsnames';
import {
  prepareConnectionTarget as resolveDriverTarget,
  type DriverTarget,
} from './connectionTarget';
import {
  OracleClientError,
  findEarlierClientLibrary,
  initThickClient,
  planLinuxReexec,
  resolveClientDir,
} from './oracleClient';
import { oracleConfigFiles, prepareOracleConfigDir } from './oracleConfig';
import { driverConnectOptions } from './connectionOptions';
import {
  buildExplorerGroupBatchQuery,
  buildExplorerObjectCountsQuery,
  buildExplorerObjectsQuery,
  explorerTotalForType,
  normalizeExplorerType,
} from './explorerObjects';
import {
  RESULT_CURSOR_BUSY,
  RESULT_CURSOR_EXPIRED,
  RESULT_PAGE_SIZE,
  ResultCursorRegistry,
  ResultPager,
  iteratePagerRows,
  type CursorEntry,
} from './resultCursor';

/* O app é iniciado em dev como `electron dist-electron/main.js`, sem carregar o
   package.json; sem nome explícito, o Electron usaria "Electron" e um userData
   diferente do app empacotado (perdendo connections.json). Fixa o mesmo diretório
   em dev e produção. */
app.setName('octobase');

/* Preserva connections.json e demais dados do rebrand: se o userData antigo
   (query-craft/QueryCraft) existe e o novo ainda não, renomeia uma única vez.
   Roda antes de whenReady; nunca sobrescreve um octobase existente. */
try {
  const { migratedFrom } = migrateUserDataDir(app.getPath('appData'), {
    exists: candidate => fs.existsSync(candidate),
    rename: (from, to) => fs.renameSync(from, to),
  });
  if (migratedFrom) console.info(`[octobase] userData migrado de ${migratedFrom}`);
} catch (error) {
  console.warn('[octobase] não foi possível migrar o userData legado; seguindo com o novo.', error);
}

/* O modo é sempre thick (PRD-003). A inicialização acontece em app.whenReady,
   antes de criar a janela e antes de qualquer IPC de conexão. Não existe flag
   de modo nem fallback para thin. */

type ConnParams = {
  user: string;
  password: string;
  connectString: string; // host:port/service | TNS alias | EZCONNECT
  privilege?: number; // oracledb.SYSDBA / SYSOPER
};

/* Aba Dados de uma tabela: primeira página; o grid também para em 500 linhas. */
const TABLE_DATA_ROW_CAP = 500;
/* LOBs acionáveis por execução da SQL Window. O registry guarda 5.000 handles
   por sessão; 4.000 deixa folga e cobre as primeiras 2.000 linhas carregadas
   (até dois LOBs por linha). O restante vira <CLOB>/<BLOB> não acionável. */
const RESULT_LOB_BUDGET = 4000;

/* Identificador provisório das sessões abertas pelo app no v$session.
   O nome do produto pode mudar: altere apenas estas constantes (e a documentação). */
/** Só o próprio app (file:// na build ou a URL do Vite no dev) pode invocar IPC. */
function isTrustedSenderUrl(url: string): boolean {
  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) return url.startsWith(dev);
  return url.startsWith('file://');
}

function senderUrl(event: IpcMainInvokeEvent): string {
  try {
    return event.senderFrame?.url || event.sender.getURL() || '';
  } catch {
    return '';
  }
}

/** Registro de IPC com validação de origem e schema runtime dos payloads (M18). */
function handleIpc(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => any,
): void {
  assertIpcChannel(channel);
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSenderUrl(senderUrl(event))) {
      throw new Error(`IPC bloqueado para documento não confiável (${channel}).`);
    }
    validateIpcArgs(channel, args);
    return listener(event, ...args);
  });
}

/* Alteração externa do .sql (M10): um watcher por assinante do renderer; o push
   vai para o webContents que registrou o arquivo. */
const sqlFileWatcher = new SqlFileWatcher(
  createNodeSqlWatchAdapter(),
  (subscriberId, notice) => {
    const target = webContents.fromId(subscriberId);
    if (target && !target.isDestroyed()) target.send('files:sqlChanged', notice);
  },
);
const sqlWatchSenders = new Set<number>();

const OCTOBASE_MODULE = 'OctoBase';
const OCTOBASE_CLIENT_PREFIX = 'octobase';

/* Uma sessão Oracle por aba de execução:
   cada SQL Window tem sessão, schema e transação próprios. A mesma conexão salva
   pode ter várias sessões simultâneas — abrir B nunca derruba A. */
type OracleSession = {
  id: string;
  connectionId: string | null;
  conn: any;
  /** Privilégio com que esta sessão foi aberta (não acompanha edição da conexão). */
  privilege: string;
  /** Usuário + connect string no momento da abertura; detecta conexão editada. */
  connectionFingerprint: string | null;
  /** Schema corrente (USER) — resolve tabela sem owner no FROM para achar PK/FK. */
  schema: string;
  /** Schema corrente rastreado (muda com ALTER SESSION SET CURRENT_SCHEMA). */
  currentSchema: string;
  /* Guarda de transação pendente (CONNECTIONS.md §7): verbo do statement decide se a
     sessão fica devendo commit. O renderer usa a mesma pendência para acender
     Commit/Rollback no topbar — a regra fica em electron/tx-state.ts. */
  txDirty: boolean;
  /* DBMS_OUTPUT: undefined = ainda não tentado; true = ativo; false = degradado.
     Contrato em electron/dbms-output.ts. */
  dbmsOut?: boolean;
  /** Fila de operações lógicas da sessão (post/execução/commit/rollback/close). */
  opQueue: Promise<unknown>;
};

const sessions = new Map<string, OracleSession>();
/* Cursores de resultado abertos por sessão (paginação por scroll da SQL Window). */
const resultCursors = new ResultCursorRegistry();
/* Planos de edição in-cell por sessão (token opaco para o renderer). */
const editRegistry = new EditRegistry();
/* Arquivos escolhidos no diálogo nativo do BLOB (token de uso único). */
const blobFileRegistry = new BlobFileRegistry();
let sessionSeq = 0;

function nextSessionId(): string {
  sessionSeq += 1;
  return `s-${Date.now().toString(36)}-${sessionSeq}`;
}

type OracleSessionKind =
  | 'tab'
  | 'program'
  | 'direct'
  | 'debug'
  | 'test'
  | 'compile'
  | 'sessions'
  | 'metadata'
  | 'diagram'
  | 'command';

/* MODULE/ACTION/CLIENT_IDENTIFIER/CLIENT_INFO são bytes no servidor; cortar por
   bytes evita ORA-06502 em nomes com acentos, sem quebrar o UTF-8. */
function truncateOracleText(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let out = '';
  for (const ch of value) {
    if (Buffer.byteLength(out + ch, 'utf8') > maxBytes) break;
    out += ch;
  }
  return out;
}

/* Marca a sessão para que ela apareça no v$session como OctoBase. É
   best-effort: pacote sem EXECUTE ou versão antiga não pode derrubar a conexão. */
async function identifyOracleSession(
  conn: any,
  opts: { kind: OracleSessionKind; sessionId?: string; connectionName?: string | null },
): Promise<void> {
  const action = truncateOracleText({
    tab: 'SQL Window',
    program: 'Program Window',
    direct: 'Direct logon',
    debug: 'DBMS_DEBUG',
    test: 'Connection test',
    /* Ações de contexto do Explorer (Compilar/Dropar): DDL curto numa sessão
       transitória — "another session will be used for compilations" (§3.2). */
    compile: 'Compile',
    sessions: 'Active Sessions',
    /* Sessão read-only do Object Browser/Explorer (main connection). */
    metadata: 'Explorer',
    /* Sessão da aba do diagrama ER: só SELECTs de dicionário. */
    diagram: 'Diagram',
    /* Console SQL*Plus-like com sessão própria. */
    command: 'Command Window',
  }[opts.kind], 32);
  const suffix = opts.sessionId ?? (opts.kind === 'test' ? `test-${Date.now().toString(36)}` : opts.kind);
  const clientIdentifier = truncateOracleText(`${OCTOBASE_CLIENT_PREFIX}:${suffix}`, 64);
  const clientInfo = truncateOracleText(opts.connectionName ?? '', 64);
  try {
    await conn.execute(
      `begin
         dbms_application_info.set_module(:module, :action);
         dbms_application_info.set_client_info(:client_info);
         dbms_session.set_identifier(:client_identifier);
       end;`,
      {
        module: OCTOBASE_MODULE,
        action,
        client_info: clientInfo,
        client_identifier: clientIdentifier,
      },
    );
  } catch (e: any) {
    console.warn('[oracle] identificação da sessão indisponível:', e?.message ?? String(e));
  }
}

function sessionOf(sessionId: string | null | undefined): OracleSession {
  const s = sessionId ? sessions.get(String(sessionId)) : undefined;
  if (!s) throw new Error('Sessão não encontrada — a aba de execução pode ter sido fechada.');
  return s;
}

function sessionsForConnection(connectionId: string): OracleSession[] {
  return [...sessions.values()].filter(s => s.connectionId === connectionId);
}

/** Serializa operações lógicas da mesma sessão (post, execução, commit,
    rollback, fechamento). `getRows` de página fica fora: o driver já serializa
    no nível da conexão. */
function withSessionOp<T>(
  session: OracleSession,
  work: () => Promise<T>,
): Promise<T> {
  const next = session.opQueue.then(work, work);
  session.opQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/* ---------------------- Explorer: sessão de metadados ----------------------
 * O Object Browser usa a main connection, fora da sessão das SQL
 * Windows. Aqui há uma sessão read-only lazy por conexão salva: o Explorer não
 * espera uma query longa/transação da aba e mantém o dicionário quente.
 * Sem senha salva (ou conexão direta), cai para a sessão da aba. */
type MetadataSession = {
  connectionId: string;
  conn: any;
  fingerprint: string;
  user: string;
  lastUsed: number;
};

const metadataSessions = new Map<string, MetadataSession>();
const metadataOpening = new Map<string, Promise<MetadataSession | null>>();
const metadataFallbackLogged = new Set<string>();
/* Depois de falhar (sem senha/erro), não tenta abrir de novo a cada leitura. */
const metadataCooldown = new Map<string, number>();
const METADATA_RETRY_MS = 60_000;

async function ensureMetadataSession(
  session: OracleSession,
  password?: string,
): Promise<MetadataSession | null> {
  const connectionId = session.connectionId;
  if (!connectionId) return null;
  const saved = connStore.get(connectionId);
  if (!saved) return null;
  const fingerprint = connectionFingerprint(saved.user, saved.connectString);
  /* A aba foi aberta antes de a conexão salva ser editada: não mistura alvos. */
  if (session.connectionFingerprint && session.connectionFingerprint !== fingerprint) {
    return null;
  }
  const cooldownUntil = metadataCooldown.get(connectionId) ?? 0;
  if (cooldownUntil > Date.now()) return null;

  const existing = metadataSessions.get(connectionId);
  if (existing) {
    if (existing.fingerprint === fingerprint) {
      existing.lastUsed = Date.now();
      return existing;
    }
    metadataSessions.delete(connectionId);
    try {
      await existing.conn.close();
    } catch {
      /* já caiu */
    }
  }

  const openingKey = `${connectionId}\u0000${fingerprint}`;
  const inFlight = metadataOpening.get(openingKey);
  if (inFlight) return inFlight;

  const promise = (async (): Promise<MetadataSession | null> => {
    try {
      const opened = await openDebugConnection(connectionId, password, {
        /* Teto generoso: dicionários enormes podem passar de 15s. */
        callTimeout: 60000,
        privilege: session.privilege,
      });
      if (opened.status !== 'connected') {
        metadataCooldown.set(connectionId, Date.now() + METADATA_RETRY_MS);
        if (!metadataFallbackLogged.has(connectionId)) {
          metadataFallbackLogged.add(connectionId);
          console.warn(
            `[explorer] metadata session fallback (${opened.status}) for ${connectionId}`,
          );
        }
        return null;
      }
      try {
        await identifyOracleSession(opened.conn, {
          kind: 'metadata',
          connectionName: saved.name,
        });
      } catch {
        /* identificação best-effort */
      }
      const meta: MetadataSession = {
        connectionId,
        conn: opened.conn,
        fingerprint,
        user: String(saved.user || '').toUpperCase(),
        lastUsed: Date.now(),
      };
      metadataSessions.set(connectionId, meta);
      console.log(`[explorer] metadata session opened for ${connectionId}`);
      return meta;
    } catch (e: any) {
      metadataCooldown.set(connectionId, Date.now() + METADATA_RETRY_MS);
      if (!metadataFallbackLogged.has(connectionId)) {
        metadataFallbackLogged.add(connectionId);
        console.warn(
          `[explorer] metadata session unavailable for ${connectionId}: ${String(e?.message ?? e)}`,
        );
      }
      return null;
    }
  })();
  const cleanup = () => {
    if (metadataOpening.get(openingKey) === promise) metadataOpening.delete(openingKey);
  };
  void promise.then(cleanup, cleanup);
  metadataOpening.set(openingKey, promise);
  return promise;
}

async function closeMetadataSession(connectionId: string): Promise<void> {
  metadataFallbackLogged.delete(connectionId);
  metadataCooldown.delete(connectionId);
  /* Se a sessão está sendo aberta, espera para não deixar conexão órfã. */
  const pending = [...metadataOpening.entries()]
    .filter(([key]) => key.startsWith(`${connectionId}\u0000`))
    .map(([, promise]) => promise);
  if (pending.length) await Promise.allSettled(pending);
  const meta = metadataSessions.get(connectionId);
  if (!meta) return;
  metadataSessions.delete(connectionId);
  try {
    await meta.conn.close();
  } catch {
    /* já caiu */
  }
}

/** Conexão usada pelas leituras do Explorer. `preferTab` evita pagar a abertura
 *  da sessão de metadados na primeira contagem: usa a aba (já aberta) e abre a
 *  metadata em background para as páginas seguintes. */
async function getExplorerConnection(
  session: OracleSession,
  opts: { preferTab?: boolean } = {},
): Promise<any> {
  if (!session.connectionId) return session.conn;
  if (opts.preferTab) {
    const existing = metadataSessions.get(session.connectionId);
    if (existing) {
      const saved = connStore.get(session.connectionId);
      const fingerprint = saved
        ? connectionFingerprint(saved.user, saved.connectString)
        : null;
      if (
        saved &&
        existing.fingerprint === fingerprint &&
        (!session.connectionFingerprint || session.connectionFingerprint === fingerprint)
      ) {
        return existing.conn;
      }
    }
    void ensureMetadataSession(session);
    return session.conn;
  }
  const meta = await ensureMetadataSession(session);
  return meta?.conn ?? session.conn;
}

function isOracleConnectionError(error: any): boolean {
  const text = `${String(error?.code ?? '')} ${String(error?.message ?? error ?? '')}`;
  return /ORA-03113|ORA-03114|ORA-03135|ORA-01041|ORA-12537|ORA-12547|ORA-12570|ORA-12571|ORA-12170|NJS-040|NJS-500|NJS-503|NJS-506/i.test(
    text,
  );
}

/** Executa uma leitura do Explorer na conexão de metadados; se ela caiu, fecha
 *  e repete uma vez na sessão da aba (sem trocar o cache). */
async function runExplorerQuery<T>(
  session: OracleSession,
  preferTab: boolean,
  run: (conn: any) => Promise<T>,
): Promise<T> {
  const conn = await getExplorerConnection(session, { preferTab });
  try {
    return await run(conn);
  } catch (e) {
    if (conn !== session.conn && isOracleConnectionError(e)) {
      if (session.connectionId) await closeMetadataSession(session.connectionId);
      return run(session.conn);
    }
    throw e;
  }
}

/** Leitura de dicionário com sessão de metadados (fallback: aba). As seções
 *  capturam o erro e o devolvem no payload; se for queda de conexão da
 *  metadata, relança para o retry na sessão da aba. */
function onDictionary<T>(
  session: OracleSession,
  preferTab: boolean,
  run: (s: OracleSession) => Promise<T>,
): Promise<T> {
  return runExplorerQuery(session, preferTab, async conn => {
    const result = await run({ ...session, conn });
    const errorText =
      result && typeof result === 'object' && 'error' in (result as any)
        ? String((result as any).error ?? '')
        : '';
    if (errorText && isOracleConnectionError({ message: errorText })) {
      throw new Error(errorText);
    }
    return result;
  });
}

/* ------------------- Explorer: cache por conexão e paginação ----------------
 * O Object Browser consulta uma pasta por vez e lê o resultado em
 * memória. O Explorer do OctoBase lista por tipo, mas
 * compartilha a página por conexão para que N abas não repitam a consulta.
 * DDL invalida explicitamente (`oracle:objectsInvalidate`, docs/GUIDELINES.md).
 */
type ExplorerRow = [string, string, string, string, string | null];
type ExplorerPage = { rows: ExplorerRow[] };
type ExplorerCounts = Record<string, number>;

/* O Object Browser mantém a listagem em memória até o Refresh manual. O TTL é
   só uma rede de segurança para DDL externo; DDL/compile/refresh do app invalidam. */
const EXPLORER_CACHE_TTL_MS = 5 * 60_000;
const EXPLORER_CACHE_MAX = 64;
const EXPLORER_DEFAULT_LIMIT = 150;
/* Alinhado ao renderer: a lista não é virtualizada; acima disso, filtrar. */
const EXPLORER_MAX_LIMIT = 600;

const explorerRowsCache = new Map<string, { value: ExplorerPage; at: number }>();
const explorerCountsCache = new Map<string, { value: ExplorerCounts; at: number }>();
const explorerRowsInflight = new Map<string, Promise<ExplorerPage>>();
const explorerCountsInflight = new Map<string, Promise<ExplorerCounts>>();
let explorerCacheEpoch = 0;

function explorerCacheKey(parts: Array<string | number>): string {
  return parts.map(part => String(part)).join('\u0000');
}

function cacheGet<T>(map: Map<string, { value: T; at: number }>, key: string): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > EXPLORER_CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet<T>(map: Map<string, { value: T; at: number }>, key: string, value: T): void {
  if (map.size >= EXPLORER_CACHE_MAX && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { value, at: Date.now() });
}

function clearExplorerCache(connectionId?: string | null): void {
  explorerCacheEpoch += 1;
  if (!connectionId) {
    explorerRowsCache.clear();
    explorerCountsCache.clear();
    explorerRowsInflight.clear();
    explorerCountsInflight.clear();
    return;
  }
  const prefix = `${connectionId}\u0000`;
  for (const map of [explorerRowsCache, explorerCountsCache]) {
    for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
  }
  for (const map of [explorerRowsInflight, explorerCountsInflight]) {
    for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
  }
}

function clampExplorerLimit(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return EXPLORER_DEFAULT_LIMIT;
  return Math.min(EXPLORER_MAX_LIMIT, Math.max(1, Math.trunc(n)));
}

async function loadExplorerCounts(
  key: string,
  run: () => Promise<ExplorerCounts>,
): Promise<ExplorerCounts> {
  const cached = cacheGet(explorerCountsCache, key);
  if (cached) return cached;
  const running = explorerCountsInflight.get(key);
  if (running) return running;

  const epoch = explorerCacheEpoch;
  const promise = run().then(value => {
    if (epoch === explorerCacheEpoch) cacheSet(explorerCountsCache, key, value);
    return value;
  });
  const cleanup = () => {
    if (explorerCountsInflight.get(key) === promise) explorerCountsInflight.delete(key);
  };
  void promise.then(cleanup, cleanup);
  explorerCountsInflight.set(key, promise);
  return promise;
}

async function loadExplorerRows(
  key: string,
  run: () => Promise<ExplorerPage>,
): Promise<ExplorerPage> {
  const cached = cacheGet(explorerRowsCache, key);
  if (cached) return cached;
  const running = explorerRowsInflight.get(key);
  if (running) return running;

  const epoch = explorerCacheEpoch;
  const promise = run().then(value => {
    if (epoch === explorerCacheEpoch) cacheSet(explorerRowsCache, key, value);
    return value;
  });
  const cleanup = () => {
    if (explorerRowsInflight.get(key) === promise) explorerRowsInflight.delete(key);
  };
  void promise.then(cleanup, cleanup);
  explorerRowsInflight.set(key, promise);
  return promise;
}

/** Contexto comum das duas leituras do Explorer (contagens e página): owner
 *  fixo da sessão, fonte USER_OBJECTS/ALL_OBJECTS e chave de cache. */
function explorerReadContext(
  session: OracleSession,
  name: string,
): { owner: string; countsKey: string; cacheScope: string } {
  const owner = String(session.schema || '');
  const connectionKey = session.connectionId ?? session.id;
  /* O fingerprint (user@connect string) separa o cache quando a conexão salva
     é editada e uma nova aba abre com o mesmo id para outro alvo. A fonte é
     sempre ALL_OBJECTS com owner fixo: a metadata session e a sessão da aba
     devolvem o mesmo resultado, independentemente de CURRENT_SCHEMA. */
  const cacheScope = `${connectionKey}\u0000${session.connectionFingerprint ?? ''}`;
  return {
    owner,
    countsKey: explorerCacheKey([cacheScope, owner, name]),
    cacheScope,
  };
}

function readExplorerCounts(
  session: OracleSession,
  owner: string,
  name: string,
  countsKey: string,
  preferTab = true,
): Promise<ExplorerCounts> {
  return loadExplorerCounts(countsKey, () =>
    runExplorerQuery(session, preferTab, async conn => {
      const query = buildExplorerObjectCountsQuery({ owner, name, userObjects: false });
      const r = await conn.execute(query.sql, query.binds, {
        outFormat: oracledb.OUT_FORMAT_ARRAY,
        fetchArraySize: 128,
      });
      const out: ExplorerCounts = {};
      for (const row of (r.rows as any[]) ?? []) {
        const objectType = String(row?.[0] ?? '');
        if (objectType) out[objectType] = Number(row?.[1] ?? 0) || 0;
      }
      return out;
    }),
  );
}

async function closeSession(s: OracleSession): Promise<void> {
  sessions.delete(s.id);
  /* Cursores de resultado da aba: sem isso, fechar a aba deixaria o cursor
     aberto no servidor até o processo encerrar. */
  await resultCursors.closeSession(s.id);
  lobRegistry.dropSession(s.id);
  editRegistry.dropSession(s.id);
  blobFileRegistry.dropSession(s.id);
  /* Última aba da conexão: o cache de metadados não sobrevive à reconexão.
     Direct logon não tem connectionId; a chave usa o id da sessão. */
  if (s.connectionId) {
    if (sessionsForConnection(s.connectionId).length === 0) {
      clearExplorerCache(s.connectionId);
      /* Não bloqueia o fechamento da aba esperando o socket da metadata; o
         shutdown e as ações explícitas de conexão aguardam o close. */
      void closeMetadataSession(s.connectionId);
    }
  } else {
    clearExplorerCache(s.id);
  }
  try {
    await s.conn.close();
  } catch {
    /* conexão já caiu: a sessão continua removida do registry */
  }
}

async function closeSessions(list: OracleSession[]): Promise<void> {
  /* Falha de uma sessão não pode impedir o fechamento das demais (PRD-006).
     Cada sessão entra na própria fila para um post em voo terminar antes do
     close (o Oracle faria rollback implícito do mesmo jeito). */
  await Promise.allSettled(
    list.map(session => withSessionOp(session, () => closeSession(session))),
  );
}

/** Identidade do alvo salvo; impede que um Kill use uma conexão editada. */
function connectionFingerprint(user: string, connectString: string): string {
  return `${user}\u0000${connectString}`;
}

function privValue(p: string | undefined): number | undefined {
  if (p === 'sysdba') return (oracledb as any).SYSDBA;
  if (p === 'sysoper') return (oracledb as any).SYSOPER;
  return undefined;
}

/* Alvo da conexão → opções do driver. A resolução de alias mora em
   connectionTarget.ts para que open/test/debug/DDL compartilhem o mesmo caminho
   e o invariante seja testável (PRD-002/PRD-003). */
function prepareConnectionTarget(input: connStore.TargetInput): DriverTarget {
  return resolveDriverTarget(connStore.targetOf(input));
}

/* ===================== Oracle Client thick (PRD-003) ===================== */

type OracleClientState =
  | {
      ok: true;
      libDir: string;
      configDir: string;
      version: string;
      source: string;
      configWarning?: string;
    }
  | {
      ok: false;
      code: string;
      message: string;
      libDir: string;
      configDir: string;
      configWarning?: string;
      missing: string[];
      expected: string[];
    };

let oracleClientState: OracleClientState | null = null;

/** Guard único dos IPCs que podem abrir conexão; nunca cai para thin. */
function assertOracleClientReady(): void {
  if (oracleClientState?.ok) return;
  if (!oracleClientState) {
    throw new OracleClientError(
      'E_ORACLE_CLIENT_PENDING',
      'O Oracle Instant Client ainda não foi inicializado. Aguarde o startup do aplicativo.',
    );
  }
  throw new OracleClientError(oracleClientState.code, oracleClientState.message, {
    libDir: oracleClientState.libDir,
    missing: oracleClientState.missing,
  });
}

function oracleClientIssue(): string | null {
  if (oracleClientState?.ok) return null;
  return oracleClientState?.message ?? 'O Oracle Instant Client ainda não foi inicializado.';
}

/* ------------------------------- Debugger -------------------------------- */
/* PRD-002: registry por aba + abertura de sessões alvo/supervisora com
   callTimeout=0 e identificação `octobase:debug-target:<debugId>` /
   `octobase:debug-sup:<debugId>` (FR-3). Nada de UI aqui. */
const debugRegistry = new DebugRegistry<DebugSessionEntry>();
const DEBUG_SYNC_TIMEOUT_MS = 30000;
const DEBUG_TEARDOWN_TIMEOUT_MS = 3000;
/** Teto da checagem de transação aberta (B6): best-effort, não atrasa o Stop. */
const DEBUG_TRANSACTION_TIMEOUT_MS = 2000;

type OpenedConnection =
  | { status: 'connected'; conn: any; name: string | null }
  | { status: 'need-password' }
  | { status: 'not-found' };

async function openDebugConnection(
  connectionId: string,
  password?: string,
  opts?: { callTimeout?: number; privilege?: string },
): Promise<OpenedConnection> {
  assertOracleClientReady();
  const target = connStore.resolve(connectionId, password);
  if (!target) return { status: 'not-found' };
  if (!target.password) return { status: 'need-password' };
  const conn = await oracledb.getConnection(
    driverConnectOptions(
      prepareConnectionTarget(connStore.targetInputOf(target.rec)),
      target.rec.user,
      target.password,
      privValue(opts?.privilege ?? target.rec.privilege),
    ),
  );
  // Alvo/supervisora: requisições de debug (SYNCHRONIZE/CONTINUE) são longas
  // por contrato (FR-3). Conexões transitórias usam teto finito (M3).
  (conn as any).callTimeout = opts?.callTimeout ?? 0;
  return { status: 'connected', conn, name: target.rec.name ?? null };
}

function openDebugConnectionError(status: OpenedConnection['status']): DebugError {
  return new DebugError(
    'E_DEBUG_NO_CONNECTION',
    status === 'need-password'
      ? 'A senha da conexão não está disponível; abra a conexão novamente antes de iniciar o debug.'
      : 'Conexão não encontrada.',
  );
}

async function readOracleSessionIdentity(conn: any): Promise<{ sid: number | null; serial: number | null }> {
  try {
    const r = await conn.execute(
      `select sid, serial# from v$session where sid = sys_context('USERENV','SID')`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = (r.rows as any[])?.[0];
    return {
      sid: row?.SID == null ? null : Number(row.SID),
      serial: row?.['SERIAL#'] == null ? null : Number(row['SERIAL#']),
    };
  } catch (e: any) {
    // Best-effort: sem SELECT em V$SESSION o debug funciona; só o aviso de
    // transação aberta (PRD-006) fica indisponível.
    console.warn('[debug] sid/serial indisponível:', e?.message ?? e);
    return { sid: null, serial: null };
  }
}

/** DBID + container: confirma que a transitória do Kill abre o mesmo banco/PDB. */
async function readDatabaseIdentity(
  conn: any,
): Promise<{ dbid: string | null; conName: string | null }> {
  try {
    const r = await conn.execute(
      `select sys_context('USERENV','DBID') as dbid,
              sys_context('USERENV','CON_NAME') as con_name
         from dual`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = (r.rows as any[])?.[0];
    return {
      dbid: row?.DBID == null ? null : String(row.DBID),
      conName: row?.CON_NAME == null ? null : String(row.CON_NAME),
    };
  } catch {
    return { dbid: null, conName: null };
  }
}

async function openDebugSessionHandle(
  kind: 'target' | 'supervisor',
  debugId: string,
  input: StartDebugInput,
): Promise<DebugConnectionHandle> {
  const opened = await openDebugConnection(input.connectionId, input.password ?? undefined);
  if (opened.status !== 'connected') throw openDebugConnectionError(opened.status);
  const conn = opened.conn;
  const label = kind === 'target' ? 'debug-target' : 'debug-sup';
  try {
    await identifyOracleSession(conn, {
      kind: 'debug',
      sessionId: `${label}:${debugId}`,
      connectionName: opened.name,
    });
    const identity = await readOracleSessionIdentity(conn);
    return {
      sessionId: `${label}:${debugId}`,
      sid: identity.sid,
      serial: identity.serial,
      conn,
      close: async () => {
        try { await conn.close(); } catch { /* já caiu */ }
      },
    };
  } catch (error) {
    try { await conn.close(); } catch {}
    throw error;
  }
}

/** Detector de vazamento (PRD-006/FR-4): após o close, conta sessões
    `octobase:debug-%` numa conexão transitória. Best-effort: sem senha,
    V$SESSION ou rede, apenas registra que a checagem foi omitida. */
async function checkDebugLeaks(connectionId: string, debugId: string): Promise<void> {
  if (suppressDebugLeakCheck || quitting) return;
  let opened: OpenedConnection | null = null;
  try {
    opened = await openDebugConnection(connectionId, undefined, { callTimeout: 2000 });
    if (opened.status !== 'connected') {
      console.warn(
        `[debug] detector de vazamento omitido para ${debugId}: conexão ${opened.status}.`,
      );
      return;
    }
    const conn = opened.conn;
    await identifyOracleSession(conn, { kind: 'compile' }).catch(() => undefined);
    /* Só as duas sessões deste debug: outros debugs ativos não são vazamento
       deste teardown (docs/GUIDELINES.md). */
    const result = await conn.execute(
      `select count(*) as n from v$session
        where client_identifier in (:target, :sup)`,
      {
        target: `octobase:debug-target:${debugId}`,
        sup: `octobase:debug-sup:${debugId}`,
      },
    );
    const row = (result as { rows?: unknown[] } | null)?.rows?.[0];
    const count = Number(
      Array.isArray(row) ? row[0] : (row as Record<string, unknown> | undefined)?.N ?? 0,
    );
    const warning = debugLeakWarning(count, debugId);
    if (warning) console.warn(warning);
  } catch (error: any) {
    console.warn(
      `[debug] detector de vazamento indisponível (${error?.message ?? error}); checagem omitida.`,
    );
  } finally {
    if (opened?.status === 'connected') {
      try { await opened.conn.close(); } catch {}
    }
  }
}

/** Durante quit/reload não abre conexão transitória para o detector. */
let suppressDebugLeakCheck = false;

const debugDeps = {
  registry: debugRegistry,
  synchronizeTimeoutMs: DEBUG_SYNC_TIMEOUT_MS,
  teardownTimeoutMs: DEBUG_TEARDOWN_TIMEOUT_MS,
  lineMapEnabled:
    process.env.OCTOBASE_DEBUG_LINE_MAP === '1' || process.env.QC_DEBUG_LINE_MAP === '1',
  afterTeardown: (entry: { debugId: string; connectionId: string }) => {
    if (!suppressDebugLeakCheck) {
      void checkDebugLeaks(entry.connectionId, entry.debugId);
    }
  },
  log: (line: string) => console.log(line),
  openSession: openDebugSessionHandle,
};

/** Conexão transitória para preflight/params/compile/transação: identifica como
    compile e sempre fecha no finally — nunca usa a sessão de uma aba. Teto
    finito (30 s): uma compilação presa em library cache lock não pode pendurar
    o IPC indefinidamente (FR-9). */
const DEBUG_TRANSIENT_TIMEOUT_MS = 30000;

async function withTransientConnection<T>(
  connectionId: string,
  password: string | undefined,
  fn: (conn: any) => Promise<T>,
): Promise<T> {
  const opened = await openDebugConnection(connectionId, password, {
    callTimeout: DEBUG_TRANSIENT_TIMEOUT_MS,
  });
  if (opened.status !== 'connected') throw openDebugConnectionError(opened.status);
  const conn = opened.conn;
  try {
    await identifyOracleSession(conn, { kind: 'compile', connectionName: opened.name }).catch(() => undefined);
    return await fn(conn);
  } finally {
    try { await conn.close(); } catch {}
  }
}

/** Fecha/aborta os debugs de uma conexão antes das sessões das abas (FR-5). */
async function closeDebugForConnection(
  connectionId: string,
): Promise<{ count: number; failed: number }> {
  const entries = debugRegistry.listByConnection(connectionId);
  if (!entries.length) return { count: 0, failed: 0 };
  /* Falha individual não bloqueia as demais nem o fechamento das sessões
     (PRD-006/FR-3). */
  const results = await Promise.allSettled(
    entries.map((entry) => stopDebugSession(debugDeps, entry.debugId)),
  );
  const failed = results.filter(
    (result) =>
      result.status === 'rejected' ||
      (result.status === 'fulfilled' && !result.value.ok),
  ).length;
  return { count: entries.length, failed };
}


/* Draft do diálogo (campos separados) tem prioridade sobre o registro base;
   sem os campos novos, aceita a string única legada. */
function targetInputFromDraft(draft: any, base: connStore.ConnectionRecord | null): connStore.TargetInput {
  const d = draft ?? {};
  if (typeof d.connectionType === 'string' && d.connectionType) return { ...d };
  if (typeof d.connectString === 'string' && d.connectString.trim()) return { connectString: d.connectString };
  if (base) return connStore.targetInputOf(base);
  return { connectString: '' };
}

// Converte linhas Oracle em plain-JSON clonável via Electron IPC.
// LOBs NÃO são materializados aqui: `sanitizeResultRows` os troca por descritores
// antes desta função. Buffer de RAW continua hex; Date vira ISO.
function sanitizeRows(rows: any[]): any[] {
  if (!rows) return [];
  return rows.map(row => {
    if (Array.isArray(row)) return row.map(sanitizeCell);
    const out: any = {};
    for (const k of Object.keys(row)) out[k] = sanitizeCell((row as any)[k]);
    return out;
  });
}

function sanitizeCell(v: any): any {
  if (v === null || v === undefined) return null;
  /* Descritor de LOB é plain object e precisa atravessar o IPC intacto. */
  if (isLobRef(v)) return v;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString();
  // Buffer = RAW/LONG RAW, ou seja, bytes binários — não texto. Decodificar como
  // UTF-8 gerava NUL e U+FFFD no grid (ex.: v$session.SADDR, P1RAW). Hex é a
  // representação canônica usada pelos clientes Oracle e não corrompe acentos.
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)) return v.toString('hex').toUpperCase();
  try { return String(v); } catch { return '[unclonable]'; }
}

/** Troca colunas LOB por tokens e só então sanitiza o restante da linha. */
function sanitizeResultRows(
  rows: any[],
  sessionId: string,
  meta: any[],
  lobBudget?: LobBudget,
): any[] {
  const withRefs = replaceLobCells(
    rows,
    meta ?? [],
    (kind, value) => lobRegistry.register(sessionId, kind, value),
    lobBudget,
    value => {
      const lob = value as { destroy?: () => Promise<void> } | null;
      if (!lob || typeof lob.destroy !== 'function') return;
      try {
        void lob.destroy()?.catch?.(() => {
          /* locator já liberado */
        });
      } catch {
        /* LOB inválido/sessão morta */
      }
    },
  );
  return sanitizeRows(withRefs);
}

/* --------------------------- Metadados de coluna -------------------------- */
// DbType (objeto do driver) não é clonável via IPC; vai só o rótulo do tipo.
function columnTypeLabel(meta: any): string {
  const typ = meta?.dbType;
  const base = String(typ?.columnTypeName ?? typ?.name ?? '').toUpperCase() || 'UNKNOWN';
  const size = Number(meta?.byteSize) || 0;
  if (base === 'NUMBER' && Number(meta?.precision)) {
    const scale = Number(meta?.scale) || 0;
    return scale ? `NUMBER(${meta.precision},${scale})` : `NUMBER(${meta.precision})`;
  }
  if (size && /^(VARCHAR2|NVARCHAR2|CHAR|NCHAR|RAW)$/.test(base)) return `${base}(${size})`;
  if (base === 'TIMESTAMP' && Number(meta?.precision)) return `${base}(${meta.precision})`;
  return base;
}

type TableRef = { owner?: string; table: string };

// Tabelas citadas em FROM/JOIN — só para achar PK/FK; subquery entra pelo FROM interno.
// Comma-join (`from a, b`) fica de fora: um "," no select list viraria falso positivo.
function tablesIn(sql: string): TableRef[] {
  const body = maskQQuotes(sql)
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
  const out: TableRef[] = [];
  const seen = new Set<string>();
  const re = /\b(?:from|join)\s+((?:"[^"]+"|[A-Za-z_][\w$#]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$#]*))?)/gi;
  for (const m of body.matchAll(re)) {
    const parts = m[1].replace(/\s+/g, '').split('.');
    const clean = (s: string) => (s.startsWith('"') ? s.slice(1, -1) : s.toUpperCase());
    const ref: TableRef = parts.length > 1 ? { owner: clean(parts[0]), table: clean(parts[1]) } : { table: clean(parts[0]) };
    if (!ref.table || ref.table === 'DUAL') continue;
    const key = `${ref.owner ?? ''}.${ref.table}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

const KEY_TABLE_CAP = 12;

// PK/FK por coluna: duas consultas em lote por execução (row-value IN).
// Falha de privilégio é silenciosa — o grid simplesmente não mostra as cápsulas
// e a navegação por FK não é habilitada.
async function loadTableMeta(
  session: OracleSession,
  tables: TableRef[],
  defaultOwner: string = sessionSchema(session),
): Promise<Map<string, TableMeta>> {
  const pairs = uniqueTableRefs(tables, defaultOwner, KEY_TABLE_CAP);
  if (!pairs.length) return new Map();

  const binds: Record<string, string> = {};
  const tuples = pairs.map((p, i) => {
    binds[`o${i}`] = p.owner;
    binds[`t${i}`] = p.table;
    return `(:o${i}, :t${i})`;
  });

  const columns: ColumnRow[] = [];
  try {
    const r = await session.conn.execute(
      `select owner, table_name, column_name, data_type, data_length, char_length,
              data_precision, data_scale, nullable, virtual_column, column_id
         from all_tab_cols
        where (owner, table_name) in (${tuples.join(', ')})
          and hidden_column = 'NO'`,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    for (const row of (r.rows as any[]) ?? []) {
      columns.push({
        OWNER: String(row.OWNER ?? ''),
        TABLE_NAME: String(row.TABLE_NAME ?? ''),
        COLUMN_NAME: String(row.COLUMN_NAME ?? ''),
        DATA_TYPE: row.DATA_TYPE == null ? null : String(row.DATA_TYPE),
        DATA_LENGTH: Number(row.DATA_LENGTH) || 0,
        CHAR_LENGTH: Number(row.CHAR_LENGTH) || 0,
        DATA_PRECISION: row.DATA_PRECISION == null ? null : Number(row.DATA_PRECISION),
        DATA_SCALE: row.DATA_SCALE == null ? null : Number(row.DATA_SCALE),
        NULLABLE: row.NULLABLE == null ? null : String(row.NULLABLE),
        VIRTUAL_COLUMN: row.VIRTUAL_COLUMN == null ? null : String(row.VIRTUAL_COLUMN),
        COLUMN_ID: Number(row.COLUMN_ID) || 0,
      });
    }
  } catch {
    /* sem colunas: PK/FK ainda podem aparecer, mas o link fica desabilitado */
  }

  const constraints: ConstraintRow[] = [];
  try {
    const r = await session.conn.execute(
      `select c.owner, c.table_name, c.constraint_name, c.constraint_type,
              c.r_owner, c.r_constraint_name, pc.table_name as ref_table,
              cc.column_name, cc.position, pcc.column_name as ref_column
         from all_constraints c
         join all_cons_columns cc
           on cc.owner = c.owner and cc.constraint_name = c.constraint_name
         left join all_constraints pc
           on c.constraint_type = 'R'
          and pc.owner = c.r_owner
          and pc.constraint_name = c.r_constraint_name
         left join all_cons_columns pcc
           on pcc.owner = pc.owner
          and pcc.constraint_name = pc.constraint_name
          and pcc.position = cc.position
        where c.constraint_type in ('P', 'R')
          and (c.owner, c.table_name) in (${tuples.join(', ')})`,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    for (const row of (r.rows as any[]) ?? []) {
      constraints.push({
        OWNER: String(row.OWNER ?? ''),
        TABLE_NAME: String(row.TABLE_NAME ?? ''),
        CONSTRAINT_NAME: String(row.CONSTRAINT_NAME ?? ''),
        CONSTRAINT_TYPE: String(row.CONSTRAINT_TYPE ?? ''),
        R_OWNER: row.R_OWNER == null ? null : String(row.R_OWNER),
        R_CONSTRAINT_NAME:
          row.R_CONSTRAINT_NAME == null ? null : String(row.R_CONSTRAINT_NAME),
        REF_TABLE: row.REF_TABLE == null ? null : String(row.REF_TABLE),
        COLUMN_NAME: String(row.COLUMN_NAME ?? ''),
        POSITION: Number(row.POSITION) || 0,
        REF_COLUMN: row.REF_COLUMN == null ? null : String(row.REF_COLUMN),
      });
    }
  } catch {
    /* dicionário indisponível: segue sem PK/FK */
  }

  return buildTableMeta(columns, constraints);
}

/** `loadTableMeta` com memoização por owner.table dentro de uma execução: um
    script com N SELECTs sobre a mesma tabela não refaz as consultas do
    dicionário N vezes (antes eram 2 round-trips por statement). */
async function loadMetaCached(
  session: OracleSession,
  tables: TableRef[],
  schema: string,
  cache: Map<string, TableMeta>,
): Promise<Map<string, TableMeta>> {
  const out = new Map<string, TableMeta>();
  const missing: TableRef[] = [];
  for (const table of tables) {
    const key = metadataKey(table.owner ?? schema, table.table);
    const hit = cache.get(key);
    if (hit) out.set(key, hit);
    else missing.push(table);
  }
  if (missing.length) {
    const fresh = await loadTableMeta(session, missing, schema);
    for (const [key, meta] of fresh) {
      cache.set(key, meta);
      out.set(key, meta);
    }
  }
  return out;
}

/* Nome não qualificado resolve contra CURRENT_SCHEMA, que pode diferir do
   usuário de login após ALTER SESSION. */
async function currentSchema(session: OracleSession): Promise<string> {
  try {
    const r = await session.conn.execute(
      `select sys_context('USERENV', 'CURRENT_SCHEMA') as schema from dual`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const value = (r.rows as any[])?.[0]?.SCHEMA;
    return value == null ? session.schema : String(value);
  } catch {
    return session.schema;
  }
}

/** Schema corrente rastreado: leituras do Explorer e resolução de nomes não
 *  pagam um round trip ao dual. A consulta só acontece na abertura e depois de
 *  um ALTER SESSION bem-sucedido. */
function sessionSchema(session: OracleSession): string {
  return session.currentSchema || session.schema;
}

async function refreshSessionSchema(session: OracleSession): Promise<string> {
  try {
    session.currentSchema = await currentSchema(session);
  } catch {
    /* mantém o último valor conhecido */
  }
  return sessionSchema(session);
}

function numericFkColumns(meta: any[], fkColumns: Iterable<string>): string[] {
  const byName = new Map((meta ?? []).map((m: any) => [String(m?.name ?? ''), m]));
  return [...fkColumns].filter(column => {
    const columnMeta = byName.get(column);
    return Boolean(columnMeta && isNumericDbType(columnMeta));
  });
}

/** FK NUMBER é buscada como texto para não perder precisão; o normalizador
    devolve number apenas quando o inteiro é seguro. */
function fkNumberFetcher(columns: Iterable<string>): ((metaData: any) => any) | undefined {
  const set = new Set(columns);
  if (!set.size) return undefined;
  return (metaData: any) => {
    const name = String(metaData?.name ?? '');
    return set.has(name) && isNumericDbType(metaData) ? { type: oracledb.STRING } : undefined;
  };
}

function columnInfo(
  meta: any[],
  tables: TableRef[],
  tableMeta: Map<string, TableMeta>,
  schema: string,
  linkTable: TableRef | null,
): any[] {
  const names = (meta ?? []).map((m: any) => String(m.name));
  const keys = columnKeyInfo(names, tables, tableMeta, schema, linkTable);
  return (meta ?? []).map((m: any) => {
    const name = String(m.name);
    const info = keys.get(name) ?? { pk: false, fk: false };
    return {
      name,
      type: columnTypeLabel(m),
      pk: info.pk,
      fk: info.fk,
      ...(info.fkRef ? { fkRef: info.fkRef } : {}),
      nullable: Boolean(m.nullable),
    };
  });
}

/* -------------------------- Detalhes de tabela --------------------------- */
// Explorer → tabela: docs/GUIDELINES.md (Describe, Query Data read-only, View SQL/DDL)
// e §13.5 (abas de colunas/constraints/indexes do Table Definition Editor).
// Metadados vêm do dicionário; o DDL canônico vem de DBMS_METADATA.GET_DDL.
// Cada seção falha isoladamente: uma tabela sem privilégio de DDL ainda mostra
// estrutura/dados/constraints/índices, e vice-versa.
type CatalogSection = { columns: string[]; rows: any[]; error?: string };
type TableDataSection = CatalogSection & { columnInfo: any[]; truncated: boolean };
type TableDdlSection = { text: string; error?: string };

function sectionError(e: any): string {
  return String(e?.message ?? e);
}

/** Identificador Oracle para o SELECT de dados (nomes vêm do catálogo, não do usuário). */
function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function tableStructure(session: OracleSession, owner: string, table: string): Promise<CatalogSection> {
  const columns = ['Coluna', 'Tipo', 'Obrigatório', 'Default', 'Comentário'];
  try {
    const r = await session.conn.execute(
      `select c.column_name, c.data_type, c.data_length, c.char_length,
              c.data_precision, c.data_scale, c.nullable, c.data_default,
              cc.comments
         from all_tab_columns c
         left join all_col_comments cc
           on cc.owner = c.owner
          and cc.table_name = c.table_name
          and cc.column_name = c.column_name
        where c.owner = :o and c.table_name = :t
        order by c.column_id`,
      { o: owner, t: table },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const rows = ((r.rows as any[]) ?? []).map(row => {
      return {
        Coluna: row.COLUMN_NAME,
        Tipo: catalogColumnType(row),
        Obrigatório: row.NULLABLE === 'N' ? 'SIM' : 'NÃO',
        Default: row.DATA_DEFAULT == null ? null : String(row.DATA_DEFAULT).trim(),
        Comentário: row.COMMENTS ?? null,
      };
    });
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

const CONSTRAINT_TYPE_LABEL: Record<string, string> = {
  P: 'PRIMARY KEY',
  U: 'UNIQUE',
  R: 'FOREIGN KEY',
  C: 'CHECK',
  V: 'CHECK OPTION',
  O: 'READ ONLY',
};

async function tableConstraints(session: OracleSession, owner: string, table: string): Promise<CatalogSection> {
  const columns = ['Nome', 'Tipo', 'Colunas', 'Tabela ref.', 'On delete', 'Condição', 'Status'];
  try {
    const r = await session.conn.execute(
      `select c.constraint_name, c.constraint_type,
              (select listagg(cc.column_name, ', ') within group (order by cc.position)
                 from all_cons_columns cc
                where cc.owner = c.owner and cc.constraint_name = c.constraint_name) as columns_list,
              rc.table_name as ref_table, rc.owner as ref_owner,
              (select listagg(rcc.column_name, ', ') within group (order by rcc.position)
                 from all_cons_columns rcc
                where rcc.owner = c.r_owner and rcc.constraint_name = c.r_constraint_name) as ref_columns,
              c.delete_rule, c.search_condition_vc, c.status
         from all_constraints c
         left join all_constraints rc
           on rc.owner = c.r_owner and rc.constraint_name = c.r_constraint_name
        where c.owner = :o and c.table_name = :t
        order by case c.constraint_type
                   when 'P' then 1 when 'U' then 2 when 'R' then 3 when 'C' then 4 else 5
                 end,
                 c.constraint_name`,
      { o: owner, t: table },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const rows = ((r.rows as any[]) ?? []).map(row => {
      const refOwner = row.REF_OWNER == null ? '' : String(row.REF_OWNER);
      const refTable = row.REF_TABLE == null ? '' : String(row.REF_TABLE);
      const refColumns = row.REF_COLUMNS == null ? '' : String(row.REF_COLUMNS);
      const ref = refTable
        ? `${refOwner && refOwner !== owner ? `${refOwner}.` : ''}${refTable}${refColumns ? ` (${refColumns})` : ''}`
        : null;
      return {
        Nome: row.CONSTRAINT_NAME,
        Tipo: CONSTRAINT_TYPE_LABEL[String(row.CONSTRAINT_TYPE)] ?? row.CONSTRAINT_TYPE,
        Colunas: row.COLUMNS_LIST ?? null,
        'Tabela ref.': ref,
        'On delete': row.DELETE_RULE ?? null,
        Condição: row.SEARCH_CONDITION_VC ?? null,
        Status: row.STATUS ?? null,
      };
    });
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

async function tableIndexes(session: OracleSession, owner: string, table: string): Promise<CatalogSection> {
  const columns = ['Nome', 'Único', 'Tipo', 'Colunas', 'Status', 'Tablespace'];
  try {
    // Uma linha por coluna do índice: all_ind_expressions resolve colunas
    // descendentes/funcionais que all_ind_columns expõe como SYS_NC... .
    const r = await session.conn.execute(
      `select i.owner as index_owner, i.index_name, i.uniqueness, i.index_type,
              i.status, i.tablespace_name,
              c.column_position, c.column_name, c.descend, e.column_expression
         from all_indexes i
         left join all_ind_columns c
           on c.index_owner = i.owner and c.index_name = i.index_name
         left join all_ind_expressions e
           on e.index_owner = c.index_owner
          and e.index_name = c.index_name
          and e.column_position = c.column_position
        where i.table_owner = :o and i.table_name = :t
        order by i.index_name, c.column_position`,
      { o: owner, t: table },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const byName = new Map<string, { row: any; cols: string[]; simple: boolean }>();
    for (const row of (r.rows as any[]) ?? []) {
      const key = `${row.INDEX_OWNER ?? ''}.${row.INDEX_NAME}`;
      let entry = byName.get(key);
      if (!entry) {
        entry = { row, cols: [], simple: true };
        byName.set(key, entry);
      }
      if (row.COLUMN_NAME == null) continue;
      const expr = row.COLUMN_EXPRESSION == null ? '' : String(row.COLUMN_EXPRESSION).trim();
      const raw = expr || String(row.COLUMN_NAME);
      // Expressão simples vem entre aspas ("ID"); preserve aspas de nomes mistos.
      const inner = expr.replace(/^"([^"]+)"$/, '$1');
      const simple = !expr || /^"[^"]+"$/.test(expr);
      if (!simple) entry.simple = false;
      const display = simple && /^[A-Z][A-Z0-9_$#]*$/.test(inner) ? inner : raw;
      entry.cols.push(`${display}${row.DESCEND === 'DESC' ? ' DESC' : ''}`);
    }
    const rows = [...byName.values()].map(({ row, cols, simple }) => {
      const rawType = String(row.INDEX_TYPE ?? '');
      // Oracle reporta índices descendentes como FUNCTION-BASED NORMAL; se todas
      // as expressões são colunas simples, o tipo visível é NORMAL.
      const type = rawType === 'FUNCTION-BASED NORMAL' && simple ? 'NORMAL' : rawType;
      return {
        Nome: row.INDEX_NAME,
        'Único': String(row.UNIQUENESS ?? '').toUpperCase() === 'UNIQUE' ? 'SIM' : 'NÃO',
        Tipo: type,
        Colunas: cols.length ? cols.join(', ') : null,
        Status: row.STATUS,
        Tablespace: row.TABLESPACE_NAME ?? null,
      };
    });
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

/* DDL canônico de qualquer objeto suportado pelo DBMS_METADATA. O tipo entra
   como bind: TABLE, VIEW, SEQUENCE, INDEX etc. O chamador decide o rótulo. */
async function objectDdl(
  session: OracleSession,
  objectType: string,
  owner: string,
  name: string,
): Promise<TableDdlSection> {
  try {
    const r = await session.conn.execute(
      `select dbms_metadata.get_ddl(:ty, :n, :o) as ddl from dual`,
      { o: owner, n: name, ty: objectType },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const raw = (r.rows as any[])?.[0]?.DDL;
    const text = (await readLobText(raw)).trim();
    return text ? { text } : { text: '', error: `DBMS_METADATA não retornou o DDL (${objectType}).` };
  } catch (e: any) {
    return { text: '', error: sectionError(e) };
  }
}

async function tableDdl(session: OracleSession, owner: string, table: string): Promise<TableDdlSection> {
  return objectDdl(session, 'TABLE', owner, table);
}

async function tableData(session: OracleSession, owner: string, table: string): Promise<TableDataSection> {
  try {
    const refs: TableRef[] = [{ owner, table }];
    let tableMeta = new Map<string, TableMeta>();
    try {
      tableMeta = await loadTableMeta(session, refs);
    } catch {
      /* metadados indisponíveis: os dados ainda são exibidos, sem link */
    }
    const linkMeta = tableMeta.get(metadataKey(owner, table));
    const fkColumns = linkMeta ? [...linkMeta.fksByColumn.keys()] : [];
    const fetchTypeHandler = combineFetchTypeHandlers(
      fkNumberFetcher(fkColumns),
      allNumberTextFetcher,
    );

    // Query Data read-only do docs/GUIDELINES.md; primeira página sem ROWID/editabilidade.
    const r = await session.conn.execute(
      `select * from ${quoteIdent(owner)}.${quoteIdent(table)}`,
      {},
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        maxRows: TABLE_DATA_ROW_CAP + 1,
        ...(fetchTypeHandler ? { fetchTypeHandler } : {}),
      },
    );
    const meta = (r.metaData ?? []) as any[];
    const all = (r.rows as any[]) ?? [];
    const truncated = all.length > TABLE_DATA_ROW_CAP;
    const rows = sanitizeResultRows(
      truncated ? all.slice(0, TABLE_DATA_ROW_CAP) : all,
      session.id,
      meta,
    );
    normalizeFkNumbers(rows, numericFkColumns(meta, fkColumns));
    return {
      columns: meta.map((m: any) => m.name),
      rows,
      columnInfo: columnInfo(meta, refs, tableMeta, session.schema, linkMeta ? refs[0] : null),
      truncated,
    };
  } catch (e: any) {
    return { columns: [], rows: [], columnInfo: [], truncated: false, error: sectionError(e) };
  }
}

/* Detalhe de VIEW — docs/GUIDELINES.md: Query data read-only, View SQL/DDL e
   dependências (§4.3, all_dependencies). A estrutura usa all_tab_columns,
   que também descreve colunas de views. A aba de "tabelas participantes" é
   decisão local registrada em docs/GUIDELINES.md. */
const VIEW_DEP_MAX_DEPTH = 8;
const VIEW_DEP_MAX_ROWS = 200;

function propertySection(pairs: Array<[string, unknown]>): CatalogSection {
  return {
    columns: ['Propriedade', 'Valor'],
    rows: pairs.map(([Propriedade, Valor]) => ({
      Propriedade,
      Valor: Valor == null || Valor === '' ? null : String(Valor),
    })),
  };
}

async function viewTables(session: OracleSession, owner: string, view: string): Promise<CatalogSection> {
  const columns = ['Owner', 'Tabela', 'Tipo', 'Nível', 'Via'];
  try {
    const seen = new Set<string>([`${owner}.${view}`]);
    let frontier = [{ owner, name: view, path: view, depth: 0 }];
    const rows: any[] = [];
    for (let level = 0; level < VIEW_DEP_MAX_DEPTH && frontier.length && rows.length < VIEW_DEP_MAX_ROWS; level += 1) {
      const next: typeof frontier = [];
      for (const parent of frontier) {
        const r = await session.conn.execute(
          `select referenced_owner, referenced_name, referenced_type
             from all_dependencies
            where owner = :o and name = :n
              and referenced_owner is not null
              and referenced_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
            order by referenced_owner, referenced_name`,
          { o: parent.owner, n: parent.name },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
        for (const dep of (r.rows as any[]) ?? []) {
          const depOwner = String(dep.REFERENCED_OWNER ?? '');
          const depName = String(dep.REFERENCED_NAME ?? '');
          if (!depOwner || !depName) continue;
          const key = `${depOwner}.${depName}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const depType = String(dep.REFERENCED_TYPE ?? '').toUpperCase();
          const path = parent.depth === 0 ? depName : `${parent.path} > ${depName}`;
          // Views intermediárias não entram na lista: o pedido é pelas tabelas
          // participantes; a coluna "Via" preserva o caminho até a tabela base.
          if (depType === 'VIEW' && level + 1 < VIEW_DEP_MAX_DEPTH) {
            next.push({ owner: depOwner, name: depName, path, depth: level + 1 });
            continue;
          }
          rows.push({
            Owner: depOwner,
            Tabela: depName,
            Tipo: depType,
            'Nível': level + 1,
            Via: parent.depth === 0 ? 'direta' : parent.path,
          });
          if (rows.length >= VIEW_DEP_MAX_ROWS) break;
        }
        if (rows.length >= VIEW_DEP_MAX_ROWS) break;
      }
      frontier = next;
    }
    return { columns, rows };
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

async function viewDetails(session: OracleSession, owner: string, view: string) {
  const [structure, data, constraints, tables, ddl] = await Promise.all([
    tableStructure(session, owner, view),
    tableData(session, owner, view),
    tableConstraints(session, owner, view),
    viewTables(session, owner, view),
    objectDdl(session, 'VIEW', owner, view),
  ]);
  return { structure, data, constraints, tables, ddl };
}

/* Detalhe de SEQUENCE — docs/GUIDELINES.md: Owner, Minimum value, Maximum value,
   Initial value, Increment by, Cache size, Cycle, Order. O "valor atual" é
   all_sequences.last_number (o próximo número reservado em cache), um acréscimo
   local ao editor. */
function startWithOf(ddl: string): string | null {
  // O DDL do DBMS_METADATA vem em uma linha (CREATE SEQUENCE ... START WITH n),
  // então "START WITH" não está no início da linha.
  const m = /\bstart\s+with\s+(-?\d+)/i.exec(ddl);
  return m ? m[1] : null;
}

async function sequenceProperties(session: OracleSession, owner: string, name: string): Promise<CatalogSection> {
  try {
    // TO_CHAR preserva os 28 dígitos de MINVALUE/MAXVALUE/LAST_NUMBER no IPC.
    const r = await session.conn.execute(
      `select s.sequence_owner, s.sequence_name,
              to_char(s.min_value) as min_value,
              to_char(s.max_value) as max_value,
              to_char(s.increment_by) as increment_by,
              to_char(s.cache_size) as cache_size,
              to_char(s.last_number) as last_number,
              s.cycle_flag, s.order_flag
         from all_sequences s
        where s.sequence_owner = :o and s.sequence_name = :n`,
      { o: owner, n: name },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = (r.rows as any[])?.[0];
    if (!row) return { ...propertySection([]), error: 'Sequence não encontrada em all_sequences.' };
    return propertySection([
      ['Owner', row.SEQUENCE_OWNER],
      ['Sequence', row.SEQUENCE_NAME],
      ['Valor mínimo', row.MIN_VALUE],
      ['Valor máximo', row.MAX_VALUE],
      ['Valor atual (LAST_NUMBER)', row.LAST_NUMBER],
      ['Incremento', row.INCREMENT_BY],
      ['Cache', row.CACHE_SIZE],
      ['Cycle', row.CYCLE_FLAG === 'Y' ? 'SIM' : 'NÃO'],
      ['Order', row.ORDER_FLAG === 'Y' ? 'SIM' : 'NÃO'],
    ]);
  } catch (e: any) {
    return { columns: ['Propriedade', 'Valor'], rows: [], error: sectionError(e) };
  }
}

async function sequenceDetails(session: OracleSession, owner: string, name: string) {
  const [properties, ddl] = await Promise.all([
    sequenceProperties(session, owner, name),
    objectDdl(session, 'SEQUENCE', owner, name),
  ]);
  const start = ddl.text ? startWithOf(ddl.text) : null;
  if (start) {
    // docs/GUIDELINES.md lista "Initial value"; all_sequences não expõe START WITH,
    // então ele vem do DDL canônico quando disponível.
    const rows = properties.rows;
    const seqAt = rows.findIndex(row => row.Propriedade === 'Sequence');
    rows.splice(seqAt >= 0 ? seqAt + 1 : rows.length, 0, { Propriedade: 'Valor inicial', Valor: start });
  }
  return { properties, ddl };
}

/* Detalhe de INDEX — o script vem de DBMS_METADATA e a tabela afetada de
   ALL_INDEXES.TABLE_OWNER/TABLE_NAME (além das colunas de ALL_IND_COLUMNS). */
async function indexProperties(session: OracleSession, owner: string, name: string): Promise<CatalogSection> {
  const columns = ['Propriedade', 'Valor'];
  try {
    const [meta, cols] = await Promise.all([
      session.conn.execute(
        `select i.owner, i.index_name, i.table_owner, i.table_name,
                i.uniqueness, i.index_type, i.status, i.tablespace_name
           from all_indexes i
          where i.owner = :o and i.index_name = :n`,
        { o: owner, n: name },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      ),
      session.conn.execute(
        `select c.column_position, c.column_name, c.descend, e.column_expression
           from all_ind_columns c
           left join all_ind_expressions e
             on e.index_owner = c.index_owner
            and e.index_name = c.index_name
            and e.column_position = c.column_position
          where c.index_owner = :o and c.index_name = :n
          order by c.column_position`,
        { o: owner, n: name },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      ),
    ]);
    const row = (meta.rows as any[])?.[0];
    if (!row) return { columns, rows: [], error: 'Índice não encontrado em all_indexes.' };
    let allSimple = true;
    const indexCols = ((cols.rows as any[]) ?? []).map(c => {
      const expr = c.COLUMN_EXPRESSION == null ? '' : String(c.COLUMN_EXPRESSION).trim();
      const raw = expr || String(c.COLUMN_NAME ?? '');
      const inner = expr.replace(/^"([^"]+)"$/, '$1');
      const simple = !expr || /^"[^"]+"$/.test(expr);
      if (!simple) allSimple = false;
      const display = simple && /^[A-Z][A-Z0-9_$#]*$/.test(inner) ? inner : raw;
      return `${display}${c.DESCEND === 'DESC' ? ' DESC' : ''}`;
    });
    const rawType = String(row.INDEX_TYPE ?? '');
    // Mesma normalização da aba Índices da tabela: índice descendente aparece
    // como FUNCTION-BASED NORMAL porque o Oracle o implementa assim.
    const indexType = rawType === 'FUNCTION-BASED NORMAL' && allSimple ? 'NORMAL' : rawType;
    const tableOwner = String(row.TABLE_OWNER ?? owner);
    const affected = row.TABLE_NAME
      ? `${tableOwner && tableOwner !== owner ? `${tableOwner}.` : ''}${row.TABLE_NAME}`
      : null;
    return propertySection([
      ['Owner', row.OWNER],
      ['Índice', row.INDEX_NAME],
      ['Tabela afetada', affected],
      ['Único', row.UNIQUENESS === 'UNIQUE' ? 'SIM' : 'NÃO'],
      ['Tipo', indexType],
      ['Colunas', indexCols.join(', ')],
      ['Status', row.STATUS],
      ['Tablespace', row.TABLESPACE_NAME],
    ]);
  } catch (e: any) {
    return { columns, rows: [], error: sectionError(e) };
  }
}

async function indexDetails(session: OracleSession, owner: string, name: string) {
  const [properties, ddl] = await Promise.all([
    indexProperties(session, owner, name),
    objectDdl(session, 'INDEX', owner, name),
  ]);
  return { properties, ddl };
}

/* Fonte de um objeto em all_source; reaproveitado pelo popup Package, que
   abre cabeçalho + corpo juntos ("Cabeçalho e Corpo" no popup). */
async function objectSource(
  conn: any,
  owner: string,
  name: string,
  type: string,
): Promise<string> {
  const r = await conn.execute(
    `select text from sys.all_source where owner=:o and name=:n and type=:t order by line`,
    { o: owner.trim(), n: name.trim(), t: type.toUpperCase() },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  return (r.rows as any[]).map(row => row[0]).join('');
}

async function packageDetails(session: OracleSession, owner: string, name: string) {
  const [spec, body] = await Promise.all([
    objectSource(session.conn, owner, name, 'PACKAGE'),
    objectSource(session.conn, owner, name, 'PACKAGE BODY'),
  ]);
  return { spec, body };
}

/* PRD-006/R2: reload/crash do renderer não pode deixar alvo+supervisora vivos
   sem UI. Aborta tudo com o mesmo teardown do quit (teto 3 s) e limpa o
   registry antes de qualquer reidratação; não há reattach no v1. */
let rendererAbortInFlight = false;

async function abortAllDebugsForRenderer(reason: string): Promise<void> {
  if (rendererAbortInFlight) return;
  rendererAbortInFlight = true;
  suppressDebugLeakCheck = true;
  const count = debugRegistry.size;
  try {
    await Promise.race([
      closeAllDebugSessions(debugDeps),
      new Promise<void>(resolve => setTimeout(resolve, 3000)),
    ]);
  } catch (error: any) {
    console.warn(`[debug] falha ao abortar no ${reason}: ${error?.message ?? error}`);
  } finally {
    /* Sem UI não há retry de Stop: limpa mesmo se um close estourou o teto. */
    debugRegistry.clear();
    rendererAbortInFlight = false;
    suppressDebugLeakCheck = quitting;
    if (count) console.warn(`[debug] renderer ${reason}: ${count} debug(s) abortado(s).`);
  }
}

/**
 * Diálogo de primeira falha do cliente (PRD-003 §4.2). É modal e bloqueia o
 * processo principal, então **o renderer é quem pede**: assim o banner
 * persistente já está montado e pintado quando o aviso sobe, e o usuário vê a
 * causa mesmo depois de fechar o diálogo. Mostrado uma vez por sessão.
 */
let clientFailureDialogShown = false;

function showClientFailureDialog(): { shown: boolean } {
  if (!oracleClientState || oracleClientState.ok) return { shown: false };
  if (clientFailureDialogShown) return { shown: false };
  clientFailureDialogShown = true;
  const failure = oracleClientState;
  dialog.showErrorBox(
    'Oracle Instant Client indisponível',
    [
      failure.message,
      failure.configWarning,
      `Pasta de configuração: ${failure.configDir || 'não resolvida'}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return { shown: true };
}

/** Página mínima de diagnóstico quando o renderer não carrega. Sem ela a
 *  janela fica invisível (`show: false` + `ready-to-show` que nunca dispara) e
 *  o app parece "não inicializar". */
function startupFailurePage(url: string, detail: string): string {
  const dev = Boolean(process.env.VITE_DEV_SERVER_URL);
  const title = dev
    ? 'Servidor de desenvolvimento indisponível'
    : 'Falha ao carregar a interface';
  const hint = dev
    ? 'O Electron aponta para o Vite, mas a página não carregou. ' +
      'Verifique se `npm run dev` está rodando (porta 5173) ou use `npm run dev:electron` ' +
      'para abrir a build local sem Vite.'
    : app.isPackaged
      ? 'A instalação não contém a interface esperada. Reinstale o OctoBase ou abra um chamado com o detalhe abaixo.'
      : 'A build local da interface não carregou. Rode `npm run build` e abra o app novamente.';
  const escape = (value: string) =>
    String(value).replace(/[&<>"']/g, (ch) =>
      ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
    );
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>OctoBase — ${escape(title)}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: #0c0b12; color: #e8e5f2;
      font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    main {
      width: min(720px, calc(100vw - 48px)); padding: 28px 30px;
      border: 1px solid #332c48; border-radius: 14px; background: #151120;
      box-shadow: 0 24px 70px rgb(0 0 0 / .45);
    }
    h1 { margin: 0 0 10px; font-size: 20px; color: #f2d479; }
    p { margin: 0 0 12px; }
    code { color: #b9e3ff; }
    .detail {
      margin-top: 18px; padding: 12px 14px; border-radius: 9px;
      background: #0b0911; border: 1px solid #2b2440;
      color: #b8b0cd; font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
      white-space: pre-wrap; word-break: break-word;
    }
  </style>
</head>
<body>
  <main>
    <h1>${escape(title)}</h1>
    <p>${escape(hint)}</p>
    <div class="detail">${escape(url)}${detail ? `\n\n${escape(detail)}` : ''}</div>
  </main>
</body>
</html>`;
}

type PersistedWindowState = {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
};
function windowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}
function loadWindowState(): PersistedWindowState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8')) as Partial<PersistedWindowState>;
    const width = Number(raw?.width);
    const height = Number(raw?.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    if (width < 960 || height < 640) return null;
    const x = Number(raw?.x);
    const y = Number(raw?.y);
    return {
      width: Math.round(width),
      height: Math.round(height),
      ...(Number.isFinite(x) && Number.isFinite(y) ? { x: Math.round(x), y: Math.round(y) } : {}),
      maximized: Boolean(raw?.maximized),
    };
  } catch {
    return null;
  }
}
function saveWindowState(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    const data: PersistedWindowState = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: win.isMaximized(),
    };
    const file = windowStatePath();
    const tmp = `${file}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    /* estado de janela é conveniência; nunca impede abrir/fechar */
  }
}
function installApplicationMenu(): void {
  const about = () => {
    void dialog.showMessageBox({
      type: 'info',
      title: 'Sobre o OctoBase',
      message: `OctoBase ${app.getVersion()}`,
      detail: [
        `Electron ${process.versions.electron}`,
        `Chromium ${process.versions.chrome}`,
        `Node ${process.versions.node}`,
        oracleClientState?.ok
          ? `Oracle Instant Client ${oracleClientState.version}`
          : 'Oracle Instant Client indisponível',
      ].join('\n'),
    });
  };
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: 'Arquivo', submenu: [{ role: process.platform === 'darwin' ? 'close' : 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'Exibir',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        /* Sem accelerator: F11 pertence ao Step Into do debugger. */
        {
          label: 'Tela cheia',
          click: () => {
            if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
          },
        },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [{ label: 'Sobre o OctoBase', click: about }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
function installFileLogger(): void {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'octobase.log');
    try {
      if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
    } catch {
      /* arquivo ainda não existe */
    }
    const stream = fs.createWriteStream(file, { flags: 'a' });
    const original = {
      log: console.log.bind(console),
      info: console.info.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
    };
    const format = (value: unknown) =>
      value instanceof Error
        ? value.stack ?? value.message
        : typeof value === 'string'
          ? value
          : util.inspect(value, { depth: 4, breakLength: 160 });
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      console[level] = (...args: unknown[]) => {
        original[level](...args);
        try {
          stream.write(`${new Date().toISOString()} [${level}] ${args.map(format).join(' ')}\n`);
        } catch {
          /* log nunca derruba o main */
        }
      };
    }
    app.once('will-quit', () => stream.end());
  } catch {
    /* sem pasta/stream: segue só no console */
  }
  process.on('unhandledRejection', reason => {
    console.error('[unhandledRejection]', reason);
  });
  process.on('uncaughtException', error => {
    console.error('[uncaughtException]', error);
  });
}
/** Reload/crash do renderer não pode deixar sessões Oracle/locks órfãos. */
function installRendererLifecycleGuard(contents: WebContents): void {
  let loadedOnce = false;
  const closeOrphans = (reason: string) => {
    if (quitting) return;
    const list = [...sessions.values()];
    if (!list.length) return;
    console.warn(`[lifecycle] renderer ${reason}: encerrando ${list.length} sessão(ões) órfã(s).`);
    void (async () => {
      /* Break primeiro: uma query presa não pode segurar o close da fila. */
      for (const session of list) {
        try {
          await session.conn.breakExecution();
        } catch {
          /* sem execução em voo */
        }
      }
      await closeSessions(list);
    })();
  };
  contents.on('did-finish-load', () => {
    loadedOnce = true;
  });
  contents.on('did-start-loading', () => {
    if (!loadedOnce) return;
    loadedOnce = false;
    closeOrphans('reload');
  });
  contents.on('render-process-gone', () => closeOrphans('crash'));
  contents.on('destroyed', () => closeOrphans('destroyed'));
}

function createWindow() {
  const saved = loadWindowState();
  const win = new BrowserWindow({
    width: saved?.width ?? 1400,
    height: saved?.height ?? 900,
    ...(saved?.x != null && saved?.y != null ? { x: saved.x, y: saved.y } : {}),
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0c0b12',
    autoHideMenuBar: true,
    title: 'OctoBase — Oracle IDE',
    show: false,
    ...(app.isPackaged ? {} : { icon: path.join(__dirname, '../build/icon.png') }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  if (saved?.maximized) win.once('ready-to-show', () => win.maximize());
  let stateTimer: NodeJS.Timeout | undefined;
  const scheduleState = () => {
    if (stateTimer) clearTimeout(stateTimer);
    stateTimer = setTimeout(() => saveWindowState(win), 300);
  };
  win.on('resize', scheduleState);
  win.on('move', scheduleState);
  win.on('close', event => {
    if (stateTimer) clearTimeout(stateTimer);
    saveWindowState(win);
    if (quitting || quitTxDecision) return;
    const dirty = [...sessions.values()].filter(session => session.txDirty);
    if (!dirty.length) return;
    /* Fechar pelo X precisa perguntar ANTES de destruir a janela. Cancelar
       mantém a janela e as sessões; Commit/Rollback segue para o shutdown. */
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: 'Transações abertas',
      message: `${dirty.length} sessão(ões) com alterações não commitadas.`,
      detail: 'O que fazer antes de fechar?',
      buttons: ['Commit e sair', 'Rollback e sair', 'Cancelar'],
      defaultId: 2,
      cancelId: 2,
      noLink: true,
    });
    if (choice === 2) return;
    quitTxDecision = choice === 0 ? 'commit' : 'rollback';
    if (choice === 0) quitCommitSessions = dirty;
    win.close();
  });
  /* Navegação: a janela só pode continuar no próprio app. Links externos vão
     para o navegador; qualquer outra navegação é negada. */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isTrustedSenderUrl(url) || url.startsWith('data:text/html')) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  installDebugReloadGuard(win.webContents, reason => {
    void abortAllDebugsForRenderer(reason);
  });
  installRendererLifecycleGuard(win.webContents);

  let shown = false;
  const showWindow = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
  };
  /* `ready-to-show` pode nunca chegar se o load falhar (Vite fora do ar,
     dist ausente, build em andamento). O teto garante que a janela apareça
     com o erro em vez de deixar o app sem interface. */
  const showFallback = setTimeout(showWindow, 5000);
  win.once('ready-to-show', () => {
    clearTimeout(showFallback);
    showWindow();
  });
  win.once('closed', () => clearTimeout(showFallback));

  win.webContents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    /* -3 = ERR_ABORTED (navegação cancelada/redirecionada), não é falha real. */
    if (!isMainFrame || code === -3) return;
    console.error(`[startup] falha ao carregar ${failedUrl}: ${code} ${description}`);
    clearTimeout(showFallback);
    const page = startupFailurePage(failedUrl, `${code}: ${description}`);
    win
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
      .catch(error => console.error(`[startup] falha ao exibir diagnóstico: ${error?.message ?? error}`));
    showWindow();
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL).catch(error => {
      /* O `did-fail-load` cobre a maior parte; ERR_ABORTED é a navegação
         original cancelada pela página de diagnóstico, não uma falha nova. */
      if (error?.code === 'ERR_ABORTED' || /ERR_ABORTED/.test(String(error?.message ?? ''))) {
        return;
      }
      console.error(`[startup] loadURL falhou: ${error?.message ?? error}`);
    });
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html')).catch(error => {
      if (error?.code === 'ERR_ABORTED' || /ERR_ABORTED/.test(String(error?.message ?? ''))) {
        return;
      }
      console.error(`[startup] loadFile falhou: ${error?.message ?? error}`);
    });
  }
}

/** No Linux, `libclntsh.so` resolve as dependências irmãs apenas se a pasta
 *  estiver **primeira** no `LD_LIBRARY_PATH` antes de o processo iniciar;
 *  alterar `process.env` depois não afeta o loader. Resolve `true` quando um
 *  re-exec foi confirmado (o processo vai morrer), `false` quando dispensado ou
 *  quando o spawn falhou — nesse caso o init continua e falha fechado. */
function ensureLinuxLibraryPath(): Promise<boolean> {
  const resolved = resolveClientDir({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    /* Em dev o main roda de dist-electron/main.js; a raiz do projeto é um nível
       acima. Empacotado usa resourcesPath e ignora appPath. */
    appPath: path.resolve(__dirname, '..'),
    platform: process.platform,
    arch: process.arch,
    env: process.env,
  });

  const plan = planLinuxReexec({
    platform: process.platform,
    env: process.env,
    libDir: resolved.libDir,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    /* `OCTOBASE_MODULE` é o nome público do produto (também usado no
       `v$session.module`); o AppImage gerado começa com ele. */
    productName: OCTOBASE_MODULE,
  });
  if (!plan.reexec) {
    if (process.platform === 'linux') console.log(`[oracle] re-exec dispensado: ${plan.reason}`);
    return Promise.resolve(false);
  }

  return new Promise<boolean>(resolve => {
    let settled = false;
    const child = spawn(plan.execPath, process.argv.slice(1), {
      detached: true,
      stdio: 'inherit',
      env: plan.env,
      cwd: process.cwd(),
    });
    /* `app.relaunch()` não propaga `process.env` alterado, por isso o spawn
       explícito. Só saímos depois que a nova instância subiu: se o spawn
       falhar (ENOENT/EACCES), sair deixaria o usuário sem janela e sem banner. */
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      console.log(`[oracle] reiniciando com LD_LIBRARY_PATH=${resolved.libDir} (${plan.execPath})`);
      child.unref();
      resolve(true);
      app.exit(0);
    });
    child.once('error', error => {
      if (settled) return;
      settled = true;
      console.error(
        `[oracle] re-exec falhou (${error?.message ?? error}); ` +
        'init continua sem LD_LIBRARY_PATH e deve falhar com banner',
      );
      resolve(false);
    });
  });
}

/** Inicializa o thick antes de qualquer janela/IPC de conexão. */
function startOracleClient(): OracleClientState {
  /* `TNS_ADMIN` é pasta do usuário: nunca é criada (um mkdir em montagem morta
     travaria o startup). Só `userData/oracle-config` é criada quando falta.
     Sem pasta utilizável, o init roda com os padrões do client. */
  const config = prepareOracleConfigDir({ userDataPath: app.getPath('userData'), env: process.env });
  if (config.reason) console.warn(`[oracle] configuração global: ${config.reason}`);
  const configDir = config.configDir;

  /* `NLS_LANG` não é definida nem removida pelo app: o node-oracledb thick usa
     AL32UTF8 sempre. Se o ambiente do usuário a define, registramos para o
     diagnóstico não parecer que o charset veio dela. */
  if (String(process.env.NLS_LANG ?? '').trim()) {
    console.warn(
      '[oracle] NLS_LANG está definida no ambiente; o node-oracledb thick a ignora (charset AL32UTF8)',
    );
  }

  const resolved = resolveClientDir({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    /* Mesma regra do re-exec: em dev, a raiz do projeto fica acima de
       dist-electron; empacotado usa resourcesPath/instantclient. */
    appPath: path.resolve(__dirname, '..'),
    platform: process.platform,
    arch: process.arch,
    env: process.env,
  });
  const result = initThickClient(oracledb, resolved.libDir, configDir);

  /* Conflito de `LD_LIBRARY_PATH` (AppImage re-exporta `$APPDIR/usr/lib` na
     frente do nosso): se outra pasta com `libclntsh.so` vem antes, o client
     carregado pode ser de outra Release Update. Registrado no diagnóstico. */
  const conflicting = findEarlierClientLibrary(resolved.libDir, process.platform, process.env);
  if (conflicting) {
    console.warn(
      `[oracle] outra biblioteca do Oracle Client vem antes no LD_LIBRARY_PATH: ${conflicting} ` +
      `(esperado ${resolved.libDir}); confira a versão carregada em v$version/CLIENT_VERSION`,
    );
  }
  const clientWarning = conflicting
    ? `Existe outro Oracle Client antes no LD_LIBRARY_PATH (${conflicting}). ` +
      'O cliente carregado pode não ser o 19c embarcado.'
    : undefined;

  const warnings = [config.reason, clientWarning].filter(Boolean);
  const configWarning = warnings.length ? warnings.join(' ') : undefined;

  if (result.ok) {
    console.log(
      `[oracle] thick mode enabled: ${result.version} ` +
      `(${resolved.source}: ${result.libDir}; config: ${result.configDir ?? 'padrões do client'}; pasta: ${config.dir})`,
    );
    return {
      ok: true,
      libDir: result.libDir,
      configDir: result.configDir ?? config.dir,
      version: result.version,
      source: resolved.source,
      configWarning,
    };
  }

  console.error(
    `[oracle] thick startup failed: ${result.code}: ${result.message} ` +
    `(libDir=${resolved.libDir}; configDir=${config.configDir ?? 'não usada'})`,
  );
  return {
    ok: false,
    code: result.code,
    message: result.message,
    libDir: result.libDir,
    configDir: config.dir,
    configWarning,
    missing: result.missing,
    expected: result.expected,
  };
}

/* Uma única instância: duas cópias escrevem no mesmo connections.json e no
   mesmo .tmp (última gravação vence). A segunda apenas foca a janela existente. */
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
let mainWindow: BrowserWindow | null = null;
app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  installFileLogger();
  // No Linux, o re-exec garante o LD_LIBRARY_PATH antes do loader carregar o
  // client; a segunda instância segue para o init normal.
  if (await ensureLinuxLibraryPath()) return;
  // `app.getPath('userData')` só é confiável depois de ready; o client vem antes
  // de createWindow para que nenhum IPC consiga conectar em thin.
  try {
    oracleClientState = startOracleClient();
  } catch (error: any) {
    /* Qualquer exceção fora do init (fs, types, paths) ainda precisa deixar o
       editor abrir com diagnóstico — nunca um processo sem banner. */
    const message = error?.message ?? String(error);
    console.error(`[oracle] startup inesperado: ${message}`);
    oracleClientState = {
      ok: false,
      code: 'E_ORACLE_CLIENT_STARTUP',
      message: `Falha inesperada ao preparar o Oracle Instant Client.\n\nDetalhe: ${message}`,
      libDir: '',
      configDir: '',
      missing: [],
      expected: [],
    };
  }
  try {
    createWindow();
    installApplicationMenu();
  } catch (error: any) {
    const message = error?.stack ?? String(error);
    console.error(`[startup] createWindow failed: ${message}`);
    dialog.showErrorBox(
      'Falha ao abrir a janela do OctoBase',
      `A janela principal não pôde ser criada.\n\nDetalhe: ${error?.message ?? error}`,
    );
    app.quit();
  }
  /* O diálogo de falha é modal; ele é pedido pelo renderer depois que o banner
     já está montado (PRD-003 §4.2), para o status nunca ficar preso atrás dele. */
});
app.on('window-all-closed', () => {
  sqlFileWatcher.closeAll();
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => sqlFileWatcher.closeAll());

/* Encerramento do app: encerra os debugs (abort + teto) e derruba as sessões de
   execução, para não deixar conexões penduradas no servidor Oracle
   (CONNECTIONS.md §8). O debug vem primeiro: DETACH_SESSION depende do alvo vivo. */
let quitting = false;
let quitCommitSessions: OracleSession[] = [];
let quitTxDecision: 'commit' | 'rollback' | null = null;

app.on('before-quit', event => {
  if (quitting || (!sessions.size && !debugRegistry.size)) return;
  /* §1.1: fechar a aplicação com transação aberta pergunta Commit/Rollback/Ask
     antes de qualquer teardown. O diálogo é nativo para funcionar mesmo com o
     renderer travado. */
  const dirty = [...sessions.values()].filter(session => session.txDirty);
  if (dirty.length && !quitTxDecision) {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const options = {
      type: 'question' as const,
      title: 'Transações abertas',
      message: `${dirty.length} sessão(ões) com alterações não commitadas.`,
      detail: 'O que fazer antes de sair? Sessões sem resposta sofrerão rollback.',
      buttons: ['Commit e sair', 'Rollback e sair', 'Cancelar'],
      defaultId: 2,
      cancelId: 2,
      noLink: true,
    };
    const choice = parent
      ? dialog.showMessageBoxSync(parent, options)
      : dialog.showMessageBoxSync(options);
    if (choice === 2) {
      event.preventDefault();
      return;
    }
    quitTxDecision = choice === 0 ? 'commit' : 'rollback';
    quitCommitSessions = choice === 0 ? dirty : [];
  }
  event.preventDefault();
  quitting = true;
  suppressDebugLeakCheck = true;
  /* PRD-006/FR-4: debugs primeiro (DETACH depende do alvo vivo), depois as
     sessões; cada fase tem teto de 3 s e falha individual não pula a outra. */
  void shutdownSequence({
    abortDebugs: () => closeAllDebugSessions(debugDeps),
    closeSessions: async () => {
      const list = [...sessions.values()];
      /* Quem escolheu "Commit e sair" no diálogo nativo: aplica na própria
         sessão da aba, antes do close (o close faz rollback do restante). */
      if (quitCommitSessions.length) {
        const toCommit = quitCommitSessions.filter(session => sessions.has(session.id));
        quitCommitSessions = [];
        await Promise.allSettled(
          toCommit.map(session =>
            withSessionOp(session, async () => {
              try {
                await session.conn.commit();
                session.txDirty = false;
              } catch (e: any) {
                console.warn(`[shutdown] commit da sessão ${session.id} falhou:`, e?.message ?? e);
              }
            }),
          ),
        );
      }
      /* Passa pela fila: um post em voo termina antes do close. */
      await closeSessions(list);
      /* Segurança: cursor sem sessão viva (hot reload/caminho de erro). */
      await resultCursors.closeAll();
      /* Segurança: metadata de conexões que não tinham mais abas. */
      await Promise.allSettled(
        [...metadataSessions.keys()].map(connectionId => closeMetadataSession(connectionId)),
      );
      return list.length;
    },
    timeoutMs: 3000,
    log: (line: string) => console.log(line),
  }).finally(() => app.quit());
});

// ---- Oracle IPC ----
// Derivado do REA: TOracleSession/Logon + OCISessionBegin. Modo "Multi session"
//: cada aba de execução tem a própria sessão, schema e transação.
// Debugger usa sessão dedicada (DUAL) via SYS.DBMS_DEBUG — initialize/attach/breakpoint/continue/synchronize.

handleIpc('oracle:clientStatus', () => {
  const base = oracleClientState ?? {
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
    const outcome0 = statementOutcome(sql);
    // EXEC/EXECUTE viram bloco anônimo; o outcome preserva o verb do statement original.
    const cleaned = sql;
    const statementSchema = schema;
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

/* Próxima página do scroll da SQL Window. O cursor
   pertence à sessão que o abriu; qualquer falha de fetch o encerra e pede uma
   nova execução — nunca fica um cursor meio-vivo no registry. */
type ResultCursorRequest = { sessionId?: unknown; cursorId?: unknown; pageSize?: unknown };

function cursorRequest(request: ResultCursorRequest) {
  const session = sessionOf(String(request?.sessionId ?? ''));
  const cursorId = String(request?.cursorId ?? '');
  return { session, cursorId, entry: resultCursors.get(cursorId, session.id) };
}

function cursorFailure(error: unknown): Error {
  const message = String((error as any)?.message ?? error ?? '');
  if (message.startsWith(RESULT_CURSOR_EXPIRED) || message.startsWith(RESULT_CURSOR_BUSY)) {
    return error as Error;
  }
  /* Concorrência no driver não invalida o cursor: pede para tentar de novo. */
  if (/NJS-017/.test(message)) {
    return new Error('O resultado está em uso — tente novamente.');
  }
  return new Error(`${RESULT_CURSOR_EXPIRED} (${message})`);
}

function isCursorBusy(error: unknown): boolean {
  const message = String((error as any)?.message ?? error ?? '');
  return message.startsWith(RESULT_CURSOR_BUSY) || /NJS-017/.test(message);
}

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
    if (!token || !mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('results:exportProgress', { token, rows: count, bytes });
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

/* LOB sob demanda — o renderer recebe só descritores. `lobRead` devolve o
   prefixo do CLOB para o popup; `lobSave` grava BLOB/CLOB em chunks no main. */
type LobReadRequest = {
  sessionId?: unknown;
  token?: unknown;
  maxChars?: unknown;
};

type LobSaveRequest = {
  sessionId?: unknown;
  token?: unknown;
  editId?: unknown;
  rowId?: unknown;
  column?: unknown;
  row?: unknown;
};

function lobEntryOf(request: { sessionId?: unknown; token?: unknown }) {
  const sessionId = String(request?.sessionId ?? '');
  const token = String(request?.token ?? '');
  sessionOf(sessionId);
  const entry = lobRegistry.get(sessionId, token);
  if (!entry) throw new Error(LOB_EXPIRED_MESSAGE);
  return entry;
}


/* -------------------- Edição in-cell (FOR UPDATE / ROWID) -------------------- */

async function fetchLobByRowId(
  session: OracleSession,
  plan: EditPlan,
  resultColumn: string,
  rowId: string,
): Promise<{ entry: LobEntry; ref: LobRef } | null> {
  const column = plan.columns[resultColumn];
  if (!column || (column.kind !== 'clob' && column.kind !== 'blob')) {
    throw new Error('A coluna não é um LOB editável.');
  }
  const r = await session.conn.execute(
    `select ${quoteIdent(column.base)} as "QC_LOB"
       from ${quoteIdent(plan.table.owner)}.${quoteIdent(plan.table.table)}
      where rowid = :rid`,
    { rid: rowId },
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  const value = (r.rows as any[])?.[0]?.QC_LOB;
  if (value == null) return null;
  const kind =
    column.kind === 'blob'
      ? 'BLOB'
      : column.nativeType.toUpperCase().startsWith('NCLOB')
        ? 'NCLOB'
        : 'CLOB';
  const ref = lobRegistry.register(session.id, kind, value);
  if (!ref) throw new Error('Não foi possível registrar o LOB atualizado.');
  const entry = lobRegistry.get(session.id, ref.__qcLob);
  if (!entry) throw new Error(LOB_EXPIRED_MESSAGE);
  return { entry, ref };
}

async function resolveLobEntry(
  session: OracleSession,
  request: { token?: unknown; editId?: unknown; rowId?: unknown; column?: unknown },
): Promise<LobEntry> {
  if (request?.token) {
    return lobEntryOf({ sessionId: session.id, token: request.token });
  }
  const editId = String(request?.editId ?? '');
  const rowId = String(request?.rowId ?? '');
  const column = String(request?.column ?? '');
  if (!editId || !rowId || !column) throw new Error('Identidade do LOB ausente.');
  const plan = editRegistry.get(editId, session.id);
  const found = await fetchLobByRowId(session, plan, column, rowId);
  if (!found) throw new Error('O LOB está nulo; nada para abrir.');
  return found.entry;
}

async function executeSingleRowUpdate(
  session: OracleSession,
  sql: string,
  binds: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await session.conn.execute(sql, binds, { autoCommit: false });
  if (Number(result.rowsAffected) !== 1) {
    return {
      ok: false,
      error: 'A linha não existe mais ou não pertence a esta transação.',
    };
  }
  return { ok: true };
}

async function refreshEditedRow(
  session: OracleSession,
  plan: EditPlan,
  edited: EditColumn,
  editedColumn: string,
  rowId: string,
): Promise<{
  row: Record<string, unknown>;
  lob?: { column: string; ref: LobRef };
  refreshWarning?: string;
}> {
  const row: Record<string, unknown> = {};
  let refreshWarning: string | undefined;
  const baseColumns: string[] = [];
  const seen = new Set<string>();
  for (const column of Object.values(plan.columns)) {
    if (!column.base || column.kind === 'clob' || column.kind === 'blob') continue;
    const key = column.base.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    baseColumns.push(column.base);
  }

  if (baseColumns.length) {
    const numberColumns = Object.values(plan.columns)
      .filter(column => column.kind === 'number' && column.base)
      .map(column => column.base);
    const sql = buildRefreshSelect(plan.table, baseColumns, rowId);
    const result = await session.conn.execute(sql, { rid: rowId }, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      ...(numberColumns.length
        ? { fetchTypeHandler: numberTextFetcher(numberColumns) }
        : {}),
    });
    const raw = (result.rows as any[])?.[0];
    if (!raw) {
      refreshWarning =
        'A linha não foi encontrada após o UPDATE; confira o resultado com uma nova execução.';
    } else {
      const sanitized = sanitizeRows([raw])[0];
      const byBase = new Map(
        Object.entries(sanitized).map(([key, value]) => [key.toUpperCase(), value]),
      );
      for (const [resultColumn, column] of Object.entries(plan.columns)) {
        if (!column.base || column.kind === 'clob' || column.kind === 'blob') continue;
        const value = byBase.get(column.base.toUpperCase());
        row[resultColumn] = value === undefined ? null : value;
      }
    }
  }

  let lob: { column: string; ref: LobRef } | undefined;
  if (edited.kind === 'clob' || edited.kind === 'blob') {
    const found = await fetchLobByRowId(session, plan, editedColumn, rowId);
    if (found) lob = { column: editedColumn, ref: found.ref };
    else row[editedColumn] = null;
  }

  return {
    row,
    ...(lob ? { lob } : {}),
    ...(refreshWarning ? { refreshWarning } : {}),
  };
}

handleIpc('results:postCell', async (_e, request: PostCellRequest) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  return withSessionOp(session, async (): Promise<PostCellResult> => {
    try {
      const plan = editRegistry.get(String(request?.editId ?? ''), session.id);
      const column = String(request?.column ?? '');
      const definition = plan.columns[column];
      if (!definition || !definition.editable) {
        return { ok: false, code: 'validation', error: 'Coluna não editável neste resultado.' };
      }
      const rowId = String(request?.rowId ?? '');
      if (!rowId) {
        return { ok: false, code: 'validation', error: 'ROWID da linha ausente.' };
      }

      const value = request?.value;
      const fileValue =
        value && typeof value === 'object' && 'fileToken' in value
          ? value
          : null;

      if (fileValue) {
        if (definition.kind !== 'blob') {
          return { ok: false, code: 'validation', error: 'Upload de arquivo só vale para BLOB.' };
        }
        const fileToken = String(fileValue.fileToken);
        let file: { path: string; name: string; size: number };
        try {
          /* peek: o token só é consumido depois do UPDATE bem-sucedido; uma
             falha de stat/stale permite tentar de novo sem reescolher. */
          file = blobFileRegistry.peek(fileToken, session.id);
        } catch (error: any) {
          return { ok: false, code: 'validation', error: String(error?.message ?? error) };
        }
        let stat: fs.Stats;
        try {
          stat = await fs.promises.stat(file.path);
        } catch {
          return { ok: false, code: 'validation', error: 'O arquivo escolhido não existe mais.' };
        }
        if (!stat.isFile()) {
          return { ok: false, code: 'validation', error: 'O caminho escolhido não é um arquivo.' };
        }
        if (stat.size > BLOB_FILE_MAX_BYTES) {
          return { ok: false, code: 'validation', error: 'Arquivo excede o limite de 512 MiB.' };
        }

        if (stat.size === 0) {
          const update = buildBlobUpdate(plan.table, definition, rowId, true);
          const result = await executeSingleRowUpdate(session, update.sql, update.binds);
          if (!result.ok) return { ok: false, code: 'stale', error: result.error };
        } else {
          const lob = await session.conn.createLob(oracledb.BLOB);
          try {
            await pipeline(fs.createReadStream(file.path, { highWaterMark: 4 * 1024 * 1024 }), lob);
            const update = buildBlobUpdate(plan.table, definition, rowId, false);
            const result = await executeSingleRowUpdate(session, update.sql, {
              ...update.binds,
              v: lob,
            });
            if (!result.ok) return { ok: false, code: 'stale', error: result.error };
          } finally {
            try {
              await lob.destroy();
            } catch {
              /* LOB temporário já liberado */
            }
          }
        }
        blobFileRegistry.consume(fileToken, session.id);
      } else {
        const raw = value === null || value === undefined ? null : String(value);
        const validated = validateEditValue(definition, raw);
        if (!validated.ok) {
          return { ok: false, code: 'validation', error: validated.error };
        }
        const update = buildUpdate(plan.table, definition, rowId, validated.value);
        const binds: Record<string, any> = { ...update.binds };
        if (update.lobType && 'v' in binds) {
          binds.v = {
            val: binds.v,
            type:
              update.lobType === 'nclob'
                ? oracledb.DB_TYPE_NCLOB
                : oracledb.DB_TYPE_CLOB,
          };
        }
        const result = await executeSingleRowUpdate(session, update.sql, binds);
        if (!result.ok) return { ok: false, code: 'stale', error: result.error };
      }

      session.txDirty = true;
      let refreshed: {
        row: Record<string, unknown>;
        lob?: { column: string; ref: LobRef };
        refreshWarning?: string;
      } = { row: {} };
      try {
        refreshed = await refreshEditedRow(session, plan, definition, column, rowId);
      } catch (error: any) {
        refreshed = {
          row: {},
          refreshWarning: `O valor foi gravado, mas a releitura falhou: ${String(
            error?.message ?? error,
          )}`,
        };
      }
      return {
        ok: true,
        ...(Object.keys(refreshed.row).length ? { row: refreshed.row } : {}),
        ...(refreshed.lob ? { lob: refreshed.lob } : {}),
        pendingTx: true,
        rowsAffected: 1,
        ...(refreshed.refreshWarning
          ? { refreshWarning: refreshed.refreshWarning }
          : {}),
      };
    } catch (error) {
      if (error instanceof EditExpiredError) {
        return { ok: false, code: 'expired', error: error.message };
      }
      return {
        ok: false,
        code: 'oracle',
        error: String((error as any)?.message ?? error),
      };
    }
  });
});

handleIpc('results:pickBlobFile', async (_e, request: { sessionId?: unknown; column?: unknown }) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  const column = String(request?.column ?? 'BLOB').slice(0, 80);
  const opts: OpenDialogOptions = {
    title: `Carregar arquivo para ${column}`,
    properties: ['openFile'],
  };
  const win = dialogWindow();
  const picked = win
    ? await dialog.showOpenDialog(win, opts)
    : await dialog.showOpenDialog(opts);
  if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
  const filePath = picked.filePaths[0];
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) throw new Error('O caminho escolhido não é um arquivo.');
  if (stat.size > BLOB_FILE_MAX_BYTES) {
    throw new Error('Arquivo excede o limite de 512 MiB para upload de BLOB.');
  }
  /* A aba pode ter sido fechada enquanto o diálogo nativo estava aberto; o
     closeSession já drenou o registry dela. Não cria token órfão. */
  if (!sessions.has(session.id)) {
    throw new Error('A sessão foi encerrada durante a escolha do arquivo.');
  }
  const token = blobFileRegistry.add(session.id, {
    path: filePath,
    name: path.basename(filePath),
    size: stat.size,
  });
  return {
    canceled: false,
    token,
    name: path.basename(filePath),
    size: stat.size,
  };
});

handleIpc('results:lobEditText', async (_e, request: LobReadRequest) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  return withSessionOp(session, async () => {
    const entry = await resolveLobEntry(session, request ?? {});
    return readLobPreview(entry, { previewMaxChars: CLOB_EDIT_MAX_CHARS });
  });
});

handleIpc('results:lobRead', async (_e, request: LobReadRequest) => {
  const entry = lobEntryOf(request ?? {});
  if (entry.kind === 'BLOB') throw new Error('BLOB não tem preview de texto; use o download.');
  const requested = Number(request?.maxChars);
  const maxChars =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), LOB_PREVIEW_MAX_CHARS)
      : LOB_PREVIEW_MAX_CHARS;
  return readLobPreview(entry, { previewMaxChars: maxChars });
});

handleIpc('results:lobPreview', async (_e, request: { sessionId?: unknown; token?: unknown; maxBytes?: unknown }) => {
  const entry = lobEntryOf(request ?? {});
  if (entry.kind !== 'BLOB') throw new Error('Preview binário disponível apenas para BLOB.');
  const requested = Number(request?.maxBytes);
  const maxBytes =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), LOB_BLOB_PREVIEW_MAX_BYTES)
      : LOB_BLOB_PREVIEW_MAX_BYTES;
  return readBlobPreview(entry, { previewMaxBytes: maxBytes });
});

handleIpc('results:lobSave', async (_e, request: LobSaveRequest) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  const entry = request?.token
    ? lobEntryOf(request ?? {})
    : await withSessionOp(session, () => resolveLobEntry(session, request ?? {}));
  const column = String(request?.column ?? 'LOB').slice(0, 80);
  const rowNumber = Number(request?.row);
  const row = Number.isInteger(rowNumber) && rowNumber > 0 ? rowNumber : undefined;

  /* Falha de locator precisa aparecer antes do diálogo nativo, não depois. */
  const mime = await sniffLobMime(entry);

  let dir = '';
  try { dir = app.getPath('downloads'); } catch {}
  if (!dir) dir = app.getPath('home');
  const ext = extensionForMime(mime);
  const opts: SaveDialogOptions = {
    title: `Salvar ${entry.kind} — ${column}`,
    defaultPath: path.join(dir, suggestedLobFileName(column, row, mime)),
    filters: [
      { name: ext.toUpperCase(), extensions: [ext] },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
  };
  const win = dialogWindow();
  const picked = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (picked.canceled || !picked.filePath) return { canceled: true };

  const target = path.extname(picked.filePath) ? picked.filePath : `${picked.filePath}.${ext}`;
  const summary = await writeLobFile(target, entry);
  return { canceled: false, path: target, bytes: summary.bytes, mime };
});

handleIpc('oracle:tableDetails', async (_e, sessionId: string, owner: string, table: string) => {
  const session = sessionOf(sessionId);
  const o = String(owner ?? '');
  const t = String(table ?? '');
  if (!o || !t) throw new Error('Owner e tabela são obrigatórios');
  // Uma chamada por clique: as cinco seções são independentes e falham isoladas.
  const [structure, data, constraints, indexes, ddl] = await Promise.all([
    tableStructure(session, o, t),
    tableData(session, o, t),
    tableConstraints(session, o, t),
    tableIndexes(session, o, t),
    tableDdl(session, o, t),
  ]);
  return { structure, data, constraints, indexes, ddl };
});

/* Diagrama ER do schema da sessão: o renderer nunca manda owner — o main usa
   `session.schema`. Somente SELECTs de dicionário, na fila da sessão, com
   callTimeout próprio (60s) restaurado mesmo em erro. */
handleIpc('oracle:schemaDiagram', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  const owner = String(session.schema || '');
  if (!owner) return { ok: false, error: 'Sessão sem schema.' };
  return withSessionOp(session, async () => {
    const previousTimeout = session.conn.callTimeout;
    try {
      session.conn.callTimeout = 60000;
      const diagram = await readSchemaDiagram(
        async (sql, binds) => {
          const result = await session.conn.execute(sql, binds, {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
            fetchArraySize: 512,
          });
          return { rows: (result.rows as any[]) ?? [] };
        },
        owner,
        Date.now(),
      );
      return { ok: true, diagram };
    } catch (error: any) {
      return { ok: false, error: error?.message ?? String(error) };
    } finally {
      session.conn.callTimeout = previousTimeout;
    }
  });
});

/* Detalhe unificado do Explorer: o renderer manda o tipo do dicionário e
   recebe as seções daquele tipo. Table/View/Sequence/Index têm DDL canônico;
   Package abre cabeçalho e corpo juntos (Cabeçalho e Corpo). */
type ObjectDetailsKind = 'TABLE' | 'VIEW' | 'SEQUENCE' | 'INDEX' | 'PACKAGE';

function objectDetailsKind(type: string): ObjectDetailsKind | null {
  const t = String(type ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (t === 'PACKAGE BODY') return 'PACKAGE';
  if (t === 'TABLE' || t === 'VIEW' || t === 'SEQUENCE' || t === 'INDEX' || t === 'PACKAGE') return t;
  return null;
}

handleIpc('oracle:objectDetails', async (_e, sessionId: string, owner: string, name: string, type: string) => {
  const session = sessionOf(sessionId);
  const o = String(owner ?? '');
  const n = String(name ?? '');
  const kind = objectDetailsKind(type);
  if (!o || !n) throw new Error('Owner e nome do objeto são obrigatórios');
  if (!kind) throw new Error(`Detalhe não suportado para o tipo "${type}".`);

  if (kind === 'TABLE') {
    const [structure, data, constraints, indexes, ddl] = await Promise.all([
      tableStructure(session, o, n),
      tableData(session, o, n),
      tableConstraints(session, o, n),
      tableIndexes(session, o, n),
      tableDdl(session, o, n),
    ]);
    return { kind, structure, data, constraints, indexes, ddl };
  }
  if (kind === 'VIEW') {
    return { kind, ...(await viewDetails(session, o, n)) };
  }
  if (kind === 'SEQUENCE') {
    return { kind, ...(await sequenceDetails(session, o, n)) };
  }
  if (kind === 'INDEX') {
    return { kind, ...(await indexDetails(session, o, n)) };
  }
  return { kind, ...(await packageDetails(session, o, n)) };
});

type ObjectSectionKey =
  | 'structure'
  | 'data'
  | 'constraints'
  | 'indexes'
  | 'tables'
  | 'properties'
  | 'ddl'
  | 'spec'
  | 'body';

/* Detalhe sob demanda: o clique na tabela carrega só Estrutura; Dados,
   Constraints, Índices e Script só consultam o dicionário quando a aba abre. */
handleIpc(
  'oracle:objectSection',
  async (
    _e,
    sessionId: string,
    owner: string,
    name: string,
    type: string,
    section: string,
  ) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '');
    const n = String(name ?? '');
    const kind = objectDetailsKind(type);
    const s = String(section ?? '').trim().toLowerCase() as ObjectSectionKey;
    if (!o || !n) throw new Error('Owner e nome do objeto são obrigatórios');
    if (!kind) throw new Error(`Detalhe não suportado para o tipo "${type}".`);

    /* Estrutura/constraints/índices/DDL são leituras de dicionário: usam a
       sessão de metadados (fallback: aba). "Dados" fica na aba para enxergar a
       transação corrente. */
    if (kind === 'TABLE') {
      /* A primeira aba pode usar a aba se a metadata ainda estiver abrindo;
         as demais já esperam a metadata. */
      if (s === 'structure') return onDictionary(session, true, sc => tableStructure(sc, o, n));
      if (s === 'data') return tableData(session, o, n);
      if (s === 'constraints') return onDictionary(session, false, sc => tableConstraints(sc, o, n));
      if (s === 'indexes') return onDictionary(session, false, sc => tableIndexes(sc, o, n));
      if (s === 'ddl') return onDictionary(session, false, sc => tableDdl(sc, o, n));
    }
    if (kind === 'VIEW') {
      if (s === 'structure') return onDictionary(session, true, sc => tableStructure(sc, o, n));
      if (s === 'data') return tableData(session, o, n);
      if (s === 'constraints') return onDictionary(session, false, sc => tableConstraints(sc, o, n));
      if (s === 'tables') return onDictionary(session, false, sc => viewTables(sc, o, n));
      if (s === 'ddl') return onDictionary(session, false, sc => objectDdl(sc, 'VIEW', o, n));
    }
    if (kind === 'PACKAGE') {
      if (s === 'spec') return onDictionary(session, true, sc => objectSource(sc.conn, o, n, 'PACKAGE'));
      if (s === 'body') return onDictionary(session, false, sc => objectSource(sc.conn, o, n, 'PACKAGE BODY'));
    }
    if (kind === 'INDEX') {
      if (s === 'properties') return onDictionary(session, true, sc => indexProperties(sc, o, n));
      if (s === 'ddl') return onDictionary(session, false, sc => objectDdl(sc, 'INDEX', o, n));
    }
    throw new Error(`Seção "${section}" não suportada para ${kind}.`);
  },
);

/** Adaptador do executor do Modelo para a conexão do dicionário. */
function viewJoinRunQuery(conn: any) {
  return async (sql: string, binds: Record<string, string>) => {
    const result = await conn.execute(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    return { rows: (result.rows as any[]) ?? [] };
  };
}

/* Pré-carga de VIEW: Constraints, Tabelas e Script num lote. O Modelo tem
   chamada própria (oracle:viewJoinGraph) para não esperar a expansão recursiva
   de Tabelas nem o DBMS_METADATA. Cada seção falha isolada. */
handleIpc(
  'oracle:viewSections',
  async (_e, sessionId: string, owner: string, name: string) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '');
    const n = String(name ?? '');
    if (!o || !n) throw new Error('Owner e nome da view são obrigatórios');

    const errorSection = (error: unknown) => ({
      columns: [] as string[],
      rows: [] as any[],
      error: sectionError(error),
    });
    const errorDdl = (error: unknown) => ({
      text: '',
      error: sectionError(error),
    });

    const [constraints, tables, ddl] = await Promise.all([
      onDictionary(session, false, sc => tableConstraints(sc, o, n)).catch(errorSection),
      onDictionary(session, false, sc => viewTables(sc, o, n)).catch(errorSection),
      onDictionary(session, false, sc => objectDdl(sc, 'VIEW', o, n)).catch(errorDdl),
    ]);
    return { constraints, tables, ddl };
  },
);

function callObjectType(type: string): 'PACKAGE' | 'PROCEDURE' | 'FUNCTION' | null {
  const normalized = String(type ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (normalized === 'PACKAGE' || normalized === 'PACKAGE BODY') return 'PACKAGE';
  if (normalized === 'PROCEDURE') return 'PROCEDURE';
  if (normalized === 'FUNCTION') return 'FUNCTION';
  return null;
}

/* Call graph de package/procedure/function. Primeiro nível automático; as
   expansões são chamadas por nó. Somente ALL_SOURCE/ALL_DEPENDENCIES. */
handleIpc(
  'oracle:callGraph',
  async (_e, sessionId: string, owner: string, name: string, type: string) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '') || session.schema;
    const n = String(name ?? '');
    const kind = callObjectType(type);
    if (!o || !n || !kind) {
      return { ok: false, error: 'Owner, nome e tipo PL/SQL são obrigatórios' };
    }
    try {
      return await onDictionary(session, false, sc =>
        readCallGraph(viewJoinRunQuery(sc.conn), o, n, kind, Date.now()),
      );
    } catch (error) {
      return { ok: false, error: sectionError(error) };
    }
  },
);

handleIpc(
  'oracle:callExpand',
  async (
    _e,
    sessionId: string,
    target: {
      owner?: string;
      packageName?: string | null;
      name?: string;
      kind?: string;
    },
  ) => {
    const session = sessionOf(sessionId);
    const owner = String(target?.owner ?? '') || session.schema;
    const packageName = target?.packageName == null
      ? null
      : String(target.packageName);
    const name = String(target?.name ?? '');
    const kind = String(target?.kind ?? '').toUpperCase();
    if (!owner || !name || !['PACKAGE', 'PROCEDURE', 'FUNCTION', 'ROUTINE'].includes(kind)) {
      return { ok: false, error: 'Alvo de expansão inválido' };
    }
    try {
      return await onDictionary(session, false, sc =>
        readCallExpansion(
          viewJoinRunQuery(sc.conn),
          { owner, packageName, name, kind: kind as any },
          Date.now(),
          session.id,
        ),
      );
    } catch (error) {
      return { ok: false, error: sectionError(error) };
    }
  },
);

/* Grafo de joins da view (aba Modelo e popup de views referenciadas). Somente
   SELECTs em ALL_VIEWS/ALL_DEPENDENCIES/ALL_MVIEWS; a view nunca é executada. */
handleIpc(
  'oracle:viewJoinGraph',
  async (_e, sessionId: string, owner: string, name: string) => {
    const session = sessionOf(sessionId);
    const o = String(owner ?? '') || session.schema;
    const n = String(name ?? '');
    if (!o || !n) {
      return { ok: false, error: 'Owner e nome da view são obrigatórios' };
    }
    try {
      return await onDictionary(session, false, sc =>
        readViewJoinGraph(viewJoinRunQuery(sc.conn), o, n, Date.now()),
      );
    } catch (error) {
      return { ok: false, error: sectionError(error) };
    }
  },
);

handleIpc('oracle:commit', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  return withSessionOp(session, async () => {
    await session.conn.commit();
    session.txDirty = false;
    /* O COMMIT libera os row locks: cursores de FOR UPDATE e planos de edição
       deixam de valer. Tokens de LOB continuam válidos para leitura. */
    await resultCursors.closeSession(session.id);
    editRegistry.expireSession(session.id);
    return true;
  });
});

handleIpc('oracle:rollback', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  return withSessionOp(session, async () => {
    await session.conn.rollback();
    session.txDirty = false;
    await resultCursors.closeSession(session.id);
    editRegistry.expireSession(session.id);
    return true;
  });
});

/* Conexões ativas (decisão local §7.20). A listagem usa a sessão da aba; o Kill
   abre uma transitória com a senha salva para não executar ALTER SYSTEM na
   transação da aba. A sessão atual é protegida aqui, não só na UI. */
function oracleMessage(error: unknown): string {
  return String((error as any)?.message ?? error ?? '').split('\n')[0];
}

function sessionKillError(error: unknown): { ok: false; code: string; error: string } {
  const message = oracleMessage(error);
  if (/ORA-01031/.test(message)) {
    return {
      ok: false,
      code: 'E_PRIVILEGE',
      error:
        'Privilégio insuficiente para encerrar sessões. Use SYSDBA ou conceda ALTER SYSTEM ao usuário SYSOPER.',
    };
  }
  if (/ORA-00030/.test(message)) {
    return {
      ok: false,
      code: 'E_NO_SESSION',
      error: 'A sessão não existe mais — ela pode ter sido encerrada por outro cliente.',
    };
  }
  if (/ORA-00031/.test(message)) {
    return {
      ok: false,
      code: 'E_KILL_PENDING',
      error: 'A sessão já está marcada para encerramento; aguarde o Oracle concluir.',
    };
  }
  return { ok: false, code: 'E_KILL', error: message || 'Falha ao encerrar a sessão.' };
}

handleIpc('sessions:list', async (_e, p: { sessionId: string }) => {
  try {
    const session = sessionOf(p?.sessionId);
    const rows = await listActiveSessions(session.conn);
    return { ok: true, sessions: rows, fetchedAt: new Date().toISOString() };
  } catch (error) {
    const message = oracleMessage(error);
    return {
      ok: false,
      code: 'E_LIST',
      error: /ORA-00942|ORA-01031/.test(message)
        ? 'Sem permissão para consultar V$SESSION. SYSOPER padrão não tem esse acesso: use SYSDBA ou conceda SELECT ON V_$SESSION e ALTER SYSTEM ao usuário.'
        : message || 'Falha ao consultar as conexões ativas.',
    };
  }
});

handleIpc(
  'sessions:kill',
  async (
    _e,
    p: { sessionId: string; sid: number; serial: number },
  ) => {
    const sid = Number(p?.sid);
    const serial = Number(p?.serial);
    if (!Number.isSafeInteger(sid) || sid <= 0 || !Number.isSafeInteger(serial) || serial <= 0) {
      return { ok: false, code: 'E_INVALID_TARGET', error: 'SID/serial inválidos.' };
    }
    try {
      const live = sessionOf(p?.sessionId);
      const current = await readOracleSessionIdentity(live.conn);
      if (current.sid == null || current.serial == null) {
        return {
          ok: false,
          code: 'E_SELF_CHECK',
          error:
            'Não foi possível confirmar a sessão atual; o Kill foi bloqueado por segurança.',
        };
      }
      if (current.sid === sid && current.serial === serial) {
        return {
          ok: false,
          code: 'E_KILL_SELF',
          error: 'A sessão atual não pode ser encerrada por este modal.',
        };
      }
      if (!live.connectionId) {
        return {
          ok: false,
          code: 'E_NO_CONNECTION',
          error: 'A aba não está ligada a uma conexão salva.',
        };
      }
      const saved = connStore.get(live.connectionId);
      if (!saved) {
        return {
          ok: false,
          code: 'E_NO_CONNECTION',
          error: 'Conexão salva não encontrada para abrir a sessão de Kill.',
        };
      }
      if (
        live.connectionFingerprint &&
        connectionFingerprint(saved.user, saved.connectString) !== live.connectionFingerprint
      ) {
        return {
          ok: false,
          code: 'E_CONNECTION_CHANGED',
          error:
            'A conexão salva foi alterada/corrigida depois que esta aba abriu. Feche e abra a aba novamente antes de matar sessões.',
        };
      }
      const opened = await openDebugConnection(live.connectionId, undefined, {
        callTimeout: 15000,
        /* Privilégio da sessão viva: editar a conexão salva não rebaixa a aba. */
        privilege: live.privilege,
      });
      if (opened.status === 'need-password') {
        return {
          ok: false,
          code: 'E_NEED_PASSWORD',
          error:
            'A senha da conexão não está guardada; salve a senha para encerrar sessões.',
        };
      }
      if (opened.status === 'not-found') {
        return {
          ok: false,
          code: 'E_NO_CONNECTION',
          error: 'Conexão não encontrada para abrir a sessão de Kill.',
        };
      }
      try {
        /* Defesa extra: o Alvo pode ter sido editado entre a abertura da aba e o
           Kill, mas a conexão salva ainda resolve o mesmo fingerprint. DBID +
           CON_NAME garantem que o ALTER roda no mesmo banco/PDB da lista. */
        const liveDb = await readDatabaseIdentity(live.conn);
        const killDb = await readDatabaseIdentity(opened.conn);
        if (
          !liveDb.dbid ||
          !killDb.dbid ||
          liveDb.dbid !== killDb.dbid ||
          liveDb.conName !== killDb.conName
        ) {
          return {
            ok: false,
            code: 'E_CONNECTION_CHANGED',
            error:
              'A conexão de Kill não aponta para o mesmo banco/container da sessão da aba. Kill bloqueado por segurança.',
          };
        }
        await identifyOracleSession(opened.conn, {
          kind: 'sessions',
          connectionName: opened.name,
        });
        const result = await killUserSession(opened.conn, sid, serial);
        if (!result.ok) return result;
        return {
          ok: true,
          message: `Sessão ${sid},${serial} encerrada.`,
          clientIdentifier: result.clientIdentifier,
          clientInfo: result.clientInfo,
        };
      } finally {
        try {
          await opened.conn.close();
        } catch {
          /* transitória já caiu */
        }
      }
    } catch (error) {
      return sessionKillError(error);
    }
  },
);

handleIpc(
  'oracle:objects',
  async (
    _e,
    sessionId: string,
    p?: { type?: string; name?: string; limit?: number } | string,
  ) => {
    // docs/GUIDELINES.md: a listagem carrega uma pasta
    // por vez, guarda o resultado em memória e empurra filtros para o SQL. Aqui
    // a página é por tipo, com contagem separada e cache por conexão.
    //
    // Package e Package Body são um único objeto no Explorer (popup "View Spec
    // & Body"); o corpo nunca vira uma linha
    // separada. Filtrar por "PACKAGE BODY" lista os packages correspondentes.
    //
    // O owner do Explorer é sempre o usuário do logon da aba (decisão local,
    // docs/GUIDELINES.md): o renderer não escolhe mais owner. Quando o schema
    // corrente coincide, USER_OBJECTS evita o custo de ALL_OBJECTS; caso
    // contrário, ALL_OBJECTS filtra por igualdade (sem LIKE com bind).
    const startedAt = Date.now();
    const session = sessionOf(sessionId);
    /* Compatibilidade com chamadas antigas `(sessionId, type)`; o preload novo
       manda `{ type, name, limit }`. */
    const params = typeof p === 'string' ? { type: p } : p;
    const type = String(params?.type ?? '%');
    const name = String(params?.name ?? '').trim();
    const limit = clampExplorerLimit(params?.limit);
    const { owner, countsKey, cacheScope } = explorerReadContext(session, name);
    const rowsKey = explorerCacheKey([
      cacheScope,
      owner,
      normalizeExplorerType(type),
      name,
      limit,
    ]);
    const counts = await readExplorerCounts(session, owner, name, countsKey);

    const page = await loadExplorerRows(rowsKey, () =>
      /* Page/search usam a sessão de metadados (fallback: sessão da aba). */
      runExplorerQuery(session, false, async conn => {
        const query = buildExplorerObjectsQuery({ owner, type, name, userObjects: false, limit });
        const r = await conn.execute(query.sql, query.binds, {
          outFormat: oracledb.OUT_FORMAT_ARRAY,
          fetchArraySize: limit,
        });
        const rows = ((r.rows as any[]) ?? []).map(
          row =>
            [
              String(row?.[0] ?? ''),
              String(row?.[1] ?? ''),
              String(row?.[2] ?? ''),
              String(row?.[3] ?? ''),
              sanitizeCell(row?.[4]) as string | null,
            ] as ExplorerRow,
        );
        return { rows };
      }),
    );

    const total = explorerTotalForType(type, counts);
    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[explorer] all_objects session=${sessionId} owner=${owner} type=${type || '%'} ` +
        `rows=${page.rows.length}/${total} limit=${limit}` +
        `${name ? ` name=${JSON.stringify(name)}` : ''} ${elapsedMs}ms`,
    );
    return {
      rows: page.rows,
      counts,
      total,
      truncated: total > page.rows.length,
      limit,
    };
  },
);

handleIpc(
  'oracle:objectCounts',
  async (_e, sessionId: string, p?: { type?: string; name?: string }) => {
    /* Carga inicial do Explorer: só contagens por tipo, nenhuma linha de
       objeto. A pasta só consulta linhas quando é expandida (§18.1/§18.3). */
    const startedAt = Date.now();
    const session = sessionOf(sessionId);
    const type = String(p?.type ?? '%');
    const name = String(p?.name ?? '').trim();
    const { owner, countsKey } = explorerReadContext(session, name);
    const counts = await readExplorerCounts(session, owner, name, countsKey);
    const total = explorerTotalForType(type, counts);
    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[explorer] counts all_objects session=${sessionId} owner=${owner} ` +
        `type=${type || '%'} types=${Object.keys(counts).length} total=${total}` +
        `${name ? ` name=${JSON.stringify(name)}` : ''} ${elapsedMs}ms`,
    );
    return { counts, total };
  },
);

handleIpc(
  'oracle:objectsBatch',
  async (
    _e,
    sessionId: string,
    p?: { types?: string[]; name?: string; limit?: number },
  ) => {
    /* "Expandir tudo" em um round trip: primeiras `limit` linhas de cada tipo
       visível, com um único scan/sort do dicionário. */
    const startedAt = Date.now();
    const session = sessionOf(sessionId);
    const rawTypes = Array.isArray(p?.types) ? p.types.map(String) : [];
    const types = [
      ...new Set(
        rawTypes
          .map(type => normalizeExplorerType(type))
          .filter(type => type && type !== '%' && !/[%_]/.test(type)),
      ),
    ];
    const name = String(p?.name ?? '').trim();
    const limit = clampExplorerLimit(p?.limit);
    const { owner, countsKey, cacheScope } = explorerReadContext(session, name);
    const rowsKey = explorerCacheKey([
      'batch',
      cacheScope,
      owner,
      [...types].sort().join(','),
      name,
      limit,
    ]);
    const counts = await readExplorerCounts(session, owner, name, countsKey);

    const page = await loadExplorerRows(rowsKey, () =>
      runExplorerQuery(session, false, async conn => {
        const query = buildExplorerGroupBatchQuery({
          owner,
          types,
          name,
          userObjects: false,
          limit,
        });
        const fetchSize = Math.max(128, Math.min(10000, types.length * limit));
        const r = await conn.execute(query.sql, query.binds, {
          outFormat: oracledb.OUT_FORMAT_ARRAY,
          fetchArraySize: fetchSize,
        });
        const rows = ((r.rows as any[]) ?? []).map(
          row =>
            [
              String(row?.[0] ?? ''),
              String(row?.[1] ?? ''),
              String(row?.[2] ?? ''),
              String(row?.[3] ?? ''),
              sanitizeCell(row?.[4]) as string | null,
            ] as ExplorerRow,
        );
        return { rows };
      }),
    );

    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[explorer] batch all_objects session=${sessionId} owner=${owner} ` +
        `types=${types.length} rows=${page.rows.length} limit=${limit}` +
        `${name ? ` name=${JSON.stringify(name)}` : ''} ${elapsedMs}ms`,
    );
    return { rows: page.rows, counts };
  },
);

handleIpc('oracle:objectsInvalidate', async (_e, connectionId: string | null) => {
  clearExplorerCache(connectionId ? String(connectionId) : null);
  return { ok: true };
});

// Code Assistant — camada 2. a consulta de nomes consulta o schema
// corrente e sinônimos públicos/do schema; aqui o recorte são os tipos pedidos.
// Sinônimos remotos ficam fora (não há dicionário local para resolver o tipo).
handleIpc('oracle:completionObjects', async (_e, sessionId: string) => {
  const session = sessionOf(sessionId);
  const types = `('TABLE','VIEW','PACKAGE','PROCEDURE','FUNCTION','TRIGGER','TYPE','TYPE BODY')`;
  const sql = `
    select object_name, object_type, owner as object_owner, 1 as self_flag
      from sys.all_objects
     where owner = :schema
       and object_type in ${types}
     union
    select s.synonym_name as object_name, o.object_type,
           s.table_owner as object_owner, 0 as self_flag
      from all_synonyms s
      join sys.all_objects o
        on o.owner = s.table_owner
       and o.object_name = s.table_name
     where s.owner in ('PUBLIC', :schema)
       and s.db_link is null
       and o.object_type in ${types}
     order by 1`;
  const r = await session.conn.execute(
    sql,
    { schema: sessionSchema(session) },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  return (r.rows as any[]).map(row => ({
    name: String(row[0] ?? ''),
    type: String(row[1] ?? '').toUpperCase(),
    owner: String(row[2] ?? ''),
    self: Number(row[3] ?? 0) > 0,
  }));
});

// Code Assistant — camada 3: colunas de uma table/view depois
// do alias. A ordem/tooltip é decisão local (docs/GUIDELINES.md).
// Nome sem owner resolve como o Oracle: schema corrente, sinônimo privado e,
// por último, sinônimo público. Sinônimo remoto fica fora, como na consulta de nomes.
async function resolveTableTarget(
  session: OracleSession,
  name: string,
  schema: string = sessionSchema(session),
): Promise<{ owner: string; table: string; type: string } | null> {
  const r = await session.conn.execute(
    `select owner, object_name, object_type
       from (
         select owner, object_name, object_type
           from (
             select o.owner, o.object_name, o.object_type, 1 as prio
               from all_objects o
              where o.owner = :schema
                and o.object_name = :name
                and o.object_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
             union all
             select o.owner, o.object_name, o.object_type,
                    case when s.owner = :schema then 2 else 3 end as prio
               from all_synonyms s
               join all_objects o
                 on o.owner = s.table_owner
                and o.object_name = s.table_name
              where s.owner in ('PUBLIC', :schema)
                and s.synonym_name = :name
                and s.db_link is null
                and o.object_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
           )
          order by prio
       )
      where rownum = 1`,
    { schema, name },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  const row = (r.rows as any[])?.[0];
  return row
    ? {
        owner: String(row[0]),
        table: String(row[1]),
        type: String(row[2] ?? ''),
      }
    : null;
}

/** Alvo do plano de edição: nome qualificado vem do dicionário; nome simples
    passa pela resolução do CURRENT_SCHEMA → sinônimo privado → público. */
async function resolveEditTarget(
  session: OracleSession,
  table: { owner?: string; table: string },
  schema: string,
): Promise<{ owner: string; table: string; type: string } | null> {
  if (table.owner) {
    try {
      const r = await session.conn.execute(
        `select object_type
           from all_objects
          where owner = :owner
            and object_name = :table
            and object_type in ('TABLE', 'VIEW', 'MATERIALIZED VIEW')`,
        { owner: table.owner, table: table.table },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      const type = (r.rows as any[])?.[0]?.OBJECT_TYPE;
      return type
        ? { owner: table.owner, table: table.table, type: String(type) }
        : null;
    } catch {
      return null;
    }
  }
  try {
    const resolved = await resolveTableTarget(session, table.table, schema);
    return resolved ? { owner: resolved.owner, table: resolved.table, type: resolved.type } : null;
  } catch {
    return null;
  }
}

/** Todo NUMBER sai do driver como string: o double do JS arredonda acima de
    15 dígitos e corromperia IDs/chaves antes de chegar ao grid/exportação. */
function allNumberTextFetcher(metaData: any): { type: any } | undefined {
  return isNumericDbType(metaData) ? { type: oracledb.STRING } : undefined;
}
/** Colunas NUMBER editáveis são buscadas como texto para preservar 38 dígitos. */
function numberTextFetcher(columns: string[]): ((metaData: any) => any) | undefined {
  const set = new Set(columns.map(column => column.toUpperCase()));
  if (!set.size) return undefined;
  return (metaData: any) => {
    const name = String(metaData?.name ?? '').toUpperCase();
    return set.has(name) && isNumericDbType(metaData)
      ? { type: oracledb.STRING }
      : undefined;
  };
}

function combineFetchTypeHandlers(
  ...handlers: Array<((metaData: any) => any) | undefined>
): ((metaData: any) => any) | undefined {
  const active = handlers.filter(Boolean) as Array<(metaData: any) => any>;
  if (!active.length) return undefined;
  return (metaData: any) => {
    for (const handler of active) {
      const result = handler(metaData);
      if (result) return result;
    }
    return undefined;
  };
}

function readOnlyEditInfo(reason: string, table = ''): EditInfo {
  return {
    id: '',
    editable: false,
    reason,
    table,
    source: 'for-update',
    columns: {},
  };
}

function editTargetLabel(
  shape: { owner?: string; table: string },
  target: { owner: string; table: string },
): string {
  const base = `${target.owner}.${target.table}`;
  const literal = shape.owner ? `${shape.owner}.${shape.table}` : shape.table;
  return literal.toUpperCase() === base.toUpperCase()
    ? base
    : `${literal} → ${base}`;
}

handleIpc('oracle:completionColumns', async (_e, sessionId: string, owner: string, table: string) => {
  const session = sessionOf(sessionId);
  const name = String(table ?? '');
  if (!name) return [];

  let target: { owner: string; table: string };
  const ownerName = String(owner ?? '');
  if (ownerName) {
    target = { owner: ownerName, table: name };
  } else {
    const resolved = await resolveTableTarget(session, name);
    if (!resolved) return [];
    target = resolved;
  }

  const r = await session.conn.execute(
    `select c.column_name, c.data_type, c.data_length, c.char_length,
            c.data_precision, c.data_scale, c.nullable, cc.comments
       from all_tab_columns c
       left join all_col_comments cc
         on cc.owner = c.owner
        and cc.table_name = c.table_name
        and cc.column_name = c.column_name
      where c.owner = :o and c.table_name = :t
      order by c.column_id`,
    { o: target.owner, t: target.table },
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  return ((r.rows as any[]) ?? []).map(row => ({
    name: String(row.COLUMN_NAME ?? ''),
    type: catalogColumnType(row),
    nullable: row.NULLABLE === 'Y',
    comment: row.COMMENTS == null ? null : String(row.COMMENTS),
  }));
});

// Code Assistant — camada 4: membros de package depois de
// `package.`. O provider completa procedures, functions, types, variables,
// constants e exceptions. ALL_PROCEDURES/ALL_ARGUMENTS dão os subprogramas e as
// assinaturas exatas (incluindo overloads); o spec em ALL_SOURCE completa os
// demais membros, que não existem no dicionário de argumentos. O parser fica em
// packageMembers.ts para não misturar SQL/transporte com classificação de fonte.
async function resolvePackageTarget(
  session: OracleSession,
  owner: string,
  name: string,
): Promise<{ owner: string; packageName: string } | null> {
  if (!name) return null;
  if (owner) {
    const r = await session.conn.execute(
      `select owner, object_name
         from all_objects
        where owner = :o and object_name = :n and object_type = 'PACKAGE'`,
      { o: owner, n: name },
      { outFormat: oracledb.OUT_FORMAT_ARRAY },
    );
    const row = (r.rows as any[])?.[0];
    return row ? { owner: String(row[0]), packageName: String(row[1]) } : null;
  }

  const r = await session.conn.execute(
    `select owner, object_name
       from (
         select owner, object_name
           from (
             select o.owner, o.object_name, 1 as prio
               from all_objects o
              where o.owner = :schema
                and o.object_name = :name
                and o.object_type = 'PACKAGE'
             union all
             select o.owner, o.object_name,
                    case when s.owner = :schema then 2 else 3 end as prio
               from all_synonyms s
               join all_objects o
                 on o.owner = s.table_owner
                and o.object_name = s.table_name
              where s.owner in ('PUBLIC', :schema)
                and s.synonym_name = :name
                and s.db_link is null
                and o.object_type = 'PACKAGE'
           )
          order by prio
       )
      where rownum = 1`,
    { schema: sessionSchema(session), name },
    { outFormat: oracledb.OUT_FORMAT_ARRAY },
  );
  const row = (r.rows as any[])?.[0];
  return row ? { owner: String(row[0]), packageName: String(row[1]) } : null;
}

function packageSignature(
  name: string,
  kind: 'PROCEDURE' | 'FUNCTION',
  parameters: PackageParameter[],
  returnType?: string,
): string {
  const args = parameters.length
    ? `(${parameters.map(p => `${p.name} ${p.mode} ${p.type}`).join(', ')})`
    : '';
  return `${kind} ${name}${args}${kind === 'FUNCTION' && returnType ? ` RETURN ${returnType}` : ''}`;
}

handleIpc('oracle:completionPackageMembers', async (_e, sessionId: string, owner: string, name: string) => {
  const session = sessionOf(sessionId);
  const requestedOwner = String(owner ?? '');
  const requestedName = String(name ?? '');
  if (!requestedName) return [];

  let target: { owner: string; packageName: string } | null = null;
  try {
    target = await resolvePackageTarget(session, requestedOwner, requestedName);
  } catch {
    // Sem package resolvido não há lista; o provider apenas omite o popup.
    return [];
  }
  if (!target) return [];

  /* As três consultas são independentes. Uma falha de privilégio em ALL_SOURCE,
     por exemplo, não pode apagar os subprogramas que ALL_PROCEDURES fornece. */
  const [proceduresResult, argumentsResult, sourceResult] = await Promise.all([
    session.conn
      .execute(
        `select procedure_name, subprogram_id, overload
           from all_procedures
          where owner = :o and object_name = :p
            and procedure_name is not null
          order by procedure_name, overload nulls first, subprogram_id`,
        { o: target.owner, p: target.packageName },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      )
      .catch(() => null),
    session.conn
      .execute(
        `select object_name, subprogram_id, position, argument_name,
                data_type, pls_type, type_owner, type_name, type_subname,
                char_length, data_precision, data_scale, in_out, overload
           from all_arguments
          where owner = :o and package_name = :p and data_level = 0
          order by subprogram_id, position`,
        { o: target.owner, p: target.packageName },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      )
      .catch(() => null),
    session.conn
      .execute(
        `select text
           from all_source
          where owner = :o and name = :p and type = 'PACKAGE'
          order by line`,
        { o: target.owner, p: target.packageName },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      )
      .catch(() => null),
  ]);

  const parsed = parsePackageSpec(
    ((sourceResult?.rows as any[]) ?? [])
      .map(row => String(row.TEXT ?? ''))
      .join(''),
  );

  const argsBySubprogram = new Map<string, any[]>();
  const argsByName = new Map<string, any[]>();
  for (const row of ((argumentsResult?.rows as any[]) ?? [])) {
    if (row.SUBPROGRAM_ID != null) {
      const key = `id:${row.SUBPROGRAM_ID}`;
      const list = argsBySubprogram.get(key);
      if (list) list.push(row);
      else argsBySubprogram.set(key, [row]);
    }
    const nameKey = `${String(row.OBJECT_NAME ?? '')}|${row.OVERLOAD ?? ''}`;
    const nameList = argsByName.get(nameKey);
    if (nameList) nameList.push(row);
    else argsByName.set(nameKey, [row]);
  }

  const parsedKindByKey = new Map(parsed.subprograms.map(s => [s.key, s.kind]));
  const members: PackageMember[] = [];
  const subprogramNames = new Set<string>();

  const procedureRows = (proceduresResult?.rows as any[]) ?? [];
  for (const row of procedureRows) {
    const procedureName = String(row.PROCEDURE_NAME ?? '');
    if (!procedureName) continue;
    const subKey = row.SUBPROGRAM_ID != null
      ? `id:${row.SUBPROGRAM_ID}`
      : `name:${procedureName}|${row.OVERLOAD ?? ''}`;
    let args = argsBySubprogram.get(subKey);
    if (!args) args = argsByName.get(`${procedureName}|${row.OVERLOAD ?? ''}`) ?? [];
    args = [...args].sort((a, b) => Number(a.POSITION) - Number(b.POSITION));

    const returnRow = args.find(a => Number(a.POSITION) === 0 && a.ARGUMENT_NAME == null);
    const parameterRows = args.filter(a => Number(a.POSITION) > 0 && a.ARGUMENT_NAME != null);
    const parameters: PackageParameter[] = parameterRows.map(a => ({
      name: String(a.ARGUMENT_NAME),
      type: packageArgumentType(a, target.owner),
      mode: packageMode(a.IN_OUT),
      position: Number(a.POSITION) || 0,
    }));
    const kind: 'PROCEDURE' | 'FUNCTION' = returnRow
      ? 'FUNCTION'
      : parsedKindByKey.get(procedureName) ?? 'PROCEDURE';
    const returnType = returnRow ? packageArgumentType(returnRow, target.owner) : undefined;
    const signature = packageSignature(procedureName, kind, parameters, returnType);

    members.push({
      name: procedureName,
      kind,
      signature,
      parameters,
      returnType,
      overload: row.OVERLOAD == null ? null : String(row.OVERLOAD),
    });
    subprogramNames.add(procedureName);
  }

  /* Se ALL_PROCEDURES não estiver disponível, o spec ainda permite listar os
     subprogramas (sem parâmetros detalhados). A assinatura vem da fonte. */
  if (!members.length) {
    for (const sub of parsed.subprograms) {
      if (subprogramNames.has(sub.name)) continue;
      members.push({
        name: sub.name,
        kind: sub.kind,
        signature: sub.signature,
        detail: sub.signature,
        parameters: [],
        overload: null,
      });
      subprogramNames.add(sub.name);
    }
  }

  for (const declaration of parsed.declarations) {
    if (subprogramNames.has(declaration.name)) continue;
    members.push({
      name: declaration.name,
      kind: declaration.kind,
      signature: declaration.signature,
      detail: declaration.detail,
      parameters: [],
      overload: null,
    });
  }

  members.sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (byName) return byName;
    const byKind = a.kind.localeCompare(b.kind);
    if (byKind) return byKind;
    return String(a.overload ?? '').localeCompare(String(b.overload ?? ''));
  });
  return members;
});

handleIpc('oracle:source', async (_e, sessionId: string, owner: string, name: string, type: string) => {
  // Consulta: 'select text from sys.all_source'
  return objectSource(sessionOf(sessionId).conn, owner, name, type);
});

handleIpc('oracle:errors', async (_e, sessionId: string, owner: string, name: string, type?: string) => {
  // Reports/PL SQL/Compilation errors.rep. O tipo é opcional para manter a
  // consulta por nome; package usa PACKAGE/PACKAGE BODY para separar as listas.
  const session = sessionOf(sessionId);
  const t = normalizeCompileType(type);
  const sql = `select line, position, text, type, sequence
                 from all_errors
                where owner=:o and name=:n${t ? " and type like :t || '%'" : ''}
                order by sequence`;
  /* Nomes citados são case-sensitive; não upperquear aqui. */
  const binds: Record<string, string> = { o: owner.trim(), n: name.trim() };
  if (t) binds.t = t;
  const r = await session.conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
  return r.rows;
});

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

function normalizeCompileType(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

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

// ---- Arquivos SQL (SQL Window) ----
handleIpc('files:openSql', async () => {
  const opts: OpenDialogOptions = {
    title: 'Abrir SQL',
    properties: ['openFile'],
    filters: [
      { name: 'SQL', extensions: ['sql', 'plb', 'pkb', 'prc', 'fnc', 'trg', 'txt'] },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
  };
  const win = dialogWindow();
  const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (picked.canceled || !picked.filePaths?.length) return { canceled: true };
  const file = picked.filePaths[0];
  const stat = await fs.promises.stat(file);
  if (!stat.isFile()) throw new Error('O caminho escolhido não é um arquivo.');
  if (stat.size > 20 * 1024 * 1024) throw new Error('Arquivo SQL acima do limite de 20 MiB.');
  const text = await fs.promises.readFile(file, 'utf8');
  return {
    canceled: false,
    path: file,
    name: path.basename(file),
    text,
    mtimeMs: stat.mtimeMs,
  };
});
handleIpc('files:statSql', async (_e, p: { path?: string }) => {
  const file = typeof p?.path === 'string' ? p.path.trim() : '';
  if (!file) throw new Error('Caminho do arquivo SQL não informado.');
  const stat = await fs.promises.stat(file);
  if (!stat.isFile()) throw new Error('O caminho não é um arquivo.');
  return { ok: true, mtimeMs: stat.mtimeMs, size: stat.size };
});
handleIpc('files:watchSql', (event, p: { path?: string | null }) => {
  /* Registra o sender uma única vez para limpar o watcher se a janela cair. */
  if (!sqlWatchSenders.has(event.sender.id)) {
    sqlWatchSenders.add(event.sender.id);
    event.sender.once('destroyed', () => {
      sqlWatchSenders.delete(event.sender.id);
      sqlFileWatcher.unwatch(event.sender.id);
    });
  }
  const file = typeof p?.path === 'string' ? p.path.trim() : '';
  if (!file) {
    sqlFileWatcher.unwatch(event.sender.id);
    return { ok: true };
  }
  return sqlFileWatcher.watch(event.sender.id, file);
});
handleIpc('files:saveSql', async (
  _e,
  p: { path?: string | null; text?: string; suggestedName?: string },
) => {
  const text = String(p?.text ?? '');
  if (Buffer.byteLength(text, 'utf8') > 20 * 1024 * 1024) {
    throw new Error('Arquivo SQL acima do limite de 20 MiB.');
  }
  let file = typeof p?.path === 'string' && p.path.trim() ? p.path.trim() : null;
  if (!file) {
    let dir = '';
    try { dir = app.getPath('documents'); } catch {}
    if (!dir) dir = app.getPath('home');
    const suggested = path.basename(String(p?.suggestedName ?? '').trim()) || 'query.sql';
    const opts: SaveDialogOptions = {
      title: 'Salvar SQL',
      defaultPath: path.join(dir, suggested.endsWith('.sql') ? suggested : `${suggested}.sql`),
      filters: [
        { name: 'SQL', extensions: ['sql'] },
        { name: 'Texto', extensions: ['txt'] },
      ],
    };
    const win = dialogWindow();
    const picked = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (picked.canceled || !picked.filePath) return { canceled: true };
    file = picked.filePath;
  }
  if (!path.extname(file)) file = `${file}.sql`;
  const tmp = `${file}.part`;
  try {
    await fs.promises.writeFile(tmp, text, 'utf8');
    await fs.promises.rename(tmp, file);
  } catch (error) {
    try { await fs.promises.unlink(tmp); } catch {}
    throw error;
  }
  const stat = await fs.promises.stat(file);
  /* O rename atômico do próprio save não pode gerar aviso de alteração. */
  sqlFileWatcher.markSaved(file, stat.mtimeMs);
  return { canceled: false, path: file, name: path.basename(file), mtimeMs: stat.mtimeMs };
});

// ---- Conexões salvas (CONNECTIONS.md §3) ----
// O renderer nunca vê senha guardada: credenciais são resolvidas aqui.

handleIpc('connections:list', () => connStore.list());

handleIpc('connections:save', (_e, draft: connStore.SaveDraft) => {
  const saved = connStore.save(draft);
  /* Conexão editada: libera o cooldown e descarta metadata de alvo diferente. */
  metadataCooldown.delete(saved.id);
  metadataFallbackLogged.delete(saved.id);
  const meta = metadataSessions.get(saved.id);
  if (meta) {
    const fingerprint = connectionFingerprint(saved.user, saved.connectString);
    if (meta.fingerprint !== fingerprint) void closeMetadataSession(saved.id);
  }
  return saved;
});

handleIpc('connections:duplicate', (_e, id: string) => connStore.duplicate(id));

handleIpc('connections:delete', async (_e, id: string, opts?: { force?: boolean }) => {
  // Excluir uma conexão fecha TODAS as abas de execução abertas para ela.
  const open = sessionsForConnection(id);
  const debugCount = debugRegistry.listByConnection(id).length;
  if (open.some(s => s.txDirty) && !opts?.force) return { status: 'pending-tx', debugCount };
  const debugClose = await closeDebugForConnection(id);
  if (debugClose.failed) {
    return {
      status: 'debug-abort-failed',
      debugCount,
      debugAbortFailed: debugClose.failed,
    };
  }
  await closeSessions(open);
  await closeMetadataSession(id);
  const removed = connStore.remove(id);
  return {
    status: removed ? 'deleted' : 'not-found',
    debugCount,
    ...(debugClose.failed ? { debugAbortFailed: debugClose.failed } : {}),
  };
});

/** Fecha todas as sessões de uma conexão salva (ação "Desconectar" da árvore). */
handleIpc('connections:closeSessions', async (_e, connectionId: string, opts?: { force?: boolean }) => {
  const open = sessionsForConnection(connectionId);
  const debugCount = debugRegistry.listByConnection(connectionId).length;
  if (open.some(s => s.txDirty) && !opts?.force) return { status: 'pending-tx', count: open.length, debugCount };
  const debugClose = await closeDebugForConnection(connectionId);
  if (debugClose.failed) {
    return {
      status: 'debug-abort-failed',
      count: open.length,
      debugCount,
      debugAbortFailed: debugClose.failed,
    };
  }
  await closeSessions(open);
  await closeMetadataSession(connectionId);
  return {
    status: 'closed',
    count: open.length,
    debugCount,
    ...(debugClose.failed ? { debugAbortFailed: debugClose.failed } : {}),
  };
});

// ---- Organização: pastas, layout, import/export (CONNECTIONS.md §4 e §9) ----

handleIpc('connections:layout', (_e, p: connStore.LayoutPatch) => connStore.applyLayout(p));

handleIpc('folders:save', (_e, patch: connStore.FolderPatch) => connStore.folderSave(patch));

handleIpc('folders:delete', (_e, id: string) => connStore.folderDelete(id));

function dialogWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

handleIpc('connections:exportFile', async () => {
  const data = connStore.exportData();
  let dir = '';
  try { dir = app.getPath('downloads'); } catch {}
  if (!dir) dir = app.getPath('home');
  const stamp = new Date().toISOString().slice(0, 10);
  const opts: SaveDialogOptions = {
    title: 'Exportar conexões',
    defaultPath: path.join(dir, `octobase-conexoes-${stamp}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  };
  const win = dialogWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return { canceled: true };
  fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2), 'utf8');
  return { canceled: false, path: r.filePath, count: data.connections.length };
});

handleIpc('connections:importFile', async () => {
  const opts: OpenDialogOptions = {
    title: 'Importar conexões',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }],
  };
  const win = dialogWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (r.canceled || !r.filePaths?.length) return { canceled: true };
  const file = r.filePaths[0];
  /* Leitura assíncrona + teto: um JSON gigante não pode congelar o main nem
     estourar a memória. */
  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
  let payload: unknown;
  try {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) {
      throw new Error('arquivo grande demais (limite de 5 MiB).');
    }
    payload = JSON.parse(await fs.promises.readFile(file, 'utf8'));
  } catch (error: any) {
    if (error?.message?.includes('grande demais')) throw new Error(error.message);
    throw new Error('Arquivo inválido: não é um JSON válido.');
  }
  const summary = connStore.importMerge(payload);
  return { canceled: false, ...summary };
});

handleIpc('connections:open', async (_e, p: { id: string; password?: string; role?: 'sql' | 'program' | 'diagram' | 'command' }) => {
  const issue = oracleClientIssue();
  if (issue) return { status: 'error', message: issue };
  const target = connStore.resolve(p.id, p.password);
  if (!target) return { status: 'error', message: 'Conexão não encontrada.' };
  if (!target.password) return { status: 'need-password' };

  // Sempre abre uma sessão nova: a mesma conexão pode ter várias abas de execução
  // e abrir outra nunca fecha a anterior.
  let next: any;
  try {
    next = await oracledb.getConnection(
      driverConnectOptions(prepareConnectionTarget(connStore.targetInputOf(target.rec)), target.rec.user, target.password, privValue(target.rec.privilege)),
    );
  } catch (e: any) {
    return { status: 'error', message: e?.message ?? String(e) };
  }

  try {
    const r = await next.execute(`select user as u, sys_context('USERENV','DB_NAME') as db from dual`);
    const user = String((r.rows as any[])?.[0]?.[0] ?? '');
    // O schema corrente é usado pelo Code Assistant e pela resolução de PK/FK;
    // sem atualizar aqui, uma conexão aberta pela árvore ficaria sem owner.
    const session: OracleSession = {
      id: nextSessionId(),
      connectionId: target.rec.id,
      conn: next,
      privilege: target.rec.privilege,
      connectionFingerprint: connectionFingerprint(target.rec.user, target.rec.connectString),
      schema: user.toUpperCase(),
      currentSchema: user.toUpperCase(),
      txDirty: false,
      opQueue: Promise.resolve(),
    };
    await identifyOracleSession(next, {
      kind:
        p.role === 'program'
          ? 'program'
          : p.role === 'diagram'
            ? 'diagram'
            : p.role === 'command'
              ? 'command'
              : 'tab',
      sessionId: session.id,
      connectionName: target.rec.name,
    });
    sessions.set(session.id, session);
    /* Aquece a sessão read-only do Explorer em paralelo à abertura da aba.
       Usa a senha digitada nesta abertura quando ela não está salva. */
    void ensureMetadataSession(session, p.password);
    connStore.setLastUsed(target.rec.id);
    return {
      status: 'connected',
      user,
      db: (r.rows as any[])?.[0]?.[1],
      connectionId: target.rec.id,
      sessionId: session.id,
    };
  } catch (e: any) {
    try { await next.close(); } catch {}
    /* Se a falha veio depois de sessions.set (ex.: setLastUsed), a sessão
       morta não pode ficar no Map contando como aba aberta. */
    for (const [id, s] of sessions) {
      if (s.conn === next) sessions.delete(id);
    }
    return { status: 'error', message: e?.message ?? String(e) };
  }
});

handleIpc('connections:test', async (_e, p: { id?: string; draft?: any }) => {
  const t0 = Date.now();
  const issue = oracleClientIssue();
  if (issue) return { ok: false, latencyMs: 0, error: issue };
  let testConn: any = null;
  try {
    const base = p.id ? connStore.resolve(p.id) : null;
    const d = p.draft ?? {};
    const user = String(d.user ?? base?.rec.user ?? '').trim();
    const privilege = (d.privilege ?? base?.rec.privilege ?? 'normal') as string;
    const password = d.password && String(d.password).length ? String(d.password) : (base?.password ?? '');
    const targetInput = targetInputFromDraft(d, base?.rec ?? null);
    const targetMsg = connStore.targetError(targetInput);
    if (!user) return { ok: false, latencyMs: Date.now() - t0, error: 'Informe o usuário.' };
    if (targetMsg) return { ok: false, latencyMs: Date.now() - t0, error: targetMsg };
    const target = prepareConnectionTarget(targetInput);
    if (!target.connectString) return { ok: false, latencyMs: Date.now() - t0, error: 'Preencha o destino da conexão.' };
    if (!password) return { ok: false, latencyMs: Date.now() - t0, error: 'Informe a senha para testar.' };

    testConn = await oracledb.getConnection(driverConnectOptions(target, user, password, privValue(privilege)));
    let serverVersion: string | null = null;
    try {
      const v = await testConn.execute(`select banner from v$version where rownum = 1`, {}, { outFormat: oracledb.OUT_FORMAT_OBJECT });
      const row: any = (v.rows as any[])?.[0];
      serverVersion = row ? String(row.BANNER ?? row.banner ?? '') || null : null;
    } catch {
      serverVersion = null; // sem permissão de leitura: versão é opcional
    }
    // Latência = conectar + versão; identificação e fechamento ficam fora da medida.
    const latencyMs = Date.now() - t0;
    await identifyOracleSession(testConn, {
      kind: 'test',
      connectionName: String(d.name ?? '').trim() || base?.rec.name || null,
    });
    await testConn.close();
    testConn = null;
    return { ok: true, latencyMs, serverVersion };
  } catch (e: any) {
    if (testConn) { try { await testConn.close(); } catch {} }
    return { ok: false, latencyMs: Date.now() - t0, error: e?.message ?? String(e) };
  }
});

// ---- TNS: alias do tnsnames.ora (tipo TNS) ----
// O OctoBase mantém a pasta TNS por conexão como extensão local; o driver
// lista aliases quando consegue e o parser local vira fallback em thick (PRD-002).

handleIpc('connections:tnsAliases', async (_e, p: { tnsAdmin?: string } = {}) => {
  const dir = String(p?.tnsAdmin ?? '').trim() || process.env.TNS_ADMIN || null;
  const tnsPath = dir ? path.join(dir, 'tnsnames.ora') : null;
  const localAliases = (): string[] => {
    const content = readTnsnamesFile(dir ?? undefined);
    if (!content) return [];
    /* Grafia do arquivo preservada: o datalist mostraria `orcl` em vez de
       `ORCL` se usássemos as chaves normalizadas do mapa. */
    return listTnsAliases(content).sort((a, b) => a.localeCompare(b));
  };

  try {
    const aliases: string[] = await (oracledb as any).getNetworkServiceNames(dir ?? undefined);
    let list = aliases.map(a => String(a));
    let source = 'client';
    if (!list.length) {
      const local = localAliases();
      if (local.length) {
        list = local;
        source = 'parser';
      }
    }
    return {
      ok: true,
      dir,
      path: tnsPath,
      aliases: list.sort((a, b) => a.localeCompare(b)),
      source,
    };
  } catch (e: any) {
    const local = localAliases();
    if (local.length) {
      return { ok: true, dir, path: tnsPath, aliases: local, source: 'parser' };
    }
    const raw = e?.message ?? String(e);
    /* NJS-516 = sem TNS_ADMIN; NJS-520 = pasta informada não existe/não tem
       tnsnames.ora. Os dois precisam de mensagem em pt-BR (PRD-002 FR-6). */
    const error = /NJS-516/.test(raw)
      ? 'TNS_ADMIN não definido — informe a pasta do tnsnames.ora para listar os aliases.'
      : /NJS-520/.test(raw)
        ? `Pasta do tnsnames.ora inválida ou sem arquivo: ${dir ?? '(nenhuma)'} — confira TNS_ADMIN ou o campo da conexão.`
        : raw;
    return { ok: false, dir, path: tnsPath, aliases: [], error };
  }
});

handleIpc('connections:pickTnsAdmin', async (_e, p: { current?: string } = {}) => {
  const opts: OpenDialogOptions = {
    title: 'Selecionar a pasta do tnsnames.ora (TNS_ADMIN)',
    properties: ['openDirectory'],
    defaultPath: p?.current || undefined,
  };
  const win = dialogWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (r.canceled || !r.filePaths?.length) return { canceled: true };
  return { canceled: false, path: r.filePaths[0] };
});

// ---- Debugger (SYS.DBMS_DEBUG) — PRD-002, sem UI -------------------------
// Contratos B1–B7 da spec §6.5. O renderer usa apenas `debugId` depois do
// start; os IDs Oracle ficam no registry. Erros de negócio saem como
// `{ ok:false, code, message }` porque o `code` não sobrevive ao IPC do
// Electron de outra forma.
type DebugIpcError = { ok: false; code: string; message: string };

async function debugIpc<T>(run: () => Promise<T>): Promise<T | DebugIpcError> {
  try {
    return await run();
  } catch (error: any) {
    // FR-11: erros Oracle viram pt-BR com o ORA e o GRANT sugerido.
    const mapped = mapOracleDebugError(error);
    const code = mapped?.code ?? (error?.code ? String(error.code) : 'E_DEBUG_INTERNAL');
    const message = mapped?.message ?? (error?.message ? String(error.message) : String(error));
    console.error(`[debug] ${code}: ${message}`);
    return {
      ok: false,
      code,
      message,
      ...(error?.debugId ? { debugId: String(error.debugId) } : {}),
    };
  }
}

/** PRD-006/FR-6: queda/timeout de comunicação encerra o debug e devolve um
    erro estável; a UI nunca fica presa em "executando…". */
async function debugFatalGuard<T>(
  debugId: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isCommunicationError(error)) throw error;
    try {
      await stopDebugSession(debugDeps, debugId);
    } catch (teardownError: any) {
      console.warn(
        `[debug] teardown após queda de comunicação falhou: ${teardownError?.message ?? teardownError}`,
      );
    }
    const fatal = new DebugError(
      'E_DEBUG_COMMUNICATION',
      'A conexão caiu durante o debug; as sessões foram encerradas (rollback implícito).',
    );
    /* Close não confirmado: mantém o id para o retry do Stop na UI. */
    if (debugRegistry.has(debugId)) {
      (fatal as { debugId?: string }).debugId = debugId;
    }
    throw fatal;
  }
}

type DebugStartPayload = {
  tabId: string;
  connectionId: string;
  password?: string;
  owner: string;
  name: string;
  type: string;
  subprogram?: string | null;
  returnType?: string | null;
  values?: TargetValue[];
  breakpoints?: BreakpointSpec[];
  /** OER breakpoints reaplicados no Start (PRD-006/P2). */
  oerBreakpoints?: number[];
  /** Caminho de teste/harness: bloco já montado (o PRD-004 usa values[]). */
  targetSql?: string;
  targetBinds?: Record<string, unknown>;
};

function debugRunInfoPayload(ri: any, ended: boolean) {
  return {
    reason: ri.reason,
    reasonName: ri.reasonName,
    unit: ri.program.name,
    owner: ri.program.owner,
    namespace: ri.program.namespace,
    entrypoint: ri.program.entrypointname ?? null,
    line: ri.line ?? ri.program.line,
    stackDepth: ri.stackDepth,
    breakpoint: ri.breakpoint,
    oer: ri.oer,
    ended,
    exception: ri.reason === 11 ? { oer: ri.oer, sqlcode: ri.sqlcode } : null,
  };
}

function debugStoppedPayload(result: DebugContinueWithSkipResult) {
  const entry = debugRegistry.get(result.debugId);
  const applied = entry?.breakpoints.map((breakpoint) => ({
    owner: breakpoint.spec.owner,
    name: breakpoint.spec.name,
    namespace: breakpoint.spec.namespace,
    line: breakpoint.spec.line,
    breakpoint: breakpoint.breakpoint ?? null,
    verified: Boolean(breakpoint.verified),
    pending: Boolean(breakpoint.pending),
    ...(breakpoint.executable !== undefined ? { executable: breakpoint.executable ?? null } : {}),
  }));
  return {
    ...debugRunInfoPayload(result.stop.runInfo, result.state === 'ended'),
    ...(result.returnValue !== undefined ? { returnValue: result.returnValue } : {}),
    ...(result.outValues?.length ? { outValues: result.outValues } : {}),
    ...(result.targetError ? { targetError: result.targetError } : {}),
    ...(result.skippedExternal ? { skippedExternal: result.skippedExternal } : {}),
    ...(result.skipLimit ? { skipLimit: true } : {}),
    ...(applied?.length ? { breakpoints: applied } : {}),
  };
}

function debugContinueHandler(breakflags: number) {
  return (
    _e: unknown,
    p: { debugId: string; breakOnException?: boolean; skipExternal?: boolean },
  ) =>
    debugIpc(async () => {
      const flags = breakflags | (p.breakOnException ? DEBUG_BREAKFLAGS.exception : 0);
      const infoRequested = p.breakOnException ? DEBUG_INFO_OER : DEBUG_INFO_DEFAULT;
      const result = await debugFatalGuard(p.debugId, () =>
        continueDebugSessionWithSkip(
          debugDeps,
          p.debugId,
          flags,
          infoRequested,
          p.skipExternal !== false,
        ),
      );
      return debugStoppedPayload(result);
    });
}

/**
 * Aviso de transação aberta (B6/FR-12). A consulta usa uma **conexão
 * transitória** (kind `compile`): as duas conexões do debug ficam ocupadas pelo
 * bloco do alvo/`CONTINUE`, então consultar nelas enfileiraria a requisição até
 * o debug terminar. Sem a senha salva (conexão com prompt) a checagem é omitida
 * com log — best-effort, nunca impede o Stop.
 */
async function debugTransactionWarning(debugId: string): Promise<TransactionState | null> {
  const entry = debugRegistry.get(debugId);
  const sid = entry?.target?.sid ?? null;
  const serial = entry?.target?.serial ?? null;
  if (!entry || sid == null || serial == null) return null;
  const attempt = withTransientConnection(entry.connectionId, undefined, (conn) =>
    readTransactionOpen(conn, sid, serial, debugDeps.log),
  ).catch((e: any) => {
    debugDeps.log?.(
      `[debug] transação aberta: checagem indisponível (${e?.message ?? e}); aviso omitido.`,
    );
    return null;
  });
  // Orçamento curto: a checagem é best-effort e nunca pode atrasar o Stop.
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DEBUG_TRANSACTION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([attempt, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * `debug:stop` inclui o aviso de transação aberta no alvo (B6/FR-12): a
 * consulta é feita **antes** do teardown, porque depois as conexões fecham.
 * `debug:end`/`debug:abort` não avisam — contrato só `{ ok }`.
 */
function makeDebugStopHandler(includeTransaction: boolean) {
  return (_e: unknown, p: { debugId: string; confirmTx?: boolean }) =>
    debugIpc(async () => {
      const tx = includeTransaction
        ? await debugTransactionWarning(p.debugId).catch(() => null)
        : null;
      /* PRD-004/FR-9: TADDR aberto pede confirmação ANTES do teardown; o
         renderer repete a chamada com confirmTx=true. */
      if (includeTransaction && tx?.available && tx.open && !p.confirmTx) {
        return {
          ok: false,
          code: 'E_DEBUG_TX_OPEN',
          message:
            'Há alterações não commitadas no alvo — serão desfeitas (rollback) ao encerrar.',
          transactionOpen: true,
        };
      }
      const result = await stopDebugSession(debugDeps, p.debugId);
      const warning =
        tx?.available && tx.open
          ? 'Há alterações não commitadas no alvo — a transação foi revertida ao encerrar o debug.'
          : undefined;
      return {
        ok: result.ok,
        aborted: result.aborted,
        targetClosed: result.targetClosed,
        supervisorClosed: result.supervisorClosed,
        ...(warning ? { message: warning, transactionOpen: true } : {}),
      };
    });
}

handleIpc('debug:preflight', (_e, p: {
  connectionId: string;
  password?: string;
  /** Sessão do Program Window: evita abrir conexão extra no Start (PRD-004). */
  sessionId?: string;
  owner: string;
  name: string;
  type: string;
}) =>
  debugIpc(() => {
    const input = { owner: p.owner, name: p.name, type: p.type };
    if (p.sessionId) return preflight(sessionOf(p.sessionId).conn, input);
    return withTransientConnection(p.connectionId, p.password, (conn) =>
      preflight(conn, input));
  }));

handleIpc('debug:params', (_e, p: {
  connectionId: string;
  password?: string;
  /** Sessão do Program Window: leitura de dicionário sem abrir conexão extra. */
  sessionId?: string;
  owner: string;
  name: string;
  type: string;
  subprogram?: string | null;
  overload?: string | null;
}) =>
  debugIpc(() => {
    const input = {
      owner: p.owner,
      name: p.name,
      type: p.type,
      subprogram: p.subprogram ?? null,
      overload: p.overload ?? null,
    };
    const withLog = async (conn: any) => {
      const payload = await paramDescriptors(conn, input);
      if (payload.kind === 'subprograms' && payload.parametersUnavailable) {
        console.warn(
          `[debug] ALL_ARGUMENTS indisponível para ${p.owner}.${p.name}; seletor só com nomes.`,
        );
      }
      return payload;
    };
    if (p.sessionId) {
      /* O seletor da sidebar roda na sessão já aberta do Program Window:
         dispensa a senha do fluxo need-password e não abre conexão transitória
         a cada troca de aba (PRD-003/P10). */
      return withLog(sessionOf(p.sessionId).conn);
    }
    return withTransientConnection(p.connectionId, p.password, withLog);
  }));

handleIpc('debug:start', async (_e, p: DebugStartPayload) => {
  const res = await debugIpc(async () => {
    const target = p.targetSql
      ? { sql: p.targetSql, binds: p.targetBinds ?? {} }
      : buildTargetCall({
          owner: p.owner,
          name: p.name,
          type: p.type,
          subprogram: p.subprogram ?? null,
          returnType: p.returnType ?? null,
          values: p.values ?? [],
        });
    const result = await startDebugSession(debugDeps, {
      tabId: p.tabId,
      connectionId: p.connectionId,
      password: p.password ?? null,
      owner: p.owner,
      name: p.name,
      type: p.type,
      subprogram: p.subprogram ?? null,
      returnType: p.returnType ?? null,
      values: p.values ?? [],
      targetSql: target.sql,
      targetBinds: target.binds,
      breakpoints: p.breakpoints ?? [],
      oerBreakpoints: p.oerBreakpoints ?? [],
    });
    /* A UI precisa da primeira linha para o destaque e para o estado
       suspended (PRD-004, FR-5). */
    return { ok: true, ...result, stop: debugRunInfoPayload(result.runInfo, false) };
  });
  if ((res as any)?.ok === false && (res as any).code === 'E_DEBUG_LIMIT') {
    return {
      ...(res as any),
      active: debugRegistry.values().map(entry => ({
        debugId: entry.debugId,
        tabId: entry.tabId,
        label: `${entry.owner}.${entry.name}`,
      })),
    };
  }
  return res;
});

handleIpc('debug:continue', debugContinueHandler(breakflagsForDebugCommand('continue')));
handleIpc('debug:stepOver', debugContinueHandler(breakflagsForDebugCommand('stepOver')));
handleIpc('debug:stepInto', debugContinueHandler(breakflagsForDebugCommand('stepInto')));
handleIpc('debug:stepOut', debugContinueHandler(breakflagsForDebugCommand('stepOut')));

handleIpc('debug:stop', makeDebugStopHandler(true));
handleIpc('debug:end', makeDebugStopHandler(false));
handleIpc('debug:abort', makeDebugStopHandler(false));

/* Compila as dependências do alvo com debug info antes do Start (PRD-007).
   Sem isso, o Probe não gera `reason_enter` na unit chamada e o Step Into
   “não faz nada” (volta para a linha seguinte). A sessão do Program Window é
   usada para não abrir conexão transitória nem pedir senha de novo. */
handleIpc('debug:compileDependencies', (_e, p: {
  sessionId: string;
  owner: string;
  name: string;
  type: string;
}) =>
  debugIpc(() =>
    compileDependenciesForDebug(sessionOf(p.sessionId).conn, {
      owner: p.owner,
      name: p.name,
      type: p.type,
    })));

handleIpc('debug:compileForDebug', (_e, p: {
  connectionId: string;
  password?: string;
  /** Sessão do Program Window: compila sem exigir senha/conexão transitória. */
  sessionId?: string;
  owner: string;
  name: string;
  type: string;
}) => {
  if (p.sessionId) {
    return debugIpc(() =>
      compileForDebug(sessionOf(p.sessionId).conn, {
        owner: p.owner,
        name: p.name,
        type: p.type,
      }),
    );
  }
  // Mesmo shape de oracle:objectCompile no caminho sem senha (FR-9): o
  // renderer precisa do `status` para abrir o prompt da conexão.
  const resolved = connStore.resolve(p.connectionId, p.password);
  if (!resolved) return { ok: false, status: 'not-found', errors: [] };
  if (!resolved.password) {
    return { ok: false, status: 'need-password', connectionId: p.connectionId, errors: [] };
  }
  return debugIpc(() => withTransientConnection(p.connectionId, resolved.password ?? undefined, (conn) =>
    compileForDebug(conn, { owner: p.owner, name: p.name, type: p.type })));
});

handleIpc('debug:variables', (_e, p: { debugId: string; names?: string[]; frame?: number }) =>
  debugIpc(() =>
    debugFatalGuard(p.debugId, () =>
      debugVariables(debugDeps, p.debugId, p.names ?? [], p.frame ?? 0),
    ),
  ));

handleIpc('debug:backtrace', (_e, p: { debugId: string }) =>
  debugIpc(() => debugFatalGuard(p.debugId, () => debugBacktrace(debugDeps, p.debugId))));

/** Fonte de uma unit externa para a janela read-only (PRD-004, FR-8). A
    consulta usa a conexão supervisora, que está ociosa durante a pausa. */
handleIpc('debug:sourceUnit', (_e, p: {
  debugId: string;
  owner: string;
  name: string;
  namespace?: number | null;
  line?: number | null;
}) =>
  debugIpc(async () =>
    debugFatalGuard(p.debugId, async () => {
      const entry = debugRegistry.get(p.debugId);
      if (!entry) {
        throw new DebugError('E_DEBUG_NOT_FOUND', 'Sessão de debug não encontrada.');
      }
      const conn = entry.supervisorHandle?.conn ?? entry.targetHandle?.conn;
      if (!conn) {
        throw new DebugError('E_DEBUG_NOT_FOUND', 'Conexão da sessão de debug indisponível.');
      }
      const type = p.namespace === 2 ? 'PACKAGE BODY' : null;
      const result = await (conn as any).execute(
        type
          ? `select type, line, text from all_source
              where owner = :owner and name = :name and type = :type
              order by line`
          : `select type, line, text from all_source
              where owner = :owner and name = :name
                and type in ('PROCEDURE', 'FUNCTION')
              order by line`,
        type ? { owner: p.owner, name: p.name, type } : { owner: p.owner, name: p.name },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      const rows = ((result?.rows as any[]) ?? []);
      if (!rows.length) {
        throw new DebugError(
          'E_DEBUG_SOURCE_NOT_FOUND',
          `Fonte de ${p.owner}.${p.name} não encontrada em ALL_SOURCE.`,
        );
      }
      return {
        owner: p.owner,
        name: p.name,
        type: String(rows[0].TYPE ?? type ?? 'PROCEDURE'),
        source: rows.map((row) => String(row.TEXT ?? '')).join(''),
        line: p.line ?? null,
      };
    }),
  ));

handleIpc('debug:breakpoints', (_e, p: {
  debugId: string;
  op: DebugBreakpointOp;
  program: ProgramRef;
  line?: number;
  breakpoint?: number;
}) =>
  debugIpc(() =>
    debugFatalGuard(p.debugId, () =>
      debugBreakpoint(debugDeps, p.debugId, p.op, p.program, p.line, p.breakpoint),
    ),
  ));

handleIpc('debug:oerBreakpoints', (_e, p: {
  debugId: string;
  op: 'add' | 'remove' | 'list';
  oer?: number;
}) =>
  debugIpc(() =>
    debugFatalGuard(p.debugId, () =>
      debugOerBreakpoint(debugDeps, p.debugId, p.op, p.oer),
    ),
  ));

function cleanStatement(sql: string): string {
  // OCI rejeita terminadores SQL*Plus. SQL/DML/DDL: remove ";" e "/" finais.
  // PL/SQL (BEGIN/DECLARE/CREATE P*) EXIGE ";" final — remove só "/" e whitespace.
  let s = sql.trim();
  if (isPlsql(s)) return s.replace(/[\s/]+$/, '').trim();
  return s.replace(/[\s;/]+$/, '').trim();
}

function isPlsql(sql: string): boolean {
  return /^\s*(BEGIN|DECLARE)\b/i.test(sql)
    || /^\s*CREATE\s+(OR\s+REPLACE\s+)?(PROCEDURE|FUNCTION|PACKAGE|TRIGGER|TYPE|BODY)\b/i.test(sql);
}

function isCommentOnly(sql: string): boolean {
  const noComments = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  return noComments.length === 0;
}

/** Fechamento do delimitador de q-quote a partir do de abertura. */
function qQuoteClose(open: string): string {
  if (open === '[') return ']';
  if (open === '{') return '}';
  if (open === '(') return ')';
  if (open === '<') return '>';
  return open;
}

/** Troca literais q'[...]'/nq'{...}' por espaços (mesmo comprimento) para os
    regex de tabela não enxergarem conteúdo/apóstrofo dentro deles. */
function maskQQuotes(sql: string): string {
  const chars = sql.split('');
  let inQ = false;
  let qClose = '';
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    const nx = sql[i + 1] ?? '';
    if (inQ) {
      chars[i] = ' ';
      if (c === qClose && nx === "'") {
        chars[i + 1] = ' ';
        i++;
        inQ = false;
      }
      continue;
    }
    const boundary = i === 0 || !/[A-Za-z0-9_$#]/.test(sql[i - 1]);
    if (boundary && (c === 'q' || c === 'Q') && nx === "'") {
      qClose = qQuoteClose(sql[i + 2] ?? '');
      inQ = true;
      continue;
    }
    if (boundary && (c === 'n' || c === 'N') && (nx === 'q' || nx === 'Q') && sql[i + 2] === "'") {
      qClose = qQuoteClose(sql[i + 3] ?? '');
      inQ = true;
      continue;
    }
  }
  return chars.join('');
}

function detectSubstitution(script: string): string | null {
  // Ignora & dentro de strings/comments/q-quotes; MVP não implementa prompt &<name=...> dos .rep.
  let inS = false, inD = false, inLC = false, inBC = false, inQ = false;
  let qClose = '';
  for (let i = 0; i < script.length; i++) {
    const c = script[i], nx = script[i + 1];
    if (inLC) { if (c === '\n') inLC = false; continue; }
    if (inBC) { if (c === '*' && nx === '/') { inBC = false; i++; } continue; }
    if (inS) { if (c === "'") inS = false; continue; }
    if (inD) { if (c === '"') inD = false; continue; }
    if (inQ) { if (c === qClose && nx === "'") { inQ = false; i++; } continue; }
    if (c === '-' && nx === '-') { inLC = true; i++; continue; }
    if (c === '/' && nx === '*') { inBC = true; i++; continue; }
    if (c === "'") { inS = true; continue; }
    if (c === '"') { inD = true; continue; }
    if ((c === 'q' || c === 'Q') && nx === "'" && (i === 0 || !/[A-Za-z0-9_$#]/.test(script[i - 1]))) {
      qClose = qQuoteClose(script[i + 2] ?? '');
      inQ = true;
      i++;
      continue;
    }
    if ((c === 'n' || c === 'N') && (nx === 'q' || nx === 'Q') && script[i + 2] === "'" && (i === 0 || !/[A-Za-z0-9_$#]/.test(script[i - 1]))) {
      qClose = qQuoteClose(script[i + 3] ?? '');
      inQ = true;
      i += 2;
      continue;
    }
    if (c === '&') {
      const m = script.slice(i, i + 32).match(/^&[A-Za-z_][A-Za-z0-9_$#]*/);
      if (m) return m[0];
      return '&';
    }
  }
  return null;
}


