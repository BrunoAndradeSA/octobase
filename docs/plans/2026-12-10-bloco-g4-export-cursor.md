# Bloco G4 — Exportação em streaming por cursor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Exportar todas as linhas de um resultado por cursor no processo principal, sem materializar o array no renderer nem no IPC, com progresso e cancelamento.

**Architecture:** `writeResultFile` passa a consumir `Iterable | AsyncIterable` de linhas e reporta progresso/cancelamento por `AbortSignal`. O main resolve `sessionId`/`cursorId` no `ResultCursorRegistry`, itera o `ResultPager` em páginas de 200, sanitiza cada lote e grava no mesmo pipeline de formatos. O renderer só envia o cursor e recebe eventos de progresso.

**Tech Stack:** TypeScript, Node streams, Electron IPC, React.

**Spec:** Auditoria de 2026-12-09, Bloco G, item G4.

## Global Constraints

- Sem novas dependências.
- O arquivo continua sendo gravado em `.part` + rename atômico.
- Cursor pertence à sessão; `sessionId`/`cursorId` são validados no main.
- Cancelamento remove o `.part` e fecha o cursor.
- Progresso é informativo e não bloqueia a UI.

## Review Focus

- Cursor sem mais páginas encerra o arquivo corretamente em CSV/JSON/XML/HTML.
- Cancelamento no meio não deixa `.part` nem substitui destino existente.
- Cursor expirado/busy devolve erro claro e não corrompe a sessão.
- Exportação por array (sem cursor) continua funcionando.
- JSON/XML mantêm valor bruto; CSV/HTML mantêm a máscara do grid.

---

### Task 1: Writer com linhas assíncronas, progresso e cancelamento

**Files:**
- Modify: `electron/result-export.ts`
- Test: `electron/tests/result-export.test.js`

- [x] **Step 1: Teste de AsyncIterable + progresso.**
- [x] **Step 2: Teste de cancelamento sem `.part`.**
- [x] **Step 3: Implementar `Iterable | AsyncIterable`, `AbortSignal` e `onProgress`.**
- [x] **Step 4: Rodar `npm run test:result-export`; Expected: `result-export: ok`.**

### Task 2: IPC de cursor, progresso e cancelamento

**Files:**
- Modify: `electron/main.ts`, `electron/preload.ts`, `electron/ipcSchema.ts`, `src/types/octobaseApi.ts`, `electron/tests/ipc-schema.test.js`

- [x] **Step 1: `results:exportFile` aceita `sessionId`/`cursorId` e itera o pager.**
- [x] **Step 2: `results:exportProgress` e `results:cancelExport`.**
- [x] **Step 3: Validar schemas/contrato; Expected: `ipc-schema: ok (76 canais)`.**

### Task 3: UI de exportação por cursor

**Files:**
- Modify: `src/results/ExportMenu.tsx`, `src/results/ResultsPanel.tsx`, `src/App.tsx`, `src/styles/app.css`

- [x] **Step 1: Passar `sessionId`/`cursorId` do grid ao menu.**
- [x] **Step 2: Enviar cursor em vez do array quando disponível.**
- [x] **Step 3: Mostrar progresso e botão Cancelar.**
- [x] **Step 4: Limpar `more` na aba quando o cursor for consumido.**

### Task 4: Fechamento

- [x] **Step 1: `npm test`, typecheck, lint e build.**
- [x] **Step 2: Registrar decisão em `docs/GUIDELINES.md`.**
- [x] **Step 3: Merge na `main` e push.**
