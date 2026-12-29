# Abas de execução verticais sem cápsula — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remover o formato de cápsula das abas de sessão na árvore de Conexões, deixando linhas planas com seleção indicada por filete lateral e tint suave.

**Architecture:** Mudança só de CSS no bloco "Abas de sessão verticais (árvore de conexões)" de `src/styles/app.css`; `SessionTabBar.tsx` e `ConnectionTree.tsx` já expõem classes e estados necessários. Documentação (`DESIGN.md`, `CONNECTIONS.md`, `GUIDELINES.md`) registra o novo desenho e a decisão.

**Tech Stack:** React + CSS (Vite/Electron), tokens em `src/styles/tokens.css`, regressão Node (`npm test`), ESLint, TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-28-abas-sessao-layout-design.md`

## Global Constraints

- Só tokens de tema (`src/styles/tokens.css`, `DESIGN.md` §2); nenhuma cor crua. Tint/gradiente com `color-mix` (já usado no `app.css`).
- Preservar altura 26px, trilho vertical de 1px, `×` de 22px, drag & drop (linha de inserção de 2px), foco/teclado, colapso e reordenação.
- Sem mudança de comportamento nem de markup: apenas `src/styles/app.css` e documentação.
- Docs em pt-BR; registrar a decisão em `docs/GUIDELINES.md`.
- `npm test`, `npm run lint`, `npm run typecheck` e `npm run build` verdes ao final.

## Review Focus

- Tema claro e conexão "Sem cor": o tint da ativa não pode sumir nem virar cápsula; filete + texto primário + anel do dot continuam indicando a seleção.
- Linhas longas em 320px: nome/metadados truncam com ellipsis sem empurrar `TX` ou `×` para fora da linha.
- Estados concorrentes (ativa + `TX`/alterado/debug/encerrada): a ativa mantém filete/tint; fora da ativa não há borda e `encerrada` fica com lavado de `--danger`; glifos/textos continuam visíveis.
- Foco por teclado e hover: `:focus-visible` continua visível sobre a linha plana e hover não cria borda.
- Drag & drop: a linha de inserção de 2px continua visível e o filete por `box-shadow: inset` não desloca a linha.

---

### Task 1: CSS das abas planas, sem cápsula

**Files:**
- Modify: `src/styles/app.css` (bloco `/* =========== Abas de sessão verticais ... */`, linhas ~3753–4092)

**Interfaces:**
- Consumes: classes já emitidas por `SessionTabBar.tsx` (`.conn-sessions`, `.session-node`, `.is-active`, `.is-tx`, `.is-dirty`, `.is-debug`, `.is-server-killed`, `.has-drop-before/after`, `.session-node__dot/name/main/tx/close`) e `ConnectionTree.tsx` (`.conn__tabs`).
- Produces: nenhuma interface nova; só o visual das mesmas classes.

- [ ] **Step 1: Reescrever o `.session-node` e estados em `src/styles/app.css`**

Valores exatos:
- `.session-node`: remover `border`, `border-radius` e `background`; `transition` apenas de `background-color`.
- `.session-node:hover`: `background: color-mix(in srgb, var(--text-primary) 4%, transparent);` (sem `border-color`).
- `.session-node.is-active`: `background: linear-gradient(90deg, color-mix(in srgb, var(--conn-color, var(--accent)) 14%, transparent), color-mix(in srgb, var(--conn-color, var(--accent)) 2%, transparent)); box-shadow: inset 2px 0 0 var(--conn-color, var(--accent));` (sem `border-color`).
- Adicionar `.session-node.is-active .session-node__dot { box-shadow: 0 0 0 2px color-mix(in srgb, var(--conn-color, var(--accent)) 34%, transparent); }`.
- Remover os blocos `.session-node.is-tx:not(.is-active)`, `.session-node.is-dirty:not(.is-active)` e `.session-node.is-debug:not(.is-active)` (bordas de estado).
- Trocar `.session-node.is-server-killed` por `.session-node.is-server-killed:not(.is-active) { background: color-mix(in srgb, var(--danger) 7%, transparent); }` (sem border/radius; `:not(.is-active)` para a ativa manter filete/tint de conexão).

- [ ] **Step 2: Remover os pills de `TX` e do contador, e ajustar o `×`**

- `.session-node__tx`: remover `padding`, `border-radius` e `background`; manter `flex: none; color: var(--warn); font-family: var(--font-mono); font-size: 9.5px; font-weight: 700; letter-spacing: 0.02em;`.
- `.conn__tabs`: remover `min-width`, `padding`, `border-radius` e `background`; usar `font-family: var(--font-mono); font-size: 10px; font-weight: 600; color: var(--text-secondary); text-align: center;`.
- `.session-node__close`: opacidade em repouso `0.4` (era `0.5`); manter `1` em `.session-node:hover`, `.session-node.is-active` e `:focus-visible`; demais regras do `×` inalteradas.
- Não alterar `.conn-sessions`, `.conn-sessions::before`, `.session-node.has-drop-before/after`, `.session-node.is-dragging`, `.session-node__main` nem `.session-node__meta`.

- [ ] **Step 3: Validar build/sintaxe do CSS**

Run: `npm run build`
Expected: exit 0 (Vite compila `app.css`, tsc e build Electron sem erros).

- [ ] **Step 4: Conferir os casos do Review Focus**

Inspecionar o bloco CSS final e, se houver app/preview disponível, conferir em tema escuro e claro com conexão colorida e "Sem cor": ativa (filete 2px + tint + nome primário + anel do dot), hover sem borda, `TX`/contador como texto mono, `encerrada` com lavado de danger, foco visível, linha de drop de 2px, e nomes longos truncando sem empurrar `×`.

- [ ] **Step 5: Commit**

```bash
git add src/styles/app.css
git commit -m "feat(ui): abas de sessão planas sem cápsula"
```

### Task 2: Documentação e registro da decisão

**Files:**
- Modify: `docs/DESIGN.md` (§4 "Abas de execução/sessão")
- Modify: `docs/CONNECTIONS.md` (§4 "Abas de execução (multi-sessão)" e "Abas verticais na árvore")
- Modify: `docs/GUIDELINES.md` (acrescentar entrada 2026-12-28 ao final do registro)

**Interfaces:**
- Consumes: resultados da Task 1 (valores de CSS e decisões do spec).
- Produces: documentação alinhada ao novo visual.

- [ ] **Step 1: Atualizar `docs/DESIGN.md` §4**

Substituir a descrição de "Abas de execução/sessão" por: filhos verticais colapsáveis na árvore de **Conexões**, chevron 12px, filete vertical de 1px, linhas de 26px planas sem cápsula (sem borda/raio/fundo de caixa); cada linha traz dot, nome, `#N`, `user@DB`/tipo, `*`, debug, `TX` e `×`; a ativa ganha filete lateral de 2px na cor da conexão, tint em gradiente suave, nome em texto primário e anel do dot reforçado; hover é lavado neutro sem borda; estados (`TX`, `*`, debug, `encerrada`) são sinalizados por texto/glifo sem bordas; `TX` e o contador de abas da conexão são texto mono sem pill; `×` discreto em repouso.

