/* Guarda do atalho global de execução (Ctrl+Enter) — pura para ser testada
   sem DOM. O App deve consultar isto ANTES de chamar run(): com modal aberto,
   foco em campo editável ou auto-repeat, a tecla pertence ao formulário/modal.
   A reentrada (execução já em voo) é decidida em run(), que conhece o estado
   da aba. */
export type RunShortcutGuardInput = {
  repeat?: boolean;
  overlayOpen?: boolean;
  targetTagName?: string | null;
  isContentEditable?: boolean;
};

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function shouldBlockRunShortcut(input: RunShortcutGuardInput): boolean {
  if (input.repeat) return true;
  if (input.overlayOpen) return true;
  if (input.isContentEditable) return true;
  const tag = String(input.targetTagName ?? '').toUpperCase();
  return EDITABLE_TAGS.has(tag);
}
