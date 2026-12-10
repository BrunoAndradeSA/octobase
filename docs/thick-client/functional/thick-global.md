# Thick global + Instant Client embarcado — planejamento funcional

Data: 2026-11-10 · Status: **aprovado para execução** · Licença: confirmada pelo
solicitante (OctoBase gratuito; EULA Oracle pode ser incluído).

## 1. Objetivo

Migrar o OctoBase de **thin mode** para **thick mode global**, com o
**Oracle Instant Client Basic 19c x64** embarcado nos artefatos de Windows x64 e
Linux x64. O app deve inicializar o cliente nativo **antes de qualquer conexão**,
nunca cair silenciosamente para thin e continuar funcionando com as conexões
salvas, TNS por conexão e os fluxos de SQL, debug, DDL e testes.

O resultado esperado:

- bancos que exigem **NNE** (*Native Network Encryption*) ou checksumming passam a
  conectar;
- bancos Oracle **11.2 (11g R2)** passam a conectar (o thin tem piso 12.1);
- o usuário não precisa instalar nem configurar Oracle Client;
- Windows x64 e Linux x64 têm o mesmo comportamento e o mesmo pacote de cliente.

## 2. Contexto atual

O OctoBase usa `node-oracledb` 6.10 em thin mode por padrão
(`electron/main.ts:70-79`). O thick é opcional e escondido atrás de
`ORACLE_THICK=1` + `ORACLE_CLIENT_LIB_DIR`; se o `initOracleClient` falha, o app
apenas registra warning e segue em thin. Consequências:

- um banco com NNE obrigatório falha com `NJS-500`/`NJS-532`/`ORA-12660`;
- um banco 11g falha com `NJS-138`;
- o instalador em `release/win-unpacked` contém a glue do `oracledb`, mas **não**
  contém `oci.dll`/`libclntsh`;
- `connectOptions()` envia `configDir` só no thin (`electron/main.ts:207-213`), e
  no thick a pasta TNS por conexão é ignorada;
- não há diagnóstico de startup, banner de falha nem teste de empacotamento
  cross-platform.

O projeto de referência `thepaneb/vscode-utplsql` usa thick opt-in para NNE e
11g, com settings explícitas, validação na ativação, matriz de testes e
`oracleClientConfigDir`; o pacote dele inclui a glue, mas não o Instant Client.
Este plano adota a mesma separação de responsabilidades, mas torna o thick
**obrigatório** em vez de opt-in.

## 3. Decisão local

- O OctoBase usa **OCI nativo em thick mode**. Isso exige Oracle Client (Instant
  Client) e `TNS_ADMIN` disponíveis para o processo principal.
- Thin/thick, bundle do Instant Client, caminho de runtime e EULA são **decisões
  locais de infraestrutura** deste projeto.
- O OctoBase **fixa** o Instant Client 19c Basic embarcado, com override de
  diagnóstico por `OCTOBASE_CLIENT_LIB_DIR`. Não haverá seletor de Oracle Home/OCI
  nesta migração.
- `TNS_ADMIN` é global; a pasta `tnsAdmin` por conexão do OctoBase é uma extensão
  local. Ela serve para resolver o alias para descriptor; `sqlnet.ora` e wallet são
  globais.
- O `node-oracledb` thick usa AL32UTF8; `NLS_LANG` não é requisito manual. O PRD-005
  valida o charset.
- A migração substitui a decisão local anterior (thin default) por thick global,
  cliente embarcado e pasta TNS por conexão preservada por resolução manual de alias.
- O PRD-006 registra a decisão em `docs/GUIDELINES.md` e corrige o texto que dizia
  que “no Thick a pasta por conexão é ignorada”.

## 4. Comportamento funcional

### 4.1 Inicialização

1. O main resolve o diretório do cliente:
   - empacotado: `process.resourcesPath/instantclient`;
   - desenvolvimento: `vendor/instantclient/<platform>-<arch>`;
   - override de diagnóstico: `OCTOBASE_CLIENT_LIB_DIR` (não altera o modo).
2. Cria/garante a pasta global de configuração Oracle:
   - `TNS_ADMIN`, se definido; senão
   - `app.getPath('userData')/oracle-config`.
3. Chama `oracledb.initOracleClient({ libDir, configDir })` **uma única vez**,
   antes de qualquer `getConnection`/pool/debug.
4. Verifica `oracledb.thin === false`. Se não estiver thick, trata como falha.
5. Não existe `ORACLE_THICK`; o modo é sempre thick.

### 4.2 Falha de inicialização

- O app abre, mas as ações de conexão ficam desabilitadas.
- Um banner persistente mostra: causa, caminho esperado, arquivos ausentes e
  instrução de correção.
