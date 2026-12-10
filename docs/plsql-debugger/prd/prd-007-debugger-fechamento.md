# PRD-007 — Fechamento: smoke E2E, documentação e bateria final

Data: 2026-11-03 · Status: **concluído em 2026-11-09 (smoke E2E real 18/18 + UI/IPC 4/4)** · Depende de: PRD-006 · Tamanho: M

## Objetivo

Consolidar o debugger v1: **smoke ponta a ponta** contra Oracle real (opt-in),
atualização dos documentos vivos (`GUIDELINES.md`, `CONNECTIONS.md`, `DESIGN.md`),
bateria final de verificação e revisão de invariantes — encerrando o ciclo com
evidência.

## Contexto

- Spec §11 (critérios globais), §6.5 (contratos B1–B7), §8 (P1–P10)
  — PRDs 001–006 implementados.
- Regras de documentação do projeto: `docs/GUIDELINES.md`,
  `docs/CONNECTIONS.md`, `docs/DESIGN.md` e `AGENTS.md`.
- **Ambiente (P7)**: `scripts/setup-debug-test.sql` do PRD-001 já criou
  `qc_debug_test`, grants/quota e os objetos `dbg_poc_*`; este PRD **estende o mesmo
  script** com os objetos `dbg_smoke_*` (idempotente), sem um segundo setup.
- Progresso: este PRD.

## Escopo

### A. Smoke E2E (`scripts/debug-smoke.mjs`, opt-in)

- Schema de teste dedicado `qc_debug_test` (idempotente): estender
  `scripts/setup-debug-test.sql` (PRD-001) com `dbg_smoke_proc`
  (IN/OUT/IN·OUT, DML controlado, chama `dbg_smoke_pkg.inner`), `dbg_smoke_pkg`
  (subprogramas com overload, BOOLEAN param, call chain p/ Pilha), `dbg_smoke_err`
  (procedure que levanta `ORA-01403`), `dbg_smoke_types` (matriz P5: BLOB/RAW/CLOB/
  TIMESTAMP/INTERVAL/BOOLEAN) e `dbg_smoke_log` (DML para rollback).
- Sequência automatizável do motor: setup idempotente → preflight → compile (com
  debug info) → start → breakpoint em 2 linhas → Continue → stepOver → stepInto →
  variables (matriz P5) → backtrace → **function com retorno 21** → **overloads reais
  via `ALL_ARGUMENTS`** → **package VARCHAR2** → **BOOLEAN TRUE→FALSE** → **Step Out
  ao chamador** → **dependência sem debug info (Start compila)** → **skip externo
  real (`QC_DEBUG_EXT`)** → OER 1403 → matriz P5/hex →
  **teto de 3 debugs** → stop (rollback) → contagem
  `CLIENT_IDENTIFIER LIKE 'octobase:debug-%'` = 0.
- Executado manualmente pelo usuário/CI local (`QC_TEST_*`); **não** roda em
  `npm test` geral (ambiente externo). Relatório:
  `docs/plsql-debugger/functional/debugger-plsql-smoke.json`.

### A.2 Smoke de janela Electron + IPC (`scripts/debug-ui-smoke.mjs`, opt-in)

- Sobe o app real (`dist-electron/main.js` + `dist/index.html`) com
  `--remote-debugging-port`, espera a janela renderizar e usa o `window.api`
  exposto pelo **preload** para executar `connections:save` → `debug:preflight` →
  `debug:start` → `debug:continue` → `debug:stepInto` → `debug:variables` →
  `debug:backtrace` → `debug:stepOut` → `debug:stop`, pelos handlers `debug:*` do
  **main**.
- Inclui um **fluxo de clique real via DOM/CDP**: conexão salva → Explorer →
  `Debug` no popmenu → `Iniciar` → diálogo → `Iniciar debug` → `Step Into` até a
  unit externa → **hover em `l_value` (valor 7)** → `Stop`, com
  `DBG_SMOKE_CHILD_NODEBUG` sem debug info (o Start a compila e o Step Into
  entra). Valida o caminho renderer → preload → IPC → motor DBMS_DEBUG, o
  fechamento das duas conexões, o hover no popup e o aviso de dependência. Também
  confere o padrão visual `.btn--action`: Editar/Debug com 30px e ícone; toolbar
  com 9 ações e popup com 5, todas icon-only (30×30), com o rótulo e os atalhos
  reais (`F9`, `F10`, `F11`, `Shift+F11`, `Shift+F5`) no `title`/`aria-label`
  para o hover. Também mede o banner “MODO DEBUG” com as quatro bordas fechadas e raio
  padrão de 13px (antes `border-left/right` e o raio eram 0).
