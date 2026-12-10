# Bloco G3 — Seleção, cópia e freeze do grid Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Adicionar seleção de intervalo, cópia TSV/CSV com ou sem cabeçalho e congelamento de colunas ao grid de resultados, preservando virtualização, ordenação, paginação e edição.

**Architecture:** Um módulo puro `gridSelection` normaliza âncoras/foco, calcula o intervalo e serializa TSV/CSV. O grid guarda a seleção em estado, liga mouse/teclado a ela e aplica classes de seleção nas células. O freeze de colunas usa `position: sticky` com offsets derivados das larguras já congeladas; a coluna de número permanece fixa quando há colunas congeladas.

**Tech Stack:** React 18, TypeScript, SVG/HTML, testes Node puros (`test:grid-selection`).

**Spec:** Auditoria de 2026-12-09, Bloco G, item G3.

## Global Constraints

- Sem novas dependências.
- Virtualização, ordenação, paginação e edição existentes não podem regredir.
- Seleção e freeze são locais ao resultado; nova execução/aba limpa ambos.
- Cópia usa TSV por padrão; CSV com quoting RFC 4180.
- Acessibilidade: `aria-selected`, `aria-live` para o aviso de cópia e controles com `title`/`aria-label`.

## Review Focus

- Intervalo invertido (arrastar de baixo para cima/esquerda para direita).
- Cópia de NULL, texto com tab/quebra de linha, CSV com vírgula/aspas.
- Seleção após ordenar, trocar página ou nova execução.
- Freeze com larguras ainda não medidas e com colunas ordenadas.
- Cópia sem seleção usa a célula do cursor.

---

### Task 1: Modelo puro de seleção e cópia

**Files:**
- Create: `src/results/gridSelection.ts`
- Create: `electron/tests/grid-selection.test.js`
- Modify: `package.json` (script `test:grid-selection`)
- Modify: `scripts/run-tests.mjs`

**Interfaces:**
- `GridSelection = { anchor: GridCursor; focus: GridCursor }`
- `GridRange = { top: number; bottom: number; left: number; right: number }`
- `startGridSelection(cell)`, `extendGridSelection(selection, cell)`, `selectAllGrid(rows, cols)`, `gridSelectionRange(selection)`, `clampGridSelection(selection, rows, cols)`, `isGridCellSelected(range, row, col)`, `selectionDelimitedText(rows, columns, range, { format, header })`

- [x] **Step 1: Write the failing tests** cobrindo intervalo invertido, clamp, select all, TSV com/sem header, CSV quoting e NULL.
- [x] **Step 2: Run `npm run test:grid-selection`; Expected: FAIL (módulo ausente).**
- [x] **Step 3: Implementar o módulo puro.**
- [x] **Step 4: Rodar o teste; Expected: `grid-selection: ok`.**
- [x] **Step 5: Commit.**

---

### Task 2: Seleção por mouse/teclado e cópia

**Files:**
- Modify: `src/App.tsx`
- Create: `src/results/CopyMenu.tsx`
- Modify: `src/styles/app.css`

**Interfaces:**
- Usa `gridSelection` da Task 1.
- `CopyMenu` recebe `disabled` e `onCopy(format: 'tsv' | 'csv', header: boolean)`.

- [x] **Step 1: Estado `selection`, handlers de mousedown/mouseover/mouseup, Shift+clique, Shift+setas, Ctrl+A e Ctrl+C/Ctrl+Shift+C.**
- [x] **Step 2: Passar `selected` ao `Cell` e pintar `cell--selected` / `aria-selected`.**
- [x] **Step 3: Adicionar `CopyMenu` na toolbar com TSV/CSV e cabeçalho sim/não; fallback de clipboard.**
- [x] **Step 4: Rodar `npm run typecheck`, `npm run lint`, `npm run build`; Expected: verdes.**
- [x] **Step 5: Commit.**

---

### Task 3: Freeze de colunas

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/styles/app.css`

- [x] **Step 1: Estado `frozenCols`, reset no `resetToken`, offsets a partir de `widthsFor`.**
- [x] **Step 2: Aplicar `position: sticky`/`left` no `th` e nas células; congelar o `rownum` junto.**
- [x] **Step 3: Adicionar botões “Congelar até o cursor” e “Descongelar” na toolbar.**
- [x] **Step 4: CSS de fundo/z-index para header, linha alternada, hover e NULL.**
- [x] **Step 5: Rodar `npm run typecheck`, `npm run lint`, `npm run build`; Expected: verdes.**
- [x] **Step 6: Commit.**

---

### Task 4: Fechamento do G3

- [x] **Step 1: Rodar `npm test` completo; Expected: todos os scripts passam.**
- [x] **Step 2: Atualizar `docs/GUIDELINES.md` com a decisão do G3.**
- [x] **Step 3: Commit e merge de `bloco-g` em `main`; push.**
