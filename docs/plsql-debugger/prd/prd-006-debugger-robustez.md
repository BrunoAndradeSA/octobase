# PRD-006 — Robustez e estabilidade: OER breakpoints, guards e ciclo de vida

Data: 2026-11-03 · Status: **concluído em 2026-11-08; aceite real do OER/skip no
PRD-007 (cenários de UI/robustez ressalvados)** · Depende de: PRD-005 · Tamanho: M

## Objetivo

Fechar os buracos conhecidos de robustez do debug: **error breakpoints** (`SET_OER_BREAKPOINT`,
sustentado pelo Probe) **no v1** (P2), **ignorar código externo** no Step Into (P3),
proteção de encerramento (`before-quit`, `closeSessions`, `delete`, **reload/crash do
renderer**), **teto de debugs**, testes de vazamento e validação opcional de linha
executável — sem ampliar escopo funcional do v1.

## Contexto

- Spec §10 (riscos R3, R6, R8, R12, R17, R20–R22), §6.5 (B2/B4/B5), §8 (Decisão 2
  = P3, Decisão 10 = stop, Decisões 12–14 = P8–P10; P2/OER é escopo deste PRD).
- PRD-002 já integra o registry ao `before-quit`/`closeSessions`/`delete` — aqui
  **reforçamos**, medimos e cobrimos com testes.
- Error breakpoints por código: funcionalidade de primeira classe no OctoBase; o
  Probe ≥ 2.4 sustenta `SET_OER_BREAKPOINT`, então entra no **v1** (P2), não em v1.1.
- `docs/GUIDELINES.md`.
- POC (PRD-001/FR-12) provou `reason_oer_breakpoint=26`, o mapeamento
  `oer → SQLCODE` (1403→100, 6510→1) e o `break_exception`; aqui vira UI e teste de
  regressão (21/21, GO).
- **Reload/crash do renderer (R2)**: o estado de debug vive no **main**, não na aba;
  `Ctrl+R`/DevTools ou `render-process-gone` não podem deixar alvo + supervisora
  vivos sem UI. O main aborta todos os debugs no reload/crash, com o mesmo teardown
  do `before-quit`.

## Escopo

### A. Error breakpoints (OER) — v1 (P2)

- No toolbar, **"Parar em erro…"** (toggle/menu): campo "ORA" (número positivo, ex.:
  `1403`) + ADICIONAR; lista ativa com remover individual e "remover todos".
- Canal `debug:oerBreakpoints` (`{ debugId, op: 'add'|'remove'|'list', oer? }`) →
  `FUNCTION SET_OER_BREAKPOINT(oer IN BINARY_INTEGER) RETURN BINARY_INTEGER` /
  `FUNCTION DELETE_OER_BREAKPOINT(oer IN BINARY_INTEGER) RETURN BINARY_INTEGER`. O
  **número do breakpoint é o próprio OER** (o Probe não devolve `breakpoint#`);
  duplicado é no-op; não existe disable/enable (simulação = delete/add).
- Ao disparar: `stop` com `reason: 'oer'`/`reason_oer_breakpoint=26` +
  `run_info.oer`; banner vermelho no painel
  ("ORA-01403 levantada — parada em OER breakpoint") com botão "Continuar" e
  "Remover este breakpoint". O `CONTINUE` que segue usa a máscara **46**
  (14 + `info_getOerInfo=32`); sem OER habilitado, volta a 14.
- Mapeamento para exibição (B2): o `run_info.oer` é positivo; a UI mostra
  `ORA-<oer>` (`1403` → `ORA-01403 NO_DATA_FOUND`; `6510` → `ORA-06510`; demais →
  `ORA-<oer>`). A conversão do Probe é 1403→SQLCODE 100, 6510→1 e negativa para os
  demais; o SQLCODE **não** é o rótulo principal (100 positivo confunde).
- Persistência: **mesma regra dos breakpoints de linha (efêmera por aba)** — sem
  localStorage; listagem visível na toolbar para não virar estado fantasma.
- Pré-requisito: `PROBE_VERSION` ≥ 2.4 (coberto pelo pré-voo; ausência ⇒ menu
  desabilitado com hint). OER só é aceito com a sessão **suspensa**; se rodando,
  add/remove desabilitados com hint "disponível na suspensão" (decisão do PRD-006).

### B. "Ignorar código externo" (default on — P3)

- Checkbox no menu do toolbar (**global do app**, chave
  `octobase.debug.skipExternal.v1`, default `true`; a chave `skipSys` do MVP não é
  reaproveitada).
- Quando ligado, stops com `unit.owner` **diferente do schema da sessão alvo**
  (SYS, SYSTEM, outro owner) disparam **auto-Continue/step over** — o debug passa
  direto pelo código externo sem piscar a tela, e sem exigir `DEBUG ANY PROCEDURE`.
