<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/octobase-logo.svg">
    <img src="assets/brand/octobase-logo-light.svg" alt="OctoBase — Oracle IDE" width="340">
  </picture>
</p>

<p align="center">
  <strong>IDE Oracle desktop para desenvolvimento PL/SQL — Electron + React + TypeScript.</strong>
</p>

<p align="center">
  <img alt="Versão" src="https://img.shields.io/badge/version-0.1.0-blue?style=flat-square">
  <img alt="Status" src="https://img.shields.io/badge/status-alpha-orange?style=flat-square">
  <img alt="Plataformas" src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Linux%20x64-lightgrey?style=flat-square">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-33-47848F?style=flat-square&logo=electron&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.6-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Oracle Database" src="https://img.shields.io/badge/Oracle-Database-C74634?style=flat-square&logo=oracle&logoColor=white">
  <img alt="Licença MIT" src="https://img.shields.io/badge/license-MIT-green?style=flat-square">
  <a href="https://github.com/BrunoAndradeSA/octobase/actions/workflows/ci.yml">
    <img alt="CI" src="https://github.com/BrunoAndradeSA/octobase/actions/workflows/ci.yml/badge.svg">
  </a>
</p>

## Visão geral

O **OctoBase** é uma IDE Oracle multiplataforma para desenvolvimento PL/SQL.
Foi construída para editar e executar PL/SQL com sessões isoladas, resultados
navegáveis e metadados do banco sempre à mão.

O projeto usa **Electron + React + TypeScript** no desktop e **node-oracledb** no
processo principal, com **Instant Client Basic 19c x64 embarcado** nos artefatos de
release. O modo thick é obrigatório: não há fallback para thin.

Entre os princípios que guiam a implementação:

- **sessão e transação por aba**, sem conexão global implícita para commit/rollback;
- **cada execução gera abas de resultado independentes**, com status e erro próprios;
- **grid virtualizado**, paginação server-side e ordenação local em 3 estados;
- **edição apenas com ROWID ou `FOR UPDATE`**, preservando a rastreabilidade;
- **LOBs sob demanda** e exportação em streaming;
- **contexto de objeto compartilhado** entre Explorer e editor.

## Status

> **Alpha (0.1.0).** Recursos, formato de preferências e contratos internos podem
> mudar sem compatibilidade entre versões.

- Alvos oficiais: **Windows x64** e **Linux x64**.
- macOS, ARM e modo thin não são suportados.
- O banco Oracle não é distribuído: o OctoBase conecta-se a uma instância existente.
- O Instant Client é embarcado nos artefatos; em desenvolvimento ele é vendorizado
  pelo script do repositório.

## Funcionalidades

### SQL Window e execução

- Editor **Monaco** com realce de PL/SQL, Code Assistant de colunas, aliases, objetos e
  membros de packages, histórico/recall de statements e Beautify.
- Splitter de statements **stateful**: strings, comentários, `q'[...]'`, blocos
  `begin/end` e `/` isolado.
- Uma aba de resultado por execução, com status, erro e `DBMS_OUTPUT` independentes.
- **Explicar plano** (`Ctrl+Shift+E`): árvore visual do plano de execução (`PLAN_TABLE` +
  `DBMS_XPLAN`) na aba Resultados, com caminho crítico, predicados e texto copiável.
- Sessão e transação por aba; Commit/Rollback agem apenas na aba ativa e há guarda de
  transação pendente.
- Abertura e salvamento de arquivos `.sql`, reordenação de abas e keymap configurável.

### Grid de resultados

- Grid virtualizado com paginação server-side e ordenação local em 3 estados
  (asc → desc → ordem original).
- NULL com representação visual distinta e formatação configurável de datas, números e
  textos.
- Exportação **CSV, JSON, XML e HTML** em streaming.
- Edição in-cell com ROWID ou `FOR UPDATE`, journal de alterações na transação e
  navegação por chaves estrangeiras.
- LOBs carregados sob demanda, com visualizador de texto, imagem, HTML/SVG e PDF.

### Explorer e objetos

- Árvore de objetos por tipo, com contagem, filtro por nome e carregamento incremental.
- Detalhes de tabelas, views, sequences, índices e packages: estrutura, dados,
  constraints, índices, DDL, especificação e corpo.
- Editar, compilar e dropar objetos; refresh automático após DDL.
- Program Window com fonte compilável, navegação de erros e marcas de linha inválida.

### Debugger PL/SQL

- Breakpoints, step in/over/out, variáveis, pilha de chamadas e `DBMS_OUTPUT`.
- Compilação com informações de debug e sessão dedicada, com guarda de transação.
- Inspeção de valores sob demanda e tratamento de tipos Oracle.

