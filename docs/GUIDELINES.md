# Diretrizes de produto — OctoBase

Documento vivo de invariantes e decisões do OctoBase. Leia antes de alterar
comportamento da IDE. Mudanças que se afastem destas regras devem registrar o
motivo aqui.

## 1. Invariantes

### 1.1 Sessão e transação por aba

- Cada aba de SQL, Program Window ou execução carrega explicitamente
  `connectionId` e `sessionId`.
- `commit` e `rollback` agem na sessão da aba ativa; nunca em uma conexão global
  implícita.
- Fechar aba ou aplicação com transação aberta oferece **Commit / Rollback /
  Ask** (default: perguntar).
- **Break** cancela a execução da aba sem destruir a sessão. **Kill** é uma ação
  separada, privilegiada e explícita.

### 1.2 Execução de SQL

- O splitter de statements é **stateful**: strings, comentários de linha/bloco,
  `q'[...]'`, blocos `begin/end`, `/` isolado e `;` dentro de strings não
  separam.
- `END IF`, `END LOOP` e `END CASE` não fecham blocos; expressões
  `CASE ... END` são tratadas separadamente.
- Cada execução produz um resultado independente, com SQL, linha inicial,
  status, result sets, estatísticas, erro e timestamps.
- Statements múltiplos geram **abas de resultado separadas**.
- Executar seleção, statement sob o cursor ou script inteiro são modos
  explícitos.
- Toda execução é cancelável; a UI não congela enquanto o driver trabalha.
- A paginação é **server-side**: o cursor permanece na sessão da aba, entrega
  páginas de 200 linhas e é fechado ao reexecutar, terminar, falhar ou fechar a
  aba.

### 1.3 Grid de resultados

- O grid é **virtualizado**: renderiza a janela visível mais overscan, com
  espaçadores que preservam a altura total.
- Ordenação local em **3 estados** (asc → desc → ordem original), sobre as
  linhas carregadas; anexar páginas não perde a ordenação.
- Valores `NULL` têm representação visual distinta e não se confundem com string
  vazia.
- Larguras de coluna são estáveis durante o scroll; textos longos usam ellipsis
  e `title`.
- Datas, números e textos usam os formatos configurados em Preferências e a
  localidade selecionada; nomes de mês/dia, caixa e separadores decimal/milhar
  seguem o `Intl` do locale. A máscara de NUMBER observa a escala do tipo
  (`NUMBER(p,s)` usa `s` casas; sem precisão usa as casas do valor, sem
  preencher zeros).

### 1.4 Edição de dados

- Edição in-cell exige **ROWID** ou `FOR UPDATE`; sem identidade de linha, a
  coluna é somente leitura.
- Joins editam apenas a primeira tabela; colunas com alias são somente leitura.
- Alterações são registradas em journal por `rowid` + coluna e podem ser
  desfeitas com Rollback.
- A edição não deve commitar implicitamente.

### 1.5 LOBs, exportação e parâmetros

- LOBs são carregados **sob demanda**, com orçamento de tokens por execução;
  não buscar o conteúdo completo na query inicial.
- Exportação parte do result set carregado, respeita a ordenação local e usa
  streaming para volumes grandes. Formatos: CSV, JSON, XML e HTML.
- Parâmetros usam um **motor único** para SQL, relatórios e templates; valores
  de texto são citados/escapados e nunca interpolados crus.

### 1.6 Segurança e histórico

- Recall e histórico **nunca armazenam senhas**.
- Senhas salvas usam `safeStorage` quando há keyring; o fallback ofuscado é
  explícito na UI. O renderer nunca recebe uma senha salva.
- Logs nunca incluem senhas, wallet ou conteúdo sensível de conexão.
- Importação/exportação de conexões omite senhas.

### 1.7 Objetos e preferências

- O contexto de objeto (`ObjectRef`) é compartilhado entre Explorer e editor.
- Preferências são **versionadas** e migradas ao abrir o app.
- O keymap é um mapa `commandId -> chords[]`, com conflitos explícitos.
- Formatos de dados guardam `locale` junto às cinco máscaras; a localidade é um
  preset do catálogo curado e as máscaras continuam editáveis.
- Temas e formatos de dados são aplicados por tokens, sem valores fixos
  espalhados pelo código.

## 2. Arquitetura

### 2.1 Multi-sessão

- O OctoBase adota somente **multi-sessão**: cada aba de execução tem sessão
  Oracle própria. Abrir outra aba para a mesma conexão nunca fecha a anterior.
- O Explorer usa uma **sessão de metadados read-only, lazy, por conexão salva**,
  com fallback para a sessão da aba.
- Boot é desconectado: nenhuma conexão salva abre sessão sozinha, mesmo com
  senha guardada.
- O encerramento do app fecha sessões de forma controlada e nunca usa
  `ALTER SYSTEM KILL SESSION` no teardown.

### 2.2 Conexões

- Destino em campos separados: **Service Name** (host + porta + service) ou
  **TNS** (alias de `tnsnames.ora`, com `TNS_ADMIN` opcional).
- Conexões salvas têm nome, cor, pasta (1 nível), reordenação por arrastar,
  duplicação e importação/exportação sem senhas.
- Privilégios **SYSDBA/SYSOPER** são explícitos e indicados na UI.
- O modo **thick** é obrigatório; o Instant Client é embarcado nos artefatos e
  vendorizado no desenvolvimento. `sqlnet.ora`, wallet e `tnsnames.ora` são
  globais em `userData/oracle-config` ou `TNS_ADMIN`.

### 2.3 Debugger PL/SQL

- O debugger usa sessão de destino e sessão supervisora dedicadas, com
  identificação própria em `v$session`.
- Breakpoints, steps, variáveis, pilha e `DBMS_OUTPUT` são controlados pela
  sessão de debug, não pela sessão da aba.
- Compilação com informações de debug preserva parâmetros e restaura o estado
  ao finalizar.
- Há guarda de transação e limite de sessões simultâneas; falhas de preflight
  são explícitas.

### 2.4 Conexões ativas e Kill Session

- O painel lista `v$session.type = 'USER'`, ativas e inativas, com filtros de
  programa (`program`/`module`/`action`), usuário do banco ou do SO
  (`username`/`osuser`) e tempo mínimo.
- A lista é ordenável em 3 estados; a ordem original é a da consulta.
- Auto-refresh de 5 s enquanto visível, pausado durante confirmação ou Kill.
- O Kill roda em conexão transitória, valida SID/serial, recusa a própria
  sessão e compara `DBID`/`CON_NAME` antes do `ALTER SYSTEM KILL SESSION`.
- Sessões do próprio app são identificadas por `CLIENT_IDENTIFIER`/`MODULE` e
  podem ser mortas com aviso explícito.

