import type { ColorKey } from './types';

/* Paleta de conexões (CONNECTIONS.md §6): 8 cores curadas + "Sem cor".
   Hex calibrados nos tokens (--conn-*) para os temas claro/escuro. */
export const CONNECTION_COLORS: Array<{ key: ColorKey; label: string }> = [
  { key: 'amethyst', label: 'Ametista' },
  { key: 'blue', label: 'Azul' },
  { key: 'cyan', label: 'Ciano' },
  { key: 'esmeralda', label: 'Esmeralda' },
  { key: 'ambar', label: 'Âmbar' },
  { key: 'laranja', label: 'Laranja' },
  { key: 'rosa', label: 'Rosa' },
  { key: 'vermelho', label: 'Vermelho' },
  { key: 'none', label: 'Sem cor' },
];

export function connectionColorVar(key: ColorKey): string {
  return `var(--conn-${key})`;
}