### Diagramas

- **DER do schema** para visualizar tabelas e relacionamentos.
- **Modelo de joins de views** com arestas, ordem de leitura e navegação.
- **Modelo de chamadas PL/SQL** com grafo de subprogramas.

### Conexões e sessões

- Conexões salvas com pastas, cores, Service Name ou TNS, importação e exportação.
- Suporte a **SYSDBA/SYSOPER** com indicação visual de privilégio.
- Thick mode com Instant Client embarcado e configuração global de `sqlnet.ora`/wallet.
- Painel de **conexões ativas** com filtros, ordenação, auto-refresh, detecção de
  bloqueios e Kill Session protegido contra a própria sessão.

### Preferências e aparência

- Temas claro/escuro e 20 variantes de paleta.
- Formatos de exibição de dados, layout, atalhos e preferências versionadas.
- Design system próprio, com suporte a teclado e foco visível.

## Stack

| Camada | Tecnologias |
|---|---|
| Desktop | Electron 33 |
| Interface | React 18, TypeScript 5.6, Vite 5 |
| Editor | Monaco Editor |
| Banco | node-oracledb 6.10 (thick mode) |
| Documentos | PDF.js (`pdfjs-dist`) |
| Empacotamento | electron-builder (NSIS, portable, AppImage, deb) |
| Qualidade | ESLint, TypeScript strict, testes de regressão em Node |

## Requisitos

### Para usar os artefatos de release

- Windows x64 com Visual C++ Redistributable 2015–2022 x64; ou
- Linux x64 com `libaio` disponível (`libaio1` ou `libaio1t64`).
- Acesso a uma instância Oracle pela rede.
- Nenhuma instalação separada do Instant Client é necessária nos artefatos: o
  Basic 19c RU 19.28 x64 acompanha o pacote.

### Para desenvolver

- **Node.js 22** ou superior e npm.
- Git.
- As dependências nativas do node-oracledb e do Instant Client para a sua plataforma.
- Opcional: uma instância Oracle para testes de integração e smoke tests.

## Como executar em desenvolvimento

```bash
git clone https://github.com/BrunoAndradeSA/octobase.git
cd octobase
npm ci

# Vendoriza o Instant Client da plataforma (win32-x64 ou linux-x64)
npm run vendor:instantclient -- --platform linux-x64
npm run verify:instantclient -- --platform linux-x64
```

Build completo e abertura do Electron:

```bash
npm run build
npm run dev:electron
```

Para desenvolvimento do renderer com recarga do Vite, use dois terminais:

```bash
# terminal 1
npm run dev

# terminal 2 (Linux)
VITE_DEV_SERVER_URL=http://127.0.0.1:5173 npm run dev:electron
```

No Windows PowerShell:

```powershell
$env:VITE_DEV_SERVER_URL = "http://127.0.0.1:5173"
npm run dev:electron
```

As configurações de debug do VS Code em `.vscode/launch.json` já fazem esse
encadeamento (Vite + compilação do main + Electron).

### Variáveis úteis

| Variável | Uso |
|---|---|
| `VITE_DEV_SERVER_URL` | Aponta o Electron para o Vite em desenvolvimento. |
| `OCTOBASE_CLIENT_LIB_DIR` | Override do diretório do Instant Client (diagnóstico). |
| `TNS_ADMIN` | Diretório global de `tnsnames.ora`, `sqlnet.ora` e wallet. |

## Build e distribuição

```bash
# Linux x64: AppImage + deb
npm run dist:linux

# Windows x64: NSIS + portable
npm run dist:win
```

Os artefatos são gravados em `release/`. O orquestrador `scripts/dist.mjs` valida o
Instant Client, ajusta as glues nativas do node-oracledb e restaura o ambiente mesmo
em caso de falha.

- Build cruzado de Windows em Linux exige Wine/NSIS.
- O `.deb` exige `fpm` e as dependências de empacotamento no host.
- `npm run verify:package` confere o conteúdo do artefato e as licenças embarcadas.

## Testes e qualidade

```bash
npm test          # regressão unitária (não exige Oracle nem Electron)
npm run typecheck # renderer + processo principal
npm run lint
```

Testes que dependem de banco ou de uma janela Electron são opt-in, por exemplo:

```bash
npm run test:view-model:live
npm run smoke:thick
npm run smoke:debug
# Smokes E2E do renderer (CDP + app real + Oracle salvo); em Linux headless:
xvfb-run -a npm run test:g1-ui
xvfb-run -a npm run test:g3-ui
xvfb-run -a npm run test:explain-plan:ui
# Suíte E2E versionada (DML/DDL/compile/debug/UI) + relatório JSON:
xvfb-run -a npm run test:e2e -- --report .tmp/e2e/report.json
```

