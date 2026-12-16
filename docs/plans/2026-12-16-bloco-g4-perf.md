# Bloco G4 — Instrumentação contínua de performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Tornar a instrumentação de performance contínua no app (produção inclusive) com métricas de render, boot, consulta e página, orçamentos centrais e detecção de violações, sem impacto perceptível.

**Architecture:** `src/debug/renderMetrics.ts` evolui de `RenderProbe` (só DEV) para `PerfProbe` contínuo: contagem de renders, `mark`/`elapsedSince`, `record`/`start` com `count/last/max/total/overBudget`, `snapshot()` JSON-safe com `budgets`, `metricBudgets` e `violations`. O singleton é exposto em `window.__octobasePerf` (e `window.__renderProbe`) por `src/main.tsx`. `App` registra marcos de boot e `boot.ready`; `useTabsController` registra `query.execute` e `query.page`. Orçamentos em `PERF_BUDGETS`/`METRIC_BUDGETS` (boot 2000 ms, query 1500 ms, página 1500 ms). O smoke `test:g3-ui` valida que os orçamentos contínuos estão presentes e sem violações.

**Tech Stack:** TypeScript/React, Vite, Electron/CDP, Node tests.

**Spec:** Auditoria de 2026-12-16, Bloco G, item G4 (instrumentação contínua e orçamentos de boot/query/página). Invariantes em `docs/GUIDELINES.md` e `AGENTS.md`.

## Global Constraints

- Sem nova dependência.
- Sem mudança de comportamento/UI ou contrato IPC; custo de instrumentação desprezível (Map por render, Map por métrica).
- Orçamentos são telemetria + gate de regressão: violações são registradas no probe e falham o smoke, sem derrubar a UI.
- Produção mantém o probe disponível (não é mais tree-shaken por `DEV`).

## Review Focus

- Boot: `boot.start` em `main.tsx`; `boot.ready` em `App` quando `storeReady` + `oracleClient` chegam, medido desde a navegação (`performance.now()`), incluindo parse/avaliação do bundle.
- Query: `query.execute` cobre sucesso e erro de `executeScript` no hook de abas; `query.page` cobre `loadResultRows` (inclusive erro) via `finally`.
- Renders: bump contínuo em `App`, `ConnectionSidebar`, `ExplorerPanel`, `SqlWorkspace`, `ResultsPanel`; `ExplorerPanel` mantém `DEV` apenas para diagnóstico existente.
- `snapshot()` é serializável e lista `violations` com `name/count/overBudget/max/budgetMs`.

---

### Task 1: PerfProbe contínuo e orçamentos

**Files:**
- Modify: `src/debug/renderMetrics.ts`, `electron/tests/render-metrics.test.js`

- [x] **Step 1:** Estender probe com timings, marcos, budget map, violações e relógio injetável; manter `createRenderProbe` compatível.
- [x] **Step 2:** Adicionar testes determinísticos de agregação, over-budget, marcos, `start` idempotente e reset.

### Task 2: Instrumentação do app

**Files:**
- Modify: `src/main.tsx`, `src/App.tsx`, `src/sessions/useTabsController.ts`, `src/connections/ConnectionSidebar.tsx`, `src/explorer/ExplorerPanel.tsx`, `src/editor/SqlWorkspace.tsx`, `src/results/ResultsPanel.tsx`

- [x] **Step 1:** Expor `window.__octobasePerf`/`__renderProbe` sempre e marcar `boot.start`.
- [x] **Step 2:** Registrar marcos de boot e `boot.ready` no App; sempre ativar bumps de render.
- [x] **Step 3:** Registrar `query.execute` e `query.page` no `useTabsController`.

### Task 3: Gate nos smokes e fechamento

**Files:**
- Modify: `scripts/g3-ui-smoke.cjs`, `README.md`, `docs/GUIDELINES.md`

- [x] **Step 1:** Validar `boot.ready`, `query.execute`, `query.page`, sem violações e renders ativos em build de produção.
- [x] **Step 2:** Rodar `npm test`, `npm run build`, `test:g3-ui`, `test:g1-ui` e `test:e2e`.
- [x] **Step 3:** Commit na branch `bloco-g4` e fast-forward na `main` (sem push).
