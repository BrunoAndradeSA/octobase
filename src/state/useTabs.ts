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

/** Cache da localização da aba ativa por objeto de estado publicado.
    Topbar/StatusBar assinam ~20 campos por publish; sem o cache cada seletor
    fazia seu próprio `tabs.find` O(n) a cada tecla. O WeakMap some com o
    estado antigo junto com a referência. */
export function activeTabOfState(state: TabsState<SessionTab>): SessionTab | undefined {
  return state.activeTabId ? state.byId.get(state.activeTabId) : undefined;
}

/** Igualdade rasa para seletores que devolvem um objeto de campos da aba
    ativa: um único seletor por componente em vez de N assinaturas. */
export function sameShallowFields(a: object, b: object): boolean {
  if (a === b) return true;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  for (const key of leftKeys) {
    if (!Object.is(left[key], right[key])) return false;
  }
  return true;
}

/** Mantém a identidade de um objeto cujos campos não mudaram (comparação rasa).
    Aplicado por domínio do view model para que AppView memoizado não receba
    props novas quando só um estado alheio do App mudou. */
export function useStableShallowObject<T extends object>(value: T): T {
  const ref = useRef(value);
  if (ref.current !== value && sameShallowFields(ref.current, value)) {
    return ref.current;
  }
  ref.current = value;
  return value;
}

/** Campo da aba ativa com cache: o seletor roda a cada notificação, mas o
    resultado só re-renderiza quando o CAMPO muda (Object.is por padrão).
    Uso nos painéis para ler tabs sem o App assinar a lista inteira. */
export function useActiveTabField<T>(
  pick: (tab: SessionTab | undefined) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  return useTabsSelector(s => pick(activeTabOfState(s)), isEqual);
}
