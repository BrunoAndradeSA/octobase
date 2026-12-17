# Categoria Jobs no Explorer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adicionar a categoria "Jobs" ao Explorer, unificando jobs do scheduler (`user_scheduler_jobs`) e legados (`user_jobs`), com cor de status (verde=habilitado, vermelho=desabilitado, âmbar=em execução), detalhe em tabela de propriedades + aba Script, e menu de contexto com Habilitar/Desabilitar/Forçar execução.

**Architecture:** "Jobs" vira um grupo sintético `JOB` no Explorer. O backend resolve `type === 'JOB'` para as duas views de jobs (em vez de `*_OBJECTS`), devolvendo uma linha com `enabled`/`running`/`kind`. O detalhe reusa o padrão `properties`+`ddl` de Sequence/Índice (novo `ObjectKind` `'JOB'`). As ações rodam numa sessão transitória própria (conexão separada, nunca a sessão/transação da aba), com prompt de senha quando falta senha salva e commit na sessão transitória.

**Tech Stack:** TypeScript, React 18, Electron IPC, Oracle `DBMS_SCHEDULER`/`DBMS_JOB`, testes Node puros (`tsc` + `node electron/tests/*.test.js`).

**Spec:** Conversa de 2026-12-17 (grill-me) + invariantes em `docs/GUIDELINES.md` e `docs/DESIGN.md`.

## Decisões travadas (da entrevista)

- Scheduler **+** legados, em **lista única**.
- Legado mapeia `broken='N'`→verde / `broken='Y'`→vermelho; ações = `DBMS_JOB.BROKEN`.
- Verde = `enabled='TRUE'` (scheduler) / `broken='N'` (legado); **não** é "tem next_run_date".
- **Cor nunca no texto**: dot + chip de status (`--ok`/`--danger`/`--warn`), nome em cor normal (DESIGN.md §2/§7).
- Running (scheduler `state='RUNNING'`; legado `this_date is not null`) → dot `--warn` + texto "em execução".
- Clique → tabela de propriedades (conjunto completo) + aba Script (DDL).
- Script: scheduler `GET_DDL('PROCOBJ')`; legado reconstruído (`dbms_job.isubmit`).
- Grupo no fim da árvore; filtro de nome/expandir-tudo/contador com **mesmo comportamento**.
- Forçar execução: **assíncrono** no scheduler (`run_job use_current_session=>false`); legado é síncrono por natureza (`dbms_job.run`).
- Job desabilitado + run → erro claro + sugerir habilitar (não altera o estado).
- Confirmar **só** Desabilitar e Forçar execução (ConfirmDialog); Habilitar é ação direta.

## Global Constraints

- Sessão e transação por aba: ações de job rodam numa sessão transitória própria (conexão separada aberta/fechada pela chamada), **nunca** na sessão da aba — `DBMS_SCHEDULER`/`DBMS_JOB` confirmam a transação corrente implicitamente.
- O executor (`runJobActionOnConnection`) recebe a conexão transitória e faz commit explícito após a ação (necessário para `DBMS_JOB.BROKEN`); legado preserva `NEXT_DATE`; Forçar execução relê o estado no banco e recusa job desabilitado.
- Sem novas dependências.
- Listagem jobs limitada a `EXPLORER_MAX_LIMIT`; filtro de nome com `instr` (semântica literal de `%`/`_`), igual ao resto do Explorer.
- `JOB` e `SCHEDULER JOB` **saem** de `*_OBJECTS` (counts/listagem) para não duplicar a categoria.
- Comentários e mensagens em português; commits seguem o estilo do repo (`feat:`/`fix:`).

## Review Focus

- Job desabilitado + Forçar execução: o executor relê `enabled`/`broken` no banco e recusa com erro claro ("habilite antes"); a UI sugere habilitar e **não** altera o estado.
- Job legado: `dbms_job.run` é síncrono (bloqueia a aba) — o copy da ação e o feedback devem dizer "execução imediata" sem prometer assíncrono.
- `next_run_date` nulo (habilitado mas sem agenda): continua **verde** (o critério é `enabled`, não "agendado").
- Contagens: `*_OBJECTS` não pode mais devolver `JOB`/`SCHEDULER JOB`, senão o grupo aparece duplicado; o count do grupo `JOB` = scheduler + legados.
- Nome de legado é o número (`to_char(job)`); ordem por nome é textual — job "9" ordena antes de "10".

