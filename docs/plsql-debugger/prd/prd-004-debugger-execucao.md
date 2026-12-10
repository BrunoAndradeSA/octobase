# PRD-004 — Execução: parâmetros, compilação automática, stepping e Stop

Data: 2026-11-03 · Status: **concluído em 2026-11-08; aceite real do motor/UI-IPC no
PRD-007 (ressalvas visuais no ledger)** · Depende de: PRD-003 · Tamanho: G

## Objetivo

Completar o **ciclo de execução** do debug: diálogo de parâmetros (com BOOLEAN via
DIUTIL e defaults), compilação **silenciosa com debug info** no Start (falha ⇒ abort),
orquestração alvo/supervisora, stepping (Into/Over/Out/Continue/Run to Cursor/Run until
Exception), destaque da linha atual, navegação em background, Stop conservador, aviso de
transação aberta e visualização de units externas em modo leitura.

## Contexto

- Spec §§5–9 (UX, arquitetura, fluxos), §6.5 (contratos B1–B7), §8 (Decisões 1
  (compile), 7 (cross-unit), 9 (tipos/P5), 10 (stop), 11 (background), 13
  (`stopOnException`/P9), 14 (seletor/P10); P1 está no cabeçalho de atalhos e P4 no
  PRD-003).
- PRD-002 entrega o motor/IPC; PRD-003 entrega botão/modo/breakpoints.
- **Compilação silenciosa (Decisão 1)**: Start com buffer sujo ⇒ compila o documento
  com **debug info** e `PLSQL_OPTIMIZE_LEVEL = 1` antes de abrir sessões. Se falhar,
  **aborta e abre a lista de erros** (o mesmo UX de erro do Program Window) —
  nunca executa a versão antiga nem um objeto inválido. Se o buffer está limpo mas o
  objeto **não tem debug info** (`ALL_PLSQL_OBJECT_SETTINGS`), recompila igual —
  quebrar o debug por falta de debug info não é opção.
- Compilação roda na **sessão do Program Window** (como o botão Compilar —
  `oracle:compile`), com `ALTER SESSION SET PLSQL_DEBUG = TRUE` **somente** quando o
  compile é para debug (sessão program normalmente não fica com PLSQL_DEBUG ligado);
  caso limpo sem debug info: `debug:compileForDebug` (sessão transiente, sem sujar
  a sessão do editor). Em ambos os casos: `PLSQL_OPTIMIZE_LEVEL = 1`.
- **Restore e DDL por tipo (R5).** Antes de mutar a sessão, capturar
  `select name, value from v$parameter where name in ('plsql_debug',
  'plsql_optimize_level')` (o `V$PARAMETER` reflete o valor da sessão) e restaurar
  os dois no `finally`. A DDL é por tipo: `ALTER PROCEDURE|FUNCTION ... COMPILE
  DEBUG PLSQL_OPTIMIZE_LEVEL = 1`; `ALTER PACKAGE ... COMPILE DEBUG ...` (spec) ou
  `... COMPILE BODY PLSQL_DEBUG=TRUE PLSQL_OPTIMIZE_LEVEL = 1` (corpo — medido no
  PRD-001/FR-14: `COMPILE BODY DEBUG` falha com ORA-00933). O `compileProgram` atual
  **não tem** modo `forDebug`: extrair um helper `compileDocumentForDebug` (ou
  parametrizar `compileProgram`) em vez de chamar um modo inexistente.
- **Stop conservador (Decisão 10)**: nunca `ALTER SYSTEM KILL SESSION`.

## Escopo

### A. Diálogo de parâmetros (`DebugParamsDialog`)

- Abertura via **Iniciar (F9)** na toolbar; título: `Debug OWNER.NAME (Tipo)`.
- Para PACKAGE: lista o subprograma/overload **selecionado na sidebar (PRD-003)**;
  standalone: assinaturas derivadas direto.
