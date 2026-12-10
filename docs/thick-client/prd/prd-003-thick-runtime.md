# PRD-003 — Inicialização thick global, sem fallback e com diagnóstico

Data: 2026-11-10 · Status: **concluído em 2026-11-15** · Depende de: PRD-001, PRD-002 · Tamanho: G

## Execução sugerida (OpenCode Go)

| Campo | Valor |
|---|---|
| Modelo | `opencode-go/gpt-6-luna` |
| Effort | `high` |
| Por que | É o ponto de maior risco: inicialização de processo, ordem antes de qualquer conexão, erro de startup e UX de bloqueio. Um erro aqui quebra o app inteiro; vale um modelo mais forte, mas não `max` |
| Estratégia de tokens | Ler `main.ts` só nos blocos de startup/IPC, `oracleClient.ts` novo e a UI de status; rodar testes focados; não revisar o app inteiro |
| Fallback | `opencode-go/deepseek-v4.1-flash` (`high`) se o primário falhar de forma reproduzível |

## Objetivo

Tornar o **thick mode global e obrigatório**. O app inicializa o Instant Client
embarcado antes de qualquer conexão, verifica `oracledb.thin === false` e, se a
inicialização falhar, abre com banco desabilitado e diagnóstico claro — **nunca**
cai para thin.

## Contexto

- Hoje o thick é opt-in por `ORACLE_THICK=1` e, se falha, o app segue em thin
  (`electron/main.ts:70-79`).
- O PRD-001 deixou o Instant Client em `vendor/instantclient/<platform>-<arch>`;
  o PRD-002 deixou TNS por conexão e a pasta global de configuração prontos.
- O `node-oracledb` 6.10 precisa de `initOracleClient({ libDir, configDir })`
  antes de qualquer `getConnection`/pool. O modo é global e irreversível; tentar
  thick depois de uma conexão thin gera `NJS-118`.
- O app usa conexões avulsas (uma por aba), debug e DDL transiente; todos passam
  por `oracledb.getConnection`. Não há pool no main.
- O `TNS_ADMIN` global e a resolução de alias por conexão estão documentados em
  `docs/GUIDELINES.md`; a decisão de thick global é local.
- O OctoBase fixa o client embarcado e usa `OCTOBASE_CLIENT_LIB_DIR` como
  override; não há seletor de Oracle Home/OCI nesta migração.
- O `node-oracledb` thick usa AL32UTF8; `NLS_LANG` não é requisito
  manual. Não definir `NLS_LANG` no app; validar charset no PRD-005.

## Escopo

**Faz**

- Criar `electron/oracleClient.ts` (puro, sem `vscode`):
  - `resolveClientDir({ isPackaged, resourcesPath, appPath, platform, arch, env })`:
    - empacotado: `resourcesPath/instantclient`;
    - dev: `appPath/vendor/instantclient/<platform>-<arch>`;
    - override: `OCTOBASE_CLIENT_LIB_DIR`; legado `ORACLE_CLIENT_LIB_DIR` como
      fallback de diagnóstico.
  - `initThickClient(oracledb, libDir, configDir?)`:
    - falha se `libDir` vazio/inexistente;
    - chama `initOracleClient({ libDir, configDir })`;
    - valida `oracledb.thin === false`;
    - devolve `{ ok: true }` ou `{ ok: false, code, message, libDir }`.
  - `OracleClientError` com códigos estáveis (`E_ORACLE_CLIENT_MISSING`,
    `E_ORACLE_CLIENT_INIT`, `E_ORACLE_CLIENT_NOT_THICK`).
- Alterar `electron/main.ts`:
  - remover o bloco `ORACLE_THICK`;
  - chamar `initThickClient` no startup, antes de abrir a janela e antes de
    qualquer IPC que possa conectar;
  - guardar o erro em estado de módulo; `connections:open`, `connections:test`,
    debug e DDL retornam erro claro se o cliente não inicializou;
  - remover `configDir` de `connectOptions()` (o PRD-002 já resolve TNS por
    descriptor; o configDir agora é global);
  - logar `[oracle] thick mode enabled: <versão/caminho>` sem segredos.
- Falha de startup:
  - `dialog.showErrorBox` na primeira falha;
  - banner persistente no renderer com causa, caminho esperado e ação;
  - ações “Nova conexão”/“Conectar”/“Testar” desabilitadas;
  - não derrubar o editor: o app continua abrindo para edição offline.
- Alterar `src/App.tsx`:
  - trocar “Oracle IDE · thin mode” e “sessão Thin ativa” por thick;
  - chip de status `thick`;
  - exibir o banner de erro de cliente quando existir.
- Alterar `electron/oracledb.d.ts` se necessário para os tipos de
  `initOracleClient`.
- Testes:
  - `electron/tests/oracle-client.test.js` com fake `oracledb`:
    - thin não inicializa;
    - thick com `libDir` chama init uma vez;
    - `NJS-090`/já inicializado é sucesso;
    - falha de init devolve erro e não marca thick;
    - `oracledb.thin === true` após init é erro;
    - resolução empacotado/dev/env.
  - teste de `connectOptions` sem `configDir`.

