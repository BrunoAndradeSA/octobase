import { createRoot } from 'react-dom/client';
/* O runtime local do Monaco (edcore.main ~3,3 MB) é carregado sob demanda por
   src/editor/monacoLoader.ts: o shell pinta antes e o loader nunca injeta o
   script do CDN. A versão é sempre a do package.json (0.52.x), a mesma do
   tokenizer SQL importado em src/theme/monaco.ts. */
import './styles/tokens.css';
import './styles/palette-variants.css';
import './styles/app.css';
import './styles/diagram.css';
import App from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { perfProbe, renderProbe } from './debug/renderMetrics';

/* Instrumentação contínua (G4): o probe fica disponível também no build de
   produção para smokes/E2E e para diagnóstico de campo. */
perfProbe.mark('boot.start');
(window as any).__octobasePerf = perfProbe;
(window as any).__renderProbe = renderProbe;

/* Monaco 0.52: WordHighlighterContribution descarta o WordHighlighter no
   onDidChangeModel; o Delayer interno é cancelado via dispose() e a promise
   rejeitada com CancellationError ('Canceled') fica sem handler. Cancelamento
   é controle de fluxo esperado — evita poluir o console/DevTools sem mascarar
   outros erros. */
window.addEventListener('unhandledrejection', event => {
  const reason = event.reason as { name?: unknown; message?: unknown } | null;
  if (reason?.name === 'Canceled' && reason?.message === 'Canceled') {
    event.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
