# Design System: OctoBase

> Gerado com a skill `taste-design`. Fonte da verdade para qualquer tela nova do OctoBase.
> Implementação: `src/styles/tokens.css` (tokens), `src/styles/app.css` (componentes),
> `src/theme/monaco.ts` (tema do editor), `src/ui/icons.tsx` (ícones) e
> `src/ui/BrandMark.tsx` (símbolo da marca).

## Marca

**Conceito.** "OctoBase" junta o polvo (octo) ao cilindro de banco de dados (base). O símbolo
é um manto de polvo cujo topo é o cilindro: uma cúpula com elipse, uma camada e quatro
tentáculos que se abrem em curva. Sem olhos de mascote, sem glow, sem gradiente.

> Revisão de 2026-12-10: retorno a este conceito a pedido. O monograma "O" e a exploração bold
> foram descartados; o topbar, o lockup e os ícones voltam ao cilindro + quatro tentáculos.

**Arquivos mestres.**
- `assets/brand/octobase-mark.svg` — símbolo em `currentColor`, viewBox `0 0 64 64`.
- `assets/brand/octobase-logo.svg` — símbolo + wordmark `OctoBase` (Geist SemiBold em paths).
- `assets/brand/octobase-logo-light.svg` — mesmo lockup para fundos claros.
- `assets/brand/octobase-appicon.svg` — badge `#0C0B12` com o símbolo ametista, para ícones ≥ 48 px.
- `assets/brand/octobase-appicon-small.svg` — variante mais robusta para 16–32 px.
- `src/ui/BrandMark.tsx` — versão inline usada no topbar.

**Cores.** Ametista `#9B87E8` no símbolo, ametista profunda `#6B4FD0` no contorno, tinta
`#0C0B12` no badge e texto `#ECEAF5` no wordmark. Em tema claro, o símbolo herda o accent da
paleta e o wordmark usa `--text-primary`.

**Uso.**
- Topbar: `<BrandMark size={20} />` dentro do badge `.brand__mark`; wordmark em Geist 600 a 14 px.
- Tamanho mínimo: 16 px para o ícone (usar a variante small); 20 px para o símbolo no topbar.
- Clear space: metade da altura da cabeça em todos os lados; o símbolo nunca encosta no texto.
- Não rotacionar, não transformar em mascote, não aplicar gradiente/glow no wordmark e não
  trocar a ametista por outra cor de destaque.
- Favicon: `public/favicon.svg` (variante small) + `public/favicon-32.png`; build:
  `build/icon.ico` (Windows) e `build/icons/` (Linux). No Windows, o hook
  `scripts/after-pack-icon.cjs` embute o `.ico` e os metadados no `.exe` via
  `resedit`, sem depender de wine/rcedit.

## 1. Visual Theme & Atmosphere

**"Sala de instrumentação à noite."** Um ambiente clínico e preciso, aquecido por uma única
cor: ametista. Painéis de vidro fosco flutuam sobre uma névoa de gradientes lentos; hairlines
de 1px fazem a estrutura do IDE — não sombras duras. A densidade é alta (7/10): é uma
ferramenta de trabalho, não uma landing page. A variância é média (5/10) — a assimetria vem
do shell (sidebar de 320px contra um workspace fluido), nunca de elementos sobrepostos. O
movimento é contido (5/10): micro-loops perpétuos discretos, entradas em cascata e zero
coreografia cênica.

Sensação-alvo: *quieto, preciso, tátil*. Nunca "gamer", nunca "dashboard de IA".

### Exceções conscientes ao baseline do taste-design
Documentadas porque contradizem defaults do skill — e por isso precisam de calibração explícita:

1. **Roxo é permitido** (pedido do cliente), mas só na forma calibrada **Ametista**:
   saturação ≤ 68%, **zero glow/neon**, nenhum gradiente em texto ou botão.
2. **Raios de 18px** em painéis (em vez dos 40px de cards de marketing) — override de
   densidade: cantos de 40px destroem a leitura de um grid de dados.
3. **Shell full-bleed** em vez de `max-width: 1400px` — é um app desktop, não conteúdo.
4. **Hero** é a barra superior + o estado vazio composto do painel de dados (não há
   seção de marketing neste produto).

## 2. Color Palette & Roles

Máximo **1 accent por paleta** — a Default é Ametista; cada paleta alternativa (§4) define
o próprio accent. Neutros sempre na mesma família. Nunca `#000000` puro.

### Neutros e accent

| Papel | Escuro | Claro |
| --- | --- | --- |
| Canvas (fundo do app) | `#0C0B12` Off-Black | `#F4F3F9` Violet Mist |
| Superfície de vidro | `rgba(27,25,39,0.55)` | `rgba(255,255,255,0.62)` |
| Vidro reforçado (barras, editor) | `rgba(29,27,42,0.74)` | `rgba(255,255,255,0.82)` |
| Superfície sólida (popovers) | `#16151F` | `#FFFFFF` |
| Hairline estrutural | `rgba(255,255,255,0.075)` | `rgba(28,22,60,0.09)` |
| Hairline de foco/hover | `rgba(255,255,255,0.12)` | `rgba(28,22,60,0.16)` |
| Texto primário | `#EC EAF5` → `#ECEAF5` | `#1D1A2E` |
| Texto secundário | `#A7A3BD` | `#57536E` |
| Texto muted (metadados) | `#908CA8` | `#625D7A` |
| **Ametista (accent)** | `#9B87E8` | `#6B4FD0` |
| Ametista forte (hover) | `#B3A3F2` | `#5A3FB5` |
| Ametista profunda (bordas) | `#6B4FD0` | `#4A3494` |
| Ametista soft (fills 10–14%) | `rgba(155,135,232,0.14)` | `rgba(107,79,208,0.10)` |
| Texto sobre accent | `#16112A` | `#FFFFFF` |

### Semânticos (dessaturados, nunca semáforo puro)

| Papel | Escuro | Claro | Uso |
| --- | --- | --- | --- |
| ok | `#6FD6AE` | `#157550` | Sessão conectada, statement OK |
| warn | `#E3BD7E` | `#8A5A13` | Objeto `INVALID`, avisos |
| danger | `#EC8FA1` | `#A8324C` | Erros de execução e compilação |

### Cores de conexão (CONNECTIONS.md §6)

Paleta curada para marcar conexões salvas — 8 hues dessaturados + **Sem cor** (muted do tema).
Esmeralda/âmbar/vermelho são **deliberadamente deslocados** dos semânticos `ok`/`warn`/`danger`
para que cor-de-conexão nunca se confunda com estado de sessão. Aplicação: cápsula do nó na
árvore (+ tint de 8% na linha ativa), filete de 3px no topo do painel do editor, dot/filete da
aba de execução (com ordinal `#N` e `TX` como estados separados) e cápsula do chip de sessão na
status bar. A cor **nunca** é o único indicador de estado; nunca vai em texto ou fundo de texto.

| Conexão | Escuro | Claro |
| --- | --- | --- |
| Ametista (padrão) | `#9B87E8` | `#6B4FD0` |
| Azul | `#7FA4EA` | `#2F5FB3` |
| Ciano | `#6CC5CF` | `#1F7A8C` |
| Esmeralda | `#67C78F` | `#2F8646` |
| Âmbar | `#DCB46E` | `#8F5E10` |
| Laranja | `#E49A66` | `#A85A1B` |
| Rosa | `#E58FB6` | `#A8326B` |
| Vermelho | `#DD7386` | `#9E2F3C` |
| Sem cor | `#908CA8` | `#625D7A` |

**Regras de cor:** a ametista nunca é usada em grandes áreas preenchidas — apenas CTA
primário, estado ativo, focus ring e hairlines de destaque. Proibido glow (`box-shadow`
colorida difusa) — a única exceção é a sombra de transação pendente nos botões do topbar
(§4), que existe só enquanto há DML sem commit e usa o accent semântico do próprio botão.
Cores de conexão seguem a mesma regra: só em cápsulas, filetes e tints ≤ 12%.

### Cores de tipo de objeto (Explorer)

