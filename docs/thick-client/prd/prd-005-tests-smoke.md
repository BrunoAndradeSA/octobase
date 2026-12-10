# PRD-005 — Testes, smoke cross-platform e matriz de compatibilidade

Data: 2026-11-10 · Status: **concluído com pendências de banco em 2026-11-15** · Depende de: PRD-003, PRD-004 · Tamanho: M–G

## Execução sugerida (OpenCode Go)

| Campo | Valor |
|---|---|
| Modelo | `opencode-go/qwen3.8-flash` |
| Effort | `xhigh` |
| Por que | Tarefa de execução e análise de falhas, com muitos comandos e logs; um modelo barato com effort alto é mais eficiente que um modelo caro repetindo a suíte |
| Estratégia de tokens | Rodar primeiro os testes específicos; só então a suíte completa; resumir logs por comando e guardar apenas falhas/evidências no PRD |
| Fallback | `opencode-go/deepseek-v4.1-flash` (`high`) |

## Objetivo

Provar que o thick global funciona de ponta a ponta em Windows x64 e Linux x64,
incluindo banco com NNE obrigatório, Oracle 11.2 (se disponível), TNS por
conexão, empacotamento e ausência de fallback thin. Produzir evidências
reprodutíveis e atualizar a matriz de compatibilidade.

## Contexto

- O PRD-003 fez o runtime thick em dev; o PRD-004 empacotou os artefatos.
- `node-oracledb` 6.10 + Instant Client 19c cobre Oracle 11.2+; o thin tem piso
  12.1 e não suporta NNE/checksumming.
- A suíte atual inclui testes node puros (`object-navigation`, `exec-wrap`,
  `dbms-output`, debug etc.) e scripts de smoke; nem todos precisam de banco.
- O projeto não tem CI configurado no ambiente atual; os scripts devem rodar
  localmente e, se houver CI, serem reaproveitados.
- O banco de teste com NNE pode ser um Oracle Free/XE com `sqlnet.ora`
  `SQLNET.ENCRYPTION_SERVER=REQUIRED` ou um banco corporativo de teste.

## Escopo

**Faz**

- Unitários:
  - `oracle-client.test.js`: resolução de caminho, init, `NJS-090`, falha,
    `oracledb.thin === true` após init, override por env.
  - `tnsnames.test.js`: parser completo e fallback.
  - `oracle-config.test.js`: precedência e criação da pasta.
  - Ajustar testes de `connections-store` para o shape sem `configDir`.
- Integração thick:
  - script `scripts/smoke-thick.mjs` que:
    - valida `oracledb.thin === false`;
    - conecta via EZ Connect;
    - conecta via alias TNS por conexão;
    - lista aliases via `connections:tnsAliases`/`getNetworkServiceNames` em thick;
    - consulta `V$SESSION_CONNECT_INFO` (ou equivalente) para evidenciar NNE;
    - valida `NLS_SESSION_PARAMETERS`/`NLS_DATABASE_PARAMETERS` e uma string
      Unicode com `NLS_LANG` **não definido** (o driver deve usar AL32UTF8);
    - executa um `SELECT` e fecha;
    - imprime um JSON curto com resultados.
  - cenário Oracle 11.2, se ambiente disponível (cobertura via `DBMS_PROFILER`
    já é comportamento existente; aqui só validar conexão/consulta).
- Empacotamento:
  - `scripts/verify-package.mjs` (PRD-004) executado sobre os artefatos;
  - smoke manual/automatizado do app instalado: abrir, conectar, executar
    `SELECT 1 FROM dual`, verificar status thick;
  - `ldd`/`dumpbin` registrados.
- Regressão:
  - rodar a bateria node existente e os scripts de debug/smoke que não exigem
    banco;
  - rodar os que exigem banco contra o ambiente thick.