- **Não** valida pixels ou tema (sem Playwright/Xvfb); o hover é validado no
  popup via DOM/CDP. A camada de pixels/tema fica no checklist manual.
- Relatório: `docs/plsql-debugger/functional/debugger-plsql-ui-smoke.json`.

### B. Checklist manual de UX (protocolo do PRD-007, 29 itens)

1. Explorer mostra Debug só em PROCEDURE/FUNCTION/PACKAGE; **TRIGGER/TYPE BODY sem
   botão, gutter ou breakpoint** (P6).
2. PACKAGE sem body ⇒ botão desabilitado.
3. Debug abre Program Window com banner; Cabeçalho sem gutter; Corpo com gutter.
4. Breakpoint: criar/remover antes do start (buffer) e durante (suspenso).
5. Buffer sujo ⇒ compila silenciosamente; erro de sintaxe ⇒ abort + lista de erros.
6. Procedure standalone IN/OUT/IN·OUT start→stop→rollback verificado.
7. Function com retorno NUMBER ⇒ valor exibido no encerramento.
8. BOOLEAN TRUE/FALSE/NULL roundtrip.
9. Package overload: **seletor na sidebar** (P10) lista as duas assinaturas; o
   diálogo reflete a escolha.
10. Step Into/Over/Out com linha atual destacada e `revealLineInCenter`.
11. Step Into cross-unit ⇒ unit externa read-only; botão Voltar; foco devolvido.
12. Pilha: 3 frames; clique navega unit/linha.
13. Hover `v_total` 150 → 200 após reatribuição.
14. Painel Variáveis: Parâmetros/Locais/Retorno/Watches; `error_no_such_object`
    exibido como "não encontrada" sem derrubar a aba.
15. OER breakpoint (`ORA-01403`, `reason_oer_breakpoint=26`) para com banner;
    remover ⇒ não para; máscara 46 no CONTINUE.
16. **Ignorar código externo** ligado/desligado troca comportamento no Step Into
    (SYS/outro owner); um aviso por sessão; sem `DEBUG ANY PROCEDURE`.
17. Stop suspenso: ≤2 s, rollback visível, 0 sessões `octobase:debug-%`.
18. Stop rodando: UI responsiva; `break()` nas duas conexões; sessões encerradas.
19. Fechar aba SQL durante debug ⇒ debug intacto; fechar app ⇒ 0 sessões
    `MODULE='OctoBase'`.
20. "Desconectar" (closeSessions) com debug ativo ⇒ aborta junto; lista atualiza.
21. Excluir conexão com debug ativo ⇒ aborta ou falha claramente.
22. 3 debugs simultâneos ok; 4º recusado.
23. Falha de conexão simulada ⇒ UI recupera; sem aba presa em "executando…".
24. Telemetria/log sem binds/valores de variáveis (inspeção do log).
25. `V$SESSION.TADDR` não nulo ⇒ aviso no Stop; encerramento faz rollback.
26. **Globais de package**: painel mostra “não suportado no v1” (P8); nunca valor
    incorreto nem erro cru.
27. **Run until Exception default off** (P9): exceção tratada não interrompe; ligar
    o toggle ⇒ para em `reason_exception`.
28. **Matriz P5**: BLOB/RAW em hex `X'...'`/`0x...` na entrada e hex truncado na
    saída; CLOB/TIMESTAMP/INTERVAL/ROWID/BOOLEAN conforme a tabela da spec §7.
29. **Reload/crash do renderer**: `Ctrl+R`/`render-process-gone` com debug ativo ⇒
    main aborta as duas sessões; 0 `octobase:debug-%`; sem aba presa.

**Resultado (2026-11-09).** O motor e o caminho UI/preload/IPC foram exercitados
contra Oracle real; o smoke cobre 6/7/8/9/10/12/14/15/16/17/22/25/28 em nível de
motor/IPC, e o fluxo de clique real cobre Explorer → Debug → Iniciar → diálogo →
Step Into → modal externo → **hover em `l_value` (7)** → Stop, incluindo
dependência sem debug info. Itens que exigem destaque visual de pixels,
fechamento do app, `closeSessions`/delete, Stop rodando, queda de conexão e
reload/crash real permanecem **ressalvados** no ledger; não foram silenciados nem
declarados verdes. A limitação de automação visual está registrada em
`docs/GUIDELINES.md`.

