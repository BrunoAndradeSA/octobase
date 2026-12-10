/* Instância do Monaco (singleton por página) — movido de App.tsx (plano
   estado-por-aba, Task 6): App, SourceView, ProgramEditor e SqlWorkspace
   compartilham a mesma referência para ler/escrever a instância. */
import type { OnMount } from '@monaco-editor/react';

export const monacoRuntime: { current: Parameters<OnMount>[1] | null } = { current: null };