- [ ] **Step 2: Atualizar `docs/CONNECTIONS.md` §4**

Na descrição de abas de execução/abas verticais, registrar que as linhas são planas sem cápsula e que a aba ativa usa filete lateral de 2px + tint suave na cor da conexão (sem mudar o restante do comportamento documentado).

- [ ] **Step 3: Registrar a decisão em `docs/GUIDELINES.md`**

Acrescentar ao final do registro:

`- **2026-12-28 — Abas de sessão planas (sem cápsula):** as linhas `.session-node` perderam borda, raio e fundo de caixa — a cápsula poluía a lista densa de 26px na sidebar de 320px. A ativa passa a ser filete interno de 2px na cor da conexão + tint em gradiente (14% → 2%) + nome em texto primário + anel do dot reforçado; hover é lavado neutro sem borda. As bordas de estado saíram: `TX`, `*`, debug e `encerrada` seguem por texto/glifo, e `encerrada` fora da ativa usa lavado de `--danger`. `TX` e o contador de abas da conexão viraram texto mono sem pill. DESIGN.md §4 e CONNECTIONS.md §4 atualizados. Cobertura: npm test, npm run lint, npm run typecheck e npm run build verdes.`

- [ ] **Step 4: Rodar a verificação completa**

Run: `npm test && npm run lint && npm run typecheck && npm run build`
Expected: todos os comandos com exit 0 e saída final verde.

- [ ] **Step 5: Commit**

```bash
git add docs/DESIGN.md docs/CONNECTIONS.md docs/GUIDELINES.md
git commit -m "docs: layout plano das abas de sessão"
```
