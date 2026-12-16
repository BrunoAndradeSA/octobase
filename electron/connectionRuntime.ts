/* Runtime de conexão Oracle do main: estado do Oracle Client thick (PRD-003)
   e abertura de conexão transitória/alvo (debug, metadata, compile). Extraído
   do main.ts no G1. */
import oracledb from 'oracledb';
import * as connStore from './connections-store';
import { driverConnectOptions } from './connectionOptions';
import { OracleClientError } from './oracleClient';
import { DebugError } from './debug/shared';
import { prepareConnectionTarget, privValue } from './oracleSessions';

/* ===================== Oracle Client thick (PRD-003) ===================== */

export type OracleClientState =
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

export function getOracleClientState(): OracleClientState | null {
  return oracleClientState;
}

export function setOracleClientState(next: OracleClientState | null): void {
  oracleClientState = next;
}


/** Guard único dos IPCs que podem abrir conexão; nunca cai para thin. */
export function assertOracleClientReady(): void {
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

export function oracleClientIssue(): string | null {
  if (oracleClientState?.ok) return null;
  return oracleClientState?.message ?? 'O Oracle Instant Client ainda não foi inicializado.';
}

export type OpenedConnection =
  | { status: 'connected'; conn: any; name: string | null }
  | { status: 'need-password' }
  | { status: 'not-found' };

export async function openDebugConnection(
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

export function openDebugConnectionError(status: OpenedConnection['status']): DebugError {
  return new DebugError(
    'E_DEBUG_NO_CONNECTION',
    status === 'need-password'
      ? 'A senha da conexão não está disponível; abra a conexão novamente antes de iniciar o debug.'
      : 'Conexão não encontrada.',
  );
}
