/* Probe de re-render por rótulo — instrumento do estado por aba.
   Conta renders do
   App e dos painéis em DEV para os gates de re-render (probe ≈ baseline;
   painel não incrementa em patchTab alheio). Puro, sem dependências —
   testado em electron/tests/render-metrics.test.js (npm run test:render-metrics).
   Em produção o bump é eliminado pelo tree-shaking (só é chamado sob DEV). */

export interface RenderProbe {
  /** Registra uma renderização do rótulo. */
  bump(label: string): void;
  /** Quantidade de renders desde o último reset daquele rótulo. */
  count(label: string): number;
  /** Zera um rótulo, ou todos se omitido. */
  reset(label?: string): void;
}

export function createRenderProbe(): RenderProbe {
  const counts = new Map<string, number>();
  return {
    bump(label: string): void {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    },
    count(label: string): number {
      return counts.get(label) ?? 0;
    },
    reset(label?: string): void {
      if (label === undefined) counts.clear();
      else counts.delete(label);
    },
  };
}

/** Singleton usado pelo App em DEV (exposto em window.__renderProbe). */
export const renderProbe: RenderProbe = createRenderProbe();