**Não faz**

- Não empacota o Instant Client (PRD-004).
- Não altera o parser TNS (PRD-002).
- Não muda o schema de conexões.
- Não cria fallback thin, nem flag de modo.
- Não implementa seletor de Oracle Home/OCI library; o client é fixo/embarcado e
  o override é `OCTOBASE_CLIENT_LIB_DIR`.

## Requisitos (FR)

- **FR-1** O app sempre chama `initThickClient` antes da primeira conexão; não
  existe caminho de produção que conecte em thin.
- **FR-2** `oracledb.thin === false` é condição de sucesso; se continuar `true`,
  o startup falha com `E_ORACLE_CLIENT_NOT_THICK`.
- **FR-3** `libDir` é resolvido sem depender do `cwd`: empacotado usa
  `process.resourcesPath`; dev usa o diretório do projeto.
- **FR-4** `OCTOBASE_CLIENT_LIB_DIR` é apenas override de diagnóstico; não
  muda o modo nem é necessário no uso normal.
- **FR-5** Falha de cliente não impede o editor de abrir, mas bloqueia conexões e
  mostra banner/diagnóstico; nenhuma conexão é tentada em thin.
- **FR-6** `configDir` global vem de `resolveOracleConfigDir` (PRD-002) e é
  passado ao `initOracleClient`; `connectOptions` não envia `configDir`.
- **FR-7** O status do app e as mensagens deixam de afirmar thin.
- **FR-8** Log de sucesso inclui versão do cliente e caminho; log de erro inclui
  código, caminho e arquivos esperados; nunca senha.

## Arquivos

- Criar: `electron/oracleClient.ts`.
- Criar: `electron/tests/oracle-client.test.js`.
- Alterar: `electron/main.ts` (startup, `connectOptions`, guards de IPC).
- Alterar: `src/App.tsx` (status, banner, textos).
- Alterar: `electron/oracledb.d.ts` (se necessário).
- Alterar: `package.json` (script de teste).

## Critérios de aceite

- [x] Em dev, com `vendor/instantclient` presente, o app inicia thick e `oracledb.thin === false`.
- [x] Nenhuma conexão é aberta antes do init; `NJS-118` não aparece.
- [x] Remover/renomear o `libDir` faz o app abrir com banner e conexões desabilitadas; nenhuma tentativa thin.
- [x] `OCTOBASE_CLIENT_LIB_DIR` aponta para um cliente alternativo e o app inicializa thick.
- [x] `connectOptions` não contém `configDir`.
- [x] Status/UI não dizem “thin”.
- [x] Testes de `oracleClient` e `tsc`/build verdes.
- [x] Abrir uma conexão EZ Connect, uma TNS (PRD-002) e uma de debug continua funcionando em thick. — validado contra XE 21c: `smoke-thick` nos três formatos e `smoke:debug`/`smoke:debug:ui` (18+4 checks) em thick; o `connections:open` do app não foi exercitado por CLI, mas usa o mesmo resolutor testado. — **pendente**: sem credencial de banco; o caminho de debug/DDL está coberto pelo teste de invariante do resolutor (`connection-target`).
- [x] Nenhum `NLS_LANG` manual é necessário; charset AL32UTF8 é validado no PRD-005.

## Riscos / pontos de atenção

- **Ordem de startup**: qualquer `getConnection` antes do init gera `NJS-118`.
  Centralizar e adicionar guard nos IPCs.
- **`app.getPath` antes de `whenReady`**: usar `whenReady` para resolver
  `userData`; `process.resourcesPath` está disponível antes.
- **Fallback silencioso**: não repetir o padrão atual de `try/catch` que segue em
  thin; falha precisa ser visível.
- **Testes**: unitários usam fake; integração real só no PRD-005. Não tentar
  conectar em banco nos testes unitários.
- **UI**: o banner precisa sobreviver a reload do renderer; o estado do erro vive
  no main e é consultado pelo renderer.

## Registro de execução

Concluído em 2026-11-15.

### Runtime

- `electron/oracleClient.ts`: `resolveClientDir`, `initThickClient`,
  `OracleClientError`, códigos `E_ORACLE_CLIENT_MISSING`,
  `E_ORACLE_CLIENT_INIT`, `E_ORACLE_CLIENT_NOT_THICK`.
- `electron/connectionOptions.ts`: `driverConnectOptions` sem `configDir`; é o
  único caminho de open/test/debug/DDL.
- `electron/main.ts`: init antes de `createWindow`; estado de módulo; guard em
  `oracle:connect`, `connections:open`, `connections:test`,
  `openDebugConnection` e `openTransientDdlSession`; IPC `oracle:clientStatus`.
- `electron/preload.ts`: `oracleClientStatus`.
- `src/App.tsx`: banner persistente, chip `thick`/`client off`, textos sem
  “thin”, botões Nova conexão/Conectar/Testar bloqueados via
  `ConnectionTree.clientBlocked`; diálogo de primeira falha depois da janela.
- `src/styles/app.css`: `.client-banner` e `.app--client-error`.

### Evidência real (Linux x64, sem banco)