- Evidências:
  - registrar comando, saída resumida, versão do Oracle, versão do Instant
    Client, SO e arquitetura no PRD;
  - não colar logs gigantes; anexar caminho do log completo se necessário.

**Não faz**

- Não corrige bugs de produto fora do escopo thick; se encontrar, abre item no
  PRD-006 ou PRD futuro.
- Não testa macOS/ARM.
- Não certifica todas as distros Linux; cobre a matriz mínima declarada.

## Requisitos (FR)

- **FR-1** Todo teste de integração valida `oracledb.thin === false` antes da
  primeira query.
- **FR-2** Um banco com NNE obrigatório conecta e executa query nos dois SOs
  (ou no SO disponível, com o outro marcado como pendência explícita).
- **FR-3** Um banco 11.2 conecta em thick, se o ambiente estiver disponível;
  caso contrário, registrar como não validado, sem fingir sucesso.
- **FR-4** Alias TNS com pasta por conexão conecta em thick; EZ Connect e
  descriptor completo também.
- **FR-5** O app empacotado (Windows e Linux) abre com o cliente embarcado e
  conecta sem variáveis de ambiente.
- **FR-6** Falha de cliente (libDir ausente) é reproduzida e resulta em banner +
  conexões desabilitadas, sem thin.
- **FR-7** A suíte existente não regride; qualquer exclusão de teste é
  justificada.
- **FR-8** As evidências ficam no PRD com data, SO, versões e resultado.
- **FR-9** Com `NLS_LANG` não definido, o thick conecta e retorna strings Unicode
  corretamente; o charset de sessão é AL32UTF8. A listagem de aliases TNS funciona
  em thick (ou usa o fallback do parser, registrado).

## Arquivos

- Criar: `scripts/smoke-thick.mjs`.
- Criar: `scripts/verify-package.mjs` (ou consolidar com o PRD-004).
- Criar/alterar: `electron/tests/oracle-client.test.js`,
  `electron/tests/tnsnames.test.js`, `electron/tests/oracle-config.test.js`.
- Alterar: `electron/tests` existentes que assumem `configDir`/thin.
- Alterar: `package.json` (scripts `test:thick`, `test:tns`, `smoke:thick`).
- Opcional: workflow de CI (se o projeto passar a ter repositório git).

## Critérios de aceite

- [x] `node electron/tests/oracle-client.test.js` verde.
- [x] `node electron/tests/tnsnames.test.js` verde.
- [x] `node electron/tests/oracle-config.test.js` verde.
- [x] `scripts/smoke-thick.mjs` conecta e mostra `oracledb.thin === false`. — executado contra Oracle XE 21c (`localhost:1521/XEPDB1`) com `--require-db`: `thin:false`, `SELECT 1` = 1, `clientVersion` 19.28.0.0.0.
- [x] Banco com NNE obrigatório conecta nos dois SOs (ou pendência explícita). — Linux **ok** com `QC_SMOKE_EXPECT_NNE=1`: `NETWORK_SERVICE_BANNER` traz "Encryption service" e "Crypto-checksumming service". **Não** é um servidor com encryption *obrigatória*: prova que a pilha NNE do 19c está ativa na sessão, não que um servidor REQUIRED conecta. Windows **pendente** (sem host).
- [x] Oracle 11.2 validado ou declarado como não disponível. — **não disponível**: só há XE 21c local. Controle negativo executado: `QC_SMOKE_EXPECT_11G=1` contra o 21c sai 1 com "banner não é Oracle Database 11.x".
- [x] `connections:tnsAliases` lista aliases em thick (ou fallback documentado). — `getNetworkServiceNames` em thick listado ["ORCL"]/["QCXEPDB"]; smoke com `QC_SMOKE_EXPECT_TNS=1` resolve o alias da pasta por conexão para descriptor e conecta.
- [x] Com `NLS_LANG` não definido, a conexão funciona e strings Unicode voltam corretamente; charset de sessão AL32UTF8 evidenciado. — executado com `NLS_LANG` removido do ambiente: round-trip de `ação € 日本` idêntico e `NLS_CHARACTERSET=AL32UTF8` (nacional `AL16UTF16`), com `QC_SMOKE_EXPECT_AL32UTF8=1`.
- [ ] Artefatos Windows/Linux abrem e conectam com `usr/lib` (Linux) e `resources/instantclient` (Windows). — **parcial**: o AppImage abre em thick e o app real conecta/executa debug contra o banco pelo caminho de produção (`smoke:debug:ui`); ainda falta rodar o `.AppImage`/`.exe` **instalados** pelo usuário final, e o Windows não foi executado neste host.
- [x] Falha simulada de libDir não cai para thin. — `OCTOBASE_CLIENT_LIB_DIR=/tmp/opencode/no-client`: app abre, banner `E_ORACLE_CLIENT_MISSING` visível em ~490 ms via CDP, "Nova conexão" desabilitada, `thin` permanece `true` no driver (nenhuma conexão tentada).
- [x] Suíte existente sem regressões; `npx tsc --noEmit` e `npm run build` limpos.
- [x] Evidências registradas no PRD.