### C. Documentação viva

- `docs/GUIDELINES.md`:
  - registrar a decisão local de entregar o debugger e os desvios finais.
  - conteúdo: decisão local; o que foi adotado (F9/step/hover/error→OER) e o que
    ficou de fora (condicional, persistência, Set Variable); contrato de sessões
    (registry; duas sessões por debug;
    `CLIENT_IDENTIFIER=octobase:debug-target:<id>`/`-sup:<id>`;
    `ACTION='DBMS_DEBUG'`); rollback-never-commit; compilação silenciosa com debug
    info (muda objeto! documentar); globais de package fora do v1 (P8);
    `stopOnException` default off (P9); seletor na sidebar (P10); OER no v1 (P2).
- `docs/CONNECTIONS.md`:
  - §12 mapa: adicionar `electron/debug/*`, `src/debug/*`, canais `debug:*`;
  - §13 riscos: remover/fechar "debugConn global" (resolvido); adicionar
    "2 sessões por debug; rollback no encerramento; compile silenciosa altera objeto;
    reload/crash do renderer aborta debugs";
  - atualizar §3 (tabela de canais) com os novos canais `debug:*` e os identificadores
    `octobase:debug-target:<id>`/`octobase:debug-sup:<id>`.
- `DESIGN.md`:
  - badge 🐞 / `chip--debug`; cor `.debug-current-line` (âmbar soft derivado de
    `--conn-*`? — usar tokens existentes; nenhuma cor nova crua); banner `notice--warn`.
  - Não criar paleta nova.
- `docs/plsql-debugger/functional/debugger-plsql.md`: atualizar **Status** para "implementada (v1)"
  e linkar este PRD como evidência.
- `docs/plsql-debugger/prd/README.md`: marcar todos os PRDs como concluídos com datas.

### D. Bateria final e revisão

- `npx tsc --noEmit` · `npm run build` · `npm run test:program-doc` ·
  `npm run test:object-navigation` (19) · `npm run test:exec-wrap` (13) ·
  `npm run test:dbms-output` (5; script novo deste PRD: `build:electron` + node,
  porque o teste consome `dist-electron/`) · `npm run test:debug-client` (PRD-002) ·
  `npm run test:params` (PRD-002) · `npm run test:debug-model` (PRD-005, parser do
  listing/matriz P5 sem Oracle).
- Revisão `invariants-review` (subagente) sobre **todo** o conjunto (spec + código +
  docs); pendências viram issues no ledger ou no backlog (v1.1).
- Progresso: este PRD.
  decisões/desvios consolidados, N de testes, assets do build, 29/29 do checklist
  manual (ou ressalvas), riscos remanescentes para v1.1.

**Não faz**

- Nenhuma funcionalidade nova. Se a smoke falhar, abre-se PRD-007b específico.

## Requisitos (FR)

- **FR-1** Todos os documentos listados consistentes entre si (sem contradição com a
  spec e com os PRDs 001–006).
- **FR-2** Nenhum comportamento de Debug/Compilar/Explorer regresso — diff revisado
  por `invariants-review`.
- **FR-3** Checklist manual executado e 29/29 (ou ressalvas documentadas com razão —
  nunca silenciar item).
- **FR-4** Logs do app não contêm valores de bind nem dados de variáveis (auditoria
  visual do `[debug]` output).

## Critérios de aceite

- [x] `scripts/debug-smoke.mjs` verde contra Oracle real: **18/18** (run
      `mw9qa3ye-4nxlqr`, 2026-11-09); setup `scripts/setup-debug-test.sql`
      idempotente duas vezes (rc=0, 0 ORA). Registro no ledger.
- [x] `scripts/debug-ui-smoke.mjs` verde: **4/4** (run
      `ui-smoke-1794264792583`, 2026-11-09), caminho janela Electron → preload →
      IPC → motor, com `connections:save`/`debug:preflight`/`debug:*`, fluxo de
      clique real Explorer→Debug→Iniciar→Step Into→modal→hover (`l_value=7`,
      tooltip a 11,5 px do mouse, limite `< 80 px`)→Stop e teardown das duas
      conexões; Editar/Debug medem 30px e toolbar/popup usam `.btn--action`
      icon-only (30×30), com rótulo e atalho real (`F9`, `F10`, `F11`,
      `Shift+F11`, `Shift+F5`) no `title`/`aria-label`; banner “MODO DEBUG” com
      bordas esquerda/direita e raio de 13px fechados.
