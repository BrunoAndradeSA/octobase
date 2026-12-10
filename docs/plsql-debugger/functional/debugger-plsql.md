# Especificação funcional — Debugger PL/SQL (OctoBase)

Data: 2026-11-03 · Status: **implementada (v1) em 2026-11-08; smoke E2E real em 2026-11-09 (motor 18/18, UI/IPC 4/4)** — PRDs 001–007 concluídos; fechamento em [prd-007](../prd/prd-007-debugger-fechamento.md). POC concluído em 2026-11-07 (21/21, GO).
Execução por PRDs numerados em [`docs/plsql-debugger/prd/`](../prd/README.md) (`prd-001` → `prd-007`);
plano de referência em `plans/` (os PRDs trazem o detalhamento executável).

## 1. Intenção e porquê

Permitir que o desenvolvedor depure, **dentro do próprio OctoBase**, procedures e
functions Oracle (standalone ou em packages), sem recorrer a ferramentas externas,
com experiência equivalente à de uma IDE moderna:
botão **Debug** no Explorer, breakpoints no editor Monaco, execução passo a passo,
destaque da linha atual, inspeção de variáveis por hover e um painel lateral de
**Variáveis | Pilha**.

O OctoBase já possui os pilares que tornam isto viável: sessões multi-aba
(`docs/GUIDELINES.md`), Program Window com Monaco multi-unit para packages,
`ALL_ARGUMENTS` no Code Assistant, marcação de sessões no `v$session` e
guardas de encerramento. O que falta é o núcleo de debug — e hoje há apenas um
MVP residual e inconsistente na sidebar (será **removido**, ver Decisão 5).

## 2. Fundamento técnico

- O motor usa `DBMS_DEBUG` com sessão dedicada e compilação com informações de
  debug. A UI oferece Start/Run, Step Into/Over/Out, Run to Cursor, Run until
  Exception, hover de valor, watch list, visualização de coleções, breakpoints por
  linha e error breakpoints por código.
- `BOOLEAN` não atravessa SQL*Net; a conversão usa `sys.diutil`
  (`int_to_bool`/`bool_to_int`).
- Compilar com debug info usa `PLSQL_DEBUG` e `PLSQL_OPTIMIZE_LEVEL = 1`
  (otimização 2 elimina/reordena linhas).
- As duas sessões de debug são marcadas como `MODULE='OctoBase'`,
  `ACTION='DBMS_DEBUG'` e
  `CLIENT_IDENTIFIER='octobase:debug-target:<debugId>'` (alvo) /
  `octobase:debug-sup:<debugId>` (supervisora).
- Multi-unit e packages seguem a mesma mecânica de unidades; o Start compila
  silenciosamente o buffer sujo e aborta na primeira falha.
- A escolha do protocolo e do motor é decisão local, baseada no Oracle e na
  implementação de referência descrita em §3.2.

## 3. Fontes analisadas

### 3.1 Referências técnicas

- **Oracle `DBMS_DEBUG`**: protocolo de depuração, breakpoints, steps, inspeção de
  variáveis e encerramento.
- **Oracle `sys.diutil`**: conversão de BOOLEAN para tráfego SQL*Net.
- **Oracle `PLSQL_DEBUG`/`PLSQL_OPTIMIZE_LEVEL`**: compilação com informações de
  debug.
- **`thepaneb/vscode-utplsql`** (MIT © Gil Cleber Barboza): arquitetura de
  referência para conexão, compilação e ciclo de debug.

### 3.2 vscode-utplsql (`thepaneb/vscode-utplsql`, MIT © Gil Cleber Barboza)

- Implementação real (não um esqueleto): cliente `DBMS_DEBUG` puro (`src/dbmsDebug.ts`),
  adapter DAP in-process (`src/debugger.ts`), compilação com debug info
  (`src/compileForDebug.ts`: `ALTER … COMPILE DEBUG PLSQL_OPTIMIZE_LEVEL = 1`),
  verificação de grants (`checkDebugAccess`), teardown com `conn.break()` + teto de
  timeout, breakpoints "deferred" pendurados até o entry.
- Arquitetura replicável: **duas sessões dedicadas** — alvo executa
  (`INITIALIZE`+`DEBUG_ON` → chama o programa), supervisora comanda
  (`ATTACH_SESSION`→`SYNCHRONIZE`→`CONTINUE`). Sem `STEP_*`; stepping = `CONTINUE`
  com `breakflags` (`break_next_line` / `break_any_call` / `break_any_return`,
  `break_exception`). Variáveis: `GET_VALUE(name)` uma a uma; **não há enumeração**
  de variáveis no Probe; pilha apenas com `PRINT_BACKTRACE`.
- **Não reutilizado**: acoplamento a `ut_runner` (nosso debuggee é bloco anônimo com
  binds), DAP/VSCode, alinhamento arquivo↔objeto via `ALL_SOURCE` (não se aplica:
  exibimos a fonte armazenada, linhas 1-based idênticas), pilha de 1 frame.
- **Limitações herdadas** (documentadas pelo próprio projeto e confirmadas pelo
  diagnóstico): sem pausa assíncrona; variáveis read-only no v1 (ver §12); variáveis
  não têm tipo no Probe; breakpoints antes do entry são ignorados (por isso flush
  pós-ENTRY); namespace errado falha **em silêncio** (mitigado por
  `GET_LINE_MAP`/testes — ver PRD-006).
- **Licença MIT**: o cliente puro será **reimplementado no estilo do projeto**
  (molde `electron/packageMembers.ts`), incorporando as lições acima; sem cópia literal
  é necessária, a atribuição de origem ficará no cabeçalho e no README do módulo.

### 3.3 Base do OctoBase (código real)

- Abas = sessões próprias (`sessions: Map`), multi-sessão (`docs/GUIDELINES.md`).
- `connections:open` com `role: 'sql' | 'program'` + `identifyOracleSession`
  (`MODULE/ACTION/CLIENT_IDENTIFIER` — será estendida para marcar o alvo de debug;
  `kind:'debug'` já existe no main).
- `oracle:source` lê `all_source` — mesma numeração que o Probe reporta
  (**sem offset**). Package: `createProgramDoc` (Cabeçalho/Corpo).