---

## Task 1: Queries de jobs (módulo puro no main)

**Files:**
- Create: `electron/explorerJobs.ts`
- Modify: `electron/explorerObjects.ts` (excluir JOB/SCHEDULER JOB do dicionário)
- Modify: `package.json`, `scripts/run-tests.mjs`
- Test: `electron/tests/explorer-jobs.test.js`

**Interfaces:**
- Produces: `buildExplorerJobsQuery({ name?, limit?, owner? }) → { sql, binds, usesUserObjects: true }`; `buildExplorerJobsCountQuery({ name? }) → { sql, binds }`; `JOB_GROUP_KEY = 'JOB'`.

- [ ] **Step 1:** Escrever `electron/tests/explorer-jobs.test.js` com asserts sobre o SQL gerado (contém `user_scheduler_jobs`, `user_jobs`, `to_char(job)`, `broken`, `order by`; e que `buildExplorerObjectsQuery` e `buildExplorerObjectCountsQuery` excluem `JOB`/`SCHEDULER JOB`).
- [ ] **Step 2:** Rodar para falhar: `npm run test:explorer-jobs` (script ainda inexistente → falha de módulo).
- [ ] **Step 3:** Implementar `buildExplorerJobsQuery` / `buildExplorerJobsCountQuery` em `electron/explorerJobs.ts`; adicionar `test:explorer-jobs` ao `package.json` e `scripts/run-tests.mjs`.
- [ ] **Step 4:** No `addBaseConditions` de `explorerObjects.ts`, adicionar `object_type not in ('JOB','SCHEDULER JOB')`. Rodar `npm run test:explorer-objects`.
- [ ] **Step 5:** Rodar `npm run test:explorer-jobs` → PASS; `git commit -m "feat: queries de jobs para a categoria Jobs do Explorer"`.

## Task 2: IPC de listagem/counts/batch com branch JOB

**Files:**
- Modify: `electron/explorerIpc.ts`, `electron/explorerService.ts`
- Test: `electron/tests/main-structure.test.js`

**Interfaces:**
- Consumes: `buildExplorerJobsQuery`, `buildExplorerJobsCountQuery`, `JOB_GROUP_KEY` (Task 1).
- Produces: `oracle:objects`/`oracle:objectCounts`/`oracle:objectsBatch` aceitam `type`/`types` contendo `'JOB'`, devolvendo linhas `{ owner, name, type: 'JOB', enabled, running, kind }`; `counts.JOB` = scheduler + legados.

- [ ] **Step 1:** Em `explorerService.readExplorerCounts`, somar `buildExplorerJobsCountQuery` ao map sob `'JOB'` (respeitando `name`).
- [ ] **Step 2:** Em `explorerIpc` handler `oracle:objects`, quando `normalizeExplorerType(type) === 'JOB'`, executar `buildExplorerJobsQuery` e mapear linhas para objetos; demais tipos seguem atual.
- [ ] **Step 3:** Em `oracle:objectCounts`, os counts já incluem `JOB` (via `readExplorerCounts`); total via `explorerTotalForType` já soma.
- [ ] **Step 4:** Em `oracle:objectsBatch`, se `types` incluir `'JOB'`, consultar jobs em paralelo e anexar as linhas ao resultado; remover `'JOB'` da lista repassada a `buildExplorerGroupBatchQuery`.
- [ ] **Step 5:** `npm run build:electron` + `npm run test:main-structure`; `git commit -m "feat: IPC do Explorer resolve a categoria Jobs"`.

## Task 3: Detalhe e DDL do job (properties/ddl)

**Files:**
- Modify: `electron/explorerJobs.ts`, `electron/objectCatalog.ts`, `electron/oracleMetadataIpc.ts`
- Test: `electron/tests/explorer-jobs.test.js`, `electron/tests/object-catalog.test.js`

**Interfaces:**
- Produces: `jobPropertiesFromRow(kind, row)` (pares puros), `buildLegacyJobDdl(row)`, `jobProperties(session, name)`, `jobDdl(session, owner, name)`; `objectDetailsKind('JOB') === 'JOB'`; `oracle:objectSection` aceita `kind='JOB'`, `section ∈ {'properties','ddl'}`.

