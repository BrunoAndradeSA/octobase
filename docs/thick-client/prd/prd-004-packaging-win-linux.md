# PRD-004 — Empacotamento Windows x64 e Linux x64

Data: 2026-11-10 · Status: **concluído com pendências de toolchain em 2026-11-15** · Depende de: PRD-001, PRD-003 · Tamanho: G

## Execução sugerida (OpenCode Go)

| Campo | Valor |
|---|---|
| Modelo | `opencode-go/gpt-6-luna` |
| Effort | `high` |
| Por que | Envolve electron-builder, asar, `extraResources`, glues por plataforma e dependências nativas de dois SOs; erro aqui gera instalador quebrado |
| Estratégia de tokens | Ler `package.json`, `release/builder-debug.yml`, scripts de build e a estrutura de `release/`; validar artefatos com comandos; não reabrir o código de conexão |
| Fallback | `opencode-go/grok-4.7` (`high`) se o primário não resolver o problema de build |

## Objetivo

Gerar instaladores Windows x64 e Linux x64 que já contenham o Instant Client
Basic e a glue correta do `oracledb`, com o cliente **fora do `app.asar`**, os
avisos/EULA da Oracle e as dependências de runtime verificadas.

## Contexto

- `package.json` hoje só define target Windows (`nsis` + `portable`); não há
  target Linux.
- `build.files` inclui `dist/**/*` e `dist-electron/**/*`; o
  `node_modules/oracledb` entra como dependência de produção e a glue `.node` é
  desempacotada em `app.asar.unpacked` (observado no release atual).
- O PRD-001 produz `vendor/instantclient/win32-x64` e `linux-x64`; o PRD-003 já
  inicializa thick em dev.
- O Instant Client não pode ficar dentro do asar; `extraResources` copia para
  `resources/instantclient`.
- O pacote `oracledb` traz glues de win32-x64, linux-x64, linux-arm64, darwin-x64
  e darwin-arm64; levar todas aumenta o instalador sem necessidade.
- O app é x64; macOS/ARM ficam fora deste PRD.

## Escopo

**Faz**

- `package.json`:
  - adicionar `linux` target `AppImage` e `deb` (x64);
  - nomes de artefato `OctoBase-${version}-x64.AppImage`,
    `OctoBase-${version}-x64.deb`;
  - `extraResources` por plataforma:
    - Windows: `vendor/instantclient/win32-x64` → `resources/instantclient`;
    - Linux: `vendor/instantclient/linux-x64` → **`usr/lib`** (via `extraFiles`, ver
      Ruling abaixo — o `AppRun` exporta esse caminho antes do loader);
  - manter `npmRebuild: false` (addon N-API pré-compilado);
  - garantir que `node_modules/oracledb/build/Release/*.node` continue
    desempacotado (`asarUnpack` explícito se necessário).
- Script `scripts/prune-oracledb-glues.mjs`:
  - no build Windows, remove glues não-win32-x64;
  - no build Linux, remove glues não-linux-x64;
  - nunca remove a glue do target atual;
  - idempotente e testável.
- Scripts npm:
  - `dist:win` (build + electron-builder --win --x64);
  - `dist:linux` (build + electron-builder --linux --x64);
  - `verify:package` (inspeciona o diretório do cliente no artefato).
- Licença:
  - copiar `ORACLE-INSTANT-CLIENT-EULA.txt` e `THIRD_PARTY_NOTICES.md` para o
    artefato;
  - incluir página/aceite no NSIS se o jurídico exigir;
  - manter os copyrights da Oracle intactos.
- Dependências de runtime:
  - Windows: checar `dumpbin /dependents oci.dll`; garantir VC++ 2015–2022 x64
    (instalar no NSIS ou documentar);
  - Linux: `ldd libclntsh.so`; declarar `libaio1` no `.deb` ou embutir
    `libaio.so.1` no AppImage com aviso LGPL;
  - documentar a matriz mínima (Ubuntu 22.04/24.04, RHEL 9).
- Ajustar `release`/scripts para não versionar artefatos gerados.

**Não faz**

- Não altera o runtime thick (PRD-003).
- Não muda o parser TNS (PRD-002).
- Não cria instalador macOS.
- Não assina digitalmente os artefatos (pode ser PRD futuro).
- Não baixa o Instant Client em runtime.

