# PRDs — Thick global + Instant Client embarcado

Execução do planejamento funcional
[`thick-global.md`](../functional/thick-global.md) em incrementos numerados e
dependentes. Cada PRD é autocontido: objetivo, contexto, escopo, requisitos,
arquivos, critérios de aceite, riscos e execução sugerida no OpenCode Go.

## Ordem obrigatória

**001 → 002 → 003 → 004 → 005 → 006**

| PRD | Incremento | Depende | Tamanho | Status | Modelo sugerido | Effort |
|---|---|---|---|---|---|---|
| [prd-001](prd-001-instant-client-vendor.md) | Licença, manifesto e vendorização do Instant Client | — | M | **concluído 2026-11-15** | `opencode-go/deepseek-v4.1-flash` | `high` |
| [prd-002](prd-002-tns-config.md) | TNS por conexão + pasta global de configuração | 001 | M–G | **concluído 2026-11-15** | `opencode-go/qwen3.8-flash` | `xhigh` |
| [prd-003](prd-003-thick-runtime.md) | Inicialização thick global, sem fallback, diagnóstico | 001, 002 | G | **concluído 2026-11-15** | `opencode-go/gpt-6-luna` | `high` |
| [prd-004](prd-004-packaging-win-linux.md) | Empacotamento Windows/Linux, `extraResources` e EULA | 001, 003 | G | **concluído c/ pendências de toolchain 2026-11-15** | `opencode-go/gpt-6-luna` | `high` |
| [prd-005](prd-005-tests-smoke.md) | Testes, smoke cross-platform e matriz NNE/11g | 003, 004 | M–G | **concluído c/ pendências de banco 2026-11-15** | `opencode-go/qwen3.8-flash` | `xhigh` |
| [prd-006](prd-006-docs-closeout.md) | Documentação, migração e fechamento | 002–005 | P–M | **concluído 2026-11-15** | `opencode-go/claude-haiku-5-5` | `medium` |

## Política de modelo e effort

O objetivo é **eficiência de tokens**, não consumo máximo. No OpenCode, o effort
corresponde ao variant do modelo (ex.: `opencode-go/gpt-6-luna#high`). A regra é
usar o menor modelo/effort que ainda entregue segurança para a tarefa:

- **Código bem delimitado, scripts e testes:** modelos baratos com `high`/`xhigh`
  (`deepseek-v4.1-flash`, `qwen3.8-flash`).
- **Arquitetura de startup, diagnóstico e empacotamento:** um modelo mais forte
  com `high` (`gpt-6-luna`), porque um erro aqui quebra o app inteiro.
- **Documentação e fechamento:** modelo rápido com `medium`
  (`claude-haiku-5-5`), suficiente para atualizar docs e revisar consistência.
- **Não usar `max` por padrão.** Só subir o effort (ou trocar o modelo) se a
  tarefa falhar, se o escopo crescer ou se o PRD exigir uma decisão de
  arquitetura que o modelo atual não fechar com segurança. Registrar o motivo no
  PRD.
- **Fallback:** usar o modelo alternativo indicado no PRD apenas quando o
  primário não estiver disponível ou falhar de forma reproduzível.

### Estratégia de tokens por PRD

1. Ler a spec funcional, este README, o PRD atual e as seções citadas de
   `GUIDELINES.md`/`CONNECTIONS.md`; não reler o repositório inteiro.
2. Usar busca focada (`grep`/`glob`) e abrir apenas os arquivos citados no PRD.
3. Rodar primeiro os testes específicos do PRD; a suíte completa fica no PRD-005
   e no fechamento.
4. Guardar no PRD apenas a saída relevante (comando, resultado, erro). Não colar
   logs inteiros quando um resumo fiel basta.
5. Se o PRD crescer, parar e dividir; não compensar com `max`.

## Convenções de execução

- O projeto usa Git; criar um commit por PRD concluído e registrar o status neste
  README.
- Thick/bundle é **decisão local**; registrar o racional no PRD e em
  `docs/GUIDELINES.md`.
- Registrar decisões que alterem o comportamento em `docs/GUIDELINES.md`.
- Ao final de cada PRD: `npx tsc --noEmit`, `npm run build` e os testes citados.
- O PRD-005 é o gate de aceite real; o PRD-006 é o gate de documentação e
  fechamento.

## Fontes obrigatórias antes de codar

