/** Monta as consultas do Explorer para o owner fixo da sessão.
 *
 *  O owner não vem mais do renderer: é sempre o usuário do logon
 *  (`session.schema`). Quando o schema corrente coincide com esse usuário,
 *  `USER_OBJECTS` evita o custo de avaliar privilégios de `ALL_OBJECTS`.
 *
 *  O tipo `%` não gera predicado; tipos exatos usam igualdade (indexável) e
 *  padrões com `%`/`_` continuam aceitos como `LIKE`. `PACKAGE BODY` é
 *  absorvido por `PACKAGE`, como no Explorer.
 *
 *  docs/GUIDELINES.md e docs/GUIDELINES.md: o Object Browser do alvo
 *  carrega uma pasta por vez, mantém o resultado em memória e empurra
 *  filtros/ordenação para o SQL. O OctoBase lista por tipo, mas aplica a
 *  mesma disciplina: exclui subobjetos e lixeira, filtra o nome no banco e
 *  pagina a lista (o alvo não pagina; cap local — docs/GUIDELINES.md).
 */
export type ExplorerBindValue = string | number;

export type ExplorerObjectListQuery = {
  sql: string;
  binds: Record<string, ExplorerBindValue>;
  usesUserObjects: boolean;
};

export type ExplorerObjectCountsQuery = {
  sql: string;
  binds: Record<string, ExplorerBindValue>;
  usesUserObjects: boolean;
};

/* `created` não entra: a lista usa `last_ddl_time` para o hint da linha (o
 *  detalhe do objeto carrega o resto). É a lista estreita do alvo (§18.1). */
const LIST_COLUMNS = 'object_name, object_type, status, last_ddl_time';

/** `USER_OBJECTS` é definido sobre `USERENV('SCHEMAID')` — isto é, o schema
 *  corrente. Só é seguro quando ele é o do logon; `ALTER SESSION SET
 *  CURRENT_SCHEMA` trocaria a listagem. A comparação é exata: `"app"` e `APP`
 *  são schemas distintos no Oracle. */
export function useUserObjectsForOwner(owner: string, currentSchema: string): boolean {
  const normalizedOwner = String(owner ?? '').trim();
  const normalizedSchema = String(currentSchema ?? '').trim();
  return normalizedOwner !== '' && normalizedOwner === normalizedSchema;
}

export function normalizeExplorerType(type: string): string {
  const value = String(type ?? '').trim();
  if (!value) return '%';
  if (/^package\s+body$/i.test(value)) return 'PACKAGE';
  // object_type é sempre maiúsculo no dicionário; a normalização vale também
  // para a chave de cache e para o total por tipo.
  return value.toUpperCase();
}

/** O padrão LIKE do filtro de tipo selecionado inclui o tipo canônico?
 *  Usado na busca: `%`/`jo%` precisam trazer também as linhas da categoria
 *  sintética JOB, enquanto o tipo exato TABLE não. */
export function explorerPatternMatchesType(type: string, pattern: string): boolean {
  const requested = normalizeExplorerType(pattern);
  const target = normalizeExplorerType(type);
  if (requested === '%') return true;
  if (!/[%_]/.test(requested)) return requested === target;
  return likePatternToRegExp(requested).test(target);
}

/** Condições aplicadas à listagem e à contagem.
 *
 *  - `subobject_name is null`: partições/subpartições não são objetos de topo
 *.
 *  - `object_name not like 'BIN$%'`: a lixeira tem pasta própria no alvo; não
 *    polui a lista normal.
 *  - `PACKAGE BODY`: o corpo nunca vira linha separada.
 *  - nome: `instr` preserva a semântica literal de `%`/`_` do filtro atual;
 *    um `LIKE` com bind os trataria como curingas.
 */
function addBaseConditions(
  conditions: string[],
  binds: Record<string, ExplorerBindValue>,
  args: { owner: string; name?: string; userObjects: boolean },
): void {
  if (!args.userObjects) conditions.push('owner = :owner');

  conditions.push('subobject_name is null');
  conditions.push("object_name not like 'BIN$%'");
  conditions.push("object_type <> 'PACKAGE BODY'");
  /* Jobs têm categoria própria no Explorer (scheduler + legados de
     USER_SCHEDULER_JOBS/USER_JOBS): não duplica como objeto do dicionário. */
  conditions.push("object_type not in ('JOB', 'SCHEDULER JOB')");

  /* Nome de objeto Oracle tem no máximo 128 bytes; 1000 chars é folga para
     substrings e evita um bind VARCHAR2 acima do limite do SQL. */
  const name = String(args.name ?? '').trim().slice(0, 1000);
  if (name) {
    conditions.push('instr(upper(object_name), upper(:name)) > 0');
    binds.name = name;
  }
}

function sourceFor(userObjects: boolean): string {
  return userObjects ? 'user_objects' : 'all_objects';
}

/** Query da página do Explorer. `limit` é o teto de linhas devolvidas; o
 *  main só envia o valor já limitado por `EXPLORER_MAX_LIMIT`. O wrapper com
 *  `ROWNUM` mantém compatibilidade com Oracle 11.2 (sem `FETCH FIRST`). */