- [ ] **Step 1:** Testes falhando para `jobPropertiesFromRow` (scheduler e legado) e `buildLegacyJobDdl` (aspas escapadas, `isubmit`), no `explorer-jobs.test.js`.
- [ ] **Step 2:** Implementar em `explorerJobs.ts` os mapeadores puros e as consultas de detalhe (`JOB_PROPERTIES_SQL`...); em `objectCatalog.ts`/`oracleMetadataIpc.ts`, expor `jobProperties`/`jobDdl` resolvendo o tipo (scheduler por `user_scheduler_jobs`; legado numérico por `user_jobs`).
- [ ] **Step 3:** Em `oracleMetadataIpc.ts`, adicionar `'JOB'` a `objectDetailsKind`; em `oracle:objectDetails` e `oracle:objectSection`, tratar `kind === 'JOB'` (`properties` via `onDictionary(session, true, ...)`, `ddl` via `onDictionary(session, false, ...)`).
- [ ] **Step 4:** `npm run test:explorer-jobs` + `npm run test:object-catalog`; `git commit -m "feat: detalhe de job (propriedades e script)"`.

## Task 4: Ações do job (enable/disable/run) + schema IPC

**Files:**
- Create: `electron/jobActionsIpc.ts`
- Modify: `electron/explorerJobs.ts`, `electron/ipcSchema.ts`, `electron/ipcApiTypes.ts`, `electron/preload.ts`, `src/types/octobaseApi.ts`
- Test: `electron/tests/ipc-schema.test.js`, `electron/tests/main-structure.test.js`

**Interfaces:**
- Produces: `JobActionRequest = { connectionId: string; owner: string; name: string; kind: 'scheduler'|'legacy'; action: 'enable'|'disable'|'run'; password?: string }`; `JobActionResult = { ok: true; action; pendingTx: false } | { ok: false; status: 'need-password'; connectionId: string } | { ok: false; error: string }`; `jobActionPlSql(kind, action, opts?: { nextDate?: string|null })`; `runJobActionOnConnection(conn, req)`; `api().jobAction(p)`.

- [ ] **Step 1:** Testes falhando para `jobActionPlSql` em `explorer-jobs.test.js` e para schema `oracle:jobAction` em `ipc-schema.test.js`.
- [ ] **Step 2:** Em `ipcSchema.ts`, registrar `'oracle:jobAction': { args: [jobAction] }` com enum de `kind`/`action`.
- [ ] **Step 3:** Implementar `jobActionPlSql` e `runJobActionOnConnection` em `explorerJobs.ts`; criar `electron/jobActionsIpc.ts` com `handleIpc('oracle:jobAction', ...)` usando uma sessão transitória (`openTransientSession` em `electron/transientSession.ts`), devolvendo `{ ok }` / `need-password` / `{ ok:false, error }` e invalidando o cache do Explorer (`clearExplorerCache(connectionId)`).
- [ ] **Step 4:** Adicionar tipos em `ipcApiTypes.ts`, método no preload e em `octobaseApi.ts`.
- [ ] **Step 5:** `npm run test:explorer-jobs` + `npm run test:ipc-schema` + `npm run test:main-structure` + `npm run build:electron`; `git commit -m "feat: ações de job (habilitar/desabilitar/executar)"`.

## Task 5: Tipos e detalhe no renderer

**Files:**
- Modify: `src/explorer/objectTypes.tsx`, `src/results/detailTypes.ts`, `src/results/detailTabs.ts`, `src/app/objectMeta.ts`, `src/app/types.ts`, `src/app/helpers.ts`
- Test: `electron/tests/object-meta.test.js`, `electron/tests/view-model-tabs.test.js`

**Interfaces:**
- Consumes: linha de job (Task 2) `{ owner, name, type: 'JOB', enabled, running, kind }`.
- Produces: `ObjectKind` inclui `'JOB'`; `detailTabs('JOB')` = properties+ddl; `objectKindOf('JOB') === 'JOB'`; `ObjectRow.job?: JobInfo`; `toObjectRow` preenche `job`.

