# Suíte E2E versionada (G3 + G1)

`scripts/e2e-suite.mjs` sobe o app Electron real (`dist/` + `dist-electron/`),
usa o `window.api` do preload (renderer → preload → IPC → main → Oracle) e
executa fixtures JSON versionados em `scripts/e2e/fixtures/`. É opt-in e
adequada a execução manual ou agendada contra o Oracle de testes.

## Cobertura

| Fixture | Domínio | Cenários |
|---|---|---|
| `fixtures/dml.json` | `dml` | SELECT com Unicode/NULL; CRUD com ROLLBACK/COMMIT na mesma sessão |
| `fixtures/ddl.json` | `ddl` | CREATE/ALTER/COMMENT + `objectDrop`; view + drop |
| `fixtures/compile.json` | `compile` | `oracle:compile` de procedure válida/inválida (ALL_ERRORS) e package spec/body |
| `fixtures/debug.json` | `debug` | preflight, breakpoint, step over, variáveis, backtrace e stop/teardown |
| `fixtures/ui.json` | `ui` | conectar + Explorer; SELECT FOR UPDATE + edição in-cell; preview de CLOB; iniciar/encerrar debug de procedure pelo Program Window |

Fixtures têm `version: 1`, `domain`, `description`, `scenarios[].steps[]` e
`cleanup[]` (SQL best-effort antes/depois do cenário). Operações suportadas:
`sql`, `compile`, `objectDrop`, `debug` e `ui`. Os passos `ui` usam os page
objects em `scripts/e2e/ui-page.mjs` (seletores/gestos reais do renderer) e
aceitam as ações `connect`, `expandExplorer`, `runSql`, `editCell`, `openLob`,
`startDebugProcedure` e `stopDebug`, com `expect` declarativo por ação. Os
cenários de UI recarregam o renderer ao final para isolar sessão/estado e
entram no mesmo relatório/budgets do runner. O contrato é validado por
`npm run test:e2e-fixtures` (roda dentro de `npm test`, sem Oracle).

## Pré-requisitos

- `npm run build` concluído (o runner falha cedo se `dist/`/`dist-electron/`
  estiverem ausentes).
- Instant Client em `vendor/instantclient/<platform>-<arch>` ou
  `OCTOBASE_CLIENT_LIB_DIR`.
- Uma conexão salva no app (padrão `Oracle Docker`) **ou** credenciais por
  ambiente (modo temporário, ver abaixo).
- **Instância única do Electron:** o OctoBase usa `requestSingleInstanceLock`
  no mesmo `userData`. Feche uma janela aberta do app e **não rode dois
  smokes/E2E em paralelo** (o segundo processo sai e a porta CDP nunca abre,
  com `SingletonLock: Arquivo existe`). Em Linux headless, execute um
  `xvfb-run -a ...` por vez; o modo de credenciais usa perfil temporário
  `.tmp/e2e/userdata`, mas ainda conflita se houver outro Electron com o mesmo
  perfil aberto.
- Schema de teste com privilégios para os fixtures: `CREATE TABLE`,
  `CREATE PROCEDURE`, `DROP TABLE/PROCEDURE`, `ALTER SESSION` e os grants de
  debug (`DEBUG CONNECT SESSION`, `DEBUG ANY PROCEDURE`, leitura de
  `V$SESSION`/`V$TRANSACTION`/`V$PARAMETER`). O script
  `scripts/setup-debug-test.sql` concede esse conjunto para `QC_DEBUG_TEST`.

## Execução

```bash
# conexão salva do perfil atual (padrão: "Oracle Docker")
npm run test:e2e
# ou
node scripts/e2e-suite.mjs --connection "Oracle Docker" --report .tmp/e2e/report.json

# filtrar domínio/cenário
node scripts/e2e-suite.mjs --domain dml,compile
node scripts/e2e-suite.mjs --scenario debug-procedure-breakpoint-step

# lista fixtures/cenários sem subir o app
node scripts/e2e-suite.mjs --list
```

Em Linux headless com display virtual:

```bash
xvfb-run -a npm run test:e2e
```

Opções/ambiente:

| Opção | Variável | Padrão |
|---|---|---|
| `--connection NOME` | `OCTOBASE_E2E_CONNECTION` | `Oracle Docker` (ou `E2E Oracle` no modo env) |
| `--report CAMINHO` | `OCTOBASE_E2E_REPORT` | `.tmp/e2e/report.json` |
| `--port N` | `OCTOBASE_E2E_PORT` | `9355` |
| `--fixtures DIR` | `OCTOBASE_E2E_FIXTURES` | `scripts/e2e/fixtures` |
| `--timeout-ms N` | `OCTOBASE_E2E_TIMEOUT_MS` | `60000` |
| `--domain a,b` | — | todos |
| `--scenario a,b` | — | todos |

### Modo credenciais (host agendado/CI)

Sem perfil salvo, defina:

```bash
OCTOBASE_E2E_USER=QC_DEBUG_TEST \
OCTOBASE_E2E_PASSWORD=... \
OCTOBASE_E2E_CONNECT=localhost:1521/XEPDB1 \
OCTOBASE_E2E_CONNECTION="E2E Oracle" \
npm run test:e2e
```

Nesse modo o runner sobe o Electron com `--user-data-dir=.tmp/e2e/userdata`
(limpo a cada execução), grava a conexão via `connectionsSave` com
`savePassword: true` e usa o perfil temporário. A senha nunca é impressa nem
gravada no relatório.

## Relatório e códigos de saída

O relatório JSON contém `suite`, `version`, tempos, conexão/modo, fixtures,
`summary` (`total/passed/failed`), `scenarios[].steps[].evidence` e
`rendererErrors`. Nada de senha/variável sensível é gravado; os dados dos
fixtures são sintéticos.

- `0`: todos os cenários passaram e zero erros de renderer.
- `1`: falha de cenário, erro de renderer ou falha ao subir o app.
- `2`: opção inválida, fixture inválida ou nenhum cenário selecionado.

## Agendamento

Exemplo de cron em host com display/perfil pronto:

```cron
30 6 * * * cd /opt/octobase && xvfb-run -a npm run test:e2e -- --report /var/log/octobase/e2e/$(date +\%F).json
```

Exemplo de passo em workflow com runner self-hosted (ou `workflow_dispatch`):

```yaml
- name: E2E Oracle
  env:
    OCTOBASE_E2E_USER: ${{ secrets.OCTOBASE_E2E_USER }}
    OCTOBASE_E2E_PASSWORD: ${{ secrets.OCTOBASE_E2E_PASSWORD }}
    OCTOBASE_E2E_CONNECT: ${{ vars.OCTOBASE_E2E_CONNECT }}
  run: xvfb-run -a npm run test:e2e -- --report e2e-report.json
```

O exit code e o relatório tornam a execução observável sem interação manual.
