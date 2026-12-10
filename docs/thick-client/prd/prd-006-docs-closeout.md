# PRD-006 — Documentação, migração e fechamento

Data: 2026-11-10 · Status: **concluído em 2026-11-15** · Depende de: PRD-002–PRD-005 · Tamanho: P–M

## Execução sugerida (OpenCode Go)

| Campo | Valor |
|---|---|
| Modelo | `opencode-go/claude-haiku-5-5` |
| Effort | `medium` |
| Por que | Tarefa de documentação e consistência, com baixo risco de arquitetura; um modelo rápido e barato é suficiente |
| Estratégia de tokens | Ler só os trechos de `CONNECTIONS.md`/`GUIDELINES.md` afetados, o README dos PRDs e os resultados do PRD-005; usar `grep` para achar referências a thin |
| Fallback | `opencode-go/deepseek-v4.1-flash` (`high`) |

## Objetivo

Atualizar a documentação do produto e as decisões locais para refletir o **thick
global com Instant Client embarcado**, remover referências ativas a thin,
registrar limitações (wallet/`sqlnet.ora` globais), documentar troubleshooting e
fechar a migração com evidências e rollback.

## Contexto

- `docs/CONNECTIONS.md` ainda declara thin como padrão e lista “Thick
  mode/Instant Client como requisito” e “wallet/Kerberos” como fora de escopo
  (§1).
- `docs/GUIDELINES.md` ainda diz que, no thick, a pasta TNS por conexão é
  ignorada; o PRD-002 mudou isso via resolução manual de alias.
- `AGENTS.md` lista os documentos existentes; a nova pasta
  `docs/thick-client/` deve entrar na lista.
- O PRD-005 produz a matriz de evidências; este PRD transforma isso em
  documentação de release e operação.
- O projeto não é git no ambiente atual; o fechamento é documental + build/teste.

## Escopo

**Faz**

- `docs/GUIDELINES.md`:
  - substituir a decisão “thin default” pela decisão local “thick global com
    Instant Client 19c Basic embarcado”;
  - explicar que o alias TNS por conexão é resolvido para descriptor antes do
    driver; `sqlnet.ora`/wallet são globais;
  - deixar claro que o bundle é decisão local;
  - atualizar a lista de gaps (Oracle Home/OCI Library selecionável,
    autenticação externa, etc.).
- `docs/CONNECTIONS.md`:
  - atualizar §1 (escopo) para thick global, cliente embarcado e EULA;
  - atualizar §5 (diálogo) para o hint de TNS/`sqlnet.ora` global;
  - adicionar seção de troubleshooting com `DPI-1047`, `NJS-118`,
    `NJS-500`/`NJS-532`/`ORA-12660`, `libaio`, VC++ e pasta de configuração;
  - remover a afirmação de que thick/Instant Client está fora de escopo.
- `AGENTS.md`:
  - adicionar `docs/thick-client/` à lista de documentos existentes.
- `docs/thick-client/prd/README.md`:
  - atualizar status/evidências de cada PRD;
  - registrar a matriz final e o rollback.
- Notas de release/migração:
  - o que muda para o usuário (nada a instalar; thick automático);
  - limitações (wallet/`sqlnet.ora` globais; sem thin; macOS/ARM fora);
  - como diagnosticar e como reverter para um build anterior.
- Gaps e desvios a documentar explicitamente:
  - Oracle Home/OCI library **não** é selecionável; o client é fixo/embarcado,
    com override `OCTOBASE_CLIENT_LIB_DIR` (decisão local);
  - `instantclient=<dir>`/`tns_admin=<dir>` não são parâmetros do app; os
    equivalentes são `OCTOBASE_CLIENT_LIB_DIR` e `TNS_ADMIN`/`userData/oracle-config`;
  - autenticação externa continua fora do escopo; o thick apenas torna o caminho
    possível no futuro;
  - `NLS_LANG` não é exigido manualmente: `node-oracledb` thick usa AL32UTF8;
  - wallet/`sqlnet.ora`/NNE são decisão local; a pasta é global;
  - TNS por conexão é extensão local; `TNS_ADMIN` é global;
  - `Force OCI7` não é reproduzido.
