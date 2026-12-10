/* Leitura sob demanda dos valores do Inspetor (M16, PRD-005).
 *
 * O Probe não enumera variáveis: cada valor custa um GET_VALUE. Em units com
 * centenas de locais, buscar tudo a cada stop bloqueia o painel e gasta tempo.
 * Este módulo mantém o estado por variável (idle/loading/loaded/error) para que
 * a UI leia Parâmetros/Watches e os primeiros locais automaticamente e o
 * restante só quando o usuário pedir — uma variável ou um lote.
 *
 * A chave (`key`) identifica debugId + stop + frame + refresh. Respostas de uma
 * chave antiga são descartadas pelo chamador; aqui só há transições puras. */

export const EAGER_LOCAL_LIMIT = 24;
export const LAZY_VALUE_BATCH = 50;

export type LazyVariableEntry =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'loaded'; value: unknown; probeStatus: string }
  | { status: 'error'; message: string };

export type LazyVariables = {
  key: string;
  entries: Record<string, LazyVariableEntry>;
};

/** Deduplica preservando a primeira ocorrência; nomes vazios não entram. */
export function uniqueVariableNames(
  groups: readonly (readonly string[] | null | undefined)[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const group of groups) {
    for (const name of group ?? []) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

/** Parâmetros e watches entram sempre; locais entram até o limite (FR-3). */
export function eagerVariableNames(
  parameters: readonly string[],
  watches: readonly string[],
  locals: readonly string[],
  localLimit = EAGER_LOCAL_LIMIT,
): string[] {
  const limit = Math.max(0, Math.trunc(localLimit));
  return uniqueVariableNames([parameters, watches, locals.slice(0, limit)]);
}

export function createLazyVariables(key: string, names: readonly string[]): LazyVariables {
  const entries: Record<string, LazyVariableEntry> = {};
  for (const name of uniqueVariableNames([names])) entries[name] = { status: 'idle' };
  return { key, entries };
}

/** Mantém valores já lidos e adiciona nomes novos (ex.: watch criado no stop). */
export function reconcileVariables(
  state: LazyVariables,
  names: readonly string[],
): LazyVariables {
  const entries: Record<string, LazyVariableEntry> = {};
  for (const name of uniqueVariableNames([names])) {
    entries[name] = state.entries[name] ?? { status: 'idle' };
  }
  return { ...state, entries };
}

export function markVariablesLoading(
  state: LazyVariables,
  names: readonly string[],
): LazyVariables {
  const entries = { ...state.entries };
  for (const name of uniqueVariableNames([names])) {
    const current = entries[name];
    if (current?.status === 'loaded' || current?.status === 'loading') continue;
    entries[name] = { status: 'loading' };
  }
  return { ...state, entries };
}

export type LazyVariableResult = {
  name?: unknown;
  value?: unknown;
  status?: unknown;
};

export function applyVariableResults(
  state: LazyVariables,
  results: readonly LazyVariableResult[],
): LazyVariables {
  const entries = { ...state.entries };
  for (const result of results) {
    const name = String(result?.name ?? '');
    if (!name) continue;
    entries[name] = {
      status: 'loaded',
      value: result.value,
      probeStatus: String(result.status ?? ''),
    };
  }
  return { ...state, entries };
}

export function markVariablesFailed(
  state: LazyVariables,
  names: readonly string[],
  message: string,
): LazyVariables {
  const entries = { ...state.entries };
  for (const name of uniqueVariableNames([names])) {
    if (entries[name]?.status === 'loaded') continue;
    entries[name] = { status: 'error', message };
  }
  return { ...state, entries };
}

/** Nomes ainda sem valor (idle/error), na ordem de exibição. */
export function pendingVariableNames(
  state: LazyVariables,
  names: readonly string[],
): string[] {
  return uniqueVariableNames([names]).filter(name => {
    const entry = state.entries[name];
    return !entry || entry.status === 'idle' || entry.status === 'error';
  });
}

export function pendingVariableCount(
  state: LazyVariables,
  names: readonly string[],
): number {
  return pendingVariableNames(state, names).length;
}

export function nextVariableBatch(
  state: LazyVariables,
  names: readonly string[],
  batch = LAZY_VALUE_BATCH,
): string[] {
  const limit = Math.max(0, Math.trunc(batch));
  return pendingVariableNames(state, names).slice(0, limit);
}

export function failedVariableNames(state: LazyVariables): string[] {
  return Object.entries(state.entries)
    .filter(([, entry]) => entry.status === 'error')
    .map(([name]) => name);
}

export function loadingVariableCount(state: LazyVariables): number {
  return Object.values(state.entries).filter(entry => entry.status === 'loading').length;
}

export function loadedVariableCount(state: LazyVariables): number {
  return Object.values(state.entries).filter(entry => entry.status === 'loaded').length;
}