### 2.5 Explorer, objetos e diagramas

- A árvore é organizada por tipo, com contagem, filtro por nome e carregamento
  incremental.
- Detalhes de tabelas, views, sequences, índices e packages abrem em abas:
  estrutura, dados, constraints, índices, DDL, cabeçalho e corpo.
- Editar, compilar e dropar objetos são ações explícitas; o Explorer é
  atualizado após DDL.
- Diagramas (DER, joins de views e chamadas PL/SQL) usam metadados read-only e
  mantêm navegação/histórico próprios.

### 2.6 Objetos inválidos

- O modal da SQL Window lista `USER_OBJECTS` com `STATUS = 'INVALID'` na sessão
  da aba (SELECT não commita) — sempre o schema do usuário conectado, mesmo
  após `ALTER SESSION SET CURRENT_SCHEMA`. Disponível para todos os tipos de
  conexão (normal, SYSDBA ou SYSOPER).
- Cada item exibe o ícone do tipo (mesmo catálogo do Explorer), nome, tipo,
  `LAST_DDL_TIME` e o primeiro erro de `USER_ERRORS` (linha + texto). O rótulo
  é "última compilação": o Oracle não atualiza a data quando o objeto só é
  invalidado por dependência. Views, sinônimos e MViews podem não ter linha em
  `USER_ERRORS` e mostram um aviso neutro.
- "Compilado por" é **best-effort**: o dicionário padrão não guarda o OSUSER de
  quem compilou. A consulta a `DBA_AUDIT_TRAIL` (último `ALTER`/`CREATE`
  bem-sucedido do owner, restrito aos nomes inválidos) só roda quando o usuário
  tem acesso; sem auditoria ou sem permissão a linha mostra apenas a data.
- "Compilar todos" e a compilação individual rodam em **sessão transitória**
  própria (nunca a transação da aba), com prompt de senha quando não há senha
  salva. A compilação usa `ALTER <tipo> ... COMPILE` por objeto — em até 3
  passadas, reconsultando os inválidos a cada passada — em vez de
  `DBMS_UTILITY.COMPILE_SCHEMA` (o Oracle bloqueia no schema SYS com
  ORA-20001). Tipos compiláveis: PACKAGE, PACKAGE BODY, PROCEDURE, FUNCTION,
  TRIGGER, TYPE, TYPE BODY, VIEW e MATERIALIZED VIEW; SYNONYM é listado, mas
  não tem ação de compilar.
- Não há auto-refresh: a lista atualiza ao abrir, no botão Atualizar e após
  qualquer compilação. Clicar em um item fecha o modal e abre o objeto pelo
  fluxo do Explorer (Program Window para PL/SQL; detalhe/fonte para os demais).

## 3. UI e design

- O design system, tipografia, cores, componentes e movimento estão em
  [`DESIGN.md`](DESIGN.md).
- O modelo de conexões, cores, pastas e diálogos está em
  [`CONNECTIONS.md`](CONNECTIONS.md).
- Cor nunca é o único indicador de estado; foco de teclado e `aria-*` são
  obrigatórios.
- Preferências de aparência e formatos de dados são aplicadas por tokens e
  validadas por esquema.

## 4. Documentação

- [`README.md`](../README.md) — visão geral, setup, build e testes.
- [`AGENTS.md`](../AGENTS.md) — regras de implementação e invariantes.
- [`DESIGN.md`](DESIGN.md) — design system.
- [`CONNECTIONS.md`](CONNECTIONS.md) — modelo de conexões.
- [`thick-client/`](thick-client/) — thick mode, Instant Client e empacotamento.
- [`plsql-debugger/`](plsql-debugger/) — PRDs e documentação do debugger.

## 5. Registro de decisões recentes

- **2026-11-16 — Conexões ativas:** painel com filtros, auto-refresh, detecção
  de bloqueios e Kill Session protegido.
- **2026-11-21 — Grid virtualizado:** paginação por cursor, 200 linhas por
  página e preservação da ordenação ao anexar páginas.
- **2026-12-09 — Preferências v3:** temas, formatos de dados e keymap
  versionados.
- **2026-12-10 — Filtros e ordenação de sessões:** filtro de usuário aceita
  `username` e `osuser`; todas as colunas de dados são ordenáveis em 3 estados.
- **2026-12-10 — G2 render do diagrama:** o layout base é memoizado e separado
  das posições manuais; posições reutilizam cards não movidos e recalculam apenas
  as arestas. A animação de entrada ocorre só no primeiro paint, então cards que
  voltam do culling não reanimam.
- **2026-12-10 — G3 seleção, cópia e freeze:** o grid tem seleção retangular
  (clique/arraste, Shift+clique, Shift+setas e Ctrl+A), cópia TSV/CSV com ou sem
  cabeçalho (`Ctrl+C`, `Ctrl+Shift+C` ou menu Copiar) e congelamento de colunas
  até o cursor com `position: sticky`; o rownum acompanha o freeze.
- **2026-12-10 — G4 exportação por cursor:** quando há cursor aberto, o menu de
  exportação envia `sessionId`/`cursorId` e o main itera o `ResultPager` em
  páginas, sanitiza cada lote e grava em streaming, sem enviar as linhas pelo
  IPC. O progresso vai por `results:exportProgress`; `results:cancelExport`
  aborta a escrita, remove o `.part`, fecha o cursor e o grid limpa `more`.
- **2026-12-10 — G5 fase 1 (tokenizer e ObjectRef):** o tokenizer Oracle
  compartilhado vive em `electron/sqlTokenizer.ts` e é usado por `editShape` e
  `sqlAliases`; `ObjectRef { owner, name, type, subname? }` é o tipo único em
  `src/types/objectRef.ts`, adotado por Explorer, editor e navegação. A URI
  sintética carrega `subname` em `?sub=`. O Command Window fica para a fase 2.
- **2026-12-10 — G5 fase 2 (Command Window):** novo tipo de aba com
  `command` no `SessionTab` e sessão Oracle própria (`role: 'command'` no
  `connections:open`, ação "Command Window" no `v$session`). O console reutiliza
  o executor de scripts, o splitter stateful e as guardas de transação/commit da
  aba; não cria conexão global. O recorte é SQL/PL/SQL, `EXEC`, `DESCRIBE`,
  `SET/SHOW SERVEROUTPUT`, `PROMPT`, `CLEAR`, `COMMIT`, `ROLLBACK` e `HELP`.
  O parser, o registro de comandos (`commandId`/aliases/uso), a formatação e o
  histórico são módulos puros em `src/commandWindow/`; o `DESCRIBE` resolve o
  tipo em `ALL_OBJECTS` e usa `ObjectRef` (owner/name/subname) para colunas
  (`ALL_TAB_COLUMNS`) ou argumentos (`ALL_ARGUMENTS`/`ALL_PROCEDURES`), listando
  todas as sobrecargas e preservando a caixa de identificadores citados.
  `SET SERVEROUTPUT OFF` só oculta a exibição no console — o main continua
  coletando DBMS_OUTPUT para PL/SQL; a semântica de não coletar fica pendente.
  O histórico é volátil e por aba; `IDENTIFIED BY` e `CONNECT user/senha` nunca
  entram nele, e o transcript redige a credencial. `COMMIT`/`ROLLBACK` passam
  pelas mesmas guardas da IDE (confirmação configurável, LOBs e edição em voo).
  `#N` e o "voltar para a última SQL Window" ignoram a Command Window; o SELECT
  mostra a primeira página e avisa quando há mais linhas, sem criar grid. A aba
  é aberta pelo botão `Command` da SQL Window, pelo botão de terminal na barra
  de abas ou por `Ctrl+Shift+N`.