O agrupamento do Explorer por `object_type` reusa a **mesma paleta curada das conexões**
(`--conn-*`) — nenhuma cor nova, nenhuma segunda cor de destaque. Cada tipo tem ícone
próprio (stroke 1.5) e cor aplicada em três pontos pequenos: ícone do cabeçalho do grupo,
filete de 1px do corpo (28% de alpha) e cápsula do contador (tint de 10% + borda 28%).
Famílias afins compartilham matiz (VIEW e MATERIALIZED VIEW em ciano; PROCEDURE e FUNCTION
em esmeralda; PACKAGE/PACKAGE BODY e TYPE/TYPE BODY trocam só a cor). Tipos não
mapeados caem em `--conn-none` com ícone genérico. Como sempre, **cor nunca é o único
indicador**: nome do tipo em mono e ícone acompanham toda cor.

## 3. Typography Rules

- **Display / UI:** `Geist` (500–600) — hierarquia por peso e cor, não por tamanho. Wordmark
  em 14px/600 com tracking `-0.01em`. Nunca `Inter`.
- **Dados / Mono:** `Geist Mono` — números de grid, SQL, connect string, chips, contadores,
  timestamps. **Todo número denso é monoespaçado** (override de densidade alta ≥ 7).
- **Labels de painel:** 11.5px, uppercase, tracking `0.085em`, peso 600, cor muted.
- **Corpo:** 14px, leading relaxado, largura máx. 65ch em textos corridos.
- **Fallback offline:** `ui-sans-serif, system-ui` / `ui-monospace` — as fontes carregam via
  Google Fonts e degradam sem quebrar o layout.
- **Banidos:** Inter, serifs genéricos (em UI são banidos sem exceção), `Times`/`Georgia`,
  fontes de sistema como escolha principal em contexto premium.

## 4. Component Stylings

**Receita de vidro (glassmorphism) — usar exatamente assim:**
`background: var(--surface-glass)` + `backdrop-filter: blur(22px) saturate(1.35)` +
`border: 1px solid var(--border-hairline)` + `border-radius: 18px` +
`box-shadow: 0 20px 44px -28px rgba(4,3,12,0.92), inset 0 1px 0 rgba(255,255,255,0.045)`
(sombra tingida com o matiz do fundo; no claro: `rgba(30,20,70,0.4)`).
Nos painéis, o `backdrop-filter` vai em `.panel::after` (camada de fundo), não no próprio
`.panel`: assim o vidro é preservado sem criar containing block para widgets `fixed` do Monaco.

- **Botões:** planos, sem glow. Primário = fill ametista + texto de contraste; secundário =
  ghost com hairline. Hover pinta `accent-soft`; `:active` empurra `translateY(1px)`
  (feedback tátil). Altura 30px, raio 10px. Nunca múltiplos CTAs primários na mesma zona.
  A ação **Editar** da Fonte usa uma variante **accent-outline** (`accent-soft` + hairline
  `accent-line`, texto `accent-strong`) para se destacar do ghost sem competir com o
  CTA primário **Compilar**.
  **Ações de objeto/debug** usam `.btn--action` (30px, raio 10px): ícone + rótulo +
  atalho em `<kbd>`; os tons são semânticos — `accent` para Editar/Step Into, `debug`
  (âmbar) para Debug, `ok` para Continuar/Iniciar, `danger` para Stop e `warn` para
  toggles de exceção/OER. Nada de inventar atalho: o `<kbd>` só aparece quando o
  comando existe no `DEBUG_KEYMAP` (`F9`, `F10`, `F11`, `Shift+F11`, `Shift+F5`).
  Na toolbar de debug, os controles usam `.btn--icon-only` (30×30, só ícone); o
  rótulo e o atalho ficam no `title`/`aria-label` e aparecem no hover. Editar/Debug
  mantêm rótulo, pois são ações de objeto e não causam quebra de linha.
  Na toolbar da **SQL Window**, só **Executar** mantém rótulo + atalho (CTA primário);
  Abrir, Salvar, Recall, Beautify, Modelo, Command e Sessões usam `.btn--icon-only`
  30×30 com o rótulo/atalho no `title`/`aria-label` (`aria-keyshortcuts` no atalho);
  Salvar mostra o badge `*` quando o arquivo está alterado; Parar (quando executando)
  é um botão `danger` icon-only. Ícones são distintos por ação — Recall usa o relógio
  de histórico em vez do terminal do Command.
  **Transação pendente** (DML sem commit): cada botão do par Commit/Rollback acende na
  própria cor — Commit em `--ok`, Rollback em `--danger` — com hairline, tint e uma sombra
  que segue o accent do botão, respirando em `--t-pulse` até o commit ou o rollback; o
  `title` acrescenta "alterações pendentes". DDL não acende: no Oracle ela comita sozinha.
  Consulta com lock (`for update`) conta como pendente.
- **Painéis:** vidro da receita acima. Título no header com hairline inferior e tint de 3%.
  Card só existe onde a elevação comunica hierarquia — dentro de painéis densos a separação
  é feita por hairline (`border-top`) e espaço negativo.
- **Inputs:** label uppercase acima, sem floating label. 32px, raio 10px, fundo
  `--surface-input`. Focus = hairline ametista + anel `accent-soft` de 3px. Erros sempre
  inline, logo abaixo/ao lado do que falhou. **Ajuda de campo:** textos instrutivos não
  ocupam o corpo do formulário; cada label tem um botão `?` de 16px (hairline, alvo de
  clique expandido em 5px) que abre um popover em portal no `body` — superfície sólida,
  raio 12px, `--shadow-pop`, seta de 7px apontando para o botão, texto de 12px/1.5.
  Clique/Enter alterna, Esc fecha só o popover (foco volta ao botão) e clique fora fecha.
  O popover posiciona em `fixed` e vira para cima quando falta espaço, sem ser cortado
  pelo scroll do modal.
- **Combobox (Tipo do Explorer):** input de texto livre + lista de seleção — o texto
  continua sendo o valor (padrões LIKE do Oracle: `%`, `PACKAGE%`). À esquerda, um ícone
  **semântico do valor atual** (ícone/`--conn-*` do tipo; `IconDatabase` em `%` e
  `IconSearch` em padrões) funciona como âncora visual sem ser o único indicador. O
  cabeçalho do campo tem o label `TIPO` e um hint mono à direita (`todos os tipos`,
  `Tabela`, `padrão`). Com filtro ativo, um **X** aparece antes do chevron e devolve o
  tipo para `%` na hora. A lista vai em **portal no `body`** (regra de popovers), com
  `--surface-solid`, raio 12px, `--shadow-pop`, entrada `combo-rise` (translate+scale,
  `transform`/`opacity`) e opções de 28px com ícone colorido + rótulo mono + contagem
  em cápsula. Contagens só aparecem quando são reais para a lista carregada: em tipo
  exato, só o tipo ativo tem cápsula; em `%` ou padrão, os tipos presentes têm a sua.
  A opção selecionada ganha tint `accent-soft`, rail ametista de 2px e check;
  o grupo ativo usa cabeçalho sticky (FILTRO / ESTRUTURA / PL/SQL / OUTROS) com hairline.
  O chevron gira 180° quando a lista abre. Teclado: ↑/↓ navegam, Enter seleciona (ou
  lista os objetos), Esc fecha; `role="combobox"` + listbox com `aria-activedescendant`.
  O filtro aplica **na mudança**: escolher na lista consulta na hora; digitar espera o
  usuário parar (~420ms) — nunca uma consulta por tecla. Sem botão "Listar objetos".
- **Filtro por nome (Explorer):** pílula com ícone (mesma receita `.filter` do filtro de
  conexões) em mono, filtrando a lista já carregada **a cada tecla** — substring sem
  diferenciar caixa, client-side, sem ir ao banco. **Enter** reconsulta o dicionário;
  **Esc** limpa; um **X** aparece no fim da pílula quando há texto. A pílula tem altura
  fixa de 30px e não cresce no corpo vertical; a lista de objetos é a única região de
  rolagem do painel, ocupando a altura restante entre os filtros e o rodapé.