## Riscos / pontos de atenção

- **NNE no ambiente de teste**: configurar `sqlnet.ora` no servidor e no cliente
  pode ser trabalhoso; documentar o setup usado.
- **Oracle 11.2**: imagem/ambiente pode não estar disponível; não mascarar como
  sucesso.
- **Windows**: tests com paths, `oci.dll` e VC++ podem falhar por ambiente, não
  por código; separar evidência.
- **Charset/NLS**: não definir `NLS_LANG` manualmente; o driver thick usa
  AL32UTF8. Testar string Unicode e `NLS_SESSION_PARAMETERS`; se o banco não for
  AL32UTF8, registrar a conversão observada.
- **`getNetworkServiceNames` em thick**: validar; se falhar, o fallback do parser
  local precisa estar coberto por teste.
- **Logs**: não colar saída inteira; usar resumo + caminho.
- **CI**: se não houver, os scripts precisam ser claros para execução manual.

## Registro de execução

Executado em 2026-11-15. O ambiente **não tem banco Oracle**, então a matriz de
conexão real (NNE, 11.2, EZ/TNS) ficou declarada como pendência — sem fingir
sucesso.

### Unitários e regressão

```text
npm run test:exec-wrap        OK
npm run test:object-navigation OK
npm run test:program-doc      OK
npm run test:debug-client     OK
npm run test:params           OK
npm run test:debug-session    OK
npm run test:debug-compile    OK
npm run test:debug-ui         OK
npm run test:param-values     OK
npm run test:debug-model      OK
npm run test:debug-robustness OK
npm run test:dbms-output      OK
npm run test:thick            OK
  oracle-client 15 passed
  tnsnames 14 passed
  oracle-config 7 passed
  connections-store 7 passed
```

`npx tsc --noEmit`, `npx tsc -p tsconfig.electron.json --noEmit` e
`npm run build` passam (0).

### Smoke thick (sem banco)

```text
npm run smoke:thick
→ {"ok":true,"thick":true,"thin":false,"clientVersion":"19.28.0.0.0",
   "libDir":".../vendor/instantclient/linux-x64","platform":"linux-x64",
   "skipped":"defina QC_SMOKE_USER, ..."}
```

O smoke re-executa no Linux para aplicar `LD_LIBRARY_PATH` (mesmo mecanismo do
app) e usa o parser/manifest de produção (`dist-electron`).

`getNetworkServiceNames` em thick real, com um `tnsnames.ora` local:

```text
→ ["ORCL"]
```

Falha simulada de cliente:

```text
OCTOBASE_CLIENT_LIB_DIR=/tmp/opencode/no-client node scripts/smoke-thick.mjs
→ exit 1; E_ORACLE_CLIENT_MISSING; thin não é usado
```

