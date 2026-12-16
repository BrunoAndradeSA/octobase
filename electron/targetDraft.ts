/* Conversão do rascunho do diálogo de conexão para TargetInput; usado em
   connections:test. Extraído do main.ts no G1. */
import * as connStore from './connections-store';

/* Draft do diálogo (campos separados) tem prioridade sobre o registro base;
   sem os campos novos, aceita a string única legada. */
export function targetInputFromDraft(draft: any, base: connStore.ConnectionRecord | null): connStore.TargetInput {
  const d = draft ?? {};
  if (typeof d.connectionType === 'string' && d.connectionType) return { ...d };
  if (typeof d.connectString === 'string' && d.connectString.trim()) return { connectString: d.connectString };
  if (base) return connStore.targetInputOf(base);
  return { connectString: '' };
}