1. [`docs/thick-client/functional/thick-global.md`](../functional/thick-global.md).
2. [`docs/GUIDELINES.md`](../../GUIDELINES.md).
3. [`docs/CONNECTIONS.md`](../../CONNECTIONS.md) §1–§6.
4. O PRD atual + PRDs anteriores; não repetir raciocínio já fechado.

## Matriz final de execução (2026-11-15)

| Item | Linux x64 | Windows x64 |
|---|---|---|
| Cliente thick real (`thin === false`) | **ok** em dev e AppImage extraído (19.28.0.0.0) | pacote contém `oci.dll` + glue; **não executado** (host Linux) |
| Instant Client fora do asar (Linux `usr/lib`, Windows `resources/instantclient`) | **ok** (13 arquivos, 233.5 MB) | **ok** (11 arquivos, 234.3 MB) |
| Glue do `oracledb` correta | **ok** (`linux-x64`, sem estrangeiras) | **ok** (`win32-x64`, sem estrangeiras) |
| EULA/`THIRD_PARTY_NOTICES` no artefato | **ok** | **ok** |
| Instalador | AppImage **ok** (180 MB); `.deb` **pendente** (`fpm`/`libcrypt` do host) | NSIS/portable **pendentes** (Wine ausente); `win-unpacked` **ok** |
| Banco real (XE 21c) EZ/TNS/descriptor | **ok** — `smoke-thick --require-db`, `thin:false`, `select1=1` | **não executado** (sem host Windows) |
| Charset AL32UTF8 + round-trip Unicode | **ok** (`NLS_LANG` removido, `AL32UTF8`/`AL16UTF16`) | **não executado** |
| Pilha NNE na sessão (encryption+checksum) | **ok** via `NETWORK_SERVICE_BANNER` | **não executado** |
| Debug/DDL em thick | **ok** — `smoke:debug` 18/18 e `smoke:debug:ui` 4/4 | **não executado** |
| Servidor com NNE **obrigatório** e Oracle 11.2 | **não validado** (sem esse ambiente/imagem) | **não validado** |

Testes: `npm run test:thick` (15+14+7+7), 13 scripts existentes, `tsc` e
`npm run build` verdes. `npm run smoke:thick` inicializa thick real e imprime
`thin:false`; a parte com banco fica pendente das variáveis `QC_SMOKE_*`.

## Rollback

Não há flag thin de produção. Para reverter a migração:

1. reinstalar o build anterior do OctoBase (o `connections.json` continua
   `schemaVersion: 2` e não precisa de migração);
2. opcionalmente remover `vendor/instantclient/` e a pasta
   `userData/oracle-config` (não contém segredos do app, apenas configuração
   Oracle fornecida pelo usuário);
3. não é necessário desinstalar Oracle Client do sistema — o app usa o cliente
   embarcado (`usr/lib` no Linux, `resources/instantclient` no Windows).

O rollback perde NNE/11g e volta ao thin do build antigo; a decisão está
registrada em `docs/GUIDELINES.md`.

## Pendências declaradas

- Conexões reais EZ/TNS/descriptor, charset, round-trip Unicode, pilha NNE e
  debug/DDL: **validados** contra o XE 21c local (`oracle-db`) em Linux x64 —
  evidência em [PRD-005](prd-005-tests-smoke.md).
- Servidor com `SQLNET.ENCRYPTION_SERVER=REQUIRED`: **não validado** — o ambiente
  local não está assim; a evidência atual é que a pilha de cripto/checksum está
  ativa na sessão, não que um servidor obrigatório conecta.
- Oracle 11.2: **não validado** (sem imagem); o controle negativo do smoke está.
- Windows em execução real: **não validado** (host Linux).
- Windows em execução real (app + `dumpbin`/VC++): host Linux.
- NSIS/portable: exigem Wine (ou build em Windows).
- `.deb`: exige host com `libcrypt.so.1` para o `fpm` embarcado.
- Revisão jurídica do texto do instalador e troca dos placeholders
  `homepage`/`maintainer` antes do release público.
- macOS/ARM continuam fora do escopo.

## Revisão pós-implementação (2026-11-15)

Uma revisão independente do branch inteiro encontrou falhas reais; todas foram
corrigidas e têm teste. Detalhes em cada PRD:

