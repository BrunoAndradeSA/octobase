# PRD-005 — Inspeção: Variáveis | Pilha na coluna de debug, hover e watches

Data: 2026-11-03 · Status: **concluído em 2026-11-08; aceite real parcial no PRD-007
(hover 150→200/painel visual pendentes)** · Depende de: PRD-004 · Tamanho: M

## Objetivo

Entregar o requisito central do produto: **inspecionar variáveis no contexto da
execução** — painel lateral **"Debug — OWNER.NAME"** (que substitui o Explorer enquanto
o modo debug está ativo) com abas **Variáveis** e **Pilha**, **hover tooltip** no editor
e **watches** por nome — usando apenas o que o Probe oferece honestamente.

## Contexto

- Spec §5 (UX itens 6–8), §6.5 (contratos B1–B7), §7 (matriz P5), §8 (Decisões 8,
  9, 12–14 = P8–P10).
- Motor (PRD-002) expõe `debug:variables` (frame#=0) e `debug:backtrace`
  (`PRINT_BACKTRACE(listing)`); PRD-004 entrega execução; o conteúdo destas abas
  ainda é placeholder.
- **O Probe não enumera variáveis** — não existe `SHOW_VARIABLES`. Toda "lista" é
  construída a partir de: (a) assinatura do subprograma (`ALL_ARGUMENTS`), (b) parse
  da seção de declaração do fonte armazenado (heurística tolerante, molde
  `packageMembers.ts`), (c) nomes digitados pelo usuário (watches). Variáveis que não
  aparecerem em (a)/(b)/(c) não existem para a UI.
- **Globais de package ficam fora do v1 (P8).** O overload `GET_VALUE(handle)` exige
  montar um `program_info` de package e resolver namespace/instanciação; o painel
  mostra “não suportado no v1” em vez de tentar e falhar.

## Escopo

### A. Coluna de debug (substitui o Explorer — Decisão 8)

- Enquanto `tab.debug?.status != null`, a sidebar esquerda mostra **"Debug —
  OWNER.NAMETYPE"** no lugar do Explorer (o Explorer fica oculto via `display:none`,
  preservando estado/scroll — PRD-003 já preparou a estrutura).
- Header: título "Debug — OWNER.NAME"; subtítulo: subprograma/overload alvo (ou
  "aguardando início") e, no mesmo bloco, o **seletor de subprograma/overload**
  (P10 — não na toolbar); botão **Voltar ao Explorer** aparece **apenas quando o
  debug termina** (encerra modo).
- Abas (padrão visual das tabs de detalhe, `role=tablist`): **Variáveis** · **Pilha**.
- Rodapé do painel: status curto ("suspenso em PKG.PROC, linha 42 · 12 variáveis").

### B. Aba Variáveis

- Seções: **Parâmetros** · **Locais** · **Retorno** (só functions) · **Watches**.
- **Parâmetros**: lista completa (vindos do diálogo/assinatura) com: nome, tipo
  formatado, direção (IN/OUT/IN OUT), **valor atual** (via `GET_VALUE(nome, 0)` —
  só na suspensão; fora de suspensão mostra "—") e erro por item por `error_*`
  mapeado: `error_no_such_object` → "não encontrada"; `error_bogus_frame` → mostra
  "fora de escopo"; `error_no_debug_info` → banner no painel; `error_nullvalue` →
  "NULL". A apresentação segue a matriz P5: `DATE`/`TIMESTAMP` formatados, `CLOB`/
  `NCLOB` truncados com tamanho, `RAW`/`BLOB` em **hex truncado** (default 2 KB) com
  bytes restantes; `BOOLEAN` normalizado (FR-6 do PRD-004); `ROWID`/`UROWID` como
  texto.
- **Locais**: parse da seção de declaração do subprograma (texto armazenado +
  tolerância a strings/comentários/q-quotes — reúso dos mascaradores de
  `packageMembers.ts`): linhas `^\s*(name)\s+(TYPE…[:=;]|…)` no bloco `IS/AS … BEGIN`
  da unidade; deduplicada; **ordenada pela posição no código**; mesma leitura
  `GET_VALUE`; itens não resolvíveis (compilador falha em `GET_VALUE`) listados como
  "não disponível" sem quebrar a aba.
- **Retorno** (function): tipo (posição 0 de `ALL_ARGUMENTS`, sem `argument_name`)
  + valor atual do outBind `:qc_ret`? — o outBind só é preenchido **no final**
  (pós-END). Durante a execução: "(disponível ao término)"; ao encerrar com retorno,
  exibe o valor na matriz P5 (incl. `CLOB`/`BLOB`/`RAW`/`BOOLEAN`) e "Copiar" no
  hover/contexto. Ler a variável especial do Probe para o retorno não é documentado —
  não inventar.
