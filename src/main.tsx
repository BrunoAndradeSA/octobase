import { createRoot } from 'react-dom/client';
import { loader } from '@monaco-editor/react';
/* Monaco LOCAL (edcore.main: editor completo com contribs, SEM serviços de
   linguagem built-in e sem workers) — loader.config recebe a instância antes de
   qualquer <Editor> montar, então o loader nunca injeta o script do CDN. O app
   abre offline e a versão é sempre a do package.json (0.52.x), a mesma do
   tokenizer SQL importado em src/theme/monaco.ts. */
import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main.js';
import './styles/tokens.css';
import './styles/palette-variants.css';
import './styles/app.css';
import './styles/diagram.css';
import App from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';

loader.config({ monaco });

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