- **Estados vazios do Explorer:** nada de texto solto nem `all_objects` na copy. Sem
  sessão, os filtros dão lugar a um **cartão compacto** com tile de ícone, título e ações
  reais — “Conectar” na última conexão (ou “Criar conexão”) e “Nova conexão”. No Program
  Window, o cartão explica que o Explorer acompanha uma SQL Window e oferece “Ir para SQL
  Window”/“Abrir SQL Window”. Com sessão e zero objetos, o cartão mostra schema/tipo e
  oferece “Reconsultar”; se o filtro de nome não achou nada, o título cita o termo e a
  ação primária é “Limpar filtro”. O header mostra `sem sessão`, `aguardando aba SQL` ou
  a contagem (`N/M`) e um refresh icon-only com título “Reconsultar objetos (Enter)”.
- **Tabs (Resultados / Fonte):** segmented control de vidro com raio 10px; ativa = fundo
  `accent-soft` + texto primário. Contadores em mono ametista.
- **Abas de execução/sessão:** filhos verticais colapsáveis na árvore do painel **Conexões**,
  logo abaixo do nó da conexão salva (chevron de 12px, filete vertical de 1px, linhas planas de
  26px, sem cápsula — sem borda, raio ou fundo de caixa). Cada linha traz dot da cor da conexão,
  nome (arquivo ou `SQL Window`; Program Window pelo objeto; `Modelo`; `Command`), ordinal `#N`
  (só quando a conexão tem mais de uma SQL Window), `user@DB`/tipo, `*` de alterado, badge de
  debug, `TX` e ação de fechar. Aparecem com 1+ aba, sem barra horizontal no workspace e sem
  criar linha extra no grid; a aba ativa ganha filete lateral de 2px na cor da conexão, tint em
  gradiente suave, nome em texto primário e anel do dot reforçado; hover é um lavado neutro sem
  borda. Estados (`TX`, `*`, debug, `encerrada`) são sinalizados por texto/glifo sem bordas;
  `TX` e o contador de abas da conexão são texto mono sem pill; `×` discreto em repouso.
- **SQL Window (execução):** Ctrl+Enter (Executar)
  roda a **seleção** quando há texto selecionado; sem seleção, o statement sob o cursor
  (buffer inteiro se o caret estiver fora de um statement). A toolbar tem **Abrir**
  (`Ctrl+O`) e **Salvar** (`Ctrl+S`/`Ctrl+Shift+S`), com nome do arquivo e `*` de
  alterado no cabeçalho/aba. O split por `;`/`/` é do main (respeita strings,
  comentários e blocos PL/SQL) e **cada statement vira uma aba de execução** no painel
  Resultados: índice em mono ametista, SQL em mono truncado e contagem de linhas; erro
  pinta a aba de `--danger` e a abre. Com um statement só a tira de abas some e o grid
  aparece direto. Cada resultado abre com uma página de 200 linhas; o scroll usa o
  cursor do servidor para buscar mais (o rodapé informa quando há mais ou quando o
  resultado ficou parcial após Commit/Rollback/erro).
  DML/DDL sem grid mostram um card de sucesso na aba Resultados — `1 linha inserida
  em EMP`, `Tabela EMP criada` — em vez de um estado vazio; DML pendente acrescenta o
  lembrete de Commit/Rollback. PL/SQL bem-sucedido não mostra card: a região de
  resultados fica para a saída (DBMS_OUTPUT), cuja área cresce até a altura disponível e
  rola internamente quando o texto excede; erros continuam no bloco de erro.
- **Plano de execução (Explain):** a ação **Explicar** (`Ctrl+Shift+E`, botão
  icon-only na toolbar) explica a seleção ou o statement sob o cursor via `EXPLAIN PLAN`
  (`STATEMENT_ID` próprio, linhas estruturadas da `PLAN_TABLE` e texto `DBMS_XPLAN`
  copiável) e abre uma aba de Resultados com: cabeçalho de leitura — SQL truncado em mono
  + três readouts (custo total, operações, caminho crítico) separados por hairline —,
  árvore aninhada com filete de 1px por nível e nós recolhíveis (chevron por operação com
  filhos + `Recolher tudo`/`Expandir tudo`), glifo por tipo de operação, operação/opções em
  destaque, objeto + `#id`/qblock em mono e barras proporcionais de custo (trilho
  `--grid-line`), métricas tabulares de custo/linhas alinhadas à direita. O custo relativo
  ao maior custo do plano colore texto, glifo, barra e métricas: alto (≥ 2/3) em `--danger`,
  médio (≥ 1/3) em `--warn` e baixo em `--ok` — o número do custo e o `aria-label` (`alto`/
  `médio`/`baixo`) seguem sendo o indicador principal. O caminho crítico é indicado só pelo
  rótulo textual `crítico` + `aria-label`, sem cápsula/fundo/filete vermelho na linha;
  predicados de acesso/filtro ficam em `<details>` com corpo
  mono recuado. Avisos (texto indisponível/limpeza) e plano vazio usam
  `notice--warn`/estado honesto; erro (`PLAN_TABLE` ausente → orientação para
  `utlxplan.sql`) cai no bloco de erro da aba. `EXPLAIN PLAN` marca `txPending` com
  lembrete na própria aba; a limpeza das linhas é best-effort e nunca faz commit
  implícito.
- **Fonte do objeto:** Monaco **só leitura** com a mesma linguagem, tema e tipografia do
  editor — o realce de PL/SQL e SQL do painel Fonte é o do editor, não uma segunda
  implementação. Sem minimapa nem sugestões; seleção, cópia, dobra e busca (Ctrl+F)
  continuam. Teto de 1500 linhas com nota de rodapé ("Exibindo N de M linhas").
- **Program Window em modo debug (PRD-003):** borda do painel (`program-panel--debug`) e
  badge 🐞 na aba/status bar usam o semântico `--warn` como **identidade do modo debug**
  (decisão local). A cor da conexão continua no
  dot/filete da aba e da cápsula de sessão — o âmbar de debug não a substitui. O banner
  “MODO DEBUG” foi removido em 2026-11-15: o ícone 🐞 do cabeçalho e a toolbar já sinalizam
  o modo, e a faixa âmbar consumia altura do editor. Breakpoints são pontos `--danger` no
  glyph margin; a linha atual usa `--warn`; superfícies usam `--surface-head`. Nenhuma cor
  crua nova entra no modo debug. A sidebar troca o Explorer pelo painel “Debug — OWNER.NAME”
  mantendo o Explorer montado com `display:none`.
- **Debug em execução (PRD-004):** linha atual em whole-line âmbar
  (`debug-current-line`) com reveal; diálogo de parâmetros em `.dialog--debug-params`
  (cartões por parâmetro, chip de direção, checkbox NULL para OUT/IN OUT, BOOLEAN
  tri-state e retorno de function); unit externa em modal read-only
  (`.dialog--debug-external`) com toolbar de debug e origem no rodapé. O Stop entra
  em `closing` (âmbar) enquanto o teardown roda, com retry disponível.
- **Inspeção do debug (PRD-005):** em modo debug a sidebar vira um **console de
  escopo dedicado**: a lista de Conexões sai de cena e o painel “Debug” ocupa a
  coluna inteira (o vínculo continua no cabeçalho da Program Window, na cápsula
  da status bar e na cor da aba). O cabeçalho usa `PROBE 2.5` (ou `DBMS_DEBUG`
  quando a versão é desconhecida); o bloco de alvo tem kicker `ALVO`, nome
  `OWNER.NAME[.SUB]`, meta `PACKAGE · stop N · frame N` e um status com dot
  (executando pulsa; suspenso usa anel ametista). O segmented control
  Variáveis | Pilha mostra contadores reais; valores em mono, com dot de estado
  (verde ok, anel muted para NULL, danger para erro, tracejado warn para não
  suportado). Parâmetros e locais usam linhas de duas linhas com **scope rail**
  (ametista para parâmetro, muted para local), tipo + chip de direção embaixo e
  valor alinhado à direita; watches usam o mesmo padrão com remoção no hover.
  Breakpoints têm dot danger e meta (`ativo`, `aguardando stop`, `linha sem
  instrução`, `não confirmado`). A Pilha é um **spine vertical** com um dot por
  frame (raiz muted, atual âmbar). Empty states são composições com ícone e
  instrução (F9, Ctrl+B), não texto solto; Parâmetros/Locais/Retorno só aparecem
  com a sessão suspensa/encerrada/em erro — antes disso o banner de idle/estado
  ocupa o espaço. O diálogo de Start não repete a escolha do subprograma quando
  o alvo já foi inferido (breakpoint, cursor ou seleção da sidebar): abre no
  alvo e mostra só parâmetros, overload e retorno; o seletor aparece apenas
  quando ainda não há entrada. Nenhuma cor nova: âmbar é identidade do modo
  debug, ametista é interação e danger marca breakpoints.