- Verificação final:
  - `rg -n "thin mode|sessão Thin|ORACLE_THICK"` em `src/`, `electron/`,
    `CONNECTIONS.md`, `AGENTS.md` — não deve haver referência ativa de runtime/UI;
  - `npx tsc --noEmit`, `npm run build`, testes do PRD-005;
  - conferir EULA/notices no artefato.

**Não faz**

- Não altera código de runtime (salvo correção de texto/rota).
- Não reabre decisões de arquitetura; se algo estiver errado, volta ao PRD dono.
- Não publica release; apenas prepara o fechamento.

## Requisitos (FR)

- **FR-1** `docs/GUIDELINES.md` reflete o comportamento real: thick global,
  cliente embarcado, alias por conexão via descriptor, configuração global.
- **FR-2** `docs/CONNECTIONS.md` não afirma mais que thin é o padrão nem que thick
  está fora de escopo.
- **FR-3** Troubleshooting cobre os erros mais prováveis e o caminho
  `usr/lib`/`resources/instantclient` do pacote e `userData/oracle-config`.
- **FR-4** `AGENTS.md` e o índice de PRDs apontam para a nova documentação.
- **FR-5** Nenhuma referência ativa a `ORACLE_THICK`/“thin mode” sobra em
  runtime/UI.
- **FR-6** O fechamento registra a matriz de testes do PRD-005 e o rollback.
- **FR-7** EULA/notices e a decisão de licença estão documentados.
- **FR-8** Build/teste final verdes; pendências declaradas explicitamente.
- **FR-9** Os gaps estão documentados como decisões locais: Oracle Home/OCI fixo,
  `instantclient=`/`tns_admin=` não reproduzidos, autenticação externa fora,
  `NLS_LANG` dispensável, wallet/`sqlnet.ora`/NNE globais e TNS por conexão como
  extensão.

## Arquivos

- Alterar: `docs/GUIDELINES.md`.
- Alterar: `docs/CONNECTIONS.md` §1, §5 e troubleshooting.
- Alterar: `AGENTS.md` (lista de documentos).
- Alterar: `docs/thick-client/prd/README.md` (status/evidências).
- Criar/alterar: `docs/thick-client/functional/thick-global.md` (se a execução
  revelar ajuste de comportamento).
- Opcional: `CHANGELOG.md`/notas de release, se existirem.

## Critérios de aceite

- [x] `docs/GUIDELINES.md` descreve a nova decisão e deixa claro que thick/bundle é decisão local.
- [x] `docs/CONNECTIONS.md` descreve thick global, TNS por conexão, configuração global, EULA e troubleshooting.
- [x] `AGENTS.md` lista `docs/thick-client/`.
- [x] `rg` de thin/`ORACLE_THICK` em runtime/UI não encontra referências ativas.
- [x] README dos PRDs tem status e evidências de todos.
- [x] Os gaps (Oracle Home/OCI fixo, `instantclient=`/`tns_admin=`, autenticação externa, `NLS_LANG`, wallet/sqlnet, TNS por conexão) estão documentados como decisões locais.
- [x] `npx tsc --noEmit`, `npm run build` e a suíte final passam.
- [x] Artefatos Windows/Linux contêm EULA/notices e `resources/instantclient`.
- [x] Rollback documentado (build anterior; não há flag thin).
- [x] Pendências reais (macOS, ARM, wallet por conexão) declaradas.

## Riscos / pontos de atenção

- **Docs divergirem do código**: atualizar depois do PRD-005, com a matriz real.
- **Apagar contexto histórico**: manter a justificativa da mudança e a referência
  à decisão anterior, em vez de reescrever sem rastro.
- **Prometer demais**: wallet/`sqlnet.ora` por conexão não existe no thick global;
  documentar como limitação.
- **Licença**: não substituir o EULA oficial por resumo.

## Registro de execução

Concluído em 2026-11-15.

### Arquivos atualizados

- `docs/GUIDELINES.md`: decisão **thick global** com Instant Client
  19.28 embarcado; alias por conexão → descriptor; `sqlnet.ora`/wallet globais;
  re-exec de `LD_LIBRARY_PATH` no Linux; decisão local; gaps.