- Colunas: **Parâmetro** · **Tipo** · **Direção** (chip IN / OUT / IN·OUT) ·
  **Valor inicial** (texto; checkbox **NULL** à direita para OUT/IN·OUT; disabled se
  direction=IN — IN sem valor = erro no Oracle);
  - `DEFAULT_VALUE` de `all_arguments` ⇒ valor pré-preenchido (ex.: `'X'`, `0`, `SYSDATE`);
  - **BOOLEAN**: checkbox tri-state Verdadeiro/Falso/Nulo, convertido via
    `sys.diutil.int_to_bool(:v)` no bloco do alvo; leitura no painel conforme FR-6.
  - **BLOB/RAW (P5)**: campo de texto hex Oracle `X'...'` ou `0x...`; validar
    **dígitos pares** e o limite configurado antes de enviar. Saída read-only em hex
    truncado (default 2 KB) com indicação de bytes restantes.
  - **Matriz P5**: NUMBER/PLS_INTEGER/BINARY_INTEGER/BINARY_FLOAT/BINARY_DOUBLE,
    VARCHAR2/CHAR/NCHAR/NVARCHAR2, DATE, TIMESTAMP (com/sem TZ), INTERVAL,
    ROWID/UROWID, CLOB/NCLOB/BLOB, BOOLEAN; o bind de `PLS_INTEGER`/
    `BINARY_INTEGER`/`BINARY_FLOAT`/`BINARY_DOUBLE` é numérico; `ROWID`/`UROWID`
    viajam como texto. Tipo não suportado ⇒ linha desabilitada + ícone ⚠ + razão
    (pt-BR): "RECORD não suportado como bind", "Coleção não suportada no v1",
    "REF CURSOR não suportado", "Global de package não suportada no v1".
  - `OUT` com valor inicial opcional — enviado como `BIND_INOUT` quando preenchido;
    `BIND_OUT` com NULL/vazio.
- Rodapé: **Iniciar debug** (primary) e Cancelar; hint "O debug executa o código
  **compilado no banco** (compilado agora se necessário)".
- **Overloads**: se >1 para o subprograma escolhido, combo no topo do diálogo com a
  assinatura completa (mesmo padrão do `completionPackageMembers`).
- **Function**: seção "Retorno" (informativa): tipo de retorno (posição 0 de
  `ALL_ARGUMENTS`, sem `argument_name`) + nota "valor exibido ao fim da execução";
  o bind `:qc_ret` segue a matriz P5 (CLOB/BLOB/BOOLEAN incluídos; nome sem `_`
  inicial — NJS-098).
- **Validação pré-Iniciar**: IN obrigatórios preenchidos (ou NULL explícito); tipos
  inválidos bloqueiam com mensagem inline (não resigna ao Oracle).

### B. Compile silencioso (antes de abrir sessões)

1. Se `tab.debug` tem buffer sujo (a unit ativa ou qualquer unit do documento) →
   compila o documento inteiro **com debug info** pelo helper
   `compileDocumentForDebug` (loop de `compileProgram` + DDL por tipo; captura e
   restaura `PLSQL_DEBUG`/`PLSQL_OPTIMIZE_LEVEL`). Erro ⇒ **aborta**, mapeia
   `ALL_ERRORS` por unit e posiciona a sub-aba/linha como no botão Compilar; status
   danger; **nada é executado**.
2. Buffer limpo → `debug:preflight`: `debugInfo='yes'`? segue. `'no'|'unknown'` →
   `debug:compileForDebug` (transiente, DDL por tipo: `COMPILE DEBUG
   PLSQL_OPTIMIZE_LEVEL = 1`; package body com `COMPILE BODY PLSQL_DEBUG=TRUE
   PLSQL_OPTIMIZE_LEVEL = 1`) → sucesso segue; falha
   (ORA-04043/00942/wrapped) ⇒ **aborta** com mensagem clara.
3. Sucesso do compile (qualquer caminho) ⇒ objeto armazenado com debug info; buffer
   e `original` reescritos; dirty limpo; parâmetros de sessão restaurados.

### C. Start e ciclo executável

- `debug:start` com `breakpoints` do buffer (unit→line, `program_info` por unit
  ativa/documento) → abre alvo (`INITIALIZE`→`DEBUG_ON`→bloco) + supervisora
  (`ATTACH_SESSION(oracleDebugSessionId)`) → `SYNCHRONIZE` (corrida 30 s;
  `info_requested=14`, guarda o `run_info`) → **flush** dos breakpoints →
  `suspended(entry)`. O retorno traz `{ debugId, oracleDebugSessionId, target,
  supervisor }` (B1); a UI usa só `debugId` daí em diante.
