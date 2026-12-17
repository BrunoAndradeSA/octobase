/* Resultado de um statement sem grid — DML, DDL, PL/SQL e comandos de controle.
   O vocabulário segue o padrão do Oracle: `%d row%s inserted`, `%d row%s updated`,
   `%d rows%s deleted`, `Table created`,
   `PL/SQL procedure successfully completed` etc. No OctoBase a mensagem vai para
   a aba Resultados. */

export type StatementOutcomeKind = 'query' | 'dml' | 'ddl' | 'plsql' | 'control' | 'other';

export type StatementOutcome = {
  kind: StatementOutcomeKind;
  /** Verbo principal em maiúsculas: INSERT, UPDATE, CREATE, ALTER, COMMIT... */
  verb: string;
  /** Tipo do objeto em maiúsculas: TABLE, VIEW, PACKAGE BODY... */
  objectType?: string;
  /** Nome do objeto, sem owner e sem aspas; unquoted vira maiúsculas. */
  objectName?: string;
};

const OBJECT_TYPES = new Set([
  'TABLE', 'VIEW', 'INDEX', 'SEQUENCE', 'SYNONYM', 'USER', 'ROLE', 'TABLESPACE',
  'DIRECTORY', 'CLUSTER', 'PROFILE', 'LIBRARY', 'TRIGGER', 'PROCEDURE', 'FUNCTION',
  'PACKAGE', 'TYPE', 'OPERATOR', 'INDEXTYPE', 'DIMENSION', 'CONTEXT', 'OUTLINE',
  'DATABASE', 'SCHEMA', 'COLUMN', 'SUMMARY',
  'CONTROLFILE', 'SPFILE', 'PFILE', 'BITMAPFILE',
]);

/* Modificadores que podem vir entre CREATE/ALTER/DROP e o tipo do objeto. */
const TYPE_MODIFIERS = new Set([
  'OR', 'REPLACE', 'PUBLIC', 'GLOBAL', 'PRIVATE', 'TEMPORARY', 'UNIQUE', 'BITMAP',
  'EDITIONABLE', 'NONEDITIONABLE', 'SHARDED', 'DUPLICATED', 'IMMUTABLE', 'BLOCKCHAIN',
  'FORCE', 'NOFORCE', 'AND', 'COMPILE', 'RESOLVE',
]);

/* Tipos cujo comando não tem um nome de objeto depois do tipo. */
const NAMELESS_TYPES = new Set([
  'CONTROLFILE', 'SPFILE', 'PFILE', 'BITMAPFILE', 'MATERIALIZED VIEW LOG',
]);

const NAME_SKIP = new Set(['IF', 'NOT', 'EXISTS', 'ON', 'AUTHORIZATION', 'REUSE', 'NAMED']);