- `oracle:completionPackageMembers` já consulta `all_arguments` + `all_procedures`
  com formatação de tipo (`packageArgumentType`) e modo (`packageMode`) — base do
  diálogo de parâmetros; overloads aparecem como itens separados.
- `oracle:objectCompile` (sessão transiente, `ALL_ERRORS` estruturado) — padrão
  reutilizado para "Compilar com debug info".
- Monaco: `EDITOR_OPTIONS`/`SOURCE_OPTIONS` em `src/theme/monaco.ts`; markers e
  decorations whole-line já em uso (erros de compilação) → reuso para linha atual.
- Sessão de debug anterior (MVP): painel "Debugger" na sidebar + canais
  `debug:init`/`debug:probe`/`debug:breakpoint` e `debugConn` global fora do
  registry — **defeituoso por protocolo** (INITIALIZE na sessão errada; sem
  DEBUG_ON; sem alvo) e fora de multi-sessão. **Removido** nesta entrega
  (PRD-003).
- Encerramento: `before-quit` fecha `sessions` e o **registry de debug** (abort
  com teto de 3 s) — PRD-002/PRD-006/PRD-007.

## 4. Approaches considerados

- **A. `DBMS_DEBUG` clássico (Probe) — escolhido.** Embutido no Oracle (11g→26ai);
  cliente PL/SQL puro via node-oracledb; arquitetura provada pelo vscode-utplsql;
  sem infraestrutura extra; resolve 95% dos casos (linha atual, variáveis, pilha,
  stepping). Custo: exige objeto com debug info; sem pausa assíncrona; já
  **"deprecated" desde 12.2** (docs atuais indicam JDWP) — mas distribuído e funcional.
  Mitigação: `DebugEngine` abstraído atrás de interface (troca futura por JDWP sem
  tocar UI/IPC).
- **B. `DBMS_DEBUG_JDWP` — rejeitado.** Protocolo JDWP 1.4 sobre TCP: exigiria
  implementar um adapter JDWP inteiro em Node (não há cliente maduro), a sessão do
  **banco conecta de volta no host:porta da IDE** (firewall/NAT), e nenhum ganho de UX
  proporcional. Reavaliar apenas se o DBMS_DEBUG for removido.
- **C. `SQL_TRACE`/profiler/TKPROF — rejeitado**: não é depuração interativa.
- **D. Ferramenta externa — rejeitado**: fora do
  objetivo do produto (autossuficiência da IDE).

## 5. Experiência desejada (UX)

1. No **Explorer**, ao lado de **Editar** (header do detalhe do objeto) e no **popmenu**
   de contexto, botão **Debug** para: PROCEDURE, FUNCTION standalone e PACKAGE.
   No PACKAGE, a **sidebar de debug** (que substitui o Explorer) oferece o seletor de
   subprograma/overload; a toolbar apenas inicia/continua/stepa, sem seletor.
2. Clique em Debug → abre/reutiliza o **Program Window em modo debug** (fonte do banco;
   package com sub-abas Cabeçalho/Corpo); ícone 🐞 no cabeçalho e âncora de sessão de
   debug na aba.
3. Breakpoints no gutter (criar/remover antes e durante a sessão); `Ctrl+B`
   (registrar no keymap `commandId → chords[]` quando existir — `docs/GUIDELINES.md`).
4. **Iniciar (F9)** → **diálogo de parâmetros**: nome, tipo, direção (IN/OUT/IN OUT),
   valor inicial (OUT/IN OUT aceitam vazio/NULL); `DEFAULT_VALUE` de `all_arguments`
   vira valor sugerido; overloads como itens separados; BOOLEAN via checkbox
   (convertido por `sys.diutil`); BLOB/RAW de entrada em hex Oracle `X'...'` ou
   `0x...` (dígitos pares); tipos não suportados desabilitados com explicação.
5. **Compile automático**: buffer sujo ⇒ compila silenciosamente (com debug info e
   `PLSQL_OPTIMIZE_LEVEL = 1`); **se a compilação falhar, aborta e abre a lista de erros**
   — nunca executa versão inválida/desatualizada (Decisões 1–2).
6. Execução: **Continue / Step Into / Step Over / Step Out / Stop** (+ Run to Cursor;
   Run until Exception é toggle explícito, default **off** — P9); **linha atual
   destacada**; painel **Variáveis | Pilha**
   numa **coluna lateral própria que substitui o Explorer** enquanto o modo debug estiver
   ativo; Explorer retorna ao encerrar/trocar de aba.
7. **Hover** sobre identificador → valor atual (mesmo sem abrir o painel), inclusive
   na unit externa read-only do popup; painel lista Parâmetros (com direção/tipo),
   Locais (parseadas) e Retorno (function).
8. **Step Into em unit externa** → abre a unit em **modo leitura**, focada na linha, com
   os mesmos controles; ao sair dela, o foco volta à aba anterior.
9. **Fundo ativo sem roubar foco**: breakpoints atingidos não trocam a aba; badge "debug"
   na SessionTabBar + status bar; navegação livre.
10. **Encerramento**: rollback implícito; nenhum commit automático — aviso se
    `V$SESSION.TADDR` acusar transação aberta (sem opção de commit); após o stop do
    debug ⇒ 0 sessões com `CLIENT_IDENTIFIER LIKE 'octobase:debug-%'`; app fechado ⇒
    0 sessões `MODULE='OctoBase'` (verificado no `v$session`).
11. **Sem senha na URL de diálogo**: fluxo `need-password` reusado (PasswordPrompt) —
    senha nunca vai ao renderer.

## 6. Arquitetura

### 6.1 Visão geral