- **Watches**: input "Adicionar variável…" (identificador Oracle válido; sem
  expressões); cada watch com persistência **somente na aba** (efêmera — Decisão 6);
  botão remover; resolução via `GET_VALUE` igual; nome inexistente ⇒ "não encontrada"
  (fica na lista, não remove).
- **Refresh**: a lista atualiza **somente nos stops** (nunca em polling) — custo e
  semântica consistentes com `CONTINUE` bloqueante; botão "Atualizar" manual
  habilitado enquanto suspenso.
- **BOOLEAN**: exibir `TRUE`/`FALSE` (normalização FR-6 do PRD-004); outras sobras
  (ex. `1`/`0`) exibidas cruas com dica no tooltip.
- **Nenhum tipo de coleção/RECORD/object type é exibido** — como o GET_VALUE
  retornaria erro/illegível, itens nessas categorias aparecem como "não suportado"
  (não listar lixo). **Globais de package**: “não suportado no v1” (P8), com tooltip
  explicando que o `GET_VALUE(handle)` fica para v1.1; nunca tentar leitura por
  `frame#` e mostrar valor errado.

### C. Aba Pilha (tabela de frames; listing como fallback)

- `debug:backtrace` devolve `{ source:'listing'|'table', frames[] }`; o v1 usa
  **`source:'table'`** como caminho primário: a tabela de records
  (`backtrace_table`) foi validada no PRD-001/FR-7 e traz owner/name/linha; o
  listing de `PRINT_BACKTRACE` não traz owner/name e fica como fallback
  normalizado raiz→atual.
- Render como árvore plana indentável (futuro: colapso); cada entrada: **namespace**
  (PACKAGE BODY / TOPLEVEL), **nome** qualificado (`PKG.PROC` ou `OWNER.PROC`),
  **linha** (`line#`) e `entrypointname` quando presente. Trigger não entra no v1
  (P6). O parser precisa tolerar linhas de cabeçalho/rodapé do listing e numerar a
  partir de 1; a ordem é a do listing (entry 1 = frame mais antigo, último = atual),
  com o frame atual destacado.
- Frame atual em destaque; clique **navega para a unidade** (abre em modo leitura se
  for externa — mesma máquina PRD-004 D; se arquivo atual, apenas `revealLineInCenter`).
- Erro no canal ⇒ aba Pilha com mensagem e botão "Tentar novamente" (não quebra o
  resto da UI).

### D. Hover tooltip (editor)

- Provider Monaco registrado no modelo de debug (e externos do PRD-004):
  `languages.registerHoverProvider('plsql', …)`; resolve a palavra sob o cursor
  (regex identificador); se o modelo é de debug **e a sessão está suspensa**, chama
  `api.debugVariables([word])` com **cache** `Map<frameKey, name → {value, ts}>`;
  invalida a cada stop/troca de unit; fora de suspensão ⇒ sem hover (não fingir
  valores parados).
