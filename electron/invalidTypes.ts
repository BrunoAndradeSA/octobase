/* Tipos do contrato IPC de objetos inválidos (decisão local §2.6).
   Arquivo sem dependências: compartilhado entre o main (invalidObjects.ts),
   o preload e o renderer via src/types/octobaseApi.ts. */

export type InvalidObject = {
  owner: string;
  name: string;
  type: string;
  /** `last_ddl_time` do dicionário (YYYY-MM-DD HH24:MI:SS) — última compilação
      efetiva; o Oracle não atualiza a data quando o objeto só é invalidado. */
  lastDdlTime: string | null;
  /** OSUSER do último DDL bem-sucedido em DBA_AUDIT_TRAIL (best-effort). */
  compiledBy: string | null;
  errorLine: number | null;
  errorText: string | null;
  /** Tipo aceita ALTER <tipo> ... COMPILE (VIEW/MVIEW entram; SYNONYM não). */
  compilable: boolean;
};

export type InvalidCompileErrorRow = {
  line: number;
  position: number;
  text: string;
  type: string;
  sequence: number;
};

export type InvalidCompileFailure = {
  owner: string;
  name: string;
  type: string;
  error: string;
};

export type InvalidObjectsListResult =
  | { ok: true; objects: InvalidObject[]; fetchedAt: string }
  | { ok: false; error: string };

export type InvalidObjectsCompileAllRequest = {
  sessionId: string;
  password?: string;
};

export type InvalidObjectsCompileAllResult =
  | {
      ok: true;
      compiled: number;
      remaining: number;
      failures: InvalidCompileFailure[];
    }
  | { ok: false; status: 'need-password'; connectionId: string }
  | { ok: false; error: string };

export type InvalidObjectCompileRequest = {
  sessionId: string;
  name: string;
  type: string;
  password?: string;
};

export type InvalidObjectCompileResult =
  | {
      ok: boolean;
      executed: boolean;
      errors: InvalidCompileErrorRow[];
      error?: string;
      status?: undefined;
    }
  | { ok: false; status: 'need-password'; connectionId: string };