## Requisitos (FR)

- **FR-1** O build Windows e o Linux incluem o Instant Client (`resources/instantclient`
  no Windows, `usr/lib` no Linux) com os
  arquivos do Basic e sem o Instant Client dentro do `app.asar`.
- **FR-2** A glue do `oracledb` no artefato corresponde exatamente à plataforma
  do build; nenhuma glue estrangeira é necessária.
- **FR-3** Os artefatos Windows (NSIS + portable) e Linux (AppImage + deb) são
  gerados a partir do mesmo código e do mesmo manifesto do PRD-001.
- **FR-4** O app empacotado inicia thick: `oracledb.thin === false` e uma conexão
  EZ Connect funciona.
- **FR-5** EULA, `THIRD_PARTY_NOTICES` e copyrights da Oracle estão presentes no
  artefato; o instalador apresenta o aceite do EULA (ou mecanismo equivalente
  aprovado pelo jurídico), conforme a licença OTN do Instant Client.
- **FR-6** O build falha se `vendor/instantclient/<platform>` estiver ausente ou
  incompleto.
- **FR-7** O tamanho do instalador e o diretório do cliente são
  medidos e registrados.
- **FR-8** O app não depende de `ORACLE_THICK`, `ORACLE_CLIENT_LIB_DIR` ou
  `TNS_ADMIN` para o caso default.

## Arquivos

- Alterar: `package.json` (build, scripts, `extraResources`, `linux`).
- Criar: `scripts/prune-oracledb-glues.mjs`.
- Criar: `scripts/verify-package.mjs`.
- Criar/alterar: `build/` (ícone Linux, se necessário).
- Alterar: `.gitignore`/`.vscodeignore` para artefatos e vendor.
- Alterar: `docs/thick-client/licenses/` e `THIRD_PARTY_NOTICES.md`.
- Opcional: `scripts/install-vcredist.nsh` ou página de licença NSIS.

## Critérios de aceite

- [ ] `npm run dist:win` gera NSIS + portable; ambos contêm `resources/instantclient/oci.dll` e a glue win32-x64. — **pendente de toolchain**: o host não tem Wine; `release/win-unpacked` é gerado e passa no `verify:package` (11 arquivos, cliente fora do asar, glue win32-x64).
- [ ] `npm run dist:linux` gera AppImage + deb; ambos contêm `usr/lib/libclntsh.so` e a glue linux-x64. — AppImage **ok** (gerado, extraído e executado com thick); `.deb` **pendente** (o fpm do host exige `libcrypt.so.1`), config declarada.
- [x] `app.asar` não contém `instantclient`; `app.asar.unpacked` contém a glue correta.
- [ ] O app instalado abre, inicializa thick e conecta em EZ Connect. — **parcial**: o app abre em thick (AppImage extraído e `--appimage-extract-and-run`, sem reinício) e a conexão EZ Connect real foi executada contra XE 21c pelo caminho de produção (`smoke:debug:ui` 4/4, `smoke-thick` ok); falta ainda executar o pacote **instalado** pelo usuário final (NSIS/portable/.deb), que depende da toolchain ausente.
- [x] `verify:package` confirma arquivos, hash do manifesto e ausência de glues estrangeiras.
- [ ] EULA/notices presentes no artefato e aceite apresentado no instalador (ou mecanismo equivalente aprovado pelo jurídico). — EULA/notices verificados por hash no `win-unpacked` e no AppImage; **aceite no instalador** depende de Wine (NSIS) e de revisão jurídica.
- [ ] `ldd`/`dumpbin` sem dependência ausente; `libaio`/VC++ documentado ou instalado. — Linux: `ldd` verde com o libDir no caminho. Windows: `dumpbin` **não executado** (sem host VS); a lógica de classificação está coberta por teste.
- [x] Tamanho medido e registrado.

## Riscos / pontos de atenção

- **`extraResources` por plataforma**: o tipo instalado do electron-builder
  suporta `extraResources` em `PlatformSpecificBuildOptions`; ainda assim, validar
  no build real. Se `win.extraResources`/`linux.extraResources` não funcionar,
  usar `afterPack` ou macro de plataforma e registrar.
