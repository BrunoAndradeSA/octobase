/* Planos de edição por sessão. O renderer recebe só o id opaco; o main valida
   sessão e plano em cada post. Token expira em commit/rollback, nova execução,
   fechamento da aba ou quando o plano é explicitamente expirado. */

import type { EditPlan } from './editTypes';

export const EDIT_EXPIRED_MESSAGE =
  'Plano de edição expirado — a transação foi encerrada.';

export class EditExpiredError extends Error {
  constructor() {
    super(EDIT_EXPIRED_MESSAGE);
    this.name = 'EditExpiredError';
  }
}

export class EditRegistry {
  private readonly entries = new Map<string, EditPlan>();
  private sequence = 0;

  get size(): number {
    return this.entries.size;
  }

  add(plan: Omit<EditPlan, 'id'>): string {
    const id = `ed-${++this.sequence}`;
    this.entries.set(id, { ...plan, id });
    return id;
  }

  get(id: string, sessionId: string): EditPlan {
    const plan = this.entries.get(String(id ?? ''));
    if (!plan || plan.sessionId !== String(sessionId ?? '')) {
      throw new EditExpiredError();
    }
    return plan;
  }

  expire(id: string): boolean {
    return this.entries.delete(String(id ?? ''));
  }

  expireSession(sessionId: string): number {
    const target = String(sessionId ?? '');
    let removed = 0;
    for (const [id, plan] of this.entries) {
      if (plan.sessionId !== target) continue;
      this.entries.delete(id);
      removed++;
    }
    return removed;
  }

  dropSession(sessionId: string): number {
    return this.expireSession(sessionId);
  }

  clear(): void {
    this.entries.clear();
  }
}
