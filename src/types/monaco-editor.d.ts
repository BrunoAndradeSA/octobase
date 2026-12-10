/* O .d.ts do pacote monaco-editor (0.52) não declara `onDidType`, mas o editor em
   execução (o `ICodeEditor` do VS Code, que chega ao app pelo CDN) expõe o evento —
   é por ele que src/editor/keywordCase.ts converte palavras reservadas para
   maiúsculas ao digitar. */
import 'monaco-editor';

declare module 'monaco-editor' {
  export namespace editor {
    interface ICodeEditor {
      /** Disparado depois da digitação: o texto digitado já está no modelo. */
      readonly onDidType: IEvent<string>;
    }
  }
}

/* Runtime local do editor (src/main.tsx): edcore.main.js exporta a mesma API
   tipada de 'monaco-editor' — sem serviços de linguagem/workers (file://).
   Declaração em arquivo GLOBAL (src/types/monaco-local-runtime.d.ts), porque
   este arquivo é um módulo (tem import no topo) e não declara módulos novos. */