- **Robustez do debug (PRD-006):** toolbar com “Parar em erro…” (painel inline
  com ORA, lista de chips e remover todos; add/remove desabilitados fora da
  suspensão e o menu desabilitado com Probe < 2.4) e “Ignorar código externo”
  como toggle persistido. Stop em OER usa banner vermelho no painel com
  “Continuar” e “Remover este breakpoint”.
  Linha sem instrução (flag `OCTOBASE_DEBUG_LINE_MAP=1`) usa glifo tracejado, nunca o
  ponto vermelho cheio. Teto de 3 vira aviso acionável com botões para focar as
  abas ativas; queda de comunicação encerra a aba, sem “executando…” eterno.
- **SQL Window (digitação):** palavra reservada de SQL/PL/SQL fecha em MAIÚSCULAS quando o
  usuário a encerra — espaço, Enter, vírgula, parêntese, operador. Só a palavra recém
  digitada muda: é tecla a tecla, não um formatador. Ficam como digitados: strings,
  comentários, nomes entre aspas (`"Select"`), binds (`:p_id`), substituição (`&x`),
  scripts (`@x`) e nomes qualificados (`emp.select`). Funções embutidas (`nvl`, `to_char`)
  não entram no vocabulário — não são reservadas.
- **Árvores (Conexões / Explorer):** linha-cabeçalho colapsável (chevron 12px que gira 90°,
  nome mono uppercase, contador em cápsula) + corpo indentado com filete vertical de 1px.
  No Explorer o filete e a cápsula herdam a cor do tipo; no painel Conexões, a cor da
  conexão aparece na cápsula do nó e nas abas de sessão (dot/filete/tint da linha ativa).
  Colapso imediato na UI e por aba (o estado de
  tipos/pastas acompanha a sessão, não vai para `localStorage`). **Abas de sessão na árvore:**
  cada conexão salva com sessões abertas exibe um chevron e lista as abas como filhos
  verticais (mesmo filete de 1px das pastas); clique ativa a aba, `×` fecha e arrastar
  reordena dentro da conexão com linha de inserção de 2px. O colapso é de UI (não persiste) e
  abrir uma nova aba reexpande a conexão. **Objeto INVALID:** o nome
  do objeto vai em `--danger` — em qualquer estado da linha, inclusive hover e seleção —
  junto da cápsula `invalid` (`chip--danger`) que traz o texto; no `title` entra
  "· INVALID". A cor nunca é o único indicador de estado. **Status de job (categoria
  Jobs):** um glifo de 12px no fim da linha — check `--ok` (habilitado/agendado),
  X `--danger` (desabilitado) e play `--warn` (em execução) — com o estado completo
  no `title`/`aria-label`; forma + cor, sem cápsula textual por linha (mesma receita
  do glifo de tipo do grid).
- **Grid de dados:** header sticky com blur, labels uppercase 10.5px; hairline por linha;
  coluna `#` de números de linha em mono muted; colunas numéricas alinhadas à direita em
  mono tabular; `NULL` em itálico muted com fundo próprio (`--null-bg`). Hover de linha =
  `accent-soft`. Acessibilidade: grid com papéis ARIA de grid/cabeçalho/célula e
  `aria-activedescendant` no cursor de célula. Teclado: setas/Home/End movem o cursor de célula (anel `--accent`),
  Enter/F2 inicia edição/LOB e PageUp/PageDown rolam a página.
- **Cabeçalho do grid (ordenação/tipo/PK-FK):** clicar ordena asc → desc → ordem original
  (`aria-sort` + caret de 11px no accent; o botão cobre a célula inteira). O tipo vem do
  `metaData` do driver e vira um glifo de 12px (T texto, `#` número, calendário data/hora,
  toggle booleano, `{}` JSON, chip binário), com o rótulo completo no `title` —
  `NUMBER(10,2)`, `VARCHAR2(50)`. PK = cápsula dourada `PK`; FK = cápsula ametista `FK`
  (tint + borda do accent), com o mesmo tamanho e peso visual da PK.
  As flags saem do dicionário (`all_constraints`/`all_cons_columns`, uma consulta em lote
  por execução) a partir das tabelas do FROM/JOIN; alias/expressão e comma-join ficam sem
  cápsula. Ordenação client-side, NULL por último no asc e primeiro no desc (como no Oracle).
- **Loaders:** barra de atividade (`transform: translateX`, 1.5px, gradiente ametista) no topo
  do painel + **skeleton shimmer** com as dimensões exatas do conteúdo. Zero spinners.
- **Estados vazios:** composição ilustrada (arte SVG de 2 tons) + passos em mono. Assimétricos,
  alinhados à esquerda — nunca um bloco centralizado genérico.
- **Estados de erro:** faixa `notice--danger` inline no painel + texto na status bar.
- **Status bar:** 30px, vidro, hairline superior. Dot de estado com pulso perpétuo apenas
  quando conectado. Chips mono à direita (sessão, modo Thin).

### Diagram Window — Modelo (DER)

**Rótulo de UI:** **Modelo**; o tipo técnico continua “Diagram Window (DER)”.

**Canvas e cards.** SVG próprio sobre `--bg-veil`, com grid de pontos de 24px em `--grid-line`,
borda `--border-soft` e raio `--r-card`; pan/zoom acontece dentro do canvas, sem scroll
horizontal. Cards têm 236px fixos, raio `var(--r-card)`, fill `--surface-solid`, header de 30px
em `--surface-head` (nome em Geist Mono 12px/600) e linhas de coluna de 18px com padding vertical
de 6px. Nome da tabela em `--text-primary`, coluna em `--text-secondary` 11px, tipo em
`--text-muted` 10px, `*` para NOT NULL. A linha `+N colunas` ocupa uma linha de 18px (um `ROW_H`
a mais na altura do card) e é a única forma de expandir um card truncado; o card expandido
recolhe pelo controle de 30px no header, e a linha `+N` volta ao recolher.

**Chaves e relações.** PK usa cápsula textual em `--warn` (tint `--warn-soft` 8%, borda 28%);
FK usa `--accent`/`--accent-soft`; PK+FK aparecem como `PK FK` nessa ordem — texto, nunca só cor.
Arestas são “um para muitos” em `--accent-line`, 1.25px com
`vector-effect: non-scaling-stroke`: pé de galinha no filho, tick perpendicular no pai, laço à
direita para auto-FK e lanes determinísticas para FKs paralelas. Hover/seleção sobem para
`--accent-strong`; FK desabilitada usa tracejado `4 3` em `--text-muted` e tooltip com
constraint, colunas e `desabilitada`. A faixa invisível de 10px facilita o hover, e as arestas
ficam `aria-hidden`.

**LOD, zoom e legenda.** Com `k < 0.55` o card mantém a altura total, mas só o header e o bloco
vazio são desenhados (linhas não entram no DOM); abaixo de `0.25` o nome pode ser omitido se o
card renderizar menos de ~60px, deixando o `title` acessível. A zoom bar fica no canto inferior
direito em `--surface-solid`/`--shadow-pop`: alvos de 30×30 para `−`, `100%`, `+` e `Ajustar`;
com o canvas focado, `+`/`-` mudam o zoom, `0` ajusta, setas fazem pan e `Esc` limpa. A legenda
mora na sidebar (PK, FK, `*`, relação interna, relação desabilitada), não no canvas; tabelas sem
relações vão para a seção final. Nenhum loop perpétuo: entrada de cards e arestas é finita;
`prefers-reduced-motion` desliga cascata, fade e transição de pan/zoom.

