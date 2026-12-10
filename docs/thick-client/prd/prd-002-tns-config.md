# PRD-002 — TNS por conexão e pasta global de configuração

Data: 2026-11-10 · Status: **concluído em 2026-11-15** · Depende de: PRD-001 · Tamanho: M–G

## Execução sugerida (OpenCode Go)

| Campo | Valor |
|---|---|
| Modelo | `opencode-go/qwen3.8-flash` |
| Effort | `xhigh` |
| Por que | Parser e refatoração bem delimitados, com muitos casos de teste; modelo barato com effort alto rende mais que um modelo caro aqui |
| Estratégia de tokens | Ler só `tnsnames.ts`, `connections-store.ts`, `main.ts` (trechos de conexão) e os testes; usar tabelas de casos; evitar reler UI inteira |
| Fallback | `opencode-go/deepseek-v4.1-flash` (`high`) |

## Objetivo

Preparar o terreno para o thick global **sem ainda trocar o modo do driver**:

1. resolver aliases TNS por conexão para descriptor, preservando a pasta
   `tnsAdmin` já existente;
2. introduzir a pasta global de configuração Oracle (`sqlnet.ora`, wallet);
3. remover a dependência de `configDir` no caminho de conexão, deixando o thin
   atual funcionando até o PRD-003.

Ao final, o app continua em thin, mas o caminho de conexão já está pronto para o
thick.

## Contexto

- Hoje `connections-store.targetOf()` devolve `configDir` e `main.ts` o envia
  apenas se `oracledb.thin` (`electron/main.ts:207-213`). No thick esse campo é
  ignorado.
- O campo `tnsAdmin` por conexão é uma decisão local registrada em
  `docs/GUIDELINES.md`; o `TNS_ADMIN` do Oracle Client é **global**. A pasta TNS
  por conexão é uma extensão local.
- Para o thick global, `configDir` de `initOracleClient` é **único no processo**;
  não dá para trocar `sqlnet.ora` por conexão. A pasta TNS por conexão continua
  útil para resolver o alias para descriptor; `sqlnet.ora`/wallet são globais.
- A lista de aliases (`connections:tnsAliases`) usa
  `oracledb.getNetworkServiceNames(dir)` e deve continuar funcionando em thin e
  thick; se o thick não listar, o parser local vira fallback de listagem.

## Escopo

**Faz**

- Criar `electron/tnsnames.ts` (puro, sem `vscode`):
  - `looksLikeTnsAlias(connectString): boolean`;
  - `parseTnsnames(content): Map<string, string>`;
  - `resolveTnsAlias(content, alias): string | undefined`;
  - `resolveTnsAdminPath(connectionValue, envValue): string | undefined`.
- Criar `electron/oracleConfig.ts` (puro):
  - `resolveOracleConfigDir({ userDataPath, env }): string` com precedência
    `TNS_ADMIN` → `userData/oracle-config`;
  - `ensureOracleConfigDir(path): void` (cria a pasta, sem escrever segredos).
- Alterar `electron/connections-store.ts`:
  - `targetOf()` devolve `{ connectString, tnsAdmin? }`, sem `configDir`;
  - manter `connectString` derivado e o campo `tnsAdmin` no registro.
- Alterar `electron/main.ts`:
  - `connectOptions()` resolve o alias via `resolveTnsAlias` antes de montar as
    opções;
  - se o alias não resolver e o driver ainda for thin, mantém o fallback
    `configDir` para não regredir o comportamento atual;
  - `connections:open`, `connections:test`, `openDebugConnection` e
    `openTransientDdlSession` usam o mesmo caminho;
  - `oracle:connect` (logon cru) permanece como está, pois não tem `tnsAdmin`.
- Alterar `src/connections/ConnectionDialog.tsx`:
  - hint: a pasta TNS resolve aliases; `sqlnet.ora`/wallet serão globais no thick.
- Adicionar testes:
  - `electron/tests/tnsnames.test.js` (parser, comentários, multilinha, casing,
    alias inexistente, descriptor/EZ Connect inalterados);
  - `electron/tests/oracle-config.test.js` (precedência e criação da pasta);
  - ajustar testes de `connections-store` para o novo shape de `targetOf`.

