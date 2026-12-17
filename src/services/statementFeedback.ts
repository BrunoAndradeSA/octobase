/* Feedback da aba Resultados para execuções sem grid (DML, DDL, PL/SQL e
   comandos de controle). O vocabulário segue o padrão do Oracle
   ("1 row inserted", "Table created", "PL/SQL procedure successfully
   completed"); aqui a mesma informação vira uma mensagem persistente na aba,
   com contagem de linhas e nome do objeto quando o parser consegue extrair. */

export type StatementOutcomeKind = 'query' | 'dml' | 'ddl' | 'plsql' | 'control' | 'other';

export type StatementOutcome = {
  kind: StatementOutcomeKind;
  verb: string;
  objectType?: string;
  objectName?: string;
};

export type StatementFeedback = {
  kind: StatementOutcomeKind;
  title: string;
  detail?: string;
  /** Frase curta para a status bar: "tabela emp criada", "1 linha inserida". */
  summary: string;
  /** Rótulo compacto para a aba/meta do painel: "1 linha", "DDL", "PL/SQL". */
  meta: string;
  rows?: number;
};

export type StatementLike = {
  rowsAffected?: number;
  outcome?: StatementOutcome;
};

/** O que a aba Resultados mostra para um statement concluído com sucesso. */
export type ResultSuccessFeedback =
  | { mode: 'feedback'; feedback: StatementFeedback }
  | { mode: 'fallback' }
  | { mode: 'none' };

type ObjectMeta = { noun: string; gender: 'f' | 'm' };

const OBJECT_META: Record<string, ObjectMeta> = {
  TABLE: { noun: 'Tabela', gender: 'f' },
  VIEW: { noun: 'View', gender: 'f' },
  'MATERIALIZED VIEW': { noun: 'View materializada', gender: 'f' },
  'MATERIALIZED VIEW LOG': { noun: 'Log de view materializada', gender: 'm' },
  INDEX: { noun: 'Índice', gender: 'm' },
  SEQUENCE: { noun: 'Sequência', gender: 'f' },
  SYNONYM: { noun: 'Sinônimo', gender: 'm' },
  USER: { noun: 'Usuário', gender: 'm' },
  ROLE: { noun: 'Role', gender: 'f' },
  TABLESPACE: { noun: 'Tablespace', gender: 'm' },
  DIRECTORY: { noun: 'Diretório', gender: 'm' },
  CLUSTER: { noun: 'Cluster', gender: 'm' },
  PROFILE: { noun: 'Profile', gender: 'm' },
  LIBRARY: { noun: 'Library', gender: 'f' },
  TRIGGER: { noun: 'Trigger', gender: 'f' },
  PROCEDURE: { noun: 'Procedure', gender: 'f' },
  FUNCTION: { noun: 'Função', gender: 'f' },
  PACKAGE: { noun: 'Package', gender: 'm' },
  'PACKAGE BODY': { noun: 'Corpo do package', gender: 'm' },
  TYPE: { noun: 'Tipo', gender: 'm' },
  'TYPE BODY': { noun: 'Corpo do tipo', gender: 'm' },
  OPERATOR: { noun: 'Operador', gender: 'm' },
  INDEXTYPE: { noun: 'Indextype', gender: 'm' },
  DIMENSION: { noun: 'Dimension', gender: 'f' },
  CONTEXT: { noun: 'Context', gender: 'm' },
  OUTLINE: { noun: 'Outline', gender: 'f' },
  DATABASE: { noun: 'Banco de dados', gender: 'm' },
  SCHEMA: { noun: 'Schema', gender: 'm' },
  COLUMN: { noun: 'Coluna', gender: 'f' },
  SUMMARY: { noun: 'Summary', gender: 'f' },
  CONTROLFILE: { noun: 'Control file', gender: 'm' },
  SPFILE: { noun: 'SPFILE', gender: 'm' },
  PFILE: { noun: 'PFILE', gender: 'm' },
  BITMAPFILE: { noun: 'Bitmap file', gender: 'm' },
  'DATABASE LINK': { noun: 'Database link', gender: 'm' },
  'ROLLBACK SEGMENT': { noun: 'Rollback segment', gender: 'm' },
  JAVA: { noun: 'Java', gender: 'm' },
  OBJECT: { noun: 'Objeto', gender: 'm' },
};

