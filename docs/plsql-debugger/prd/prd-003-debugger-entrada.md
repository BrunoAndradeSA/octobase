# PRD-003 — Entrada no debug: botão no Explorer, modo debug e breakpoints

Data: 2026-11-03 · Status: **concluído em 2026-11-08; janela/IPC reais no PRD-007
(ressalvas visuais no ledger)** · Depende de: PRD-002 · Tamanho: M

## Objetivo

Tornar o debug **alcançável a partir do fluxo existente do Explorer** (à semelhança de
"Editar") e transformar o Program Window num **Program Window em modo debug**: booleans,
gutter de breakpoints, banner e badge na aba — sem executar nada ainda (a execução começa
no PRD-004).

## Contexto

- Spec §5 (UX), §8 (Decisão 3 = P6; Decisões 5/6/8/11/14 = remoção do MVP,
  breakpoints efêmeros, sidebar, background e seletor/P10; P4 está em §5.9/§6.3 e
  no FR-4 abaixo).
- PRD-002 entrega `debug:*`; aqui usamos apenas o buffer local de breakpoints e
  `debug:params` (para alimentar o seletor de subprograma) — `debug:start` ainda não.
- **Atalhos (P1).** Os comandos de debug entram no despacho central: `F9`
  Start/Continue, `F10` Step Over, `F11` Step Into, `Shift+F11` Step Out,
  `Shift+F5` Stop; `Ctrl+B` alterna breakpoint. A ligação de cada comando à ação e a
  troca de Commit/Rollback para `Ctrl+Shift+F10`/`Ctrl+Shift+F11` são concluídas no
  PRD-004 (que também atualiza o texto da status bar).
- Pontos reais no código: botão Editar (`panel__head-side`, `sourceEditTarget`,
  `src/App.tsx`), popmenu de objeto (`objMenu`), `createSourceTab`/`openSourceEditor`
  (dedupe), `ProgramWindow`/`ProgramEditor`, `SessionTabBar`, `makeSessionTab`,
  `src/theme/monaco.ts` (`EDITOR_OPTIONS`), `src/styles/app.css`.
- **Remoção do MVP** (Decisão 5 do grilling): painel "Debugger" da sidebar +
  `dbgInit`/`dbgBreak` + estados/handlers + canais órfãos.

## Escopo

**Faz**

- **Botão Debug** no header do detalhe do objeto (ao lado de Editar) **somente para**
  `PROCEDURE`, `FUNCTION`, `PACKAGE` — mesmo critério do `sourceEditTarget`;
  `PACKAGE BODY` selecionado via Explorer unifica em PACKAGE (regra §7.5 já vigente).
- Mesmo botão como item do **popmenu** de objeto (ícone `IconBug`, ordem: Editar,
  Debug, Compilar, Dropar).
- Clique em **Debug**:
  1. `need-password` se a conexão pede senha → `PasswordPrompt` (reúso; senha nunca
     vai ao renderer).
  2. Lê a fonte pelo mesmo caminho do Editar (`api().source(..., 'PACKAGE')` +
     `'PACKAGE BODY'` quando package — multi-unit via `createProgramDoc`).
  3. Abre/reúsa o Program Window **em modo debug** (`tab.debug = { owner, name, type,
     status: 'idle', breakpoints: [], pendingF9: false }`) — sessão `role:'program'`
     como hoje;
     package com `PACKAGE BODY` vazio ⇒ sub-aba Corpo desabilitada (regra §7.5) e
     **debug bloqueado com info** ("sem body para depurar").
  4. Dedupe: se já houver Program Window de debug aberta para o mesmo `owner.name`,
     foca nela (não abre segunda) — análogo a `openSourceEditor`.
