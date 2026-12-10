'use strict';
/* SSR do renderer SVG do DER (Task 6). O componente não pode tocar em
   window/document/ResizeObserver durante o render; este teste falha se tocar. */
const assert = require('assert');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { SchemaDiagram } = require('../../.tmp/diagramrender/diagram/SchemaDiagram.js');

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

const wideColumns = Array.from({ length: 60 }, (_, index) => col(
  `C${String(index).padStart(2, '0')}`,
  { type: index % 2 === 0 ? 'NUMBER(12,2)' : 'VARCHAR2(40)', pk: index === 59, fk: index === 0 },
));

/* Fixture de Task 4 (DEPT/EMP + isolada) com a tabela WIDE de 60 colunas. */
const diagram = {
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
    tbl('WIDE', wideColumns, { primaryKey: ['C59'] }),
    tbl('ISOLATED', [col('X', { type: 'DATE' })]),
  ],
  relations: [
    rel('FK_EMP_DEPT', 'EMP', 'DEPT', ['DEPTNO'], ['DEPTNO']),
    rel('FK_WIDE_SELF', 'WIDE', 'WIDE', ['C00'], ['C59']),
  ],
  warnings: [],
  fetchedAt: 1,
};

const html = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram,
  selected: 'EMP',
  onSelect: () => {},
  focusToken: 1,
  query: '',
  viewport: { width: 1200, height: 800 },
}));

assert.match(html, /EMP/);
assert.match(html, /DEPT/);
assert.match(html, />PK</);
assert.match(html, />FK</);
assert.match(html, /SEM RELACIONAMENTOS/);
assert.match(html, /\+12 colunas/);
assert.match(html, /class="der-edge/);

/* Estrutura acessível e SSR-safe. */
function viewScale(markup) {
  const match = /scale\(([^)]+)\)/.exec(markup);
  assert.ok(match, 'scale do scene no markup');
  const value = Number(match[1]);
  assert.ok(Number.isFinite(value), `scale inválido: ${match[1]}`);
  return value;
}

function cardTag(markup, name) {
  const match = new RegExp(`<g class="der-card"[^>]*data-table="${name}"[^>]*>`).exec(markup);
  assert.ok(match, `card ${name} no markup`);
  return match[0];
}

assert.match(html, /class="der-stage"/);
assert.match(html, /data-intro="true"/);
assert.match(html, /role="region"/);
assert.match(html, /aria-label="Diagrama ER do schema SCOTT"/);
assert.match(html, /aria-describedby="/);
assert.match(html, /índice de tabelas na barra lateral/);
assert.match(html, /role="group"/);
assert.match(html, /class="der-card__focus"/);
assert.ok(viewScale(html) >= 0.55, `fixture principal deve mostrar colunas (k=${viewScale(html)})`);
assert.doesNotMatch(html, /foreignObject/);

/* Os pontos dos labels vêm do plano do layout, não da viewport: mudar o
   tamanho do stage (que muda o fit/zoom) não pode reposicionar os labels.
   O DER só rotula as variantes join/call/declares; use um grafo de joins. */
const joinDiagram = {
  owner: 'SCOTT',
  variant: 'join',
  view: { owner: 'SCOTT', name: 'V_JOIN' },
  tables: [
    tbl('A', [col('ID')], { label: 'A' }),
    tbl('B', [col('ID')], { label: 'B' }),
  ],
  relations: [
    { ...rel('J1', 'A', 'B', ['ID'], ['ID']), kind: 'join', joinType: 'INNER', label: 'A.ID = B.ID' },
    { ...rel('J2', 'A', 'B', ['ID'], ['ID']), kind: 'join', joinType: 'LEFT', label: 'A.ID = B.ID' },
  ],
  warnings: [],
  fetchedAt: 1,
};
function labelPoints(markup) {
  return [...markup.matchAll(/<text class="der-edge__label-text" x="([^"]+)" y="([^"]+)"/g)]
    .map(match => `${match[1]},${match[2]}`)
    .sort();
}
function renderJoin(viewport) {
  return renderToStaticMarkup(React.createElement(SchemaDiagram, {
    diagram: joinDiagram,
    selected: null,
    onSelect: () => {},
    focusToken: 0,
    query: '',
    viewport,
    variant: 'join',
  }));
}
const joinHtml = renderJoin({ width: 1200, height: 800 });
const joinWide = renderJoin({ width: 1600, height: 1000 });
assert.ok(labelPoints(joinHtml).length >= 2, 'labels de aresta no grafo de joins');
assert.deepStrictEqual(labelPoints(joinWide), labelPoints(joinHtml));

/* Pattern do grid: id sanitizado e efetivamente usado pelo canvas. */
const patternTag = /<pattern\b[^>]*\bid="([^"]+)"[^>]*>/.exec(html);
assert.ok(patternTag, 'pattern do grid presente');
const patternId = patternTag[1];
assert.match(patternId, /^der-grid-/);
assert.doesNotMatch(patternId, /:/);
assert.ok(
  html.includes(`fill="url(#${patternId})"`),
  'canvas deve referenciar o pattern pelo id',
);

