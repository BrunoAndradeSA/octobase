# POC do motor `DBMS_DEBUG` — relatório go/no-go (PRD-001)

> **Nota (2026-12-16 — bloco M):** o script descartável `scripts/debug-poc.mjs` foi aposentado. A cobertura viva do protocolo/DBMS_DEBUG está em `scripts/debug-smoke.mjs` (motor de produção), `scripts/debug-ui-smoke.mjs` (app real + IPC/UI) e nos testes de `electron/debug/`; este documento permanece como relatório histórico do go/no-go original.


Execução: 2026-11-06 · Relatório: 2026-11-07 · Status: **GO** para os PRDs 002+,
com as correções de contrato listadas em [Desvios e decisões](#desvios-e-decisões).

## Ambiente e reprodutibilidade

| Item | Valor |
|---|---|
| Banco | Oracle Database 21c Express Edition (`gvenzl/oracle-xe:21-slim`, container `oracle-db`) |
| Probe | `SYS.DBMS_DEBUG` versão **2.5** (`PROBE_VERSION` → 2.5) |
| Driver | `oracledb` 6.10.0 (Node.js) |
| Schema de teste | `qc_debug_test` (criado por `scripts/setup-debug-test.sql`) |
| Credenciais | somente `QC_TEST_USER`, `QC_TEST_PASSWORD`, `QC_TEST_CONNECT`; nada em arquivo do repositório |
| Evidência bruta | [`debugger-plsql-poc.json`](debugger-plsql-poc.json) |
| Resultado da suíte | **21 pass, 0 fail, 0 skip** (121 s) |

Comandos usados (histórico da POC — ver nota acima):

```bash
# setup (SYSDBA; pede a senha por ACCEPT ... HIDE)
sqlplus sys/<senha>@localhost:1521/XEPDB1 as sysdba \
  @scripts/setup-debug-test.sql

# POC
QC_TEST_USER=qc_debug_test \
QC_TEST_PASSWORD=... \
QC_TEST_CONNECT=localhost:1521/XEPDB1 \
QC_POC_LONG_SLEEP=65 \
node scripts/debug-smoke.mjs   # script atual (o POC original foi aposentado)
```

O setup foi executado três vezes com exit 0; a última execução listou **7 objetos**
`DBG_POC%` e restaurou `PLSQL_DEBUG=FALSE`, `PLSQL_OPTIMIZE_LEVEL=2` na sessão.

Referências técnicas: `DBMS_DEBUG` para o protocolo de depuração e `sys.diutil`
para `BOOLEAN`. O protocolo não é especificado por uma referência externa; os
comportamentos abaixo são medições desta POC.

## Matriz de resultados

| FR | Cenário | Resultado | Evidência principal |
|---|---|---|---|
| FR-1 | setup/settings | **PASS** | 7 objetos `VALID`, `PLSQL_DEBUG=TRUE`, `PLSQL_OPTIMIZE_LEVEL=1`, probe 2.5 |
| FR-2 | initialize/attach/IDs | **PASS** | `debug_session_id` de 56 chars, distinto de `sid`/`serial`; ID errado só falha no primeiro `SYNCHRONIZE` (31) |
| FR-3 | `SYNCHRONIZE`/`run_info` | **PASS** | entry reason 2 sem linha; hit reason 3 linha 11, `stackDepth=2`, `breakpoint#=1`; sem ORA de bind |
| FR-3 | `info_requested=0` + `GET_RUNTIME_INFO` | **PASS** | não equivalente no entry (`error_exception`, linha 1); funciona após o hit |
| FR-4 | breakpoint standalone + delete | **PASS** | `bp#=1`; `DELETE` success; não dispara depois |
| FR-4 | breakpoint package body + namespace errado | **PASS** | `SET` devolve `bp#=0`, slot efetivo 1 via `SHOW_BREAKPOINTS`; `DELETE(0)`=13, `DELETE(1)` success; namespace errado=12 e não dispara |
| FR-5 | matriz `GET_VALUE` | **PASS** | escalares, CLOB/BLOB como descritor, RAW hex, BOOLEAN; `V_NULL`=32; missing=3; frame 99=1 |
| FR-6 | function/BOOLEAN/out-binds | **PASS** | retorno 21 via `:qc_ret`; BOOLEAN IN/OUT via `diutil` (1→0); bind BOOLEAN cru=PLS-00382 |
| FR-7 | `PRINT_BACKTRACE` | **PASS** | `stackDepth=3`; frames 1 oculto, 2 `DBG_POC_PROC` linha 12, 3 `DBG_POC_PKG.INNER` linha 5 |
| FR-8 | breakpoint deferred | **PASS** | breakpoint antes do `SYNCHRONIZE` dispara; linha 999=`error_illegal_line` (12) |
| FR-9 | Stop suspenso | **PASS** | abort em 1–2 ms; reason 25, `terminated=1`, ORA-06543; DML não persiste; `TADDR` nulo |
| FR-10 | Stop rodando/`break()` | **PASS** | `break()` não cancela o `CONTINUE` server-side; retorna em ~5 s; nenhuma órfã após `close()` |
| FR-11 | ordem do teardown | **PASS** | `DEBUG_OFF`→`DETACH` deixa alvo usável; `DETACH` primeiro deixa `pipe get`, reattach não resgata e `close` deixa órfã |
| FR-12 | OER 1403/6510 | **PASS** | reason 26, `oer=1403`, `sqlcode=100`; delete remove; `break_exception=2` → reason 11; 6510→sqlcode 1 |
| FR-13 | `TADDR`/transação aberta | **PASS** | `TADDR` String hex; joins corretos: `t.addr=s.taddr` e `t.ses_addr=s.saddr`; `V$OPEN_TRANSACTION` não existe |
| FR-14 | compilação debug por tipo | **PASS** | procedure `COMPILE DEBUG` ok; package body `COMPILE BODY DEBUG`=ORA-00933; usar `PLSQL_DEBUG=TRUE`; restore ok |
| FR-15 | timeout/`callTimeout` | **PASS** | `SET_TIMEOUT` nas duas sessões antes de `DEBUG_ON`; `continue_on_timeout` → 31; `nodebug` → 25; CONTINUE de 65 s ok |
| FR-16 | `DBMS_DEBUG.EXECUTE` | **PASS** | SQL/PLSQL ok; `:1 := coleção` ok; `:1.extend`=ORA-01008; bind escalar=PLS-00382; drain de `DBMS_OUTPUT` ok |

## Evidências por requisito

### FR-1 — setup e idempotência

- `ALL_PLSQL_OBJECT_SETTINGS`: 7 linhas (`DBG_POC_ERR`, `DBG_POC_ERR_USER`,
  `DBG_POC_PKG` spec e body, `DBG_POC_PROC`, `DBG_POC_SLOW`, `DBG_POC_TYPES`) com
  `PLSQL_DEBUG='TRUE'` e `PLSQL_OPTIMIZE_LEVEL=1`.
- Todos os objetos `VALID`; `DBG_POC_LOG` como tabela de DML.
- `PROBE_VERSION` = 2.5 (major 2, minor 5).
- O setup usa `DBMS_ASSERT.ENQUOTE_NAME(l_pwd, false)` para a senha e reconecta como o
  schema de teste via `connect qc_debug_test/"&qc_password"@&qc_connect`. Nesta
  instância XE a senha entre aspas tem limite de 28 caracteres; a POC usa
  `openssl rand -hex 14`.

### FR-2 — IDs e `ATTACH_SESSION` (B1)

- `INITIALIZE` devolveu um `debug_session_id` de **56 caracteres**, distinto do
  `sid`/`serial#` do alvo e da supervisora.
- Contrato observado suficiente para o PRD-002:
  `{ debugId, oracleDebugSessionId, target:{sessionId,sid,serial}, supervisor:{…} }`.
- **Desvio:** `ATTACH_SESSION` com ID inexistente **retorna success** (não lança ORA).
  A falha aparece no primeiro `SYNCHRONIZE`, que devolve
  `error_timeout=31` (com `SET_TIMEOUT(2)`, em ~2 s). O produto deve validar o ID
  pelo primeiro evento/timeout, não pelo retorno do attach.

### FR-3 — `SYNCHRONIZE`, `run_info` e `info_requested` (B2)

- No entry: `ret=0`, `reason=2` (`reason_interpreter_starting`), sem `line`/`program`;
  `interpreterDepth=1`.
- No breakpoint: `ret=0`, `reason=3`, `line=11`, `stackDepth=2`, `breakpoint#=1`,
  `program={namespace:1,name:'DBG_POC_PROC',owner:'QC_DEBUG_TEST'}`.
- `GET_RUNTIME_INFO` após o hit devolve os mesmos valores (linha 11, stack 2, bp 1).
- `GET_VALUE` inexistente → `error_no_such_object=3`; frame 99 →
  `error_bogus_frame=1`.
- O `runtime_info` serializado em binds escalares atravessa `SYNCHRONIZE` →
  `CONTINUE`/`GET_RUNTIME_INFO` sem ORA-06550/ORA-01008.
- **Desvio:** `info_requested=0` + `GET_RUNTIME_INFO` **não** é equivalente ao
  `info_requested=14` no entry. Com 0, o primeiro `GET_RUNTIME_INFO` devolve
  `error_exception=28` e `line=1`; após o hit ele funciona. O PRD-002 deve usar
  `info_requested=14` por padrão.

### FR-4 — `SET_BREAKPOINT`/`DELETE_BREAKPOINT` (B3)

- Procedure standalone: `bp#=1`, hit na linha 11, `DELETE(1)` success; nova execução
  não para.
- Package body: `SET_BREAKPOINT` devolveu `breakpoint#=0`, mas o slot ativo é **1**;
  `SHOW_BREAKPOINTS(table)` mostra o breakpoint ativo na linha 5.
- `DELETE_BREAKPOINT(0)` → `error_no_such_breakpt=13`; `DELETE_BREAKPOINT(1)` →
  success. O PRD-002 deve derivar o slot efetivo da tabela, não confiar no OUT.
- Namespace errado (`pkgspec_or_toplevel`) na mesma linha do body →
  `error_illegal_line=12` e não dispara.
- **Descoberta operacional:** `SHOW_BREAKPOINTS` (listing ou table) **bloqueia**
  quando o alvo não está suspenso; consultar somente após um hit (ou em paralelo ao
  tratamento do evento).

### FR-5 — `GET_VALUE` e matriz P5

Valores medidos em `DBG_POC_TYPES` (linha executável 21, após as atribuições):

| Variável | Tipo | Retorno | Valor / observação |
|---|---|---|---|
| `V_NUMBER` | NUMBER | success | `123.45` |
| `V_VARCHAR` | VARCHAR2 | success | `Ação çãõ` |
| `V_DATE` | DATE | success | `05-NOV-26`; com `format='YYYY-MM-DD'` → `2026-11-05` |
| `V_TIMESTAMP` | TIMESTAMP | success | `05-NOV-26 12.34.56.789000 PM`; `format` ignorado |
| `V_CLOB` | CLOB 5.000 | success | descritor `open=F, temp=T, length=5000, chunksize=32600, data=...` (~128 chars) |
| `V_BIGCLOB` | CLOB 8.000 | success | descritor; `length=8000` |
| `V_BLOB` | BLOB 5.000 | success | descritor; `data` em hex; `length=5000` |
| `V_RAW` | RAW(8) | success | `deadbeef` (hex minúsculo) |
| `V_BOOL` | BOOLEAN | success | `TRUE` |
| `V_PLS` | PLS_INTEGER | success | `42` |
| `V_BF` | BINARY_FLOAT | success | `3.1400001E+000` |
| `V_NULL` | NUMBER nulo | `error_nullvalue=32` | — |
| `NAO_EXISTE` | — | `error_no_such_object=3` | — |
| frame 99 | — | `error_bogus_frame=1` | — |

Limitações medidas:

- CLOB de **40.000** chars trunca a tabela de linhas do debug (breakpoints após a
  atribuição passam a falhar). O objeto de teste usa **8.000** chars, ainda > 4 KB.
- `NULL;` é otimizado fora da tabela de linhas; o marcador do FR-5 fica numa linha
  executável (`dbms_output.put_line('types')`).
- CLOB/BLOB **não** vêm com o conteúdo completo; `data` é truncado e `length` é o
  tamanho real. Para leitura integral, o PRD-005 precisa de estratégia própria
  (não faz parte deste spike).

### FR-6 — Function, BOOLEAN e out-binds

- `dbg_poc_pkg.f(7)` retornou **21**.
- `:__ret` **não é reconhecido** pelo node-oracledb: nomes de bind iniciados por `_`
  caem em `NJS-098` (0 placeholders encontrados). A POC usa `:qc_ret`.
- `p2 IN OUT` e `p3 OUT` chegaram ao cliente (`"in:depois do insert"`, `9`).
- BOOLEAN IN/OUT via `sys.diutil.int_to_bool`/`bool_to_int`: entrada 1, saída 0.
- Bind BOOLEAN cru → `ORA-06550`/`PLS-00382`.

### FR-7 — `PRINT_BACKTRACE` (R4)

- Pilha com `stackDepth=3` no hit de `dbg_poc_pkg.inner`.
- `PRINT_BACKTRACE(listing)`:
  ```text
  [Line 5]     l_dummy := l_dummy + 1; -- BREAKPOINT: pkg_inner_number
  [Line 12]   dbg_poc_pkg.inner(l_local);   -- STACK: pkg_inner_number
  <source not available>
  ```
- `PRINT_BACKTRACE(table)`:
  | índice | owner | name | line | entrypoint |
  |---|---|---|---|---|
  | 1 | — | — | 0 | `<hidden>` |
  | 2 | `QC_DEBUG_TEST` | `DBG_POC_PROC` | 12 | — |
  | 3 | `QC_DEBUG_TEST` | `DBG_POC_PKG` | 5 | `INNER` |

- Mapeamento de `GET_VALUE`: frame **0** = frame atual; frame **N≥1** = índice N da
  tabela (1 = bloco anônimo oculto, 2 = chamador, 3 = atual). Para ler `L_LOCAL` do
  chamador, usar frame 2. Frame 1 devolve `error_no_debug_info`.
- `PRINT_BACKTRACE(listing)` só tem nomes de unidade nos frames 2+; o frame 1 oculto
  é o bloco anônimo.

### FR-8 — breakpoint deferred

- `SET_BREAKPOINT` antes do `SYNCHRONIZE` **dispara** normalmente; o PRD-002 pode
  aplicar breakpoints pendentes antes do entry.
- Linha 999 → `error_illegal_line=12`.

### FR-9 — Stop suspenso

- `CONTINUE(run_info, 8192)` terminou em **1–2 ms**.
- `reason=25` (`reason_knl_exit`), `terminated=1`; **não** `reason_abort=21`.
- O alvo recebeu `ORA-06543: PL/SQL: execution error - execution aborted`.
- DML de `dbg_poc_log`: 0 linhas antes, no breakpoint, após o abort e após o close.
- `TADDR` nulo após o abort; `close()` em 2 ms; sessão do alvo desapareceu.
- O PRD-002 deve tratar `reason_knl_exit` + ORA-06543 como “stop solicitado”, não
  como erro fatal.

### FR-10 — Stop rodando (`break()`)

Cenário: `dbg_poc_slow(5)` em `dbms_lock.sleep`, `break()` 1,2 s após o `CONTINUE`.

| `break()` em | `break()` | `CONTINUE` | Resultado no alvo | Órfãs |
|---|---|---|---|---|
| alvo | ~1 ms | retorna reason 25 após 5 s | `execute` do alvo recebe ORA-01013 | nenhuma |
| supervisora | ~0 ms | cliente recebe ORA-01013 após 5 s | alvo termina normalmente | nenhuma |

- **Desvio importante:** `break()` **não cancela** o `CONTINUE` server-side. Ele
  cancela a chamada cliente corrente; o servidor só termina quando o alvo termina.
- O teardown do PRD-002 não pode esperar indefinidamente: usar `close()` com teto e
  fechar **as duas** conexões; nenhuma órfã foi observada nesse caminho.

### FR-11 — ordem do teardown (B5)

- **(a) `DEBUG_OFF` → `DETACH_SESSION`:** `DEBUG_OFF` é depurável; a POC inicia
  `debug_off` no alvo e drena o evento no supervisor (`SYNCHRONIZE` reason 2 →
  `CONTINUE` reason 25). Alvo usável depois; `close()` em ~2 ms; sem órfã.
- **(b) `DETACH_SESSION` primeiro:** alvo fica em `pipe get`; reattach com o mesmo
  `debug_session_id` funciona, mas `CONTINUE(8192)` com o `run_info` antigo devolve
  campos nulos e não resgata; `close()` do alvo estoura o teto (6 s) e deixa sessão
  órfã.
- Ordem obrigatória no produto: **abortar se suspenso → `DEBUG_OFF`+drain →
  `DETACH_SESSION` → `close()` com teto**. Nunca `ALTER SYSTEM KILL` no produto;
  limpeza externa só em ambiente descartável de teste.

### FR-12 — OER (P2)

- `SET_OER_BREAKPOINT(1403)`; `dbg_poc_err` parou com
  `reason=26`, `oer=1403`, `sqlcode=100`, linha 4.
- `DELETE_OER_BREAKPOINT(1403)` remove; nova execução não para e termina com
  ORA-01403.
- Sem OER mas com `break_exception=2` → `reason_exception=11` com `oer=1403`.
- OER 6510 → `reason=26`, `oer=6510`, `sqlcode=1`. Mapeamento: 1403→100, 6510→1,
  demais negativo.
- `info_requested=46` foi usado para obter OER/sqlcode.

### FR-13 — `TADDR` e transação aberta (B6)

- No breakpoint após o `INSERT`, `V$SESSION.TADDR` = `000000007CD9AE10`
  (tipo `String`, hex).
- `V$TRANSACTION.ADDR` = o mesmo valor, porém tipo `Buffer`; `SES_ADDR` =
  `S$SESSION.SADDR`. Normalizar os dois formatos antes de comparar.
- Joins medidos: `t.addr = s.taddr` → **1**; `t.ses_addr = s.saddr` → **1**;
  `t.ses_addr = s.taddr` (texto original do PRD) → **0**.
- `V$OPEN_TRANSACTION` **não existe** nesta instância.
- Após `ROLLBACK`, `TADDR` volta a nulo.
- O aviso de transação aberta pode usar `TADDR` não nulo; se o `SELECT` em
  `V_$SESSION` não estiver concedido, omitir o aviso.

### FR-14 — compilação debug por tipo (R5)

| Comando | Resultado |
|---|---|
| `ALTER SESSION SET PLSQL_DEBUG=TRUE` | ok |
| `ALTER SESSION SET PLSQL_OPTIMIZE_LEVEL=1` | ok |
| `ALTER PROCEDURE dbg_poc_proc COMPILE DEBUG` | ok |
| `ALTER PACKAGE dbg_poc_pkg COMPILE BODY DEBUG` | **ORA-00933** |
| `ALTER PACKAGE dbg_poc_pkg COMPILE BODY PLSQL_DEBUG=TRUE PLSQL_OPTIMIZE_LEVEL=1` | ok (equivalente) |
| `ALTER PACKAGE dbg_poc_pkg COMPILE DEBUG` (spec) | ok |
| `CREATE OR REPLACE` com sessão debug | objeto criado com `PLSQL_DEBUG=TRUE`, `PLSQL_OPTIMIZE_LEVEL=1` |
| Restore `PLSQL_DEBUG=FALSE`, `PLSQL_OPTIMIZE_LEVEL=2` | ok |

O PRD-002/PRD-003 devem usar a forma `PLSQL_DEBUG=TRUE` para package body; o texto
original do FR-14 (`COMPILE BODY DEBUG`) está incorreto e foi ajustado neste PRD.

### FR-15 — timeout e `callTimeout`

- `SET_TIMEOUT` precisa ser chamado nas **duas** sessões e `SET_TIMEOUT_BEHAVIOUR`
  no **alvo**, sempre **antes** de `DEBUG_ON`. Depois de armado, qualquer chamada
  `DBMS_DEBUG` na conexão do alvo bloqueia (inclusive `SET_TIMEOUT_BEHAVIOUR`).
- `continue_on_timeout` + `SET_TIMEOUT(5)`:
  - `SYNCHRONIZE` do supervisor → `error_timeout=31` em ~5 s;
  - alvo continua executando (`V$SESSION` em `PL/SQL lock timer`);
  - `DEBUG_OFF` explícito é enfileirado, executa e o alvo termina; `close` ok.
- `nodebug_on_timeout`:
  - após ~5 s o supervisor recebe `reason_knl_exit=25` (corrida com `error_timeout`);
  - o alvo desliga o debug e segue até o fim (8 s);
  - `DEBUG_OFF` posterior é uma chamada normal e retorna em ~1 ms.
- `CONTINUE` de 65 s com `timeoutMs=0` (callTimeout desligado só na chamada)
  terminou com reason 25 em 65.003 ms, sem NJS-123.
- **Atenção:** `conn.callTimeout=0` sozinho não basta — o helper `exec` restaura o
  `callTimeout` por chamada. O PRD-002 precisa de um parâmetro explícito de timeout
  para `CONTINUE` longo ou de um canal sem timeout.

### FR-16 — `DBMS_DEBUG.EXECUTE` (v1.1)

- `EXECUTE` com SQL (`select 1 from dual`) e PL/SQL (`begin null; end;`,
  `dbms_output.put_line`) funciona no contexto `-1`.
- Resultados:
  - `:1 := sys.dbms_debug_vc2coll(...)` funciona;
  - `:1.extend(1)` / `:1(1) := ...` → **ORA-01008**;
  - `:1 := 1` → **PLS-00382** (a coleção é de VARCHAR2);
  - `bind_results=1` sem `:1` no comando → **ORA-01006**;
  - coleção de resultados **não inicializada** → ORA-06531, mesmo com
    `bind_results=0` (inicializar sempre).
- Drenar `DBMS_OUTPUT` do alvo funciona com
  `dbms_output.get_line` + `:1 := sys.dbms_debug_vc2coll(status, line)`; a POC
  obteve `status=0` e a linha pendente do alvo.
- Não integrar no v1; o PRD-004/005 podem usar o padrão de atribuição de coleção se
  decidirem exibir `DBMS_OUTPUT`.

## Contratos B1–B7: veredito

| Contrato | Veredito | Ajuste necessário |
|---|---|---|
| B1 — IDs/`ATTACH_SESSION` | **Confirmado com ressalva** | ID errado não falha no attach; detectar no primeiro `SYNCHRONIZE`/timeout |
| B2 — `run_info` serializado | **Confirmado** | usar `info_requested=14`; 0 + `GET_RUNTIME_INFO` não é equivalente no entry |
| B3 — `program_info`/breakpoints | **Confirmado com ressalva** | package body pode devolver `bp#=0`; derivar slot de `SHOW_BREAKPOINTS(table)`; só consultar com alvo suspenso |
| B4 — Stop/teardown por estado | **Confirmado com mudança** | `break()` não cancela o `CONTINUE`; fechar as duas conexões com teto |
| B5 — ordem `DEBUG_OFF`→`DETACH` | **Confirmado** | manter a ordem; `DEBUG_OFF` é depurável e precisa de drain |
| B6 — `TADDR`/transação | **Confirmado com correção** | join `t.addr=s.taddr` ou `t.ses_addr=s.saddr`; normalizar String×Buffer; `V$OPEN_TRANSACTION` não existe |
| B7 — matriz de tipos/hex | **Confirmado com correção** | CLOB/BLOB vêm como descritor truncado; TIMESTAMP ignora `format`; renomear `:__ret` → `:qc_ret` |

## Desvios e decisões

1. **`:__ret` → `:qc_ret`.** O node-oracledb ignora binds cujo nome começa com `_`
   (NJS-098). O contrato da spec e dos PRDs 004/005 foi atualizado para `:qc_ret`.
2. **CLOB de teste 40.000 → 8.000 chars.** 40k trunca a tabela de linhas e quebra
   breakpoints após a atribuição; 8k ainda exercita CLOB > 4 KB.
3. **Marcador do FR-5 em linha executável.** `NULL;` é otimizado fora da tabela de
   linhas; o marcador foi movido para `dbms_output.put_line('types')`.
4. **Abort = `reason_knl_exit` (25), não `reason_abort` (21).** O alvo recebe
   ORA-06543; o produto deve tratar os dois sinais como stop solicitado.
5. **Join de transação do PRD-13 estava errado.** Usar `t.addr = s.taddr` ou
   `t.ses_addr = s.saddr`; o join original retorna 0.
6. **`SHOW_BREAKPOINTS` bloqueia fora de suspensão.** Não consultar antes do primeiro
   hit.
7. **`break()` não interrompe o `CONTINUE` no servidor.** O teardown precisa de teto
   e `close()` das duas conexões.
8. **`SET_TIMEOUT`/`SET_TIMEOUT_BEHAVIOUR` antes de `DEBUG_ON`.** No alvo, depois de
   armado, chamadas `DBMS_DEBUG` bloqueiam.
9. **`DBMS_DEBUG.EXECUTE`:** `:1.extend` falha; atribuir coleção inteira funciona;
   inicializar a coleção de resultados sempre.
10. **`GET_VALUE` de CLOB/BLOB** devolve descritor com `data` truncado (~128 chars);
    `length` é o tamanho real. Planejar leitura integral no PRD-005.

## Go/no-go por item crítico

| Item | Veredito | Justificativa |
|---|---|---|
| FR-2 — IDs/attach | **GO com ressalva** | IDs distintos e contrato suficiente; validar ID pelo primeiro evento, não pelo attach |
| FR-3 — `run_info` | **GO** | serialização estável, sem ORA de bind |
| FR-4 — breakpoints | **GO** | standalone e package body funcionam; derivar slot efetivo |
| FR-7 — backtrace | **GO** | listing e tabela navegáveis; mapeamento de frames documentado |
| FR-10 — Stop rodando | **GO com mudança** | `break()` não cancela CONTINUE; usar teto + close das duas conexões |
| FR-11 — teardown | **GO** | ordem confirmada; inversa é perigosa e documentada |
| FR-12 — OER | **GO** | 1403/6510 e `break_exception` medidos |
| FR-14 — compilação | **GO com correção** | package body exige `PLSQL_DEBUG=TRUE`; texto do PRD ajustado |

**Veredito global: GO** para iniciar o PRD-002 com as correções acima. Nenhum item
crítico ficou sem evidência; as ressalvas são de contrato/implementação, não de
viabilidade do `DBMS_DEBUG`.

## Limitações e riscos residuais

- **Sessões órfãs em cenários de falha:** o FR-11 mostra que `DETACH` primeiro deixa
  o alvo em `pipe get`; a POC limpa o ambiente descartável com
  `ALTER SYSTEM KILL SESSION ... IMMEDIATE`, mas o produto **nunca** fará isso.
- **CLOB/BLOB grandes:** o descritor do `GET_VALUE` não entrega o conteúdo completo;
  o PRD-005 precisa decidir entre ler em chunks via `EXECUTE` ou limitar a exibição.
- **`REASON_*`/`libunittype` variam por versão:** os valores medidos são do 21c XE;
  o PRD-006 deve tratar desconhecidos sem quebrar.
- **Timeout é configurável nas duas pontas:** esquecer o alvo faz o `SYNCHRONIZE`
  retornar `error_timeout` e o alvo continuar suspenso; o produto deve sempre
  configurar as duas sessões antes do `DEBUG_ON`.
- **O protocolo não tem especificação externa:** a UX é decisão local do OctoBase;
  o motor é escolhido por evidência própria.

## Artefatos

- `scripts/setup-debug-test.sql` — ambiente idempotente (7 objetos, grants, quota).
- `scripts/debug-poc.mjs` — suíte histórica FR-1..FR-16, credenciais via `QC_TEST_*` (aposentado no bloco M; cobertura viva em `scripts/debug-smoke.mjs` + `scripts/debug-ui-smoke.mjs` + `npm run test:debug-*`).
- `docs/plsql-debugger/functional/debugger-plsql-poc.json` — evidência bruta desta
  execução (21 pass).
- Este relatório.
