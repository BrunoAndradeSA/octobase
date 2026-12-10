/* Estado de paginação do resultado no renderer. As páginas de 200 são anexadas
   quando o scroll chega perto do fim; o grid virtualiza as linhas. Ver
   docs/GUIDELINES.md. */

export type ResultPageData = {
  rows?: any[];
  fetched: number;
  more: boolean;
};

export type PagedResultState = {
  rows?: any[];
  fetched?: number;
  more?: boolean;
  cursorId?: string | null;
  loadingMore?: boolean;
  /** Uma página falhou: as linhas carregadas não são o resultado completo. */
  incomplete?: boolean;
};

/** Mescla a página no statement, sem mutar o estado anterior. */
export function applyResultPage<T extends PagedResultState>(current: T, page: ResultPageData): T {
  return {
    ...current,
    rows: [...(current.rows ?? []), ...(page.rows ?? [])],
    fetched: page.fetched,
    more: page.more,
    /* Sem "mais", o cursor já foi fechado no main. */
    cursorId: page.more ? current.cursorId : undefined,
    incomplete: false,
    loadingMore: false,
  };
}

/** Falha de página: o cursor morreu, mas as linhas já carregadas continuam
    visíveis — marcar como incompleto evita exportar como se fosse o total. */
export function markResultIncomplete<T extends PagedResultState>(current: T): T {
  return {
    ...current,
    cursorId: undefined,
    more: false,
    loadingMore: false,
    incomplete: true,
  };
}

export function canLoadMore(state: PagedResultState): boolean {
  return Boolean(state.cursorId && state.more && !state.loadingMore);
}