**Estados.** Primeira carga: 3 skeletons com header de 30px e linhas de 7px, dimensões exatas,
shimmer existente e nenhum spinner. Refresh: dados antigos + `busyline` no topo. Vazio:
`Nenhuma tabela em SCOTT` com a explicação de escopo e `Atualizar`. Erro total: `notice--danger`
inline com `Falha ao ler o dicionário de SCOTT`, mensagem e `Tentar novamente`. Erro parcial:
`notice--warn` com o que faltou, mantendo o diagrama possível. Sessão encerrada: banner
`session-killed` e Atualizar desabilitado. Desatualizado: chip `desatualizado` (`chip--warn`) no
header, sem recarga automática — o usuário aperta Atualizar.

**Acessibilidade.** O índice de tabelas da sidebar é o caminho completo de teclado: lista todas
as tabelas (até 200 no DOM; o filtro client-side alcança as demais), `Enter`/clique seleciona e
centraliza no canvas com zoom mínimo 0.7, e o card entra no DOM focável. O bloco “Selecionada”
descreve as relações de entrada/saída em texto (constraint, colunas, sentido, desabilitada) —
essa é a descrição acessível das arestas, que são `aria-hidden`. O canvas é `role="region"` com
`aria-label` do schema; cards são `role="group"` focáveis com `aria-label` e `aria-current`; a
linha `+N` é um `role="button"` filho. Foco visível usa `--focus-ring`; o culling remove cards
fora da viewport do DOM (e do Tab), e um texto `sr-only` aponta para o índice.

**Tema e proibições.** Só tokens do tema: sem cor crua/hexadecimal no componente, sem Inter,
serif, emoji ou glow. PK/FK e estados nunca dependem só de cor; o tema ativo (`data-theme` +
`data-theme-variant`) reflete no SVG sem recarregar. Tipografia Geist para UI e Geist Mono para
identificadores, tipos e números.

### Modelo de joins de views

**Onde vive.** Aba **Modelo** do painel de detalhe de uma `VIEW` e popup de uma view referenciada.
Reutiliza o mesmo SVG/interação do DER; não é o DER de FKs.

**Cards.** Compactos, sem colunas: badge de ordem no header, nome/alias (`label`) em Geist Mono,
chip curto do tipo (`TABLE`, `VIEW`, `MV`, `SYN`, `CTE`, `SUB`, `FN`, `DER`) e, só para view
navegável, um ícone de link. O card não usa `comment` nem o controle `+N colunas`. Duplo clique ou
o ícone abrem o popup; o ícone é um `role="button"` focável separado da seleção do card.

**Arestas.** Uma aresta por par/join, com o tipo e a condição como texto (`INNER JOIN · …`,
`LEFT JOIN · …`, `USING (ID)`, `NATURAL JOIN`, `CROSS JOIN`, `WHERE · …`). Cores/estilos usam
tokens e cada tipo tem padrão de traço próprio — cor nunca é o único indicador: INNER
`--accent-line` sólida; LEFT `--conn-ambar` tracejada longa; RIGHT `--conn-esmeralda` tracejada
curta; FULL `--conn-rosa` dupla; CROSS `--conn-vermelho` pontilhada curta; WHERE `--text-muted`
pontilhada espaçada; NATURAL/USING `--conn-cyan` intercaladas. O tooltip mostra tipo, condição
completa e `(+)` quando houver. A legenda fica no header do painel, não no canvas; os tipos
NATURAL/USING também aparecem nela. Para leitores de tela, uma lista `sr-only` no canvas
descreve cada relação (origem → destino + tipo/condição).

**Re-layout, arrasto e seleção.** O header traz `Layout: Hierárquico | Grade | Círculo` e
**Reorganizar** (cicla para o próximo layout). Arraste um card para organizá-lo livremente; as
arestas seguem a posição e o fit só roda ao trocar o layout. As posições livres são mantidas por
view na memória do renderer (sobrevivem à troca de abas e ao popup) e o chip `livre` sinaliza o
modo; trocar o layout/Reorganizar limpa as posições e refaz o fit. Clicar num card seleciona e
destaca **as arestas incidentes** em
`--accent-strong` (2.4px), com rótulo em `--text-primary` e fundo `--accent-line`; as demais
arestas ficam com opacidade 0.2 e os cards não conectados atenuados. Clicar no vazio limpa.
A aresta selecionada mostra o rótulo mesmo em zoom baixo.

**LOD.** `k < 0.55` mostra só o tipo do join; `k < 0.35` esconde o rótulo da aresta. Cards de join
não têm linhas de coluna, então o LOD de colunas do DER não se aplica. O culling é o mesmo.

**Estados.** Skeleton de 3 cards; vazio “Nenhum join nesta view”; fallback com chip `parcial` e
`notice--warn`; erro de leitura com `notice--danger` e **Tentar novamente** no popup; truncado com
chip `truncado`. O popup tem breadcrumb, **Voltar** quando há pilha e fecha com Esc/foco devolvido.

**Acessibilidade.** `role="region"` com `aria-label` “Diagrama de joins da view OWNER.NAME”; cards
`role="group"` com tipo/alias/links; arestas `aria-hidden`; a legenda e o resumo do header são a
descrição textual. Todas as cores vêm de tokens do tema.

### Modelo de chamadas PL/SQL

**Onde vive.** Aba **Modelo** de um `PACKAGE` (depois de Cabeçalho/Corpo) e aba **Modelo** ao lado
de **Fonte** para `PROCEDURE`/`FUNCTION` standalone. Reutiliza o SVG/interação do DER e do Modelo
de joins, na variante `call`; não é o DER de FKs.

**Cards.** Nome qualificado em Geist Mono (`PKG.MEMBER`, `OWNER.PKG.MEMBER` ou `OWNER.ROUTINE`),
chip curto do tipo (`PKG`, `PROC`, `FN`, `ROT`, `EXT`, `?`), parâmetros (`IN/OUT/IN OUT` + tipo)
como linhas de coluna e a linha `RETURN` em functions. Membro privado usa moldura tracejada e o
tipo nunca depende só de cor. Nós ainda não expandidos mostram um `+` focável no header; durante
a busca o glifo vira `…` e o card ganha `data-expanding`.

**Arestas.** `CALLS` em `--conn-ambar` sólida e `DECLARES` em `--conn-cyan` tracejada, com rótulo
`calls`/`declares` e legenda no header. A direção é explícita: seta preenchida no destino e um
pequeno ponto na origem (ambos acompanham a cor da aresta e o destaque). A seleção destaca as
arestas incidentes em `--accent-strong` (2.4px) e atenua as demais; o comportamento é o mesmo do
Modelo de joins.

**Expansão.** O primeiro nível vem completo: package + membros + chamadas diretas de cada membro,
ou a rotina standalone + chamadas diretas. Clicar num card expansível busca **um** nível daquele
alvo e mescla nós/arestas sem duplicar; clicar de novo só seleciona. Expansão de **membro** é
focada no call stack: entram o package colapsado, o membro alvo e as chamadas diretas dele;
membros irmãos só aparecem se forem chamados. Expansão de **package** (clique no nó do package)
continua mostrando todos os membros. Não há recursão automática.
O cache em memória é por aba/objeto (5 min) e **Atualizar** descarta o cache e refaz a raiz.
Falha de expansão não apaga o grafo: vira `notice--warn` com a mensagem.

**Lacunas.** Sinônimos/DB links de packages não são resolvidos; chamadas feitas por sinônimo ficam
fora do grafo. Nós externos/irresolvidos não são emitidos para não transformar variáveis ou
constantes em falsos nós; falha de expansão vira notice.

