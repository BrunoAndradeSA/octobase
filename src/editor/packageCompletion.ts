/* Code Assistant — camada 4: membros de package depois de
   `package.`. O provider completa procedures, functions, types, variables,
   constants e exceptions; ao completar uma function/procedure, os parâmetros
   entram com notação nomeada (`param =>`).

   O provider só age quando o qualificador é um package resolvido pelo main.
   A coluna `alias.` continua na camada 3 (columnCompletion.ts); o Monaco pode
   chamar os dois providers no mesmo `.` e cada um devolve [] quando o nome não
   é do seu domínio. O scanner reaproveita o mascaramento de sqlAliases.ts para
   não abrir o popup dentro de string, comentário ou q'[...]'. */
import type { Monaco } from '@monaco-editor/react';
import type { editor, languages } from 'monaco-editor';
import { PLSQL_LANG } from '../theme/monaco';
import { oracleIdentifier } from './oracleIdentifier';
import { hasQualifierBeforeCaret, parseStatementAt, resolveTableRef } from './sqlAliases';

export type PackageMemberKind =
  | 'PROCEDURE'
  | 'FUNCTION'
  | 'TYPE'
  | 'VARIABLE'
  | 'CONSTANT'
  | 'EXCEPTION';

export type CompletionPackageParameter = {
  name: string;
  type: string;
  mode: string;
  position: number;
};

export type CompletionPackageMember = {
  name: string;
  kind: PackageMemberKind;
  signature: string;
  detail?: string;
  parameters: CompletionPackageParameter[];
  returnType?: string;
  overload?: string | null;
};

export type CompletionPackageMembersLoader = (
  owner: string | undefined,
  name: string,
) => Promise<CompletionPackageMember[]>;

export type PackageCompletion = { dispose(): void };

/** Evita que dois editores montados (SQL Window oculta + Program Window)
    registrem o mesmo provider global e dupliquem sugestões. */
export type PackageCompletionModelGuard = (model: editor.ITextModel) => boolean;

export type PackageCompletionOptions = {
  /** SQL Window grava identificadores simples em minúsculas (§7.18); o
      Program Window mantém a caixa do dicionário. */
  lowercaseIdentifiers?: boolean;
};

export type PackageQualifier = {
  owner?: string;
  ownerKey?: string;
  name: string;
  key: string;
  /** Offset do começo do qualificador no buffer. */
  start: number;
};

/* O owner é opcional: `pkg.` e `schema.pkg.` são os dois formatos aceitos.
   O prefixo depois do último ponto é consumido para o Monaco filtrar; nomes
   citados preservam a caixa, nomes simples viram chave maiúscula. */
