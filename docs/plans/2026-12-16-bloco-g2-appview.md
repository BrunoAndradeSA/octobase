# Bloco G2 — Render do App em AppView tipado Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Extrair o render principal de `src/App.tsx` para `src/app/AppView.tsx` com um view-model tipado (`AppViewModel`), sem mudar DOM, IPC, estado ou comportamento.

**Architecture:** O `App` permanece como orquestrador (estado, efeitos, refs, controladores e view-model). O `AppView` é presentational: recebe um único `vm: AppViewModel`, importa componentes de UI/ícones/diálogos lazy/helpers de apresentação e monta o layout. O contrato é agrupado por domínio em slices (`preferences`, `shell`, `workspace`, `program`, `dialogs`) com tipos explícitos e `SetState`/`Ref`/`PatchTab` compartilhados de `src/app/types.ts`.

**Tech Stack:** TypeScript, React 18, Vite, Electron, testes Node puros.

**Spec:** Auditoria de 2026-12-16, Bloco G, item G2 (adiado no G1 por perda de tipagem). Invariantes em `docs/GUIDELINES.md` e `AGENTS.md`.

## Global Constraints

- Nenhuma mudança de comportamento, DOM, IPC, schema ou transação por aba.
- Nenhuma dependência nova.
- O `AppView` não usa hooks de estado/efeito; cálculo e orquestração ficam no `App`.
- `src/App.tsx` não pode voltar a conter markup do shell; o teste `test:app-structure` é a guarda.
- `npm run typecheck` com `--noUnusedLocals` e `npm run lint` verdes.

## Review Focus

- Topbar/brand, banner do Oracle Client, sidebar, workspace, statusbar e todos os diálogos/popups renderizam com as mesmas condições e props.
- Lazy de `SettingsDialog`, `LobViewerDialog`, `CallModelPanel` e `ViewJoinDialog` preservado no AppView (chunks inalterados).
- Handlers e setters passados pelo `vm` mantêm identidade/comportamento; `pwConn` derivado no AppView a partir de `store` + `pwPrompt`.
- `renderProbe.bump('App')` continua no App; nenhum bump novo no AppView.

---

### Task 1: Contrato tipado e AppView

**Files:**
- Create: `src/app/AppView.tsx`
- Modify: `src/App.tsx`

- [x] **Step 1:** Extrair o JSX para `AppView` mantendo o markup idêntico.
- [x] **Step 2:** Declarar `AppViewModel` em slices tipados, sem `any`.
- [x] **Step 3:** Mover imports de UI/lazy/helpers para o AppView e limpar imports mortos do App.
- [x] **Step 4:** App renderiza `<AppView vm={viewModel} />`; `typecheck` e lint verdes.

### Task 2: Guarda estrutural e docs

**Files:**
- Modify: `electron/tests/app-structure.test.js`, `scripts/verify-brand-assets.mjs`, `docs/GUIDELINES.md`, `docs/plans/2026-12-14-bloco-g1-app-decomposition.md`

- [x] **Step 1:** Baixar teto do App para 1.750 linhas, proibir markup do shell, exigir `AppViewModel`/`AppView` e pureza do view.
- [x] **Step 2:** `verify-brand-assets` confere `<BrandMark>` no AppView.
- [x] **Step 3:** Registrar decisão no GUIDELINES e marcar Task 12 do G1 como concluída pelo G2.

### Task 3: Fechamento

- [x] **Step 1:** `npm test`, `npm run build` e smokes Electron (`test:g1-ui`, `test:g3-ui`).
- [x] **Step 2:** Commit na branch `bloco-g2` e fast-forward na `main` (sem push).
