/* Migração do diretório userData do rebrand QueryCraft → OctoBase.
   O app roda com app.setName('octobase'); se a pasta antiga existir e a nova
   ainda não, renomeamos para preservar connections.json e preferências. */
import path from 'node:path';

export const APP_DIR_NAME = 'octobase';

/** Nomes possíveis do diretório antigo: app.setName em dev (`query-craft`)
 *  e productName do pacote (`QueryCraft`). */
export const LEGACY_APP_DIR_NAMES = ['query-craft', 'QueryCraft'] as const;

export type UserDataFs = {
  exists(candidate: string): boolean;
  rename(from: string, to: string): void;
};

export type UserDataMigrationResult = {
  target: string;
  migratedFrom: string | null;
};

/**
 * Move o userData legado para `octobase` uma única vez.
 * Nunca sobrescreve um diretório novo existente; nesse caso o legado fica
 * intacto para inspeção manual.
 */
export function migrateUserDataDir(
  appDataPath: string,
  fsLike: UserDataFs,
): UserDataMigrationResult {
  const target = path.join(appDataPath, APP_DIR_NAME);
  if (fsLike.exists(target)) return { target, migratedFrom: null };

  for (const name of LEGACY_APP_DIR_NAMES) {
    const legacy = path.join(appDataPath, name);
    if (!fsLike.exists(legacy)) continue;
    fsLike.rename(legacy, target);
    return { target, migratedFrom: legacy };
  }

  return { target, migratedFrom: null };
}
