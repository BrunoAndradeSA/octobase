/* ============================================================================
   Alvo efetivo para o driver (PRD-002/PRD-003).

   open, test, debug e DDL têm de usar exatamente o mesmo resolutor: um alias
   TNS com pasta por conexão precisa virar descriptor em todos os caminhos.
   Se um caminho montar as opções por conta própria, ele resolve o alias pelo
   `configDir` global e pode abrir outro banco (PRD-002 §"Duplicação de
   resolução"). O resolutor fica aqui, puro e testável; `main.ts` só o chama.
   ========================================================================== */
import { looksLikeTnsAlias, readTnsnamesFile, resolveTnsAdminPath, resolveTnsAlias } from './tnsnames';

export type DriverTarget = {
  connectString: string;
  tnsAdmin?: string;
};

export type ResolveContext = {
  env?: Record<string, string | undefined>;
  /** Injeta a leitura do tnsnames.ora (teste); `null` = ausente/ilegível. */
  readTnsnames?: (dir: string) => string | null;
};

/** Alias TNS → descriptor. Precedência: pasta da conexão → `TNS_ADMIN`. */
export function resolveTargetAlias(
  target: DriverTarget,
  { env = process.env, readTnsnames = readTnsnamesFile }: ResolveContext = {},
): DriverTarget {
  if (!looksLikeTnsAlias(target.connectString)) return target;
  const dir = resolveTnsAdminPath(target.tnsAdmin, env?.TNS_ADMIN);
  if (!dir) return target;
  const content = readTnsnames(dir);
  if (!content) return target;
  const descriptor = resolveTnsAlias(content, target.connectString);
  if (!descriptor) return target;
  return { connectString: descriptor, tnsAdmin: target.tnsAdmin };
}

/** Único ponto de entrada dos quatro caminhos de conexão. */
export function prepareConnectionTarget(
  target: DriverTarget,
  context: ResolveContext = {},
): DriverTarget {
  return resolveTargetAlias(target, context);
}