```
Renderer (React + Monaco)                       Electron main                          Oracle
┌───────────────────────────────┐   IPC    ┌───────────────────────────────┐   SQL   ┌───────────────────────┐
│ Explorer: botão Debug          │ ───────▶ │ preflight.ts (PROBE_VERSION,  │ ───────▶│ probe / dictionary    │
│ ProgramWindow modo debug      │          │ grants, ALL_PLSQL_OBJECT_     │         │                       │
│ DebugToolbar (F9, steps,stop) │          │ SETTINGS; compile debug)      │         │                       │
│ DebugParamsDialog             │ ───────▶ │ params.ts (ALL_ARGUMENTS)     │ ───────▶│ ALL_* views           │
│ VariablesPanel / CallStack    │          │ debugSession.ts (orquestra)   │ ───────▶│ Sessão ALVO:          │
│ Hover provider + cache        │ ◀─────── │ debugRegistry.ts (por aba)    │ ◀──────▶│ INITIALIZE/DEBUG_ON/  │
│ Gutter de breakpoints         │  invoke  │ debugClient.ts (PURO)         │  binds  │  bloco anônimo (block)│
│ Badge na SessionTabBar        │          │ connections-store.resolve     │         │ Sessão SUPERVISORA:   │
└───────────────────────────────┘          │ identifyOracleSession(debug)  │ ──────▶ │ ATTACH/SYNCHRONIZE/   │
                                           └───────────────────────────────┘         │ CONTINUE/GET_VALUE/   │
                                                                                    │ PRINT_BACKTRACE       │
                                                                                    └───────────────────────┘
```

Princípios:

1. **`CONTINUE` é bloqueante e resolve no retorno** — não há push events: cada IPC de
   step é request longa que resolve com `{ reason, unit, line, stackDepth, breakpoint# }`.
   UI só precisa de `tab.debug.status ∈ idle|starting|running|suspended|ended|error`.
2. **Sessões próprias**: `debugRegistry` ao lado de `sessions`; nunca compartilha commit/
   rollback/guardas; cada debug = 2 sessões (alvo + supervisora); teto de 3 debugs
   simultâneos; `before-quit` e `connections:closeSessions/delete` incluem o registry.
3. **Breakpoints pré-execução são bufferizados** (`tab.debug.breakpoints`) e aplicados
   **após o ENTRY** (o Probe ignora "deferred"); durante a sessão (suspensa), set/delete
   imediatos com `breakpoint#` de retorno.
4. **Unidade de breakpoint = unidade de compilação**: `namespace_pkg_body` +
   `name=PACKAGE` (corpo) e `namespace_pkgspec_or_toplevel` (standalone). Trigger fica
   fora do v1 (P6). Linha = linha do `all_source` = linha do Monaco.
5. **Target executa versão compilada** — buffer sujo ⇒ compila antes (Decisão 1).

### 6.2 Canais IPC (`debug:*`, preload `api.debug*`)

| Canal | Entrada | Saída | Notas |
|---|---|---|---|
| `debug:preflight` | `{ connectionId, sessionId?, password?, owner, name, type }` | `{ ok, canCompile, debugInfo: 'yes'|'no'|'unknown', optimizeLevel?, probe?, message? }` | Tolerante a ORA-00942 (sem `ALL_PLSQL_OBJECT_SETTINGS` → `unknown`); privilégio por `SESSION_PRIVS` + `USER_SYS_PRIVS` (R1). Com `sessionId`, roda na sessão do Program Window (PRD-004) |
| `debug:params` | `{ connectionId, sessionId?, owner, name, type, subprogram?, overload? }` | `{ kind:'subprograms', subprograms[], parametersUnavailable? }` (cada item com `parameters?[]`) ou `{ kind:'parameters', subprogram, overloads[], returnType?, parameters:[{ name, dataType, mode, position, default?, supported, unsupportedReason? }] }` | Lista de subprogramas via `ALL_PROCEDURES`; parâmetros via `ALL_ARGUMENTS` com `data_level=0` (B7). Extensão do PRD-003: `parameters?` por subprograma vem de **uma** consulta a `ALL_ARGUMENTS` por package (junção por `object_name`+`subprogram_id`, fallback por overload, dedup por posição/nome); `sessionId` usa a sessão do Program Window para o seletor (sem conexão transitória/senha); `parametersUnavailable` sinaliza lista só com nomes quando `ALL_ARGUMENTS` falha |
| `debug:start` | `{ tabId, connectionId, password?, owner, name, type, subprogram?, returnType?, values[], breakpoints[], oerBreakpoints? }` | `{ ok, debugId, oracleDebugSessionId, target:{ sessionId, sid, serial }, supervisor:{ sessionId, sid, serial }, stop:{ reason, unit, owner, namespace, line, stackDepth, breakpoint, oer, ended, exception }, oerBreakpoints[], message? }` | `ATTACH_SESSION` usa `oracleDebugSessionId`; SYNCHRONIZE com corrida (30 s); aplica breakpoints e OER; devolve o primeiro stop para a UI (B1). Teto de 3 ⇒ `E_DEBUG_LIMIT` com `active:[{ debugId, tabId, label }]` |
| `debug:continue` / `debug:stepOver` / `debug:stepInto` / `debug:stepOut` | `{ debugId, breakOnException?, skipExternal? }` | `{ reason, reasonName, unit?, owner?, namespace?, line?, stackDepth?, breakpoint?, oer?, ended?, exception?, returnValue?, targetError?, skippedExternal?, skipLimit? }` | `CONTINUE` recebe o `runtime_info` serializado do registry e a máscara 14/46 (46 também quando há OER ativo); request longa (B2); `returnValue` normaliza BOOLEAN e Lob vira marcador para o PRD-005. `skipExternal` (default on) atravessa stops de owner ≠ schema alvo no main, com teto de 20 e aviso `skippedExternal`/`skipLimit` |
| `debug:stop` | `{ debugId, confirmTx? }` | `{ ok, aborted, targetClosed, supervisorClosed, message?, transactionOpen? }` ou `{ ok:false, code:'E_DEBUG_TX_OPEN', message }` | Suspenso: `CONTINUE(run_info, abort_execution)`; rodando: `break()` nas **duas** conexões + teardown; **nunca** `ALTER SYSTEM KILL` (B4). TADDR aberto e `confirmTx` falso ⇒ confirmação antes do teardown (PRD-004) |
| `debug:variables` | `{ debugId, names[], frame? }` | `[{ name, value, status }]` | `GET_VALUE` por item (até 8 concorrentes; um erro não invalida os demais); `frame` é o frame selecionado na Pilha (default 0); globais de package **não suportadas no v1** (P8) |
| `debug:backtrace` | `{ debugId }` | `{ source:'listing'|'table', listing?, frames:[{ index, namespace, owner, name, line, entrypoint?, hidden? }] }` | Tabela de frames (`backtrace_table`) como caminho primário — o listing do POC não traz owner/name; listing é fallback e é normalizado raiz→atual (R4/PRD-005) |
| `debug:sourceUnit` | `{ debugId, owner, name, namespace?, line? }` | `{ owner, name, type, source, line }` | Fonte de unit externa para a janela read-only (PRD-004/FR-8); lê `ALL_SOURCE` na conexão supervisora ociosa |
| `debug:breakpoints` | `{ debugId, op:'set'|'delete'|'enable'|'disable', program:{ namespace, name, owner, dblink? }, line, breakpoint? }` | `{ breakpoint?, verified, reason?, executable? }` | Imediato quando suspenso; buffer caso contrário; `breakpoint#` é OUT (B3). Com `OCTOBASE_DEBUG_LINE_MAP=1`, `executable` vem de `GET_LINE_MAP` (false = linha fantasma; null = mapa indisponível) |
| `debug:oerBreakpoints` | `{ debugId, op:'add'|'remove'|'list', oer? }` | `{ oers[], message? }` | `SET_OER_BREAKPOINT`/`DELETE_OER_BREAKPOINT`; o número do erro é a identidade; duplicado é no-op; `list` funciona em qualquer estado, add/remove só suspenso; sem enable/disable (PRD-006/FR-1) |
| `debug:compileForDebug` | `{ connectionId, sessionId?, owner, name, type }` | `{ ok, executed, errors?, debugInfo }` | DDL por tipo (`PACKAGE ... COMPILE DEBUG`; package body com `COMPILE BODY PLSQL_DEBUG=TRUE PLSQL_OPTIMIZE_LEVEL=1` — `COMPILE BODY DEBUG` = ORA-00933); com `sessionId` roda na sessão do Program Window, sem conexão transitória (PRD-004) |
| `debug:compileDependencies` | `{ sessionId, owner, name, type }` | `{ ok, dependencies[], compiled[], skipped[], failed[{dependency,message,code?}] }` | Compila dependências do mesmo schema com debug info antes do alvo (PRD-007); BFS 2 níveis/teto 20; `PACKAGE`→`PACKAGE BODY`; best-effort |
| `debug:end` / `debug:abort` | `{ debugId }` | `{ ok }` | `DEBUG_OFF` no alvo → `DETACH_SESSION` na supervisora → `close()` com teto (B5) |