- **2026-12-14 — guard da instalação do Electron:** o postinstall do electron@33
  (`extract-zip` → `yauzl` → `fd-slicer`) trava no Node 26: a extração para em
  ~400 KiB, o processo sai com código 0 e `dist/` fica incompleto, sem
  `path.txt`; a mensagem "Electron failed to install correctly" induz a apagar
  `node_modules` e o erro volta no próximo install. `build:electron` passa a
  rodar `scripts/ensure-electron.mjs`, que detecta o estado incompleto e
  reextrai o ZIP já validado no cache do `@electron/get` usando `unzipper` (sem
  `fd-slicer`), regravando `path.txt`; com a instalação íntegra é no-op. Sem
  cache, falha com a URL do release e aceita `OCTOBASE_ELECTRON_ZIP` para
  reparo manual. O instalador oficial continua sendo a fonte do ZIP/checksum.
- **2026-12-14 — G1 (decomposição do App):** `src/App.tsx` caiu de 12.266 para
  ~2.500 linhas. Tipos e helpers vivem em `src/app/` (`types`, `helpers`,
  `objectMeta`, `pure`, `useStatusFeed`); o grid em `src/results/ResultGrid.tsx`
  e `gridModel.ts`; detalhe em `src/results/ObjectDetailView.tsx`; fonte/programa
  em `src/editor/SourceView.tsx`, `ProgramWindow.tsx`, `useProgramController` e
  `useSqlDocuments`; abas em `src/sessions/SessionTabBar.tsx` e
  `useTabsController`; chrome/mounts em `src/app/AppChrome.tsx` e `AppMounts.tsx`;
  Explorer, debug, conexões e resultados em controladores injetados
  (`createExplorerController`, `createDebugController`,
  `useConnectionsController`, `createResultsController`); completion em
  `src/editor/useCompletion.ts`. O render principal permanece no App de
  propósito: o view-model teria 87 campos e a extração custaria a tipagem sem
  ganho de isolamento (superado pelo G2 de 2026-12-16, que extraiu o render
  para `AppView` com `AppViewModel` tipado). `electron/tests/app-structure.test.js`
  trava o teto de linhas e a existência dos módulos; qualquer novo domínio deve sair do
  App, não voltar para ele. A ordem dos hooks foi preservada por hooks/fábricas
  chamados na posição original; dependências cruzadas tardias (ex.:
  `refreshAfterExecution` no `runCommandWindow`) usam refs estáveis. O smoke
  opt-in `npm run test:g1-ui` (Electron/CDP + Oracle de testes) conecta pela UI,
  expande TABLE no Explorer, digita um SELECT no Monaco, executa e confere o
  grid; roda com `xvfb-run -a npm run test:g1-ui`.
- **2026-12-16 — Bloco P (limpeza e ruído):** imports/locais mortos removidos
  após o G1 (incluindo campos de deps não usados nos controladores) e o
  typecheck com `--noUnusedLocals` fica limpo. Três deps reais corrigidas:
  `ResultGrid.commitCell` inclui `edit`; os trampolins estáveis
  `openSqlFileStable`/`saveSqlFileStable` leem refs atualizadas no render; o
  fallback de subprogramas do `DebugParamsDialog` é um array estável. O
  `Monaco 0.52` (WordHighlighterContribution) cancela um `Delayer` no
  `onDidChangeModel` e rejeita `CancellationError` sem handler ao trocar de
  modelo; `src/main.tsx` filtra apenas `name/message === 'Canceled'` no
  `unhandledrejection` (rever quando o Monaco for atualizado). O ESLint agora
  cobre `scripts/**/*.cjs`.
- **2026-12-16 — G1-main (decomposição do processo principal):**
  `electron/main.ts` caiu de 6.119 para ~190 linhas e ficou só com o wiring do
  processo (single instance, `whenReady`, shut down com Commit/Rollback e
  imports de efeito). O registro IPC validado (origem + schema M18) vive em
  `ipcRegistry.ts`; o shell Electron em `appShell.ts` + `appState.ts`; o
  debugger em `debug/debugMain.ts`; as sessões Oracle em `oracleSessions.ts`,
  `sessionLifecycle.ts`, `sessionIdentity.ts` e `connectionRuntime.ts`; o
  Explorer em `explorerService.ts`; o catálogo/detalhes de objetos em
  `objectCatalog.ts`; e os canais IPC por domínio em `executionIpc.ts`,
  `editIpc.ts`, `oracleMetadataIpc.ts`, `sessionOpsIpc.ts`, `explorerIpc.ts`,
  `codeAssistantIpc.ts`, `compileIpc.ts`, `sqlFilesIpc.ts` e
  `connectionsIpc.ts`. O main permanece como compositor de propósito: os
  módulos de IPC registram os handlers no load e o `appShell` importa o
  `debugMain`, preservando a ordem de registro e o boot. O teste
  `electron/tests/main-structure.test.js` (`test:main-structure`) trava o teto
  de 260 linhas, proíbe `handleIpc`/domínios no main e exige os marcadores dos
  módulos extraídos. Nenhum canal, payload ou semântica de sessão/transação
  mudou.
- **2026-12-16 — Bloco M (performance e cobertura):** o runtime local do Monaco
  (`edcore.main`, ~3,3 MB) saiu do boot: `src/editor/monacoLoader.ts` carrega o
  chunk sob demanda e configura o loader; `src/editor/MonacoEditor.tsx` adia a
  montagem do `<Editor>` para depois do primeiro paint/ocioso e mostra o
  skeleton; os cinco editores usam o wrapper. O Vite separa `monaco-sql`
  (tokenizer SQL, 18 KB), `monaco-langs` (xml/html, sob demanda), `vite-helper`
  (`__vitePreload`) e o chunk `monaco` dinâmico; `electron/tests/monaco-lazy.test.js`
  trava o arranjo (o teste falha se algum arquivo voltar a importar `Editor` ou
  `edcore.main` estaticamente). As interfaces de dependências dos controladores
  passaram a compor tipos compartilhados em `src/app/types.ts` (`TabRefs`,
  `StatusDeps`, `BusyConnectionDeps`, `TabStoreSetters`, `ConfirmSetters`,
  `PwSetters`, `SetState`). O smoke opt-in `npm run test:g3-ui` cobre
  paginação/sort/DBMS/DDL/transação com diálogo (`confirmCommitRollback=true`)/
  Command Window; a medição de 10k linhas (50 páginas) deu ~22 ms/página e
  ~13 ms para sort local das 10k, com orçamento de 1500 ms por operação.
