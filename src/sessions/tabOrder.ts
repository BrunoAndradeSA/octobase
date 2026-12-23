/** Campos mínimos de uma aba para ordenar e numerar a barra de execução. */
export type TabOrderItem = {
  id: string;
  connectionId: string;
  /** Presente só em Program Windows; abas SQL/DER usam null. */
  program: unknown | null;
  /** Presente só na aba DER (Diagram Window); não é SQL Window. */
  diagram?: unknown | null;
  /** Presente só na Command Window; sessão própria, mas não é SQL Window. */
  command?: unknown | null;
  /** Sequência de abertura por conexão; ausente em Program Windows e no DER. */
  openSeq?: number;
};

/** Move um item para um ponto de inserção 0..list.length (índice antes da remoção). */
export function moveTab<T>(list: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex < 0 || fromIndex >= list.length) return list.slice();
  const next = list.slice();
  const [item] = next.splice(fromIndex, 1);
  let to = Math.max(0, Math.min(toIndex, list.length));
  if (fromIndex < to) to -= 1;
  next.splice(to, 0, item);
  return next;
}

/** Índice de inserção pela metade de cada item (0..midpoints.length), no eixo
    informado (x nas abas horizontais, y na árvore vertical). */
export function insertionIndex(midpoints: readonly number[], position: number): number {
  for (let i = 0; i < midpoints.length; i += 1) {
    if (position < midpoints[i]) return i;
  }
  return midpoints.length;
}

/** Próximo número de abertura da conexão (máximo atual + 1).
    Abas DER não são SQL Windows e não consomem a numeração. */
export function nextOpenSeq(
  tabs: readonly Pick<TabOrderItem, 'connectionId' | 'openSeq' | 'diagram' | 'command'>[],
  connectionId: string,
): number {
  let max = 0;
  for (const tab of tabs) {
    if (tab.connectionId !== connectionId || tab.diagram || tab.command) continue;
    max = Math.max(max, tab.openSeq ?? 0);
  }
  return max + 1;
}

/** Última SQL Window viva da conexão (§5.8: "volta para a última SQL Window
    da conexão"). Usa `openSeq` (ordem de abertura), nunca a posição na barra:
    arrastar uma aba não muda qual foi a última aberta. Abas antigas sem
    `openSeq` usam a ordem do array como fallback, como em `sqlOrdinals`. */
export function lastSqlTabForConnection<T extends TabOrderItem & { serverKilled?: boolean }>(
  tabs: readonly T[],
  connectionId: string,
): T | null {
  let best: T | null = null;
  let bestSeq = -1;
  let bestIndex = -1;
  tabs.forEach((tab, index) => {
    if (tab.connectionId !== connectionId || tab.program || tab.diagram || tab.command || tab.serverKilled) return;
    const seq = tab.openSeq ?? Number.MAX_SAFE_INTEGER;
    if (seq > bestSeq || (seq === bestSeq && index > bestIndex)) {
      best = tab;
      bestSeq = seq;
      bestIndex = index;
    }
  });
  return best;
}

/** `#N` de cada SQL Window aberta, por conexão, na ordem de abertura. */
export function sqlOrdinals(tabs: readonly TabOrderItem[]): Map<string, number> {
  const groups = new Map<string, { tab: TabOrderItem; index: number }[]>();
  tabs.forEach((tab, index) => {
    if (tab.program || tab.diagram || tab.command) return;
    const group = groups.get(tab.connectionId) ?? [];
    group.push({ tab, index });
    groups.set(tab.connectionId, group);
  });

  const ordinals = new Map<string, number>();
  for (const group of groups.values()) {
    group
      .sort(
        (a, b) =>
          (a.tab.openSeq ?? Number.MAX_SAFE_INTEGER) -
            (b.tab.openSeq ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
      )
      .forEach((entry, index) => ordinals.set(entry.tab.id, index + 1));
  }
  return ordinals;
}


/** Converte um índice de inserção local (filhos de uma conexão no layout em
    árvore) no `toIndex` global esperado por `moveTab`/`reorderTabs`. Retorna
    `null` quando nada mudaria. */
export function localReorderToGlobal<T extends Pick<TabOrderItem, 'id' | 'connectionId'>>(
  tabs: readonly T[],
  connectionId: string,
  id: string,
  toLocalIndex: number,
): number | null {
  const connTabs = tabs.filter(tab => tab.connectionId === connectionId);
  const fromLocal = connTabs.findIndex(tab => tab.id === id);
  if (fromLocal < 0) return null;
  const nextLocal = moveTab(connTabs, fromLocal, toLocalIndex);
  let same = true;
  for (let i = 0; i < nextLocal.length; i += 1) {
    if (nextLocal[i].id !== connTabs[i].id) {
      same = false;
      break;
    }
  }
  if (same) return null;
  const remainingLocal = connTabs.filter(tab => tab.id !== id);
  const slot = nextLocal.findIndex(tab => tab.id === id);
  const remainingGlobal = tabs.filter(tab => tab.id !== id);
  const fromGlobal = tabs.findIndex(tab => tab.id === id);
  let slotGlobal: number;
  if (slot < remainingLocal.length) {
    const beforeId = remainingLocal[slot].id;
    slotGlobal = remainingGlobal.findIndex(tab => tab.id === beforeId);
  } else {
    const lastId = remainingLocal[remainingLocal.length - 1].id;
    slotGlobal = remainingGlobal.findIndex(tab => tab.id === lastId) + 1;
  }
  return slotGlobal < fromGlobal ? slotGlobal : slotGlobal + 1;
}