- Aviso **único por sessão de debug** (“código externo em SYS.DBMS_OUTPUT —
  ignorado; desligue ‘Ignorar código externo’ para entrar”), não um toast por linha.
- Regra: nunca aplica em unidades do próprio schema; `NULL` owner (cursor blocks)
  continua parando; sem `DEBUG ANY PROCEDURE` no v1.

### C. Guards de encerramento e ciclo de vida

- `connections:closeSessions` com debug ativo da conexão ⇒ inclui abortar o(s) debug(s)
  (mesma transação de guarda; usa `debugRegistry`); resposta `{ status, count,
  debugCount }` — o renderer avisa "e N debug(s) serão encerrados (rollback)".
- `connections:delete` idem (fechar/abortar antes de deletar; senão o delete falha
  com sessões vivas? — política: fechar primeiro; falha em abortar não bloqueia a
  remoção, só reporta).
- **Desconectar aba SQL** (fechar aba) **não** afeta debug (decisão 11) — nenhum
  código novo; testar explicitamente.
- `before-quit`: ordem — (1) abortar debugs (teto 3 s); (2) fechar `sessions`; (3)
  sair. Log consolidado "OctoBase encerrado: N sessões fechadas, M debugs abortados".
- **Reload/crash do renderer (R2)**: em `webContents` `did-start-loading` de reload,
  `render-process-gone` e `destroyed`, o main aborta **todos** os debugs com o mesmo
  teardown do `before-quit` (teto 3 s) e limpa o registry antes de qualquer
  reidratação. Não há reattach de UI após reload no v1: a aba de debug é perdida e o
  usuário reinicia; o que não pode existir é sessão órfã.
- **Detector de vazamento**: ao encerrar cada debug, contar sessões com
  `CLIENT_IDENTIFIER LIKE 'octobase:debug-%'` (não `MODULE='OctoBase'`, que
  inclui SQL/Program Windows legítimas); se >0 após teardown, log de warning (não
  trava a UI). O critério global `MODULE='OctoBase'` = 0 é só após fechar o app.