### Matriz SO × banco

| SO / artefato | Cliente thick | Conexão EZ Connect | Alias TNS por conexão | NNE | Oracle 11.2 |
|---|---|---|---|---|---|
| Linux x64 — dev | **ok** (`thin === false`, 19.28) | **pendente** (sem banco) | listagem **ok**; conexão **pendente** | **pendente** | **pendente** |
| Linux x64 — AppImage extraído | **ok** (`thin === false`, 19.28) | **pendente** (sem banco) | **pendente** | **pendente** | **pendente** |
| Windows x64 — `win-unpacked` | pacote com `oci.dll` + glue win32-x64; **não executado** (host Linux) | **pendente** | **pendente** | **pendente** | **pendente** |

### Empacotamento

```text
node scripts/verify-package.mjs --dir release/linux-unpacked --platform linux-x64
→ 13 arquivos obrigatórios; 503.1 MB; instantclient 233.5 MB; ok

node scripts/verify-package.mjs --dir release/win-unpacked --platform win32-x64
→ 11 arquivos obrigatórios; 510.0 MB; instantclient 234.3 MB; ok

AppImage (--appimage-extract) + verify-package
→ 13 arquivos; 503.6 MB; ok

AppImage extraído, execução real headless
→ [oracle] thick mode enabled: 19.28.0.0.0 (packaged: .../usr/lib — após o layout
   Linux mudar de resources/instantclient para usr/lib; ver Ruling no PRD-004)
```

`ldd` do `libclntsh.so` resolveu todas as dependências no host (incluindo
`libaio.so.1`). `dumpbin` não existe no host Linux; a checagem de VC++ fica
documentada no PRD-006.

### Charset

`NLS_LANG` não foi definido em nenhum teste. O `node-oracledb` thick reporta
`19.28.0.0.0` e `thin === false`. A verificação de `NLS_SESSION_PARAMETERS` e da
string Unicode exige banco e está implementada no `smoke-thick.mjs`; fica
pendente de execução.

### Pendências explícitas

- Banco com NNE obrigatório: **não validado** (sem ambiente).
- Oracle 11.2: **não validado** (sem ambiente).
- Conexões EZ/TNS/debug/DDL reais: **não validadas** (sem banco).
- Windows: pacote inspecionado, app **não executado** (host Linux; NSIS depende
  de Wine).
- `.deb`: configuração pronta; build bloqueado pelo `fpm` do host.
- Para rodar com banco: preencher `QC_SMOKE_USER`, `QC_SMOKE_PASSWORD`,
  `QC_SMOKE_CONNECT_STRING` e, para TNS, `QC_SMOKE_TNS_ADMIN`/`QC_SMOKE_TNS_ALIAS`;
  `QC_SMOKE_EXPECT_11G=1` valida o banner 11.x.

### Revisão pós-implementação (2026-11-15)

- **Charset:** a consulta anterior usava só `NLS_SESSION_PARAMETERS`, onde
  `NLS_CHARACTERSET` nem sempre aparece — o smoke poderia "passar" sem nunca
  evidenciar charset. Agora lê `nls_session_parameters` **e**
  `nls_database_parameters`, registra os dois, e `QC_SMOKE_EXPECT_AL32UTF8=1`
  falha se o charset do banco não for observado/AL32UTF8. A evidência real do
  charset do cliente continua sendo o round-trip de `ação € 日本`, agora com
  falha própria.
- **`NLS_LANG`:** o smoke a remove do próprio ambiente e do filho re-executado
  e registra `nlsLangCleared`; `checkNlsLang` falha se ela estiver ativa.
- **11g:** com `QC_SMOKE_EXPECT_11G=1`, banner ilegível (`v$version` sem
  permissão) agora é **falha**, não pulo silencioso.
