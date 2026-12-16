import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        /* Chunks estáveis separados do app: monaco (editor core, ~3,9 MB) e
           react não são invalidados a cada mudança em src/ — cache de arquivo
           e clareza no dist, mesmo servindo de file://. O form por função
           pega os deep paths (monaco-editor/esm/...) que a forma de objeto
           não casa. */
        manualChunks(id: string) {
          /* Tokenizers SQL/XML/HTML são dados pequenos importados pelo boot;
             ficam fora do runtime pesado para não puxar edcore.main.js. */
          if (id.includes('node_modules/monaco-editor/esm/vs/basic-languages/sql/')) {
            return 'monaco-sql';
          }
          if (id.includes('node_modules/monaco-editor/esm/vs/basic-languages/')) {
            return 'monaco-langs';
          }
          if (id.includes('node_modules/monaco-editor')) {
            return 'monaco';
          }
          /* __vitePreload é compartilhado pelo entry e pelos imports dinâmicos;
             se o Rollup o colocar no chunk monaco, o entry o importa estático e
             puxa os 3,3 MB no boot. Isola num chunk mínimo. */
          if (id.includes('preload-helper')) {
            return 'vite-helper';
          }
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
            return 'react';
          }
        },
      },
    },
  },
  /* strictPort evita uma segunda instância subir em 5174 e servir módulos
     antigos enquanto o Electron aponta para 5173. */
  server: {
    /* Host explícito: `localhost` pode resolver só para `::1` e o Electron
       apontar para `127.0.0.1` (ou vice-versa), deixando a janela sem carregar.
       O launch do VS Code usa a mesma URL. */
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
});
