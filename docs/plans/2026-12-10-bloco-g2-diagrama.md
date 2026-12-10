# Bloco G2 — Render do diagrama Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduzir o custo de pan/zoom/drag do Diagram Window, separando posições manuais do layout base e impedindo que o stagger de entrada se repita quando cards voltam do culling.

**Architecture:** O layout geométrico (colunas visíveis, seções, bounds e rotas) é calculado uma vez por diagrama/expansão/modo. Posições manuais são aplicadas em uma camada pura separada, que reutiliza os objetos de card não movidos e recalcula apenas as arestas afetadas. A animação de entrada fica restrita ao primeiro paint do stage.

**Tech Stack:** TypeScript, React 18, SVG, testes Node/SSR existentes (`test:der`).

**Spec:** Auditoria de 2026-12-09, Bloco G, item G2 (render do diagrama).

## Global Constraints

- Não adicionar dependências.
- O componente deve continuar SSR-safe (sem `window`/`document` no render).
- `buildSchemaDiagramLayout` continua determinístico e puro.
- Respeitar `prefers-reduced-motion`.
- Comentários e mensagens em português.

## Review Focus

- Drag com culling ativo: apenas o card arrastado deve mudar de posição; cards fora da viewport não podem reanimar.
- Posições parciais salvas: cards sem posição usam o layout base; cards com posição usam a posição salva.
- Diagrama vazio e diagrama sem relações continuam renderizando sem erro.
- Arestas incidentes no card movido acompanham a nova posição; arestas não incidentes permanecem visualmente iguais.
- `prefers-reduced-motion` continua desligando as animações.

---

### Task 1: Aplicador puro de posições manuais

**Files:**
- Modify: `src/diagram/layout.ts`
- Test: `electron/tests/diagram-layout.test.js`

**Interfaces:**
- Produces: `applySchemaDiagramPositions(layout: SchemaDiagramLayout, relations: readonly SchemaDiagramRelation[], positions: ReadonlyMap<string, { x: number; y: number }>): SchemaDiagramLayout`

- [ ] **Step 1: Write the failing test**

Adicionar ao fim de `electron/tests/diagram-layout.test.js`:

```js
const positionBase = buildSchemaDiagramLayout(dgm(
  [
    tbl('A', [col('ID', { pk: true })], { primaryKey: ['ID'] }),
    tbl('B', [col('A_ID', { fk: true })]),
  ],
  [rel('FK_B_A', 'B', 'A', ['A_ID'], ['ID'])],
));
const movedA = applySchemaDiagramPositions(
  positionBase,
  [rel('FK_B_A', 'B', 'A', ['A_ID'], ['ID'])],
  new Map([['A', { x: 500, y: 120 }]]),
);
assert.strictEqual(movedA.tables.get('A').rect.x, 500);
assert.strictEqual(movedA.tables.get('A').rect.y, 120);
assert.strictEqual(movedA.tables.get('B'), positionBase.tables.get('B'));
assert.notStrictEqual(movedA.tables.get('A'), positionBase.tables.get('A'));
assert.notStrictEqual(positionBase.tables.get('A').rect.x, 500);
assert.strictEqual(movedA.sections.length, 0);
assert.strictEqual(movedA.edges.length, 1);
assert.notStrictEqual(movedA.edges[0].path, positionBase.edges[0].path);
const unchanged = applySchemaDiagramPositions(positionBase, [], new Map());
assert.strictEqual(unchanged, positionBase);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:diagram-layout`
Expected: FAIL because `applySchemaDiagramPositions` is not exported.

- [ ] **Step 3: Implement the pure applicator**

Em `src/diagram/layout.ts`, exportar a função depois de `buildSchemaDiagramLayout`:

```ts
export function applySchemaDiagramPositions(
  layout: SchemaDiagramLayout,
  relations: readonly SchemaDiagramRelation[],
  positions: ReadonlyMap<string, { x: number; y: number }>,
): SchemaDiagramLayout {
  if (positions.size === 0) return layout;
  let changed = false;
  const tables = new Map(layout.tables);
  for (const [name, position] of positions) {
    const table = tables.get(name);
    if (!table) continue;
    if (table.rect.x === position.x && table.rect.y === position.y) continue;
    tables.set(name, {
      ...table,
      rect: { ...table.rect, x: position.x, y: position.y },
    });
    changed = true;
  }
  if (!changed) return layout;
  const internal = relations.filter(
    relation => tables.has(relation.source) && tables.has(relation.target),
  );
  const drafts = buildEdges(internal, tables);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const table of tables.values()) {
    minX = Math.min(minX, table.rect.x);
    minY = Math.min(minY, table.rect.y);
    maxX = Math.max(maxX, table.rect.x + table.rect.w);
    maxY = Math.max(maxY, table.rect.y + table.rect.h);
  }
  return {
    tables,
    edges: drafts.map(draft => draft.edge),
    sections: [],
    bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:diagram-layout`