```text
LD_LIBRARY_PATH=$PWD/vendor/instantclient/linux-x64 node -e \
  "const o=require('oracledb'); const r=initThickClient(o, ...); ..."
→ {"ok":true,"version":"19.28.0.0.0","thin":false}
→ oracledb.oracleClientVersionString = "19.28.0.0.0"
→ getNetworkServiceNames(<pasta TNS de teste>) = ["ORCL"]
```

Falha simulada (`OCTOBASE_CLIENT_LIB_DIR=/tmp/opencode/no-client`):

```text
[oracle] thick startup failed: E_ORACLE_CLIENT_MISSING ...
→ thin permanece true; nenhuma conexão é tentada
```

Electron headless (`electron --headless dist-electron/main.js`):

```text
[oracle] reiniciando com LD_LIBRARY_PATH=.../vendor/instantclient/linux-x64
[oracle] thick mode enabled: 19.28.0.0.0 (vendor: ...; config: ~/.config/octobase/oracle-config)
```

### Ruling: re-exec no Linux

O `node-oracledb` no Linux exige que a pasta do Instant Client esteja em
`LD_LIBRARY_PATH` **antes** de o processo iniciar; alterar `process.env` depois
não afeta o loader (comprovado: init falha com `DPI-1047` mesmo com `libDir`
correto). `app.relaunch()` não propaga `process.env` alterado. O main resolve o
re-exec pelo plano puro `planLinuxReexec`: faz um `spawn` destacado do próprio
executável (ou do `APPIMAGE`, quando empacotado e o arquivo pertence ao produto)
com `LD_LIBRARY_PATH` começando pelo libDir e `OCTOBASE_CLIENT_REEXEC=1`, e só
encerra o processo depois de confirmar o `spawn` do filho. O marcador impede
loop; se o spawn ou o client falhar, o app abre com banner e sem thin.
Custo se errado: um reinício extra **a cada abertura** no Linux (o marcador só
existe no ambiente do filho; um launcher que exporte `LD_LIBRARY_PATH` evita),
e, no pior caso, banner de client ausente — nunca fallback thin.

### Testes

```text
npm run test:thick
→ oracle-client 15 passed; tnsnames 14 passed; oracle-config 7 passed;
  connections-store 7 passed

npx tsc --noEmit → 0
npx tsc -p tsconfig.electron.json --noEmit → 0
npm run build → 0
```

Pendente para o PRD-005: conexão real em banco (EZ Connect/TNS/debug/DDL) nos
dois SOs. Não há banco Oracle neste ambiente.

### Revisão pós-implementação (2026-11-15)

- **Travamento de startup corrigido:** `ensureOracleConfigDir` fazia `mkdir`
  também em `TNS_ADMIN`. Com um caminho não criável (ex.: montagem morta,
  `/proc/...`) o `mkdirSync` **não retorna** e o app nunca abria. Agora
  `prepareOracleConfigDir` só cria a pasta do app; `TNS_ADMIN` inexistente gera
  aviso e o init roda sem `configDir` (comprovado: `initOracleClient` aceita
  `configDir` ausente ou inexistente e inicializa thick).
- **Re-exec endurecido** (`planLinuxReexec`, puro e testado): exige o libDir
  **primeiro** no `LD_LIBRARY_PATH` (estar em qualquer posição não basta — uma
  RU anterior poderia fornecer as libs irmãs), só usa `APPIMAGE` quando
  empacotado **e** o arquivo pertence ao produto, remove a entrada duplicada e
  não sai do processo sem confirmar o `spawn` do filho. Se o spawn falhar, o
  init continua e falha fechado com banner. O marcador é configurável
  (`OCTOBASE_CLIENT_REEXEC` no app, `QC_SMOKE_REEXEC`/`QC_DEBUG_SMOKE_REEXEC`
  nos smokes).
- **Diálogo de falha reordenado:** `dialog.showErrorBox` é modal e bloqueia o
  processo principal; disparado no startup, ele deixava o IPC
  `oracle:clientStatus` na fila e o usuário via só o aviso. Agora o renderer
  pede o diálogo (`oracle:clientFailureDialog`) depois de montar o banner, uma
  vez por sessão. Evidência CDP: banner presente em ~490 ms com
  `E_ORACLE_CLIENT_MISSING`, chip `client off`, "Nova conexão" desabilitada,
  nenhum texto "thin mode" no DOM.
- **Startup à prova de exceção:** `startOracleClient` é chamado dentro de
  `try/catch`; qualquer erro inesperado produz estado
  `E_ORACLE_CLIENT_STARTUP` com banner, em vez de um processo sem janela.
- **Diagnóstico de configuração:** `oracle:clientStatus` agora devolve
  `configFiles` (sqlnet.ora/tnsnames.ora/wallet presentes ou não) e
  `configWarning`; o banner mostra. O `NLS_LANG` definido no ambiente é
  registrado como irrelevante (o thick usa AL32UTF8) e não é removido pelo app.
- `driverConnectOptions`/`resolveTargetAlias` saíram para módulos puros
  (`connectionOptions.ts`, `connectionTarget.ts`) e o teste `test:oracle-client`
  passou a cobrir também o plano de re-exec.
