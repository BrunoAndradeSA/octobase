# PRD-002 — Motor de debug no main (sessões, registry, IPC)

Data: 2026-11-03 · Status: **concluído em 2026-11-08; aceite real do motor no
PRD-007 (smoke 18/18)** · liberado pelo PRD-001 (GO em 2026-11-07) · Depende de: PRD-001 · Tamanho: M–G

## Objetivo

Construir o núcleo do debugger em `electron/debug/` **sem nenhuma UI**: cliente
DBMS_DEBUG puro e testável, orquestração de sessão alvo/supervisora, registry por aba,
IPC `debug:*`, compilação com debug info e encerramento correto.

## Contexto

- Spec §6 (arquitetura), §6.5 (contratos B1–B7), §8 (Decisões 1, 2, 4, 5, 10;
  12–14 = P8–P10). P1/P4/P5/P6 são do renderer (PRD-003/004/005).
- POC (PRD-001) confirmou protocolo, IDs, timeouts e teardown em 2026-11-07
  (21/21, **GO**); este PRD converte o protocolo em módulo de produção e aplica as
  ressalvas medidas (`docs/GUIDELINES.md`).
- Padrões a seguir: `electron/packageMembers.ts` (módulo puro + testes node em
  `electron/tests/`), `electron/dbms-output.ts`, `openTransientDdlSession`
  (`electron/main.ts`), `identifyOracleSession`, `connections:open` com `role:'program'`.
- Referências: `DBMS_DEBUG` e `docs/GUIDELINES.md`.
- Ambiente: `qc_debug_test`/`QC_TEST_*` criados pelo PRD-001; o PRD-002 usa o mesmo
  schema nos testes de integração.

## Escopo

**Faz**

