# Bloco G1-main — Decomposição do electron/main.ts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Decompor `electron/main.ts` (6.119 linhas, 78 canais IPC) por domínio sem mudar comportamento: o main vira wiring do processo (single instance, boot, shutdown e imports de efeito), com módulos coesos por área e guarda estrutural.

**Architecture:** O registro IPC com validação de origem/schema fica em `ipcRegistry.ts`; o núcleo de sessões Oracle em `oracleSessions.ts`, com ciclo de vida em `sessionLifecycle.ts`, identidade em `sessionIdentity.ts` e runtime de conexão/client em `connectionRuntime.ts`. O Explorer fica em `explorerService.ts`; catálogo/detalhes em `objectCatalog.ts`; saneamento de linhas em `rowSanitize.ts`; fetchers numéricos em `numberFetchers.ts`; texto SQL puro em `sqlText.ts`. O shell Electron fica em `appShell.ts` + `appState.ts`; o debugger em `debug/debugMain.ts`; e os canais IPC são agrupados por domínio (`executionIpc`, `editIpc`, `oracleMetadataIpc`, `sessionOpsIpc`, `explorerIpc`, `codeAssistantIpc`, `compileIpc`, `sqlFilesIpc`, `connectionsIpc`).

**Tech Stack:** TypeScript, Electron, node-oracledb, testes Node puros.

**Spec:** Auditoria de 2026-12-09/16, Bloco G, item G1 (espelha a decomposição do `App.tsx`). Invariantes em `docs/GUIDELINES.md` e `AGENTS.md`.

## Global Constraints

- Nenhuma mudança de comportamento, canal IPC, schema de payload ou semântica de sessão/transação.
- Nenhuma dependência nova.
- Ciclo de vida das sessões Oracle, cursores, LOBs, edição in-cell, debug e shutdown idêntico.
- `electron/main.ts` não pode voltar a registrar IPC nem definir domínios; o teste `test:main-structure` é a guarda.
- Cada etapa termina com `npm run typecheck` e `npm run lint`.

## Review Focus

- Sessão e transação por aba: commit/rollback, disconnect, fechamento de conexão e quit com sessões sujas.
- Execução: `executeScript`, splitter/binds, cursores paginados, exportação em streaming, DBMS_OUTPUT e edição in-cell.
- Debug: registro no load, `debugMain` mantém registry/deps/guardas e canais SYS.DBMS_DEBUG.
- Explorer/catálogo/Code Assistant: cache por conexão, sessão de metadata, resolução de objetos e compilação.
- Shell: single instance, re-exec Linux, Oracle Client thick, janela, menu, logger e lifecycle do renderer.

---

### Task 1: Núcleo, shell e debug

**Files:**
- Create: `electron/ipcRegistry.ts`, `electron/oracleSessions.ts`, `electron/sessionLifecycle.ts`, `electron/sessionIdentity.ts`, `electron/connectionRuntime.ts`, `electron/appState.ts`, `electron/appShell.ts`, `electron/debug/debugMain.ts`, `electron/sqlText.ts`, `electron/ipcUi.ts`
- Modify: `electron/main.ts`

- [x] **Step 1:** Extrair registro IPC com validação de origem/schema (`M18`).
- [x] **Step 2:** Extrair sessões Oracle, lifecycle, identidade e conexão transitória/client thick.
- [x] **Step 3:** Extrair shell/janela/boot para `appShell.ts` com estado em `appState.ts`.
- [x] **Step 4:** Extrair debugger (registry, deps, guardas) e canais `debug:*` para `debug/debugMain.ts`.
- [x] **Step 5:** `typecheck` verde.

### Task 2: Runtime de dados e Explorer

**Files:**
- Create: `electron/rowSanitize.ts`, `electron/numberFetchers.ts`, `electron/objectCatalog.ts`, `electron/explorerService.ts`
- Modify: `electron/main.ts`, `electron/oracleSessions.ts`

- [x] **Step 1:** Extrair saneamento de linhas/LOBs e fetchers NUMBER.
- [x] **Step 2:** Extrair catálogo/detalhes de objetos (estrutura, constraints, índices, DDL, dados, views, sequences, packages).
- [x] **Step 3:** Extrair serviço do Explorer/metadata lazy e cache por conexão.
- [x] **Step 4:** `typecheck` verde.

### Task 3: Canais IPC por domínio

**Files:**
- Create: `electron/executionIpc.ts`, `electron/editIpc.ts`, `electron/oracleMetadataIpc.ts`, `electron/sessionOpsIpc.ts`, `electron/explorerIpc.ts`, `electron/codeAssistantIpc.ts`, `electron/compileIpc.ts`, `electron/sqlFilesIpc.ts`, `electron/connectionsIpc.ts`, `electron/targetDraft.ts`
- Modify: `electron/main.ts`

- [x] **Step 1:** Extrair execução/cursores/exportação e edição in-cell/LOBs.
- [x] **Step 2:** Extrair metadados/detalhes de objetos, operações de sessão e Explorer.
- [x] **Step 3:** Extrair Code Assistant, compilação/drop e arquivos SQL/watch.
- [x] **Step 4:** Extrair conexões salvas, organização, abertura/teste e TNS.
- [x] **Step 5:** Main fica com wiring/boot/shutdown (~190 linhas) e imports de efeito; `typecheck` verde.

### Task 4: Guarda estrutural e fechamento

**Files:**
- Create: `electron/tests/main-structure.test.js`
- Modify: `package.json`, `scripts/run-tests.mjs`, `docs/GUIDELINES.md`

- [x] **Step 1:** Travar teto de linhas, proibir IPC/domínios no main e exigir marcadores dos módulos.
- [x] **Step 2:** Registrar `test:main-structure` no agregador.
- [x] **Step 3:** Rodar `npm test`, `npm run build` e smokes Electron (`test:g1-ui`, `test:g3-ui`).