Erros de negócio: `Error` com `code` (`E_DEBUG_NO_PRIV`, `E_DEBUG_NO_DEBUG_INFO`,
`E_DEBUG_PROBE_MISSING`, `E_DEBUG_TARGET_GONE`, `E_DEBUG_TIMEOUT`, `E_DEBUG_WRAPPED`,
`E_DEBUG_LIMIT`, `E_DEBUG_ABORTED`, `E_DEBUG_COMMUNICATION` …), mensagens em pt-BR
com o ORA e o GRANT sugerido.

### 6.3 Máquina de estados da aba (`tab.debug`)

`idle → starting → running ⇄ suspended(frame) → ended | error`

- Aba SQL **não** participa; SQL Window/Program Window convivem com debug ativo.
- Encerramento sempre em `finally`: **`DEBUG_OFF` no alvo** (best-effort) →
  **`DETACH_SESSION` na supervisora** (best-effort) → `close()` com teto. A ordem é
  obrigatória: `DETACH_SESSION` não avisa o alvo e pode deixá-lo pendurado (B5).
  Registry esvaziado; decorations/markers limpos; sidebar volta para Explorer.
- Fechar a aba de debug com sessão ativa **pede confirmação**: confirmar aborta
  (`CONTINUE(run_info, abort_execution)` se suspenso; `break()` nas duas conexões se
  rodando), faz rollback e fecha; cancelar mantém a aba aberta (P4).
- `Stop` com transação aberta no alvo: aviso **"há alterações não commitadas —
  rollback ao encerrar"**. Consulta best-effort:
  `select taddr from v$session where sid=:sid and serial#=:serial`; `TADDR` não nulo
  indica transação aberta. Alternativa: `v$transaction.ses_addr = v$session.taddr`
  (conversão RAW×VARCHAR2 a validar). `V$OPEN_TRANSACTION` não existe (B6).

### 6.4 Componentes (src/debug/)

`types.ts` (DebugState/Breakpoint/ParamDescriptor/StopEvent) · `debugModel.ts` (puro:
buffer, namespace, unit resolution, key de breakpoint `owner.unit#line`) ·
`DebugToolbar.tsx` (botões Iniciar/Continuar/Steps/Stop; indicador; **sem** seletor) ·
`DebugParamsDialog.tsx` (molde `Modal.tsx`/`ConnectionDialog`) ·
`DebugVariablesPanel.tsx` (Parâmetros | Locais | Retorno | Watches; estados por item) ·
`DebugCallStack.tsx` · `../ui/ActionButton` (padrão de ação 30px com ícone +
rótulo + atalho; controles da toolbar usam `iconOnly` 30×30 com rótulo/atalho no
`title`/`aria-label`; tons accent/debug/ok/warn/danger) · hover de variável no
Program Window e no
`DebugExternalView.tsx` (GET_VALUE por nome no frame atual; cache por
`(debugId,frame,stop,name)`, invalidado a cada stop; o modal usa
`animation-fill-mode: backwards` para o tooltip `fixed` do Monaco ficar ancorado
ao cursor) · painel da sidebar
`DebugInspector.tsx` (substitui Explorer no modo debug; contém o **seletor de
subprograma/overload** e as abas Variáveis | Pilha).

### 6.5 Contrato do protocolo DBMS_DEBUG (B1–B7)

Assinaturas conferidas em `SYS.DBMS_DEBUG` no Oracle 21c (`ALL_ARGUMENTS`,
`data_level = 0`). O cliente é PL/SQL puro; nenhum valor é interpolado.

**B1 — identidade.** `INITIALIZE` roda no **alvo** e retorna `VARCHAR2`
(`debug_session_id`); `ATTACH_SESSION(debug_session_id)` roda na **supervisora** e
recebe exatamente esse valor. O registry guarda quatro identidades distintas:
`debugId` (chave da aba), `oracleDebugSessionId` (INITIALIZE/ATTACH), `target` e
`supervisor` (cada um com `sessionId` do app, `sid` e `serial`). Todos os canais
seguintes usam **apenas** `debugId`.