- **Teto de 3 debugs**: mensagem acionável ("encerre um debug ativo antes de abrir
  outro") com lista (clique foca a aba).

### D. Validação de linha executável (opcional, compatível)

- Flag `OCTOBASE_DEBUG_LINE_MAP=1` (default desligado neste PRD): ao setar breakpoint,
  consultar `GET_LINE_MAP` da unidade (Probe ≥ 2.4); linha não executável ⇒
  decorator "fantasma" (contorno tracejado) + tooltip "linha sem instrução —
  breakpoint não deve disparar".
- Se a flag estiver desligada, nada muda no comportamento. Ausência de
  `GET_LINE_MAP` (Probe antigo) ⇒ flag ignorada com log, sem quebrar o debug.
- A validação é **opcional e best-effort**: o breakpoint continua sendo enviado ao
  Probe como no PRD-004; a linha fantasma é só um aviso visual.

### E. Robustez de comunicação

- `error_communication`/`error_timeout` em qualquer canal ⇒ teardown + toast
  "conexão caiu durante o debug; as sessões foram encerradas" (rollback implícito);
  nunca deixar a aba em `running` para sempre.
- Registry com `WeakRef`? Não — `Map` com `delete` verificado (sem órfão por
  exceção); entrada só some após `close()` resolvido ou timeout.

**Não faz**

- Set Variable; GET_INDEXES/coleções; DBMS_OUTPUT drain (`EXECUTE`) — v1.1.
- Validação de linha por padrão (fica atrás da flag).
- Kill de sessão no servidor — **nunca** (Decisão 10).

## Requisitos (FR)

- **FR-1** OER breakpoints: adicionar/listar/remover; lista vazia limpa; disparo
  distingue `reason_exception` (breakpoint de linha em handler) de
  `reason_oer_breakpoint=26` (OER exibido); máscara 46 no `CONTINUE` com OER ativo e
  14 sem OER; `DELETE_OER_BREAKPOINT` inexistente ⇒ `error_no_such_breakpt` tratado.
- **FR-2** Ignorar código externo: toggle global persistente; auto-Continue
  **com a mesma** flag de exception do contexto; laço de auto-Continue limitado a 20
  iterações (proteção contra ping-pong externo→usuário→externo) — ao exceder, para e
  avisa; schema do alvo é a referência (não uma lista fixa SYS/SYSTEM).
- **FR-3** `closeSessions`/`delete`: nunca fecham com debug ativo sem antes abortar;
  `debugCount` correto; falha individual não bloqueia as demais sessões.
- **FR-4** `before-quit`: ordem e tetos respeitados; 0 sessões após app fechado
  (smoke do PRD-007 valida). **Reload/crash do renderer**: `Ctrl+R`, DevTools reload,
  `render-process-gone` e `destroyed` abortam todos os debugs (teto 3 s) e não deixam
  sessão `octobase:debug-%` viva.
- **FR-5** Teto 3: acionável; contagem inclui debugs suspensos e rodando.
- **FR-6** Queda de conexão ⇒ UI recuperável (sem aba presa em "executando…");
  debug do usuário não bloqueia as demais abas/debugs.
- **FR-7** Linha-fantasma (flag): só com `GET_LINE_MAP` disponível; sem a flag,
  comportamento idêntico ao PRD-004.

## Critérios de aceite

- [x] ORA-01403 com OER breakpoint ⇒ para em `reason_oer_breakpoint=26` com
  `run_info.oer=1403` e máscara 46; remover o breakpoint ⇒ não para mais; OER
  duplicado é no-op — real smoke; banner visual ressalvado.
- [x] Ignorar código externo ligado: Step Into sobre chamada a outro owner ⇒
  atravessa sem piscar, com **um** aviso por sessão; desligado ⇒ para. O skip não
  exige `DEBUG ANY PROCEDURE`, mas o Oracle só gera evento na unit externa com o
  grant — sem ele, o Step Into permanece no chamador. `DBMS_OUTPUT` não gera evento
  de debug (medido); o smoke usa `QC_DEBUG_EXT.EXT_PROC` com grant.
- [ ] 2 sessões SQL + 1 debug; "Desconectar" da conexão ⇒ debug e sessões fechados,
  lista da árvore atualizada, rollback confirmado (INSERT do alvo não persiste);
  após o stop, 0 sessões `octobase:debug-%` e as SQL legítimas intactas.
- [x] Excluir conexão com debug ativo ⇒ mesmo comportamento (ou erro claro se
  abort falhar — sem remover a conexão com sessões vivas).
- [x] Reload do renderer (`Ctrl+R`)/crash simulado (`render-process-gone`) com debug
  suspenso ⇒ main aborta as duas sessões, registry limpo, 0 sessões
  `octobase:debug-%`; nenhuma aba presa em "executando…".
- [ ] Crash simulado do app (matar o processo dev no meio) ⇒ ao reiniciar, nenhuma
  sessão `octobase:debug-%` do app; o banco pode manter sessão até o timeout do
  servidor — registrar no ledger; não é vazamento do app.
- [x] 4º debug simultâneo ⇒ recusado com mensagem e foco na aba de um debug ativo.
- [x] `OCTOBASE_DEBUG_LINE_MAP=1`: breakpoint em comentário/label ⇒ decorator fantasma;
  linha executável ⇒ normal; flag desligada ⇒ comportamento idêntico ao PRD-004.

Itens marcados foram cobertos por testes puros/build/inspeção; o smoke real do
PRD-007 cobriu OER 1403/máscara 46/remoção, skip externo real com `DEBUG ANY
PROCEDURE`, teto de 3 debugs e 0 sessões. Continuam ressalvados: banner OER visual,
`DBMS_OUTPUT` (não gera evento de debug), 2 sessões SQL + 1 debug com
“Desconectar”, crash simulado do app e aviso visual do skip. O crash do renderer é
coberto pelo guard de `render-process-gone`/`destroyed`/reload
(`test:debug-robustness`).

## Riscos / pontos de atenção

- **OER em código com handler**: `reason_handler` + OER podem disparar juntos; a UI
  deve deixar claro que é o OER (não a linha) — preferir banner OER quando o número
  coincide com um registrado. `SET_OER_BREAKPOINT` não devolve `breakpoint#` e não
  tem disable/enable (o número é o OER; remover = deletar).
- **OER × `break_exception`**: com o toggle “Run until Exception” desligado (P9), o
  OER ainda para (é um breakpoint explícito); o toggle controla só `reason_exception`.
- **Auto-Continue loop**: limite de 20 (FR-2) — não otimizar antes de medir.
- **V$SESSION sem privilégio**: todas as checagens são best-effort; nunca derrubar
  o fluxo por permissão.
- **Erros em série no teardown**: cadeia de `try/catch` individual; nenhum `close`
  pode pular o próximo.
- **Menu OER aberto durante execução**: operação válida só suspensa? — definir:
  add/remove OER são imediatos se suspenso; se rodando, enfileiram como breakpoints
  de linha? **Não**: desabilitados com hint "disponível na suspensão" (evasivo e
  simples).

## Execução

- Progresso: este PRD.
- Smoke manual: OER em `NO_DATA_FOUND` (1403) com máscara 46; código externo
  (SYS/outro owner) ligado/desligado; desconectar com debug ativo; reload/crash do
  renderer.
- Final: `invariants-review`; liberar PRD-007.
