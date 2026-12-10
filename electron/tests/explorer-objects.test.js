/** Testes de electron/explorerObjects.ts.
 *  Rodar via: npm run test:explorer-objects (compila em .tmp/explorerobjects). */
'use strict';

const assert = require('assert');
const {
  buildExplorerGroupBatchQuery,
  buildExplorerObjectCountsQuery,
  buildExplorerObjectsQuery,
  explorerTotalForType,
  normalizeExplorerType,
  useUserObjectsForOwner,
} = require('../../.tmp/explorerobjects/explorerObjects.js');

let passed = 0;

/* Tipo "%" em ALL_OBJECTS: sem predicado de tipo, owner por igualdade. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: '%', userObjects: false });
  assert.match(q.sql, /from all_objects/, 'fonte all_objects');
  assert.match(q.sql, /owner = :owner/, 'owner por igualdade');
  assert.doesNotMatch(q.sql, /object_type like :type/, 'tipo % não gera LIKE');
  assert.match(q.sql, /subobject_name is null/, 'exclui partições/subobjetos');
  assert.match(q.sql, /object_name not like 'BIN\$%'/, 'exclui recycle bin');
  assert.match(q.sql, /object_type <> 'PACKAGE BODY'/, 'exclui corpo de package');
  assert.doesNotMatch(q.sql, /where\s+order by/, 'WHERE não pode ficar vazio');
  assert.strictEqual(q.binds.owner, 'APP');
  assert.strictEqual(q.usesUserObjects, false);
  passed++;
}

/* Tipo exato: igualdade e normalização para maiúsculas. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: 'table', userObjects: false });
  assert.match(q.sql, /object_type = :type/, 'tipo exato vira igualdade');
  assert.strictEqual(q.binds.type, 'TABLE');
  passed++;
}

/* Padrão: LIKE, mantendo a exclusão de PACKAGE BODY. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: 'PACKAGE%', userObjects: false });
  assert.match(q.sql, /object_type like :type/, 'padrão vira LIKE');
  assert.match(q.sql, /object_type <> 'PACKAGE BODY'/, 'exclui corpo no padrão');
  assert.strictEqual(q.binds.type, 'PACKAGE%');
  passed++;
}

/* Padrão digitado em minúsculas também é normalizado. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: 'table%', userObjects: false });
  assert.match(q.sql, /object_type like :type/);
  assert.strictEqual(q.binds.type, 'TABLE%');
  passed++;
}

/* Tipo só com espaços vira "%": nem LIKE nem igualdade entram no SQL. */
{
  const q = buildExplorerObjectsQuery({ owner: '  APP  ', type: '   ', userObjects: false });
  assert.strictEqual(q.binds.owner, 'APP');
  assert.strictEqual(q.binds.type, undefined);
  assert.doesNotMatch(q.sql, /object_type (?:like|=) :type/);
  passed++;
}

/* PACKAGE BODY é absorvido por PACKAGE. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: 'package body', userObjects: false });
  assert.match(q.sql, /object_type = :type/, 'corpo vira package exato');
  assert.strictEqual(q.binds.type, 'PACKAGE');
  passed++;
}

/* Padrão que casa PACKAGE BODY não cria linha de corpo: o filtro exclui o tipo. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: 'package body%', userObjects: false });
  assert.match(q.sql, /object_type like :type/);
  assert.strictEqual(q.binds.type, 'PACKAGE BODY%');
  assert.match(q.sql, /object_type <> 'PACKAGE BODY'/);
  passed++;
}

/* USER_OBJECTS: owner vem do bind no SELECT, sem predicado de owner no WHERE. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: '%', userObjects: true });
  assert.match(q.sql, /from user_objects/, 'fonte user_objects');
  assert.match(q.sql, /:owner as owner/, 'owner sintetizado no SELECT');
  assert.doesNotMatch(q.sql, /owner = :owner/, 'sem predicado de owner');
  assert.doesNotMatch(q.sql, /where\s+order by/, 'WHERE não pode ficar vazio');
  assert.strictEqual(q.binds.owner, 'APP');
  assert.strictEqual(q.usesUserObjects, true);
  passed++;
}

/* USER_OBJECTS + PACKAGE exato: filtra o tipo e mantém as exclusões base. */
{
  const q = buildExplorerObjectsQuery({ owner: 'APP', type: 'PACKAGE', userObjects: true });
  assert.match(q.sql, /from user_objects/);
  assert.match(q.sql, /object_type = :type/);
  assert.strictEqual(q.binds.type, 'PACKAGE');
  assert.match(q.sql, /object_type <> 'PACKAGE BODY'/);
  assert.match(q.sql, /order by object_name/);
  passed++;
}

/* O owner preserva a caixa: usuários citados são case-sensitive no Oracle. */
{
  const q = buildExplorerObjectsQuery({ owner: 'app', type: '%', userObjects: false });
  assert.strictEqual(q.binds.owner, 'app');
  passed++;
}

/* Filtro de nome: pushdown com INSTR (%, _ continuam literais), sem LIKE. */
{
  const q = buildExplorerObjectsQuery({
    owner: 'APP',
    type: '%',
    name: '  Emp  ',
    userObjects: false,
  });
  assert.match(q.sql, /instr\(upper\(object_name\), upper\(:name\)\) > 0/);
  assert.doesNotMatch(q.sql, /object_name like :name/);
  assert.strictEqual(q.binds.name, 'Emp');
  passed++;
}