**B2 — `runtime_info` serializado.** As assinaturas reais são:

```
FUNCTION SYNCHRONIZE(run_info OUT runtime_info,
                     info_requested IN BINARY_INTEGER DEFAULT NULL) RETURN BINARY_INTEGER
FUNCTION CONTINUE(run_info IN OUT runtime_info, breakflags IN BINARY_INTEGER,
                  info_requested IN BINARY_INTEGER DEFAULT NULL) RETURN BINARY_INTEGER
```

`runtime_info` é um record PL/SQL e o node-oracledb **não binda records**. Cada
chamada é um bloco anônimo que reconstrói o record a partir de binds escalares e
devolve os campos em OUT; o registry guarda o último estado. O primeiro argumento de
`CONTINUE` **nunca** é `0`: é o `runtime_info` anterior (ou o entry `run_info` do
primeiro `SYNCHRONIZE`, aceito no `CONTINUE` — medido no PRD-001/FR-3). Todas as funções do Probe
retornam status (`0` = sucesso; diferente de `0` = erro a mapear); o cliente captura o
retorno e **não descarta**.

```plsql
declare
  l_ri dbms_debug.runtime_info;
  l_p  dbms_debug.program_info;
  l_ret binary_integer;
begin
  l_ri.line# := :ri_line;              l_ri.terminated := :ri_terminated;
  l_ri.breakpoint := :ri_breakpoint;   l_ri.stackdepth := :ri_stackdepth;
  l_ri.interpreterdepth := :ri_interp; l_ri.reason := :ri_reason;
  l_ri.oer := :ri_oer;
  l_p.namespace := :p_namespace;       l_p.name := :p_name;
  l_p.owner := :p_owner;               l_p.dblink := :p_dblink;
  l_p.line# := :p_line;                l_p.libunittype := :p_libunittype;
  l_p.entrypointname := :p_entrypoint;
  l_ri.program := l_p;
  l_ret := dbms_debug.continue(l_ri, :breakflags, :info_requested);
  :out_line := l_ri.line#;             :out_terminated := l_ri.terminated;
  :out_breakpoint := l_ri.breakpoint;  :out_stackdepth := l_ri.stackdepth;
  :out_reason := l_ri.reason;          :out_oer := l_ri.oer;
  :out_p_namespace := l_ri.program.namespace; :out_p_name := l_ri.program.name;
  :out_p_owner := l_ri.program.owner;  :out_p_line := l_ri.program.line#;
  :out_p_libunit := l_ri.program.libunittype;
  :out_p_entry := l_ri.program.entrypointname;
end;
```

Máscara padrão `info_requested = 14` (`info_getStackDepth` 2 |
`info_getBreakpoint` 4 | `info_getLineinfo` 8); com OER habilitado, **46** (soma
`info_getOerInfo` 32). `info_requested = 0` significa “sem informação” e não é usado;
`NULL` significa default. O POC asseverou (FR-3): `unit`, `line`, `stackDepth` e
`breakpoint#` chegam no hit; no entry não há linha.

**B3 — `program_info` do breakpoint.** Para `SET_BREAKPOINT`, valem `namespace`,
`name`, `owner` e `dblink`; `libunittype` é read-only e ignorado nessas operações.
`fuzzy` e `iterations` estão “not yet implemented” — passar `0` explicitamente.
`breakpoint#` é OUT e deve ser guardado para `DELETE_BREAKPOINT`; `verified` vem de
`SHOW_BREAKPOINTS` ou do primeiro stop, nunca é inventado.

| Alvo | namespace | name | owner |
|---|---|---|---|
| Procedure/function standalone | `namespace_pkgspec_or_toplevel` (1) | nome do objeto | schema |
| Subprograma de package (body) | `namespace_pkg_body` (2) | nome do package | schema |
| Trigger | `namespace_trigger` (3) | nome do trigger | schema — **fora do v1** |

`namespace_none` (255) + `name = frame#` existe para um frame corrente, mas fica para
v1.1; não usar como atalho.

**B4 — Stop.** Suspenso: `CONTINUE(run_info, abort_execution=8192)` e aguardar
`reason_knl_exit` (medido: 25 + `ORA-06543` no alvo; não `reason_abort=21`); se o
alvo não responder, `break()` e seguir o teardown. Rodando: `break()` nas **duas**
conexões (alvo e supervisora), depois teardown com teto; o `break()` cancela a
chamada cliente, mas **não** o `CONTINUE` server-side (FR-10). Nunca
`ALTER SYSTEM KILL SESSION`.

**B5 — teardown por estado.** `DEBUG_OFF` é do alvo; `DETACH_SESSION` é da
supervisora; `DETACH_SESSION` não avisa nem aborta o alvo.

| Estado | Alvo | Supervisora |
|---|---|---|
| Suspenso | `CONTINUE(run_info, abort_execution)`, aguardar `reason_knl_exit`; `DEBUG_OFF` best-effort | `DETACH_SESSION` best-effort; `close()` |
| Rodando | `break()`; `DEBUG_OFF` best-effort; `close()` com teto | `break()`; `DETACH_SESSION` best-effort; `close()` |
| Já encerrado | `DEBUG_OFF` best-effort (pode falhar) | `DETACH_SESSION` best-effort; `close()` |

**B6 — transação aberta.** `V$SESSION.TADDR` é `VARCHAR2(16)`;
`V$TRANSACTION.SES_ADDR` é `RAW(8)`; `V$OPEN_TRANSACTION` não existe. Consulta
canônica por `sid`/`serial` do alvo:

```sql
select taddr from v$session where sid = :sid and serial# = :serial
```

`TADDR` não nulo ⇒ transação aberta. A consulta é best-effort: sem `SELECT` em
`V$SESSION`, omitir o aviso e registrar no log.

**B7 — parâmetros.** Lista de subprogramas via `ALL_PROCEDURES`
(`owner`, `object_name`, `procedure_name`, `subprogram_id`, `overload`); parâmetros
via `ALL_ARGUMENTS` com `data_level = 0`. Standalone: `package_name is null` e
`object_name = :name`. Package: `package_name = :pkg` **e**
`object_name = :subprogram` (nunca `or null`). `position = 0` com
`argument_name is null` é o tipo de retorno. O payload é discriminado
(`kind:'subprograms'` ou `kind:'parameters'`), com `subprogram_id`/`overload`
explícitos; `DEFAULT_VALUE` vira valor sugerido.