Expected: `diagram-layout: ok`

- [ ] **Step 5: Commit**

```bash
git add src/diagram/layout.ts electron/tests/diagram-layout.test.js
git commit -m "perf(diagram): aplica posições manuais sem refazer o layout"
```

---

### Task 2: Separar layout base das posições no componente

**Files:**
- Modify: `src/diagram/SchemaDiagram.tsx`

**Interfaces:**
- Consumes: `applySchemaDiagramPositions` da Task 1.

- [ ] **Step 1: Trocar o `useMemo` de layout**

Substituir o bloco atual por:

```tsx
const baseLayout = useMemo(
  () => buildSchemaDiagramLayout(diagram, {
    expandedTables: expanded,
    layout: layoutMode,
  }),
  [diagram.tables, diagram.relations, expanded, layoutMode],
);
const layout = useMemo(
  () => manualPositions.size > 0
    ? applySchemaDiagramPositions(baseLayout, diagram.relations, manualPositions)
    : baseLayout,
  [baseLayout, diagram.relations, manualPositions],
);
```

Adicionar `applySchemaDiagramPositions` ao import de `./layout`.

- [ ] **Step 2: Rodar os testes de diagrama**

Run: `npm run test:der`
Expected: todos os scripts de diagrama passam, incluindo SSR e layouts.

- [ ] **Step 3: Commitar**

```bash
git add src/diagram/SchemaDiagram.tsx
git commit -m "perf(diagram): memoiza layout base e aplica posições à parte"
```

---

### Task 3: Animação de entrada só no primeiro paint

**Files:**
- Modify: `src/diagram/SchemaDiagram.tsx`
- Modify: `src/styles/diagram.css`
- Test: `electron/tests/diagram-render.test.js`

- [ ] **Step 1: Write the failing test**

Em `electron/tests/diagram-render.test.js`, depois de `assert.match(html, /class="der-stage"/);`:

```js
assert.match(html, /data-intro="true"/);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:diagram-render`
Expected: FAIL porque o stage ainda não tem `data-intro`.

- [ ] **Step 3: Implementar o estado de intro**

Em `SchemaDiagram.tsx`, adicionar estado/efeito:

```tsx
const [intro, setIntro] = useState(true);
useEffect(() => {
  if (!intro) return;
  const timer = window.setTimeout(() => setIntro(false), 900);
  return () => window.clearTimeout(timer);
}, [intro]);
```

No `<div>` do stage, adicionar `data-intro={intro ? 'true' : undefined}`.

- [ ] **Step 4: Restringir o CSS ao intro**

Em `src/styles/diagram.css`:
- remover `animation`/`animation-delay` de `.der-card` e `animation` de `.der-edge`;
- adicionar:

```css
.der-stage[data-intro='true'] .der-card {
  animation: der-card-in var(--t-slow) var(--ease-spring) backwards;
  animation-delay: calc(var(--i, 0) * 18ms);
}

.der-stage[data-intro='true'] .der-edge {
  animation: der-edge-in 260ms var(--ease-soft) 120ms backwards;
}
```

- no bloco `prefers-reduced-motion`, incluir os seletores com escopo para manter `animation: none`.

- [ ] **Step 5: Rodar testes e verificação**

Run: `npm run test:diagram-render`
Expected: passa com `data-intro="true"` no SSR.

- [ ] **Step 6: Commitar**

```bash
git add src/diagram/SchemaDiagram.tsx src/styles/diagram.css electron/tests/diagram-render.test.js
git commit -m "perf(diagram): anima entrada apenas no primeiro paint"
```

---

### Task 4: Verificação final do G2

- [ ] **Step 1: Rodar a suíte de diagramas**

Run: `npm run test:der`
Expected: todos os scripts passam.

- [ ] **Step 2: Rodar typecheck, lint e build**

```bash
npm run typecheck
npm run lint
npm run build
```

Expected: todos verdes.

- [ ] **Step 3: Atualizar o registro de decisões**

Adicionar em `docs/GUIDELINES.md`, no registro de decisões recentes:

```md
- **2026-12-10 — G2 render do diagrama:** layout base memoizado separado das
  posições manuais; posições reutilizam cards não movidos e recalculam apenas
  as arestas; a animação de entrada ocorre só no primeiro paint.
```

- [ ] **Step 4: Commitar**

```bash
git add docs/GUIDELINES.md
git commit -m "docs: registra decisão do G2"
```
