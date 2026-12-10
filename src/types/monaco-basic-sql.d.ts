/* O pacote monaco-editor não publica .d.ts para os arquivos de basic-languages —
   só o .js com a configuração do tokenizer. Declaramos aqui o que usamos em
   src/theme/monaco.ts: o tokenizer SQL (base do PL/SQL) e os de xml/html do
   preview de LOB. */
declare module 'monaco-editor/esm/vs/basic-languages/sql/sql.js' {
  import type { languages } from 'monaco-editor';
  /** Configuração da linguagem (comentários, brackets, auto-closing). */
  export const conf: languages.LanguageConfiguration;
  /** Configuração do tokenizer Monarch. */
  export const language: languages.IMonarchLanguage;
}

declare module 'monaco-editor/esm/vs/basic-languages/xml/xml.js' {
  import type { languages } from 'monaco-editor';
  export const conf: languages.LanguageConfiguration;
  export const language: languages.IMonarchLanguage;
}

declare module 'monaco-editor/esm/vs/basic-languages/html/html.js' {
  import type { languages } from 'monaco-editor';
  export const conf: languages.LanguageConfiguration;
  export const language: languages.IMonarchLanguage;
}