/* Cards: label completo, seleção/conexão/atenuação e aria-current. */
assert.match(cardTag(html, 'EMP'), /aria-label="Tabela EMP, 4 colunas, 1 relação"/);
assert.match(cardTag(html, 'DEPT'), /aria-label="Tabela DEPT, 2 colunas, 1 relação"/);
assert.match(cardTag(html, 'EMP'), /aria-current="true"/);
assert.match(cardTag(html, 'EMP'), /data-selected="true"/);
assert.match(cardTag(html, 'EMP'), /data-connected="true"/);
assert.doesNotMatch(cardTag(html, 'EMP'), /data-dimmed="true"/);
assert.match(cardTag(html, 'DEPT'), /data-connected="true"/);
assert.doesNotMatch(cardTag(html, 'DEPT'), /data-selected="true"/);
assert.match(cardTag(html, 'WIDE'), /data-dimmed="true"/);
assert.match(cardTag(html, 'ISOLATED'), /data-dimmed="true"/);

/* Arestas aria-hidden e +N como role=button focável (colapsado). */
const edgesTag = /<g class="der-edges"[^>]*>/.exec(html);
assert.ok(edgesTag, 'grupo de arestas presente');
assert.match(edgesTag[0], /aria-hidden="true"/);
const moreTag = /<g class="der-card__more"[^>]*>/.exec(html);
assert.ok(moreTag, 'linha +N presente');
assert.match(moreTag[0], /role="button"/);
assert.match(moreTag[0], /tabindex="0"/);
assert.match(moreTag[0], /aria-expanded="false"/);
assert.match(moreTag[0], /aria-label="Mostrar mais 12 colunas de WIDE"/);
assert.match(html, /class="der-card__more-hit"[^>]*height="30"/);
assert.match(html, /class="der-card__more-hit-touch"[^>]*height="44"/);
assert.match(html, /class="der-card__more-visual"/);
assert.doesNotMatch(html, /Recolher colunas de/);

/* Busca: acertos com data-match, demais com data-dim. */
const searched = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram,
  selected: null,
  onSelect: () => {},
  focusToken: 0,
  query: 'EMP',
  viewport: { width: 1200, height: 800 },
}));
assert.match(searched, /data-match="true"/);
assert.match(searched, /data-dim="true"/);

