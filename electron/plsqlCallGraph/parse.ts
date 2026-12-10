/* Parser PL/SQL tolerante para o call graph. Não valida a gramática inteira:
   separa subprogramas top-level de packages/standalone e coleta candidatos a
   chamadas; a resolução final usa ALL_DEPENDENCIES/local members. */

import { tokenize, type Token } from '../viewJoinGraph/tokenize';
import type {
  CallParam,
  ParsedCall,
  ParsedMember,
  ParsedPackage,
  ParsedPlsqlObject,
  ParsedStandalone,
} from './types';

const SKIP_PREV = new Set([
  'PROCEDURE', 'FUNCTION', 'TYPE', 'SUBTYPE', 'CURSOR', 'CONSTANT', 'EXCEPTION',
  'PACKAGE', 'BODY', 'CREATE', 'REPLACE', 'EDITIONABLE', 'NONEDITIONABLE',
  'AUTHID', 'ACCESSIBLE', 'PRAGMA', 'FROM', 'JOIN', 'INTO', 'UPDATE', 'INSERT',
  'DELETE', 'MERGE', 'SET', 'VALUES', 'DEFAULT',
]);

const NON_CALL_WORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'GROUP', 'BY', 'HAVING', 'ORDER', 'UNION', 'ALL',
  'MINUS', 'INTERSECT', 'EXCEPT', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL',
  'OUTER', 'CROSS', 'NATURAL', 'ON', 'USING', 'AND', 'OR', 'NOT', 'NULL', 'IS',
  'IN', 'LIKE', 'BETWEEN', 'EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'BEGIN', 'DECLARE', 'IF', 'ELSIF', 'LOOP', 'WHILE', 'FOR', 'RETURN', 'RAISE',
  'EXCEPTION', 'PRAGMA', 'PROCEDURE', 'FUNCTION', 'PACKAGE', 'BODY', 'TYPE',
  'SUBTYPE', 'CURSOR', 'CONSTANT', 'DEFAULT', 'INTO', 'FROM', 'INSERT',
  'UPDATE', 'DELETE', 'MERGE', 'VALUES', 'SET', 'COMMIT', 'ROLLBACK',
  'SAVEPOINT', 'OPEN', 'CLOSE', 'FETCH', 'BULK', 'COLLECT', 'EXECUTE',
  'IMMEDIATE', 'TRIGGER', 'AFTER', 'BEFORE', 'EACH', 'ROW', 'REFERENCING',
  'NEW', 'OLD', 'PARENT', 'DEFINE', 'USING', 'AS', 'IS', 'CREATE', 'REPLACE',
  'AUTHID', 'ACCESSIBLE', 'EDITIONABLE', 'NONEDITIONABLE', 'NUMBER', 'VARCHAR2',
  'VARCHAR', 'CHAR', 'NCHAR', 'NVARCHAR2', 'CLOB', 'NCLOB', 'BLOB', 'DATE',
  'TIMESTAMP', 'INTERVAL', 'BOOLEAN', 'INTEGER', 'INT', 'PLS_INTEGER',
  'BINARY_INTEGER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE', 'DECIMAL',
  'NUMERIC', 'REAL', 'RAW', 'ROWID', 'UROWID', 'XMLTYPE', 'SYS_REFCURSOR',
  'RECORD', 'VARRAY', 'OBJECT', 'TABLE',
]);

const NO_ARG_END = new Set([
  'END', 'THEN', 'ELSE', 'LOOP', 'EXCEPTION', 'WHEN', 'ELSIF', 'IF', 'RETURN',
]);

function upper(value: string): string {
  return value.toUpperCase();
}

function isWord(token: Token | undefined, value: string): boolean {
  return Boolean(token && token.type === 'word' && !token.quoted && upper(token.value) === value);
}

function isAnyWord(token: Token | undefined, values: ReadonlySet<string>): boolean {
  return Boolean(token && token.type === 'word' && !token.quoted && values.has(upper(token.value)));
}

