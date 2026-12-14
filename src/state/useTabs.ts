/* Assinatura do TabStore com seletor — useSyncExternalStore nativo (React 18,
   sem dependências novas). O componente re-renderiza só quando o RESULTADO do
   seletor muda (Object.is por padrão); seletores que retornam objetos novos
   precisam de um isEqual ou devem selecionar referências estáveis/primitivos.
   O cache fica em ref: seletores inline a cada render não causam loop. */
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { tabStore } from './appStore';
import type { SessionTab } from '../app/types';
import type { TabsState } from './tabStore';

export function useTabsSelector<T>(
  selector: (s: TabsState<SessionTab>) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cacheRef = useRef<{ has: boolean; value: T }>({ has: false, value: undefined as unknown as T });
  const getSnapshot = useCallback(() => {
    const next = selector(tabStore.getState());
    if (!cacheRef.current.has || !isEqual(cacheRef.current.value, next)) {
      cacheRef.current = { has: true, value: next };
    }
    return cacheRef.current.value;
  }, [selector, isEqual]);
  return useSyncExternalStore(tabStore.subscribe, getSnapshot, getSnapshot);
}

/** Campo da aba ativa com cache: o seletor roda a cada notificação, mas o
    resultado só re-renderiza quando o CAMPO muda (Object.is por padrão).
    Uso nos painéis para ler tabs sem o App assinar a lista inteira. */
export function useActiveTabField<T>(
  pick: (tab: SessionTab | undefined) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  return useTabsSelector(s => pick(s.tabs.find(t => t.id === s.activeTabId)), isEqual);
}
