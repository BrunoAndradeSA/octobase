import type { OctoBaseApi } from '../types/octobaseApi';

/** Ponto único de acesso ao preload tipado. Fora do Electron (testes/SSR),
    falha com uma mensagem clara em vez de `undefined` silencioso. */
export function getOctoBaseApi(): OctoBaseApi {
  if (typeof window === 'undefined' || !window.api) {
    throw new Error('window.api indisponível — rode via Electron (npm run dev:electron)');
  }
  return window.api;
}