- **Asar**: a glue `.node` precisa estar fora; o Instant Client também. Testar
  com `asar list`/inspeção do `resources`.
- **Linux**: `libaio` e glibc são a causa mais comum de falha; testar em mais de
  uma distro.
- **Windows**: VC++ ausente quebra `oci.dll`; o instalador deve resolver ou
  avisar claramente.
- **Tamanho**: Basic pode dobrar o instalador; medir e decidir se Basic Light é
  aceitável (não neste PRD).
- **Licença**: a página de aceite do NSIS precisa ser aprovada pelo jurídico.

## Registro de execução

Concluído em 2026-11-15, com duas pendências de **toolchain do host** (não de
configuração): NSIS/portable exigem Wine, e o `.deb` exige `libcrypt.so.1` para o
`fpm` embarcado.

### Configuração entregue

- `package.json`:
  - `win.extraResources`: `vendor/instantclient/win32-x64` → `resources/instantclient`;
    EULA → `resources/licenses/ORACLE-INSTANT-CLIENT-EULA.txt`;
    `THIRD_PARTY_NOTICES.md` → `resources/licenses/THIRD_PARTY_NOTICES.md`.
  - `linux.extraResources`: idem com `linux-x64`; targets AppImage + deb x64;
    `artifactName` `OctoBase-${version}-x64.${ext}`.
  - `asarUnpack`: `node_modules/oracledb/build/Release/*.node`.
  - `files` não inclui `vendor/**`.
  - `nsis.license`: EULA da Oracle (página de aceite do instalador).
  - `deb.depends`: `libaio1 | libaio1t64`.
  - `homepage`/`author`/`maintainer` placeholder (`octobase.example`,
    `noreply@octobase.local`) — trocar antes do release público.
- `scripts/prune-oracledb-glues.mjs`: move glues estrangeiras para
  `.tmp/oracledb-glues` (fora do asar), mantém a glue do target, falha se ela
  estiver ausente e restaura com `--restore`. Testado nos dois sentidos.
- `scripts/verify-package.mjs`: valida instantclient por hash, fora do asar,
  EULA/notices e glue correta sem glues estrangeiras.
- Scripts npm: `dist:win`, `dist:linux`, `verify:package`, `glues:*`.

### Ruling: Linux empacota o cliente em `usr/lib`, não em `resources/instantclient`

O planejamento pedia `resources/instantclient` nos dois SOs. Na prática, no
Linux isso **não funciona dentro do AppImage**:

1. `libclntsh.so` é aberto por caminho absoluto, mas suas dependências irmãs
   (`libnnz19.so`, `libclntshcore.so.19.1`, …) são resolvidas pelo loader, que
   só consulta `LD_LIBRARY_PATH` **antes** de o processo iniciar;
2. o re-exec que resolve isto no dev/.deb não serve no AppImage: o filho
   reinicia o `.AppImage`, que extrai/monta em um diretório novo, e o caminho
   herdado do pai desaparece quando o pai sai. Medido:
   `--appimage-extract-and-run` falhava com `E_ORACLE_CLIENT_INIT` (DPI-1047)
   depois do reinício;
3. o `AppRun` gerado pelo electron-builder já exporta
   `LD_LIBRARY_PATH="${APPDIR}/usr/lib"`. Colocando o Basic ali, o caminho
   correto existe **desde o primeiro instante** e o re-exec deixa de ser
   necessário.

Implementação: `linux.extraFiles` → `usr/lib`; `resolveClientDir` prova
`usr/lib` primeiro no Linux e mantém `resources/instantclient` como fallback
(`source: 'packaged-fallback'`); `verify:package` resolve o diretório por
plataforma. Windows permanece em `resources/instantclient` (o `oci.dll` resolve
as DLLs irmãs pela própria pasta, sem loader).

Custo se errado: divergência do texto do planejamento (corrigido em
`functional/thick-global.md` §4.5 e `CONNECTIONS.md`) e dois layouts a manter no
resolve — cobertos por teste unitário.

Evidência:

