# Bloco G1 — Decomposição do App.tsx Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Decompor `src/App.tsx` por domínio sem mudar comportamento: componentes, tipos e helpers em módulos próprios; lógica de domínio em hooks; o App vira orquestração.

**Architecture:** O App continua sendo o compositor de estado/efeitos. Tipos de sessão/UI vivem em `src/app/types.ts`; helpers puros em `src/app/helpers.ts` e `src/app/objectMeta.ts`; o grid em `src/results/ResultGrid.tsx` + `gridModel.ts`; fonte/programa em `src/editor/`; detalhe em `src/results/ObjectDetailView.tsx`; chrome/mounts em `src/app/`. A fase 2 extrai os blocos de lógica do corpo do App para hooks com dependências explícitas (`useCompletion`, `useStatusFeed`, `useExplorer`, ...). A fase 3 extrai o render.

**Tech Stack:** TypeScript, React 18, Electron, Vite, testes Node puros.

**Spec:** Auditoria de 2026-12-09, Bloco G, item G1. Invariantes em `docs/GUIDELINES.md` e `AGENTS.md`.

## Global Constraints

- Nenhuma mudança de comportamento, IPC, schema de preferências ou transação por aba.
- Nenhuma dependência nova.
- Cada tarefa termina com `npm run typecheck`, `npm run lint`, testes relevantes e commit.
- O fechamento de fase roda `npm test`, `npm run build` e smoke Electron.
- `src/App.tsx` não pode voltar a definir componentes de domínio; o teste `test:app-structure` é a guarda.
- Sessão/transação continuam por aba; Command Window/DER/Program mantêm sessão própria.

## Review Focus

- Ciclo de vida de abas: abrir/fechar/reordenar e ativação não podem perder buffer, cursor ou transação.
- Sessão/transação: Commit/Rollback continuam na sessão da aba; fechar aba com transação mantém o diálogo.
- Explorer: contagens, grupos, busca e ações (editar/compilar/dropar) continuam por aba.
- Debug: Start/Continue/Step/Stop, breakpoints e código externo não podem cruzar abas.
- Command Window/DER: continuam abrindo sessão própria e não criam conexão global.

---

### Task 1: Guarda estrutural e baseline

**Files:**
- Create: `electron/tests/app-structure.test.js`
- Modify: `package.json`, `scripts/run-tests.mjs`

- [x] **Step 1: Teste falhando** — App acima do teto e ainda definindo componentes.
- [x] **Step 2: Registrar `test:app-structure`** no agregador.
- [x] **Step 3: Baseline verde** — typecheck, lint e 83 scripts.

### Task 2: Tipos e helpers fora do App

**Files:**
- Create: `src/app/types.ts`, `src/app/helpers.ts`, `src/app/objectMeta.ts`
- Modify: `src/App.tsx`, `src/explorer/ExplorerPanel.tsx`, `src/state/appStore.ts`, `src/state/useTabs.ts`

- [x] **Step 1: Mover os 32 tipos** e atualizar consumidores.
- [x] **Step 2: Mover metadados de objeto** e helpers de IPC/formatação.
- [x] **Step 3: `typecheck` + `lint` verdes.**

### Task 3: Grid de resultados

**Files:**
- Create: `src/results/gridModel.ts`, `src/results/ResultGrid.tsx`
- Modify: `src/App.tsx`, `src/results/ResultsPanel.tsx`

- [x] **Step 1: Mover helpers/tipos do grid** (`asDate`, `numericColumns`, editor in-cell).
- [x] **Step 2: Mover `Cell`, `colKind`, `TypeGlyph`, `SortState` e `ResultGrid`.**
- [x] **Step 3: `typecheck` verde; `ResultsPanel` importa do módulo.**

### Task 4: Abas, fonte e programa

**Files:**
- Create: `src/sessions/SessionTabBar.tsx`
- Create: `src/editor/SourceView.tsx`, `src/editor/ProgramWindow.tsx`
- Modify: `src/App.tsx`, `src/results/ResultsPanel.tsx`

- [x] **Step 1: Mover `SessionTabBar` e `tabClock`.**
- [x] **Step 2: Mover `SourceView`/`CompileErrorList` e `SOURCE_LINE_CAP`.**
- [x] **Step 3: Mover `ProgramEditor`/`ProgramWindow`.**
- [x] **Step 4: `typecheck` verde.**

### Task 5: Detalhe, chrome e mounts

**Files:**
- Create: `src/results/ObjectDetailView.tsx`, `src/app/AppChrome.tsx`, `src/app/AppMounts.tsx`, `src/app/pure.ts`
- Modify: `src/App.tsx`, `src/results/ResultsPanel.tsx`