**Extensão do PRD-003 (seletor/P10).** Para montar as assinaturas do seletor sem
N+1, a resposta `kind:'subprograms'` inclui `parameters?[]` por subprograma. Os
argumentos de todos os membros vêm de **uma** consulta a `ALL_ARGUMENTS`
(`owner` + `package_name = :pkg` + `data_level = 0`), agrupados por
`(object_name, subprogram_id)`; quando `ALL_PROCEDURES` e `ALL_ARGUMENTS` divergem
no `subprogram_id`, o fallback casa por `(object_name, overload)` e deduplica por
`(position, argument_name)` (cópias spec × body). O seletor chama `debug:params`
com o `sessionId` da sessão do Program Window — leitura de dicionário na sessão já
aberta, sem conexão transitória e sem exigir a senha do fluxo `need-password`. Se
`ALL_ARGUMENTS` não puder ser lido, a lista de nomes continua e o payload traz
`parametersUnavailable:true` para a sidebar avisar que a assinatura está
incompleta.

**Extensão do PRD-007 — stepping e skip externo (medido 2026-11-09).**
O mapa de `breakflags` do `CONTINUE` é: Continue `0`; Step Over
`break_next_line=32`; Step Into `break_any_call=12`; Step Out
`break_any_return=512`. `break_return=16` **não** é Step Out: ele para em
`reason_return=7` no fim do subprograma atual (ainda dentro dele). Com 512 o Probe
retorna `reason_finish=8`, `terminated=0`, owner/unit do chamador e linha seguinte à
chamada; essa parada é **suspensa**, não terminal. Só `terminated=1` ou
`reason_exit/abort/knl_exit (15/21/25)` encerram. Evidência:
`debugger-plsql-smoke.json` (Step Out em `DBG_SMOKE_CALLER:6`) e
`debugger-plsql-ui-smoke.json`.
No skip externo, o auto-Continue compara owner com o schema alvo e reaplica o mesmo
`breakflags`; para o Oracle gerar `reason_enter` em unit de outro owner é necessário
`DEBUG ANY PROCEDURE`. Sem o grant, o Step Into não entra na unit externa (o Probe
permanece no chamador); o produto não solicita o grant e o skip não depende dele. O
fixture `QC_DEBUG_EXT` concede o privilégio apenas para provar o caminho “entrou e foi
pulado” (`skippedExternal:{owner,unit}`).

**Dependências do alvo (PRD-007).** Step Into só gera `reason_enter` se a unit
chamada tiver debug info. O Start compila, no mesmo schema, as dependências
diretas/relevantes do alvo (BFS até 2 níveis, teto 20; `PACKAGE` resolvido para
`PACKAGE BODY`), **antes** da compilação final do alvo; cada uma vira
`ALTER ... COMPILE DEBUG PLSQL_OPTIMIZE_LEVEL=1`. A falha é best-effort: o debug
inicia e a UI avisa “N dependência(s) sem debug info”. Sem isso, o Probe devolve
`reason_line` na linha seguinte e o Step Into parece não fazer nada. Evidência:
`debugger-plsql-smoke.json` (check “stepInto dependência sem debug info”) e
`debugger-plsql-ui-smoke.json` (check “UI real: Step Into compila dependência”).

**Preflight (R1).** Consultar `SESSION_PRIVS` (privilégio habilitado) e
`USER_SYS_PRIVS` (diagnóstico); tentar `INITIALIZE` e mapear `ORA-01031` para a
mensagem com o GRANT. O v1 não exige `DEBUG ANY PROCEDURE` para depurar o próprio
schema; o grant só é necessário para o Probe gerar evento em unit de outro owner
(portanto, para o skip externo ser observado).

## 7. Tipos suportados e limites

**Executável (v1)**: PROCEDURE/FUNCTION standalone; subprogramas de PACKAGE (incl.
overloads; package body como `namespace_pkg_body`). Matriz P5:

| Família | Entrada (bind) | Saída (`GET_VALUE`) |
|---|---|---|
| `NUMBER`, `PLS_INTEGER`, `BINARY_INTEGER` | numérico (NUMBER) | texto numérico |
| `BINARY_FLOAT`, `BINARY_DOUBLE` | numérico (NUMBER) | texto numérico |
| `VARCHAR2`, `CHAR`, `NCHAR`, `NVARCHAR2` | texto | texto |
| `DATE` | ISO `YYYY-MM-DD[ HH24:MI:SS]` | texto formatado (`format` do Probe) |
| `TIMESTAMP` (com/sem TZ) | ISO com `[.FF]` e TZ opcional | texto formatado |
| `INTERVAL` | texto ISO/verbal | texto (formato a validar no PRD-005) |
| `RAW`, `BLOB` | hex Oracle `X'ABCD'` ou `0xABCD` (dígitos pares) | hex truncado + tamanho |
| `ROWID`, `UROWID` | texto | texto |
| `CLOB`, `NCLOB` | texto | texto truncado + tamanho |
| `BOOLEAN` | checkbox tri-state → `sys.diutil.int_to_bool(:b)` | `TRUE`/`FALSE` normalizado; se o Probe devolver numérico, `sys.diutil.bool_to_int`/`int_to_bool` num bloco auxiliar |

- **Function**: o retorno é o `position = 0` de `ALL_ARGUMENTS` (sem
  `argument_name`); o Start usa `BIND_OUT` `:qc_ret` (nome sem `_` inicial — o
  node-oracledb rejeita nomes iniciados por `_`, NJS-098; medido no PRD-001/FR-6) com
  o tipo mapeado pela matriz e
  exibe o valor ao terminar. `OUT`/`IN OUT` aceitam vazio/NULL; `IN` sem valor é erro
  de diálogo.
- **BLOB/RAW de entrada**: o diálogo valida hex par e o tamanho máximo configurado;
  a saída é read-only, truncada (default 2 KB) com indicação de bytes restantes.
  `CLOB`/`NCLOB` de saída seguem a mesma regra de truncamento.
- **Limite do Probe**: `GET_VALUE` devolve um `VARCHAR2` por chamada; não há
  enumeração de variáveis — a lista vem de `ALL_ARGUMENTS` + parse de declaração +
  watches.