**Layout, LOD e acessibilidade.** `Layout: Hierárquico | Grade | Círculo` + **Reorganizar**,
arrasto livre com posições em memória por objeto e chip `livre`, iguais ao Modelo de joins. No
hierárquico, o chamador fica acima do chamado; uma expansão reenquadra o grafo para os nós novos
aparecerem, exceto quando há posições livres/arrasto. O
`role="region"` usa “Diagrama de chamadas de OWNER.NAME”; cards são `role="group"` focáveis com
tipo/visibilidade/contagem de chamadas; arestas são `aria-hidden` e a legenda/resumo do header
funcionam como descrição textual. Skeleton, vazio “Nenhuma chamada encontrada” e estado de erro
com **Tentar novamente** completam os estados.

### Preferências — Aparência

**Shell.** Modal `Preferências` (até 880px) com trilha de categorias de 188px e conteúdo
com rolagem própria — o mesmo shell recebe Formatos de dados e, depois, Editor, Fontes e
Conexões: um formulário com páginas. Rodapé com
**Cancelar / Aplicar / OK** e dica mono "Prévia
ao vivo · salvo neste computador". Engrenagem na topbar ao lado do sol/lua; `Ctrl+,` abre e
fecha. Fechar sem OK (Cancelar, Esc, overlay ou o próprio atalho) **reverte** a prévia.

**Modo e paletas.** O modo é `Claro | Sistema | Escuro` (segmented control de 30px); Sistema
segue `prefers-color-scheme` e reage ao vivo. Cada modo tem paleta independente, com prévia
em miniatura fiel (canvas, trilha, vidro e três linhas de sintaxe) e chip **em uso** na paleta
resolvida. O tema atual permanece como **Default** dos dois modos, sem nenhuma alteração de
valor. As alternativas são adições do OctoBase. Cada modo tem **15 paletas**: as 4 variantes
originais + temas escuros e claros escolhidos entre os mais instalados do VS Code Marketplace.
Temas pagos/incompatíveis (Monokai Pro,
Bluloco) foram substituídos por equivalentes livres; a lista e as licenças estão em
`THIRD_PARTY_NOTICES.md`. A busca "Filtrar temas…" filtra os dois grids por nome, accent e
origem.

| Modo | Paletas |
| --- | --- |
| Escuro | Default (Ametista), Dracula, Catppuccin Mocha, Tokyo Night, Gruvbox Dark, One Dark Pro, GitHub Dark, Night Owl, Material Darker, Ayu Dark, Monokai, Winter Is Coming Dark, One Monokai, Palenight, Nord |
| Claro | Default (Ametista), Dracula Alucard, Catppuccin Latte, Tokyo Night Day, Gruvbox Light, GitHub Light, Material Lighter, Ayu Light, Winter Is Coming Light, Light Owl, Atom One Light, Noctis Lux, Min Light, Solarized Light, Quiet Light |

Cada paleta define canvas/veil, vidro, superfícies, hairlines, texto, accent, semânticos,
cores de conexão, sombras, aurora e scrollbar. A estrutura (raios, tipografia, movimento,
blur) é compartilhada; a variante sobrescreve **apenas cor**. `--text-muted` mantém
contraste ≥ 4.5:1 sobre o canvas em todas as paletas; accent sempre com `--accent-contrast`
próprio. Monaco recebe um tema por paleta (`octobase-<scheme>-<palette>`) com fundo
transparente. Botão sol/lua continua sendo atalho rápido: fixa o modo explícito oposto ao
resolvido (sair de Sistema é intencional).

**Calibração (taste-design).** O destaque da linha atual e a seleção do editor derivam do
accent da paleta em **6%** e **25% de alfa** (`#RRGGBBAA`, nunca uma cor fixa) — por isso o
realce acompanha a paleta em vez de virar um bloco verde. As 20 paletas do VS Code são
sementes em `src/theme/vscodePalettes.ts`; `paletteBuilder.ts` deriva o restante, gera o CSS
(`palette-variants.css`) e **calibra contraste automaticamente**: texto, `ok`, `warn` e
`danger` são clareados (escuro) ou escurecidos (claro) até ≥ 4.5:1 sobre canvas, vidro,
cabeçalhos e tints (`accent-soft`/`*-soft`, inclusive sobre glass); comentários vão a ~4:1.
Os highlights do Monaco (linha, seleção, find, bracket, suggest) reduzem o alfa do accent até
o texto continuar ≥ 4.5:1; o find ganha borda em `accent-strong` para visibilidade. O accent de preenchimento do Tokyo Night Day é o azul
profundo `#1759bd` (AA com texto branco); o azul `#2e7de9` continua na sintaxe e nas cores
de conexão. Rodapé e textos pequenos da Aparência usam `--text-secondary`; o `--text-muted` do Default
escuro foi ajustado para ≥ 4.5:1 também nas superfícies compostas (cabeçalho de painel e
vidro), mantendo a hierarquia visual.

### Preferências — Formatos de dados

**Página.** Segundo item do rail, com ícone de data. Três seções: **Localidade** no topo,
**Data e hora** (DATE, TIMESTAMP, TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH LOCAL TIME ZONE)
e **Números** (NUMBER). O combo de Localidade reutiliza o `Combobox` em modo somente-seleção
(input somente leitura, lista em portal com os tokens do app, chevron SVG e `aria-*`), nunca
um `<select>` nativo — o popup nativo não segue os temas escuros. Ele oferece o catálogo
curado de 12 localidades (`pt-BR` Brasil, `en-US`, `en-GB`, `es-ES`, `es-MX`, `fr-FR`,
`de-DE`, `it-IT`, `pt-PT`, `ja-JP`, `zh-CN`, `ru-RU`); ao escolher, preenche as cinco
máscaras com os padrões da localidade e elas continuam editáveis. As máscaras ficam em lista
de linhas com rótulo mono, descrição curta, input mono com a máscara e prévia à direita; a
prévia usa 11px mono, segue a localidade selecionada e quebra em duas linhas quando a
máscara inclui `TZR`. Quando uma máscara diverge do preset, o input do combo exibe
`Personalizado` e uma nota curta (associada via `aria-describedby`) informa qual
localidade-base segue valendo para nomes e separadores; escolher uma localidade reaplica o
preset. Erro de validação vira hairline `--danger` + `--danger-soft`, texto inline e
`aria-invalid`; Aplicar/OK ficam desabilitados até corrigir.

**Escopo.** A máscara é só de apresentação/exportação: o valor bruto continua no `title`, na
ordenação e no SQL; `null` permanece `NULL`. A localidade define nomes de mês/dia, caixa e
separadores decimal/milhar via `Intl` cacheado; ela vale para as máscaras, a prévia, a
exportação e o fallback de data do grid. DATE mostra hora por padrão (`DD-MON-RR HH24:MI:SS`)
para não regredir o grid; os presets localizados usam data/hora da localidade, `X` antes de
`FF6` (fração antes do meridiano), `TZR` no fuso e `G`/`D` no NUMBER
(`FM999G999G999G999G990D00`). A formatação de NUMBER observa a precisão do campo:
`NUMBER(p,s)` usa `s` casas decimais; `NUMBER` sem precisão (e `FLOAT`/`BINARY_*`) usa as
casas do valor, sem preencher zeros (`1` → `1`, não `1,00`); máscara sem parte decimal
permanece inteira. A máscara define agrupamento, sinais, limites e a presença do separador
decimal; a prévia da página usa as casas da própria máscara. NUMBER começa em `TM9` (nativo)
nos defaults canônicos. "Restaurar padrões do Oracle" repõe as máscaras canônicas com
`locale: 'pt-BR'`. Não existe formato de moeda separado (o Oracle não separa currency de
NUMBER). A gramática e as limitações (FF em ms, TZR local) estão em `docs/GUIDELINES.md`.

### Conexões ativas — instrumentation ledger

**Intenção.** O modal não é uma tabela genérica de administração: é um **livro de
instrumentação**. A leitura vem antes da ação — identidade da conexão, pulso de
atualização e contadores reais no topo; a ação destrutiva fica no fim de cada linha e
nunca compete com o dado.