- **Modo debug no Program Window**:
  - Banner de aviso: "MODO DEBUG — executa o código compilado no banco" (âmbar,
    `notice--warn`); ícone 🐞 opcional no título (`IconBug`).
  - **Gutter de breakpoints** (`glyphMargin: true` só no modelo de debug): clique
    alterna breakpoint na linha; decorator `debug-breakpoint-glyph` (ponto vermelho);
    `Ctrl+B` registrado no despacho central (`docs/GUIDELINES.md`), sem hardcode no
    componente.
  - Tooltip no gutter: "Breakpoint — linha N" / "Remover breakpoint".
  - **Unidades**: Cabeçalho sem gutter; Corpo com gutter (procedure/function solta:
    gutter na unit única). Linhas válidas = todas (validação fina de executabilidade
    é PRD-006). **TRIGGER/TYPE BODY não entram no modo debug** (P6): sem botão, sem
    gutter e sem breakpoint.
  - **Breakpoints efêmeros por aba** (Decisão 6): vivem em `tab.debug`; fechar a aba
    descarta; sem localStorage.
  - **Badge 🐞** na `SessionTabBar` + texto na status bar ("Debug: OWNER.NAME") —
    Decisão 11; tooltip com subprograma/overload alvo (quando aplicável) — e o clique
    apenas foca a aba (não rouba foco do debug).
  - Estado `tab.debug.status='idle'`; barra de ações de debug **visível porém
    desabilitada** (Iniciar habilitado; Steps/Stop desabilitados até iniciar).
- **Sidebar no modo debug**: enquanto `tab.debug` ativo, a coluna mostra o painel
  **"Debug — OWNER.NAME"** (placeholder vazio com hint "Inicie com F9" e o seletor de
  subprograma para packages: lista de `PROGRAM`/overloads via `debug:params` +
  assinatura legível). O **Explorer fica oculto** nesta aba; volta ao encerrar o
  debug ou ao ativar aba não-debug (Decisão 8). O painel definitivo
  (Variáveis | Pilha) é o PRD-005; aqui é só a estrutura e o seletor.
- Remover o painel "Debugger" da sidebar e todo o código morto do MVP
  (`dbgInit`/`dbgBreak`, estados `dbgProgram`/`dbgLine`, botões, canais e tipos órfãos).

**Não faz**

- Iniciar execução, stepping, variáveis, pilha (PRD-004/005).
- Coluna sidebar com conteúdo real (PRD-005) — aqui é estrutura + seletor.
- Persistir breakpoints; cross-unit externo em modo leitura (PRD-004).

## Requisitos (FR)

- **FR-1** Botão aparece **só** para `PROCEDURE`/`FUNCTION`/`PACKAGE` (teste por
  snapshot mental no smoke; verificação por matriz manual no PRD-007).
- **FR-2** Package sem body ⇒ botão Debug órfão/desabilitado com tooltip
  "Package sem corpo — nada a depurar" (não abre janela).
- **FR-3** Abrir Debug duas vezes no mesmo objeto ⇒ **uma** Program Window (dedupe
  por `owner.name` + tipo PACKAGE generalizado); foco nela.
- **FR-4** Fechar aba com debug **ativo** (sessão iniciada/suspensa/rodando) ⇒
  confirmação explícita (“debug ativo — encerrar e fazer rollback?”); confirmar
  aborta/teardown, faz rollback e fecha; cancelar **mantém** a aba. Breakpoints são
  descartados ao fechar; se o buffer estiver sujo, combinar com o confirm
  `program-close` existente em vez de duplicar. Aba em `idle` (só breakpoints, sem
  sessão) fecha como hoje, descartando breakpoints.
- **FR-5** Toggle de breakpoint: atualiza `tab.debug.breakpoints` e a decoração do
  Monaco (mesma técnica `createDecorationsCollection` dos erros); nunca toca no banco.
- **FR-6** Badge/statusbar atualizam sem re-render geral da barra (estado por aba já
  existente).
- **FR-7** Sidebar: `tab.debug` ativo ⇒ Explorer **oculto com `display:none`**
  (montado, preservando scroll/filtros), painel de debug no lugar; ao encerrar o debug
  ou trocar para aba não-debug, o Explorer reaparece íntegro. Não desmontar/remontar.
