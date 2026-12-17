/** Testes de metadados puros do Explorer/detalhe:
 *  `src/app/objectMeta.ts` (rótulos DDL, tipos droppáveis, kind, status),
 *  `src/explorer/canonical.ts` (chave canônica + contagens) e
 *  `src/editor/sourceType.ts` (tipos compiláveis no Program Window).
 *  Rodar via: npm run test:object-meta (compila em .tmp/objectmeta). */
'use strict';
const assert = require('node:assert/strict');

const {
  programUnitLabel,
  isDropEnabledType,
  objectDdlLabel,
  objectKindOf,
  sectionErrors,
  propertyOf,
  objectDetailsStatus,
  explorerGroupCount,
  explorerTotalForRawCounts,
} = require('../../.tmp/objectmeta/src/app/objectMeta.js');
const {
  explorerGroupKey,
  canonicalTypeCounts,
} = require('../../.tmp/objectmeta/src/explorer/canonical.js');
const { isCompilableSourceType } = require('../../.tmp/objectmeta/src/editor/sourceType.js');
const {
  OBJECT_TYPES,
  TYPE_GROUP_LABEL,
  objectTypeMeta,
} = require('../../.tmp/objectmeta/src/explorer/objectTypes.js');
const { toObjectRow } = require('../../.tmp/objectmeta/src/app/helpers.js');

let passed = 0;

/* Chave canônica: PACKAGE BODY absorvido por PACKAGE; desconhecido → OUTROS. */
{
  assert.strictEqual(explorerGroupKey('TABLE'), 'TABLE');
  assert.strictEqual(explorerGroupKey('PACKAGE'), 'PACKAGE');
  assert.strictEqual(explorerGroupKey('PACKAGE BODY'), 'PACKAGE');
  assert.strictEqual(explorerGroupKey('java class'), 'OUTROS');
  passed++;
}

/* Contagens cruas agregadas pela chave canônica (PACKAGE + BODY somam). */
{
  const counts = canonicalTypeCounts({
    TABLE: 2,
    PACKAGE: 1,
    'PACKAGE BODY': 1,
    FOO: 3,
  });
  assert.strictEqual(counts.get('TABLE'), 2);
  assert.strictEqual(counts.get('PACKAGE'), 2);
  assert.strictEqual(counts.get('OUTROS'), 3);
  passed++;
}

/* Tipos compiláveis no Program Window (ALL_SOURCE), com normalização de caixa. */
{
  for (const t of ['PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY', 'TRIGGER', 'TYPE', 'TYPE BODY']) {
    assert.strictEqual(isCompilableSourceType(t), true, `${t} deveria ser compilável`);
    assert.strictEqual(isCompilableSourceType(t.toLowerCase()), true, `${t} minúsculo deveria ser compilável`);
  }
  for (const t of ['TABLE', 'VIEW', 'MATERIALIZED VIEW', 'SYNONYM', 'SEQUENCE']) {
    assert.strictEqual(isCompilableSourceType(t), false, `${t} não deveria ser compilável`);
  }
  passed++;
}

/* Rótulo pt-BR da unit no documento multi-unit (vocabulário §7.5). */
{
  assert.strictEqual(programUnitLabel('PACKAGE'), 'Cabeçalho');
  assert.strictEqual(programUnitLabel('PACKAGE BODY'), 'Corpo');
  assert.strictEqual(programUnitLabel('PROCEDURE'), 'PROCEDURE');
  passed++;
}

/* Tipos com DROP unificado pelo Explorer. */
{
  for (const t of ['TABLE', 'VIEW', 'MATERIALIZED VIEW', 'SYNONYM', 'PACKAGE', 'PACKAGE BODY',
    'PROCEDURE', 'FUNCTION', 'TRIGGER', 'TYPE', 'TYPE BODY', 'SEQUENCE', 'INDEX']) {
    assert.strictEqual(isDropEnabledType(t), true, `${t} deveria ser droppável`);
  }
  for (const t of ['LOB', 'JOB', 'SCHEDULER JOB', '', 'INDEXTYPE']) {
    assert.strictEqual(isDropEnabledType(t), false, `${t} não deveria ser droppável`);
  }
  passed++;
}

/* Rótulo DDL por tipo, com fallback para tipo fora do vocabulário. */
{
  assert.strictEqual(objectDdlLabel('TABLE'), 'Tabela');
  assert.strictEqual(objectDdlLabel('MATERIALIZED VIEW'), 'Visão materializada');
  assert.strictEqual(objectDdlLabel('PACKAGE BODY'), 'Corpo de package');
  assert.strictEqual(objectDdlLabel('TYPE BODY'), 'Corpo de type');
  assert.strictEqual(objectDdlLabel('JAVA CLASS'), 'JAVA CLASS');
  assert.strictEqual(objectDdlLabel(''), 'Objeto');
  passed++;
}