- **2026-12-16 — G2 (render do App em AppView tipado):** o JSX principal saiu
  de `src/App.tsx` para `src/app/AppView.tsx`, com `AppViewModel` explícito
  agrupado em slices (`preferences`, `shell`, `workspace`, `program`,
  `dialogs`) e sem `any`/imports de hooks de estado no view. O App continua
  orquestrando estado, efeitos, controladores e refs e passa
  `<AppView vm={viewModel} />`; componentes de UI, ícones, diálogos lazy e
  helpers de apresentação são importados pelo AppView. `App.tsx` caiu para
  ~1.590 linhas; `electron/tests/app-structure.test.js` baixou o teto para
  1.750 linhas, proíbe markup do shell (`app`, `topbar`, `shell`) no App,
  exige `<AppView vm={viewModel} />`, os marcadores do contrato e que o
  AppView não use hooks de estado/efeito. `verify-brand-assets` passou a
  conferir `<BrandMark>` no AppView. Nenhum DOM, IPC ou comportamento mudou.
- **2026-12-16 — G3 (suíte E2E com fixtures versionadas):** criada a suíte
  estruturada em `scripts/e2e-suite.mjs` com fixtures JSON versionados
  (`version: 1`) para DML, DDL, compile e debug em
  `scripts/e2e/fixtures/*.json`. O runner sobe o Electron real, usa o
  `window.api` (renderer → preload → IPC → main → Oracle) e executa passos
  declarativos (`sql`, `compile`, `objectDrop`, `debug`), com `cleanup`
  idempotente antes/depois de cada cenário, sessão própria por cenário e
  teardown de debug/sessões em falha. O debug resolve breakpoints por marcador
  de linha no `ALL_SOURCE` e cobre preflight, continue, step over, variáveis,
  backtrace e stop (`targetClosed`/`supervisorClosed`). O relatório JSON
  (padrão `.tmp/e2e/report.json`, ou `--report`) inclui tempos/evidências e
  `rendererErrors`; exit codes 0 (ok), 1 (falha) e 2 (config/fixture inválida).
  O runner aceita conexão salva (`OCTOBASE_E2E_CONNECTION`, padrão
  `Oracle Docker`) ou modo credenciais por ambiente
  (`OCTOBASE_E2E_USER/PASSWORD/CONNECT`) com perfil temporário
  `.tmp/e2e/userdata`, permitindo execução agendada sem perfil local; senha
  nunca é impressa nem gravada no relatório. O contrato puro de fixtures
  (`scripts/lib/e2e-fixtures.mjs`: validação, filtros, interpolação,
  parseConnectTarget) é coberto por `test:e2e-fixtures` no `npm test`; o runner
  opt-in é `npm run test:e2e` e o agendamento (cron/self-hosted) está
  documentado em `scripts/e2e/README.md`. Nenhum SQL do produto foi duplicado:
  os passos usam os handlers reais de IPC.
- **2026-12-16 — G4 (instrumentação contínua de performance):** o probe de
  `src/debug/renderMetrics.ts` deixou de ser exclusivo de DEV e passou a ser
  instrumentação contínua no build de produção: expõe `window.__octobasePerf`
  (e o alias `window.__renderProbe`) a partir de `src/main.tsx`, com contagem
  de renders sempre ativa (`App`, `ConnectionSidebar`, `ExplorerPanel`,
  `SqlWorkspace`, `ResultsPanel`) e custo de um `Map` por render. O probe agora
  registra marcos (`boot.start`, `boot.app-mount`, `boot.store-ready`,
  `boot.ready`), timings com `count/last/max/total/overBudget` e violações de
  orçamento em `snapshot().violations`. Orçamentos centrais em
  `PERF_BUDGETS`/`METRIC_BUDGETS`: boot do renderer (desde a navegação até
  store + status do Oracle Client) 2000 ms, execução de query 1500 ms e
  carregamento de página 1500 ms. `useTabsController` registra
  `query.execute` (sucesso e erro) e `query.page`; `App` registra `boot.ready`.
  O smoke `test:g3-ui` passou a esperar `boot.ready` e falha se boot/query/
  página excederem o orçamento ou se houver violação no probe contínuo,
  mantendo os orçamentos de página/sort por parede. `render-metrics.test.js`
  cobre agregação, relógio injetável, marcos, idempotência de `start` e
  detecção de over-budget. Nenhum contrato IPC/schema foi alterado.
- **2026-12-16 — Bloco P (2ª rodada):** `ResultGrid` memoiza `cols`/`colsKey`
  e `kindOf` (`useCallback` com `metaOf`/`nums`), desfazendo a recriação de
  dependências a cada render e estabilizando o handler de cópia e o `useMemo`
  de ordenação; `resetToken ?? rows` virou `resetKey`. `PerfProbe.start()`
  fecha sobre `record` local (não depende mais de `this`, então `start`
  desestruturado funciona; teste adicionado). A triagem de
  `react-hooks/exhaustive-deps` eliminou os 58 avisos: deps estáveis
  (refs/setters/callbacks memoizados) foram incluídas, `useProgramController`
  recebeu as deps reais, `ProgramWindow` extraiu `unitKey` e capturou
  `hoverCache` no cleanup, `DebugInspector` usa `onFatalDebugRef` no backtrace,
  `SchemaDiagram` inclui `diagram.variant` nas deps estreitas e `AppMounts`
  evita depender de `debug.current`; exceções intencionais (assinatura única
  de store/refs sincronizados a cada render) têm `eslint-disable` com
  justificativa. A regra `react-hooks/exhaustive-deps` passou de `off` para
  `error` no ESLint. Documentado que smokes/E2E não podem rodar em paralelo
  nem com o app aberto por causa do lock de instância única do Electron
  (`scripts/e2e/README.md` e README). Nenhum comportamento de UI/negócio mudou.
