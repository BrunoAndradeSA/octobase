/* TabStore puro — fonte de verdade de tabs/activeTabId do estado por aba.
   Substitui o useState de tabs/activeTabId no App: notificação síncrona
   (getState() é leitura no mesmo tick — o padrão que tabsRef.current dava)
   e patch atômico: o estado novo é publicado inteiro antes de notificar.
   Genérico e sem imports do projeto (o teste node compila só este arquivo);
   o singleton concreto fica em src/state/appStore.ts.
   Testado em electron/tests/tab-store.test.js (npm run test:tab-store). */

export interface TabLike {
  id: string;
}

export interface TabsState<T extends TabLike> {
  tabs: T[];
  activeTabId: string | null;
  /** Índice por id publicado junto com o array: seletores O(1) por aba. */
  byId: ReadonlyMap<string, T>;
}

export type TabPatch<T> = Partial<T> | ((tab: T) => Partial<T>);

export interface TabStore<T extends TabLike> {
  getState(): TabsState<T>;
  /** Assinatura compatível com useSyncExternalStore (retorna o cancelamento). */
  subscribe(listener: () => void): () => void;
  /** Mesma semântica de setState do React: valor direto ou updater. */
  setTabs(next: T[] | ((prev: T[]) => T[])): void;
  /** patchTab: atualiza uma aba (no-op silencioso se o id não existir). */
  patch(id: string, patch: TabPatch<T>): void;
  setActiveTabId(id: string | null): void;
  /** Leitura direta O(1) para handlers fora do React. */
  getTab(id: string): T | undefined;
}

export function createTabStore<T extends TabLike>(initial: {
  tabs: T[];
  activeTabId: string | null;
}): TabStore<T> {
  const positions = new Map<string, number>();
  const indexTabs = (tabs: T[]): Map<string, T> => {
    positions.clear();
    const byId = new Map<string, T>();
    for (let i = 0; i < tabs.length; i += 1) {
      positions.set(tabs[i].id, i);
      byId.set(tabs[i].id, tabs[i]);
    }
    return byId;
  };
  let state: TabsState<T> = {
    tabs: initial.tabs,
    activeTabId: initial.activeTabId,
    byId: indexTabs(initial.tabs),
  };
  const listeners = new Set<() => void>();

  function publish(next: TabsState<T>): void {
    if (next === state) return;
    state = next;
    /* Cópia: um listener que se desinscreve durante a notificação não
       interrompe a iteração dos demais. */
    for (const listener of [...listeners]) listener();
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setTabs(next) {
      const tabs = typeof next === 'function' ? (next as (prev: T[]) => T[])(state.tabs) : next;
      if (tabs === state.tabs) return;
      publish({ ...state, tabs, byId: indexTabs(tabs) });
    },
    patch(id, patch) {
      const position = positions.get(id);
      if (position === undefined) return;
      const tab = state.tabs[position];
      const p = typeof patch === 'function' ? patch(tab) : patch;
      if (!p) return;
      const current = tab as unknown as Record<string, unknown>;
      const next = p as Record<string, unknown>;
      const keys = Object.keys(next);
      /* updater guard devolveu {} (ou só valores idênticos): sem mudança —
         não publicar evita notificação + getSnapshot + render à toa. */
      if (!keys.length || keys.every(key => Object.is(current[key], next[key]))) return;
      const updated = { ...tab, ...p };
      const tabs = state.tabs.slice();
      tabs[position] = updated;
      const byId = new Map(state.byId);
      byId.set(id, updated);
      publish({ ...state, tabs, byId });
    },
    setActiveTabId(id) {
      if (state.activeTabId === id) return;
      publish({ ...state, activeTabId: id });
    },
    getTab(id) {
      return state.byId.get(id);
    },
  };
}