function formatTokens(tokens: readonly Token[]): string {
  let out = '';
  for (const token of tokens) {
    const raw = token.raw;
    if (!raw) continue;
    if (out === '') out = raw;
    else if (raw === '.' || raw === ',' || raw === ')' || raw === ';') out += raw;
    else if (out.endsWith('(') || out.endsWith('.')) out += raw;
    else out += ` ${raw}`;
  }
  return out.replace(/\s+/g, ' ').replace(/\s+\./g, '.').replace(/\.\s+/g, '.').trim();
}

function consumeParenGroup(tokens: readonly Token[], start: number): number {
  if (tokens[start]?.value !== '(') return start;
  let depth = 0;
  let index = start;
  while (index < tokens.length) {
    if (tokens[index].value === '(') depth += 1;
    else if (tokens[index].value === ')') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
    index += 1;
  }
  return tokens.length;
}

function splitTopLevel(tokens: readonly Token[], separator: string): Token[][] {
  const groups: Token[][] = [];
  let current: Token[] = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.value === '(') depth += 1;
    else if (token.value === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && token.value === separator) {
      groups.push(current);
      current = [];
      continue;
    }
    current.push(token);
  }
  if (current.length > 0 || groups.length === 0) groups.push(current);
  return groups;
}

function parseParams(tokens: readonly Token[]): CallParam[] {
  if (tokens.length === 0) return [];
  return splitTopLevel(tokens, ',').map((group, index) => {
    /* Sintaxe Oracle: nome [IN|OUT|IN OUT [NOCOPY]] tipo. */
    const nameToken = group[0]?.type === 'word' ? group[0] : null;
    const name = nameToken ? nameToken.value : `P${index + 1}`;
    let pos = nameToken ? 1 : 0;
    let mode: string | null = null;
    if (isWord(group[pos], 'IN')) {
      mode = 'IN';
      pos += 1;
      if (isWord(group[pos], 'OUT')) {
        mode = 'IN OUT';
        pos += 1;
      }
    } else if (isWord(group[pos], 'OUT')) {
      mode = 'OUT';
      pos += 1;
    }
    if (mode && isWord(group[pos], 'NOCOPY')) pos += 1;
    let end = group.length;
    for (let i = pos; i < group.length; i += 1) {
      if (group[i].value === ':=' || isWord(group[i], 'DEFAULT')) {
        end = i;
        break;
      }
    }
    const type = formatTokens(group.slice(pos, end)) || '?';
    return { name, type, mode };
  });
}

const RETURN_MODIFIERS = new Set([
  'AUTHID', 'DETERMINISTIC', 'PIPELINED', 'PARALLEL_ENABLE', 'RESULT_CACHE',
  'ACCESSIBLE', 'EDITIONABLE', 'NONEDITIONABLE', 'SHARING',
]);

function parseReturnType(tokens: readonly Token[], start: number): { type: string | null; end: number } {
  let depth = 0;
  let end = start;
  while (end < tokens.length) {
    const token = tokens[end];
    if (token.value === '(') depth += 1;
    else if (token.value === ')') depth = Math.max(0, depth - 1);
    else if (
      depth === 0 &&
      (isWord(token, 'IS') || isWord(token, 'AS') || token.value === ';' ||
        isAnyWord(token, RETURN_MODIFIERS))
    ) {
      break;
    }
    end += 1;
  }
  return { type: formatTokens(tokens.slice(start, end)) || null, end };
}