Os smokes/E2E abrem o Electron real e disputam o lock de instância única do
`userData`: rode **um por vez** e com o app fechado (em paralelo o segundo
processo sai e a porta CDP não sobe).

O `test:g1-ui` conecta na conexão salva (padrão `Oracle Docker`), expande a
lista do Explorer, executa um `SELECT` pela UI e confere o grid; aceita
`OCTOBASE_G1_UI_CONNECTION`, `OCTOBASE_G1_UI_SQL` e `OCTOBASE_G1_UI_EXPECT`.
O `test:g3-ui` cobre paginação de 10k linhas com orçamento por página
(`OCTOBASE_G3_UI_PAGES` configurável; 50 = 10k linhas), ordenação local em 3
estados, DBMS_OUTPUT, DDL com refresh do Explorer, transação por aba com
diálogo de confirmação de Commit/Rollback e Command Window; também valida os
orçamentos contínuos de boot/consulta/página/sort expostos em
`window.__octobasePerf` (probe sempre ativo, inclusive no build de produção;
orçamentos centralizados em `PERF_BUDGETS`).

O `test:e2e` executa a suíte E2E estruturada com fixtures versionadas em
`scripts/e2e/fixtures/` (DML, DDL, compile, debug e UI com page objects) contra o Oracle de testes,
gera relatório JSON (padrão `.tmp/e2e/report.json`) e aceita `--domain`,
`--scenario`, `--connection`, `--port` e `--report`. Sem perfil salvo, use
`OCTOBASE_E2E_USER`/`OCTOBASE_E2E_PASSWORD`/`OCTOBASE_E2E_CONNECT`; detalhes de
pré-requisitos e agendamento em `scripts/e2e/README.md`.

O CI em `.github/workflows/ci.yml` executa `npm ci`, typecheck, lint e a regressão
unitária em cada push e pull request.

## Estrutura do repositório

```text
electron/        processo principal, IPC, conexões Oracle, debugger e sessões
src/             renderer React: editor, resultados, Explorer, diagramas e preferências
scripts/         build, distribuição, vendorização do Instant Client e testes
docs/            diretrizes, design, conexões, thick client e debugger
assets/          marca e ícones
build/           recursos do empacotamento
db/              artefatos auxiliares de banco
```

## Documentação

| Documento | Conteúdo |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Regras de implementação e invariantes do projeto. |
| [`docs/README.md`](docs/README.md) | Índice da documentação. |
| [`docs/GUIDELINES.md`](docs/GUIDELINES.md) | Invariantes, arquitetura e decisões de produto. |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Design system, tipografia, cores e componentes. |
| [`docs/CONNECTIONS.md`](docs/CONNECTIONS.md) | Modelo de conexões, pastas, cores e importação/exportação. |
| [`docs/thick-client/README.md`](docs/thick-client/README.md) | Thick mode global, Instant Client e empacotamento. |
| [`docs/plsql-debugger/`](docs/plsql-debugger/) | PRDs e documentação do debugger. |
| [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) | Licenças e avisos de terceiros. |

## Contribuição

1. Leia [`AGENTS.md`](AGENTS.md) e [`docs/GUIDELINES.md`](docs/GUIDELINES.md).
2. Registre decisões novas ou desvios de comportamento em `docs/GUIDELINES.md`.
3. Preserve os invariantes do produto: sessão/transação por aba, splitter stateful,
   edição com ROWID, LOBs sob demanda, parâmetros escapados e histórico sem senhas.
4. Inclua testes para a lógica pura e rode `npm test`, `npm run typecheck` e
   `npm run lint` antes de abrir o pull request.
5. Mantenha o pull request pequeno e descreva o comportamento alterado e a motivação.

## Licença

Distribuído sob a **licença MIT**. Consulte [`LICENSE`](LICENSE).

Componentes de terceiros e seus avisos estão em
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), incluindo:

- **Oracle Instant Client Basic 19c RU 19.28 x64**, sob Oracle Free Use Terms and
  Conditions; o EULA acompanha os artefatos;
- **PDF.js**, sob Apache License 2.0;
- **Geist / Geist Mono**, sob SIL Open Font License 1.1;
- paletas de tema inspiradas em projetos de código aberto, com os respectivos créditos.

O OctoBase é gratuito. A licença MIT aplica-se ao código do projeto e não substitui
as licenças de componentes de terceiros.

## Avisos legais

O OctoBase é um projeto independente, sem afiliação, patrocínio ou endosso da
Oracle Corporation. **Oracle** e demais marcas citadas pertencem aos seus
respectivos titulares.

O repositório não distribui binários, manuais ou artefatos extraídos de produtos
de terceiros.
