'use strict';
/* SSR do painel DER (Task 7): header/estados de DiagramWindow e sidebar
   DiagramInfoPanel. O renderToStaticMarkup falha se o componente tocar em
   window/document durante o render. */
const assert = require('assert');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { DiagramWindow } = require('../../.tmp/diagrampanels/diagram/DiagramWindow.js');
const { DiagramInfoPanel } = require('../../.tmp/diagrampanels/diagram/DiagramInfoPanel.js');

function col(name, options = {}) {
  return {
    name,
    type: options.type ?? 'NUMBER',
    nullable: options.nullable ?? true,
    virtual: options.virtual ?? false,
    pk: options.pk ?? false,
    fk: options.fk ?? false,
  };
}

function tbl(name, columns, options = {}) {
  return {
    name,
    comment: options.comment ?? null,
    columns,
    primaryKey: options.primaryKey ?? [],
    externalFkCount: options.externalFkCount ?? 0,
  };
}

function rel(id, source, target, sourceColumns, targetColumns, options = {}) {
  return {
    id,
    name: options.name ?? id,
    source,
    target,
    sourceColumns,
    targetColumns,
    disabled: options.disabled ?? false,
    validated: options.validated ?? true,
  };
}

/* Fixture de Task 4: DEPT/EMP, 2 tabelas e 1 relação interna. */
const data = {
  owner: 'SCOTT',
  tables: [
    tbl('DEPT', [
      col('DEPTNO', { type: 'NUMBER(2)', nullable: false, pk: true }),
      col('DNAME', { type: 'VARCHAR2(14)' }),
    ], { primaryKey: ['DEPTNO'], comment: 'Departamentos' }),
    tbl('EMP', [
      col('EMPNO', { type: 'NUMBER(4)', nullable: false, pk: true }),
      col('DEPTNO', { type: 'NUMBER(2)', fk: true }),
      col('HIREDATE', { type: 'DATE' }),
      col('SAL', { type: 'NUMBER(7,2)' }),
    ], { primaryKey: ['EMPNO'] }),
  ],
  relations: [
    rel('FK_EMP_DEPT', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO']),
  ],
  warnings: [],
  fetchedAt: 1,
};

/* O header precisa continuar com 1 relação; a sidebar ganha a FK desabilitada
   exigida por §5.8 sem mudar a contagem usada na asserção do header. */
const sidebarData = {
  ...data,
  relations: [
    ...data.relations,
    rel('FK_EMP_DEPT_DISABLED', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO'], { disabled: true }),
  ],
};

function diagram(state = {}) {
  return {
    owner: 'SCOTT',
    data,
    loading: false,
    error: null,
    fetchedAt: 1,
    stale: false,
    selected: null,
    focusToken: 0,
    ...state,
  };
}

const html = renderToStaticMarkup(React.createElement(DiagramWindow, {
  owner: 'SCOTT',
  connectionName: 'DEV',
  session: { user: 'SCOTT', db: 'ORCL' },
  diagram: diagram({
    stale: true,
    selected: 'EMP',
    focusToken: 1,
  }),
  serverKilled: false,
  onRefresh() {},
  onSelect() {},
  onFocusTable() {},
}));

/* Header §5.3. */
assert.match(html, /SCOTT · 2 tabelas · 1 relação/);
assert.match(html, />Modelo</);
assert.match(html, /desatualizado/);
assert.match(html, /Filtrar tabela ou coluna/);
assert.match(html, />Atualizar</);
assert.match(html, /class="der-header"/);
assert.match(html, /class="der-toolbar"/);
assert.match(html, /aria-busy="false"/);

/* Dados carregados renderizam o SVG da Task 6. */
assert.match(html, /class="der-stage"/);
assert.match(html, /aria-label="Diagrama ER do schema SCOTT"/);

/* Sidebar §5.8. */
const sidebarHtml = renderToStaticMarkup(React.createElement(DiagramInfoPanel, {
  owner: 'SCOTT',
  connectionName: 'DEV',
  diagram: diagram({
    data: sidebarData,
    selected: 'EMP',
  }),
  onSelect() {},
  onFocusTable() {},
  onOpenSql() {},
}));

assert.match(sidebarHtml, /EMP · 4 colunas/);
assert.match(sidebarHtml, /PK EMPNO/);
assert.match(sidebarHtml, /FK_EMP_DEPT/);
assert.match(sidebarHtml, /\(desabilitada\)/);
assert.match(sidebarHtml, /PK  chave primária/);
assert.match(sidebarHtml, /FK  chave estrangeira/);
assert.match(sidebarHtml, /Filtrar tabela/);
assert.match(sidebarHtml, /Ir para SQL Window/);
assert.match(sidebarHtml, /class="panel der-sidebar"/);
assert.match(sidebarHtml, /class="der-index__row is-selected"/);
assert.match(sidebarHtml, /aria-current="true"/);

/* Estado vazio §5.9. */
const emptyData = { ...data, tables: [], relations: [] };
const emptyHtml = renderToStaticMarkup(React.createElement(DiagramWindow, {
  owner: 'SCOTT',
  connectionName: 'DEV',
  session: { user: 'SCOTT', db: 'ORCL' },
  diagram: diagram({ data: emptyData }),
  serverKilled: false,
  onRefresh() {},
  onSelect() {},
  onFocusTable() {},
}));
assert.match(emptyHtml, /Nenhuma tabela em SCOTT/);
assert.match(emptyHtml, /O Modelo lista apenas tabelas do usuário da conexão/);
assert.match(emptyHtml, /Atualizar/);

/* Refresh com dados na tela: busyline e canvas preservado, sem skeleton. */
const refreshingHtml = renderToStaticMarkup(React.createElement(DiagramWindow, {
  owner: 'SCOTT',
  connectionName: 'DEV',
  session: { user: 'SCOTT', db: 'ORCL' },
  diagram: diagram({ loading: true }),
  serverKilled: false,
  onRefresh() {},
  onSelect() {},
  onFocusTable() {},
}));
assert.match(refreshingHtml, /class="busyline"/);
assert.match(refreshingHtml, /class="der-stage"/);
assert.doesNotMatch(refreshingHtml, /class="der-skeleton"/);

/* Carga inicial: 3 skeletons de card, sem stage. */
const loadingHtml = renderToStaticMarkup(React.createElement(DiagramWindow, {
  owner: 'SCOTT',
  connectionName: 'DEV',
  session: { user: 'SCOTT', db: 'ORCL' },
  diagram: diagram({ data: null, loading: true, fetchedAt: null }),
  serverKilled: false,
  onRefresh() {},
  onSelect() {},
  onFocusTable() {},
}));
assert.strictEqual(
  (loadingHtml.match(/class="der-skeleton__card"/g) || []).length,
  3,
  'três skeletons de card',
);
assert.doesNotMatch(loadingHtml, /class="der-stage"/);
assert.match(loadingHtml, /Consultando o dicionário de SCOTT/);

/* Erro total §5.9. */
const errorHtml = renderToStaticMarkup(React.createElement(DiagramWindow, {
  owner: 'SCOTT',
  connectionName: 'DEV',
  session: { user: 'SCOTT', db: 'ORCL' },
  diagram: diagram({
    data: null,
    error: 'ORA-00942: table or view does not exist',
    fetchedAt: null,
  }),
  serverKilled: false,
  onRefresh() {},
  onSelect() {},
  onFocusTable() {},
}));
assert.match(errorHtml, /Falha ao ler o dicionário de SCOTT/);
assert.match(errorHtml, /ORA-00942/);
assert.match(errorHtml, /Tentar novamente/);
assert.match(errorHtml, /notice--danger/);

/* Sessão encerrada: banner e Atualizar desabilitado §5.9. */
const killedHtml = renderToStaticMarkup(React.createElement(DiagramWindow, {
  owner: 'SCOTT',
  connectionName: 'DEV',
  session: { user: 'SCOTT', db: 'ORCL' },
  diagram: diagram(),
  serverKilled: true,
  onRefresh() {},
  onSelect() {},
  onFocusTable() {},
}));
assert.match(killedHtml, /class="session-killed"/);
assert.match(killedHtml, /Conexão encerrada pelo servidor/);
const refreshTag = /<button[^>]*class="btn der-refresh"[^>]*>/.exec(killedHtml);
assert.ok(refreshTag, 'botão Atualizar no markup');
assert.match(refreshTag[0], /disabled/);

console.log('diagram-panels: ok');