const DML: Record<string, { past: string; preposition: string }> = {
  INSERT: { past: 'inserida', preposition: 'em' },
  UPDATE: { past: 'atualizada', preposition: 'em' },
  DELETE: { past: 'excluída', preposition: 'de' },
  MERGE: { past: 'mesclada', preposition: 'em' },
};

const PARTICIPLES: Record<string, [string, string]> = {
  CREATE: ['criado', 'criada'],
  ALTER: ['alterado', 'alterada'],
  DROP: ['removido', 'removida'],
  TRUNCATE: ['truncado', 'truncada'],
  ANALYZE: ['analisado', 'analisada'],
  LOCK: ['bloqueado', 'bloqueada'],
};

function lowerFirst(text: string): string {
  // Preserva siglas no começo (PL/SQL, SQL, DDL).
  if (/^[A-Z]{2,}(?:\/|$)/.test(text)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function participle(action: string, gender: 'f' | 'm'): string | undefined {
  const pair = PARTICIPLES[action];
  if (!pair) return undefined;
  return gender === 'f' ? pair[1] : pair[0];
}

function dmlFeedback(outcome: StatementOutcome, rowsAffected?: number): StatementFeedback {
  const verb = outcome.verb.toUpperCase();
  const info = DML[verb] ?? { past: 'afetada', preposition: 'em' };
  const target = outcome.objectName ? ` ${info.preposition} ${outcome.objectName}` : '';

  if (typeof rowsAffected !== 'number') {
    const title = `${verb} executado${target}`;
    return { kind: 'dml', title, summary: lowerFirst(title), meta: 'DML', rows: rowsAffected };
  }

  const title =
    rowsAffected === 0
      ? `Nenhuma linha ${info.past}${target}`
      : rowsAffected === 1
        ? `1 linha ${info.past}${target}`
        : `${rowsAffected} linhas ${info.past}s${target}`;
  const meta = rowsAffected === 1 ? '1 linha' : `${rowsAffected} linhas`;
  return { kind: 'dml', title, summary: lowerFirst(title), meta, rows: rowsAffected };
}

function ddlFeedback(outcome: StatementOutcome): StatementFeedback {
  const meta = outcome.objectType ? OBJECT_META[outcome.objectType] : undefined;
  const name = outcome.objectName ? ` ${outcome.objectName}` : '';
  const done = 'Comando DDL aplicado no banco.';

  if (outcome.verb === 'COMMENT') {
    return {
      kind: 'ddl',
      title: 'Comentário adicionado',
      detail: meta ? `${meta.noun}${name}` : outcome.objectName,
      summary: 'comentário adicionado',
      meta: 'DDL',
    };
  }

  if (outcome.verb === 'RENAME') {
    const title = outcome.objectName ? `Objeto ${outcome.objectName} renomeado` : 'Objeto renomeado';
    return { kind: 'ddl', title, detail: done, summary: lowerFirst(title), meta: 'DDL' };
  }

  const past = participle(outcome.verb, meta?.gender ?? 'm');
  if (past && meta) {
    const title = `${meta.noun}${name} ${past}`;
    return { kind: 'ddl', title, detail: done, summary: lowerFirst(title), meta: 'DDL' };
  }
  if (past) {
    const title = `Objeto${name} ${past}`;
    return { kind: 'ddl', title, detail: done, summary: lowerFirst(title), meta: 'DDL' };
  }

  const title = `Comando ${outcome.verb} executado`;
  return { kind: 'ddl', title, detail: done, summary: lowerFirst(title), meta: 'DDL' };
}

function controlFeedback(outcome: StatementOutcome): StatementFeedback {
  const base = (title: string, detail?: string): StatementFeedback => ({
    kind: 'control',
    title,
    detail,
    summary: lowerFirst(title),
    meta: 'controle',
  });

  switch (outcome.verb) {
    case 'COMMIT':
      return base('Commit concluído', 'Alterações persistidas na sessão.');
    case 'ROLLBACK':
      return base('Rollback concluído', 'Alterações descartadas.');
    case 'SAVEPOINT':
      return base('Savepoint criado', 'Ponto de retorno definido na transação.');
    case 'SET TRANSACTION':
      return base('Transação definida', 'Características aplicadas à transação corrente.');
    case 'SET ROLE':
      return base('Role definida', 'Role aplicada à sessão.');
    case 'SET CONSTRAINT':
    case 'SET CONSTRAINTS':
      return base('Constraints definidas', 'Modo das constraints aplicado à sessão.');
    case 'ALTER SESSION':
      return base('Sessão alterada', 'A alteração vale apenas para a sessão desta aba.');
    case 'ALTER SYSTEM':
      return base('Sistema alterado', 'A alteração foi aplicada na instância.');
    default:
      return base(`Comando ${outcome.verb} executado`);
  }
}

function otherFeedback(outcome: StatementOutcome): StatementFeedback {
  const meta = outcome.objectType ? OBJECT_META[outcome.objectType] : undefined;
  const name = outcome.objectName ? ` ${outcome.objectName}` : '';

  if (outcome.verb === 'ANALYZE' && meta) {
    const past = participle('ANALYZE', meta.gender) ?? 'analisado';
    const title = `${meta.noun}${name} ${past}`;
    return {
      kind: 'other',
      title,
      detail: 'Estatísticas do otimizador atualizadas.',
      summary: lowerFirst(title),
      meta: 'ok',
    };
  }
  if (outcome.verb === 'LOCK' && meta) {
    const past = participle('LOCK', meta.gender) ?? 'bloqueado';
    const title = `${meta.noun}${name} ${past}`;
    return {
      kind: 'other',
      title,
      detail: 'O lock vale até o fim da transação.',
      summary: lowerFirst(title),
      meta: 'ok',
    };
  }

  switch (outcome.verb) {
    case 'GRANT':
      return { kind: 'other', title: 'Grant executado com sucesso', detail: 'Privilégios concedidos.', summary: 'grant executado com sucesso', meta: 'ok' };
    case 'REVOKE':
      return { kind: 'other', title: 'Revoke executado com sucesso', detail: 'Privilégios removidos.', summary: 'revoke executado com sucesso', meta: 'ok' };
    case 'EXPLAIN':
      return { kind: 'other', title: 'Plano de execução explicado', detail: 'O plano foi gravado na PLAN_TABLE.', summary: 'plano de execução explicado', meta: 'ok' };
    case 'AUDIT':
      return { kind: 'other', title: 'Auditoria habilitada', detail: 'Registro de auditoria ativado.', summary: 'auditoria habilitada', meta: 'ok' };
    case 'NOAUDIT':
      return { kind: 'other', title: 'Auditoria desabilitada', detail: 'Registro de auditoria desativado.', summary: 'auditoria desabilitada', meta: 'ok' };
    case 'PURGE':
      return { kind: 'other', title: 'Purge executado com sucesso', detail: 'Objetos removidos da recyclebin.', summary: 'purge executado com sucesso', meta: 'ok' };
    case 'FLASHBACK':
      return { kind: 'other', title: 'Flashback executado com sucesso', detail: 'Comando de flashback aplicado.', summary: 'flashback executado com sucesso', meta: 'ok' };
    default: {
      const title = `Comando ${outcome.verb} executado`;
      return { kind: 'other', title, summary: lowerFirst(title), meta: 'ok' };
    }
  }
}

/** Devolve null para consultas (com ou sem linhas) e para statements com erro. */
export function statementFeedback(tab: StatementLike): StatementFeedback | null {
  const outcome = tab.outcome;
  if (!outcome || outcome.kind === 'query') return null;

  switch (outcome.kind) {
    case 'dml':
      return dmlFeedback(outcome, tab.rowsAffected);
    case 'ddl':
      return ddlFeedback(outcome);
    case 'plsql':
      return {
        kind: 'plsql',
        title: 'PL/SQL concluído com sucesso',
        detail:
          outcome.verb === 'CALL'
            ? 'Chamada de rotina executada.'
            : outcome.verb === 'EXEC' || outcome.verb === 'EXECUTE'
              ? 'Chamada de rotina executada (EXEC).'
              : 'Bloco anônimo executado.',
        summary: 'PL/SQL concluído com sucesso',
        meta: 'PL/SQL',
      };
    case 'control':
      return controlFeedback(outcome);
    default:
      return otherFeedback(outcome);
  }
}

/** Decisão do card da aba Resultados para execução bem-sucedida. PL/SQL não
    exibe card de sucesso: a área fica para a saída (DBMS_OUTPUT) e o erro tem
    bloco próprio. O feedback textual de PL/SQL continua disponível na Command
    Window e na status bar via `statementFeedback`. */
export function resultSuccessFeedback(tab: StatementLike): ResultSuccessFeedback {
  if (tab.outcome?.kind === 'plsql') return { mode: 'none' };
  const feedback = statementFeedback(tab);
  return feedback ? { mode: 'feedback', feedback } : { mode: 'fallback' };
}
