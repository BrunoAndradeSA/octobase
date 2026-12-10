/* Code Assistant — camada 2: nomes de objetos do schema atual.
   A lista usa `all_objects` do owner corrente mais sinônimos públicos/do owner
   e só abre depois de 3 caracteres. O recorte é TABLE, VIEW, PACKAGE,
   PROCEDURE e FUNCTION. O ícone é o `CompletionItemKind` nativo do Monaco;
   cada tipo recebe um kind distinto e o widget mostra o tipo também em texto
   (`detail`).
   Tab aceita a sugestão porque o editor usa `tabCompletion: 'on'` e, mesmo sem
   o widget aberto, tenta a melhor sugestão para a palavra sob o cursor. */
import type { Monaco } from '@monaco-editor/react';
import type { editor, languages } from 'monaco-editor';
import { PLSQL_LANG, RESERVED_WORDS } from '../theme/monaco';
import { insideLiteral } from './keywordCase';
import {
  objectInsertText,
  tableRefContextAt,
  type TableRefContext,
} from './objectCompletionCore';

export type CompletionObject = { name: string; type: string };
export type ObjectCompletion = { dispose(): void };
export type CompletionObjectsLoader = () => Promise<CompletionObject[]>;
/** Dois editores montados (SQL oculta + Program Window) não devem duplicar. */
export type ObjectCompletionModelGuard = (model: editor.ITextModel) => boolean;
/** Comportamento novo restrito ao SQL Window (decisão local §7.18); o Program
    Window mantém caixa do dicionário e não ganha alias automático. */
export type ObjectCompletionOptions = {
  lowercaseObjects?: boolean;
  aliasTableRefs?: boolean;
};

/** a consulta de nomes: a lista só aparece depois de 3 caracteres digitados. */
const MIN_PREFIX = 3;

/** Objeto após `alias.`/`schema.`/bind/script não é um nome de objeto livre. */
const QUALIFIED = /[.:@]\s*$/;

export function installObjectCompletion(
  monaco: Monaco,
  load: CompletionObjectsLoader,
  isModelActive?: ObjectCompletionModelGuard,
  options: ObjectCompletionOptions = {},
): ObjectCompletion {
  /* Kinds distintos sempre que possível: o Monaco não tem ícone de tabela/
     visão, então usamos a família de símbolos que melhor representa cada tipo. */
  const kinds: Record<string, languages.CompletionItemKind> = {
    TABLE: monaco.languages.CompletionItemKind.Struct,
    VIEW: monaco.languages.CompletionItemKind.Interface,
    PACKAGE: monaco.languages.CompletionItemKind.Module,
    PROCEDURE: monaco.languages.CompletionItemKind.Method,
    FUNCTION: monaco.languages.CompletionItemKind.Function,
  };
  const labels: Record<string, string> = {
    TABLE: 'Tabela',
    VIEW: 'Visão',
    PACKAGE: 'Package',
    PROCEDURE: 'Procedure',
    FUNCTION: 'Function',
  };

  const provider = monaco.languages.registerCompletionItemProvider(PLSQL_LANG, {
    async provideCompletionItems(model, position, _context, token) {
      if (isModelActive && !isModelActive(model)) return { suggestions: [] };
      const word = model.getWordUntilPosition(position);
      if (word.word.length < MIN_PREFIX) return { suggestions: [] };

      const before = model
        .getLineContent(position.lineNumber)
        .slice(0, word.startColumn - 1);
      if (QUALIFIED.test(before)) return { suggestions: [] };
      // Strings, comentários e nomes entre aspas não são nomes de objeto livres;
      // também impede o Tab de completar dentro deles quando o widget está fechado.
      if (insideLiteral(model, position.lineNumber, word.startColumn - 1)) {
        return { suggestions: [] };
      }

      const prefix = word.word.toLowerCase();
      const range = new monaco.Range(
        position.lineNumber,
        word.startColumn,
        position.lineNumber,
        position.column,
      );

      let objects: CompletionObject[];
      try {
        objects = await load();
      } catch {
        // a consulta de nomes: erro na consulta apenas omite a lista, sem aviso.
        return { suggestions: [] };
      }
      if (token.isCancellationRequested) return { suggestions: [] };

      /* Filtra pelo prefixo antes de qualquer parse do statement: a maioria das
         teclas não casa objeto nenhum, e `tableRefContextAt` mascara/parseia o
         statement inteiro. Só TABLE/VIEW usam o contexto de alias. */
      const candidates = objects.filter(
        obj => obj.name.toLowerCase().startsWith(prefix) && kinds[obj.type] !== undefined,
      );
      if (!candidates.length) return { suggestions: [] };
      const context: TableRefContext =
        options.aliasTableRefs === true &&
        candidates.some(obj => obj.type === 'TABLE' || obj.type === 'VIEW')
          ? tableRefContextAt(
              model.getValue(),
              model.getOffsetAt({
                lineNumber: position.lineNumber,
                column: word.startColumn,
              }),
            )
          : { tableRef: false, aliases: [] };

      const suggestions: languages.CompletionItem[] = [];
      for (const obj of candidates) {
        const kind = kinds[obj.type];
        suggestions.push({
          label: obj.name,
          kind,
          detail: labels[obj.type],
          filterText: obj.name,
          insertText: objectInsertText(obj.name, obj.type, context, RESERVED_WORDS, {
            lowercase: options.lowercaseObjects === true,
            aliasTableRefs: options.aliasTableRefs === true,
          }),
          range,
          sortText: obj.name,
        });
      }
      return { suggestions };
    },
  });

  return { dispose: () => provider.dispose() };
}
