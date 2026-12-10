# OctoBase — instruções do projeto

## Regra de implementação

O comportamento do OctoBase é definido pelo próprio repositório. Para qualquer
funcionalidade ou mudança de comportamento:

- consulte [`docs/GUIDELINES.md`](docs/GUIDELINES.md) — invariantes e decisões locais;
- preserve os invariantes da seção abaixo;
- mudanças visuais seguem [`docs/DESIGN.md`](docs/DESIGN.md); conexões seguem
  [`docs/CONNECTIONS.md`](docs/CONNECTIONS.md);
- registre decisões novas ou desvios em `docs/GUIDELINES.md`;
- não reintroduza binários, manuais, artefatos extraídos ou material de engenharia
  reversa de terceiros no repositório.

## Contexto obrigatório

Antes de implementar ou alterar comportamento da IDE, consulte:

1. [`docs/GUIDELINES.md`](docs/GUIDELINES.md) — invariantes e regras acionáveis.
2. [`docs/DESIGN.md`](docs/DESIGN.md) — design system e regras visuais.
3. [`docs/CONNECTIONS.md`](docs/CONNECTIONS.md) — modelo de conexões, cores e organização.
4. [`docs/thick-client/README.md`](docs/thick-client/README.md) — thick mode e Instant Client,
   quando aplicável.
5. [`docs/plsql-debugger/`](docs/plsql-debugger/) — debugger, quando aplicável.

## Invariantes do produto

- **Sessão e transação por aba.** Nunca usar conexão global implícita para commit/rollback.
- **Splitter de SQL stateful.** Strings, comentários, `q'[...]'`, blocos `begin/end` e `/` isolado.
- **Cada execução gera abas de resultado independentes**, com status e erro próprios.
- **Grid virtualizado**, paginação server-side, ordenação local em 3 estados, null visual distinto.
- **Edição só com ROWID** (ou `FOR UPDATE`); joins editam apenas a primeira tabela; alias é read-only.
- **LOBs sob demanda**; exportação em streaming.
- **Parâmetros** usam um motor único para SQL, relatórios e templates; valores de texto são
  citados/escapados, nunca interpolados crus.
- **Recall/histórico nunca armazenam senhas.**
- **ObjectRef compartilhado** entre Explorer e editor.
- **Preferências versionadas** e **keymap como mapa `commandId -> chords[]`**.

## Documentos existentes

- `README.md` — visão geral, setup e build.
- `docs/GUIDELINES.md` — decisões e invariantes locais.
- `docs/DESIGN.md` — design system e regras visuais.
- `docs/CONNECTIONS.md` — modelo de conexões, cores e organização.
- `docs/thick-client/` — planejamento e PRDs do thick global com Instant Client 19c embarcado.
- `docs/plsql-debugger/` — PRDs e documentação do debugger PL/SQL.

Ao tomar uma decisão nova, registre o motivo em `docs/GUIDELINES.md` para manter o
contexto coerente nas próximas alterações.