- `docs/CONNECTIONS.md`: §1 (cliente thick + escopo), §3 (`oracle:clientStatus`,
  `connections:open`, `connections:tnsAliases`), §5 (hint de TNS), §8 (init
  antes da janela), §10 (fase 5 ajustada), §12 (novos módulos), §13 (riscos
  thick) e nova **§14 Troubleshooting** (`DPI-1047`, `NJS-118`, `NJS-090`,
  `NJS-500`/`NJS-532`/`ORA-12660`, `libaio`, VC++, TNS/wallet, pastas).
- `AGENTS.md`: `docs/thick-client/` na lista de documentos.
- `docs/thick-client/prd/README.md`: status de todos os PRDs, **matriz final**,
  **rollback** e pendências.
- `docs/thick-client/functional/thick-global.md`: §11 “Atualização de execução”.
- `docs/thick-client/licenses/README.md` + `THIRD_PARTY_NOTICES.md`.

### Verificação final

```text
rg -n "thin mode|sessão Thin|Thin ativa|ORACLE_THICK" src electron CONNECTIONS.md AGENTS.md
→ nenhuma referência ativa

npx tsc --noEmit → 0
npx tsc -p tsconfig.electron.json --noEmit → 0
npm run build → 0

13 scripts de teste existentes → 0
npm run test:thick → 0 (oracle-client 15, tnsnames 14, oracle-config 7,
                        connections-store 7)
npm run smoke:thick → ok:true, thick:true, thin:false, 19.28.0.0.0

verify:package linux-unpacked → ok (13 arquivos; 503.1 MB; 233.5 MB client)
verify:package win-unpacked   → ok (11 arquivos; 510.0 MB; 234.3 MB client)
AppImage final (--appimage-extract) → thick real 19.28.0.0.0
```

### Revisão pós-implementação (2026-11-15)

Uma revisão independente do conjunto encontrou 13 falhas reais (uma crítica:
o caminho de debug não resolvia alias TNS). Todas foram corrigidas e cada uma
tem teste ou evidência; a tabela está no
[README dos PRDs](README.md#revisão-pós-implementação-2026-11-15) e os detalhes
nos registros dos PRDs 002–005.

Documentos atualizados nesta rodada:

- `docs/CONNECTIONS.md`: §14 ganha a matriz mínima de Linux (Ubuntu 22.04/24.04,
  RHEL 9) com `libaio1`/`libaio1t64`, a nota de que o reinício do Linux ocorre a
  cada abertura e o caminho do `NLS_LANG` irrelevante; §8 descreve o diálogo
  pilotado pelo renderer.
- `docs/GUIDELINES.md`: redação do re-exec corrigida (a cada
  abertura sem launcher) e regra "libDir primeiro no `LD_LIBRARY_PATH`".
- `docs/thick-client/licenses/README.md` + `THIRD_PARTY_NOTICES.md`: hashes por
  plataforma (CRLF/LF), caminho da licença dentro do artefato e como ela é
  verificada.
- `electron/dbms-output.ts`: comentário que ainda atribuía comportamento ao thin.
- `docs/thick-client/prd/*.md`: critérios de aceite marcados como verificados ou
  pendentes, cada pendência com o motivo.

```text
rg -n "thin mode|sessão Thin|Thin ativa|ORACLE_THICK" src electron CONNECTIONS.md AGENTS.md
→ nenhuma referência ativa
rg -n "\bthin mode\b|sessão Thin" (DOM via CDP, app com client quebrado)
→ false
```

### Rollback e pendências

- Rollback: reinstalar o build anterior; `connections.json` continua v2; remover
  `vendor/instantclient/`/`userData/oracle-config` é opcional; não há flag thin.
- Pendências reais: banco NNE/11.2 e conexões reais (sem ambiente); NSIS/portable
  (Wine) e `.deb` (`fpm`/`libcrypt` do host); revisão jurídica do aceite;
  placeholder de `homepage`/`maintainer`; macOS/ARM fora de escopo.
- O detalhe completo está em
  [`prd-005`](prd-005-tests-smoke.md) e no resumo do
  [`README`](README.md#matriz-final-de-execução-2026-11-15).