- Bloco montado no main (maiúsculo/minúsculo e citação seguros; valores **sempre
  binds**):
  - Procedure: `BEGIN :owner.:name(:p1, :p2, ...); END;`
  - Function: `BEGIN :qc_ret := :owner.:name(...); END;` com `BIND_OUT` para `:qc_ret`
    (tipo pelo `dataType`; CLOB→`oracledb.CLOB`; NUMBER→NUMBER...; nome sem `_`
    inicial — NJS-098).
  - BOOLEAN args: bind NUMBER + `sys.diutil.int_to_bool(:p_bool)` inline.
- **Running**: toolbar em estado `running` (Continuar/Step/…/Stop ativos; demais
  controles esmaecidos); request de step é **longa** (responde só quando o alvo
  para); UI de outras abas intacta (Decisão 11).
- **Stop** (suspenso ou rodando), com `run_info` do registry:
  - Suspenso: `CONTINUE(run_info, abort_execution=8192)` → `reason_knl_exit=25`
    (com `ORA-06543` no alvo; medido no PRD-001/FR-9 — não `reason_abort=21`); se o
    alvo não responder, `break()` e seguir o teardown. Depois `DEBUG_OFF` no alvo.
  - Rodando: `break()` **nas duas** conexões (alvo e supervisora); teardown por
    estado; **nunca mata sessão no servidor** (Decisão 10/B4).
  - Já encerrado: `DEBUG_OFF` best-effort (pode falhar); `DETACH_SESSION` na
    supervisora; `close()`.
  - Antes de encerrar: consulta `select taddr from v$session where sid=:sid and
    serial#=:serial` (do alvo) → se não nulo, banner/confirm: "Há alterações não
    commitadas — serão desfeitas (rollback) ao encerrar." (best-effort; sem
    privilégio, omite com nota em log). **Não** usar `V$TRANSACTION.TADDR` nem
    `V$OPEN_TRANSACTION` (B6).
- **Encerramento limpo** (natural — `reason_exit` / abort / erro): teardown sempre
  em `finally`; `DEBUG_OFF` no alvo → `DETACH_SESSION` na supervisora → `close()`
  com teto 5 s; registry atualizado; badge some; sidebar volta para Explorer;
  **rollback** implícito no close do alvo; toast "Debug finalizado" +, se function,
  **valor retornado**.

### D. Stepping e destaque de linha

- Toolbar (estado `suspended`): **Continuar (F9)** · **Step Into (F11)** ·
  **Step Over (F10)** · **Step Out (Shift+F11)** · **Run to Cursor** (bp temporário +
  Continue + DELETE_BREAKPOINT) · **Run until Exception** (`break_exception` soma aos
  flags; toggle explícito, **default off** — P9, setting local
  `tab.debug.breakOnException = false`, toggle por aba; não é preferência
  versionada no v1) · **Stop (Shift+F5)**. O seletor de
  subprograma/overload fica na **sidebar** (P10), não na toolbar.
- Atalhos (P1): `F9`/`F10`/`F11`/`Shift+F11`/`Shift+F5` são comandos globais
  registrados no despacho central (`debug:continue`/`debug:stepOver`/…); Commit e
  Rollback passam a `Ctrl+Shift+F10`/`Ctrl+Shift+F11` (troca do texto da status bar
  incluída). Até o keymap central existir, usar o mesmo despacho por ref do App, sem
  hardcode nos componentes.
- **Linha atual**: decoração whole-line `debug-current-line` (âmbar suave + overview
  ruler) + `revealLineInCenter` + `setPosition` no início da linha; marca no gutter
  (seta) opcional; limpeza garantida no teardown — **nunca** vaza decoração órfã.
- **Step Into cross-unit**: se `unit/line` do stop apontarem para unit **fora do
  documento aberto** do **mesmo schema** (outra package/procedure), abre **Program
  Window read-only da unit externa**
  ("MODO DEBUG — OWNER.NAMETYPE · origem: PKG_A.PROC"), focada na linha, **sem** botões
  Compilar/Editar; toolbar de debug ativa nela também; ao dar step-out para o chamador,
  **devolve o foco à aba original** (histórico de navegação de 2 níveis: `debugBack`);
  o painel Variáveis segue mostrando a pilha real (atualizada no stop).
- **Owner externo (P3)**: se o stop cair em SYS/SYSTEM/outro owner, **auto-Continue**
  com `break_next_line`/step equivalente e aviso único; não abrir unit externa, não
  pedir `DEBUG ANY PROCEDURE`, não falhar o debug. O aviso é por sessão, não por
  linha.