- **FR-8** Nenhum símbolo `debug:init`/`debugProbe`/`dbgProgram` no renderer; grep do
  ledger limpo. A remoção do main é do PRD-002 (dono único — R11).
- **FR-9** Os comandos de debug (`debug:start/continue/stepOver/stepInto/stepOut/stop`
  e `toggleBreakpoint`) entram no despacho central; `F9`–`Shift+F5` e `Ctrl+B` não
  são hardcoded em componentes. A troca de Commit/Rollback para
  `Ctrl+Shift+F10`/`Ctrl+Shift+F11` é feita no PRD-004.

## Critérios de aceite

- [x] Botão **Debug** ao lado de **Editar** em PROCEDURE/FUNCTION/PACKAGE;
  ausente nos demais tipos (TABLE, VIEW, TRIGGER…) — verificado no smoke.
- [x] Package: seletor de subprogramas/overloads visível na sidebar de debug com
  assinaturas corretas (EX.: `PRC(num IN NUMBER)` / `prc(num IN NUMBER, v OUT VARCHAR2)`).
- [x] Package sem body ⇒ botão desabilitado com tooltip claro.
- [x] Gutter alterna breakpoints; feche/reabra a aba ⇒ breakpoints perdidos
  (efêmeros — Decisão 6); trocar sub-aba (Cabeçalho↔Corpo) mantém breakpoints do Corpo.
- [x] Com `tab.debug` ativo, Explorer oculto (`display:none`, estado preservado) e
  painel de debug no lugar; sair para outra aba ⇒ Explorer de volta; encerrar debug
  ⇒ Explorer de volta.
- [x] Fechar aba com debug ativo pede confirmação; cancelar mantém a aba; confirmar
  aborta/teardown, faz rollback e fecha.
- [x] TRIGGER/TYPE BODY não têm botão Debug, gutter nem breakpoint (P6).
- [x] `F9`/`F10`/`F11`/`Shift+F11`/`Shift+F5`/`Ctrl+B` estão no despacho central,
  sem hardcode; a troca de Commit/Rollback é verificada no PRD-004.
- [x] Zero referências ao MVP no renderer (grep) e suites/`tsc`/`build` verdes.

Itens marcados foram verificados por testes puros/build e inspeção. O smoke de
janela/IPC do PRD-007 abriu a janela Electron real, renderizou `#root` e usou
`window.api`; **não** clicou no botão do Explorer, no gutter do Monaco nem no
seletor (sem Playwright/Xvfb). Esses itens visuais permanecem checklist manual
ressalvado no ledger, assim como a execução/Continue (PRD-004). O binding global
dos atalhos é deliberadamente do PRD-004 (`docs/GUIDELINES.md`); o PRD-003 entrega o
registro central e a resolução por estado.

## Riscos / pontos de atenção

- **Monaco `glyphMargin`** — `EDITOR_OPTIONS` não tem `glyphMargin`; usar merge
  `{ ...EDITOR_OPTIONS, glyphMargin: true }` só no modelo de debug para não alterar
  o editor de SQL nem o de edição (custo de largura).
- **Estado da sidebar** — não desmontar o Explorer se isso destruir scroll/filtro;
  preferir `display:none` com o padrão já usado SQL Window × Program Window.
- **`IconBug` já existe** em `src/ui/icons.tsx` (confirmar; senão adicionar ao set).
- **Package combo grande** — lista de subprogramas via `debug:params` assíncrono;
  skeleton enquanto carrega; falha ⇒ seletor vazio com retry.
- **Acessibilidade** — gutter click com foco não roubado (o editor mantém o foco no
  clique do gutter? Não — clique no gutter dá foco no editor; ok).

## Execução

- Progresso: este PRD.
- Smoke manual (usuário): abrir PACKAGE com overloads no seletor; setar 3 breakpoints
  no Corpo; fechar aba; confirmar seleção efêmera.
- Final: `invariants-review`; liberar PRD-004.