**Fora (v1)** — campos desabilitados com explicação: `RECORD`, `%ROWTYPE`, coleções
(`TABLE OF`/`VARRAY`/associative arrays), `SYS_REFCURSOR` estruturado, tipos de objeto,
variáveis **globais de package** (P8), TRIGGER/TYPE BODY (P6), bloco anônimo. `OUT`
exige valor vazio/NULL aceito.

**Não suportado por natureza** (Oracle/Probe): pausa assíncrona; watches com expressões;
breakpoints condicionais/contadores/mensagem (só JDWP); debug de código `wrapped`
(sem fonte ⇒ sem gutter — botão bloqueia com mensagem); debug de bloco anônimo
(`EXECUTE IMMEDIATE`) — sem `program_info`; breakpoints de linha não-executável
(ignorados silenciosamente ⇒ validação opcional via `GET_LINE_MAP`, PRD-006).

## 8. Decisões (grilling 2026-11-03)

| # | Decisão |
|---|---|
| 1 | Start com buffer sujo ⇒ **compila silenciosamente** com debug info; **falha de compilação aborta o debug e abre a lista de erros** |
| 2 | **Só o próprio schema**; stop em SYS/SYSTEM/outro owner é atravessado pelo “Ignorar código externo” (default on) com aviso único; desligado, para e abre a unit externa read-only; cross-schema manual fora do v1 (P3). O skip não exige `DEBUG ANY PROCEDURE`; o Probe só gera `reason_enter` em unit de outro owner com o grant — sem ele, o Step Into não entra e permanece no chamador (medido no PRD-007) |
| 3 | Botão Debug apenas em **PROCEDURE / FUNCTION / PACKAGE**; package com seletor de subprograma/overload; **TRIGGER/TYPE BODY sem botão e sem breakpoint no v1** (P6) |
| 4 | Bloco debugado **nunca commita**; rollback no encerramento; aviso se `V$SESSION.TADDR` indicar transação aberta; nenhuma opção de commit |
| 5 | Painel "Debugger" (MVP) + canais `debug:init`/`debug:probe`/`debug:breakpoint` e `debugConn` global **removidos** (PRD-002 main; PRD-003 renderer) |
| 6 | Breakpoints **efêmeros por aba** (sem persistência) |
| 7 | Step Into em unit externa ⇒ **abre em modo leitura**, foco na linha, mesmos controles; ao sair, foco volta à aba anterior. Hover no popup usa `GET_VALUE` no frame atual (0) e mostra valor/status, como no Program Window |
| 8 | Coluna lateral **Variáveis | Pilha substitui o Explorer** enquanto o modo debug estiver ativo; Explorer volta ao encerrar/trocar de aba |
| 9 | v1: **matriz P5** (escalares ampliados + BOOLEAN via DIUTIL; BLOB/RAW em hex); RECORD/%ROWTYPE/coleções/REF CURSOR/object types fora (campo desabilitado com explicação) |
| 10 | Stop conservador: **cancela espera, quebra as duas sessões e fecha com rollback; nunca `ALTER SYSTEM KILL SESSION`** |
| 11 | **Background sem roubo de foco**: badge na aba + status bar; breakpoint atingido não troca a aba |
| 12 | **Variáveis globais de package não suportadas no v1** (P8); o painel mostra parâmetros/locais/retorno e “não suportado” para globais |
| 13 | **Run until Exception** é toggle explícito, **default off** (P9); exceções tratadas não interrompem sem pedido |
| 14 | **Seletor de subprograma/overload na sidebar de debug** (P10), não na toolbar |
| 15 | Start compila as **dependências do mesmo schema** com debug info antes do alvo (BFS até 2 níveis, teto 20; `PACKAGE`→`PACKAGE BODY`), para Step Into entrar em outros objetos. Falha é best-effort e vira aviso. |

Decisões de arquitetura complementares: motor **DBMS_DEBUG** (§4-A); abstração
`DebugEngine`; fonte exibida = fonte armazenada (sem offset); deferred breakpoints
aplicados pós-ENTRY; `CONTINUE` bloqueante mapeado em IPC request/response; sessions
do registry fora do `sessions` Map.

## 9. Fluxos

(ver §5 e §6; detalhamento de passos em cada PRD)

- **Start**: Explorer → Debug → senha (se preciso) → Program Window (modo debug;
  seletor de subprograma na sidebar) → ajustes de breakpoints → Iniciar (F9) →
  [compile se sujo] → alvo (`INITIALIZE`/`DEBUG_ON`/bloco) + supervisora
  (`ATTACH_SESSION(oracleDebugSessionId)`) → `SYNCHRONIZE` (corrida 30 s; `run_info`
  guardado) → flush breakpoints → `stopped(entry)`. O retorno de `debug:start` traz
  `debugId`, `oracleDebugSessionId` e as duas sessões (B1).
- **Passo**: `CONTINUE(run_info, breakflags, info_requested)` com a máscara 14/46;
  cada parada devolve `reason`, `unit`, `line`, `stackDepth`, `breakpoint#`/`oer`.
- **Stop suspenso**: `CONTINUE(run_info, abort_execution)` → `reason_knl_exit` →
  `DEBUG_OFF` no alvo → `DETACH_SESSION` na supervisora → `close()`; rollback.
- **Stop rodando**: `break()` nas duas conexões → teardown por estado (B4/B5); a UI
  sai de `running` mesmo que o `close()` do alvo demore, com teto e log.
- **Fechar aba com debug ativo**: confirmação; confirmar aborta/rollback e fecha;
  cancelar mantém a aba (P4).
- **Step Into cross-unit (modo leitura) · Hover/Variáveis · OER breakpoints ·
  Encerramento (rollback; registry limpo; sidebar volta).**

## 10. Riscos e mitigação (resumo — detalhes nos PRDs)