- **Pilha real**: `PRINT_BACKTRACE(listing)` exposto no canal `debug:backtrace`
  (`source:'listing'`; painel no PRD-005).

**Não faz**

- Painel de variáveis/pilha (PRD-005) — aqui apenas os canais existem.
- UI/lista de error breakpoints (`SET_OER_BREAKPOINT`) — PRD-006 (o motor já pode
  expor a primitiva).
- Toggle “Ignorar código externo” (SYS/SYSTEM/outro owner) — PRD-006; aqui só o
  comportamento de auto-Continue do P3.

## Requisitos (FR)

- **FR-1** Compilação: Start com buffer sujo ⇒ compila com debug info ⇒ falha ⇒
  **nenhum** `debug:start` é chamado; erros exibidos (lista + markers) e foco na
  primeira linha; sucesso ⇒ dirty limpo e o objeto vira debug-ready.
- **FR-2** Buffer limpo sem debug info ⇒ compilação transiente ⇒ falha ⇒ abort com
  ORA + GRANT sugerido quando aplicável (`ORA-1031`); wrapped ⇒ `E_DEBUG_WRAPPED`.
- **FR-3** Diálogo: BOOLEAN→diutil; NUMBER com precisão do `dataType`; CLOB→`CLOB`;
  BLOB/RAW em hex `X'...'`/`0x...` (dígitos pares, limite); `DATE`←parse ISO
  `YYYY-MM-DD[ HH24:MI:SS]` (inválido ⇒ erro inline, não ORA); `TIMESTAMP`/`INTERVAL`
  com o formato da matriz P5; OUT/IN·OUT aceitam vazio com checkbox NULL; **nenhum
  valor interpola no SQL**.
- **FR-4** Overloads: com >1 subprogramas de mesmo nome, o seletor aparece antes
  dos campos; com 1, some.
- **FR-5** Start ⇒ `stopped(entry)`: toolbar passa a `suspended`; Iniciar vira
  Continuar; linha atual = primeira linha executável reportada pelo `SYNCHRONIZE`.
- **FR-6** Leituras de BOOLEAN durante suspensão: `GET_VALUE` retornado cru é
  normalizado para exibição (`TRUE`/`FALSE`) — regra de apresentação no painel
  (PRD-005), com guarda de valores inesperados.
- **FR-7** Stop (suspenso): `CONTINUE(run_info, abort_execution)` termina em ≤2 s na
  UI com mensagem real do abort; Stop (rodando): `break()` nas **duas** conexões, a
  aba sai de `running` mesmo que o CONTINUE demore a acusar a quebra; teardown com
  `DEBUG_OFF` no alvo antes de `DETACH_SESSION`; nenhuma sessão fica órfã (contador
  no log).
- **FR-8** Unit externa read-only: sem Compilar, sem Dropar, sem Ctrl+Enter; banner
  "depuração — somente leitura"; botão "Voltar"; foco devolvido no step-out automático
  para o chamador (ou manual pelo botão Voltar); Object Explorer não lista a unit.
- **FR-9** Transação aberta: aviso explícito via `V$SESSION.TADDR` (por
  `sid`/`serial`); ao encerrar, 0 sessões com
  `CLIENT_IDENTIFIER LIKE 'octobase:debug-%'`; badge removida; Explorer restaurado.
- **FR-10** Abortar/falhar em qualquer etapa ⇒ teardown completo: 0 sessões
  `octobase:debug-%` após o stop; o critério global `MODULE='OctoBase'` = 0 é só
  depois de fechar o app (smoke do PRD-007).
- **FR-11** Mensagens de erro com ORA e GRANT; sem `E_DEBUG_TARGET_GONE` silencioso.

## Critérios de aceite

- [ ] Procedure com IN/OUT/IN·OUT + FUNCTION com retorno NUMBER: start→linha→end;
  retorno exibido; out-bounds OUT corretos (`OUT` lido por `GET_VALUE` no stop).