**Rail.** Cabeçalho em duas zonas separadas por espaço, não por card: à esquerda, pulso
`AO VIVO` (5px, `--ok`, animação `pulse`), nome da conexão e chip do privilégio com a
coroa; à direita, um bloco de quatro contadores com hairline única — `SESSÕES`,
`BLOQUEADAS`, `POSSÍVEIS`, `OCTOBASE` — números em `Geist Mono`, tabulares, rótulos
em 8.5px caixa alta. Contagens são reais e refletem os filtros; nunca há métrica
inventada.

**Tabela.** A densidade é alta, mas a hierarquia é explícita:
- `SID` em mono com `serial#` em sub-linha; programa/evento em mono 10.5px; usuário em
  sans 12.5px. Números sempre tabulares.
- Primeira coluna carrega um **spine de 3px** com a situação: danger (bloqueada), warn
  (possível trava/encerrando), ok (ativa), transparente (inativa). A **sessão atual**
  (a conexão da aba ativa) troca o spine, o fundo e o hover para o verde semântico
  `--ok` (10%/14%) — sem badge textual. A cor nunca é o único indicador: o pill de
  situação tem ponto e rótulo, `aria-current` e um texto sr-only "Sessão atual"
  preservam a leitura.
- Sem cards internos, zebra ou sombra: apenas hairline entre linhas e `accent-soft` no
  hover; a linha atual mantém o verde.
- Ação de Kill é um ícone de power em danger, alinhado à direita, com tooltip e
  `aria-label`; a sessão atual fica desabilitada.
- Estados: skeleton shimmer com a malha exata da tabela no primeiro load; vazio
  composto com ícone de pessoas, título e instrução; erro em `notice--danger`.

**Confirmação.** Popup Sim/Não em portal (não banner inline): título curto, ícone de
alerta, cartão do alvo com SID/serial + usuário + programa, consequência em uma linha e
aviso extra quando a sessão pertence a outra aba do OctoBase. Botões `Não` (ghost) e
`Sim, matar` (danger). Escape/overlay fecham **apenas** o popup do topo.

**Aba encerrada.** A aba da sessão morta continua existindo para preservar o buffer:
ganha filete danger, rótulo `encerrada` com ícone e tooltip "Conexão encerrada pelo
servidor"; ao ativá-la, uma faixa `session-killed` explica a consequência e Executar/
Sessões/Commit/Rollback/Compilar ficam desabilitados. A aba pode ser fechada normalmente.

### Objetos inválidos — ledger de schema

**Intenção.** Mesma família do ledger de Conexões ativas, sem auto-refresh: é um
diagnóstico pontual do schema do usuário, não um monitor ao vivo. A leitura vem antes
da ação — identidade e contadores reais no topo; o erro de compilação é o segundo
assunto de cada linha.

**Rail.** Sem cards: à esquerda, nome da conexão, chip do schema (`USER_OBJECTS`) e,
quando houver, chip do privilégio com coroa; à direita, um bloco de três contadores
com hairline única — `INVÁLIDOS`, `COMPILÁVEIS`, `NÃO COMPILÁVEIS` — números em
`Geist Mono` tabulares e rótulos em 8.5px caixa alta. Contagens vêm da lista real;
nada é inventado.

**Linhas.** Hairline no lugar de cards, com duas faixas por objeto:
- Primeira faixa: ícone do tipo com a cor curada do catálogo do Explorer (o mesmo
  ícone da árvore), nome em mono 12.5px (botão que abre o objeto), chip com o tipo
  exato (`PACKAGE BODY` não é confundido com `PACKAGE`), `última compilação` com a
  data/hora em mono e `por OSUSER` (ou `por —` com tooltip quando a auditoria DDL
  não está legível — best-effort); ação
  `Compilar` discreta à direita (desabilitada para tipos sem `ALTER ... COMPILE`).
- Segunda faixa: primeiro erro de `USER_ERRORS` em `--danger` (linha + texto,
  truncado em 2 linhas com tooltip completo); quando o dicionário não registra erro
  (views, sinônimos), aviso neutro em `--text-muted` — nunca um erro inventado.
- Estados: skeleton shimmer com a malha de duas faixas; vazio composto com check em
  `--ok`; erro em `notice--danger`; notice `notice--ok` com o resumo real do
  "Compilar todos".

**Rodapé.** Meta `N inválido(s) · atualizado HH:MM:SS` + `Atualizar` (ghost) e
`Compilar todos` (accent, o único) + `Fechar` ghost. Sem auto-refresh.

## 5. Layout Principles

- Shell de app: `height: 100dvh` (nunca `100vh` cru), grid em 3 linhas
  `[topbar auto] [corpo 1fr] [statusbar auto]`.
- Corpo: `grid-template-columns: 320px minmax(0, 1fr)`; workspace com duas linhas
  `minmax(240px, 38%)` (editor) e `1fr` (dados). A sidebar espelha as mesmas duas linhas:
  o card **Conexões** tem a altura da SQL Window e o **Explorer** a altura da aba de
  resultados. As alturas são amarradas, então quem rola é o corpo de cada painel
  (Conexões rola internamente quando há muitas conexões ou abas), nunca a coluna inteira.
  As abas de sessão são filhos verticais dentro da árvore de **Conexões** — não ocupam linha
  própria nem deslocam workspace/sidebar ao abrir ou fechar abas. Gap constante de 12px;
  padding 12px.
- Zero sobreposição: cada elemento tem sua zona espacial. Nada de posicionamento absoluto
  empilhado sobre conteúdo (só decoração `aria-hidden` e a barra de atividade).
- Tudo que rola tem `min-height: 0` explícito — sem `calc()` percentual, só CSS Grid.
- Listas longas (objetos, linhas) são **limitadas e honestas**: exibem "mostrando N de M".
- **Responsivo:** ≥1081px → sidebar fixa de 320px (shell `320px + workspace`); painéis
  laterais precisam funcionar nessa largura — no painel Conexões o estado vazio empilha sem
  arte e as ações vão em largura total (CONNECTIONS.md §10, correção 4). < 1080px → sidebar
  empilhada acima do workspace; < 760px → colunas colapsam para 1, toolbar com scroll
  horizontal, output vira 1 coluna. Alvos de toque mínimos de 44px no mobile. Sem overflow
  horizontal nunca.

## 6. Motion & Interaction

- **Easing:** aproximações de mola em cubic-bezier — `cubic-bezier(0.22, 1, 0.36, 1)`
  (entradas, `--ease-spring`) e `cubic-bezier(0.4, 0, 0.2, 1)` (micro-interações).
  Nada de `linear` exceto o shimmer.
- **Durações:** 130ms (interações), 220ms (painéis/hover), 460ms (entradas).
- **Cascata:** entradas com `animation-delay: calc(var(--i) * 26ms)` — listas nunca montam de
  uma vez. Stagger máximo ~16 itens.
- **Micro-loops perpétuos:** névoa de fundo `96s` (drift lento), dot de conexão `2.6s`
  (pulso), shimmer `1.4s` e a sombra de transação pendente `2.6s` — esta última só existe
  enquanto há DML sem commit. Nada mais pulsa.
- **Performance:** anima só `transform` e `opacity`. Filtros pesados (blur) ficam em
  pseudo-elementos fixos e na camada `.panel::after`, nunca no próprio `.panel`.
- **Widgets fixos do Monaco:** sugestões/hover usam `position: fixed`; por isso o `.panel`
  **e o `.dialog`** não têm `transform` retido (animação com `fill-mode: backwards`) nem
  `backdrop-filter` direto. Sem containing block, o widget fica ancorado ao cursor. Menus/
  popovers da aplicação continuam em **portal no `body`** — render `.popmenu` com
  `createPortal(…, document.body)`.
- **`prefers-reduced-motion: reduce`:** desliga drift, pulso e entradas; a névoa é removida.

## 7. Anti-Patterns (Banned)

- Sem emojis em nenhum lugar da UI.
- Sem fonte `Inter`; sem serif em UI.
- Sem `#000000` puro.
- Sem glow neon / gradiente em texto ou botão; `box-shadow` colorida difusa só na sombra de
  transação pendente (§4), no accent do próprio botão.