| Risco | Mitigação | PRD |
|---|---|---|
| DBMS_DEBUG deprecated / removido no futuro | `DebugEngine` abstraída; Oracle mantém pacote (12.2→26ai) | 002 |
| Objeto sem debug info ⇒ breakpoints ignorados silenciosamente | Pré-voo `ALL_PLSQL_OBJECT_SETTINGS`; compile forçado LEVEL 1; mensagem na falha | 004 |
| Stop durante execução não interrompe (flags valem no próximo CONTINUE) | `break()` nas **duas** conexões + teardown por estado; teto no `close()`; sem kill | 004 |
| Sessão alvo pendurada se supervisora morrer | `SET_TIMEOUT_BEHAVIOUR(nodebug_on_timeout)`+`SET_TIMEOUT` no alvo; teardown com teto; guarda no `before-quit` | 002/006 |
| Buffer ≠ banco (edição sem compilar) | Compilação silenciosa no Start (falha ⇒ abort) | 004 |
| Owner externo no Step Into | “Ignorar código externo” (default on): auto-Continue/step over quando owner ∉ schema da sessão; aviso único; o skip não exige `DEBUG ANY PROCEDURE`, mas o Oracle só gera evento na unit externa com o grant — sem ele, o Step Into não entra (P3; medido no PRD-007) | 006/007 |
| Step Into em dependência sem debug info | Start compila dependências do mesmo schema com debug info antes do alvo (BFS 2 níveis/teto 20); falha vira aviso; sem isso o Probe devolve `reason_line` e o Step Into parece inerte | 007 |
| Consumo de sessions/processes (2 por debug) | Teto 3; contador por conexão; guards incluem registry | 006 |
| Binds impossíveis | Matriz P5; BLOB/RAW em hex; desabilitados com explicação; BOOLEAN via DIUTIL | 005 |
| Row-level rollback implícito | Nunca commita; aviso via `V$SESSION.TADDR` (não `V$TRANSACTION.TADDR`) | 004 |
| Breakpoints em linha não-executável | (opcional) validação `GET_LINE_MAP`; aviso "não verificado" | 006 |

## 11. Critérios de aceite (globais)

Detalhados em cada PRD; consolidados:
1. Procedure/Function standalone e **de package** depuram no Explorer (botão/menu);
   TRIGGER/TYPE BODY não têm Debug nem breakpoint no v1 (P6).
2. Parâmetros IN/OUT/IN OUT, FUNCTION com retorno escalar/CLOB; `DEFAULT_VALUE`
   pré-preenche; matriz P5; BLOB/RAW de entrada em hex `X'...'`/`0x...`.
3. Breakpoint pré-execução e durante sessão; Step Over/Into/Out; Continue; linha atual
   destacada; Stop suspenso e rodando; após o stop, **0 sessões** com
   `CLIENT_IDENTIFIER LIKE 'octobase:debug-%'`. Step Out usa
   `break_any_return=512` e para no chamador após a chamada (`reason_finish=8`,
   `terminated=0`), sem encerrar a sessão.
4. Hover com valor atualizado após reatribuição, no Program Window e no popup da
   unit externa; painel Variáveis com Parâmetros/Locais/Retorno; Pilha via tabela
   de frames (listing como fallback normalizado raiz→atual); globais de package
   mostram “não suportado” (P8).
5. Falha de compilação no Start ⇒ debug **não inicia** e erros abrem no editor.
6. Sem `DEBUG CONNECT SESSION` ⇒ mensagem com o GRANT; objeto wrapped ⇒ bloqueio claro;
   buffer sujo ⇒ compila silenciosamente (e falha ⇒ abort).
7. Aba SQL funciona normalmente durante o debug; fechar aba SQL não afeta o debug;
   `connections:closeSessions` com debug ativo fecha/aborta junto.
8. Boolean via DIUTIL nos dois sentidos; tipos fora ⇒ campos desabilitados com
   explicação.
9. OER breakpoint (`SET_OER_BREAKPOINT`) para em `reason_oer_breakpoint` (26) e exibe
   o ORA; remover ⇒ não para mais (P2).
10. Fechar aba com debug ativo pede confirmação; confirmar aborta/rollback e fecha;
    cancelar mantém a aba (P4).
11. App fechado ⇒ **0 sessões** `MODULE='OctoBase'` (critério global separado do
    critério por debug).
12. Sem vazar sessões após ciclos Start→Stop: smoke real do PRD-007 **18/18**,
    setup idempotente 2×, UI/IPC **4/4** e 0 sessões `octobase:debug-%`; build +
    `npx tsc --noEmit` limpos.
13. Step Into em owner externo: com `DEBUG ANY PROCEDURE`, o Probe gera
    `reason_enter` na unit externa e o “Ignorar código externo” devolve
    `skippedExternal` na linha seguinte do chamador; sem o grant, o Step Into não
    entra na unit externa. Cross-schema manual continua fora do v1.
14. Step Into em dependência do mesmo schema sem debug info: o Start a compila
    com `PLSQL_DEBUG=TRUE`/`PLSQL_OPTIMIZE_LEVEL=1` antes do alvo; o Step Into
    entra (`reason_enter`) e a UI abre a unit externa. Falha de compilação de uma
    dependência não impede o Start e vira aviso.

## 12. Fora de escopo (v1) e candidatos v1.1+

**Fora do v1**: RECORD/%ROWTYPE/coleções/REF CURSOR/object types; breakpoints
condicionais/contadores; pausa assíncrona; `SET_VALUE` (Set Variable); persistência de
breakpoints; debug cross-schema; TRIGGER/TYPE BODY; variáveis globais de package (P8);
commit/rollback a partir do alvo; DBMS_OUTPUT vivo durante o debug (drenar via
`DBMS_DEBUG.EXECUTE` em breakpoint é possível — **v1.1**); execução de SQL livre no
alvo (`EXECUTE`, contexto global — v1.1/2); `GET_INDEXES` para coleções (v1.1);
`ALL_PLSQL_OBJECT_SETTINGS` ausente (<12c) — pré-voo tolera com aviso.

**v1**: error breakpoints (`SET_OER_BREAKPOINT`, `reason_oer_breakpoint=26`,
`info_getOerInfo=32`) — P2; Stop nas duas sessões; teardown por estado; OER e skip
externo e dependências com debug info cobertos pelo smoke real 18/18 do PRD-007.

**v1.1 provável**: leitura de globais de package via `GET_VALUE(handle)`; drain de
DBMS_OUTPUT no breakpoint; Set Variable; persistir breakpoints por objeto; validação de
linha executável (`GET_LINE_MAP`); suporte a TRIGGER/TYPE BODY se houver demanda.
