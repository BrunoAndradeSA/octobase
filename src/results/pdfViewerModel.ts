/* Modelo puro da toolbar do viewer de PDF. Sem DOM/PDF.js para poder ser
   testado no Node; o componente PdfPreview consome estas funções. */

export type PdfSearchState = 'idle' | 'pending' | 'not-found' | 'found';

/** Limite de páginas para a impressão rasterizada no renderer. */
export const PDF_PRINT_MAX_PAGES = 200;

export function clampPage(value: number, total: number): number {
  const max = Math.max(1, Math.floor(Number(total) || 0));
  const page = Number.isFinite(value) ? Math.floor(value) : 1;
  return Math.min(max, Math.max(1, page));
}

export function nextPage(current: number, total: number): number {
  return clampPage((Number(current) || 1) + 1, total);
}

export function prevPage(current: number, total: number): number {
  return clampPage((Number(current) || 1) - 1, total);
}

export function zoomPercent(scale: number): number {
  const value = Number.isFinite(scale) ? scale : 1;
  return Math.round(Math.min(10, Math.max(0.1, value)) * 100);
}

export function searchStatusLabel(
  state: PdfSearchState,
  current: number,
  total: number,
): string {
  if (state === 'idle') return '';
  if (state === 'pending') return '…';
  if (state === 'not-found' || total <= 0) return '0 resultados';
  return `${Math.max(1, current)}/${total}`;
}

export function printProgressLabel(done: number, total: number): string {
  const max = Math.max(1, Math.floor(Number(total) || 0));
  const value = Math.min(max, Math.max(0, Math.floor(Number(done) || 0)));
  return `Preparando impressão… ${value}/${max}`;
}

export function passwordMessage(reason: number): string {
  return Number(reason) === 2 ? 'Senha incorreta' : 'PDF protegido por senha';
}