/* Nomes longos, coluna virtual, comentário e FK desabilitada. */
const longParent = 'PARENT_TABLE_WITH_A_VERY_LONG_NAME';
const longColumn = 'IDENTIFICADOR_MUITO_LONGO';
const details = {
  owner: 'SCOTT',
  tables: [
    tbl(longParent, [
      col(longColumn, {
        type: 'TIMESTAMP(6) WITH TIME ZONE',
        nullable: false,
        pk: true,
        virtual: true,
      }),
      col('X', { type: 'NUMBER' }),
    ], { primaryKey: [longColumn], comment: 'Tabela de exemplo' }),
    tbl('CHILD', [
      col('ID', { type: 'NUMBER', nullable: false, pk: true }),
      col('PARENT_ID', { type: 'NUMBER', fk: true }),
    ], { primaryKey: ['ID'] }),
  ],
  relations: [
    rel('FK_CHILD_PARENT', 'CHILD', longParent, ['PARENT_ID'], [longColumn], { disabled: true }),
  ],
  warnings: [],
  fetchedAt: 1,
};
const detailsHtml = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram: details,
  selected: null,
  onSelect: () => {},
  focusToken: 0,
  query: '',
  viewport: { width: 1200, height: 800 },
}));
assert.match(detailsHtml, /der-edge--disabled/);
assert.match(detailsHtml, /data-virtual="true"/);
assert.match(detailsHtml, /…/);
assert.match(detailsHtml, /der-card__comment/);

/* LOD §5.6: k < 0.55 não cria linhas de coluna, mas headers/cards continuam. */
const lodHtml = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram,
  selected: 'EMP',
  onSelect: () => {},
  focusToken: 1,
  query: '',
  viewport: { width: 900, height: 600 },
}));
const lodScale = viewScale(lodHtml);
assert.ok(lodScale < 0.55 && lodScale >= 0.25, `LOD esperado entre 0.25 e 0.55; k=${lodScale}`);
assert.match(lodHtml, /class="der-card"/);
assert.match(lodHtml, /class="der-card__head"/);
assert.match(lodHtml, /class="der-card__name"/);
assert.match(lodHtml, /<\/title>EMP<\/text>/);
assert.doesNotMatch(lodHtml, /class="der-card__row"/);
assert.doesNotMatch(lodHtml, /class="der-card__more"/);
assert.doesNotMatch(lodHtml, /\+12 colunas/);
assert.doesNotMatch(lodHtml, />PK</);
assert.match(lodHtml, /class="der-edge/);

/* k < 0.25: nome do header some, mas o card e o aria-label continuam. */
const overviewHtml = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram,
  selected: 'EMP',
  onSelect: () => {},
  focusToken: 1,
  query: '',
  viewport: { width: 400, height: 300 },
}));
const overviewScale = viewScale(overviewHtml);
assert.ok(overviewScale < 0.25, `overview esperado abaixo de 0.25; k=${overviewScale}`);
assert.match(overviewHtml, /class="der-card"/);
assert.doesNotMatch(overviewHtml, /class="der-card__name"/);
assert.match(overviewHtml, /aria-label="Tabela EMP, 4 colunas, 1 relação"/);
assert.doesNotMatch(overviewHtml, /class="der-card__row"/);

/* Ultra-LOD §8: abaixo de 0.25 o card esconde header/divisor (mantém corpo,
   moldura — feedback de estado — e foco) e a aresta vira linha + hit (sem
   crow's foot/parent tick), para reduzir o DOM em schemas grandes. */
assert.doesNotMatch(overviewHtml, /class="der-card__head"/);
assert.doesNotMatch(overviewHtml, /class="der-card__divider"/);
assert.match(overviewHtml, /class="der-card__bg"/);
assert.match(overviewHtml, /class="der-card__frame"/);
assert.match(overviewHtml, /class="der-card__focus"/);
assert.doesNotMatch(overviewHtml, /class="der-edge__foot"/);
assert.doesNotMatch(overviewHtml, /class="der-edge__tick"/);
assert.match(overviewHtml, /class="der-edge__line"/);

/* Diagrama vazio não pode quebrar o render SSR. */
const empty = renderToStaticMarkup(React.createElement(SchemaDiagram, {
  diagram: { owner: 'SCOTT', tables: [], relations: [], warnings: [], fetchedAt: 1 },
  selected: null,
  onSelect: () => {},
  focusToken: 0,
  query: '',
  viewport: { width: 800, height: 600 },
}));
assert.match(empty, /class="der-stage"/);
assert.doesNotMatch(empty, /der-card/);

console.log('diagram-render: ok');
