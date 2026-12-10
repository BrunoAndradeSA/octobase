# PRD-001 — Licença, manifesto e vendorização do Instant Client

Data: 2026-11-10 · Status: **concluído em 2026-11-15** · Depende de: — · Tamanho: M

## Execução sugerida (OpenCode Go)

| Campo | Valor |
|---|---|
| Modelo | `opencode-go/deepseek-v4.1-flash` |
| Effort | `high` |
| Por que | Tarefa de scripting, download, hash e documentação; não exige o modelo mais caro, mas exige cuidado com licença e falha fechada |
| Estratégia de tokens | Ler a spec + este PRD; criar/rodar os scripts; não abrir o restante do app; validar só os artefatos gerados |
| Fallback | `opencode-go/minimax-m3.1-flash` (`high`) se o primário não estiver disponível |

## Objetivo

Criar a base reproduzível e licenciada para embarcar o **Oracle Instant Client
Basic 19c x64** no OctoBase, sem ainda alterar o runtime. Ao final, o projeto
tem um manifesto pinado, scripts de download/verificação e os avisos legais
necessários para Windows x64 e Linux x64.

## Contexto

- Licença confirmada pelo solicitante: OctoBase é gratuito e o EULA Oracle pode
  ser incluso.
- O Instant Client **não** é open source; a distribuição segue a OTN Development
  and Distribution License for Instant Client. O texto oficial deve ser incluído;
  não reescrever a licença.
- O `node-oracledb` 6.10 aceita Oracle Client 11.2–23ai. O cliente 19c x64 foi
  escolhido por cobrir Oracle Database 11.2+ e por ser a opção mais conservadora
  para um IDE Oracle.
- O OctoBase fixa o client embarcado em vez de oferecer um seletor de Oracle
  Home/OCI; é uma decisão local registrada em `docs/GUIDELINES.md`. O override de
  diagnóstico é `OCTOBASE_CLIENT_LIB_DIR`.
- O instalador atual (`release/win-unpacked`) contém a glue do `oracledb`, mas não
  contém `oci.dll` nem `libclntsh`.
- O projeto usa Git; binários vendorizados não entram no versionamento.

## Escopo

**Faz**

- `scripts/instantclient-manifest.json` com:
  - versão exata do Instant Client Basic (19c, RU escolhida e registrada);
  - URL de origem, arquivo, SHA256 e diretório de extração por plataforma;
  - lista de arquivos obrigatórios (`oci.dll`, `oraociei*.dll`, `libclntsh.so`,
    `libnnz*.so`, `libociei.so` — ajustar ao conteúdo real do pacote).
  O manifesto é versionado; os binários em `vendor/instantclient/` não são.
- `scripts/fetch-instantclient.mjs`:
  - baixa os ZIPs de Windows x64 e Linux x64;
  - aceita `INSTANTCLIENT_ZIP_WIN32_X64` e `INSTANTCLIENT_ZIP_LINUX_X64` para
    build offline/CI;
  - valida SHA256 antes de extrair;
  - extrai em `vendor/instantclient/win32-x64` e `vendor/instantclient/linux-x64`;
  - falha com mensagem clara se o ZIP não existir, o hash não bater ou faltar
    arquivo obrigatório;
  - não imprime credenciais nem aceita login interativo.
- `scripts/verify-instantclient.mjs`:
  - relê o manifesto;
  - confere arquivos obrigatórios e hash;
  - no Linux, garante `libclntsh.so` (nome sem versão) e roda `ldd` quando
    disponível;
  - no Windows, lista dependências com `dumpbin` quando disponível;
  - retorna exit code != 0 em qualquer divergência.
- `.gitignore`: `vendor/instantclient/` (os binários não são versionados).
- `docs/thick-client/licenses/ORACLE-INSTANT-CLIENT-EULA.txt` com o texto oficial
  da OTN e `THIRD_PARTY_NOTICES.md` com a entrada do Instant Client.
- `package.json`: scripts `vendor:instantclient` e `verify:instantclient`.

**Não faz**