- [x] Step Into em dependência do mesmo schema sem debug info: Start compila a
      dependência (`DBG_SMOKE_CHILD_NODEBUG` FALSE/2 → TRUE/1) antes do alvo; o
      smoke de motor e o de UI real entram na unit externa (`reason_enter`).
- [x] `docs/GUIDELINES.md` publicado; §§12/13 do `CONNECTIONS.md` atualizados;
  `DESIGN.md` com badge/tokens (sem cores novas cruas).
- [x] Bateria completa verde: **263 testes** (incl. `test:dbms-output` e
  `test:debug-compile` 28); build limpo; grep em
  `src/`, `electron/` e `scripts/debug-smoke.mjs` sem símbolos MVP (`debugConn`,
  `debug:init`, `killTarget`, `V$OPEN_TRANSACTION`). O POC mantém
  `V$OPEN_TRANSACTION` apenas como evidência negativa (a view não existe no 21c).
- [x] Revisão de invariantes aplicada ao delta (Step Out, skip externo,
  dependências, smokes e docs). O subagente `invariants-review` não pôde ser
  executado neste ambiente (limite de uso do provedor); a revisão manual não
  encontrou bloqueios e os achados foram registrados no ledger.
- [x] Spec §Status = "implementada (v1)"; PRDs README fechado com datas.
- [x] Após o stop do debug, 0 sessões `octobase:debug-%` (smoke real, incluindo
  Stop suspenso com TADDR/rollback); o critério separado “app fechado ⇒ 0
  `MODULE='OctoBase'`” não foi automatizado neste ambiente e está ressalvado no
  ledger.

## Riscos / pontos de atenção

- **Dependências**: o Start compila com debug info objetos do mesmo schema
  referenciados pelo alvo (BFS 2 níveis/teto 20). Isso altera `PLSQL_DEBUG`/
  `PLSQL_OPTIMIZE_LEVEL` desses objetos, com informações de debug; falha é
  best-effort e vira aviso.
- **Feedback do checklist**: achados viram correção **neste** PRD (única exceção à
  regra "nenhuma funcionalidade nova" — correção de defeito é escopo).
- **Divergência spec × código** ao longo da execução — qualquer descoberta técnica
  durante os PRDs 001–006 deve **atualizar a spec** (ou registrar desvio no ledger
  + spec delta); o PRD-007 verifica que essa disciplina foi respeitada.
- **Custo**: o smoke E2E precisa de DB — se o ambiente do usuário não tiver, marcar
  FR-1 como "bloqueado por acesso" no ledger, sem forjar verde.
- **`test:dbms-output` ausente no `package.json`**: o teste já existe
  (`electron/tests/dbms-output.test.js`), mas consome `dist-electron/`; o script novo
  roda `build:electron` antes. Não inventar um teste que não compile.
- **Scripts dos PRDs**: `test:debug-client`/`test:params` (PRD-002) e
  `test:debug-model` (PRD-005) só entram na bateria se o PRD que os define tiver
  concluído; se um PRD for cortado, remover o script da bateria em vez de citar um
  comando inexistente.

## Execução

- Progresso: este PRD.
- Ordem: checklist manual → ajustes → docs → bateria → invariants-review →
  encerramento (atualizar status do README dos PRDs).

## Registro de execução real (2026-11-09 UTC)

**Ambiente.** Oracle XE 21c em Docker (`oracle-db`, serviço `xepdb1`), schema
`qc_debug_test`, schema externo `qc_debug_ext` (sem autenticação) e
`DEBUG ANY PROCEDURE` concedido no fixture. Credenciais só via `QC_TEST_*`; nenhum
relatório/log contém senha, binds ou valores de variáveis.

**Setup idempotente.** `scripts/setup-debug-test.sql` executado 2× seguidas:
`rc=0`, `Setup concluido` nas duas, 0 `ORA-`. O script atualiza os objetos
`DBG_POC_*`/`DBG_SMOKE_*`, recompila com debug info e recria
`QC_DEBUG_EXT.EXT_PROC`. `DBG_SMOKE_CHILD_NODEBUG` nasce intencionalmente com
`PLSQL_DEBUG=FALSE`/`OPT=2` para o check de dependência; o Start o recompila.

