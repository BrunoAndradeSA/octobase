/* Palavras reservadas (SQL/PL/SQL) viram MAIÚSCULAS quando o usuário termina de
   digitá-las — ao separador: espaço, Enter, vírgula, parêntese, operador…
   Só a palavra recém-digitada é tocada; o texto anterior fica como está (isso não é
   um formatador). Ficam intactos: strings, comentários, identificadores entre aspas,
   binds (`:p_id`), substituição (`&x`), scripts (`@x`) e nomes qualificados
   (`emp.select`).
   O vocabulário está em `RESERVED_WORDS` (src/theme/monaco.ts) — o mesmo que o
   tokenizer realça como palavra-chave, operador textual e tipo. Nomes de funções
   embutidas (`nvl`, `to_char`) não entram: não são reservados. */
import type { Monaco } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { RESERVED_WORDS } from '../theme/monaco';
import { literalAt } from './sqlAliases';

/** Caracteres que compõem palavra/identificador no Oracle. */
const WORD = /[A-Za-z0-9_$#]/;
/** Antes de nome que não é palavra reservada: bind (`:p`), substituição (`&x`),
    script (`@x`) e qualificação (`emp.select` — depois do ponto vem identificador). */
const NOT_SQL = /[:&@.]/;

export type KeywordCase = { dispose(): void };

/** Instala a conversão no editor (o listener morre junto com o editor). */
export function installKeywordCase(monaco: Monaco, ed: editor.IStandaloneCodeEditor): KeywordCase {
  /* Onde o texto digitado foi inserido, segundo o último evento de mudança. O cursor
     não serve de referência: o Enter leva o cursor para a linha seguinte (com a
     indentação que o editor acrescenta). */
  let changes: readonly editor.IModelContentChange[] = [];

  const onContent = ed.onDidChangeModelContent(e => {
    changes = e.isFlush ? [] : e.changes;
  });

  const onType = ed.onDidType(text => {
    const inserted = changes;
    changes = [];
    const model = ed.getModel();
    if (!model || !text) return;
    // Ainda no meio da palavra: só convertemos quando algo a encerra.
    if (WORD.test(text.charAt(text.length - 1))) return;
    // Enter: o separador é a quebra de linha e a palavra fica no fim da linha anterior.
    const isEnter = text === '\n' || text === '\r\n';
    if (!isEnter && text.includes('\n')) return;

    const edits: editor.IIdentifiedSingleEditOperation[] = [];
    for (const change of inserted) {
      // A inserção do que foi digitado vem primeiro; o editor pode completar o texto.
      if (!change.text.startsWith(text)) continue;
      const lineNumber = change.range.startLineNumber;
      const line = model.getLineContent(lineNumber);
      // A linha termina onde a digitação começou (o Enter move o resto para a outra).
      const end = isEnter ? line.length : change.range.startColumn - 1 + text.length - 1;
      let start = end;
      while (start > 0 && WORD.test(line.charAt(start - 1))) start--;
      if (end - start < 2) continue; // A, x… não são reservadas
      if (start > 0 && NOT_SQL.test(line.charAt(start - 1))) continue;
      if (insideQuotedName(line, start)) continue;
      const word = line.slice(start, end);
      const upper = word.toUpperCase();
      if (upper === word || !RESERVED_WORDS.has(upper)) continue;
      if (insideLiteral(model, lineNumber, start)) continue;
      // Só troca a caixa: o comprimento não muda, então o cursor não se move.
      edits.push({ range: new monaco.Range(lineNumber, start + 1, lineNumber, end + 1), text: upper });
    }

    if (edits.length > 0) ed.executeEdits('plsql-keyword-case', edits);
  });

  return {
    dispose() {
      onContent.dispose();
      onType.dispose();
      changes = [];
    },
  };
}

/** A palavra está dentro de string/comentário/aspas? O scanner puro de
    sqlAliases percorre o buffer do início até o offset e reconhece o mesmo
    conjunto do splitter (inclusive q'[...]'); antes, o Monaco tokenizava o
    prefixo do statement a cada palavra reservada, o que dominava o custo de
    digitação em buffers grandes. */
export function insideLiteral(
  model: editor.ITextModel,
  lineNumber: number,
  start: number,
): boolean {
  const offset = model.getOffsetAt({ lineNumber, column: start + 1 });
  return literalAt(model.getValue(), offset);
}

/** Nome entre aspas duplas (`"Select"`): o identificador tem caixa própria, não é
    palavra reservada. O tokenizer marca o miolo como `identifier`, não como aspas,
    então reconhecemos pelo próprio texto da linha. */
function insideQuotedName(line: string, start: number): boolean {
  if (line.charAt(start - 1) === '"') return true;
  let quotes = 0;
  for (let i = 0; i < start; i++) if (line.charAt(i) === '"') quotes++;
  return quotes % 2 === 1;
}