function skipBlock(tokens: readonly Token[], beginIndex: number): number {
  /* beginIndex aponta para BEGIN. Retorna o índice depois do END externo e do
     `;` opcional. CASE/IF/LOOP aninhados são balanceados. */
  const stack: string[] = ['BEGIN'];
  let index = beginIndex + 1;
  while (index < tokens.length && stack.length > 0) {
    const token = tokens[index];
    if (token.type === 'word' && !token.quoted) {
      const word = upper(token.value);
      if (word === 'BEGIN' || word === 'CASE' || word === 'IF' || word === 'LOOP') {
        stack.push(word);
        index += 1;
        continue;
      }
      if (word === 'END') {
        stack.pop();
        index += 1;
        const next = tokens[index];
        if (next && next.type === 'word' && !next.quoted) {
          const suffix = upper(next.value);
          if (suffix === 'IF' || suffix === 'LOOP' || suffix === 'CASE') index += 1;
        }
        if (stack.length > 0) continue;
        if (tokens[index]?.value === ';') index += 1;
        return index;
      }
    }
    index += 1;
  }
  return tokens.length;
}

/* Localiza o BEGIN do corpo do subprograma, pulando declarações locais e
   subprogramas aninhados (que podem ter BEGIN/END próprios). */
function findBodyBegin(tokens: readonly Token[], start: number): number {
  let depth = 0;
  let index = start;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token.value === '(') depth += 1;
    else if (token.value === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && token.type === 'word' && !token.quoted) {
      const word = upper(token.value);
      if (word === 'BEGIN') return index;
      if (word === 'PROCEDURE' || word === 'FUNCTION') {
        let next = index + 1;
        if (tokens[next]?.type === 'word') next += 1;
        if (tokens[next]?.value === '(') next = consumeParenGroup(tokens, next);
        if (isWord(tokens[next], 'RETURN')) {
          next = parseReturnType(tokens, next + 1).end;
        }
        if (isWord(tokens[next], 'IS') || isWord(tokens[next], 'AS')) {
          const innerBegin = findBodyBegin(tokens, next + 1);
          if (innerBegin < tokens.length) {
            index = skipBlock(tokens, innerBegin);
            continue;
          }
        }
        index = next;
        continue;
      }
    }
    index += 1;
  }
  return tokens.length;
}

function collectCalls(tokens: readonly Token[]): { calls: ParsedCall[]; dynamicSql: boolean } {
  const calls: ParsedCall[] = [];
  const seen = new Set<string>();
  let dynamicSql = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (isWord(token, 'EXECUTE') && isWord(tokens[i + 1], 'IMMEDIATE')) {
      dynamicSql = true;
    }
    if (token.type !== 'word') continue;
    const prev = tokens[i - 1];
    if (prev && prev.value === '.') continue;
    if (prev && prev.type === 'word' && !prev.quoted && SKIP_PREV.has(upper(prev.value))) {
      continue;
    }
    const parts = [token.value];
    let j = i + 1;
    while (tokens[j]?.value === '.' && tokens[j + 1]?.type === 'word') {
      parts.push(tokens[j + 1].value);
      j += 2;
    }
    if (parts.length > 3) {
      i = j - 1;
      continue;
    }
    if (!token.quoted && NON_CALL_WORDS.has(upper(parts[0]))) {
      i = j - 1;
      continue;
    }
    const next = tokens[j];
    const nextWord = next && next.type === 'word' && !next.quoted
      ? upper(next.value)
      : '';
    const isCall = next?.value === '(' || next?.value === ';' || NO_ARG_END.has(nextWord);
    if (!isCall) {
      i = j - 1;
      continue;
    }
    const key = parts.map(upper).join('.');
    if (!seen.has(key)) {
      seen.add(key);
      calls.push({ parts });
    }
    i = j - 1;
  }
  return { calls, dynamicSql };
}

function parsePackageHeader(
  tokens: readonly Token[],
): { body: boolean; start: number } | null {
  let index = 0;
  while (index < tokens.length) {
    if (isWord(tokens[index], 'PACKAGE')) break;
    index += 1;
  }
  if (index >= tokens.length) return null;
  index += 1;
  let body = false;
  if (isWord(tokens[index], 'BODY')) {
    body = true;
    index += 1;
  }
  /* Nome (possivelmente schema.nome): consome palavras pontuadas. */
  if (tokens[index]?.type !== 'word') return null;
  index += 1;
  while (tokens[index]?.value === '.' && tokens[index + 1]?.type === 'word') {
    index += 2;
  }
  let depth = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token.value === '(') depth += 1;
    else if (token.value === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (isWord(token, 'AS') || isWord(token, 'IS'))) {
      return { body, start: index + 1 };
    }
    index += 1;
  }
  return null;
}

