/* Sessão transitória para ações do Explorer (DDL e controle de jobs): conexão
   própria aberta e fechada pela chamada, nunca a sessão/transação da aba.
   Sem senha guardada devolve `need-password` e o renderer reabre via prompt. */
import oracledb from 'oracledb';
import * as connStore from './connections-store';
import { assertOracleClientReady } from './connectionRuntime';
import {
  identifyOracleSession,
  prepareConnectionTarget,
  privValue,
  type OracleSessionKind,
} from './oracleSessions';
import { driverConnectOptions } from './connectionOptions';

export type TransientSessionResult =
  | { status: 'connected'; conn: any }
  | { status: 'need-password'; connectionId: string };

export async function openTransientSession(
  connectionId: string,
  password?: string,
  kind: OracleSessionKind = 'compile',
): Promise<TransientSessionResult> {
  assertOracleClientReady();
  const target = connStore.resolve(connectionId, password);
  if (!target) throw new Error('Conexão não encontrada.');
  if (!target.password) {
    return { status: 'need-password', connectionId };
  }
  const conn = await oracledb.getConnection(
    driverConnectOptions(
      prepareConnectionTarget(connStore.targetInputOf(target.rec)),
      target.rec.user,
      target.password,
      privValue(target.rec.privilege),
    ),
  );
  try {
    await identifyOracleSession(conn, { kind, connectionName: target.rec.name });
  } catch {
    /* identificação é best-effort e a ação segue mesmo assim */
  }
  return { status: 'connected', conn };
}