export function buildExplorerObjectsQuery(args: {
  owner: string;
  type: string;
  name?: string;
  userObjects: boolean;
  limit?: number;
}): ExplorerObjectListQuery {
  // Preserva a caixa: o Oracle trata usuários citados como case-sensitive.
  const owner = String(args.owner ?? '').trim();
  const requested = normalizeExplorerType(args.type);
  const binds: Record<string, ExplorerBindValue> = { owner };
  const conditions: string[] = [];

  addBaseConditions(conditions, binds, {
    owner,
    name: args.name,
    userObjects: args.userObjects,
  });

  if (requested !== '%') {
    // object_type é sempre maiúsculo no dicionário; normalizar o padrão evita
    // que um LIKE digitado em minúsculas ("table%") volte vazio.
    if (/[%_]/.test(requested)) {
      conditions.push('object_type like :type');
      binds.type = requested;
    } else {
      conditions.push('object_type = :type');
      binds.type = requested;
    }
  }

  const source = sourceFor(args.userObjects);
  const selectOwner = args.userObjects ? ':owner as owner' : 'owner';
  const where = `where ${conditions.join('\n      and ')}`;
  const base = `select ${selectOwner}, ${LIST_COLUMNS}
    from ${source}
    ${where}
    order by object_name`;

  const requestedLimit = Number(args.limit);
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.max(1, Math.trunc(requestedLimit))
    : null;

  const sql = limit == null
    ? base
    : `select owner, object_name, object_type, status, last_ddl_time
    from (
      ${base.replace(/\n/g, '\n      ')}
    )
    where rownum <= :limit
    order by object_name`;

  if (limit != null) binds.limit = limit;

  return { sql, binds, usesUserObjects: args.userObjects };
}

/** "Expandir tudo" em uma única query: as primeiras `limit` linhas de cada
 *  `object_type` visível, com um único scan/ordenação do dicionário.
 *  A janela `row_number()` é suportada pelo Oracle 11.2. */
export function buildExplorerGroupBatchQuery(args: {
  owner: string;
  types: string[];
  name?: string;
  userObjects: boolean;
  limit?: number;
}): ExplorerObjectListQuery {
  const owner = String(args.owner ?? '').trim();
  const types = [
    ...new Set(
      (args.types ?? [])
        .map(type => normalizeExplorerType(type))
        .filter(type => type && type !== '%' && !/[%_]/.test(type)),
    ),
  ];
  const binds: Record<string, ExplorerBindValue> = { owner };
  const conditions: string[] = [];

  addBaseConditions(conditions, binds, {
    owner,
    name: args.name,
    userObjects: args.userObjects,
  });

  if (types.length) {
    const placeholders = types.map((type, index) => {
      const bind = `type${index}`;
      binds[bind] = type;
      return `:${bind}`;
    });
    conditions.push(`object_type in (${placeholders.join(', ')})`);
  } else {
    /* Sem tipos visíveis não há linha para devolver; mantém a query válida. */
    conditions.push('1 = 0');
  }

  const requestedLimit = Number(args.limit);
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.max(1, Math.trunc(requestedLimit))
    : 150;
  binds.limit = limit;

  const source = sourceFor(args.userObjects);
  const selectOwner = args.userObjects ? ':owner as owner' : 'owner';
  const sql = `select owner, object_name, object_type, status, last_ddl_time
    from (
      select ${selectOwner}, object_name, object_type, status, last_ddl_time,
             row_number() over (partition by object_type order by object_name) as rn
        from ${source}
       where ${conditions.join('\n         and ')}
    )
    where rn <= :limit
    order by object_type, object_name`;

  return { sql, binds, usesUserObjects: args.userObjects };
}

/** Contagem por tipo para o combobox e para o "N de M" do painel. A query
 *  não recebe o tipo selecionado: as contagens são reais para todos os tipos,
 *  com o mesmo filtro de nome/base da listagem. */
export function buildExplorerObjectCountsQuery(args: {
  owner: string;
  name?: string;
  userObjects: boolean;
}): ExplorerObjectCountsQuery {
  const owner = String(args.owner ?? '').trim();
  /* A contagem não sintetiza owner no SELECT; o bind só existe no caminho
     ALL_OBJECTS. Bind extra faz o driver recusar a execução (NJS-098). */
  const binds: Record<string, ExplorerBindValue> = args.userObjects ? {} : { owner };
  const conditions: string[] = [];

  addBaseConditions(conditions, binds, {
    owner,
    name: args.name,
    userObjects: args.userObjects,
  });

  const sql = `select object_type, count(*) as total
    from ${sourceFor(args.userObjects)}
    where ${conditions.join('\n      and ')}
    group by object_type
    order by object_type`;

  return { sql, binds, usesUserObjects: args.userObjects };
}

function likePatternToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*')
    .replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

/** Total de objetos do recorte atual a partir das contagens por tipo. */
export function explorerTotalForType(type: string, counts: Record<string, number>): number {
  const requested = normalizeExplorerType(type);
  if (requested === '%') {
    return Object.values(counts ?? {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
  }
  if (!/[%_]/.test(requested)) {
    return Number(counts?.[requested] ?? 0) || 0;
  }
  const matcher = likePatternToRegExp(requested);
  let total = 0;
  for (const [key, value] of Object.entries(counts ?? {})) {
    if (matcher.test(key)) total += Number(value) || 0;
  }
  return total;
}
