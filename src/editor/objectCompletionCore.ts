/* Code Assistant — camada 2: texto inserido na camada de objetos.
   Decisão local registrada em docs/GUIDELINES.md.

   Regras:
   - nome de objeto simples entra em minúsculas, sem aspas; nomes citados ou
     reservados preservam caixa/aspas para continuarem apontando para o mesmo
     objeto;
   - TABLE/VIEW completada como referência de tabela implícita (FROM/JOIN/
     UPDATE/vírgula do FROM) recebe alias pelas iniciais dos segmentos;
   - alias nunca repete um alias do statement nem uma palavra reservada.

   Módulo puro (sem Monaco) para ser testável: reutiliza o parser de
   sqlAliases.ts, inclusive o mascaramento de strings/comentários/q-quotes. */
import { oracleName } from './oracleName';
import { parseSql, statementSpanAt } from './sqlAliases';

export type TableRefContext = {
  /** A palavra é uma referência de tabela sem alias explícito. */
  tableRef: boolean;
  /** Aliases já usados no statement atual (normalizados). */
  aliases: string[];
};

export type ObjectInsertOptions = {
  /** Nome simples em minúsculas (SQL Window). Ausente mantém a caixa do dicionário. */
  lowercase?: boolean;
  /** Alias para TABLE/VIEW em referência de tabela implícita. */
  aliasTableRefs?: boolean;
};

/** Nome impossível no dicionário, usado só para descobrir se o offset cai numa
    referência de tabela sem alias. */
const PROBE = '__QC_COMPLETION_PROBE__';

/** Cláusulas que ficam entre o nome da tabela e o alias; inserir o alias antes
    delas quebraria o SQL. Nesses casos o core não opina (sem alias). */
const TABLE_CLAUSE = /^(?:PARTITION|SUBPARTITION|SAMPLE|TABLESAMPLE|PIVOT|UNPIVOT|VERSIONS)\b/i;
const AS_OF = /^AS\s+OF\b/i;

export function tableRefContextAt(text: string, offset: number): TableRefContext {
  const at = Math.max(0, Math.min(offset, text.length));
  /* Parseia só o statement do caret. O provider de objetos roda a cada
     completion (>= 3 letras); parsear o buffer inteiro aqui era o custo que
     aparecia ao digitar em scripts grandes. */
  const { start, end } = statementSpanAt(text, at);
  const statement = `${text.slice(start, at)}${PROBE}${text.slice(at, end)}`;
  const parsed = parseSql(statement);
  const localAt = at - start;
  const ref = parsed.refs.find(r => r.at === localAt);
  if (!ref || !ref.implicit) return { tableRef: false, aliases: [] };
  // O alias precisa vir depois de PARTITION/PIVOT/...; sem um ponto de inserção
  // correto, é melhor devolver só o nome do que gerar SQL inválido.
  if (tableClauseAfter(parsed.masked, ref.at)) return { tableRef: false, aliases: [] };

  const aliases = parsed.refs.filter(r => r !== ref).map(r => r.alias);
  return { tableRef: true, aliases };
}

export function objectInsertText(
  name: string,
  type: string,
  context: TableRefContext,
  reserved: ReadonlySet<string>,
  options: ObjectInsertOptions = {},
): string {
  const object = oracleName(name, reserved, options.lowercase === true);
  if (
    options.aliasTableRefs === true &&
    (type === 'TABLE' || type === 'VIEW') &&
    context.tableRef
  ) {
    return `${object} ${tableAlias(name, context.aliases, reserved)}`;
  }
  return object;
}

export function tableAlias(
  name: string,
  existing: readonly string[],
  reserved: ReadonlySet<string>,
): string {
  const parts = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let base = parts.map(part => part[0]).join('').toLowerCase();
  // Nome só com dígitos: as "iniciais" não formam um alias válido; usa o nome.
  if (!/[a-z]/.test(base)) base = name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  if (!base) base = 't';
  if (!/^[a-z]/.test(base)) base = `t${base}`;

  const used = new Set(existing.map(alias => alias.toUpperCase()));
  let alias = base;
  for (let n = 2; reserved.has(alias.toUpperCase()) || used.has(alias.toUpperCase()); n++) {
    alias = `${base}${n}`;
  }
  return alias;
}

/** Olha o primeiro token depois do nome da tabela (e de um eventual owner) para
    saber se há PARTITION/SAMPLE/PIVOT/VERSIONS/AS OF antes de um alias. */
function tableClauseAfter(masked: string, start: number): boolean {
  let i = skipIdentifier(masked, start);
  i = skipSpaces(masked, i);
  if (masked[i] === '.') {
    i = skipSpaces(masked, skipIdentifier(masked, i + 1));
  }
  i = skipSpaces(masked, i);
  const rest = masked.slice(i);
  return TABLE_CLAUSE.test(rest) || AS_OF.test(rest);
}

function skipIdentifier(text: string, start: number): number {
  let i = start;
  if (text[i] === '"') {
    i++;
    while (i < text.length) {
      if (text[i] === '"') {
        if (text[i + 1] === '"') {
          i += 2;
          continue;
        }
        return i + 1;
      }
      i++;
    }
    return i;
  }
  while (i < text.length && /[A-Za-z0-9_$#]/.test(text[i])) i++;
  return i;
}

function skipSpaces(text: string, start: number): number {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}