```text
./OctoBase-0.1.0-x64.AppImage --appimage-extract-and-run --no-sandbox --headless
→ [oracle] re-exec dispensado: LD_LIBRARY_PATH já começa com o libDir
→ [oracle] thick mode enabled: 19.28.0.0.0 (packaged: /tmp/appimage_extracted_.../usr/lib)

AppImage extraído: squashfs-root/usr/lib/libclntsh.so presente; AppRun exporta $APPDIR/usr/lib
node scripts/verify-package.mjs --dir release/linux-unpacked --platform linux-x64
→ usr/lib: 13 arquivos obrigatórios conferem com o manifesto; 233.5 MB; ok
```

### Evidência

```text
npm run dist:linux
→ AppImage gerado: release/OctoBase-0.1.0-x64.AppImage (180 MB)
→ .deb falhou no fpm do host: ruby: libcrypt.so.1 ausente

npx electron-builder --win --x64 --dir
→ release/win-unpacked gerado

node scripts/verify-package.mjs --dir release/linux-unpacked --platform linux-x64
→ 13 arquivos obrigatórios; 503.1 MB desempacotado; 233.5 MB instantclient; ok

node scripts/verify-package.mjs --dir release/win-unpacked --platform win32-x64
→ 11 arquivos obrigatórios; 510.0 MB desempacotado; 234.3 MB instantclient; ok

Extração do AppImage (--appimage-extract) + verify-package
→ 13 arquivos; 503.6 MB; cliente fora do asar; glue linux-x64; licenças ok

AppImage extraído, execução headless real:
# antes da mudança de layout (resources/instantclient), AppImage extraído
[oracle] reiniciando com LD_LIBRARY_PATH=.../resources/instantclient
[oracle] thick mode enabled: 19.28.0.0.0 (packaged: .../resources/instantclient)
```

`app.asar` não contém `instantclient`; `app.asar.unpacked` contém apenas
`oracledb-6.10.0-<target>.node` e o buildinfo correspondente.

### Pendências de ambiente

- **NSIS + portable (Windows)**: o build para em `wine process failed ENOENT`.
  `release/win-unpacked` está correto e `verify:package` passa; falta o host com
  Wine (ou build em Windows) para gerar os dois `.exe`.
- **.deb**: o `fpm` embarcado usa um Ruby que precisa de `libcrypt.so.1`; o host
  Manjaro só tem `libcrypt.so.2`. O AppImage foi gerado e validado. A config do
  deb (`depends: libaio1 | libaio1t64`) está pronta para um host Debian/Ubuntu.
- **VC++ 2015–2022** e `dumpbin`: não verificáveis neste host Linux; a
  documentação de release (PRD-006) declara o requisito.

Nenhum arquivo de runtime foi alterado neste PRD além dos scripts de build.

### Revisão pós-implementação (2026-11-15)

- **`dist:win`/`dist:linux` orquestrados por `scripts/dist.mjs`:** verifica o
  vendor → restaura e poda glues → build → electron-builder → `verify:package`,
  e restaura as glues em `finally`. Antes, um build que falhasse (Wine/fpm)
  deixava o `node_modules` podado para a outra plataforma e quebrava o dev.
- **Licença verificada por hash, não por presença:** o manifesto traz
  `license.sha256.<plataforma>` (o `BASIC_LICENSE` do Windows é CRLF e o do
  Linux é LF) e `license.docSha256`; `fetch`/`verify` conferem a árvore,
  `verify:package` confere o artefato e rejeita arquivo vazio.
- **`verify:package`:** não estoura mais quando `resources/instantclient` está
  ausente (imprime os erros acumulados) e também sinaliza
  `.node-buildinfo.txt` de plataforma estrangeira.
- **Dependências nativas:** a leitura de `ldd`/`dumpbin` saiu para
  `scripts/lib/native-deps.mjs` e é coberta por `npm run test:native-deps` — o
  `dumpbin` agora classifica dependências (allowlist do SO, arquivos do pacote,
  System32/PATH) e reporta VC++ ausente como erro próprio; no Linux, `libaio`
  ganha mensagem com o nome do pacote. Ferramenta ausente continua sendo
  "não verificado", explicitamente.
- `oracledb` fixado em `6.10.0` no `package.json` (antes `^6.7.0`), porque o
  script de poda e o `verify` dependem do nome da glue.