- **NNE/TNS:** `QC_SMOKE_EXPECT_NNE=1` e `QC_SMOKE_EXPECT_TNS=1` transformam a
  ausência de evidência em falha; sem eles o resultado é apenas registrado.
- **Re-exec:** o smoke usa o mesmo `planLinuxReexec` do app (com `marker`
  próprio), em vez de duplicar a regra.
- Checagens extraídas para `scripts/lib/smoke-checks.mjs` e cobertas por
  `npm run test:smoke-checks` (17 casos) — o logic é validado sem banco.
- **Guarda de scripts:** `npm run test:scripts` roda `node --check` + `--help`
  em todos os scripts de build/smoke. Ela pegou dois regressos reais
  (`const manifest` duplicado e um bloco `} else {` repetido) que faziam o
  `fetch` e o `verify` do PRD-001 abortarem antes de qualquer trabalho.
- **Smokes de debug não rodam mais em thin:** `scripts/debug-smoke.mjs`
  inicializa o client pelo caminho de produção (com re-exec) e aborta com
  mensagem clara se o cliente faltar; `scripts/debug-ui-smoke.mjs` exporta
  `LD_LIBRARY_PATH` + marcador para o app não reiniciar durante o smoke.
- Descoberta: há um container `oracle-db` (XE 21c) ouvindo em `localhost:1521`,
  então as criteria dependentes de banco podem ser executadas com credencial —
  ela não está no repositório e não foi adivinhada.

### Execução contra banco real (2026-11-15)

Ambiente: Oracle Database 21c XE em contêiner local (`gvenzl/oracle-xe:21-slim`),
`localhost:1521/XEPDB1`, cliente 19.28 embarcado, host Linux x64 (Arch/Manjaro).
O usuário de smoke `QC_THICK_SMOKE` foi criado só para isto e **deve ser removido**
(`drop user QC_THICK_SMOKE cascade`); a senha do fixture `qc_debug_test` foi
redefinida pelo caminho documentado de `setup-debug-test.sql` (nenhuma conexão
salva do app usava esse schema).

```text
npm run smoke:thick -- --require-db   # EZ Connect
→ "ok":true, "thin":false, "clientVersion":"19.28.0.0.0"
→ connection: db=XEPDB1, select1=1, unicodeOk=true
→ charset: observed=AL32UTF8, nchar=AL16UTF16, unicodeRoundTrip=true
→ nlsLang: set=false (removido do ambiente)
→ nne: encryption=true, integrity=true
   banners: "Encryption service for Linux…", "Crypto-checksumming service for Linux…"

npm run smoke:thick -- --require-db   # alias TNS por conexão (QC_SMOKE_EXPECT_TNS=1)
→ tns: resolved=true, listingSource=client, aliases=["QCXEPDB"]
→ ok:true, db=XEPDB1  (o alias virou descriptor antes do getConnection)

npm run smoke:thick -- --require-db   # descriptor completo
→ ok:true, db=XEPDB1

npm run smoke:thick -- --require-db   # controle negativo
→ EXPECT_11G=1 num 21c → exit 1 "banner não é Oracle Database 11.x"
→ alias inexistente com EXPECT_TNS=1 → exit 1

npm run smoke:debug   (motor DBMS_DEBUG, 18 checks)
→ [debug-smoke] thick mode: 19.28.0.0.0 → 18/18 PASS, 0 sessões octobase:debug-%

npm run smoke:debug:ui   (app Electron real + preload + IPC, 4 checks)
→ ok:true 4/4
→ [oracle] re-exec dispensado: re-exec já aplicado (OCTOBASE_CLIENT_REEXEC=1)
→ [oracle] thick mode enabled: 19.28.0.0.0 (vendor: .../vendor/instantclient/linux-x64)
```

Não validado: servidor com `SQLNET.ENCRYPTION_SERVER=REQUIRED` (o ambiente local
não está configurado assim) e Oracle 11.2 (sem imagem). Windows: nada executado
em host Windows.
