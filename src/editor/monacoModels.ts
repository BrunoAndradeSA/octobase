/* Descarte dos modelos Monaco que pertencem a uma aba fechada.
   O @monaco-editor/react usa `keepCurrentModel`; sem este descarte, cada
   sessão/unit/objeto visualizado deixaria o texto inteiro em memória até o
   fim do processo. */

type MonacoLike = {
  editor: {
    getModels(): Array<{
      uri?: { path?: string };
      dispose(): void;
    }>;
  };
} | null | undefined;

function belongsToTab(path: string, tabId: string): boolean {
  return (
    path === `session-${tabId}.sql` ||
    path.startsWith(`program-${tabId}-`) ||
    path.startsWith(`source-${tabId}-`) ||
    path.startsWith(`detail-${tabId}-`)
  );
}

export function disposeTabMonacoModels(monaco: MonacoLike, tabId: string): number {
  if (!monaco || !tabId) return 0;
  let disposed = 0;
  for (const model of monaco.editor.getModels()) {
    const path = String(model.uri?.path ?? '');
    if (!belongsToTab(path, tabId)) continue;
    try {
      model.dispose();
      disposed += 1;
    } catch {
      /* modelo já descartado por outro caminho */
    }
  }
  return disposed;
}