- [ ] **Step 1:** Testes falhando em `object-meta.test.js` (`objectKindOf('JOB')`, `objectKindOf('SCHEDULER JOB')`, `explorerGroupKey('JOB')`, status JOB) e `view-model-tabs.test.js` (`detailTabs('JOB')`).
- [ ] **Step 2:** Em `objectTypes.tsx`: remover `JOB`/`SCHEDULER JOB` de `TYPE_ORDER`/`OBJECT_TYPES`; adicionar meta único `{ key: 'JOB', label: 'Jobs', Icon: IconBolt, color: 'var(--conn-none)', group: 'jobs' }` (grupo `'jobs'` em `ObjectTypeGroup`/`TYPE_GROUP_LABEL`).
- [ ] **Step 3:** `detailTypes.ts`/`detailTabs.ts`/`objectMeta.ts`/`types.ts`/`helpers.ts` conforme Interfaces; `objectDetailsStatus` ganha branch JOB.
- [ ] **Step 4:** `npm run test:object-meta` + `npm run test:view-model-tabs`; `git commit -m "feat: tipo JOB e abas de detalhe de job no renderer"`.

## Task 6: Controller — clique, menu e ações

**Files:**
- Modify: `src/explorer/explorerController.ts`, `src/app/types.ts`, `src/app/AppView.tsx`, `src/App.tsx`

**Interfaces:**
- Consumes: `api().jobAction` (Task 4), `ObjectKind 'JOB'` (Task 5).
- Produces: `openObjectMenu` atende `JOB`; `loadObjectDetails(o, 'JOB')` carrega `properties`; `enableJob/disableJob/runJob`; confirmações `job-disable`/`job-run` em `ConfirmState`.

- [ ] **Step 1:** Branch `kind === 'JOB'` em `loadObjectDetails` (properties primeiro; ddl sob demanda via `loadObjectSection`).
- [ ] **Step 2:** `openObjectMenu` aceita `o.type === 'JOB'` (usa `o.job` como discriminador; sem novo campo em `ObjMenuState`).
- [ ] **Step 3:** `applyJobAction`/`enableJob`/`disableJob`/`runJob` chamando `api().jobAction`, feedback na status bar, refresh via `loadObjects({ preserveView: true, keepStatus: true })`; `runJob` em desabilitado emite aviso claro sem chamar o backend.
- [ ] **Step 4:** `AppView` popup de objeto com três itens para jobs: Habilitar, Desabilitar (confirm), Forçar execução (confirm); `ConfirmState` + diálogos em `AppView`; handlers passados pelo `App.tsx`.
- [ ] **Step 5:** `npm run build`; `git commit -m "feat: clique e menu de contexto de jobs no Explorer"`.

## Task 7: UI — cor de status e rótulo do grupo

**Files:**
- Modify: `src/explorer/ExplorerPanel.tsx`, `src/styles/app.css` (se necessário)

**Interfaces:**
- Consumes: `ObjectRow.job` (Task 5).

- [ ] **Step 1:** No render da linha (`.obj__tags`), para `o.job`, renderizar dot + chip: running → `dot--warn`/`chip--warn` "em execução"; senão enabled → `dot--ok`/`chip--ok` "agendado"; senão `dot--danger`/`chip--danger` "desabilitado". Nome em cor normal.
- [ ] **Step 2:** No `title` da linha, incluir estado e kind legado.
- [ ] **Step 3:** No cabeçalho do grupo, quando `g.meta.key === 'JOB'`, exibir `g.meta.label` ("Jobs").
- [ ] **Step 4:** Reusar `.dot`/`.chip` existentes; adicionar só ajuste de CSS se necessário.
- [ ] **Step 5:** `npm run build`; `git commit -m "feat: cor de status e rótulo do grupo Jobs"`.

---

## Notas de implementação

- **`ObjMenuState`** está em `src/app/types.ts` — o discriminador é `o.job` (ObjectRow), sem campo extra.
- **Legado síncrono:** `dbms_job.run` bloqueia a sessão; limitação da API Oracle, documentada.
- **`dbms_scheduler.disable` sem `force`** falha se o job estiver rodando; erro aparece no feedback.
- **GUIDELINES.md:** ao final, registrar a decisão "categoria Jobs unifica scheduler+legados; cor = enabled (não 'agendado'); legado = broken".
