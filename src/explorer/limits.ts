/* Limites da listagem do Explorer — compartilhados entre o App (cargas em
   loadObjects/loadExplorerGroup) e o ExplorerPanel ("Carregar mais"). */
/** Página do Explorer: o banco devolve no máximo isto por consulta; "Carregar
 *  mais" dobra a janela até EXPLORER_MAX_LIMIT. A listagem tem cap local. */
export const EXPLORER_PAGE_SIZE = 150;
/* Lista sem virtualização: 4 páginas é o teto seguro antes de exigir filtro. */
export const EXPLORER_MAX_LIMIT = 600;
