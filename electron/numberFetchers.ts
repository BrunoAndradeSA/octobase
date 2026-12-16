/* Fetchers de tipos numéricos do driver: todo NUMBER chega como string para
   preservar 38 dígitos (double do JS arredonda acima de 15). Extraído do
   main.ts no G1. */
import oracledb from 'oracledb';
import { isNumericDbType } from './fkMeta';

/** Todo NUMBER sai do driver como string: o double do JS arredonda acima de
    15 dígitos e corromperia IDs/chaves antes de chegar ao grid/exportação. */
export function allNumberTextFetcher(metaData: any): { type: any } | undefined {
  return isNumericDbType(metaData) ? { type: oracledb.STRING } : undefined;
}
/** Colunas NUMBER editáveis são buscadas como texto para preservar 38 dígitos. */
export function numberTextFetcher(columns: string[]): ((metaData: any) => any) | undefined {
  const set = new Set(columns.map(column => column.toUpperCase()));
  if (!set.size) return undefined;
  return (metaData: any) => {
    const name = String(metaData?.name ?? '').toUpperCase();
    return set.has(name) && isNumericDbType(metaData)
      ? { type: oracledb.STRING }
      : undefined;
  };
}

export function combineFetchTypeHandlers(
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
