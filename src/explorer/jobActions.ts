/* Textos e guarda das ações de job no Explorer (menu de contexto e status bar).
   Puro para ser testável sem React/Electron. */
import type { JobInfo, ObjectRow } from '../app/types';

export type JobActionOp = 'enable' | 'disable' | 'run';

export type JobStatusBadge = {
  tone: 'ok' | 'warn' | 'danger';
  label: string;
  title: string;
};

/** Status visual do job: running (âmbar) vence enabled (verde); senão
 *  desabilitado (vermelho). A cor acompanha dot + chip textual — nunca só cor. */
export function jobStatusBadge(job: JobInfo): JobStatusBadge {
  if (job.running) return { tone: 'warn', label: 'em execução', title: 'em execução' };
  if (job.enabled) return { tone: 'ok', label: 'agendado', title: 'habilitado' };
  return { tone: 'danger', label: 'desabilitado', title: 'desabilitado' };
}

type JobTarget = Pick<ObjectRow, 'owner' | 'name' | 'job'>;

/** Motivo para bloquear "Forçar execução" (job desabilitado); null libera. */
export function jobRunBlockedMessage(o: JobTarget): string | null {
  if (!o.job || o.job.enabled) return null;
  return `O job ${o.owner}.${o.name} está desabilitado — habilite antes de forçar a execução.`;
}

export function jobActionSuccessMessage(
  o: Pick<ObjectRow, 'owner' | 'name'>,
  action: JobActionOp,
): string {
  if (action === 'enable') return `Job ${o.owner}.${o.name} habilitado.`;
  if (action === 'disable') return `Job ${o.owner}.${o.name} desabilitado.`;
  return `Job ${o.owner}.${o.name}: execução imediata forçada.`;
}

export function jobActionErrorMessage(
  o: Pick<ObjectRow, 'owner' | 'name'>,
  action: JobActionOp,
  error: string,
): string {
  const verb = action === 'enable' ? 'habilitar' : action === 'disable' ? 'desabilitar' : 'executar';
  const msg = String(error ?? '').trim() || 'falha desconhecida';
  return `Erro ao ${verb} o job ${o.owner}.${o.name}: ${msg}`;
}