- [x] **Step 1: Mover `TableSectionView`/`ObjectDetailView` + lazy panels.**
- [x] **Step 2: Mover `TopbarActions`/`StatusBar`/`SidebarPanels`.**
- [x] **Step 3: Mover mounts e `sameStringLists`/`recordsEqual`.**
- [x] **Step 4: `test:app-structure` verde (App ≤ 8.500 linhas).**

### Task 6: Fechamento da fase 1

- [x] **Step 1: `npm test` completo.**
- [x] **Step 2: `npm run build` + smoke Electron.**
- [x] **Step 3: Commit e decisão em `docs/GUIDELINES.md`.**

### Task 7: Hook de completion (fase 2)

**Files:**
- Create: `src/editor/useCompletion.ts`
- Modify: `src/App.tsx`, `test:app-structure` (teto menor)

- [x] **Step 1: Mover refs/cache/loaders** (`keywordCache`/caches e os três loaders).
- [x] **Step 2: Manter a instalação dos providers e o efeito de troca de sessão.**
- [x] **Step 3: `typecheck` + testes de completion/object-navigation verdes.**

### Task 8: Hook de status (fase 2)

**Files:**
- Create: `src/app/useStatusFeed.ts`
- Modify: `src/App.tsx`

- [x] **Step 1: Mover `globalStatus` + `okFor/infoFor/failFor` + `ok/info/fail` + `noteExternalSqlChange`.**
- [x] **Step 2: Injetar `patchTab`, `activeTabIdRef` e `setGlobalStatus`.**
- [x] **Step 3: `typecheck` verde.**

### Task 9: Hook de Explorer (fase 2)

**Files:**
- Create: `src/explorer/explorerController.ts`
- Modify: `src/App.tsx`

- [x] **Step 1: Mover cargas (counts/group/search/objects) e sequências.**
- [x] **Step 2: Mover detalhe/fonte/ações (editar/compilar/dropar).**
- [x] **Step 3: Injetar `patchTab`, status, `openSourceEditor`, `openDebug...` e DDL.**
- [x] **Step 4: Testes de Explorer e `typecheck` verdes.**

### Task 10: Hook de Debug (fase 2)

**Files:**
- Create: `src/debug/debugController.ts`
- Modify: `src/App.tsx`

- [x] **Step 1: Mover estado do diálogo/externo, breakpoints e sequências.**
- [x] **Step 2: Mover Start/Continue/Step/Stop, OER, watches e código externo.**
- [x] **Step 3: Injetar `patchTab`, status, `compileProgram` e `api`.**
- [x] **Step 4: `test:debug-*` + `typecheck` verdes.**

### Task 11: Hooks de conexões/abas e resultados (fase 2)

**Files:**
- Create: `src/connections/useConnectionsController.ts`, `src/sessions/useTabsController.ts`, `src/results/resultsController.ts`, `src/editor/useSqlDocuments.ts`, `src/editor/useProgramController.ts`
- Modify: `src/App.tsx`

- [x] **Step 1: Diálogos/folders/import/export/password.**
- [x] **Step 2: Abrir/fechar/reordenar/executar/exportar.**
- [x] **Step 3: LOB/edição/commit/rollback.**
- [x] **Step 4: `typecheck` + testes de sessão/grid/LOB verdes.**

### Task 12: Render e fechamento do G1 (fase 3)

**Files:**
- Create: `src/app/AppView.tsx`
- Modify: `src/App.tsx`, `electron/tests/app-structure.test.js`

- [ ] **Step 1: Extrair o JSX para `AppView` com view-model tipado.**
  - Avaliado e revertido: o view-model tem 87 campos e a extração trocaria
    tipagem por um `any`; o render fica no App até haver um contrato tipado
    gerado. Registrado em `docs/GUIDELINES.md`.
- [x] **Step 2: Baixar o teto do `App.tsx` para 2.800 linhas** (atingido: ~2.519).
- [x] **Step 3: `npm test`, `npm run build`, smoke Electron.**
  - Smoke CDP de boot/render: 0 exceções.
  - Smoke E2E opt-in `test:g1-ui` contra Oracle Docker: conexão pela UI,
    Explorer (76 objetos; TABLE 9), `SELECT 42 ... FROM dual` no Monaco e grid
    com `1 42`; 0 erros no renderer.
- [x] **Step 4: `docs/GUIDELINES.md` + merge na `main`.**

---

## Verificação por fase

| Fase | Comandos |
|---|---|
| 1 | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` |
| 2 | idem + testes de completion/Explorer/Debug/sessão |
| 3 | idem + `xvfb-run -a npm run dev:electron` (smoke) |

## Fora de escopo

- Mudar contratos de IPC, schema de conexões/preferências ou semântica de transação.
- Redesenhar UI/CSS.
- Introduzir estado global novo.
