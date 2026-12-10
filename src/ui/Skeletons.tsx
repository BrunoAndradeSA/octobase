/* Skeleton de grade (resultados/detalhe) — extraído do App (plano
   estado-por-aba, Task 5); compartilhado por ObjectDetailView (App) e
   ResultsPanel. */
export function SkeletonGrid() {
  return (
    <div className="sk-grid" aria-hidden="true">
      {Array.from({ length: 6 }).map((_, i) => (
        <div className="sk-grid__row" key={i}>
          {Array.from({ length: 4 }).map((__, j) => (
            <span className="sk" key={j} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EditorSkeleton() {
  return (
    <div className="sk-editor" aria-hidden="true">
      {Array.from({ length: 5 }).map((_, i) => (
        <span className="sk" key={i} />
      ))}
    </div>
  );
}