- Módulo **puro** `electron/debug/debugClient.ts`: geração de SQL/PL-SQL + parse dos
  retornos para `probeVersion`, `initialize`, `debugOn/debugOff`, `setTimeoutBehaviour`,
  `attach`/`detach`, `synchronize`, `continue(action)`, `set/delete/enable/disableBreakpoint`,
  `showBreakpoints`, `getValue` (frame#; sem globais no v1), `printBacktrace`,
  `getLineMap` (opcional, gate `DEBUG_LINE_MAP`), `execute` (gate `DEBUG_EXECUTE`,
  não usado no v1). Tudo parametrizado por binds; nunca por concatenação de valores;
  identificadores via citação dupla validada.
- **`run_info` serializado (B2).** O cliente não recebe um record do driver. Define:

  ```ts
  type RunInfo = {
    line: number; terminated: number; breakpoint: number; stackDepth: number;
    interpreterDepth: number; reason: number; oer: number;
    program: { namespace: number; name: string; owner: string; dblink: string;
               line: number; libunittype: number; entrypoint: string };
  };
  ```

  `synchronize`/`continue`/`getRuntimeInfo` geram um bloco PL/SQL que reconstrói
  `dbms_debug.runtime_info` a partir de binds escalares, chama o pacote e devolve os
  campos em OUT (modelo na spec §6.5). O registry guarda o último `RunInfo`; o
  `CONTINUE` sempre recebe esse estado — **nunca** `0`. Máscara padrão **14**
  (`info_getStackDepth=2 | info_getBreakpoint=4 | info_getLineinfo=8`); com OER,
  **46** (soma `info_getOerInfo=32`). `info_requested=0` não é usado; `NULL` é default.
- **`program_info` (B3).** `setBreakpoint` recebe `{ namespace, name, owner, dblink? }`
  e `line`; monta o record no bloco PL/SQL; `libunittype` fica de fora (read-only);
  `fuzzy=0`, `iterations=0`. O `breakpoint#` OUT é guardado no registry; `delete`
  usa esse número; `verified` vem de `showBreakpoints` ou do primeiro stop.
- `electron/debug/debugSession.ts`: orquestra **alvo** (`INITIALIZE` →
  `DEBUG_ON` → `SET_TIMEOUT_BEHAVIOUR(nodebug_on_timeout)` + `SET_TIMEOUT(300)` →
  executa bloco `BEGIN :r := :owner.:name(:binds); END;` *ou*
  `BEGIN :owner.:name(:binds); END;`) e **supervisora** (`ATTACH_SESSION` com o
  `oracleDebugSessionId` do alvo → `SYNCHRONIZE` com corrida contra falha do alvo e
  timeout 30 s → flush de breakpoints pendentes → estado `suspended(entry)`).
  O retorno de `debug:start` é `{ debugId, oracleDebugSessionId, target:{sessionId,
  sid, serial}, supervisor:{sessionId,sid,serial} }`.
- `electron/debug/debugRegistry.ts`: `Map<debugId, Entry>`; um debugId por aba; teto
  **3** simultâneos; `Entry` guarda `runInfo`, `oracleDebugSessionId`, `sid/serial` do
  alvo, breakpoints e estado; `closeAllDebugSessions()` integrado ao `before-quit`
  (com abort + teto) e aos fluxos `connections:closeSessions` / `connections:delete`
  (fechar/abortar debugs da conexão **antes** das sessões da aba).
- **Teardown (B5).** `DEBUG_OFF` no alvo (best-effort) → `DETACH_SESSION` na
  supervisora (best-effort) → `close()` com teto. Stop suspenso:
  `CONTINUE(runInfo, abort_execution=8192)`; stop rodando: `break()` nas **duas**
  conexões. O `finally` é idempotente e nunca pula o `close()` da supervisora.
- `electron/debug/preflight.ts`: `PROBE_VERSION` (ausência de Probe ⇒
  `E_DEBUG_PROBE_MISSING` com instrução `@pbload`/checar instalação); verifica
  `DEBUG CONNECT SESSION` via `SESSION_PRIVS` (fonte de privilégio habilitado) e
  `USER_SYS_PRIVS` (diagnóstico); se não achar, tenta `INITIALIZE` e mapeia
  `ORA-01031` para a mensagem com o GRANT. Não exige `DEBUG ANY PROCEDURE` (P3).
  `ALL_PLSQL_OBJECT_SETTINGS` para `PLSQL_DEBUG`/`PLSQL_OPTIMIZE_LEVEL`
  (ORA-00942 tolerado ⇒ `unknown`).
- `electron/debug/params.ts`: `paramDescriptors(owner, objectName, type, subprogram?)`
  com payload discriminado (B7):
  - package sem `subprogram` ⇒ `{ kind:'subprograms', subprograms[] }` de
    `ALL_PROCEDURES` (`owner`, `object_name`, `procedure_name`, `subprogram_id`,
    `overload`);
  - parâmetros standalone: `package_name is null` + `object_name = :name` +
    `data_level = 0`;
  - package: `package_name = :pkg` **e** `object_name = :subprogram` +
    `data_level = 0` (nunca `or null`);
  - `position = 0` com `argument_name is null` ⇒ tipo de retorno; demais ⇒ parâmetros;
  - normalização de modo (`IN/OUT`→`IN OUT`), tipo formatado com
    `packageArgumentType`/`packageMode` (extraídos de `electron/main.ts` para
    `electron/debug/shared.ts` — main passa a importar);
  - `DEFAULT_VALUE` ⇒ `defaultExpr` (pré-preenchimento no diálogo);
  - matriz de suporte P5 ⇒ `supported:true`; RECORD/ROWTYPE/coleção/REF CURSOR/
    object/unknown/global de package ⇒ `supported:false` + `unsupportedReason` pt-BR.
  - payload de parâmetros: `{ kind:'parameters', subprogram, overloads[],
    parameters:[{ name, dataType, mode, position, default?, supported,
    unsupportedReason? }] }`.
- `debug:compileForDebug`: DDL por tipo, em sessão transiente `kind:'compile'`:
  - `PROCEDURE`: `ALTER PROCEDURE "OWNER"."NAME" COMPILE DEBUG PLSQL_OPTIMIZE_LEVEL = 1`
  - `FUNCTION`: `ALTER FUNCTION ...`
  - `PACKAGE`: `ALTER PACKAGE ... COMPILE DEBUG PLSQL_OPTIMIZE_LEVEL = 1`
  - `PACKAGE BODY`: `ALTER PACKAGE ... COMPILE BODY PLSQL_DEBUG=TRUE
    PLSQL_OPTIMIZE_LEVEL = 1` — medido no PRD-001/FR-14: `COMPILE BODY DEBUG`
    falha com ORA-00933.
  - Antes de um `CREATE OR REPLACE` com debug, capturar `PLSQL_DEBUG` e
    `PLSQL_OPTIMIZE_LEVEL` de `V$PARAMETER` (valor da sessão) e restaurar no
    `finally`; a alternativa sem mutação é `CREATE OR REPLACE` seguido da DDL acima.
- IPC `debug:*` conforme spec §6.2, via preload `api.debug*`; `oracle:objectCompile`
  **não** é reimplementado. `debug:start` devolve os IDs; `debug:stop` usa
  `abortTarget` (não `killTarget`); `debug:variables` não aceita `packageGlobals`;
  `debug:backtrace` prefere `listing` + parser; `debug:breakpoints` usa o
  `program_info` de B3.
- Remover do main o **MVP**: canais `debug:init`/`debug:probe`/`debug:breakpoint`,
  variável global `debugConn` e branch correspondente no `before-quit`. A remoção da
  UI/tipos do renderer é do PRD-003 (dono único — R11).
- Erros com `code` + pt-BR (`E_DEBUG_PROBE_MISSING`, `E_DEBUG_NO_PRIV`,
  `E_DEBUG_NO_DEBUG_INFO`, `E_DEBUG_TARGET_GONE`, `E_DEBUG_TIMEOUT`,
  `E_DEBUG_WRAPPED`, `E_DEBUG_UNSUPPORTED_TYPE`, `E_DEBUG_LIMIT`).

**Não faz**

- Nenhuma UI (`src/`), nenhum botão, nenhum breakpoint no editor — isso é PRD-003.
- Persistência de breakpoints; BOOLEAN interativo no diálogo — PRD-004.
- OER no toolbar/UI — PRD-006 (o cliente pode expor `setOerBreakpoint` como primitiva,
  mas o canal `debug:oerBreakpoints` e o teste de UX ficam no PRD-006).
- `PRINT_BACKTRACE` exposto ao renderer como painel — PRD-005 (canal já exposto,
  retornado cru).
- Globais de package (P8) e triggers (P6).

## Requisitos (FR)

- **FR-1** `debugClient.ts` puro 100% coberto por testes com conexão fake (sucesso,
  `error_no_debug_info`, `error_idle_breakpt`, `error_deferred`, `error_timeout`,
  `error_communication`; exceção de `SYNCHRONIZE`; `GET_VALUE` com `NULL` e com
  `error_nullvalue`). Incluir testes do bloco de `run_info` (binds de entrada/saída,
  sem `CONTINUE(0)`) e da máscara 14/46.
- **FR-2** `debugSession.ts` com corrida explícita `SYNCHRONIZE × runFailure ×
  timeout(30 s)`; falha do alvo na execução ⇒ `start` rejeita com o ORA do bloco
  (nunca fica pendurado).
- **FR-3** Sessões abertas com `callTimeout = 0`; `identifyOracleSession(kind:'debug')`
  em ambas: alvo `CLIENT_IDENTIFIER=octobase:debug-target:<debugId>`, supervisora
  `octobase:debug-sup:<debugId>` (estender a função com sufixo/role). `debug:start`
  devolve `debugId`, `oracleDebugSessionId`, `target` e `supervisor`.
- **FR-4** `closeAllDebugSessions()` no `before-quit` (antes/independente de fechar
  `sessions`), com abort (`CONTINUE(runInfo, abort_execution)` se suspenso;
  `break()` nas duas conexões se `CONTINUE` pendente) e teto de 3 s; ordem
  `DEBUG_OFF` alvo → `DETACH_SESSION` supervisora → `close()`.
- **FR-5** `connections:closeSessions` e `connections:delete` incluem o registry de
  debug: se houver debug ativo daquela `connectionId`, fecha/aborta também (mesma
  transação de guarda do PRD-006); resposta traz `debugCount` (o renderer decide o
  aviso — PRD-003/006).
- **FR-6** Teto de 3 debugs simultâneos por app; ao exceder, `E_DEBUG_LIMIT` com
  contagem atual.
- **FR-7** `params` retorna o payload discriminado de B7: lista de subprogramas via
  `ALL_PROCEDURES`, parâmetros via `ALL_ARGUMENTS` com `data_level=0`,
  `package_name=:pkg` exato, overloads agrupados por `(subprogram_id, overload)` e
  `position=0` como retorno. Testar package com subprograma sem argumentos (não
  aparece em `ALL_ARGUMENTS`, mas aparece em `ALL_PROCEDURES`).
- **FR-8** Todos os identificadores vindos do diálogo/Explorer passam por validação
  (regex Oracle `[A-Za-z][A-Za-z0-9_$#]{0,127}` ou citação dupla com escape de `""`)
  — equivalente ao `isValidOracleIdentifier` do compileForDebug do vscode-utplsql.
- **FR-9** `debug:compileForDebug`: só PROCEDURE/FUNCTION/PACKAGE/PACKAGE BODY; DDL
  por tipo (tabela acima); restaura `PLSQL_DEBUG`/`PLSQL_OPTIMIZE_LEVEL` no `finally`;
  retorna `{ ok, executed, errors }` (mesmo shape de `oracle:objectCompile`); nunca
  commita a sessão do Program Window.
- **FR-10** Teardown idempotente (`close` chamado 2× não lança); toda saída por
  `finally`; log estruturado (`[debug]`) sem valores de bind.
- **FR-11** Erros mapeados para pt-BR com o código ORA e o GRANT sugerido quando
  aplicável (`ORA-1031`→`DEBUG CONNECT SESSION`; `ORA-30677`→"já em debug";
  `ORA-04063`/`ORA-06508`→"objeto inválido/sem debug info").
- **FR-12** Aviso de transação aberta: `select taddr from v$session where
  sid=:sid and serial#=:serial`; `TADDR` não nulo. Best-effort; sem `SELECT`, omitir
  com log (nunca `V$TRANSACTION.TADDR`/`V$OPEN_TRANSACTION`).
- **FR-13** `debug:preflight` usa `SESSION_PRIVS` + `USER_SYS_PRIVS`; se não achar,
  tenta `INITIALIZE` e mapeia `ORA-01031`. Sem `DEBUG ANY PROCEDURE` no v1.
- **FR-14** IPC `debug:*` com os payloads exatos da spec §6.2; `debug:start` com IDs;
  `debug:stop.abortTarget`; `debug:variables` sem globais; `debug:backtrace` com
  `source:'listing'|'table'`; `debug:breakpoints` com `program_info`; `debug:oerBreakpoints`
  só no PRD-006.

## Critérios de aceite

- [x] `node electron/tests/debug-client.test.js` verde (cobertura do FR-1, incluindo
      `run_info` serializado e máscara 14/46).
- [x] Teste do corridão: alvo falha com ORA-06502 ⇒ `debug:start` rejeita com o ORA
      (não trava) — teste com conexão fake que lança no `execute` do bloco.
- [ ] `before-quit` com debug suspenso não deixa sessão (log + `v$session` no smoke do
      PRD-007); a ordem `DEBUG_OFF` → `DETACH_SESSION` é observada no log.
- [ ] Stop rodando quebra as duas conexões; nenhuma sessão `octobase:debug-%` fica
      viva (FR-4).
- [x] Três debugs simultâneos funcionam; o quarto retorna `E_DEBUG_LIMIT`.
- [x] `debug:params` devolve `kind:'subprograms'` e `kind:'parameters'` corretos para
      procedure/function standalone e de package (incl. overload e subprograma sem
      argumentos) contra `qc_debug_test` — smoke real: overloads `NUMBER`/`VARCHAR2`
      e `DBG_SMOKE_PROC`.
- [ ] Sem `DEBUG CONNECT SESSION`, `debug:preflight` retorna `E_DEBUG_NO_PRIV` com o
      GRANT no texto (incluindo o caminho `SESSION_PRIVS` e o fallback `INITIALIZE`).
- [x] `debug:compileForDebug` funciona para PROCEDURE, FUNCTION, PACKAGE e
      PACKAGE BODY; `ALL_PLSQL_OBJECT_SETTINGS` confirma debug info; os parâmetros de
      sessão voltam ao valor anterior — smoke real compilou 9 alvos.
- [x] Aviso de transação aberta funciona com `TADDR`; sem privilégio, é omitido sem
      erro — smoke real confirmou TADDR não nulo e rollback do `dbg_smoke_log`.
- [x] Zero regressões: `object-navigation` 19 · `exec-wrap` 13 · `dbms-output` 5 ·
      `test:params` · `npx tsc --noEmit` · `npm run build`.
- [x] MVP removido do main: nenhum símbolo `debugConn`, `debug:init`, `debugProbe`;
      grep limpo documentado no ledger. A UI do MVP é removida no PRD-003.

Itens ainda abertos: `before-quit` com debug suspenso, Stop rodando e preflight
negativo sem `DEBUG CONNECT SESSION` — não automatizados neste ambiente e
ressalvados no ledger. `debug:params`, `debug:compileForDebug` e `TADDR` foram
exercitados contra Oracle real no smoke 18/18 do PRD-007. Os testes em CI usam
conexão fake roteirizada e estão verdes (ver ledger da Etapa 6).

## Riscos / pontos de atenção

- **`run_info` como record** — não é bindable; o contrato é o bloco PL/SQL com binds
  escalares (spec §6.5). O POC mediu que o `run_info` do `SYNCHRONIZE` é aceito no
  primeiro `CONTINUE`; guardar esse valor e usá-lo; nunca `CONTINUE(0)`.
- **`SYNCHRONIZE` "hang" pós-falha do alvo** — a corrida do FR-2 é obrigatória;
  `Promise.race` com o erro do alvo e timeout 30 s (padrão vscode-utplsql).
- **`conn.break()` no driver thin** — medido no PRD-001/FR-10: `break()` cancela a
  chamada cliente corrente, mas **não** o `CONTINUE` server-side; o alvo termina quando
  termina. **Não** existe fallback “aceitar o alvo terminar sozinho”: o Stop registra
  pendência e o teardown usa teto, mas a sessão alvo não é considerada encerrada até
  `close()`/morte real.
- **Extração de `packageArgumentType/packageMode`** — evitar duplicação e drift; se a
  extração tocar o Code Assistant, re-rodar os testes existentes.
- **Sessions zumbis** — toda abertura em `try/catch` com `close()` no `catch`;
  contador de aberturas/fechos no log (detecta vazamento em smoke).
- **`v$session`/`v$transaction`** — `TADDR` é da `V$SESSION`; `V$TRANSACTION` tem
  `SES_ADDR`; sem `SELECT`, o aviso é omitido. Não usar `V$OPEN_TRANSACTION`.
- **Compilação debug altera o objeto** — decisão 1; a falha aborta e abre erros. O
  restore de `PLSQL_DEBUG`/`PLSQL_OPTIMIZE_LEVEL` é obrigatório no `finally`.

## Execução

- Progresso: este PRD.
- Novos scripts npm: `test:debug-client` e `test:params` (padrão
  `tsc … && node electron/tests/…`).
- Ao final: revisão `invariants-review`; smoke manual: duas abas abertas + um debug
  iniciado/abortado pelo harness `scripts/debug-smoke.mjs` (opt-in por `QC_TEST_*`;
  detalhe no PRD-007).