- [ ] BOOLEAN TRUE/FALSE/NULL roundtrip (start e hover).
- [x] Buffer sujo com erro ⇒ debug **não inicia**; lista de erros abre na linha;
  objeto permanece inalterado? (compilação falha pode invalidar — registrar; a regra
  é abortar com erros, não impedir a DDL ter chegado ao banco — UI avisa "o objeto
  pode ter ficado inválido" em falha de compilação).
- [ ] CONTINUE + 3 breakpoints em package body (loop) ⇒ para nas linhas certas;
  Step Out de um subprograma volta para o chamador **na linha seguinte à chamada**
  (comportamento Probe — validar no smoke do PRD-004).
- [x] Stop com alvo suspenso ⇒ 2 s, sessões fechadas, rollback visível (INSERT do
  bloco não persiste) — real smoke: TADDR não nulo, `dbg_smoke_log=0`, 0 sessões.
- [ ] Step Into em chamada do mesmo schema para outra package ⇒ unit externa read-only
  abre na linha; Voltar devolve foco; breakpoints nela disparam.
- [x] `V$SESSION.TADDR` não nulo ⇒ aviso no Stop/encerrar; sem privilégio em
  `V$SESSION` ⇒ aviso omitido sem erro (log).
- [x] BLOB/RAW em hex `X'...'`/`0x...` (par) e a matriz P5 funcionam no diálogo;
  valor inválido ⇒ erro inline, não ORA.
- [x] Step Into em owner externo ⇒ auto-Continue com aviso único; não abre unit
  externa. O skip não exige `DEBUG ANY PROCEDURE`, mas o Oracle só gera evento na
  unit externa com o grant; sem ele, o Step Into permanece no chamador (medido no
  PRD-007 com `QC_DEBUG_EXT`).
- [x] Com `conn.break()` indisponível (driver), Stop deixa a UI responsiva, registra
  pendência no ledger e **não** considera o alvo encerrado até `close()`/morte real —
  não travar Ever.
- [x] Zero regressões + `tsc`/`build` verdes.

Itens marcados foram verificados por testes puros/build/inspeção; o smoke real do
PRD-007 cobriu procedure/function, BOOLEAN, breakpoints no body, Step Out ao
chamador, skip externo, Stop/rollback e 0 sessões. O Step Into em dependência sem
debug info foi corrigido no PRD-007 (Start compila as dependências do mesmo
schema antes do alvo); a UI real abriu o modal externo e entrou na unit.
Continuam ressalvados: leitura de OUT/IN OUT entre stops no `DBG_SMOKE_PROC`, loop
com 3 breakpoints, BOOLEAN NULL de entrada e o clique em Voltar/foco do modal. A
unit externa usa modal read-only em vez de Program Window (desvio em GUIDELINES
§7.14).

## Riscos / pontos de atenção

- **DDL silenciosa**: Start altera o objeto armazenado (e pode invalidá-lo se a
  compilação falha) — consequência aceita na Decisão 1; a UI deve **aviser** no
  primeiro run da sessão ("a compilação com debug info altera o objeto")? — **não**:
  silencioso foi a decisão; falha ⇒ lista de erros é a proteção suficiente.
- **`cancel break()` no Thin**: medido no PRD-001/FR-10 — `connection.break()` cancela
  a chamada cliente corrente, mas **não** cancela o `CONTINUE` server-side (o alvo
  termina quando termina). O Stop **não** finge que o alvo terminou: usa teto no
  `close()` das duas conexões, registra a pendência no ledger e mantém o alvo como
  “encerrando” até `close()`/morte real.
- **Regras de `reason_*`**: `reason_finish`/`reason_knl_exit`/`reason_abort` →
  `ended`; `reason_exception` com `break_exception` (toggle, default off) ⇒
  `suspended(exception)`; sem a flag ⇒ continua (igual vscode-utplsql);
  `reason_oer_breakpoint` (26) ⇒ `suspended(oer)` com `run_info.oer` (PRD-006).
- **Linha fantasma**: se o compilador moveu linhas (otimização removida em LEVE 1 — não),
  linhas sem instrução simplesmente não disparam; `GET_LINE_MAP` no PRD-006.
- **CLOB/BLOB/RAW em `:qc_ret`**: OUT bind pede `maxSize` coerente; BLOB/RAW de saída
  em hex; truncar CLOB/BLOB em 2 KB na UI com indicação de bytes restantes.
- **Multi-tab**: 3 debugs simultâneos (cap PRD-002); abas SQL normais convivem.

## Execução

- Progresso: este PRD.
- Smoke manual (5 itens críticos): dirty-abort; boolean; cross-unit; stop; rollback.
- Final: `invariants-review`; liberar PRD-005.
