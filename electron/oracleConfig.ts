/* ============================================================================
   Configuração global do Oracle Client (PRD-002).

   No thick mode o `configDir` passado ao `initOracleClient` é único no
   processo: `sqlnet.ora`, wallet e políticas de NNE valem para todas as
   conexões. A pasta TNS por conexão continua servindo apenas para resolver o
   alias para descriptor.

   Precedência: `TNS_ADMIN` → `userData/oracle-config`. A pasta é criada vazia,
   de forma idempotente; o app nunca escreve segredos nela.
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';

export type OracleConfigInput = {
  userDataPath: string;
  env?: Record<string, string | undefined>;
};

/** Diretório global de configuração Oracle (`sqlnet.ora`, wallet). */
export function resolveOracleConfigDir({ userDataPath, env = process.env }: OracleConfigInput): string {
  const tnsAdmin = String(env?.TNS_ADMIN ?? '').trim();
  if (tnsAdmin) return path.resolve(tnsAdmin);

  const base = String(userDataPath ?? '').trim();
  if (!base) throw new Error('userDataPath é obrigatório para resolver a configuração Oracle.');
  return path.join(base, 'oracle-config');
}

/**
 * Garante que a pasta existe. Não cria `sqlnet.ora` nem wallet default: um
 * arquivo vazio poderia restringir conexões que hoje funcionam.
 * Lança quando a pasta não pode ser criada — o chamador decide se o
 * `initOracleClient` recebe `configDir` ou não.
 */
export function ensureOracleConfigDir(dir: string): string {
  const value = String(dir ?? '').trim();
  if (!value) throw new Error('Diretório de configuração Oracle vazio.');
  fs.mkdirSync(value, { recursive: true });
  return value;
}

export type OracleConfigOutcome = {
  /** Caminho resolvido (o que o banner mostra). */
  dir: string;
  /** Caminho a passar ao `initOracleClient`; `undefined` = usar padrões do client. */
  configDir?: string;
  /** Motivo quando a pasta não pôde ser usada. */
  reason?: string;
};

/**
 * Resolve e prepara a pasta global de configuração.
 *
 * - `userData/oracle-config` (pasta do app): criada quando falta.
 * - `TNS_ADMIN` (pasta do usuário): **nunca criada**. Um `mkdir` em caminho
 *   controlado por terceiros pode travar o startup (ex.: montagem morta) e
 *   criar pastas que o usuário não pediu. Se não existir, o init segue sem
 *   `configDir` e o motivo vai para o log/banner.
 */
export function prepareOracleConfigDir(input: OracleConfigInput): OracleConfigOutcome {
  const dir = resolveOracleConfigDir(input);
  const tnsAdmin = String(input.env?.TNS_ADMIN ?? '').trim();

  if (fs.existsSync(dir)) return { dir, configDir: dir };

  if (tnsAdmin) {
    return {
      dir,
      reason: `TNS_ADMIN aponta para uma pasta inexistente (${dir}); o OctoBase não cria pasta fora de userData`,
    };
  }

  try {
    return { dir, configDir: ensureOracleConfigDir(dir) };
  } catch (error: any) {
    return { dir, reason: `não foi possível criar ${dir}: ${error?.message ?? error}` };
  }
}

/** Arquivos globais esperados, para diagnóstico (não obrigatórios). */
export function oracleConfigFiles(dir: string): { path: string; present: boolean }[] {
  const value = String(dir ?? '').trim();
  if (!value) return [];
  return ['sqlnet.ora', 'tnsnames.ora', 'cwallet.sso', 'ewallet.pem'].map(name => {
    const file = path.join(value, name);
    return { path: file, present: fs.existsSync(file) };
  });
}