**Não faz**

- Não chama `initOracleClient` nem muda o modo do driver (PRD-003).
- Não remove o thin.
- Não implementa wallet nem `sqlnet.ora` por conexão.
- Não altera o layout do `connections.json` (schemaVersion permanece 2).

## Requisitos (FR)

- **FR-1** Se o connect string for um alias TNS e houver `tnsAdmin`, o descriptor
  correspondente é entregue ao driver; se não houver alias/arquivo, o valor
  original é mantido.
- **FR-2** O parser suporta `DESCRIPTION` multilinha, comentários `#` e alias
  case-insensitive; não segue `IFILE` nem `sqlnet.ora` (limitação declarada).
- **FR-3** A precedência da pasta TNS é: `tnsAdmin` da conexão → `TNS_ADMIN` do
  processo → sem pasta.
- **FR-4** O `configDir` global é `TNS_ADMIN` quando definido; senão
  `app.getPath('userData')/oracle-config`. A pasta é criada de forma idempotente.
- **FR-5** O thin atual continua funcionando: se o alias não for resolvido pelo
  parser e ainda estivermos em thin, o `configDir` da conexão continua sendo
  enviado como fallback.
- **FR-6** `connections:tnsAliases` continua listando aliases via
  `getNetworkServiceNames` em thin e thick; se a pasta não existir, mantém o erro
  amigável atual. Se `getNetworkServiceNames` falhar em thick, usar o parser local
  como fallback de listagem, sem quebrar o contrato.
- **FR-7** Nenhum segredo é lido/escrito na pasta de configuração; apenas
  `sqlnet.ora`/wallet fornecidos pelo usuário.
- **FR-8** O comportamento de EZ Connect, descriptor completo e SID legado
  permanece inalterado.

## Arquivos

- Criar: `electron/tnsnames.ts`.
- Criar: `electron/oracleConfig.ts`.
- Criar: `electron/tests/tnsnames.test.js`.
- Criar: `electron/tests/oracle-config.test.js`.
- Alterar: `electron/connections-store.ts`.
- Alterar: `electron/main.ts` (apenas blocos de conexão/TNS).
- Alterar: `src/connections/ConnectionDialog.tsx` (hint).
- Alterar: `package.json` (script de teste, se necessário).

## Critérios de aceite

- [x] Alias TNS com pasta por conexão resolve e conecta **sem** `TNS_ADMIN` global. — validado em thick contra XE 21c: `QC_SMOKE_TNS_ADMIN` apontando para uma pasta com alias, `QC_SMOKE_EXPECT_TNS=1`, `resolved:true` e conexão OK. O critério original falava de thin; o thin saiu do runtime no PRD-003, então a versão espessa é a que vale.
- [x] Alias inexistente mantém o valor original e falha com o erro atual.
- [x] EZ Connect e descriptor completo continuam funcionando.
- [x] Parser cobre multilinha, comentários, casing e alias ausente.
- [x] `connections:tnsAliases` lista aliases em thin e thick (ou usa o parser local como fallback documentado).
- [x] `resolveOracleConfigDir` prioriza `TNS_ADMIN` e cria `userData/oracle-config` quando necessário.
- [x] `connections:test`, abertura normal, debug e DDL transiente usam o mesmo resolvedor.
- [x] `npx tsc --noEmit`, `npm run build` e os testes novos/antigos passam.
- [x] Nenhuma mudança de modo do driver durante o PRD-002 (`oracledb.thin` seguia `true` no thin). — histórico: o thin foi removido do runtime no PRD-003, e o critério vigente hoje é o inverso (`thin === false`).

## Riscos / pontos de atenção

- **Parser incompleto**: `IFILE`/`sqlnet.ora` ficam de fora; documentar e manter o
  fallback para o valor original.
- **Duplicação de resolução**: não criar dois caminhos diferentes para
  `connections:test` e `connections:open`.
- **`getNetworkServiceNames`**: validar em thin e thick; se o thick não listar,
  adicionar fallback de leitura pelo parser (sem quebrar o contrato atual).