| # | Falha | Correção | Evidência |
|---|---|---|---|
| 1 | `fetch`/`verify` do Instant Client quebrados (`const manifest` duplicado e um `} else {` repetido) — nenhum dos dois rodava | corrigidos; `npm run test:scripts` agora roda `node --check` + `--help` em todos os scripts de build | 17 checagens verdes |
| 2 | **Caminho de debug montava o alvo sem resolver alias** (`ORA-12154`, ou conectar no banco errado quando o alias existe global) | `openDebugConnection` usa `prepareConnectionTarget`; o resolutor virou módulo puro (`electron/connectionTarget.ts`) com teste de invariante que proíbe montar alvo direto do store | `test:connection-target` (8) |
| 3 | `ensureOracleConfigDir` fazia `mkdir` em `TNS_ADMIN`: com caminho não criável o startup **travava** (comprovado: `mkdirSync('/proc/…')` não retorna) | `prepareOracleConfigDir`: só cria a pasta do app; `TNS_ADMIN` inexistente vira aviso + `configDir` omitido | `test:oracle-config` (10), app abre e inita thick |
| 4 | Re-exec: saía antes de confirmar o spawn (usuário ficava sem janela e sem banner); aceitava qualquer `APPIMAGE`; bastava o libDir estar *em qualquer posição* do `LD_LIBRARY_PATH` | `planLinuxReexec` puro: confirma `spawn`, exige `.appimage` do produto, exige o libDir **primeiro**, remove duplicata; `error` no filho continua o startup | `test:oracle-client` (22) |
| 5 | Diálogo modal de falha bloqueava o processo principal **antes** do banner, então o `oracle:clientStatus` ficava na fila e o usuário via só o aviso | o renderer pede o diálogo depois de montar o banner (`oracle:clientFailureDialog`, uma vez por sessão) | CDP: banner visível em ~490 ms com `E_ORACLE_CLIENT_MISSING` |
| 6 | Smoke não provava charset (consultava `NLS_SESSION_PARAMETERS`, onde o charset nem sempre aparece), herda `NLS_LANG` do ambiente e **pulava** a expectativa 11g silenciosamente | checagens puras em `scripts/lib/smoke-checks.mjs`: lê `nls_database_parameters`, exige `QC_SMOKE_EXPECT_AL32UTF8`, remove `NLS_LANG`, banner ilegível agora é falha; NNE/TNS esperados idem | `test:smoke-checks` (17) |
| 7 | `dumpbin` no verify de Windows só existia ou não — não verificava dependência alguma | classifica as dependências listadas (allowlist do SO, arquivos do pacote, System32/PATH) e trata VC++ ausente como erro próprio; `libaio` com mensagem específica no Linux | `test:native-deps` (9) |
| 8 | `jar xf` extraía ~234 MB no repositório (sem `cwd`); comando PowerShell sem escape de aspas | `cwd` em todas as tentativas; aspas simples duplicadas | `test:scripts` |
| 9 | `dist:win`/`dist:linux` deixavam as glues do `oracledb` podadas quando o build falhava (dev quebra até `glues:restore`) | orquestrador `scripts/dist.mjs` com restauração em `finally` | `npm run dist:win -- --dir-only` verde |
| 10 | Licença verificada só por presença (um `BASIC_LICENSE` vazio passaria); hashes divergem por plataforma (CRLF/LF) | `license.sha256.<plataforma>` + `docSha256` no manifesto, conferidos no verify do vendor e do pacote | verify + testes de script |
| 11 | `smoke:debug`/`smoke:debug:ui` conectavam em **thin** num produto thick-obrigatório (falsa confiança) e o smoke de UI era destruído pelo re-exec | ambos inicializam thick pelo caminho de produção; o de UI exporta `LD_LIBRARY_PATH` + marcador para o app não reiniciar | saída: `thick mode: 19.28.0.0.0`, falha ruidosa sem cliente |
| 12 | Docs afirmavam que o debug estava coberto por testes e que o re-exec occurria "na primeira abertura"; `dbms-output.ts` citava limitação do thin | texto corrigido para o comportamento real (re-exec a cada abertura sem launcher; limitações declaradas como pendentes) | `rg` sem referência ativa a thin |
| 13 | `clientBlocked` não chegava ao diálogo de conexão (botões "Testar"/"Salvar e conectar" ativos); `oracleConfigFiles` era código morto; hint mostrava "Nenhum alias em null"; `NJS-520` saía em inglês | prop adicionado; arquivos de configuração globais exibidos no banner/diagnóstico; texto em pt-BR | build verde, CDP |
