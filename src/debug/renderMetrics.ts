/* Instrumentação contínua de performance do renderer (G4).
   - Conta renders por rótulo (antes só em DEV; agora disponível no build de
     produção com custo desprezível de um Map por render).
   - Registra timings por métrica (boot/consulta/página) com orçamento central.
   - Mantém marcos de boot (`mark`/`elapsedSince`) e expõe violações de
     orçamento para smokes/E2E (`window.__octobasePerf`).
   Puro e sem dependências — testado por `npm run test:render-metrics`. */

export interface RenderProbe {
  /** Registra uma renderização do rótulo. */
  bump(label: string): void;
  /** Quantidade de renders desde o último reset daquele rótulo. */
  count(label: string): number;
  /** Zera um rótulo, ou todos se omitido. */
  reset(label?: string): void;
}

/** Orçamentos (ms) dos fluxos críticos monitorados continuamente. */
export const PERF_BUDGETS = {
  bootMs: 2000,
  queryMs: 1500,
  pageMs: 1500,
  sortMs: 1500,
} as const;

export type PerfBudgetKey = keyof typeof PERF_BUDGETS;

/** Associação métrica → orçamento. Nomes fora do mapa são só telemetria. */
export const METRIC_BUDGETS: Readonly<Record<string, number>> = {
  'boot.ready': PERF_BUDGETS.bootMs,
  'query.execute': PERF_BUDGETS.queryMs,
  'query.page': PERF_BUDGETS.pageMs,
  'query.sort': PERF_BUDGETS.sortMs,
};

export interface PerfSample {
  count: number;
  last: number;
  total: number;
  max: number;
  budgetMs: number | null;
  overBudget: number;
  lastOverBudget: boolean;
}

export interface PerfViolation {
  name: string;
  count: number;
  overBudget: number;
  max: number;
  budgetMs: number;
}

export interface PerfSnapshot {
  renders: Record<string, number>;
  timings: Record<string, PerfSample>;
  marks: Record<string, number>;
  budgets: {
    bootMs: number;
    queryMs: number;
    pageMs: number;
    sortMs: number;
  };
  metricBudgets: Record<string, number>;
  violations: PerfViolation[];
}

export interface PerfProbe extends RenderProbe {
  /** Marca um instante no relógio do probe (ex.: `boot.start`). */
  mark(name: string, at?: number): number;
  /** Milissegundos desde um marco, ou null se o marco não existe. */
  elapsedSince(name: string): number | null;
  /** Registra uma duração (ms) em uma métrica; aplica orçamento se houver. */
  record(name: string, ms: number): PerfSample;
  /** Inicia um cronômetro; a função retornada para e registra a métrica. */
  start(name: string): () => number;
  /** Snapshot JSON-safe de renders, timings, marcos e violações. */
  snapshot(): PerfSnapshot;
}

function cleanMs(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * Cria um probe isolado. `now` é injetável para testes determinísticos.
 * `reset()` sem rótulo limpa renders, timings e marcos; com rótulo limpa só
 * aquele contador de render (compatível com o probe do G1).
 */
export function createPerfProbe(now: () => number = () => performance.now()): PerfProbe {
  const counts = new Map<string, number>();
  const timings = new Map<string, PerfSample>();
  const marks = new Map<string, number>();

  const record = (name: string, ms: number): PerfSample => {
    const value = cleanMs(ms);
    const budgetMs = Object.prototype.hasOwnProperty.call(METRIC_BUDGETS, name)
      ? METRIC_BUDGETS[name]
      : null;
    const previous = timings.get(name) ?? {
      count: 0,
      last: 0,
      total: 0,
      max: 0,
      budgetMs,
      overBudget: 0,
      lastOverBudget: false,
    };
    const over = budgetMs !== null && value > budgetMs;
    const next: PerfSample = {
      count: previous.count + 1,
      last: value,
      total: cleanMs(previous.total + value),
      max: Math.max(previous.max, value),
      budgetMs,
      overBudget: previous.overBudget + (over ? 1 : 0),
      lastOverBudget: over,
    };
    timings.set(name, next);
    return next;
  };

  return {
    bump(label: string): void {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    },
    count(label: string): number {
      return counts.get(label) ?? 0;
    },
    reset(label?: string): void {
      if (label === undefined) {
        counts.clear();
        timings.clear();
        marks.clear();
      } else {
        counts.delete(label);
      }
    },
    mark(name: string, at?: number): number {
      const value = at === undefined ? now() : cleanMs(at);
      marks.set(name, value);
      return value;
    },
    elapsedSince(name: string): number | null {
      const start = marks.get(name);
      if (start === undefined) return null;
      return cleanMs(now() - start);
    },
    record,
    start(name: string): () => number {
      const startedAt = now();
      let stopped = false;
      return () => {
        if (stopped) return timings.get(name)?.last ?? 0;
        stopped = true;
        const elapsed = cleanMs(now() - startedAt);
        record(name, elapsed);
        return elapsed;
      };
    },
    snapshot(): PerfSnapshot {
      const renders: Record<string, number> = {};
      for (const [label, value] of counts) renders[label] = value;
      const samples: Record<string, PerfSample> = {};
      const violations: PerfViolation[] = [];
      for (const [name, sample] of timings) {
        samples[name] = { ...sample };
        if (sample.overBudget > 0 && sample.budgetMs !== null) {
          violations.push({
            name,
            count: sample.count,
            overBudget: sample.overBudget,
            max: sample.max,
            budgetMs: sample.budgetMs,
          });
        }
      }
      const markValues: Record<string, number> = {};
      for (const [name, value] of marks) markValues[name] = value;
      return {
        renders,
        timings: samples,
        marks: markValues,
        budgets: { ...PERF_BUDGETS },
        metricBudgets: { ...METRIC_BUDGETS },
        violations,
      };
    },
  };
}

/** Singleton usado pelo app (exposto em `window.__octobasePerf`). */
export const perfProbe: PerfProbe = createPerfProbe();

/** Alias histórico: componentes/smokes antigos importam `renderProbe`. */
export const renderProbe: PerfProbe = perfProbe;

/** Compatível com os testes do probe de re-render do G1. */
export function createRenderProbe(): RenderProbe {
  return createPerfProbe();
}
