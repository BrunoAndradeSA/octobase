/* DDL de recompilação do Explorer. Usa ALTER ... COMPILE em vez de reler
   ALL_SOURCE e recriar o objeto: compila package body junto do spec sem depender
   de montar o CREATE, funciona com fonte wrapped e preserva a caixa citada. */
const KIND: Record<string, { keyword: string; body?: boolean }> = {
  PROCEDURE: { keyword: 'procedure' },
  FUNCTION: { keyword: 'function' },
  PACKAGE: { keyword: 'package' },
  'PACKAGE BODY': { keyword: 'package', body: true },
  TRIGGER: { keyword: 'trigger' },
  TYPE: { keyword: 'type' },
  'TYPE BODY': { keyword: 'type', body: true },
  /* Objetos inválidos (decisão local §2.6): VIEW/MVIEW recompilam com
     ALTER ... COMPILE pelo próprio dicionário. O Explorer continua sem
     oferecer compilação de views (COMPILABLE_SOURCE_TYPES não muda). */
  VIEW: { keyword: 'view' },
  'MATERIALIZED VIEW': { keyword: 'materialized view' },
};

function quoteIdent(value: unknown): string {
  return `"${String(value ?? '').trim().replace(/"/g, '""')}"`;
}

export function buildCompileDdl(type: unknown, owner: unknown, name: unknown): string {
  const key = String(type ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  const entry = KIND[key];
  if (!entry) throw new Error(`Tipo de objeto não compilável: ${key || '(vazio)'}.`);
  return `alter ${entry.keyword} ${quoteIdent(owner)}.${quoteIdent(name)} compile${
    entry.body ? ' body' : ''
  }`;
}