const TOKEN_RE =
  /--[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|[A-Za-z_$#][A-Za-z0-9_$#]*|[0-9]+(?:\.[0-9]+)?|\S/g;

function stripLeadingComments(sql: string): string {
  let s = sql.trimStart();
  while (s) {
    if (s.startsWith('--')) {
      const nl = s.search(/\r?\n/);
      s = nl < 0 ? '' : s.slice(nl).trimStart();
      continue;
    }
    if (s.startsWith('/*')) {
      const end = s.indexOf('*/', 2);
      s = end < 0 ? '' : s.slice(end + 2).trimStart();
      continue;
    }
    break;
  }
  return s;
}

function tokenize(sql: string): string[] {
  // O tipo e o nome do objeto estão sempre no começo; 4000 chars cobrem até
  // comentários/hints longos sem varrer um script inteiro por statement.
  return [...sql.slice(0, 4000).matchAll(TOKEN_RE)]
    .map(m => m[0])
    .filter(t => !t.startsWith('--') && !t.startsWith('/*'));
}

function isIdentifier(token: string | undefined): boolean {
  if (!token) return false;
  return token.startsWith('"') || /^[A-Za-z_$#][A-Za-z0-9_$#]*$/.test(token);
}

function cleanIdentifier(token: string): string {
  if (token.startsWith('"')) {
    return token.slice(1, -1).replace(/""/g, '"');
  }
  // Identificador não citado é armazenado em maiúsculas pelo Oracle.
  return token.toUpperCase();
}

/** Lê `schema.objeto` (ou `"Schema"."Objeto"`) e devolve o último nome. */
function readObjectName(tokens: string[], start: number): string | undefined {
  let i = start;
  while (tokens[i] && NAME_SKIP.has(tokens[i].toUpperCase())) i++;
  if (!isIdentifier(tokens[i])) return undefined;
  let name = cleanIdentifier(tokens[i]);
  i++;
  while (tokens[i] === '.' && isIdentifier(tokens[i + 1])) {
    name = cleanIdentifier(tokens[i + 1]);
    i += 2;
  }
  return name;
}

function readObjectType(tokens: string[], start: number): { type?: string; next: number } {
  let i = start;
  while (tokens[i] && TYPE_MODIFIERS.has(tokens[i].toUpperCase())) i++;
  const upper = (n: number) => (tokens[n] ?? '').toUpperCase();

  // Tipos compostos precisam ser reconhecidos antes das palavras isoladas.
  if (upper(i) === 'MATERIALIZED' && upper(i + 1) === 'VIEW') {
    if (upper(i + 2) === 'LOG') return { type: 'MATERIALIZED VIEW LOG', next: i + 3 };
    return { type: 'MATERIALIZED VIEW', next: i + 2 };
  }
  if (upper(i) === 'DATABASE' && upper(i + 1) === 'LINK') {
    return { type: 'DATABASE LINK', next: i + 2 };
  }
  if (upper(i) === 'ROLLBACK' && upper(i + 1) === 'SEGMENT') {
    return { type: 'ROLLBACK SEGMENT', next: i + 2 };
  }
  if (upper(i) === 'PACKAGE' && upper(i + 1) === 'BODY') {
    return { type: 'PACKAGE BODY', next: i + 2 };
  }
  if (upper(i) === 'TYPE' && upper(i + 1) === 'BODY') {
    return { type: 'TYPE BODY', next: i + 2 };
  }
  if (upper(i) === 'JAVA') {
    // JAVA SOURCE/CLASS/RESOURCE; o nome pode vir depois de NAMED.
    const next = ['SOURCE', 'CLASS', 'RESOURCE'].includes(upper(i + 1)) ? i + 2 : i + 1;
    return { type: 'JAVA', next };
  }
  if (OBJECT_TYPES.has(upper(i))) return { type: upper(i), next: i + 1 };
  return { next: i };
}

function readObject(tokens: string[], start: number): { type?: string; name?: string } {
  const { type, next } = readObjectType(tokens, start);
  if (!type) return {};
  if (NAMELESS_TYPES.has(type)) return { type };
  return { type, name: readObjectName(tokens, next) };
}

function dmlTarget(tokens: string[], verb: string, verbIndex = 0): string | undefined {
  let i = verbIndex + 1;
  if (verb === 'INSERT') {
    const next = (tokens[i] ?? '').toUpperCase();
    if (next === 'ALL' || next === 'FIRST') return undefined;
    if (next === 'INTO') i++;
  } else if (verb === 'DELETE') {
    if ((tokens[i] ?? '').toUpperCase() === 'FROM') i++;
  } else if (verb === 'MERGE') {
    if ((tokens[i] ?? '').toUpperCase() === 'INTO') i++;
  }
  return readObjectName(tokens, i);
}

/** Verbo DML principal de um `WITH` (23ai) — só no nível 0, depois das CTEs.
    Os DMLs internos de uma CTE ficam entre parênteses e não contam. */
function withMainDml(tokens: string[]): { verb: string; index: number } | null {
  let depth = 0;
  for (let i = 1; i < tokens.length; i++) {
    const token = (tokens[i] ?? '').toUpperCase();
    if (token === '(') {
      depth++;
      continue;
    }
    if (token === ')') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0 && (token === 'INSERT' || token === 'UPDATE' || token === 'DELETE' || token === 'MERGE')) {
      return { verb: token, index: i };
    }
  }
  return null;
}
function outcome(kind: StatementOutcomeKind, verb: string, extra: Partial<StatementOutcome> = {}): StatementOutcome {
  return { kind, verb, ...extra };
}

/**
 * Classifica o statement a partir do SQL original. Não executa nada e não
 * depende do driver: a UI usa o resultado só quando não há grid para mostrar.
 */
export function statementOutcome(sql: string): StatementOutcome {
  const body = stripLeadingComments(sql);
  if (!body) return outcome('other', 'SQL');
  if (/^<</.test(body)) return outcome('plsql', 'BEGIN');
  const tokens = tokenize(body);
  const first = (tokens[0] ?? '').toUpperCase();
  const second = (tokens[1] ?? '').toUpperCase();

  if (first === 'WITH') {
    /* 23ai: `WITH ... INSERT/UPDATE/DELETE/MERGE` é DML, não query. Sem isso
       o main pedia resultSet e o driver executava o DML sem cursor, virando
       erro depois do efeito. */
    const mainDml = withMainDml(tokens);
    if (mainDml) {
      return outcome('dml', mainDml.verb, {
        objectName: dmlTarget(tokens, mainDml.verb, mainDml.index),
      });
    }
    return outcome('query', 'WITH');
  }
  if (first === 'SELECT' || first === 'VALUES') {
    return outcome('query', first);
  }
  if (first === 'INSERT' || first === 'UPDATE' || first === 'DELETE' || first === 'MERGE') {
    return outcome('dml', first, { objectName: dmlTarget(tokens, first) });
  }
  if (first === 'DESC' || first === 'DESCRIBE') {
    return outcome('query', 'DESCRIBE', { objectName: readObjectName(tokens, 1) });
  }
  if (first === 'BEGIN' || first === 'DECLARE' || first === 'CALL' || first === 'EXEC' || first === 'EXECUTE') {
    return outcome('plsql', first);
  }
  if (first === 'COMMIT' || first === 'ROLLBACK' || first === 'SAVEPOINT') {
    return outcome('control', first);
  }
  if (first === 'SET') {
    if (second === 'TRANSACTION' || second === 'ROLE' || second === 'CONSTRAINT' || second === 'CONSTRAINTS') {
      return outcome('control', `SET ${second}`);
    }
    return outcome('other', 'SET');
  }
  if (first === 'ALTER' && (second === 'SESSION' || second === 'SYSTEM')) {
    return outcome('control', `ALTER ${second}`);
  }
  if (first === 'CREATE') {
    const { type, name } = readObject(tokens, 1);
    return outcome('ddl', 'CREATE', { objectType: type, objectName: name });
  }
  if (first === 'ALTER' || first === 'DROP') {
    const { type, name } = readObject(tokens, 1);
    return outcome('ddl', first, { objectType: type, objectName: name });
  }
  if (first === 'TRUNCATE') {
    const { type, name } = readObject(tokens, 1);
    if (type === 'TABLE' || type === 'CLUSTER') return outcome('ddl', 'TRUNCATE', { objectType: type, objectName: name });
    return outcome('ddl', 'TRUNCATE', { objectType: 'TABLE', objectName: readObjectName(tokens, 1) });
  }
  if (first === 'COMMENT') {
    const { type, name } = readObject(tokens, 2);
    return outcome('ddl', 'COMMENT', { objectType: type, objectName: name });
  }
  if (first === 'RENAME') {
    return outcome('ddl', 'RENAME', { objectType: 'OBJECT', objectName: readObjectName(tokens, 1) });
  }
  if (first === 'ANALYZE') {
    const { type, name } = readObject(tokens, 1);
    return outcome('other', 'ANALYZE', { objectType: type, objectName: name });
  }
  if (first === 'LOCK') {
    const { type, name } = readObject(tokens, 1);
    return outcome('other', 'LOCK', { objectType: type, objectName: name });
  }
  if (first === 'PURGE' || first === 'FLASHBACK') {
    const { type, name } = readObject(tokens, 1);
    return outcome('other', first, { objectType: type, objectName: name });
  }
  if (first === 'GRANT' || first === 'REVOKE' || first === 'AUDIT' || first === 'NOAUDIT' || first === 'EXPLAIN') {
    return outcome('other', first);
  }
  return outcome('other', first || 'SQL');
}
