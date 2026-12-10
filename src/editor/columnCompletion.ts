/* Code Assistant — camada 3: colunas de tables/views depois de
   `alias.`. As decisões locais (ordem, tooltip, gatilho) estão em
   docs/GUIDELINES.md.

   O provider consulta o dicionário uma vez por tabela/sessão (cache no App) e
   reaproveita o parser puro de sqlAliases.ts. O `.` é trigger character; depois
   disso o Monaco filtra pelo prefixo digitado, como no restante do Code
   Assistant. */
import type { Monaco } from '@monaco-editor/react';
import type { editor, languages } from 'monaco-editor';
import { PLSQL_LANG } from '../theme/monaco';
import { oracleIdentifier } from './oracleIdentifier';
import {
  hasQualifierBeforeCaret,
  isMaskedSpan,
  parseStatementAt,
  qualifierBeforeCaret,
  resolveTableRef,
} from './sqlAliases';

export type CompletionColumn = {
  name: string;
  /** Tipo já formatado (ex.: VARCHAR2(60), NUMBER(10,2)). */
  type: string;
  nullable?: boolean;
  comment?: string | null;
};

export type CompletionColumnsLoader = (
  owner: string | undefined,
  table: string,
) => Promise<CompletionColumn[]>;

export type ColumnCompletion = { dispose(): void };
/** Dois editores montados (SQL oculta + Program Window) não devem duplicar. */
export type ColumnCompletionModelGuard = (model: editor.ITextModel) => boolean;
/** Minúsculas no SQL Window (decisão local §7.18); Program Window mantém a caixa. */
export type ColumnCompletionOptions = {
  lowercaseIdentifiers?: boolean;
};

export function installColumnCompletion(
  monaco: Monaco,
  load: CompletionColumnsLoader,
  isModelActive?: ColumnCompletionModelGuard,
  options: ColumnCompletionOptions = {},
): ColumnCompletion {
  const provider = monaco.languages.registerCompletionItemProvider(PLSQL_LANG, {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position, _context, token) {
      if (isModelActive && !isModelActive(model)) return { suggestions: [] };
      /* O Monaco chama TODOS os providers a cada sugestão rápida, não só no
         `.` do triggerCharacter. Sem esta checagem, cada tecla mascarava e
         parseava o statement inteiro (medido como o maior custo de digitação
         em buffers grandes). O parser real continua validando string/comentário
         e o qualificador completo. */
      const lineBefore = model
        .getLineContent(position.lineNumber)
        .slice(0, position.column - 1);
      if (!hasQualifierBeforeCaret(lineBefore)) return { suggestions: [] };
      const offset = model.getOffsetAt(position);
      const statement = parseStatementAt(model.getValue(), offset);
      const localOffset = offset - statement.start;
      const qualifier = qualifierBeforeCaret(statement.text, localOffset);
      if (!qualifier) return { suggestions: [] };
      // `'c.'`, `-- c.` e `q'[c.]'` não são qualificação de coluna.
      if (isMaskedSpan(statement.text, statement.parsed.masked, qualifier.start, localOffset)) {
        return { suggestions: [] };
      }

      const ref = resolveTableRef(statement.parsed, localOffset, qualifier.key);
      if (!ref) return { suggestions: [] };

      let columns: CompletionColumn[];
      try {
        columns = await load(ref.owner, ref.table);
      } catch {
        // Como na consulta de nomes, erro de metadados apenas omite a lista.
        return { suggestions: [] };
      }
      if (token.isCancellationRequested) return { suggestions: [] };

      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(
        position.lineNumber,
        word.startColumn,
        position.lineNumber,
        position.column,
      );
      const target = ref.owner ? `${ref.owner}.${ref.table}` : ref.table;

      const suggestions: languages.CompletionItem[] = [];
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        if (!col.name) continue;
        const meta = [
          col.type || 'COLUMN',
          col.nullable === false ? 'NOT NULL' : col.nullable === true ? 'NULL' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        suggestions.push({
          label: col.name,
          kind: monaco.languages.CompletionItemKind.Field,
          detail: meta,
          documentation: {
            value: [
              `**${target}.${col.name}**`,
              '',
              `\`${meta}\``,
              col.comment ? '' : null,
              col.comment || null,
            ]
              .filter((line): line is string => line !== null)
              .join('\n'),
          },
          filterText: col.name,
          insertText: oracleIdentifier(col.name, {
            lowercase: options.lowercaseIdentifiers === true,
          }),
          range,
          // Ordem ordinal do dicionário (a mesma do Describe), não alfabética.
          sortText: `0${String(i).padStart(5, '0')}`,
        });
      }
      return { suggestions };
    },
  });

  return { dispose: () => provider.dispose() };
}