- **Pasta global**: não criar arquivos default que possam restringir conexões;
  apenas criar o diretório vazio.

## Registro de execução

Concluído em 2026-11-15. O PRD-003 removeu o fallback `configDir` do thin
conforme previsto; no PRD-002 ele existiu para não regredir o modo antigo.

### Implementação

- `electron/tnsnames.ts`: `looksLikeTnsAlias`, `parseTnsnames`,
  `resolveTnsAlias`, `resolveTnsAdminPath`, `readTnsnamesFile`.
  - Parser com `DESCRIPTION` multilinha, comentários `#`, casing, alias entre
    aspas, recuperação de descriptor malformado e `IFILE` ignorado.
  - Não segue `IFILE`/`sqlnet.ora`; alias não resolvido mantém o valor original.
- `electron/oracleConfig.ts`: `resolveOracleConfigDir` (`TNS_ADMIN` →
  `userData/oracle-config`), `ensureOracleConfigDir` (cria vazia, idempotente) e
  `oracleConfigFiles` para diagnóstico.
- `electron/connections-store.ts`: `targetOf` devolve `{ connectString, tnsAdmin? }`,
  sem `configDir`.
- `electron/main.ts`: um único caminho `prepareConnectionTarget` (targetOf +
  alias → descriptor) usado por open/test/debug/DDL; `connections:tnsAliases`
  usa o driver e cai no parser local (`source: 'parser'`) quando necessário.
- `src/connections/ConnectionDialog.tsx`: hint atualizado para “a pasta resolve
  o alias; `sqlnet.ora`/wallet são globais”.

### Testes

```text
npm run test:tns              → 14 passed
npm run test:oracle-config    → 7 passed
npm run test:connections-store → 7 passed
npx tsc --noEmit              → 0
npx tsc -p tsconfig.electron.json --noEmit → 0
npm run build                 → 0
```

Casos cobertos: alias simples/multilinha, comentários, aspas, casing, alias
ausente, `IFILE`, descriptor inválido, duplicata (última vence), duas entradas
na mesma linha, `#` dentro de string, EZ Connect/descriptor não tratados como
alias, precedência conexão → `TNS_ADMIN`.

### `getNetworkServiceNames` em thick

Teste real com o driver thick e um `tnsnames.ora` local:

```text
oracledb.getNetworkServiceNames('/tmp/opencode/tns-test') → ["ORCL"]
```

O handler mantém o contrato `{ ok, dir, path, aliases, source?, error? }` e usa
o parser local se o driver falhar ou devolver lista vazia. A conexão real via
alias por pasta fica para o PRD-005 (sem banco neste ambiente).

### Pendência

- Nada pendente de conexão: o caminho de alias por conexão foi executado contra
  banco real (ver PRD-005, "Execução contra banco real"). O que segue pendente é
  de ambiente: servidor com NNE obrigatório, Oracle 11.2 e host Windows.

### Revisão pós-implementação (2026-11-15)

- **Falha encontrada:** `openDebugConnection` montava as opções com
  `connStore.targetOf(...)` direto, sem resolver o alias. Uma conexão TNS com
  pasta por conexão abria normalmente na SQL Window, mas o debug (alvo e
  supervisora, preflight, params, compile, checagem de transação e detector de
  vazamento) entregava o alias cru ao client — `ORA-12154` ou, pior, conexão no
  banco homônimo da configuração global.
- **Correção:** o resolutor saiu de `main.ts` para
  `electron/connectionTarget.ts` (puro, com `env`/leitura injetáveis) e todos os
  quatro caminhos passaram por `prepareConnectionTarget`.
- **Regressão travada por teste:** `electron/tests/connection-target.test.js`
  cobre precedência, alias ausente, EZ Connect/descriptor intactos e um
  invariante estático que falha se aparecer `driverConnectOptions(connStore.targetOf(...))`
  ou se o número de `prepareConnectionTarget(` cair abaixo dos quatro caminhos.
- Outros ajustes: aliases exibidos com a grafia do arquivo
  (`listTnsAliases`), `NJS-520` com mensagem em pt-BR, hint do diálogo não
  imprime `null` quando a lista vem da configuração global.
