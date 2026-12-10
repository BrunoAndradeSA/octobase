/* Arquivo global (sem import no topo): declara o runtime LOCAL do Monaco usado
   em src/main.tsx. edcore.main.js exporta a mesma API de 'monaco-editor'
   (editor.all + standalone), sem serviços de linguagem built-in — o app não
   usa workers (file:// no Electron) e registra só plsql/json/xml/html. */
declare module 'monaco-editor/esm/vs/editor/edcore.main.js' {
  export * from 'monaco-editor';
}