- `dialog.showErrorBox` é usado na primeira falha; o log registra a versão do
  cliente e o caminho, nunca senhas.
- **Nunca** há fallback para thin. Um erro de cliente é erro de produto, não um
  modo alternativo.

### 4.3 Conexões

- EZ Connect, descriptor completo e alias TNS continuam aceitos.
- O alias TNS é resolvido para descriptor **antes** do `getConnection`:
  1. pasta `tnsAdmin` da conexão;
  2. `TNS_ADMIN` do processo;
  3. se não resolver, o valor original é entregue ao Oracle Client.
- `sqlnet.ora`, wallet e políticas de NNE são **globais** na pasta de configuração
  Oracle. Não há `sqlnet.ora` por conexão no thick global.
- SYSDBA/SYSOPER e o debugger continuam usando o mesmo caminho de conexão.
- O status do app e a UI deixam de dizer “thin”; passam a mostrar “thick”.

### 4.4 TNS e wallet

- O parser de `tnsnames.ora` é local (multilinha, comentários, case-insensitive).
- `IFILE`/`sqlnet.ora` não são seguidos pelo parser; se o alias depender disso, o
  valor original é repassado e o Oracle Client resolve com a configuração global.
- O campo “Pasta do tnsnames.ora” por conexão continua existindo para resolução de
  alias. A UI explica que políticas `sqlnet.ora`/wallet são globais.
- Wallet Oracle Cloud: usa o wallet do Oracle Client na pasta global; o app não
  pede senha de wallet. `cwallet.sso`/`ewallet.pem` devem estar na pasta de
  configuração. O comportamento de wallet thin (`walletLocation` por perfil) não é
  usado no thick.
- `NLS_LANG`: o `node-oracledb` thick sempre usa AL32UTF8 e ignora o charset do
  `NLS_LANG`; o app não precisa defini-la manualmente. O PRD-005 valida
  `NLS_SESSION_PARAMETERS` e strings Unicode.

### 4.5 Empacotamento

- Windows x64: NSIS + portable, com `resources/instantclient` contendo `oci.dll` e
  as DLLs do Basic.
- Linux x64: AppImage e `.deb`, com as bibliotecas do Basic em **`usr/lib`** do
  pacote (`$APPDIR/usr/lib` no AppImage), e não em `resources/instantclient`.
  Ajuste de execução (2026-11-15): o `AppRun` do AppImage exporta
  `LD_LIBRARY_PATH="$APPDIR/usr/lib"` **antes** de o processo iniciar, que é o
  único jeito de o loader encontrar as bibliotecas irmãs de `libclntsh.so` sem
  reiniciar; dentro de um AppImage o caminho herdado do pai deixa de existir
  quando ele sai, então o re-exec não funciona lá. `resources/instantclient`
  continua aceito como layout alternativo (fallback), para pacotes antigos.
- O Instant Client fica **fora** do `app.asar`.
- A glue do `oracledb` é podada por plataforma; não levar glues de macOS/Linux para
  o build Windows nem vice-versa.
- Licença: `THIRD_PARTY_NOTICES`, EULA do Instant Client e página/aceite no
  instalador quando exigido pelo jurídico.

## 5. Arquitetura

```
main.ts
  └─ oracleClient.ts
       ├─ resolveClientDir()        # usr/lib (linux) | resources/instantclient (win)
#                                        | vendor/... | env
       ├─ resolveConfigDir()        # TNS_ADMIN | userData/oracle-config
       └─ initThickClient()         # initOracleClient + oracledb.thin === false

connections-store.ts
  └─ targetOf()                    # connectString + tnsAdmin (sem configDir)

tnsnames.ts
  └─ resolveTnsAlias()             # alias -> descriptor; fallback original

main.ts (connections:open/test/debug/DDL)
  └─ resolveTnsAlias() + getConnection()
```

## 6. Compatibilidade

| item | decisão |
|---|---|
| node-oracledb | 6.10.0 (já instalado) |
| Electron | 33.x (x64) |
| Instant Client | Basic 19c x64, versão exata pinada no manifesto |
| Windows | 10/11 x64; VC++ 2015–2022 x64 disponível |
| Linux | x64; glibc compatível com o Basic; `libaio` auditado |
| Oracle DB | 11.2+ (cliente 19c); 12.1+ também em thick |
| macOS/ARM | fora do escopo desta migração |
| Thin | removido do runtime de produção |

## 7. Licença

A **OTN Development and Distribution License for Instant Client** permite
distribuir os Programas desde que o usuário final não pague pelo uso do Instant
Client e o EULA contenha as cláusulas exigidas pela Oracle (restrição de uso,
proibição de transferência/engenharia reversa, disclaimer, etc.). O OctoBase é
gratuito e o EULA pode ser incluso; ainda assim, o texto final deve passar por
revisão jurídica antes do release.