- Tooltip: `NAME **valor**` + tipo (quando conhecido) + linha de origem ("PKG.PROC,
  frame atual"). Valor `>1 KB` ⇒ trunca com "… (N bytes)".
- Token não é identificador de variável (ex.: keyword) ⇒ hover padrão (sem sequestrar).

### E. Encerramento

- Stop/encerramento limpa decorations do hover cache, remove o painel (volta
  Explorer), descarta watches e valores exibidos.

**Não faz**

- Set Variable (`SET_VALUE`) — v1.1.
- `GET_INDEXES`/coleções — v1.1 (validar semântica primeiro).
- Watches com expressões — fora (Probe não avalia contexto local).
- Persistência de variáveis/watches entre sessões — efêmera por aba (Decisão 6).

## Requisitos (FR)

- **FR-1** `GET_VALUE` falhas são **por item** — um item ruim nunca invalida a lista.
- **FR-2** Seção Locais oculta silenciosamente se o parse não achar a declaração
  (ex.: unidade com declarações all inline) — com contador "N locais não
  identificadas" em texto sutil, sem bloquear.
- **FR-3** No `entry stop`, painel já abre com Parâmetros preenchidos (mesmo valor
  do diálogo) e Locais vazias (linhas ainda não atribuídas) — coerente com semântica
  de `:=`.
- **FR-4** Hover mostra valor com cache; após reatribuição e novo stop, hover/painel
  batem com a linha atual (teste do exemplo do usuário: `v_total` 150 → 200).
- **FR-5** Tipos conhecidos (dos `ALL_ARGUMENTS`) aparecem no item Parâmetros;
  Locais sem tipo exibem "(local)"; Retorno "(retorno)".
- **FR-6** `reason_exception` ⇒ banner no painel ("exceção ORA: …") mantendo abas
  navegáveis.
- **FR-7** Todas as leituras exigem sessão suspensa; com sessão encerrada, hover/
  painel degradam para vazio (nunca dados de frame morto).

## Critérios de aceite

- [ ] Exemplo do pedido do usuário reproduzido: hover em `v_total` antes/depois de
  `v_total := v_total + 50` ⇒ 150 → 200 no hover e no painel.
- [x] OUT param IN·OUT legível durante a suspensão (e atualizado entre stops) —
  real smoke: `P_OUT` BOOLEAN lido nulo antes e `FALSE` após o Step Over.
- [x] Package global: “não suportado no v1” explícito (P8), com tooltip; nunca
  tentar leitura por `frame#` e exibir valor errado, nunca silêncio.
- [ ] Unidade externa via Step Into ⇒ painel atualiza para a pilha da externa; Voltar
  restaura.
- [x] Stop ⇒ decorations/watches limpos; Explorer volta; **0 sessões** com
  `CLIENT_IDENTIFIER LIKE 'octobase:debug-%'` (o critério global
  `MODULE='OctoBase'` = 0 é do app fechado).
- [x] Falha `GET_VALUE` em 1 de N ⇒ resto renderiza; item mostra "não disponível".
- [x] Pilha: package com 3 frames ⇒ tabela de frames parseada (listing como
  fallback), navegação clique→unit/linha, frame raiz e frame atual marcados;
  cabeçalho/rodapé não quebram o parser.
- [x] Matriz P5 na exibição: `DATE`/`TIMESTAMP` formatados, `CLOB`/`BLOB`/`RAW`
  truncados com tamanho, `BOOLEAN` normalizado, `ROWID` como texto.

Itens marcados foram verificados por testes puros/build/inspeção. O smoke real do
PRD-007 cobriu variáveis (`P_VALUE`, `L_TOTAL`, `P_IN`, `P_OUT`), matriz P5,
`debugVariables` via IPC e pilha de 3 frames. O hover no popup da unit externa
foi coberto pela UI real (`l_value=7` em `DebugExternalView`). Continuam
ressalvados: hover 150→200 visual, clique nos frames, painel/Watches renderizados
e o painel lateral da unit externa (o popup agora tem hover, mas o painel não
troca para o frame externo). Lacunas declaradas: o painel lateral não troca para
o frame externo (a
unit externa continua em modal read-only do PRD-004); Parâmetros/Locais usam o
alvo do Start e o subprograma do frame atual só para o parse; timeout é agregado
no diálogo, não por item; DATE/TIMESTAMP usam o texto do Probe; overloads/
subprogramas aninhados no parser de Locais são heurísticos. A Pilha usa a tabela
como caminho primário (o listing do POC não traz owner/name), desvio registrado em
`docs/GUIDELINES.md`.

## Riscos / pontos de atenção

- **Nome de variável ambíguo** (package var vs local): o overload com `frame#` acha
  o local primeiro; package global exige o overload `handle`, que **não** é usado no
  v1 (P8) — na dúvida, só locais/parâmetros e “não suportado” para o global.
- **Parse de declaração** — PL/SQL é permissivo (newline, `:=`, subtipos, `CONSTANT`);
  usar regex conservadora + máscara de strings/comentários/q-quotes do
  `packageMembers.ts`; caso falhe, seção Locais fica ausente **sem erro**.
- **Performance**: um `GET_VALUE` por variável por stop; packages com 50 variáveis em
  loop podem custar — mitigar com `Promise.all` limitado a 8 concorrentes e skeleton
  por item (nunca bloquear a UI inteira).
- **Truncate**: VARCHAR2 > 4 KB do `GET_VALUE` — exibir indicação de corte;
  `CLOB`/`BLOB`/`RAW` truncados em 2 KB com bytes restantes; o valor completo nunca
  é carregado automaticamente.
- **BOOLEAN de pacote**: mesmo tratamento via DIUTIL na apresentação (cru se
  inesperado).
- **`PRINT_BACKTRACE(listing)`**: o formato é texto do servidor, não contrato
  estável; o parser precisa de testes com listing real (PRD-001/007) e degradar para
  “pilha indisponível” em vez de renderizar lixo.

## Execução

- Progresso: este PRD.
- Novo script npm `test:debug-model` (parser do listing, normalização da matriz P5 e
  estados por item, sem Oracle); roda junto da bateria do PRD-007.
- Smoke manual: hover 150→200; 3-frame stack com clique; stop limpa tudo.
- Final: `invariants-review`; liberar PRD-006.