const QUALIFIER_RE =
  /(?:(?:"((?:[^"]|"")*)"|([A-Za-z_][A-Za-z0-9_$#]*))[ \t]*\.[ \t]*)?(?:"((?:[^"]|"")*)"|([A-Za-z_][A-Za-z0-9_$#]*))[ \t]*\.[ \t]*[A-Za-z0-9_$#]*$/;

export function packageQualifierBeforeCaret(
  masked: string,
  offset: number,
): PackageQualifier | null {
  const at = Math.max(0, Math.min(offset, masked.length));
  const before = masked.slice(0, at);
  const m = QUALIFIER_RE.exec(before);
  if (!m || m.index == null) return null;

  const start = m.index;
  const prev = start > 0 ? before[start - 1] : '';
  // Bind, substituição, script e nomes colados a outro identificador não são
  // qualificação de package. O `"` cobre `"schema"pkg.` (inválido).
  if (prev && /[:&@A-Za-z0-9_$#"]/.test(prev)) return null;

  const ownerQuoted = m[1] !== undefined;
  const ownerName = ownerQuoted ? m[1].replace(/""/g, '"') : m[2];
  const packageQuoted = m[3] !== undefined;
  const packageName = packageQuoted ? m[3].replace(/""/g, '"') : m[4];

  return {
    owner: ownerName || undefined,
    ownerKey: ownerName ? (ownerQuoted ? ownerName : ownerName.toUpperCase()) : undefined,
    name: packageName,
    key: packageQuoted ? packageName : packageName.toUpperCase(),
    start,
  };
}

export function installPackageCompletion(
  monaco: Monaco,
  load: CompletionPackageMembersLoader,
  isModelActive?: PackageCompletionModelGuard,
  options: PackageCompletionOptions = {},
): PackageCompletion {
  const lowercase = options.lowercaseIdentifiers === true;
  const kinds: Record<PackageMemberKind, languages.CompletionItemKind> = {
    PROCEDURE: monaco.languages.CompletionItemKind.Method,
    FUNCTION: monaco.languages.CompletionItemKind.Function,
    TYPE: monaco.languages.CompletionItemKind.Struct,
    VARIABLE: monaco.languages.CompletionItemKind.Variable,
    CONSTANT: monaco.languages.CompletionItemKind.Constant,
    EXCEPTION: monaco.languages.CompletionItemKind.Event,
  };

  const provider = monaco.languages.registerCompletionItemProvider(PLSQL_LANG, {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position, _context, token) {
      if (isModelActive && !isModelActive(model)) return { suggestions: [] };
      /* Como em columnCompletion: os providers rodam a cada sugestão rápida;
         sem um `.` na linha do caret, o parser não tem o que resolver. */
      const lineBefore = model
        .getLineContent(position.lineNumber)
        .slice(0, position.column - 1);
      if (!hasQualifierBeforeCaret(lineBefore)) return { suggestions: [] };
      const offset = model.getOffsetAt(position);
      const statement = parseStatementAt(model.getValue(), offset);
      const localOffset = offset - statement.start;
      const qualifier = packageQualifierBeforeCaret(statement.parsed.masked, localOffset);
      if (!qualifier) return { suggestions: [] };
      /* Se o qualificador é um alias/tabela do statement, o domínio é a camada
         de colunas. Sem isso, um alias chamado `pkg` duplicaria sugestões. */
      if (!qualifier.owner && resolveTableRef(statement.parsed, localOffset, qualifier.key)) {
        return { suggestions: [] };
      }

      let members: CompletionPackageMember[];
      try {
        members = await load(qualifier.ownerKey, qualifier.key);
      } catch {
        // Como nas demais camadas, erro de metadados apenas omite a lista.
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
      const line = model.getLineContent(position.lineNumber);
      const after = line.slice(position.column - 1);
      // Se o usuário já digitou `(`, não inserimos outra chamada completa:
      // o texto existente permanece e o item só substitui o nome.
      const hasParen = /^[ \t]*\(/.test(after);
      const target = qualifier.owner
        ? `${qualifier.owner}.${qualifier.name}`
        : qualifier.name;

      const suggestions: languages.CompletionItem[] = [];
      for (const member of members) {
        if (!member?.name || !member?.signature) continue;
        const kind = kinds[member.kind];
        if (kind === undefined) continue;

        const insert = buildInsertText(member, hasParen, lowercase);
        const item: languages.CompletionItem = {
          label: member.name,
          kind,
          detail: member.kind === 'PROCEDURE' || member.kind === 'FUNCTION'
            ? member.signature
            : member.detail || member.signature,
          documentation: { value: documentationFor(target, member) },
          filterText: member.name,
          insertText: insert.text,
          range,
          sortText: `0${member.name.toLocaleUpperCase()}|${member.overload ?? ''}`,
        };
        if (insert.snippet) {
          item.insertTextRules =
            monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
        }
        suggestions.push(item);
      }
      return { suggestions };
    },
  });

  return { dispose: () => provider.dispose() };
}



function buildInsertText(
  member: CompletionPackageMember,
  hasParen: boolean,
  lowercase: boolean,
): { text: string; snippet: boolean } {
  const name = oracleIdentifier(member.name, { lowercase });
  if (hasParen || !member.parameters.length) {
    return { text: name, snippet: false };
  }

  /* Notação nomeada `param =>`. Os placeholders são os valores,
     então o primeiro Tab já cai depois do `=>`; `$0` fecha a chamada. */
  const params = member.parameters.map((p, i) => {
    const param = escapeSnippet(oracleIdentifier(p.name, { lowercase }));
    return `${param} => \${${i + 1}:}`;
  });
  return { text: `${escapeSnippet(name)}(${params.join(', ')})$0`, snippet: true };
}

function escapeSnippet(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/}/g, '\\}');
}

function documentationFor(target: string, member: CompletionPackageMember): string {
  const lines = [`**${target}.${member.name}**`, '', '```sql', member.signature, '```'];
  if (
    (member.kind === 'PROCEDURE' || member.kind === 'FUNCTION') &&
    member.parameters.length
  ) {
    lines.push('', 'Parâmetros (notação nomeada):');
    for (const p of member.parameters) {
      lines.push(`- \`${p.name} => \` — ${p.mode} ${p.type}`);
    }
  }
  return lines.join('\n');
}
