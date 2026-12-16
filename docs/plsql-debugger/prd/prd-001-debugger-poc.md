# PRD-001 — Prova de conceito do motor DBMS_DEBUG

Data: 2026-11-03 · Status: **concluído em 2026-11-07 — GO** (POC 21/21; ver
[Resultado](#resultado)) · Depende de: — · Tamanho: P (2–3 dias)

## Objetivo

Validar tecnicamente, contra um Oracle real, **antes de qualquer UI**, que o Probe
(`DBMS_DEBUG`) se comporta como a documentação e o vscode-utplsql indicam — e produzir
o relatório go/no-go que autoriza os PRDs seguintes.

## Contexto

- Spec: [`docs/plsql-debugger/functional/debugger-plsql.md`](../functional/debugger-plsql.md)
  §§3, 4, 6.5 (contratos B1–B7) e 8 (decisões P1–P10).
- Referências técnicas: `DBMS_DEBUG` para o protocolo e `sys.diutil` para BOOLEAN.
- Decisões que este POC provou: P1 (atalhos não afetam o protocolo), P2 (OER),
  P3 (skip externo), P5 (matriz de tipos/hex), P7 (ambiente), P8 (globais fora), P9
  (`stopOnException` off) e P10 (seletor na sidebar não afeta o motor).
- Spike **descartável** — o código aqui serve para aprender, não para ir a produção;
  o módulo definitivo é o `electron/debug/debugClient.ts` (PRD-002).

## Escopo

**Faz**

- **Ambiente (P7).** Criar `scripts/setup-debug-test.sql`, idempotente, executado como
  SYSDBA:
  - cria/atualiza o usuário `qc_debug_test` com quota em `USERS`;
  - concede `CREATE SESSION`, `CREATE PROCEDURE`, `CREATE TABLE`,
    `DEBUG CONNECT SESSION` e, se o aviso de transação for testado, `SELECT` em
    `V_$SESSION`/`V_$TRANSACTION`;
  - pede a senha via `ACCEPT … HIDE` e documenta que a mesma senha vai em
    `QC_TEST_PASSWORD`; as demais variáveis são `QC_TEST_USER` (default
    `qc_debug_test`) e `QC_TEST_CONNECT` (easy connect/TNS);
  - cria/recria, no schema `qc_debug_test`, os objetos de teste compilados com debug
    info: antes dos `CREATE OR REPLACE`, `ALTER SESSION SET PLSQL_DEBUG = TRUE` e
    `ALTER SESSION SET PLSQL_OPTIMIZE_LEVEL = 1`; ao final, restaurar os valores
    originais (`PLSQL_DEBUG=FALSE`, `PLSQL_OPTIMIZE_LEVEL=2` no Oracle 21c local):
    - `dbg_poc_proc(p1 IN NUMBER, p2 IN OUT VARCHAR2, p3 OUT NUMBER)` — variável
      local, DML em `dbg_poc_log`, linha fixa para breakpoint;
    - `dbg_poc_pkg` (spec + body) — `inner` com overload, `f` function com retorno
      `NUMBER`, chamada a `dbg_poc_proc` e parâmetro `BOOLEAN`;
    - `dbg_poc_err` — levanta `NO_DATA_FOUND` (ORA-01403);
    - `dbg_poc_types` — locais `NUMBER`, `VARCHAR2` com acento, `DATE`, `TIMESTAMP`,
      `CLOB` de 8.000 chars (≥ 4 KB), `BLOB`, `RAW`, `BOOLEAN`, com marcador em linha
      executável (`NULL;` é otimizado fora; ver FR-5);
    - `dbg_poc_log` — tabela de DML para provar rollback.
  - Rodar o script **duas vezes** e provar que não falha (idempotência).
- **Script `scripts/debug-poc.mjs`** (Node + `oracledb`), credenciais via `QC_TEST_*` — histórico; **aposentado no bloco M** (cobertura viva: `scripts/debug-smoke.mjs`, `scripts/debug-ui-smoke.mjs` e `electron/tests/debug-*.test.js`),
  executando o roteiro abaixo. Nenhum valor de bind é concatenado; identificadores
  validados/citados.
- **Relatório** `docs/plsql-debugger/functional/debugger-plsql-poc.md` com a matriz
  FR → pass/fail → evidência bruta (SQL/blocos e retornos).

**Não faz**

- Nenhuma UI; nenhum IPC; nada em `electron/` ou `src/`.
- Telemetria, i18n, polimento de erros (só o suficiente para o relatório).
- Integrar OER, `DBMS_OUTPUT` ou package globals ao produto; o POC só mede o protocolo.

## Requisitos (FR)

- **FR-1 — Setup e idempotência.** O script cria o schema/grants/quota e os objetos;
  rodar duas vezes não falha; `ALL_PLSQL_OBJECT_SETTINGS` confirma
  `PLSQL_DEBUG='TRUE'` e `PLSQL_OPTIMIZE_LEVEL=1` nos objetos de teste (no 21c a
  coluna devolve `TRUE`, não `YES`). O POC roda com `QC_TEST_*` sem intervenção
  manual.
- **FR-2 — IDs e `ATTACH_SESSION` (B1).** No alvo, `INITIALIZE` retorna um
  `debug_session_id` (VARCHAR2; o pacote reserva até 32767, o valor atual tem ~56
  caracteres). A supervisora faz `ATTACH_SESSION` **com esse valor**. Provar que:
  (a) o ID lógico da aba, o `sid/serial` e o `debug_session_id` são distintos;
  (b) um ID errado falha de forma observável (medido: `ATTACH_SESSION` retorna
  success; a falha aparece no primeiro `SYNCHRONIZE` como `error_timeout`); (c) o
  contrato de `debug:start` com
  `{ debugId, oracleDebugSessionId, target:{sessionId,sid,serial}, supervisor:{…} }`
  é suficiente para o PRD-002.
- **FR-3 — `SYNCHRONIZE`, `run_info` e `info_requested` (B2).** O alvo executa o
  bloco e para no entry; a supervisora chama `FUNCTION SYNCHRONIZE(run_info OUT,
  info_requested=14) RETURN BINARY_INTEGER`, captura o retorno de status e registra
  `reason`, `unit`, `line`, `stackDepth`, `breakpoint#`. Serializar
  `runtime_info`/`program_info` em binds escalares,
  reconstruir o record num bloco PL/SQL e passar o **mesmo** `run_info` ao
  `CONTINUE`; provar que não há ORA-06550/ORA-01008. Testar `info_requested=0` +
  `GET_RUNTIME_INFO` como alternativa e registrar a diferença.
- **FR-4 — `SET_BREAKPOINT`/`program_info` (B3).** Parar em linha fixa de
  `dbg_poc_proc` (`namespace_pkgspec_or_toplevel`, `name=DBG_POC_PROC`,
  `owner=QC_DEBUG_TEST`) e de `dbg_poc_pkg` (`namespace_pkg_body`,
  `name=DBG_POC_PKG`); `libunittype` é read-only; `fuzzy=0`, `iterations=0`;
  `breakpoint#` é OUT e `DELETE_BREAKPOINT(breakpoint#)` remove; namespace errado
  não dispara (registrar se falha em silêncio). Testar também `SHOW_BREAKPOINTS`
  para derivar `verified`.
- **FR-5 — `GET_VALUE` e matriz P5.** Em `dbg_poc_types`, catalogar retorno real de
  `GET_VALUE` para `NUMBER` (casa decimal), `VARCHAR2` com acento, `DATE`,
  `TIMESTAMP`, `CLOB` ≥ 4 KB (truncamento), `BLOB`/`RAW` (hex/limite), `BOOLEAN` e
  `PLS_INTEGER`/`BINARY_FLOAT` (pelo menos um de cada família). Registrar `format`,
  `error_nullvalue` e `error_no_such_object`.
- **FR-6 — Function e BOOLEAN OUT/IN OUT.** `dbg_poc_pkg.f` com retorno `NUMBER`
  via `BIND_OUT` `:qc_ret` (o `:__ret` original não é aceito pelo node-oracledb —
  NJS-098); parâmetro `BOOLEAN` IN e OUT/IN OUT via
  `sys.diutil.int_to_bool`/`bool_to_int`; provar que o valor de retorno chega ao
  cliente e que o BOOLEAN não é bindável cru.
- **FR-7 — `PRINT_BACKTRACE` (R4).** Preferir `PRINT_BACKTRACE(listing IN OUT
  VARCHAR2)` com `dbg_poc_pkg` → `dbg_poc_proc` → `dbg_poc_pkg.inner`; registrar
  número de frames, ordem (entry 1 = mais antigo; último = atual) e `line#` por
  frame. Testar o overload `backtrace_table` só como experimento e registrar se o
  bind de tabela de records funciona.
- **FR-8 — Breakpoint deferred.** `SET_BREAKPOINT` **antes** do `SYNCHRONIZE`;
  confirmar se a linha não dispara (ou se dispara) e documentar o comportamento
  exato; o PRD-002 aplica os pendentes após o ENTRY.
- **FR-9 — Stop suspenso.** `ret := CONTINUE(run_info, abort_execution=8192)` →
  `reason_knl_exit` (medido: 25, com `ORA-06543` no alvo — não `reason_abort=21`);
  registrar o `ret` de status; o bloco termina; o DML de
  `dbg_poc_log` não persiste após o `close()` do alvo; medir o tempo até a
  UI/teardown (meta ≤ 2 s).
- **FR-10 — Stop rodando (B4).** Fazer `dbg_poc_proc` entrar em loop longo (ou
  `dbms_lock.sleep`); executar `break()` **nas duas** conexões; medir o tempo de
  `close()` do alvo e da supervisora; provar que nenhuma sessão fica órfã. Se
  `break()` não cancelar o `CONTINUE`, registrar e testar o teto do teardown.
- **FR-11 — Ordem do teardown (B5).** Comparar, em sessões descartáveis e com
  timeout: (a) `DEBUG_OFF` no alvo → `DETACH_SESSION` na supervisora; (b)
  `DETACH_SESSION` primeiro. Provar que (a) não deixa o alvo pendurado e que (b)
  pode deixá-lo; registrar o tempo de cada passo. Nunca `ALTER SYSTEM KILL`.
- **FR-12 — OER (P2).** `ret := SET_OER_BREAKPOINT(1403)`, chamar `dbg_poc_err`,
  parar com `reason_oer_breakpoint=26` e `run_info.oer=1403` usando
  `info_requested=46`; `ret := DELETE_OER_BREAKPOINT(1403)` remove; sem OER,
  `reason_exception` só aparece com
  `break_exception=2`. Registrar o mapeamento 1403→100, 6510→1, demais negativo.
- **FR-13 — Transação aberta (B6).** Após o DML e antes do rollback, consultar
  `select taddr from v$session where sid=:sid and serial#=:serial`; `TADDR` não nulo.
  Testar os joins `v$transaction.addr = v$session.taddr` e
  `v$transaction.ses_addr = v$session.saddr` e a conversão RAW×VARCHAR2;
  confirmar que `V$OPEN_TRANSACTION` não existe. Sem `SELECT`, o aviso é omitido.
- **FR-14 — Compilação debug por tipo (R5).** Provar `ALTER PROCEDURE ... COMPILE
  DEBUG PLSQL_OPTIMIZE_LEVEL=1` e, para o package body, a forma equivalente
  `ALTER PACKAGE ... COMPILE BODY PLSQL_DEBUG=TRUE PLSQL_OPTIMIZE_LEVEL=1`
  (`COMPILE BODY DEBUG` falha com ORA-00933); `ALTER PACKAGE ... COMPILE DEBUG ...`
  para a spec; recompilar com `PLSQL_DEBUG=TRUE` + `CREATE OR REPLACE` e restaurar
  `PLSQL_DEBUG` e `PLSQL_OPTIMIZE_LEVEL` no `finally`; confirmar as settings em
  `ALL_PLSQL_OBJECT_SETTINGS`.
- **FR-15 — Timeout e `callTimeout`.** `SET_TIMEOUT(5)` nas **duas** sessões +
  `SET_TIMEOUT_BEHAVIOUR` no **alvo**, sempre antes de `DEBUG_ON`; alvo suspenso além
  do timeout ⇒ `error_timeout` (`continue_on_timeout`) ou `reason_knl_exit`
  (`nodebug_on_timeout`), com `DEBUG_OFF` no alvo; um `CONTINUE` de ≥60 s precisa de
  `timeoutMs=0` por chamada (o helper restaura o `callTimeout`). Registrar a regra
  real.
- **FR-16 — `DBMS_DEBUG.EXECUTE` (v1.1).** Registrar o comportamento de
  `EXECUTE` (contexto `-1`) numa tentativa de drenar `DBMS_OUTPUT` do alvo em
  breakpoint; **não** integrar agora.

## Entregáveis

- `scripts/setup-debug-test.sql` (idempotente; senha por `ACCEPT`; grants/quota;
  objetos de teste).
- `scripts/debug-poc.mjs` (histórico; aposentado no bloco M — a suíte de produção é
  `scripts/debug-smoke.mjs`, credenciais via env `QC_TEST_*`, nunca em arquivo).
- **Relatório** `docs/plsql-debugger/functional/debugger-plsql-poc.md` com:
  - matriz de resultados por FR (pass/fail + evidência bruta: SQL/blocos e retornos);
  - decisões confirmadas ou revisadas (IDs, `run_info`, `PRINT_BACKTRACE`, OER);
  - go/no-go por item crítico (FR-2, FR-3, FR-4, FR-7, FR-10, FR-11, FR-12, FR-14)
    com justificativa;
  - limitações medidas (timeouts, truncamento de CLOB/BLOB, `error_*` por caso).
- Este PRD atualizado com a seção "Resultado" (checklist).

## Critérios de aceite

- [x] O script de setup rodou **três vezes** sem falha (exit 0; `7 rows selected`) e o
      POC rodou com `QC_TEST_*` sem intervenção manual além das credenciais.
- [x] `INITIALIZE`/`ATTACH_SESSION` usam o mesmo `debug_session_id`; os quatro IDs do
      contrato são distintos e o ID errado falha de forma observável no primeiro
      `SYNCHRONIZE` (`error_timeout=31`, ~2 s) (FR-2).
- [x] `SYNCHRONIZE`/`CONTINUE` devolvem `unit`, `line`, `stackDepth` e `breakpoint#`;
      o `run_info` serializado atravessa as chamadas sem ORA de bind (FR-3).
- [x] Breakpoint para no corpo da package **e** na procedure standalone; `DELETE`
      remove; namespace errado é documentado (`error_illegal_line=12`) (FR-4).
- [x] `GET_VALUE` retorna valores coerentes na matriz do FR-5, incluindo BLOB/RAW em
      hex e BOOLEAN; function retorna via `:qc_ret` (FR-6).
- [x] `PRINT_BACKTRACE(listing)` devolve pilha navegável com ordem/linhas corretas
      (FR-7); mapeamento de frames de `GET_VALUE` documentado.
- [x] Stop suspenso termina em ≤2 s (1–2 ms) e o DML não persiste (FR-9); Stop
      rodando quebra as duas conexões e não deixa órfã no caminho normal (FR-10).
- [x] Teardown na ordem `DEBUG_OFF` → `DETACH_SESSION` não pendura o alvo; a ordem
      inversa é documentada como perigosa (FR-11).
- [x] OER para em `reason_oer_breakpoint=26` com `oer=1403` e a máscara 46; remover
      não para mais (FR-12).
- [x] `TADDR` detecta a transação aberta; compile por tipo funciona e restaura os
      parâmetros (FR-13/FR-14); timeout catalogado (FR-15).
- [x] Relatório publicado em `docs/plsql-debugger/functional/debugger-plsql-poc.md` e
      go/no-go emitido (**GO**).

## Resultado

Execução: 2026-11-06 · veredito publicado em 2026-11-07 · **GO** para os PRDs 002+.

| Item | Resultado |
|---|---|
| Suíte histórica `scripts/debug-poc.mjs` (aposentada no bloco M) | **21 pass, 0 fail, 0 skip** (121 s) |
| FR-1..FR-16 | todos **PASS**; nenhum item crítico sem evidência |
| Evidência bruta | [`debugger-plsql-poc.json`](../functional/debugger-plsql-poc.json) |
| Relatório | [`debugger-plsql-poc.md`](../functional/debugger-plsql-poc.md) |

Checklist de liberação:

- [x] Ambiente idempotente (`scripts/setup-debug-test.sql`) e probe 2.5.
- [x] B1 confirmado com ressalva: validar o ID no primeiro `SYNCHRONIZE`.
- [x] B2 confirmado: `info_requested=14` como default; `0` não é equivalente no entry.
- [x] B3 confirmado com ressalva: derivar o slot de `SHOW_BREAKPOINTS(table)` e só
      consultar com o alvo suspenso.
- [x] B4 confirmado com mudança: `break()` não cancela o `CONTINUE` server-side.
- [x] B5 confirmado: `DEBUG_OFF` → `DETACH_SESSION` → `close()` com teto.
- [x] B6 confirmado com correção: joins `t.addr=s.taddr` / `t.ses_addr=s.saddr`.
- [x] B7 confirmado com correção: CLOB/BLOB como descritor truncado; `:qc_ret`.
- [x] Nenhum arquivo em `electron/` ou `src/` foi alterado.

Desvios registrados (detalhe no relatório e em `docs/GUIDELINES.md`):

1. `:__ret` → `:qc_ret` (node-oracledb rejeita binds iniciados por `_`, NJS-098).
2. CLOB de teste 40.000 → 8.000 chars (40k trunca a tabela de linhas).
3. Marcador do FR-5 em linha executável (`NULL;` é otimizado fora).
4. Abort = `reason_knl_exit=25` + `ORA-06543`, não `reason_abort=21`.
5. Join de transação do FR-13 corrigido (`ses_addr = taddr` retorna 0).
6. `SHOW_BREAKPOINTS` bloqueia fora de suspensão.
7. `break()` não interrompe o `CONTINUE` no servidor; teardown precisa de teto.
8. `SET_TIMEOUT` nas duas sessões e `SET_TIMEOUT_BEHAVIOUR` no alvo, antes de
   `DEBUG_ON`; `CONTINUE` longo exige `timeoutMs=0`.
9. `DBMS_DEBUG.EXECUTE`: `:1.extend` falha; atribuir a coleção inteira funciona.
10. `GET_VALUE` de CLOB/BLOB entrega descritor com `data` truncado (~128 chars).

**Veredito:** GO. As ressalvas são de contrato/implementação (PRD-002+), não de
viabilidade do `DBMS_DEBUG`. O PRD-002 está liberado.

## Riscos / pontos de atenção

- **Banco sem `DEBUG CONNECT SESSION`** ou sem `EXECUTE` em `DBMS_DEBUG`: o spike
  falha na largada — o relatório deve registrar exatamente isso (com o GRANT).
- **Schema `qc_debug_test` já existente com senha diferente:** o script deve
  `ALTER USER` de forma idempotente e não apagar objetos de negócio; os objetos de
  teste usam prefixo `dbg_poc_`.
- **DB < 12c** (sem `ALL_PLSQL_OBJECT_SETTINGS`): não bloqueia; PRD-002 tolera.
- **Ambiente 21c/23ai**: comportamentos de `reason_*`, `libunittype` e OER devem ser
  registrados — alimentarão mensagens pt-BR (PRD-006).
- **Alvo pendurado no teardown:** usar `SET_TIMEOUT`/`SET_TIMEOUT_BEHAVIOUR` e tetos;
  nunca `ALTER SYSTEM KILL`; se uma sessão descartável ficar presa, registrar e
  reiniciar o container, não o banco de negócio.
- **Objeto de teste wrapped**: fica em apêndice do relatório (mensagem esperada).
- Spike escreve no banco (DDL/DML de teste) — usar schema dedicado; nada em objetos
  de negócio.

## Execução

- Progresso: este PRD.
- Sem testes automatizados (é spike); evidências coladas no relatório.
- Final: este PRD atualizado (seção Resultado) e PRD-002 liberado com go/no-go
  explícito nos itens críticos (**GO** em 2026-11-07).
