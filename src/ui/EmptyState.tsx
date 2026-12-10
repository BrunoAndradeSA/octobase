/* Estado vazio genérico (arte + título + passos) — extraído do App
   (plano estado-por-aba, Task 5) para o ResultsPanel e o App usarem sem
   ciclo de runtime. */
import type { ReactNode } from 'react';

export function EmptyState({
  art,
  title,
  steps,
}: {
  art: ReactNode;
  title: string;
  steps: Array<[string, string]>;
}) {
  return (
    <div className="empty">
      <div className="empty__art" aria-hidden="true">
        {art}
      </div>
      <div>
        <p className="empty__title">{title}</p>
        <ul className="empty__steps">
          {steps.map(([tag, text]) => (
            <li key={tag}>
              <b>{tag}</b>
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
