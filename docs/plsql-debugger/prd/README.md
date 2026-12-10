# PRDs — Debugger PL/SQL (OctoBase)

Execução da [especificação funcional](../functional/debugger-plsql.md) em incrementos
numerados e dependentes. **Cada PRD é autocontido**: objetivo, contexto, escopo,
requisitos (FR), arquivos tocados, critérios de aceite e registro de execução.
Ordem obrigatória: **001 → 002 → 003 → 004 → 005 → 006 → 007**.

| PRD | Incremento | Depende | Tamanho | Status |
|---|---|---|---|---|
| [prd-001](prd-001-debugger-poc.md) | Prova de conceito do motor DBMS_DEBUG (spike) + setup `qc_debug_test` | ambiente (P7) | P | concluído 2026-11-07 (21/21, GO) |
| [prd-002](prd-002-debugger-motor.md) | Motor no main: sessões alvo/supervisora, registry, IPC, `before-quit` | 001 (go) | M–G | concluído 2026-11-08; aceite real no PRD-007 |
| [prd-003](prd-003-debugger-entrada.md) | Entrada no debug: botão Explorer, modo debug, breakpoints, fim do MVP no renderer | 002 | M | concluído 2026-11-08; ressalvas visuais no PRD-007 |
| [prd-004](prd-004-debugger-execucao.md) | Execução: diálogo de parâmetros, compilação automática, stepping, Stop | 003 | G | concluído 2026-11-08; aceite real no PRD-007 |
| [prd-005](prd-005-debugger-inspecao.md) | Inspeção: Variáveis/Pilha na sidebar, hover, watches, retorno | 004 | M | concluído 2026-11-08; aceite real parcial no PRD-007 |
| [prd-006](prd-006-debugger-robustez.md) | Robustez: OER breakpoints, skip de código externo, guards de encerramento/reload, teto de debugs | 005 | M | concluído 2026-11-08; aceite real no PRD-007 |
| [prd-007](prd-007-debugger-fechamento.md) | Fechamento: smoke E2E, docs (GUIDELINES/CONNECTIONS/DESIGN), bateria final | 006 | M | concluído 2026-11-09; smoke real 18/18 + UI/IPC 4/4 |

## Decisões e pré-requisitos

As decisões de produto P1–P10 estão fechadas e refletidas na spec §8 e nos PRDs
(atalhos, OER no v1, só próprio schema, fechamento de aba, matriz de tipos/hex,
sem trigger, setup script, globais fora do v1, `stopOnException` off, seletor na
sidebar). O contrato técnico B1–B7 está na spec §6.5.

**Antes do PRD-001**, provisionar o ambiente (P7):

1. Rodar `scripts/setup-debug-test.sql` como SYSDBA (idempotente; senha via
   `ACCEPT … HIDE`).
2. Exportar `QC_TEST_USER` (default `qc_debug_test`), `QC_TEST_PASSWORD` e
   `QC_TEST_CONNECT` (easy connect/TNS).
3. Confirmar `DEBUG CONNECT SESSION` e, para o aviso de transação, `SELECT` em
   `V_$SESSION`/`V_$TRANSACTION`.
4. Para o check de skip externo do smoke, o setup concede `DEBUG ANY PROCEDURE` a
   `qc_debug_test` e cria `qc_debug_ext`; sem o grant o Step Into não gera evento na
   unit externa (o skip em si não exige o privilégio).
5. O fixture `DBG_SMOKE_CHILD_NODEBUG` nasce de propósito com `PLSQL_DEBUG=FALSE`/
   `OPT=2`; o check de dependência prova que o Start o recompila com debug info
   antes do alvo.

O schema `qc_debug_test` é dedicado; nenhum objeto de negócio é tocado. O PRD-001 é
um spike descartável; foi concluído em 2026-11-07 com **21/21 e veredito GO**,
liberando o PRD-002 (relatório em
[`functional/debugger-plsql-poc.md`](../functional/debugger-plsql-poc.md)).

## Convenções de execução

- **Projeto usa Git** — criar um commit por PRD concluído e atualizar o status
  neste README.
- Decisões locais registradas em `docs/GUIDELINES.md`.
- Suites node existentes não podem regredir: `object-navigation` (19), `exec-wrap` (13),
  `dbms-output` (5; script `test:dbms-output` criado no PRD-007) + as novas deste ciclo:
  `test:debug-client`/`test:params` (PRD-002) e `test:debug-model` (PRD-005). Se um
  PRD for cortado, o script correspondente sai da bateria — não citar comando que não
  existe.
- `npx tsc --noEmit` e `npm run build` limpos ao fim de cada PRD.
- Ao final de cada PRD: `invariants-review` (subagente) sobre o diff; pendências viram
  itens no PRD seguinte.
- Smoke manual do usuário ao fim de cada PRD (itens no próprio PRD).
- Decisões locais e lacunas devem ser declaradas explicitamente.

## Fontes obrigatórias antes de codar (AGENTS.md)

1. [`docs/plsql-debugger/functional/debugger-plsql.md`](../functional/debugger-plsql.md) — spec
   (§6.5 = contratos B1–B7; §7 = matriz P5; §8 = P1–P10).
2. [`docs/GUIDELINES.md`](../../GUIDELINES.md) — invariantes e decisões locais.
3. Este PRD + PRDs anteriores (não repetir raciocínio da spec).