- **2026-12-16 — Bloco M (2ª rodada):** (M1) o harness CDP/Electron virou
  `scripts/lib/cdp-harness.mjs` (`Cdp`, `waitFor`, `waitForTarget`,
  `spawnElectron`, `stopElectron` com SIGTERM→SIGKILL, `electronEnv` com o
  Instant Client e `assertClientPresent`), importado pelos 6 smokes
  (`g1-ui`, `g3-ui`, `debug-ui`, `view-model-ui`, `call-graph-ui`,
  `e2e-suite`); o timeout do CDP agora aponta o lock de instância única.
  (M2) helpers puros do G1-main ganharam módulos testáveis:
  `compileText.ts` (`COMPILABLE_SOURCE_TYPES`, `normalizeCompileType`,
  `startsWithCreate`, `cleanCompileDdl`), `dropDdl.ts`
  (`oracleQuotedIdent`, `DROP_DDL_TYPES`, `buildDropDdl`), `sessionErrors.ts`
  (`oracleMessage`, `sessionKillError`), `sessionText.ts`
  (`truncateOracleText`, `connectionFingerprint`, reexportados por
  `oracleSessions.ts`) e `cursorRequest.ts` (`cursorRequest`, `cursorFailure`,
  `isCursorBusy`); `test:main-helpers` cobre todos e revelou/corrigiu um bug de
  `startsWithCreate` com comentário seguido de newline. (M3) o draft do modo
  credenciais virou `buildConnectionDraft` em `scripts/lib/e2e-fixtures.mjs`
  (testado) e o `test:e2e` no modo `OCTOBASE_E2E_USER/PASSWORD/CONNECT` foi
  executado de ponta a ponta contra um usuário Oracle temporário (7 cenários
  passando; usuário removido ao final). (M4) orçamentos unificados em
  `PERF_BUDGETS`/`METRIC_BUDGETS`: `sortMs`/`query.sort` adicionados (medido
  no `ResultGrid`), e o `test:g3-ui` deixou de ter constantes de budget
  próprias — lê `snapshot().budgets` e cobre boot/query/página/sort. (M5)
  `scripts/debug-poc.mjs` (POC descartável de 3.291 linhas) foi aposentado; a
  cobertura viva fica em `scripts/debug-smoke.mjs`, `scripts/debug-ui-smoke.mjs`
  e `electron/tests/debug-*.test.js`, e as referências em
  `docs/plsql-debugger/` e `scripts/setup-debug-test.sql` foram atualizadas.
- **2026-12-16 — G2 (2ª rodada — contratos IPC tipados):** payloads e respostas
  de resultados/execução/LOBs/edição, compilação/drop e debugger PL/SQL agora
  têm contrato compartilhado em `electron/ipcApiTypes.ts`; preload e
  `src/types/octobaseApi.ts` usam os mesmos tipos (o preload não importa `src/`
  para não mudar o rootDir do build Electron, e `src/types/preloadContract.ts`
  continua travando o alinhamento no typecheck). O `electron/ipcSchema.ts`
  permanece como guarda runtime dos argumentos e passou a validar
  `objectAction.cascade` como enum `constraints|force` (antes aceitava
  qualquer booleano, divergindo de `DropCascadeMode` e do Explorer; coberto em
  `test:ipc-schema`). `debugController` ganhou guarda `tab?.debug` antes de
  acessar `connectionId`; canais fora do recorte inicial mantêm o contrato
  legado até as próximas fases. Nenhum canal, payload em runtime ou semântica
  de sessão mudou.
- **2026-12-16 — G1 (2ª rodada — E2E de UI versionada no runner):** criados
  page objects reais do renderer em `scripts/e2e/ui-page.mjs` e fixture
  versionada `scripts/e2e/fixtures/ui.json` (`op: ui`) no mesmo runner
  `test:e2e`, com relatório JSON, isolamento por reload do renderer e cleanup
  de objetos. Cenários cobrem conexão+Explorer, SELECT FOR UPDATE com edição
  in-cell (valor + transação pendente), preview de CLOB pelo visualizador e
  início/encerramento de debug de procedure pelo Program Window (menu do
  Explorer → diálogo de parâmetros → toolbar). O filtro do Explorer é
  client-side sobre o já carregado; o page object pressiona Enter para
  reconsultar o dicionário e achar objetos criados no passo SQL. O indicador
  de transação pendente é lido no Commit da topbar (`.btn--ok.is-pending`),
  porque a barra de abas só aparece com mais de uma janela; o rótulo de LOB
  esperado inclui o formato real `<CLOB · N caracteres>`. O validador de
  fixtures e `test:e2e-fixtures` cobrem a nova ação/domínio; `scripts/e2e/README.md`
  documenta os passos `ui`. Nenhum comportamento do produto foi alterado.
- **2026-12-16 — Regra de cobertura (todo código tem teste):** auditamos os
  módulos-fonte que não eram compilados por nenhum script de teste e cobrimos
  os helpers puros restantes, que agora têm prova de eficácia direta na
  regressão unitária (`npm test`, sem Oracle/Electron). Novos scripts:
  `test:pure-helpers` (`app/pure.ts`, `explorer/limits.ts`,
  `services/beautifier.ts`, `connections/colors.ts`, `diagram/joinPositions.ts`,
  `diagram/viewJoinCache.ts`), `test:monaco-keymap` (`editor/monacoKeymap.ts` —
  mapeamento de acordes + ciclo de vida das actions com Monaco falso),
  `test:object-meta` (`app/objectMeta.ts`, `explorer/canonical.ts`,
  `editor/sourceType.ts`), `test:palette-builder` (`theme/paletteBuilder.ts` —
  contraste ≥ 4.5:1 e artefatos), `test:package-members`
  (`electron/packageMembers.ts` — parser do spec de package),
  `test:row-sanitize` (`electron/rowSanitize.ts` — Date→ISO/Buffer→hex/LOB
  intacto), `test:grid-model` (`results/gridModel.ts`),
  `test:number-fetchers` (`electron/numberFetchers.ts` — NUMBER→STRING),
  `test:object-catalog` (`electron/objectCatalog.ts` — rótulo de tipo, tabelas
  do FROM/JOIN, colunas FK numéricas, colunas/propriedades, START WITH) e
  `test:ipc-registry` (`electron/ipcRegistry.ts` — origem confiável file:// vs
  URL do Vite). Os
  controladores/IPC e componentes React continuam cobertos pelos smokes/E2E
  (que exercitam o caminho real renderer→preload→IPC→Oracle). A regra passa a
  valer para código novo: nenhum módulo entra sem um teste que prove o
  comportamento esperado.