## 8. Critérios de aceite

- [x] O app inicia em thick em dev e nos artefatos Windows/Linux; `oracledb.thin` é `false`.
- [ ] Um banco com NNE obrigatório conecta nos dois SOs. — **parcial**: em Linux a
      sessão thick reporta encryption + crypto-checksumming ativos
      (`v$session_connect_info`); nenhum servidor com `ENCRYPTION_SERVER=REQUIRED`
      foi testado, e o Windows não foi executado. — **pendente**: sem credencial para o banco de teste.
- [ ] Um banco 11.2 conecta em thick. — **não validado**: não há ambiente 11.2; o controle negativo do smoke (EXPECT_11G contra 21c) está coberto em PRD-005.
- [x] EZ Connect, alias TNS por conexão e descriptor completo funcionam — validado
      em Linux x64 contra XE 21c com `npm run smoke:thick -- --require-db`. — **parcial**: resolução de alias e listagem em thick comprovadas; conexão real pendente de credencial.
- [x] Falha de cliente não cai para thin; banner + log + conexões desabilitadas.
- [x] Os instaladores contêm o Instant Client (Windows: `resources/instantclient`;
      Linux: `usr/lib`) e os avisos/EULA. — **parcial**: AppImage e `win-unpacked` contêm cliente + EULA; NSIS/portable e `.deb` dependem de toolchain (Wine / `libcrypt.so.1`).
- [x] `npx tsc --noEmit`, `npm run build` e a bateria de testes passam.
- [x] Nenhuma menção a “thin mode” na UI/status bar.

## 9. Riscos

- **Licença/EULA** — validar o texto e a forma de aceite antes do release.
- **Tamanho** — Basic é grande; medir o instalador e considerar Basic Light só se
  a limitação de charsets for aceitável.
- **Linux** — `libaio`/glibc; testar Ubuntu 22.04/24.04 e RHEL 9.
- **Windows** — VC++ Redistributable; verificar `dumpbin /dependents`.
- **Wallet/sqlnet por conexão** — impossível com thick global; documentar.
- **Oracle Home/OCI** — o OctoBase fixa o cliente embarcado e oferece override por
  env; não há seletor de UI.
- **External auth** — autenticação externa continua fora do escopo.
- **Thick irreversível** — inicializar antes de qualquer conexão e isolar testes.
- **Versão do cliente** — 19c para 11.2+; 23ai se TLS 1.3 for requisito.
- **Supply chain** — hash SHA256, versão pinada, origem controlada.

## 10. Referências

- `docs/GUIDELINES.md`.
- `docs/CONNECTIONS.md` §1–§6.
- `scripts/instantclient-manifest.json` e `docs/thick-client/licenses/`.
- `thepaneb/vscode-utplsql`: `src/oracleClient.ts`, `src/tnsnames.ts`,
  `docs/brain/30-Decisoes/ADR-011 - Thick mode opt-in e matriz de bancos.md`,
  `docs/brain/20-PRDs/prd-70-thick-mode-nne.md`,
  `docs/brain/20-PRDs/prd-82-tns-wallet.md`.
- Oracle OTN Instant Client license:
  <https://www.oracle.com/downloads/licenses/instant-client-lic.html>.

## 11. Atualização de execução (2026-11-15)

- **Cliente escolhido:** Oracle Instant Client Basic **19.28.0.0.0** (19c RU
  19.28), Windows x64 e Linux x64, com SHA256 e arquivos obrigatórios em
  `scripts/instantclient-manifest.json`.
- **EULA:** o pacote 19.28 distribui a **Oracle Free Use Terms and Conditions**
  (2018-10-08), não o texto “OTN Development and Distribution License” citado
  no planejamento. O texto literal do pacote foi incluído em
  `docs/thick-client/licenses/ORACLE-INSTANT-CLIENT-EULA.txt`; revisão jurídica
  do aceite do instalador continua pendente.
- **Linux:** `initOracleClient({libDir})` não basta para o loader; o app faz um
  único re-exec com `LD_LIBRARY_PATH` antes de inicializar o thick
  (`OCTOBASE_CLIENT_REEXEC=1`). É um detalhe de runtime, não uma mudança de
  comportamento funcional.
- **Validado:** thick real (`thin === false`, 19.28) em dev e no AppImage
  extraído; `getNetworkServiceNames` em thick; `win-unpacked` e AppImage com
  cliente fora do asar, glue correta e licenças. **Não validado:** banco com
  NNE, Oracle 11.2, conexões EZ/TNS reais, NSIS/portable e `.deb` (toolchain do
  host). Ver PRD-005.
- **Sem fallback thin:** o modo é fixo; falha de cliente abre o editor com
  banner, conexões desabilitadas e log sem senhas.