**Smoke do motor.** `npm run smoke:debug` → **18/18 PASS**, run
`mw9qa3ye-4nxlqr`, relatório
`docs/plsql-debugger/functional/debugger-plsql-smoke.json`. Cobre preflight
(Probe 2.5, debug info `yes`, optimize 1), compile, breakpoints, Step
Over/Into, variáveis/Pilha, function retorno **21**, overloads reais
`NUMBER`/`VARCHAR2`, package VARCHAR2, BOOLEAN `TRUE→FALSE`, Step Out no
chamador (`reason_finish=8`, `terminated=0`), **dependência sem debug info
compilada pelo Start**, skip externo real (`QC_DEBUG_EXT.EXT_PROC`), OER
1403/máscara 46, matriz P5 + RAW/BLOB hex, teto de 3 debugs e 0 sessões.

**Smoke de janela/IPC.** `node scripts/debug-ui-smoke.mjs` → **4/4 PASS**, run
`ui-smoke-1794264792583`, relatório
`docs/plsql-debugger/functional/debugger-plsql-ui-smoke.json`. A janela Electron
real renderizou (`title`, `#root`, `window.api`), salvou conexão, rodou
`debug:preflight` e o fluxo `debug:start/continue/stepInto/variables/backtrace/
stepOut/stop` até o teardown. O 4º check clicou de verdade via DOM/CDP:
Explorer → Debug → Iniciar → diálogo → `Iniciar debug` → 6× `Step Into` até
`DBG_SMOKE_CHILD_NODEBUG` (compilado pelo Start) → modal externo → hover em
`l_value` (7) → Stop, com 0 sessões. O smoke também mede o tooltip: **11,5 px**
do mouse (limite de regressão `< 80 px`); antes da correção do `.dialog` eram
**318 px**. O mesmo check mede o padrão visual: Editar/Debug com **30px** e
`btn--action`; toolbar com **9** ações e popup com **5**, todas icon-only
(30×30), com o rótulo e o atalho no `title`/`aria-label`; banner “MODO DEBUG”
com `border-left/right = 1px` e `border-radius = 13px`.

**Bateria.** `npm run build` limpo; **263 testes** em 12 suítes:
exec-wrap 13, object-navigation 19, program-doc 12, debug-client 34, params 17,
debug-session 70, debug-compile 28, debug-ui 31, param-values 10, debug-model 14,
debug-robustness 10, dbms-output 5. Após os smokes, a consulta
`v$session where client_identifier like 'octobase:debug-%'` retornou **0**.

**Achados novos (registrados na spec/`GUIDELINES.md`/`CONNECTIONS.md`).**
1. Step Out exige `break_any_return=512`; `break_return=16` para em
   `reason_return=7` ainda dentro do subprograma. `reason_finish=8` com
   `terminated=0` é stop suspenso no chamador, não encerramento.
2. `DBMS_OUTPUT` não gera evento de debug; para o Probe entrar em unit de outro
   owner é necessário `DEBUG ANY PROCEDURE`. Sem o grant, o Step Into permanece no
   chamador; o skip em si não exige o privilégio.
3. Step Into em dependência do mesmo schema sem debug info devolvia
   `reason_line` na linha seguinte (parecia inerte). O Start agora compila as
   dependências (BFS 2 níveis/teto 20; `PACKAGE`→`PACKAGE BODY`) antes do alvo;
   falha é best-effort e vira aviso.
4. O tooltip do hover no popup ficava 318 px longe do mouse porque o `.dialog`
   retinha `transform` (`animation-fill-mode: both`); com widgets `fixed` do
   Monaco, isso cria containing block. `fill-mode: backwards` reduziu para 11,5 px.

**Limitações declaradas.** O smoke de UI clica via DOM/CDP e valida o hover no
popup externo (`l_value=7`), mas não valida pixels ou tema (sem Playwright/Xvfb no
ambiente); esses itens e os cenários “app fechado ⇒ 0 `MODULE='OctoBase'`”,
`closeSessions`/delete com debug ativo, Stop rodando, queda de conexão e
reload/crash real permanecem no checklist manual/ledger, sem verde forjado.