function parsePackageSource(
  source: string,
  owner: string,
  name: string,
  isBody: boolean,
): ParsedPackage | null {
  const rawTokens = tokenize(source).filter(token => token.type !== 'comment');
  const header = parsePackageHeader(rawTokens);
  if (!header) return null;
  const tokens = rawTokens;
  const members: ParsedMember[] = [];
  const warnings: string[] = [];
  let initCalls: ParsedCall[] = [];
  let initDynamicSql = false;
  let pos = header.start;
  while (pos < tokens.length) {
    const token = tokens[pos];
    if (token.type === 'word' && !token.quoted) {
      const word = upper(token.value);
      if (word === 'PROCEDURE' || word === 'FUNCTION') {
        const kind = word as 'PROCEDURE' | 'FUNCTION';
        pos += 1;
        const nameToken = tokens[pos];
        if (!nameToken || nameToken.type !== 'word') {
          pos += 1;
          continue;
        }
        const memberName = nameToken.value;
        pos += 1;
        let params: CallParam[] = [];
        if (tokens[pos]?.value === '(') {
          const end = consumeParenGroup(tokens, pos);
          params = parseParams(tokens.slice(pos + 1, end - 1));
          pos = end;
        }
        let returnType: string | null = null;
        if (kind === 'FUNCTION' && isWord(tokens[pos], 'RETURN')) {
          const parsed = parseReturnType(tokens, pos + 1);
          returnType = parsed.type;
          pos = parsed.end;
          /* DETERMINISTIC/AUTHID/PIPELINED... ficam entre o retorno e IS/AS. */
          while (
            pos < tokens.length &&
            !isWord(tokens[pos], 'IS') &&
            !isWord(tokens[pos], 'AS') &&
            tokens[pos].value !== ';'
          ) {
            pos += 1;
          }
        }
        /* AUTHID/ACCESSIBLE BY... podem vir depois dos parâmetros/retorno. */
        while (
          pos < tokens.length &&
          !isWord(tokens[pos], 'IS') &&
          !isWord(tokens[pos], 'AS') &&
          tokens[pos].value !== ';'
        ) {
          pos += 1;
        }
        let calls: ParsedCall[] = [];
        let dynamicSql = false;
        if (isWord(tokens[pos], 'IS') || isWord(tokens[pos], 'AS')) {
          const bodyStart = pos + 1;
          const beginIndex = findBodyBegin(tokens, bodyStart);
          if (beginIndex < tokens.length) {
            const blockEnd = skipBlock(tokens, beginIndex);
            const collected = collectCalls(tokens.slice(bodyStart, blockEnd));
            calls = collected.calls;
            dynamicSql = collected.dynamicSql;
            pos = blockEnd;
          } else {
            pos = beginIndex + 1;
          }
        } else {
          while (pos < tokens.length && tokens[pos].value !== ';') pos += 1;
          pos += 1;
        }
        if (isBody) {
          members.push({
            name: memberName,
            kind,
            visibility: 'PRIVATE',
            params,
            returnType,
            calls,
            dynamicSql,
          });
        } else {
          members.push({
            name: memberName,
            kind,
            visibility: 'PUBLIC',
            params,
            returnType,
            calls: [],
            dynamicSql: false,
          });
        }
        continue;
      }
      if (word === 'BEGIN') {
        const blockEnd = skipBlock(tokens, pos);
        const collected = collectCalls(tokens.slice(pos + 1, blockEnd));
        initCalls = initCalls.concat(collected.calls);
        initDynamicSql = initDynamicSql || collected.dynamicSql;
        pos = blockEnd;
        continue;
      }
      if (word === 'END') break;
    }
    pos += 1;
  }
  if (members.length === 0) {
    warnings.push(`Nenhum subprograma reconhecido em ${owner}.${name}${isBody ? ' (body)' : ''}.`);
  }
  return { owner, name, spec: isBody ? [] : members, body: isBody ? members : [], initCalls, initDynamicSql, warnings };
}