- Não altera `electron/main.ts` nem o modo do driver.
- Não adiciona `extraResources` (isso é o PRD-004).
- Não baixa, instala ou configura Oracle Client no sistema.
- Não inclui SDK, SQL*Plus, JDBC ou ferramentas opcionais.
- Não implementa seletor de Oracle Home/OCI library; o client é fixo e o override
  é por variável de ambiente (decisão local).

## Requisitos (FR)

- **FR-1** O manifesto é a única fonte de verdade para versão, URL, hash e
  arquivos obrigatórios. Nenhum script deve ter versão hardcoded fora dele.
- **FR-2** O download falha fechado: hash divergente, ZIP corrompido ou arquivo
  obrigatório ausente interrompem o build.
- **FR-3** O modo offline funciona via variáveis de ambiente apontando para ZIPs
  locais; o script não exige rede quando elas estão preenchidas.
- **FR-4** O script é idempotente: rodar duas vezes não duplica nem corrompe
  `vendor/instantclient`.
- **FR-5** Nenhum binário Oracle é gravado fora de `vendor/instantclient/`.
- **FR-6** O EULA oficial e os avisos de terceiros são incluídos; a licença do
  OctoBase não é alterada.
- **FR-7** O script não exige que o projeto seja git; apenas verifica que os
  binários estão ignorados quando houver `.gitignore`.
- **FR-8** A versão 19c e a arquitetura x64 ficam registradas; trocar para 23ai
  exige atualizar o manifesto e o PRD-005 (matriz).

## Arquivos

- Criar: `scripts/instantclient-manifest.json` (manifesto versionado; binários
  em `vendor/instantclient/` ignorados).
- Criar: `scripts/fetch-instantclient.mjs`.
- Criar: `scripts/verify-instantclient.mjs`.
- Criar: `docs/thick-client/licenses/ORACLE-INSTANT-CLIENT-EULA.txt`.
- Criar/alterar: `THIRD_PARTY_NOTICES.md`.
- Alterar: `.gitignore`.
- Alterar: `package.json` (scripts).

## Critérios de aceite

- [x] `node scripts/fetch-instantclient.mjs` baixa/extrai as duas plataformas e termina com exit 0.
- [x] Rodar o fetch duas vezes é idempotente.
- [x] `node scripts/verify-instantclient.mjs` passa e mostra versão + arquivos verificados.
- [x] Um hash alterado no manifesto faz o verify falhar com mensagem clara.
- [x] Um ZIP sem `oci.dll`/`libclntsh.so` faz o fetch falhar antes de deixar o diretório “meio extraído”.
- [x] `vendor/instantclient/` está ignorado; nenhum binário Oracle aparece fora dele.
- [x] EULA e `THIRD_PARTY_NOTICES` presentes.
- [x] Nenhum arquivo de runtime (`electron/`, `src/`) foi alterado.

## Riscos / pontos de atenção

- **Download Oracle**: pode exigir aceite de licença/cookies. O build de CI deve
  usar ZIPs pré-baixados e um artefato interno; não automatizar clique de licença.
- **Versão 19c**: confirmar a RU mais recente disponível e registrar o nome exato
  do arquivo. Não usar “latest” sem hash.
- **Tamanho**: Basic é grande; medir o ZIP e o diretório extraído no aceite.
- **`libclntsh.so`**: o ZIP pode trazer nome versionado; o fetch/verify deve
  garantir o symlink sem versão.
- **Licença**: o texto oficial precisa ser copiado integralmente; não resumir.

## Registro de execução

Concluído em 2026-11-15.

### Versão e artefatos