- Sem accent supersaturado; sem segunda cor de destaque além da ametista.
- Sem elementos sobrepostos, sem conteúdo absoluto sobre texto.
- Sem layout de 3 cards iguais, sem hero centralizado.
- Sem métricas inventadas: número exibido ou vem do Oracle, ou foi medido de verdade
  (ms de execução), ou vira label `[métrica]`.
- Sem seções "KEY METRICS / SYSTEM PERFORMANCE" com dados fictícios.
- Sem `LABEL // ANO`; sem clichês ("Elevate", "Seamless", "Next-Gen", "Unleash").
- Sem textos de preenchimento ("Scroll to explore", setas saltitantes).
- Sem spinners circulares genéricos; sem `h-screen` (usar `100dvh`).
- Sem nomes genéricos ("John Doe", "Acme") e sem imagens quebradas.

## 8. Mapa de Implementação

| Arquivo | Responsabilidade |
| --- | --- |
| `src/styles/tokens.css` | Variáveis de cor, tipografia, raios, movimento, vidro e scrollbars; tema claro/escuro Default + blocos `[data-theme-variant]` das paletas alternativas |
| `src/styles/app.css` | Shell, painéis de vidro, botões, inputs, tabs, grid, skeletons, estados vazios |
| `src/theme/monacoTheme.ts` | Geração pura dos temas Monaco (`withAlpha` RGBA, regras de sintaxe, cores de UI) a partir de `palettes.ts`; testável em Node |
| `src/theme/monaco.ts` | Um tema Monaco por paleta (`octobase-<scheme>-<palette>`, fundo transparente = editor de vidro) gerado a partir de `palettes.ts` e a linguagem `plsql`: tokenizer SQL do Monaco + vocabulário e tipos do PL/SQL (tipos com a cor de `type`), com tokens namespaceados (`.plsql`) para as regras do tema valerem; `SOURCE_OPTIONS` = Fonte só leitura; `RESERVED_WORDS` = vocabulário que a digitação converte para maiúsculas |
| `src/editor/keywordCase.ts` | Palavras reservadas em MAIÚSCULAS no SQL Window ao encerrar a palavra: `onDidType` + posição real da inserção (o Enter leva o cursor para a linha seguinte), com guardas de string, comentário, aspas, bind e qualificação |
| `src/types/monaco-basic-sql.d.ts` | Tipos do tokenizer SQL que acompanha o `monaco-editor` (o pacote não publica `.d.ts` para `basic-languages`) |
| `src/types/monaco-editor.d.ts` | Declara `ICodeEditor.onDidType`, que o `.d.ts` do pacote (0.52) omite mas o editor em execução expõe |
| `src/theme/palettes.ts` | Catálogo de paletas (Default/Dracula/Catppuccin/Tokyo Night/Gruvbox literais + 20 paletas do VS Code construídas); valida id por scheme |
| `src/theme/paletteBuilder.ts` | Construtor puro das paletas do VS Code: calibração de contraste, prévia, Monaco e tokens CSS |
| `src/theme/vscodePalettes.ts` | Sementes dos 10 temas escuros e 10 claros (VS Code) com origem/licença |
| `src/styles/palette-variants.css` | Blocos `[data-theme-variant]` gerados por `npm run palettes:generate` (não editar à mão) |
| `src/preferences/preferences.ts` | Preferências versionadas (`version: 5`): normalização, defaults, migração do legado `querycraft.theme`/`querycraft.preferences` e de versões anteriores (v4 → v5 adiciona `dataFormats.locale: 'pt-BR'`), `load/save/watch` em `localStorage.octobase.preferences` |
| `src/services/dataFormats.ts` | Catálogo curado de localidades e máscaras Oracle por tipo (DATE/TIMESTAMP/TZ/LTZ/NUMBER): `locale` no modelo, defaults, validação, formatação de data/número com `Intl` por locale e preparação das linhas de exportação |
| `src/theme/useTheme.ts` | Hook `usePreferences`: modo (sistema/claro/escuro), paleta por modo, resolução do scheme, prévia/commit/cancel e `data-theme` + `data-theme-variant` |
| `src/settings/SettingsDialog.tsx` | Modal Preferências com trilha de categorias, página Aparência e ponte para Formatos de dados; OK/Aplicar/Cancelar |
| `src/settings/FormatsPage.tsx` | Página Formatos de dados: combo de Localidade/`Personalizado`, máscaras por tipo, prévias localizadas, erro inline e restaurar padrões |
| `src/ui/icons.tsx` | Ícones SVG 16px, stroke 1.5, `currentColor` — nenhum emoji (inclui os ícones por tipo de objeto e os glifos de tipo de dado do grid) |
| `src/ui/Combobox.tsx` | Combobox genérico (input + lista em portal, teclado e ARIA) — Tipo do Explorer e Localidade em modo somente-seleção (`selectOnly`, label/descrição externas) |
| `src/explorer/objectTypes.tsx` | Catálogo de tipos do Oracle (ícone + cor + grupo), metadados de tipo e agrupamento da árvore com teto de exibição |
| `src/explorer/nameFilter.ts` | Filtro client-side do Explorer por nome de objeto (substring, sem caixa) |
| `src/sessions/sessionCore.ts` | Core puro do modal de conexões ativas: situação (bloqueada/possível trava/encerrando), filtros, tempo formatado e identificação das sessões do próprio app (marcas nova e legada) |
| `src/sessions/ActiveSessionsDialog.tsx` | Modal "instrumentation ledger": rail ao vivo, filtros, tabela com spine/SID, skeleton, popup Sim/Não e marcação da aba morta |
| `electron/sessionBrowser.ts` | Consulta `v$session` e Kill `ALTER SYSTEM ... IMMEDIATE` com validação de alvo; devolve `CLIENT_IDENTIFIER` para marcar a aba |
| `src/invalid/invalidCore.ts` | Helpers puros do modal de objetos inválidos: data `last_ddl_time`, contadores, chave/erro da linha e resumo do "Compilar todos" |
| `src/invalid/InvalidObjectsDialog.tsx` | Modal "ledger de schema": rail de contadores, linhas em duas faixas (ícone/nome/tipo/data/por + erro), compilar individual/todos, prompt de senha e skeleton/vazio |
| `electron/invalidObjects.ts` | Consultas `USER_OBJECTS`/`USER_ERRORS`/`DBA_AUDIT_TRAIL`, merge puro e passadas de `ALTER ... COMPILE` em sessão transitória |
| `src/results/explainPlanModel.ts` | Modelo puro do plano de execução: árvore por `ID/PARENT_ID`, caminho crítico e formato de custo/cardinalidade |
| `src/results/ExplainPlanView.tsx` | Árvore visual do plano de execução: operações, predicados, caminho crítico e texto copiável |
| `electron/explainPlan.ts` | Handler `oracle:explainPlan`: `EXPLAIN PLAN` com `STATEMENT_ID` próprio, leitura da `PLAN_TABLE`, `DBMS_XPLAN` best-effort, limpeza e `txDirty` |
| `electron/connections-store.ts` | Store JSON das conexões salvas em `userData` (senhas via safeStorage/ofuscadas — nunca texto puro) |
| `src/connections/*` | Conexões salvas (CONNECTIONS.md): árvore (pastas, abas verticais de sessão, drag & drop, filtro), diálogo, pasta modal, prompt de senha, confirmações, mapa de cores |
| `src/App.tsx` | Shell do IDE: topbar, sidebar (conexões/explorer/debugger), workspace (editor, abas de resultado, grid, fonte), status bar |
| `electron/main.ts` | IPC `oracle:*` (connect, execute, objects, source, errors, compile, debug) sobre node-oracledb thick (Instant Client 19c); registry de sessões por aba |
| `electron/tx-state.ts` | Regra de pendência de transação (DML abre; DDL, COMMIT e ROLLBACK fecham) usada pela guarda de fechamento/desconexão e pelo estado do topbar |

`data-theme="dark|light"` e `data-theme-variant="<paleta>"` são aplicados no `<html>` por um
bootstrap inline em `index.html` antes do primeiro paint (evita flash), lendo
`localStorage.octobase.preferences`, validando a paleta contra a lista do modo e migrando
o legado `querycraft.theme`; fallback sem JS = escuro/default.