/* object_type → kind de detalhe; package body é absorvido pelo package. */
{
  assert.strictEqual(objectKindOf('PACKAGE'), 'PACKAGE');
  assert.strictEqual(objectKindOf('PACKAGE BODY'), 'PACKAGE');
  assert.strictEqual(objectKindOf('TABLE'), 'TABLE');
  assert.strictEqual(objectKindOf('VIEW'), 'VIEW');
  assert.strictEqual(objectKindOf('SEQUENCE'), 'SEQUENCE');
  assert.strictEqual(objectKindOf('INDEX'), 'INDEX');
  assert.strictEqual(objectKindOf('PROCEDURE'), null);
  assert.strictEqual(objectKindOf('SYNONYM'), null);
  passed++;
}

/* sectionErrors: uma linha por seção/detalhe com erro, na ordem de exibição. */
{
  assert.deepStrictEqual(sectionErrors({
    structure: { error: 'e1' },
    data: { rows: [] },
    constraints: { error: 'e3' },
    indexes: undefined,
    tables: {},
    properties: {},
    model: { error: 'm' },
    ddl: { error: 'd' },
  }), ['e1', 'e3', 'm', 'd']);
  assert.deepStrictEqual(sectionErrors({}), []);
  passed++;
}

/* propertyOf: valor por nome, null para ausente/nulo, e número → texto. */
{
  const details = {
    properties: {
      rows: [
        { Propriedade: 'X', Valor: 'v1' },
        { Propriedade: 'Y', Valor: null },
        { Propriedade: 'Z', Valor: 5 },
      ],
    },
  };
  assert.strictEqual(propertyOf(details, 'X'), 'v1');
  assert.strictEqual(propertyOf(details, 'Y'), null);
  assert.strictEqual(propertyOf(details, 'Z'), '5');
  assert.strictEqual(propertyOf(details, 'W'), null);
  passed++;
}

/* Status de tabela: contagens por seção e aviso quando há erro. */
{
  const ok = objectDetailsStatus('TABLE', 'O', 'T', {
    structure: { rows: new Array(3) },
    data: { rows: new Array(2) },
    constraints: { rows: [] },
    indexes: { rows: [] },
    ddl: { text: 'x' },
  });
  assert.strictEqual(ok.tone, 'ok');
  assert.ok(ok.text.includes('3 coluna(s)'));
  assert.ok(ok.text.includes('2 linha(s)'));
  assert.ok(ok.text.includes('script'));

  const warn = objectDetailsStatus('TABLE', 'O', 'T', {
    structure: { error: 'boom' },
    ddl: { text: '' },
  });
  assert.strictEqual(warn.tone, 'warn');
  assert.ok(warn.text.includes('seção(ões) com erro'));
  passed++;
}

/* Status de package: cabeçalho carregado e corpo sob demanda. */
{
  const status = objectDetailsStatus('PACKAGE', 'O', 'P', {
    spec: 'create package p is\n  procedure run;\nend p;',
    body: undefined,
  });
  assert.strictEqual(status.tone, 'ok');
  assert.ok(status.text.includes('cabeçalho (3 linha(s))'));
  assert.ok(status.text.includes('corpo sob demanda'));
  passed++;
}

/* Contagem/total do recorte a partir das contagens cruas. */
{
  const raw = { TABLE: 2, VIEW: 3, 'PACKAGE BODY': 1, PACKAGE: 1 };
  assert.strictEqual(explorerGroupCount(raw, 'PACKAGE'), 2);
  assert.strictEqual(explorerGroupCount(raw, 'TABLE'), 2);
  assert.strictEqual(explorerGroupCount(raw, 'SEQUENCE'), 0);
  assert.strictEqual(explorerTotalForRawCounts('%', raw), 7);
  assert.strictEqual(explorerTotalForRawCounts('TABLE', raw), 2);
  assert.strictEqual(explorerTotalForRawCounts('PACKAGE', raw), 2);
  passed++;
}

