# Thick global + Instant Client embarcado

Planejamento e PRDs da migração do OctoBase para **thick mode global**, com
Oracle Instant Client Basic 19c x64 embarcado nos artefatos Windows x64 e Linux
x64.

- [Planejamento funcional](functional/thick-global.md)
- [Índice dos PRDs](prd/README.md)

## Decisão

- Thick é **obrigatório**, não opt-in. Não há fallback para thin.
- O Instant Client fica em `resources/instantclient` (fora do `app.asar`).
- Binários não são commitados; o build baixa/verifica via manifesto SHA256.
- TNS por conexão continua funcionando por resolução de alias para descriptor.
- `sqlnet.ora` e wallet são **globais** em `userData/oracle-config` ou `TNS_ADMIN`.
- Licença: OctoBase gratuito; EULA da Oracle incluído; revisão jurídica antes do
  release.

## Execução

Ordem: **001 → 002 → 003 → 004 → 005 → 006**.

**Status em 2026-11-15:** PRDs 001–006 executados. Thick real validado em dev e
no AppImage (Instant Client 19.28, `oracledb.thin === false`); cliente fora do
asar, glue correta e EULA nos artefatos Linux/Windows inspecionados. Pendências
declaradas: banco NNE/11.2 e conexões reais (sem ambiente), NSIS/portable
(Wine), `.deb` (`fpm`/`libcrypt` do host) e revisão jurídica do aceite. Ver a
[matriz final](prd/README.md#matriz-final-de-execução-2026-11-15).

| PRD | Tema | Modelo | Effort |
|---|---|---|---|
| 001 | Licença, manifesto e vendorização | `opencode-go/deepseek-v4.1-flash` | `high` |
| 002 | TNS por conexão + config global | `opencode-go/qwen3.8-flash` | `xhigh` |
| 003 | Runtime thick global | `opencode-go/gpt-6-luna` | `high` |
| 004 | Empacotamento Windows/Linux | `opencode-go/gpt-6-luna` | `high` |
| 005 | Testes e smoke cross-platform | `opencode-go/qwen3.8-flash` | `xhigh` |
| 006 | Documentação e fechamento | `opencode-go/claude-haiku-5-5` | `medium` |

A escolha busca **eficiência de tokens**: modelos baratos com effort alto para
tarefas delimitadas; modelo mais forte apenas onde o erro custa caro (startup e
empacotamento). Não usar `max` por padrão; subir o effort só se a tarefa falhar
ou o escopo crescer. No OpenCode, o effort é o variant do modelo (ex.:
`opencode-go/gpt-6-luna#high`).

## Fora de escopo

- macOS e ARM.
- Wallet/`sqlnet.ora` por conexão (thick global usa configuração única).
- Thin como modo alternativo de produção.
- Seletor de Oracle Home/OCI library: o client é fixo/embarcado, com override
  `OCTOBASE_CLIENT_LIB_DIR`.
- “Identified externally”/external auth (gap existente).
- Parâmetros `instantclient=<dir>`/`tns_admin=<dir>`: equivalentes por env/config
  dir, não pela linha de comando do app.
