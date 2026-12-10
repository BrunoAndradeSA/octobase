/* Paginação de resultados por cursor (ResultSet): a SQL Window busca a primeira
   página; o scroll do grid busca as próximas. O statement roda uma vez só; o
   driver mantém o cursor aberto na sessão da aba.

   Este módulo não conhece o driver: recebe um `ResultSetLike`, o que permite
   testar o buffer de uma linha e a serialização sem Oracle. */

export const RESULT_PAGE_SIZE = 200;
/** Limite defensivo de qualquer página/lote pedido pelo renderer. */
export const RESULT_PAGE_MAX = 5000;
export const RESULT_CURSOR_EXPIRED =
  'Resultado expirado — execute a consulta novamente.';
export const RESULT_CURSOR_BUSY = 'Resultado já está sendo carregado — aguarde.';

export type ResultSetLike = {
  getRows(count: number): Promise<any[]>;
  close(): Promise<void>;
};

export type ResultPage = {
  rows: any[];
  fetched: number;
  more: boolean;
};

export type CursorEntry = {
  sessionId: string;
  pager: ResultPager;
  /** Metadados do fetch (tipos/Lob) para sanitizar cada página. */
  meta?: any[];
  /** Colunas FK numéricas: normalização por página, não no resultado inteiro. */
  numericFk?: string[];
  /** Orçamento compartilhado de LOBs acionáveis desta execução. */
  lobBudget?: { remaining: number };
  /** Coluna técnica de ROWID injetada/selcionada (nome real no metaData). */
  rowIdAlias?: string | null;
  /** true quando o ROWID foi injetado e deve sair da linha. */
  rowIdRemove?: boolean;
};

/** Normaliza o tamanho de página pedido pelo renderer. */
export function clampPageSize(size: unknown, fallback = RESULT_PAGE_SIZE): number {
  const n = Math.floor(Number(size));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, RESULT_PAGE_MAX);
}

/** Lê uma página do ResultSet. Busca `pageSize + 1` para saber se há mais sem
    um round trip extra; a linha excedente fica no buffer para a próxima. */
export class ResultPager {
  readonly pageSize: number;
  private buffer: any[] = [];
  private done = false;
  private closed = false;
  private exclusive = false;
  /** Serializa nextPage/close no mesmo ResultSet (NJS-017 e linha perdida). */
  private queue: Promise<unknown> = Promise.resolve();
  fetched = 0;

  constructor(
    private readonly resultSet: ResultSetLike,
    pageSize = RESULT_PAGE_SIZE,
  ) {
    this.pageSize = clampPageSize(pageSize);
  }

  async nextPage(size?: number): Promise<ResultPage> {
    return this.enqueue(() => this.readPage(size));
  }

  /** Operação composta (um lote) não pode intercalar com outra página. */
  async runExclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.exclusive) throw new Error(RESULT_CURSOR_BUSY);
    this.exclusive = true;
    try {
      return await work();
    } finally {
      this.exclusive = false;
    }
  }

  async close(): Promise<void> {
    return this.enqueue(async () => {
      if (this.closed) return;
      this.closed = true;
      try {
        await this.resultSet.close();
      } catch {
        /* cursor já caiu (commit/DDL/sessão morta): nada a liberar */
      }
    });
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readPage(size?: number): Promise<ResultPage> {
    if (this.closed) throw new Error(RESULT_CURSOR_EXPIRED);
    const target = clampPageSize(size, this.pageSize);
    const rows = this.buffer.splice(0, target);
    while (rows.length < target && !this.done) {
      /* +1: se o driver devolver menos que o pedido, o resultado acabou. */
      const need = target - rows.length + 1;
      const batch = (await this.resultSet.getRows(need)) ?? [];
      if (!batch.length) {
        this.done = true;
        break;
      }
      rows.push(...batch);
      if (batch.length < need) this.done = true;
    }
    if (rows.length > target) {
      this.buffer.unshift(...rows.slice(target));
      rows.length = target;
    }
    this.fetched += rows.length;
    return { rows, fetched: this.fetched, more: this.buffer.length > 0 || !this.done };
  }
}

/** Cursores abertos por sessão. O renderer só vê o id opaco; a sessão é
    validada em cada leitura para um cursor não vazar entre abas. */
export class ResultCursorRegistry {
  private entries = new Map<string, CursorEntry>();
  private seq = 0;

  get size(): number {
    return this.entries.size;
  }

  add(entry: CursorEntry): string {
    const id = `rs-${++this.seq}`;
    this.entries.set(id, entry);
    return id;
  }

  get(id: string, sessionId: string): CursorEntry {
    const entry = this.entries.get(String(id ?? ''));
    if (!entry || entry.sessionId !== sessionId) throw new Error(RESULT_CURSOR_EXPIRED);
    return entry;
  }

  async close(id: string): Promise<boolean> {
    const entry = this.entries.get(String(id ?? ''));
    if (!entry) return false;
    this.entries.delete(String(id));
    await entry.pager.close();
    return true;
  }

  /** Nova execução na sessão invalida os resultados anteriores. */
  async closeSession(sessionId: string): Promise<number> {
    const ids = [...this.entries.entries()]
      .filter(([, entry]) => entry.sessionId === sessionId)
      .map(([id]) => id);
    await Promise.allSettled(ids.map(id => this.close(id)));
    return ids.length;
  }

  async closeAll(): Promise<number> {
    const ids = [...this.entries.keys()];
    await Promise.allSettled(ids.map(id => this.close(id)));
    return ids.length;
  }
}

/** Itera todas as páginas restantes do pager sem materializar o resultado.
    `mapPage` recebe cada lote cru e devolve as linhas prontas para o consumidor
    (o main usa isso para sanitizar LOBs/FKs/ROWID antes da exportação). */
export async function* iteratePagerRows(
  pager: ResultPager,
  pageSize: number,
  mapPage: (rows: any[]) => any[],
): AsyncGenerator<any> {
  while (true) {
    const page = await pager.nextPage(pageSize);
    for (const row of mapPage(page.rows)) yield row;
    if (!page.more) break;
  }
}
