/* Pilha de overlays montados (Modal). Evita document.querySelector('.overlay')
   nos handlers globais de teclado: o hot path só consulta esta lista em memória. */
const stack: HTMLElement[] = [];

export function pushOverlay(element: HTMLElement | null): () => void {
  if (!element) return () => {};
  stack.push(element);
  return () => {
    const index = stack.lastIndexOf(element);
    if (index >= 0) stack.splice(index, 1);
  };
}

export function hasOpenOverlay(): boolean {
  return stack.length > 0;
}

export function topOverlay(): HTMLElement | null {
  return stack.length ? stack[stack.length - 1] : null;
}
