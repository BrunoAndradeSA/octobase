# Abas de execução verticais: layout plano sem cápsula — design

Data: 2026-12-28
Tamanho: mudança pequena (design curto, sem builder check)

## Intenção e por quê

As abas de execução empilhadas abaixo da conexão na árvore de **Conexões** hoje
aparecem como cápsulas: cada `.session-node` tem borda + raio 7px, a aba ativa
mistura borda colorida, filete interno e tint, os estados (`TX`, alterado, debug,
encerrada) também acendem bordas e `TX`/contador da conexão usam fundo em pill.
Numa lista densa de 26px dentro da sidebar de 320px isso polui o visual. A opção
escolhida tira a cápsula: linhas planas, sem caixa, mantendo a aba ativa
inequívoca por filete lateral de 2px na cor da conexão, tint suave que some para
a direita e nome em texto primário.

## Objetivos

- Remover caixa/cápsula das linhas de sessão em repouso, hover e ativa: sem
  `border`, sem `border-radius`, sem fundo de caixa.
- Aba ativa: filete interno esquerdo de 2px na cor da conexão, tint em gradiente
  horizontal (~14% → ~2%) na cor da conexão, nome em `--text-primary` e anel do
  dot reforçado (18% → 34%).
- Hover: lavado neutro `color-mix(in srgb, var(--text-primary) 4%, transparent)`
  sem borda.
- Estados continuam sinalizados por texto/glifo, sem bordas: `TX`, `*` de
  alterado, bug de debug e `encerrada`. A linha `encerrada` fora da ativa ganha
  apenas um lavado discreto de `--danger` (sem borda/raio).
- `TX` deixa de ser pill (sem padding, raio ou `--warn-soft`): texto mono
  `--warn`, 9.5px, 700.
- Contador de abas da conexão (`.conn__tabs`) deixa de ser pill: texto mono 10px
  600 em `--text-secondary`, sem fundo/padding/raio.
- `×` continua com 22px reservados; em repouso fica mais discreto (opacidade
  0.4), pleno na aba ativa, em hover e no foco.
- Preservar altura 26px, indentação, trilho vertical de 1px, drag & drop (linha
  de inserção de 2px), foco/teclado, colapso e reordenação.

## Não-objetivos e anti-objetivos

- Não mudar o nó da conexão (`.conn`), o chevron, o modelo de abas/sessões, a
  numeração `#N`, a ordenação ou o layout da workspace.
- Não mudar conteúdo, `title`/`aria-label`, atalhos nem o comportamento de
  fechar/arrastar.
- Anti-objetivo: a aba ativa não pode depender só da cor; o filete + tint +
  texto primário + anel do dot precisam continuar distinguíveis nos temas
  claro/escuro e com conexão "Sem cor".

## Restrições

- Só tokens do tema (`src/styles/tokens.css`, `docs/DESIGN.md` §2); nada de cor
  crua. Tint/gradiente com `color-mix` (já usado no `app.css`) para funcionar em
  todos os temas.
- O filete de 2px fica no próprio `.session-node` via
  `box-shadow: inset 2px 0 0 ...` — não ocupa largura nem desloca drag/drop.
- Sidebar de 320px: manter ellipsis/`min-width: 0` existentes.
- Atualizar `docs/DESIGN.md` (§4 abas de execução/sessão), `docs/CONNECTIONS.md`
  (§4 abas verticais na árvore) e registrar a decisão em `docs/GUIDELINES.md`.
- Mudança visual sem mudança de comportamento: sem teste unitário novo
  obrigatório; manter `npm test`, `npm run lint`, `npm run typecheck` e
  `npm run build` verdes.

## Abordagens consideradas

1. **Filete lateral + tint suave, linha plana — escolhida (opção A).** Remove
   toda a caixa e mantém seleção forte com filete de 2px + tint + nome primário;
   segue a linguagem de árvore do painel e funciona em todos os temas.
2. **Só trilho vertical + tipografia, zero fundo — descartada.** Mais silenciosa,
   mas fica sutil demais ao rolar muitas abas ou com cor "Sem cor"; depende só de
   peso/contraste.
3. **Duas linhas sem cápsula — descartada.** Desafoga a largura e organiza
   metadados, porém quase dobra a altura por aba e quebra o ritmo de 26px da
   árvore.

## Decisões de implementação

Tudo em CSS (`src/styles/app.css`, bloco "Abas de sessão verticais"); as classes
e estados já existem em `SessionTabBar.tsx`/`ConnectionTree.tsx`.

- `.session-node`: remover `border`, `border-radius` e `background`; transição só
  de `background-color`.
- `.session-node:hover`: lavado neutro de 4% de `--text-primary`, sem borda.
- `.session-node.is-active`: gradiente horizontal de 14% → 2% da
  `--conn-color` (fallback `--accent`) + `inset 2px 0 0` na cor da conexão; nome
  em `--text-primary`.
- `.session-node.is-active .session-node__dot`: anel de 2px a 34% da cor da
  conexão (repouso permanece 18%).
- `.session-node.is-tx/.is-dirty/.is-debug` fora da ativa: remover as regras de
  borda; os glifos/textos já indicam o estado.
- `.session-node.is-server-killed:not(.is-active)`: trocar borda+fundo por lavado
  plano de 7% de `--danger`.
- `.session-node__tx`: sem padding/raio/fundo; mono 9.5px 700 `--warn`.
- `.conn__tabs`: sem `min-width`/padding/raio/fundo; mono 10px 600
  `--text-secondary`.
- `.session-node__close`: opacidade 0.4 em repouso; 1 na ativa, hover e foco
  (demais regras mantidas).
- `.session-node.has-drop-before/after` e o trilho `.conn-sessions::before`
  ficam como estão.

## O que fica para o builder

- Aplicar o CSS e conferir os estados: ativa, hover, `TX`, alterado, debug,
  encerrada, arrastando/drop, foco por teclado; conferir também tema claro e
  conexão "Sem cor".
- Atualizar `docs/DESIGN.md`, `docs/CONNECTIONS.md` e adicionar a entrada de
  2026-12-28 em `docs/GUIDELINES.md` (motivo: cápsula poluía a lista; removidas
  as bordas de estado, agora sinalizadas por texto/glifo).
- Rodar `npm test`, `npm run lint`, `npm run typecheck` e `npm run build`.
