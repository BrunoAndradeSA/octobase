/* Parser tolerante da definição de uma view: extrai fontes do FROM, joins
   explícitos (ANSI/NATURAL/USING/APPLY) e joins implícitos do WHERE. Não
   valida a gramática inteira nem executa SQL: cláusulas que não interessam ao
   grafo são puladas; o que não é entendido vira warning. */

import { tokenize, type Token } from './tokenize';
import type {
  JoinType,
  ParsedJoinEdge,
  ParsedJoinGraph,
  ParsedJoinNode,
} from './types';

const JOIN_WORDS = new Set([
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'CROSS',
  'NATURAL',
  'OUTER',
]);

const CONDITION_STOP = new Set([
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'CROSS',
  'NATURAL',
  'OUTER',
  'ON',
  'USING',
  'WHERE',
  'GROUP',
  'HAVING',
  'ORDER',
  'CONNECT',
  'START',
  'MODEL',
  'MATCH_RECOGNIZE',
  'FETCH',
  'OFFSET',
  'UNION',
  'MINUS',
  'INTERSECT',
  'EXCEPT',
  'FOR',
  'PIVOT',
  'UNPIVOT',
  'SEARCH',
  'CYCLE',
]);

const ALIAS_STOP = new Set([
  ...CONDITION_STOP,
  'AS',
  'AND',
  'OR',
  'NOT',
  'BY',
  'ASC',
  'DESC',
  'NULLS',
  'SET',
  'RETURNING',
  'LOG',
  'ERRORS',
  'PARTITION',
  'SAMPLE',
  'SUBPARTITION',
  'WITH',
  'READ',
  'CHECK',
  'OPTION',
]);

const NON_PART_WORDS = new Set([
  'AND',
  'OR',
  'NOT',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'IS',
  'NULL',
  'IN',
  'LIKE',
  'BETWEEN',
  'EXISTS',
]);

const COMPARISON = new Set(['=', '<>', '!=', '<', '>', '<=', '>=']);

const MAX_DEPTH = 64;

type Scope = {
  aliases: Map<string, string>;
  parent: Scope | null;
};

type RefPart = {
  table: string;
  column: string;
};

type Comparison = {
  left: RefPart;
  right: RefPart;
  text: string;
  outer: boolean;
  /** Lado que carrega o `(+)` do Oracle (null em join normal). */
  outerSide: 'left' | 'right' | null;
};

type JoinResult = { current: ParsedJoinNode };

function upper(value: string): string {
  return value.toUpperCase();
}

function isWord(token: Token, word: string): boolean {
  return token.type === 'word' && !token.quoted && upper(token.value) === word;
}

function isAnyWord(token: Token, words: ReadonlySet<string>): boolean {
  return token.type === 'word' && !token.quoted && words.has(upper(token.value));
}

function formatTokens(tokens: readonly Token[]): string {
  let out = '';
  for (const token of tokens) {
    const raw = token.raw;
    if (raw === '') continue;
    if (out === '') {
      out = raw;
      continue;
    }
    const prev = out[out.length - 1];
    if (raw === '.' || raw === ',' || raw === ')' || raw === ';') {
      out += raw;
    } else if (prev === '(' || prev === '.') {
      out += raw;
    } else {
      out += ` ${raw}`;
    }
  }
  return out
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+\./g, '.')
    .replace(/\.\s+/g, '.')
    .replace(/\s*\(\+\s*\)/g, '(+)')
    .trim();
}

function readPartsBackward(
  tokens: readonly Token[],
  index: number,
): { parts: string[]; start: number; outer: boolean } | null {
  let j = index;
  let outer = false;
  if (j >= 0 && tokens[j].value === '(+)') {
    outer = true;
    j -= 1;
  }
  const parts: string[] = [];
  let start = j;
  while (j >= 0 && parts.length < 3) {
    const token = tokens[j];
    if (token.type !== 'word' || isAnyWord(token, NON_PART_WORDS)) break;
    parts.unshift(token.value);
    start = j;
    j -= 1;
    if (j >= 0 && tokens[j].value === '.') {
      j -= 1;
      continue;
    }
    break;
  }
  if (parts.length < 2) return null;
  return { parts, start, outer };
}

function readPartsForward(
  tokens: readonly Token[],
  index: number,
): { parts: string[]; end: number; outer: boolean } | null {
  let j = index;
  const parts: string[] = [];
  let end = index - 1;
  while (j < tokens.length && parts.length < 3) {
    const token = tokens[j];
    if (token.type !== 'word' || isAnyWord(token, NON_PART_WORDS)) break;
    parts.push(token.value);
    end = j;
    j += 1;
    if (j < tokens.length && tokens[j].value === '.') {
      j += 1;
      continue;
    }
    break;
  }
  if (parts.length < 2) return null;
  let outer = false;
  if (j < tokens.length && tokens[j].value === '(+)') {
    outer = true;
    end = j;
  }
  return { parts, end, outer };
}