- **2026-12-16 — Debugger: correção de bind NUMBER e E2E de stepping/retorno:**
  (bug) o bind de parâmetro NUMBER IN/IN OUT no `buildTargetCall` enviava o
  valor como texto (para preservar os 38 dígitos) com `type: oracledb.NUMBER`;
  o oracledb ≥ 6 rejeita `type: NUMBER` com valor string (`NJS-011: bind value
  and type mismatch`), derrubando o Start de qualquer subprograma com parâmetro
  numérico. O bind passou a ser `type: oracledb.STRING` (com `maxSize` 128 no
  IN OUT), deixando o Oracle converter implicitamente no parâmetro NUMBER —
  mantém a precisão e o retorno/OUT inalterados. `test:debug-session` foi
  atualizado para o novo shape. (teste) a suíte E2E de debug ganhou
  `debug-step-into-out` (Step Into entra na filha com `reason_enter`=6 e Step
  Out volta ao chamador com `reason_finish`=8) e `debug-function-return-out`
  (FUNCTION com IN NUMBER, inspeção de parâmetro e `returnValue`), cobrindo os
  comandos de stepping e o retorno de função ponta a ponta. O runner
  `scripts/e2e-suite.mjs` agora resolve `returnType`/subprograma via
  `debug:params` para FUNCTION/PACKAGE, aceita marcador de breakpoint em outro
  objeto (`sourceName`/`sourceOwner`/`sourceType`) e valida `returnValue`/
  `outValues` nas ações de continue/step. (performance) `test:sql-perf`
  adiciona regressão de complexidade (splitter de script 20k, tokenizer 50k
  colunas e backtrace 50k frames) com orçamento folgado de 2s para pegar
  regressões O(n²). Nenhuma mudança de comportamento fora do bind de debug.
- **2026-12-16 — Localidade em Formatos de dados:** a página ganhou um combo
  fixo no topo com 12 localidades curadas (`pt-BR`, `en-US`, `en-GB`, `es-ES`,
  `es-MX`, `fr-FR`, `de-DE`, `it-IT`, `pt-PT`, `ja-JP`, `zh-CN`, `ru-RU`).
  `DataFormats` ganhou `locale` (default `pt-BR`) e `Preferences` subiu para
  `version: 5`; v4 migra preservando máscaras e recebe `pt-BR` (o bootstrap do
  `index.html` passou a descartar apenas `version > 5`). Escolher localidade
  repõe as cinco máscaras (DATE/TIMESTAMP/TZ/LTZ/NUMBER) com os presets da
  localidade e continua editável; quando diverge do preset o combo mostra
  `Personalizado` com a localidade-base. O combo reutiliza o `Combobox` em
  modo somente-seleção (lista em portal com tokens; sem `<select>` nativo, cujo
  popup ignora os temas escuros). A formatação usa `Intl` cacheado por
  locale para nomes de mês/dia, caixa e separadores decimal/milhar; `X` (data)
  e `G`/`D` (número) seguem esses separadores. Presets: data/hora localizadas,
  `XFF6` antes do meridiano, `TZR` no fuso e `FM999G999G999G999G990D00` no
  NUMBER; "Restaurar padrões do Oracle" repõe as máscaras canônicas com
  `locale: 'pt-BR'`. Moeda não tem formato separado (o Oracle não separa
  currency de NUMBER) e não há derivação automática de máscaras via `Intl`.
  Testes em `test:data-formats`, `test:preferences`, `test:formats-page-ui` e
  `test:grid-model`; o fallback `asDate` do grid também segue a localidade.
- **2026-12-16 — DESC/DESCRIBE na SQL Window:** `DESC objeto`/`DESCRIBE objeto`
  é sintaxe SQL*Plus e o driver devolvia ORA-00900 ao recebê-lo cru. O parser
  compartilhado em `electron/sqlDescribe.ts` reconhece o comando no início do
  statement (com comentários iniciais e `;` final) e resolve o alvo pelo mesmo
  vocabulário `ObjectRef` da Command Window. A execução (`oracle:executeScript`
  e `oracle:execute`) roda apenas consultas read-only ao dicionário
  (`ALL_OBJECTS`, `ALL_TAB_COLUMNS`, `ALL_ARGUMENTS`/`ALL_PROCEDURES`), sem
  alterar transação/schema, e devolve o resultado como grid (`COLUNA`, `TIPO`,
  `OBRIGATÓRIO`, ou argumentos/subprogramas) com o SQL original preservado no
  histórico. Schema omitido usa o schema corrente rastreado da sessão. A
  Command Window reutiliza o mesmo núcleo estruturado e continua formatando o
  transcript. Cobertura em `test:sql-describe`, `test:command-window` e
  `test:statement-outcome`.
- **2026-12-17 — Precisão de NUMBER nas máscaras:** (bug) o preset de
  localidade `FM999G999G999G999G990D00` aplicava as duas casas da máscara a
  qualquer NUMBER, então um campo `NUMBER` sem precisão com valor `1` aparecia
  como `1,00`. `formatCellValue` passou a derivar a escala do tipo e passá-la a
  `formatNumberMask`: `NUMBER(p,s)` usa `s` casas (escala 0 para `NUMBER(p)`),
  `NUMBER` sem precisão e `FLOAT`/`BINARY_*` usam as casas do próprio valor
  (`null` em `numberScaleForType`), e máscara sem `D` continua inteira. A
  máscara segue definindo agrupamento, sinais, limites e a presença do
  separador decimal; a prévia de Formatos de dados continua usando as casas da
  máscara. Coberto em `test:data-formats` (célula e exportação, pt-BR/en-US).
- **2026-12-17 — Saída PL/SQL na SQL Window:** execução PL/SQL bem-sucedida
  (`EXEC pr_mensagem`, bloco anônimo etc.) não exibe mais o card “PL/SQL
  concluído com sucesso” na aba Resultados; o sucesso fica indicado pela aba de
  execução e pela saída (DBMS_OUTPUT). Erros continuam no bloco `stmt__error`, e
  o feedback textual compartilhado segue disponível para Command Window e status
  bar (`statementFeedback` intacto; a decisão da aba vive em
  `resultSuccessFeedback`). A área de saída `.exec__output` passou a ser flexível
  e ocupa a altura disponível da região de resultados, com rolagem interna em
  `.exec__output-pre` quando o conteúdo excede. Coberto em
  `test:statement-feedback`; `docs/DESIGN.md` atualizado.
