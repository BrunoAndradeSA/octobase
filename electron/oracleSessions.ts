/* Núcleo das sessões Oracle do main: mapa por sessão, identificação no
   v$session, serialização por fila e alvo de conexão. Extraído do main.ts no G1. */
import oracledb from 'oracledb';
import * as connStore from './connections-store';
import { prepareConnectionTarget as resolveDriverTarget, type DriverTarget } from './connectionTarget';
import { ResultCursorRegistry } from './resultCursor';
import { EditRegistry } from './editRegistry';
import { BlobFileRegistry } from './blobFiles';

export const OCTOBASE_MODULE = 'OctoBase';
export const OCTOBASE_CLIENT_PREFIX = 'octobase';

/* Uma sessão Oracle por aba de execução:
   cada SQL Window tem sessão, schema e transação próprios. A mesma conexão salva
   pode ter várias sessões simultâneas — abrir B nunca derruba A. */
export type OracleSession = {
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

export const sessions = new Map<string, OracleSession>();
/* Cursores de resultado abertos por sessão (paginação por scroll da SQL Window). */
export const resultCursors = new ResultCursorRegistry();
/* Planos de edição in-cell por sessão (token opaco para o renderer). */
export const editRegistry = new EditRegistry();
/* Arquivos escolhidos no diálogo nativo do BLOB (token de uso único). */
export const blobFileRegistry = new BlobFileRegistry();
let sessionSeq = 0;

export function nextSessionId(): string {
  sessionSeq += 1;
  return `s-${Date.now().toString(36)}-${sessionSeq}`;
}

export type OracleSessionKind =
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
export function truncateOracleText(value: string, maxBytes: number): string {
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
export async function identifyOracleSession(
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

export function sessionOf(sessionId: string | null | undefined): OracleSession {
  const s = sessionId ? sessions.get(String(sessionId)) : undefined;
  if (!s) throw new Error('Sessão não encontrada — a aba de execução pode ter sido fechada.');
  return s;
}

export function sessionsForConnection(connectionId: string): OracleSession[] {
  return [...sessions.values()].filter(s => s.connectionId === connectionId);
}

/** Serializa operações lógicas da mesma sessão (post, execução, commit,
    rollback, fechamento). `getRows` de página fica fora: o driver já serializa
    no nível da conexão. */
export function withSessionOp<T>(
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

/** Identidade do alvo salvo; impede que um Kill use uma conexão editada. */
export function connectionFingerprint(user: string, connectString: string): string {
  return `${user}\u0000${connectString}`;
}

export function privValue(p: string | undefined): number | undefined {
  if (p === 'sysdba') return (oracledb as any).SYSDBA;
  if (p === 'sysoper') return (oracledb as any).SYSOPER;
  return undefined;
}

/* Alvo da conexão → opções do driver. A resolução de alias mora em
   connectionTarget.ts para que open/test/debug/DDL compartilhem o mesmo caminho
   e o invariante seja testável (PRD-002/PRD-003). */
export function prepareConnectionTarget(input: connStore.TargetInput): DriverTarget {
  return resolveDriverTarget(connStore.targetOf(input));
}