/* Nome é bind: % e _ continuam literais e não são interpolados no SQL. */
{
  const q = buildExplorerObjectsQuery({
    owner: 'APP',
    type: '%',
    name: "a%b_c'd",
    userObjects: false,
  });
  assert.strictEqual(q.binds.name, "a%b_c'd");
  assert.doesNotMatch(q.sql, /a%b_c/);
  passed++;
}

/* Nome longo não vira bind acima do limite de VARCHAR2 do SQL. */
{
  const q = buildExplorerObjectsQuery({
    owner: 'APP',
    type: '%',
    name: 'x'.repeat(2000),
    userObjects: false,
  });
  assert.strictEqual(q.binds.name.length, 1000);
  passed++;
}

/* Paginação: wrapper ROWNUM (11.2) com ORDER BY interno e externo. */
{
  const q = buildExplorerObjectsQuery({
    owner: 'APP',
    type: 'TABLE',
    userObjects: false,
    limit: 150,
  });
  assert.match(q.sql, /from \(/);
  assert.match(q.sql, /where rownum <= :limit/);
  assert.strictEqual(q.binds.limit, 150);
  assert.match(q.sql, /order by object_name/);
  passed++;
}

/* Contagem: agrupa por tipo, sem predicado do tipo selecionado. */
{
  const q = buildExplorerObjectCountsQuery({ owner: 'APP', name: 'EMP', userObjects: false });
  assert.match(q.sql, /select object_type, count\(\*\) as total/);
  assert.match(q.sql, /group by object_type/);
  assert.match(q.sql, /owner = :owner/);
  assert.match(q.sql, /subobject_name is null/);
  assert.match(q.sql, /object_name not like 'BIN\$%'/);
  assert.match(q.sql, /instr\(upper\(object_name\), upper\(:name\)\) > 0/);
  assert.doesNotMatch(q.sql, /object_type (?:like|=) :type/);
  assert.strictEqual(q.binds.name, 'EMP');
  passed++;
}

/* Contagem em USER_OBJECTS não carrega bind de owner não usado (NJS-098). */
{
  const q = buildExplorerObjectCountsQuery({ owner: 'APP', userObjects: true });
  assert.match(q.sql, /from user_objects/);
  assert.doesNotMatch(q.sql, /owner = :owner/);
  assert.strictEqual(q.binds.owner, undefined);
  passed++;
}

/* Lote de grupos: uma query com ROW_NUMBER por object_type. */
{
  const q = buildExplorerGroupBatchQuery({
    owner: 'APP',
    types: ['TABLE', 'VIEW', 'PROCEDURE'],
    userObjects: false,
    limit: 150,
  });
  assert.match(q.sql, /row_number\(\) over \(partition by object_type order by object_name\)/i);
  assert.match(q.sql, /object_type in \(:type0, :type1, :type2\)/);
  assert.match(q.sql, /where rn <= :limit/);
  assert.match(q.sql, /owner = :owner/);
  assert.match(q.sql, /subobject_name is null/);
  assert.match(q.sql, /object_name not like 'BIN\$%'/);
  assert.strictEqual(q.binds.type0, 'TABLE');
  assert.strictEqual(q.binds.type1, 'VIEW');
  assert.strictEqual(q.binds.type2, 'PROCEDURE');
  assert.strictEqual(q.binds.limit, 150);
  passed++;
}

/* Lote em USER_OBJECTS: owner sintetizado, sem predicado de owner. */
{
  const q = buildExplorerGroupBatchQuery({
    owner: 'APP',
    types: ['TABLE'],
    name: 'EMP',
    userObjects: true,
    limit: 50,
  });
  assert.match(q.sql, /from user_objects/);
  assert.match(q.sql, /:owner as owner/);
  assert.doesNotMatch(q.sql, /owner = :owner/);
  assert.match(q.sql, /instr\(upper\(object_name\), upper\(:name\)\) > 0/);
  assert.strictEqual(q.binds.name, 'EMP');
  assert.strictEqual(q.binds.limit, 50);
  passed++;
}

/* Total do recorte: soma em %, contagem exata e soma por padrão LIKE. */
{
  const counts = { TABLE: 10, VIEW: 3, 'MATERIALIZED VIEW': 2, PACKAGE: 4 };
  assert.strictEqual(explorerTotalForType('%', counts), 19);
  assert.strictEqual(explorerTotalForType('table', counts), 10);
  assert.strictEqual(explorerTotalForType('MATERIALIZED%', counts), 2);
  assert.strictEqual(explorerTotalForType('nothing', counts), 0);
  passed++;
}

/* Normalização de tipo. */
{
  assert.strictEqual(normalizeExplorerType('  '), '%');
  assert.strictEqual(normalizeExplorerType(' package body '), 'PACKAGE');
  assert.strictEqual(normalizeExplorerType('table'), 'TABLE');
  passed++;
}

/* USER_OBJECTS só é seguro quando o schema corrente é exatamente o do logon. */
{
  assert.strictEqual(useUserObjectsForOwner('APP', 'APP'), true);
  assert.strictEqual(useUserObjectsForOwner('APP', 'app'), false);
  assert.strictEqual(useUserObjectsForOwner('APP', 'OUTRO'), false);
  assert.strictEqual(useUserObjectsForOwner('', ''), false);
  passed++;
}

console.log(`${passed} passed`);
