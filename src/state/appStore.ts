/* Singleton do TabStore do App: instancia o store genérico com o SessionTab
   concreto. Importa SÓ tipo de src/App.tsx (erasado em runtime) — sem ciclo
   de valor: App importa este módulo, este não importa App em runtime. */
import type { SessionTab } from '../app/types';
import { createTabStore } from './tabStore';

export const tabStore = createTabStore<SessionTab>({ tabs: [], activeTabId: null });