/* Categoria Jobs: grupo próprio no fim, absorvendo o antigo SCHEDULER JOB. */
{
  assert.strictEqual(TYPE_GROUP_LABEL.jobs, 'Jobs');
  const meta = objectTypeMeta('JOB');
  assert.strictEqual(meta.label, 'Jobs');
  assert.strictEqual(meta.group, 'jobs');
  assert.strictEqual(meta.key, 'JOB');
  assert.strictEqual(OBJECT_TYPES.filter(t => t.key === 'JOB').length, 1);
  assert.strictEqual(OBJECT_TYPES.some(t => t.key === 'SCHEDULER JOB'), false);
  assert.strictEqual(OBJECT_TYPES[OBJECT_TYPES.length - 1].key, 'JOB');
  assert.strictEqual(objectTypeMeta('SCHEDULER JOB').key, 'JOB');
  assert.strictEqual(explorerGroupKey('SCHEDULER JOB'), 'JOB');
  passed++;
}

/* Job abre detalhe próprio (propriedades + script) e tem status descritivo. */
{
  assert.strictEqual(objectKindOf('JOB'), 'JOB');
  assert.strictEqual(objectKindOf('SCHEDULER JOB'), 'JOB');
  const loaded = objectDetailsStatus('JOB', 'APP', 'J1', {
    properties: { rows: [{ Propriedade: 'A' }, { Propriedade: 'B' }] },
    ddl: { text: 'BEGIN NULL; END;' },
  });
  assert.strictEqual(loaded.tone, 'ok');
  assert.ok(loaded.text.includes('2 propriedade(s)'));
  assert.ok(loaded.text.includes('script'));
  const pending = objectDetailsStatus('JOB', 'APP', 'J1', {
    properties: { rows: [] },
  });
  assert.ok(pending.text.includes('script sob demanda'));
  passed++;
}

/* Linha de job vinda do IPC vira ObjectRow com job booleano e kind. */
{
  const sched = toObjectRow(
    { owner: 'APP', name: 'J1', type: 'JOB', enabled: true, running: true, kind: 'scheduler' },
    '%',
  );
  assert.deepStrictEqual(sched, {
    owner: 'APP',
    name: 'J1',
    type: 'JOB',
    invalid: false,
    lastDdl: null,
    job: { kind: 'scheduler', enabled: true, running: true },
  });
  const legacy = toObjectRow(
    { owner: 'APP', name: '42', type: 'JOB', enabled: false, running: false, kind: 'legacy' },
    '%',
  );
  assert.deepStrictEqual(legacy.job, { kind: 'legacy', enabled: false, running: false });
  assert.strictEqual(legacy.name, '42');
  passed++;
}

/* Badge de status do job: glifo único (forma + tom) — running vence enabled. */
{
  const { jobStatusBadge } = require('../../.tmp/objectmeta/src/explorer/jobActions.js');
  assert.deepStrictEqual(jobStatusBadge({ kind: 'scheduler', enabled: true, running: true }), {
    tone: 'warn',
    icon: 'run',
    label: 'em execução',
    title: 'em execução',
  });
  assert.deepStrictEqual(jobStatusBadge({ kind: 'scheduler', enabled: true, running: false }), {
    tone: 'ok',
    icon: 'check',
    label: 'agendado',
    title: 'habilitado',
  });
  assert.deepStrictEqual(jobStatusBadge({ kind: 'legacy', enabled: false, running: false }), {
    tone: 'danger',
    icon: 'off',
    label: 'desabilitado',
    title: 'desabilitado',
  });
  passed++;
}

/* Textos e guarda das ações de job (menu de contexto e status bar). */
{
  const { jobRunBlockedMessage, jobActionSuccessMessage, jobActionErrorMessage } = require(
    '../../.tmp/objectmeta/src/explorer/jobActions.js',
  );
  const enabled = { owner: 'APP', name: 'J1', job: { kind: 'scheduler', enabled: true, running: false } };
  const disabled = { owner: 'APP', name: 'J1', job: { kind: 'legacy', enabled: false, running: false } };
  assert.strictEqual(jobRunBlockedMessage(enabled), null);
  assert.match(jobRunBlockedMessage(disabled), /desabilitado.*habilite antes/i);
  assert.strictEqual(jobActionSuccessMessage(enabled, 'enable'), 'Job APP.J1 habilitado.');
  assert.strictEqual(jobActionSuccessMessage(enabled, 'disable'), 'Job APP.J1 desabilitado.');
  assert.strictEqual(jobActionSuccessMessage(enabled, 'run'), 'Job APP.J1: execução imediata forçada.');
  assert.strictEqual(
    jobActionErrorMessage(enabled, 'run', 'ORA-27468: disabled'),
    'Erro ao executar o job APP.J1: ORA-27468: disabled',
  );
  assert.strictEqual(
    jobActionErrorMessage(disabled, 'enable', '   '),
    'Erro ao habilitar o job APP.J1: falha desconhecida',
  );
  passed++;
}

console.log(`object-meta: ${passed} passed`);