function partOf(parts: readonly string[]): RefPart {
  return {
    table: parts[parts.length - 2],
    column: parts[parts.length - 1],
  };
}

function isSubqueryStart(tokens: readonly Token[], index: number): boolean {
  const token = tokens[index];
  const next = tokens[index + 1];
  return token?.value === '(' && next !== undefined &&
    (isWord(next, 'SELECT') || isWord(next, 'WITH'));
}

function skipSubquery(tokens: readonly Token[], index: number): number {
  let depth = 0;
  let j = index;
  while (j < tokens.length) {
    if (tokens[j].value === '(') depth += 1;
    else if (tokens[j].value === ')') {
      depth -= 1;
      if (depth === 0) return j + 1;
    }
    j += 1;
  }
  return tokens.length;
}

function hasTopLevelOr(tokens: readonly Token[]): boolean {
  let depth = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (isSubqueryStart(tokens, i)) {
      i = skipSubquery(tokens, i) - 1;
      continue;
    }
    const token = tokens[i];
    if (token.value === '(') depth += 1;
    else if (token.value === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && isWord(token, 'OR')) return true;
  }
  return false;
}

function extractComparisons(tokens: readonly Token[]): Comparison[] {
  const out: Comparison[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    if (isSubqueryStart(tokens, i)) {
      i = skipSubquery(tokens, i) - 1;
      continue;
    }
    const token = tokens[i];
    if (token.type !== 'op' || !COMPARISON.has(token.value)) continue;
    const left = readPartsBackward(tokens, i - 1);
    const right = readPartsForward(tokens, i + 1);
    if (!left || !right) continue;
    const text = formatTokens(tokens.slice(left.start, right.end + 1));
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push({
      left: partOf(left.parts),
      right: partOf(right.parts),
      text,
      outer: left.outer || right.outer,
      outerSide: left.outer ? 'left' : right.outer ? 'right' : null,
    });
  }
  return out;
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  private nodes: ParsedJoinNode[] = [];
  private edges: ParsedJoinEdge[] = [];
  private warnings: string[] = [];
  private order = 0;
  private edgeSeq = 0;
  private cteNodes = new Map<string, string>();
  private cteUsed = new Set<string>();
  private baseNodes = new Map<string, string>();
  private edgeByKey = new Map<string, ParsedJoinEdge>();
  private warned = new Set<string>();
  private depth = 0;

  constructor(sql: string) {
    this.tokens = tokenize(sql).filter(token => token.type !== 'comment');
  }

  parse(): ParsedJoinGraph {
    try {
      this.skipLeadingDdl();
      this.parseQueryExpression();
    } catch (error: any) {
      this.warnings.push(
        `Parser interrompido: ${String(error?.message ?? error)}`,
      );
    }
    return { nodes: this.nodes, edges: this.edges, warnings: this.warnings };
  }

  private peek(offset = 0): Token | null {
    return this.tokens[this.pos + offset] ?? null;
  }

  private next(): Token | null {
    return this.tokens[this.pos++] ?? null;
  }

  private atWord(word: string): boolean {
    const token = this.peek();
    return token !== null && isWord(token, word);
  }

  private consumeWord(word: string): boolean {
    if (!this.atWord(word)) return false;
    this.pos += 1;
    return true;
  }

  private atPunct(value: string): boolean {
    const token = this.peek();
    return token !== null && token.type === 'punct' && token.value === value;
  }

  private consumePunct(value: string): boolean {
    if (!this.atPunct(value)) return false;
    this.pos += 1;
    return true;
  }

  private skipLeadingDdl(): void {
    const first = this.peek();
    if (!first || !isWord(first, 'CREATE')) return;
    let sawView = false;
    let depth = 0;
    for (let i = this.pos; i < this.tokens.length; i += 1) {
      const token = this.tokens[i];
      if (token.value === '(') depth += 1;
      else if (token.value === ')') depth -= 1;
      else if (depth === 0 && isWord(token, 'VIEW')) sawView = true;
      else if (depth === 0 && sawView && isWord(token, 'AS')) {
        this.pos = i + 1;
        return;
      }
    }
    for (let i = this.pos; i < this.tokens.length; i += 1) {
      if (isWord(this.tokens[i], 'SELECT')) {
        this.pos = i;
        return;
      }
    }
  }

  private enter(): void {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) {
      throw new Error(`profundidade máxima de ${MAX_DEPTH} excedida`);
    }
  }

  private leave(): void {
    this.depth -= 1;
  }

  private parseQueryExpression(parentScope: Scope | null = null): void {
    this.enter();
    try {
      this.parseWithClause();
      const before = this.pos;
      this.parseStatement(parentScope);
      if (this.pos === before) return;
      while (
        this.atWord('UNION') ||
        this.atWord('MINUS') ||
        this.atWord('INTERSECT') ||
        this.atWord('EXCEPT')
      ) {
        this.next();
        this.consumeWord('ALL');
        this.parseStatement(parentScope);
      }
    } finally {
      this.leave();
    }
  }

  private parseWithClause(): void {
    if (!this.atWord('WITH')) return;
    this.next();
    while (this.peek()) {
      if (this.atWord('FUNCTION') || this.atWord('PROCEDURE')) {
        this.skipWithFunction();
        if (this.consumePunct(',') || this.consumePunct(';')) {
          if (!this.peek() || this.atWord('SELECT')) return;
          continue;
        }
        return;
      }
      const nameToken = this.peek();
      if (!nameToken || nameToken.type !== 'word') {
        this.warnings.push('WITH sem nome de CTE reconhecido.');
        return;
      }
      this.next();
      const name = nameToken.value;
      if (this.atPunct('(')) this.consumeParenGroup();
      if (!this.consumeWord('AS')) {
        this.warnings.push(`CTE ${name}: AS não encontrado.`);
        return;
      }
      if (!this.consumePunct('(')) {
        this.warnings.push(`CTE ${name}: corpo entre parênteses não encontrado.`);
        return;
      }
      const cte = this.addNode({
        name,
        owner: null,
        alias: null,
        kind: 'CTE',
        label: name,
      });
      this.cteNodes.set(upper(name), cte.key);
      this.parseQueryExpression(null);
      if (!this.consumePunct(')')) {
        this.warnings.push(`CTE ${name}: parêntese de fechamento não encontrado.`);
        return;
      }
      if (!this.consumePunct(',')) return;
    }
  }

  private skipWithFunction(): void {
    /* Pula nome/parâmetros/retorno e o bloco PL/SQL inteiro. O bloco é
       delimitado por BEGIN/END, com CASE/IF/LOOP aninhados; um SELECT ... INTO
       dentro do corpo NÃO encerra a função. Se o bloco não for reconhecido,
       emite warning (o modelo pode cair no fallback). */
    this.consumeWord('FUNCTION') || this.consumeWord('PROCEDURE');
    if (this.peek()?.type === 'word') this.next();
    if (this.atPunct('(')) this.consumeParenGroup();
    while (
      this.peek() &&
      !this.atWord('IS') &&
      !this.atWord('AS') &&
      !this.atWord('BEGIN')
    ) {
      if (this.atWord('SELECT')) {
        this.warnings.push('WITH FUNCTION: corpo da função não reconhecido.');
        return;
      }
      this.next();
    }
    if (this.atWord('IS') || this.atWord('AS')) this.next();

    /* Declarações locais antes do BEGIN. */
    while (this.peek() && !this.atWord('BEGIN')) {
      if (this.atWord('SELECT')) {
        this.warnings.push('WITH FUNCTION: corpo da função não reconhecido.');
        return;
      }
      if (this.atPunct('(')) {
        this.consumeParenGroup();
        continue;
      }
      this.next();
    }
    if (!this.atWord('BEGIN')) {
      this.warnings.push('WITH FUNCTION: bloco PL/SQL não reconhecido.');
      return;
    }
    this.next();

    const stack: string[] = ['BEGIN'];
    while (this.peek() && stack.length > 0) {
      const token = this.peek() as Token;
      if (token.type === 'word' && !token.quoted) {
        const word = upper(token.value);
        if (word === 'BEGIN') {
          stack.push('BEGIN');
          this.next();
          continue;
        }
        if (word === 'CASE') {
          stack.push('CASE');
          this.next();
          continue;
        }
        if (word === 'IF') {
          stack.push('IF');
          this.next();
          continue;
        }
        if (word === 'LOOP') {
          stack.push('LOOP');
          this.next();
          continue;
        }
        if (word === 'END') {
          this.next();
          stack.pop();
          const next = this.peek();
          if (next && next.type === 'word' && !next.quoted) {
            const suffix = upper(next.value);
            if (suffix === 'IF' || suffix === 'LOOP' || suffix === 'CASE') {
              this.next();
            }
          }
          if (stack.length === 0) {
            this.consumePunct(';');
            return;
          }
          continue;
        }
      }
      if (token.value === '(') {
        this.consumeParenGroup();
        continue;
      }
      this.next();
    }
    this.warnings.push(
      'WITH FUNCTION: bloco PL/SQL não reconhecido; joins podem ter sido omitidos.',
    );
  }

  private parseStatement(parentScope: Scope | null): void {
    if (this.atPunct('(')) {
      this.next();
      this.parseQueryExpression(parentScope);
      this.consumePunct(')');
      return;
    }
    if (this.atWord('SELECT')) {
      this.parseSelect(parentScope);
      return;
    }
  }

  private parseSelect(parentScope: Scope | null = null): void {
    this.consumeWord('SELECT');
    this.consumeWord('DISTINCT') || this.consumeWord('UNIQUE') || this.consumeWord('ALL');
    let depth = 0;
    let foundFrom = false;
    let sawScalar = false;
    while (this.peek()) {
      const token = this.peek() as Token;
      if (token.value === '(') {
        const next = this.peek(1);
        if (next && (isWord(next, 'SELECT') || isWord(next, 'WITH'))) {
          sawScalar = true;
        }
        depth += 1;
      } else if (token.value === ')') {
        if (depth === 0) return;
        depth -= 1;
      } else if (depth === 0 && isWord(token, 'FROM')) {
        foundFrom = true;
        break;
      }
      this.next();
    }
    if (sawScalar) {
      this.warnOnce(
        'scalar-subquery',
        'Subqueries escalares/EXISTS não são exibidas no Modelo de joins.',
      );
    }
    if (!foundFrom) return;
    this.next();
    const scope: Scope = { aliases: new Map(), parent: parentScope };
    this.parseFromClause(scope, false);
    if (this.consumeWord('WHERE')) {
      this.parseWhere(scope);
    }
    this.skipRemainder();
  }

  private warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warnings.push(message);
  }

  private skipRemainder(): void {
    let depth = 0;
    while (this.peek()) {
      const token = this.peek() as Token;
      if (token.value === '(') depth += 1;
      else if (token.value === ')') {
        if (depth === 0) return;
        depth -= 1;
      } else if (depth === 0 && token.value === ';') {
        return;
      } else if (depth === 0 && token.type === 'word' && !token.quoted) {
        const word = upper(token.value);
        if (word === 'UNION' || word === 'MINUS' || word === 'INTERSECT' || word === 'EXCEPT') {
          return;
        }
        if (word === 'CONNECT' || word === 'START') {
          this.warnOnce(
            'connect-by',
            'Consulta hierárquica (CONNECT BY/START WITH) não vira aresta de join.',
          );
        } else if (word === 'MODEL') {
          this.warnOnce('model', 'Cláusula MODEL não representada no Modelo de joins.');
        } else if (word === 'MATCH_RECOGNIZE') {
          this.warnOnce(
            'match-recognize',
            'Cláusula MATCH_RECOGNIZE não representada no Modelo de joins.',
          );
        }
      }
      this.next();
    }
  }

  private parseFromClause(scope: Scope, stopAtParen: boolean): ParsedJoinNode | null {
    if (stopAtParen && this.atPunct(')')) return null;
    let prev = this.parseTableRef(scope);
    while (this.peek()) {
      if (this.atPunct(',')) {
        this.next();
        const current = this.parseTableRef(scope);
        if (prev && current) {
          if (prev.key !== current.key) {
            this.addEdge(prev.key, current.key, 'CROSS', null, true, false);
          }
          prev = current;
        }
        continue;
      }
      if (this.isJoinStart()) {
        const result = this.parseJoin(scope, prev);
        if (!result) break;
        prev = result.current;
        continue;
      }
      break;
    }
    return prev;
  }

  private isJoinStart(): boolean {
    const token = this.peek();
    if (!token || token.type !== 'word' || token.quoted) return false;
    return JOIN_WORDS.has(upper(token.value));
  }

  private parseJoin(scope: Scope, prev: ParsedJoinNode | null): JoinResult | null {
    const natural = this.consumeWord('NATURAL');
    let type: JoinType = 'INNER';
    if (this.consumeWord('INNER')) type = 'INNER';
    else if (this.consumeWord('LEFT')) {
      this.consumeWord('OUTER');
      type = 'LEFT';
    } else if (this.consumeWord('RIGHT')) {
      this.consumeWord('OUTER');
      type = 'RIGHT';
    } else if (this.consumeWord('FULL')) {
      this.consumeWord('OUTER');
      type = 'FULL';
    }

    if (this.consumeWord('CROSS')) {
      if (this.consumeWord('APPLY')) {
        const current = this.parseTableRef(scope);
        if (!prev || !current) return null;
        this.addEdge(prev.key, current.key, 'CROSS', null, false, false);
        return { current };
      }
      type = 'CROSS';
    } else if (this.consumeWord('OUTER')) {
      if (this.consumeWord('APPLY')) {
        const current = this.parseTableRef(scope);
        if (!prev || !current) return null;
        this.addEdge(prev.key, current.key, 'LEFT', null, false, false);
        return { current };
      }
      this.warnings.push('OUTER sem APPLY em JOIN ignorado.');
    }

    if (!this.consumeWord('JOIN')) {
      this.warnings.push('Palavra de JOIN sem JOIN reconhecido.');
      return null;
    }
    const current = this.parseTableRef(scope);
    if (!current) return null;
    if (natural) {
      if (prev) this.addEdge(prev.key, current.key, 'NATURAL', 'NATURAL', false, false);
      return { current };
    }
    if (this.consumeWord('USING')) {
      const cols = this.parseUsingColumns();
      if (prev) {
        this.addEdge(prev.key, current.key, 'USING', `USING (${cols.join(', ')})`, false, false);
      }
      return { current };
    }
    if (this.consumeWord('ON')) {
      const conditionTokens = this.captureCondition();
      if (prev) {
        this.addConditionEdges(scope, prev, current, type, conditionTokens);
      }
      return { current };
    }
    if (prev) this.addEdge(prev.key, current.key, 'CROSS', null, false, false);
    this.warnings.push('JOIN sem ON/USING tratado como CROSS JOIN.');
    return { current };
  }

  private parseUsingColumns(): string[] {
    const cols: string[] = [];
    if (!this.consumePunct('(')) return cols;
    while (this.peek() && !this.atPunct(')')) {
      const token = this.next();
      if (token && token.type === 'word') cols.push(token.value);
      this.consumePunct(',');
    }
    this.consumePunct(')');
    return cols;
  }

  private parseTableRef(scope: Scope): ParsedJoinNode | null {
    if (this.atWord('LATERAL')) {
      this.next();
      return this.parseTableRef(scope);
    }

    const token = this.peek();
    if (!token) return null;

    if (
      (isWord(token, 'TABLE') || isWord(token, 'XMLTABLE') || isWord(token, 'JSON_TABLE')) &&
      this.peek(1)?.value === '('
    ) {
      const kind = isWord(token, 'TABLE') ? 'FUNCTION' : 'DERIVED';
      const isTableCall = isWord(token, 'TABLE');
      this.next();
      let fnName: string | null = null;
      if (isTableCall) {
        for (let k = 1; this.peek(k); k += 1) {
          const part = this.peek(k) as Token;
          if (part.value === '(') break;
          if (part.type === 'word') fnName = part.value;
        }
      }
      const name = fnName ?? token.value;
      this.consumeParenGroup();
      const alias = this.readAlias();
      const node = this.addNode({
        name,
        owner: null,
        alias,
        kind,
        label: alias ?? (kind === 'FUNCTION' ? `TABLE(${name})` : token.value),
      });
      this.register(scope, alias ?? name, node.key);
      return node;
    }

    if (this.atPunct('(')) {
      if (this.peek(1) && (isWord(this.peek(1) as Token, 'SELECT') || isWord(this.peek(1) as Token, 'WITH'))) {
        this.next();
        this.parseQueryExpression(scope);
        this.consumePunct(')');
        const alias = this.readAlias();
        const name = alias ?? `subquery_${this.order + 1}`;
        const node = this.addNode({
          name,
          owner: null,
          alias,
          kind: 'SUBQUERY',
          label: name,
        });
        this.register(scope, alias ?? name, node.key);
        return node;
      }

      const nodesBefore = this.nodes.length;
      const edgesBefore = this.edges.length;
      this.next();
      this.enter();
      let inner: ParsedJoinNode | null = null;
      try {
        inner = this.parseFromClause(scope, true);
      } finally {
        this.leave();
      }
      this.consumePunct(')');
      const alias = this.readAlias();
      const changed = this.nodes.length !== nodesBefore || this.edges.length !== edgesBefore;
      if (!alias && !changed) return inner;
      const name = alias ?? 'grupo';
      const node = this.addNode({
        name,
        owner: null,
        alias,
        kind: 'DERIVED',
        label: alias ?? '(grupo de joins)',
      });
      if (alias) this.register(scope, alias, node.key);
      this.warnings.push('Grupo de joins parentizado tratado como nó derivado.');
      return node;
    }

    if (token.type !== 'word') return null;
    this.next();
    let owner: string | null = null;
    let name = token.value;
    if (this.atPunct('.')) {
      this.next();
      const second = this.peek();
      if (second && second.type === 'word') {
        this.next();
        owner = name;
        name = second.value;
      }
    }
    if (this.atPunct('@')) {
      this.next();
      if (this.peek()?.type === 'word') this.next();
    }

    if (!owner) {
      const cteKey = this.cteNodes.get(upper(name));
      if (cteKey) {
        const cte = this.nodeByKey(cteKey);
        if (cte) {
          const alias = this.readAlias();
          if (alias) {
            const existing = scope.aliases.get(upper(alias));
            if (existing) {
              const node = this.nodeByKey(existing);
              if (node) return node;
            }
            if (!this.cteUsed.has(cte.key)) {
              this.cteUsed.add(cte.key);
              cte.alias = alias;
              cte.label = `${cte.name} ${alias}`;
              this.register(scope, alias, cte.key);
              return cte;
            }
            /* Self-join da CTE: o segundo alias é uma referência distinta. */
            const reference = this.addNode({
              name: cte.name,
              owner: null,
              alias,
              kind: 'CTE',
              label: `${cte.name} ${alias}`,
            });
            this.register(scope, alias, reference.key);
            return reference;
          }
          this.cteUsed.add(cte.key);
          this.register(scope, name, cte.key);
          return cte;
        }
      }
    }

    if (this.atWord('PIVOT') || this.atWord('UNPIVOT')) {
      const pivot = this.next();
      this.consumeParenGroup();
      const alias = this.readAlias();
      const node = this.addTableNode(scope, owner, name, alias);
      this.warnings.push(`${pivot?.value ?? 'PIVOT'} tratado como a fonte ${name}.`);
      return node;
    }

    const alias = this.readAlias();
    const hasPivot = this.atWord('PIVOT') || this.atWord('UNPIVOT');
    let node: ParsedJoinNode;
    if (hasPivot && !alias) {
      /* O resultado do PIVOT é distinto da tabela-base; não reutilizar o nó
         base compartilhado entre escopos. */
      node = this.addNode({
        name,
        owner,
        alias: null,
        kind: 'TABLE',
        label: owner ? `${owner}.${name}` : name,
      });
      this.register(scope, name, node.key);
    } else {
      node = this.addTableNode(scope, owner, name, alias);
    }
    if (hasPivot) {
      const pivot = this.next();
      this.consumeParenGroup();
      const pivotAlias = this.readAlias();
      if (pivotAlias) {
        node.alias = pivotAlias;
        node.label = `${name} ${pivotAlias}`;
        this.register(scope, pivotAlias, node.key);
      }
      this.warnings.push(`${pivot?.value ?? 'PIVOT'} tratado como a fonte ${name}.`);
    }
    return node;
  }

  private readAlias(): string | null {
    if (this.consumeWord('AS')) {
      const token = this.peek();
      if (token && token.type === 'word') {
        this.next();
        return token.value;
      }
      return null;
    }
    const token = this.peek();
    if (!token || token.type !== 'word') return null;
    if (!token.quoted && ALIAS_STOP.has(upper(token.value))) return null;
    this.next();
    return token.value;
  }

  private addTableNode(
    scope: Scope,
    owner: string | null,
    name: string,
    alias: string | null,
  ): ParsedJoinNode {
    const baseKey = `${upper(owner ?? '')}\u0000${upper(name)}`;
    if (!alias) {
      const existingKey = this.baseNodes.get(baseKey);
      if (existingKey) {
        const existing = this.nodeByKey(existingKey);
        if (existing) {
          this.register(scope, name, existing.key);
          return existing;
        }
      }
    }
    const label = alias
      ? `${name} ${alias}`
      : owner
        ? `${owner}.${name}`
        : name;
    const node = this.addNode({
      name,
      owner,
      alias,
      kind: 'TABLE',
      label,
    });
    if (!alias) this.baseNodes.set(baseKey, node.key);
    this.register(scope, alias ?? name, node.key);
    return node;
  }

  private addNode(input: {
    name: string;
    owner: string | null;
    alias: string | null;
    kind: ParsedJoinNode['kind'];
    label: string;
  }): ParsedJoinNode {
    this.order += 1;
    const node: ParsedJoinNode = {
      key: `n${this.order}`,
      name: input.name,
      owner: input.owner,
      alias: input.alias,
      kind: input.kind,
      order: this.order,
      label: input.label,
    };
    this.nodes.push(node);
    return node;
  }

  private nodeByKey(key: string): ParsedJoinNode | undefined {
    return this.nodes.find(node => node.key === key);
  }

  private register(scope: Scope, alias: string, key: string): void {
    scope.aliases.set(upper(alias), key);
  }

  private captureCondition(): Token[] {
    const start = this.pos;
    let depth = 0;
    while (this.peek()) {
      const token = this.peek() as Token;
      if (token.value === '(') depth += 1;
      else if (token.value === ')') {
        if (depth === 0) break;
        depth -= 1;
      } else if (depth === 0) {
        if (token.value === ',' || token.value === ';') break;
        if (token.type === 'word' && !token.quoted && CONDITION_STOP.has(upper(token.value))) break;
      }
      this.next();
    }
    return this.tokens.slice(start, this.pos);
  }

  private resolveAlias(scope: Scope, alias: string): string | null {
    let current: Scope | null = scope;
    while (current) {
      const key = current.aliases.get(upper(alias));
      if (key) return key;
      current = current.parent;
    }
    return this.cteNodes.get(upper(alias)) ?? null;
  }

  private pairKey(a: string, b: string): string {
    return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
  }

  private orderedPair(a: string, b: string): [string, string] {
    const first = this.nodeByKey(a);
    const second = this.nodeByKey(b);
    if (!first || !second) return [a, b];
    return first.order <= second.order ? [a, b] : [b, a];
  }

  private addConditionEdges(
    scope: Scope,
    prev: ParsedJoinNode,
    current: ParsedJoinNode,
    type: JoinType,
    tokens: readonly Token[],
  ): void {
    const text = formatTokens(tokens);
    const comparisons = extractComparisons(tokens);
    if (comparisons.length === 0) {
      this.addEdge(prev.key, current.key, type, text || null, false, false);
      return;
    }

    /* OR não é AND: uma aresta única com o texto completo preserva a condição
       real e evita inventar pares que não existem na conjunção. */
    if (hasTopLevelOr(tokens)) {
      const first = comparisons.find(comparison => {
        const leftKey = this.resolveAlias(scope, comparison.left.table);
        const rightKey = this.resolveAlias(scope, comparison.right.table);
        return Boolean(leftKey && rightKey && leftKey !== rightKey);
      });
      if (first) {
        const leftKey = this.resolveAlias(scope, first.left.table) as string;
        const rightKey = this.resolveAlias(scope, first.right.table) as string;
        const direct = (leftKey === prev.key && rightKey === current.key) ||
          (leftKey === current.key && rightKey === prev.key);
        const [a, b] = direct ? [prev.key, current.key] : this.orderedPair(leftKey, rightKey);
        this.addEdge(a, b, type, text || null, false, false);
      } else {
        this.addEdge(prev.key, current.key, type, text || null, false, false);
      }
      this.warnOnce(
        `or-on-${type}`,
        `Condição de ${type} JOIN com OR mantida no texto completo da aresta.`,
      );
      return;
    }

    const groups = new Map<string, { a: string; b: string; texts: string[]; outer: boolean }>();
    for (const comparison of comparisons) {
      const leftKey = this.resolveAlias(scope, comparison.left.table);
      const rightKey = this.resolveAlias(scope, comparison.right.table);
      if (!leftKey || !rightKey || leftKey === rightKey) continue;
      const [a, b] = this.orderedPair(leftKey, rightKey);
      const key = this.pairKey(a, b);
      const group = groups.get(key);
      if (group) {
        if (!group.texts.includes(comparison.text)) group.texts.push(comparison.text);
        group.outer = group.outer || comparison.outer;
      } else {
        groups.set(key, { a, b, texts: [comparison.text], outer: comparison.outer });
      }
    }

    if (groups.size === 0) {
      this.addEdge(prev.key, current.key, type, text || null, false, false);
      this.warnings.push(`Condição de ${type} JOIN com alias não resolvido.`);
      return;
    }

    for (const group of groups.values()) {
      const source = group.a === prev.key && group.b === current.key
        ? prev.key
        : group.a === current.key && group.b === prev.key
          ? current.key
          : group.a;
      const target = source === group.a ? group.b : group.a;
      this.addEdge(source, target, type, group.texts.join(' AND '), false, group.outer);
    }
  }

  private applyImplicitEdge(
    source: string,
    target: string,
    joinType: JoinType,
    condition: string,
    outer: boolean,
  ): void {
    const existing = this.findEdgeForPair(source, target);
    if (existing) {
      if (existing.joinType === 'CROSS' || existing.joinType === 'WHERE') {
        this.removeEdge(existing);
        this.addEdge(source, target, joinType, condition, true, outer);
      } else {
        if (existing.condition && !existing.condition.includes(condition)) {
          existing.condition = `${existing.condition} AND ${condition}`;
        } else if (!existing.condition) {
          existing.condition = condition;
        }
        existing.outer = existing.outer || outer;
      }
      return;
    }
    this.addEdge(source, target, joinType, condition, true, outer);
  }

  private parseWhere(scope: Scope): void {
    const tokens = this.captureCondition();
    const comparisons = extractComparisons(tokens);
    if (comparisons.length === 0) return;
    const text = formatTokens(tokens);

    /* OR: não transformar em AND. Uma aresta única com o texto completo é a
       representação honesta quando o predicado não é uma conjunção. */
    if (hasTopLevelOr(tokens)) {
      const resolved = comparisons
        .map(comparison => {
          const leftKey = this.resolveAlias(scope, comparison.left.table);
          const rightKey = this.resolveAlias(scope, comparison.right.table);
          return leftKey && rightKey && leftKey !== rightKey
            ? { leftKey, rightKey }
            : null;
        })
        .find(Boolean);
      if (resolved) {
        const [a, b] = this.orderedPair(resolved.leftKey, resolved.rightKey);
        this.applyImplicitEdge(a, b, 'WHERE', text, false);
        this.warnOnce('where-or', 'WHERE com OR: aresta única com a condição completa.');
      }
      return;
    }

    const groups = new Map<string, {
      a: string;
      b: string;
      texts: string[];
      outer: boolean;
      outerKey: string | null;
      conflictOuter: boolean;
    }>();
    for (const comparison of comparisons) {
      const leftKey = this.resolveAlias(scope, comparison.left.table);
      const rightKey = this.resolveAlias(scope, comparison.right.table);
      if (!leftKey || !rightKey || leftKey === rightKey) continue;
      const [a, b] = this.orderedPair(leftKey, rightKey);
      const key = this.pairKey(a, b);
      let group = groups.get(key);
      if (!group) {
        group = {
          a,
          b,
          texts: [],
          outer: false,
          outerKey: null,
          conflictOuter: false,
        };
        groups.set(key, group);
      }
      if (!group.texts.includes(comparison.text)) group.texts.push(comparison.text);
      group.outer = group.outer || comparison.outer;
      const comparisonOuter = comparison.outerSide === 'left'
        ? leftKey
        : comparison.outerSide === 'right'
          ? rightKey
          : null;
      if (comparisonOuter) {
        if (group.outerKey && group.outerKey !== comparisonOuter) {
          group.conflictOuter = true;
        } else {
          group.outerKey = comparisonOuter;
        }
      }
    }

    for (const group of groups.values()) {
      const condition = group.texts.join(' AND ');
      if (group.conflictOuter) {
        this.warnings.push(
          `Predicados (+) conflitantes no par ${group.a}/${group.b}; usando WHERE.`,
        );
      }
      if (group.outerKey && !group.conflictOuter) {
        /* Normaliza (+) para LEFT JOIN do lado preservado para o lado nulo:
           a.id = b.id(+) → a LEFT JOIN b; a.id(+) = b.id → b LEFT JOIN a. */
        const outerKey = group.outerKey;
        const preserved = outerKey === group.a ? group.b : group.a;
        this.applyImplicitEdge(preserved, outerKey, 'LEFT', condition, true);
        continue;
      }
      this.applyImplicitEdge(group.a, group.b, 'WHERE', condition, group.outer);
    }
  }

  private findEdgeForPair(a: string, b: string): ParsedJoinEdge | undefined {
    return this.edges.find(
      edge =>
        (edge.source === a && edge.target === b) ||
        (edge.source === b && edge.target === a),
    );
  }

  private edgeKey(edge: ParsedJoinEdge): string {
    return `${edge.source}\u0000${edge.target}\u0000${edge.joinType}`;
  }

  private removeEdge(edge: ParsedJoinEdge): void {
    this.edges = this.edges.filter(item => item !== edge);
    this.edgeByKey.delete(this.edgeKey(edge));
  }

  private addEdge(
    source: string,
    target: string,
    joinType: JoinType,
    condition: string | null,
    implicit: boolean,
    outer: boolean,
  ): void {
    if (!source || !target || source === target) return;
    const key = `${source}\u0000${target}\u0000${joinType}`;
    const existing = this.edgeByKey.get(key);
    if (existing) {
      if (condition && !existing.condition?.includes(condition)) {
        existing.condition = existing.condition
          ? `${existing.condition} AND ${condition}`
          : condition;
      }
      existing.outer = existing.outer || outer;
      return;
    }
    this.edgeSeq += 1;
    const edge: ParsedJoinEdge = {
      id: `e${this.edgeSeq}`,
      source,
      target,
      joinType,
      condition,
      implicit,
      outer,
    };
    this.edges.push(edge);
    this.edgeByKey.set(key, edge);
  }

  private consumeParenGroup(): Token[] {
    const start = this.pos;
    if (!this.atPunct('(')) return [];
    let depth = 0;
    while (this.peek()) {
      const token = this.next() as Token;
      if (token.value === '(') depth += 1;
      else if (token.value === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    return this.tokens.slice(start, this.pos);
  }
}

export function parseJoinGraph(sql: string): ParsedJoinGraph {
  return new Parser(sql).parse();
}