function parseStandaloneSource(
  source: string,
  owner: string,
  name: string,
  type: 'PROCEDURE' | 'FUNCTION',
): ParsedStandalone {
  const tokens = tokenize(source).filter(token => token.type !== 'comment');
  const warnings: string[] = [];
  let pos = 0;
  while (pos < tokens.length && !isWord(tokens[pos], type)) pos += 1;
  if (isWord(tokens[pos], type)) pos += 1;
  if (tokens[pos]?.type === 'word') pos += 1; // nome
  let params: CallParam[] = [];
  if (tokens[pos]?.value === '(') {
    const end = consumeParenGroup(tokens, pos);
    params = parseParams(tokens.slice(pos + 1, end - 1));
    pos = end;
  }
  let returnType: string | null = null;
  if (type === 'FUNCTION' && isWord(tokens[pos], 'RETURN')) {
    const parsed = parseReturnType(tokens, pos + 1);
    returnType = parsed.type;
    pos = parsed.end;
  }
  while (pos < tokens.length && !isWord(tokens[pos], 'IS') && !isWord(tokens[pos], 'AS')) {
    pos += 1;
  }
  let calls: ParsedCall[] = [];
  let dynamicSql = false;
  if (isWord(tokens[pos], 'IS') || isWord(tokens[pos], 'AS')) {
    const bodyStart = pos + 1;
    const beginIndex = findBodyBegin(tokens, bodyStart);
    if (beginIndex < tokens.length) {
      const blockEnd = skipBlock(tokens, beginIndex);
      const collected = collectCalls(tokens.slice(bodyStart, blockEnd));
      calls = collected.calls;
      dynamicSql = collected.dynamicSql;
    } else {
      warnings.push(`Bloco BEGIN não encontrado em ${owner}.${name}.`);
    }
  } else {
    warnings.push(`Corpo de ${owner}.${name} não reconhecido.`);
  }
  return {
    owner,
    member: {
      name,
      kind: type,
      visibility: 'PUBLIC',
      params,
      returnType,
      calls,
      dynamicSql,
    },
    warnings,
  };
}

export function parsePlsqlObject(input: {
  owner: string;
  name: string;
  type: 'PACKAGE' | 'PROCEDURE' | 'FUNCTION';
  source: string;
  bodySource?: string;
}): ParsedPlsqlObject {
  if (input.type === 'PACKAGE') {
    const spec = input.source ? parsePackageSource(input.source, input.owner, input.name, false) : null;
    const body = input.bodySource
      ? parsePackageSource(input.bodySource, input.owner, input.name, true)
      : null;
    if (!spec && !body) {
      return {
        type: 'PACKAGE',
        owner: input.owner,
        name: input.name,
        warnings: [`Package ${input.owner}.${input.name} sem fonte reconhecível.`],
      };
    }
    const packageData: ParsedPackage = {
      owner: input.owner,
      name: input.name,
      spec: spec?.spec ?? [],
      body: body?.body ?? [],
      initCalls: body?.initCalls ?? [],
      initDynamicSql: body?.initDynamicSql ?? false,
      warnings: [...(spec?.warnings ?? []), ...(body?.warnings ?? [])],
    };
    return {
      type: 'PACKAGE',
      owner: input.owner,
      name: input.name,
      package: packageData,
      warnings: packageData.warnings,
    };
  }
  const standalone = parseStandaloneSource(
    input.source,
    input.owner,
    input.name,
    input.type,
  );
  return {
    type: input.type,
    owner: input.owner,
    name: input.name,
    standalone,
    warnings: standalone.warnings,
  };
}
