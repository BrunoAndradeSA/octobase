/* Nome do dicionário como identificador Oracle válido no SQL digitado.
   A regra de citação/caixa vive em oracleName.ts (puro); aqui só injetamos o
   vocabulário reservado do editor. */
import { RESERVED_WORDS } from '../theme/monaco';
import { oracleName } from './oracleName';

export function oracleIdentifier(
  name: string,
  options: { lowercase?: boolean } = {},
): string {
  return oracleName(name, RESERVED_WORDS, options.lowercase === true);
}