- **2026-12-17 — Categoria Jobs no Explorer:** o Explorer ganhou o grupo
  sintético `JOB` ("Jobs"), no fim da árvore, unificando jobs do scheduler
  (`USER_SCHEDULER_JOBS`) e legados (`USER_JOBS`). `*_OBJECTS` deixa de listar
  `JOB`/`SCHEDULER JOB` (evita duplicação); a contagem e o filtro de nome (INSTR)
  somam as duas views. Os jobs legados usam `to_char(job)` como nome e
  `broken='N'` como habilitado; o estado visual é um glifo de 12px no fim da
  linha — check `--ok` (habilitado/agendado), X `--danger` (desabilitado) e
  play `--warn` (em execução) — com o estado completo no `aria-label`/`title`
  da linha: forma + cor, nunca cor sozinha (DESIGN §2/§7), sem cápsula textual
  repetida que roubava largura do nome. Clique abre Propriedades + Script (DDL via
  `DBMS_METADATA` `PROCOBJ` para scheduler; `dbms_job.isubmit` reconstruído
  para legado). Jobs legados no Oracle 19c+ aparecem como wrappers
  `DBMS_JOB$_<n>` no scheduler e são excluídos dessa fonte para não duplicar
  lista/contagem. O menu de contexto oferece Habilitar/Desabilitar conforme o
  status e Forçar execução; ações rodam numa **sessão transitória própria**
  (conexão separada, com prompt de senha quando falta senha salva), nunca na
  sessão/transação da aba — `DBMS_SCHEDULER` e `DBMS_JOB` confirmam a transação
  corrente implicitamente — e o executor faz commit na sessão transitória
  (necessário para `DBMS_JOB.BROKEN`). Binds `:name` / `:job` numérico; legado
  Habilitar/Desabilitar preservam `NEXT_DATE` via bind `:next_date`. Forçar
  execução relê o estado no banco e recusa job desabilitado sem alterar nada;
  `RUN_JOB(..., use_current_session => false)` é assíncrono; `DBMS_JOB.RUN` é
  síncrono. A busca por nome com `%`/padrão inclui as linhas de jobs. Cobertura
  em `test:explorer-jobs`, `test:ipc-schema`, `test:object-catalog`,
  `test:object-meta` e `test:view-model-tabs`.
- **2026-12-17 — Toolbar da SQL Window só com ícones (exceto Executar):** a barra
  de ações da SQL Window mantém apenas **Executar** com rótulo + atalho (CTA
  primário). Abrir, Salvar, Recall, Normalizar formatação, Modelo, Command e
  Sessões usam `ActionButton` icon-only (30×30), com rótulo/atalho no
  `title`/`aria-label` e `aria-keyshortcuts` no atalho; Parar continua icon-only
  em `danger` durante a execução. O `Salvar` mostra o badge `*` quando o arquivo
  está alterado (mesma convenção do nome na meta do painel). `Recall` ganhou o
  glifo `IconHistory` para não compartilhar o terminal do `Command`. A mudança
  segue o padrão já usado na toolbar de debug (DESIGN §4) e libera ~300px da
  linha do cabeçalho; `Executar` mantém o rótulo (e2e/smoke continuam achando pelo
  texto), e `scripts/g3-ui-smoke.cjs` passou a localizar botões também por
  `aria-label`/`title`.
- **2026-12-17 — Objetos inválidos:** novo botão na toolbar da SQL Window, para
  todos os tipos de conexão, abre um modal com os objetos inválidos do schema do
  usuário (`USER_OBJECTS`) com ícone/tipo, nome, última compilação
  (`LAST_DDL_TIME`), OSUSER best-effort via `DBA_AUDIT_TRAIL` (o dicionário não
  guarda quem compilou) e o primeiro erro de `USER_ERRORS`. Compilar individual
  e "Compilar todos" rodam em sessão transitória com `ALTER ... COMPILE` por
  objeto em até 3 passadas — incluindo VIEW/MATERIALIZED VIEW; o
  `DBMS_UTILITY.COMPILE_SCHEMA` falha no schema SYS (ORA-20001). Refresh é
  manual e clicar no item abre o objeto pelo fluxo do Explorer. Cobertura em
  `test:invalid-objects`, `test:compile-ddl`, `test:invalid-core`,
  `test:invalid-objects-ui`, `test:ipc-schema` e `test:main-structure`.
- **2026-12-17 — Bloco P da varredura UI/UX (correções pontuais):** aplicadas as
  correções P1–P80 do plano `octobase-uiux-scan` (bugs, performance, a11y e
  divergências do design system). Decisões locais tomadas na execução:
  - P80 manteve `font-size: 10.5px` no cabeçalho do grid (DESIGN §4: labels
    uppercase 10.5px); a declaração duplicada `font-size: var(--fs-num)` foi
    removida, não a 10.5px.
  - P71: os dots de status do debug são estáticos (cor de estado + rótulo), sem
    pulso de escala — spinner circular continua banido; o micro-loop sancionado
    do dot de conexão (`--t-pulse`) permanece.
  - P48: tooltip das arestas do Modelo espera ~400ms para aparecer e fecha com
    `Escape`; P42 capa o transcript da Command Window em 1000 linhas com nota
    `Saída truncada`; P40 usa teto de 200 entradas por cache de completion;
    P41 aplica debounce de 200ms nos filtros de Conexões ativas.
  - P75 removeu a zebra do grid (DESIGN §4); P77 tokenizou o fundo/sombra do
    papel do PDF em `tokens.css` (`--pdf-page-bg`, `--pdf-page-shadow`).
  Cobertura de regressão: `npm test` (106 scripts), `npm run lint`,
  `npm run typecheck` e `npm run build`.
- **2026-12-17 — Bloco M da varredura UI/UX (M1–M15):** aplicadas as correções
  médias do plano `octobase-uiux-scan`. Decisões locais:
  - M1: `disposeTabMonacoModels` descarta no fechamento da aba todos os modelos
    com path `session-<id>.sql`, `program-<id>-*`, `source-<id>-*` e
    `detail-<id>-*` (inclusive os de Fonte/DDL); o descarte roda num macrotask
    para o editor soltar o modelo antes.
  - M3: a Fonte sincroniza o texto via `pushEditOperations` preservando cursor e
    rolagem, em vez de `value` controlado (que chamava `setValue`).
  - M4: o Modal captura o foco anterior no primeiro render, antes do `autoFocus`
    dos campos, garantindo o retorno ao gatilho.
  - M5: o diálogo de parâmetros do debug usa token de sequência por aba; fechar
    o diálogo invalida respostas em voo.
  - M7: a árvore de conexões memoiza listas derivadas e o elemento de cada
    linha/pasta; callbacks de drag/drop são estáveis via refs do estado atual.
  - M8: a tabela de Conexões ativas virtualiza acima de 80 linhas com altura
    medida da primeira linha; abaixo disso renderiza tudo.
  - M9: DDL invalida a listagem das abas SQL em segundo plano (`listedFilter`
    nulo) e só recarrega a aba ativa (e a originadora do DDL); as demais
    consultam ao ativar.
  - M10: `Cell` do grid é `React.memo` com row/coluna/handlers estáveis; links
    FK passam o objeto memorizado de `cachedLinkedQuery`.
  - M14: padrões de traço distintos por tipo de join (INNER sólida, LEFT longa,
    RIGHT curta, FULL dupla, CROSS curta, WHERE espaçada, NATURAL/USING
    intercaladas) + lista `sr-only` de relações; DESIGN.md atualizado.
  - M15: trocar localidade/restaurar padrões com máscaras customizadas pede
    confirmação via `ConfirmDialog` em portal.
  Cobertura de regressão: `test:pure-helpers` ganhou casos de literais/comentários
  no beautifier; `npm test` (106 scripts), `npm run lint`, `npm run typecheck` e
  `npm run build` verdes.
