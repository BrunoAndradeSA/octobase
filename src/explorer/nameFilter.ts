/* Filtro client-side de nomes de objeto (Explorer).
   O campo filtra a cada tecla, então o casamento tem de ser previsível: substring
   sem diferenciar caixa ("emp" acha EMPLOYEES, HR_EMP_VIEW, EMP_001).
   Nada de % ou _ aqui: padrões LIKE pertencem ao campo Tipo, que filtra no
   banco. Em nome de objeto "_" é caractere comum ("HR_ADD_JOB_HISTORY") e
   viraria armadilha se mudasse o modo de busca.

   A entrada é normalizada com String: o filtro nunca deve derrubar a árvore por
   causa de uma linha inesperada vinda do IPC (null/undefined). */

/** Verdadeiro quando o nome do objeto contém o texto digitado (vazio = tudo). */
export function matchesObjectName(name: unknown, query: string): boolean {
  const q = String(query ?? '').trim().toLowerCase();
  return q ? String(name ?? '').toLowerCase().includes(q) : true;
}

/** Chave de listagem por tipo+nome (objType\u0000nameFilter) — movida de App.tsx (Task 7). */
export function filterKey(objType: string, nameFilter = ''): string {
  return `${typeFilterKey(objType)}\u0000${nameFilter.trim()}`;
}
/** Chave só do tipo: o nome refina a lista em memória e só o Enter reconsulta. */
export function typeFilterKey(objType: string): string {
  return objType.trim().toUpperCase() || '%';
}