| item | Windows x64 | Linux x64 |
|---|---|---|
| Pacote | Oracle Instant Client Basic 19c RU 19.28 | idem |
| Versão | `19.28.0.0.0` | `19.28.0.0.0` |
| ZIP | `instantclient-basic-windows.x64-19.28.0.0.0dbru.zip` | `instantclient-basic-linux.x64-19.28.0.0.0dbru.zip` |
| URL | `https://download.oracle.com/otn_software/nt/instantclient/1928000/instantclient-basic-windows.x64-19.28.0.0.0dbru.zip` | `https://download.oracle.com/otn_software/linux/instantclient/1928000/instantclient-basic-linux.x64-19.28.0.0.0dbru.zip` |
| SHA256 do ZIP | `f9395ef17c9858d8470f7341f5891eb5764c8e87e82929a9181f71b54b9b1930` | `0ff7f9798a7b7fd8507b17e26bd154d28566283d09b91e977784d1ccf74ab486` |
| Tamanho do ZIP | 80.621.455 bytes | 77.101.269 bytes |
| Diretório extraído | 235 MB | 234 MB |
| Arquivos obrigatórios | 11 (hashes no manifesto) | 13 (hashes no manifesto) |

O manifesto inclui SHA256 por arquivo obrigatório, além do SHA256 e tamanho do
ZIP, para que o `verify` funcione mesmo sem o ZIP em cache.

### EULA

- Fonte: `BASIC_LICENSE` dentro dos dois ZIPs oficiais (texto idêntico).
- Título real: **Oracle Free Use Terms and Conditions**, última atualização
  2018-10-08.
- Cópia literal em
  `docs/thick-client/licenses/ORACLE-INSTANT-CLIENT-EULA.txt`
  (SHA256 `d177529e9f582c126bdf5939fc160f2489086d2edfefa6c65142e114f7116920`).
- **Decisão:** o PRD citava a “OTN Development and Distribution License for
  Instant Client”; o pacote 19.28 atual distribui a “Oracle Free Use Terms and
  Conditions”. Preservar o texto que acompanha o binário é a opção correta; a
  divergência de nome fica registrada aqui e em
  `docs/thick-client/licenses/README.md`. Revisão jurídica continua pendente
  para o texto do instalador.

### Comandos e resultados

```text
INSTANTCLIENT_ZIP_WIN32_X64=/tmp/opencode/ic/win.zip \
INSTANTCLIENT_ZIP_LINUX_X64=/tmp/opencode/ic/linux.zip \
node scripts/fetch-instantclient.mjs
→ win32-x64: instalado (11 arquivos obrigatórios verificados)
→ linux-x64: instalado (13 arquivos obrigatórios verificados)
→ exit 0

node scripts/fetch-instantclient.mjs        # segunda execução
→ "já instalado e verificado" nas duas plataformas; exit 0 (idempotente)

node scripts/verify-instantclient.mjs
→ win32-x64: ok (11 arquivos); dumpbin indisponível neste host
→ linux-x64: ok (13 arquivos); libclntsh.so -> libclntsh.so.19.1
→ ldd: todas as dependências resolvidas
→ exit 0

node scripts/fetch-instantclient.mjs --platform linux-x64 --force   # download real
→ 77.101.269 bytes baixados; SHA256 ok; extraído com unzip; exit 0
→ verify com ZIP em cache: "ZIP em cache verificado"
```

Falha fechada comprovada:

1. SHA256 alterado no manifesto → `fetch --force` sai com código 1 e mensagem
   `SHA256 divergente` antes de extrair.
2. Hash de arquivo obrigatório alterado no manifesto → `verify` sai com código
   1 e `SHA256 divergente em libclntsh.so.19.1`; restaurado, volta a 0.
3. ZIP de teste sem os arquivos obrigatórios → `fetch --force` extrai em
   `.tmp`, detecta todos os ausentes, sai com código 1 e **não** substitui a
   instalação válida existente (`verify` continua verde).

### Arquivos entregues

- `scripts/instantclient-manifest.json`
- `scripts/fetch-instantclient.mjs`
- `scripts/verify-instantclient.mjs`
- `docs/thick-client/licenses/ORACLE-INSTANT-CLIENT-EULA.txt`
- `docs/thick-client/licenses/README.md`
- `THIRD_PARTY_NOTICES.md`
- `.gitignore`
- `package.json` (`vendor:instantclient`, `verify:instantclient`)

Nenhum arquivo de `electron/` ou `src/` foi alterado neste PRD.