- **2026-12-17 — Bloco G da varredura UI/UX (G1–G4):** decisões estruturais:
  - G1: `TabStore` mantém `byId`/posições internas e expõe `getTab(id)`; os
    seletores de aba ativa usam índice O(1) e `useActiveTabField` compartilha a
    busca. Topbar/StatusBar/Sidebar/ConnectionSidebar passam a um seletor de
    campos com igualdade rasa; `AppView` é memoizado com view model estável por
    domínio (`useStableShallowObject`). `ConnectionSidebar` recebe a contagem de
    abas do App em vez de reselecionar todas as abas. Coberto em `test:tab-store`
    (cenário 9: `byId`/`getTab`).
  - G2: o grid expõe `role="grid"`/`columnheader`/`rowheader`/`row`/`gridcell`,
    `aria-colcount`/`aria-colindex`, `aria-activedescendant` apontando para o id
    estável da célula ativa (inclusive durante edição).
  - G3: `applySchemaDiagramPositions` reconstrói apenas arestas incidentes às
    tabelas movidas (reutilizando o objeto das não afetadas e preservando lanes);
    bounds usam os pontos das arestas (`LayoutEdge.points`); o plano de labels
    não é recalculado durante o arrasto; cards e arestas usam cache de elemento
    por deps (pan/zoom e arrasto reutilizam subárvores). Coberto em
    `test:diagram-layout` (aresta não incidente mantém identidade).
  - G4: exportação sem cursor formata em blocos de 400 linhas com
    progresso/cancelamento (`getRowsAsync`); cópia do grid serializa em chunks
    de 400 linhas e avisa seleções acima de 20.000 células antes de copiar.
  `npm test` (106 scripts), `npm run lint`, `npm run typecheck` e
  `npm run build` verdes.

- **2026-12-23 — Abas de sessão verticais na árvore de Conexões:** a tentativa
  de abas inline na topbar (`605aad4`) foi revertida (`132ad8f`) porque os
  chips empurraram os botões da direita e forçaram empilhamento. Em vez de
  disputar largura na topbar, as abas de execução viraram filhos verticais
  colapsáveis de cada conexão salva na árvore de Conexões: a linha da conexão
  ganha chevron (12px, estado só de UI, reexpandido ao abrir nova aba/ativar a
  conexão), filete vertical de 1px e linhas `.session-node` com dot na cor da
  conexão, nome do arquivo/objeto ou `SQL Window`/`Modelo`/`Command`, `#N`,
  `user@DB`/tipo, `*` de alterado, badge de debug, `TX`, `encerrada` e `×`.
  A aba ativa usa tint/filete na cor da conexão; o corpo da sidebar rola
  internamente. Reordenação continua por arrasto vertical dentro da mesma
  conexão (`localReorderToGlobal` converte o índice local para o global de
  `moveTab`/`reorderTabs`). Foram removidos `SessionTabMount`, `showTabBar`,
  `sidebar--tabbed`, `workspace--multi`, `--h-sessionbar` e a CSS da barra
  horizontal; `src/sessions/SessionTabBar.tsx` passou a renderizar as linhas
  verticais. `ConnectionSidebar` assina `tabs`/`activeTabId` (comparador de
  conteúdo) e os handlers `selectTab`/`closeTab`/`reorderTab` entram pelas
  `ConnectionActions` estáveis do App. DESIGN.md §4/§5, CONNECTIONS.md §4/§7/§11
  e `src/styles/app.css` atualizados; `test:tab-order` cobre a conversão de
  índice. Cobertura: `npm test` (106 scripts), `npm run lint`,
  `npm run typecheck`, `npm run build:electron`/`build` verdes.
- **2026-12-28 — Abas de sessão planas (sem cápsula):** as linhas `.session-node`
  perderam borda, raio e fundo de caixa — a cápsula poluía a lista densa de 26px
  na sidebar de 320px. A ativa passa a ser filete interno de 2px na cor da conexão
  + tint em gradiente (14% → 2%) + nome em texto primário + anel do dot reforçado;
  hover é lavado neutro sem borda. As bordas de estado saíram: `TX`, `*`, debug e
  `encerrada` seguem por texto/glifo, e `encerrada` fora da ativa usa lavado de
  `--danger`. `TX` e o contador de abas da conexão viraram texto mono sem pill.
  DESIGN.md §4 e CONNECTIONS.md §4 atualizados. Cobertura: `npm test`,
  `npm run lint`, `npm run typecheck` e `npm run build` verdes.
- **2026-12-28 — Plano de execução visual (Explain):** a ação **Explicar**
  (`app.explain`, `Ctrl+Shift+E`) explica a seleção ou o statement sob o cursor
  pelo canal próprio `oracle:explainPlan { sessionId, statement }`. O main lê a
  `PLAN_TABLE` estruturada (não faz parse do texto do `DBMS_XPLAN`) com um
  `STATEMENT_ID` gerado (`OCTO...`), busca o texto `DBMS_XPLAN.DISPLAY` como
  best-effort (falha vira warning) e apaga as linhas do id no `finally` (falha
  vira warning, nunca erro). `EXPLAIN PLAN` abre transação e acende `txPending`;
  nada faz commit implícito. `SET STATEMENT_ID` é literal (bind gera
  ORA-01780) e parâmetros `&nome`/`:nome` são inline como literais antes de
  explicar (`inlineSqlParameters`; o caminho normal de execução continua com
  `substituteSql` + binds). O resultado é uma aba `ScriptStatement.plan`
  renderizada por `ExplainPlanView` (árvore por `ID/PARENT_ID`, predicados em
  `<details>`, texto copiável); a cor do texto/glifo/barra/métricas segue o custo
  relativo ao maior custo do plano (≥ 2/3 alto em `--danger`, ≥ 1/3 médio em
  `--warn`, abaixo baixo em `--ok`; número e `aria-label` são o indicador
  principal) e o caminho crítico usa só o rótulo textual `crítico` +
  `aria-label`, sem cápsula vermelha na linha.
  Cobertura: `test:explain-plan`, `test:explain-plan-sql`, `test:explain-plan-ui`,
  `test:ipc-schema` (81 canais), `test:keymap`, `test:sql-parameters` e smoke
  opt-in `test:explain-plan:ui`; `npm test`, `npm run lint`,
  `npm run typecheck` e `npm run build` verdes.
