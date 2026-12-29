# Conexões Salvas: spec v2

> Definida em sessão de grilling em 2026-10-16. Fonte da verdade para a implementação.
> Atualizada em 2026-10-20 com o modo **multi-sessão** (cada aba de execução = uma sessão Oracle)
> e em 2026-10-23 com o **Program Window** de edição/compilação de fonte (sessão própria).
> Atualizada em 2026-10-21 com o **destino estruturado**: campos separados de host/porta/service
> name e tipo **Service Name | TNS** (ver `docs/GUIDELINES.md`).
> Atualizada em 2026-10-21: **boot não conecta sozinho** e o **encerramento do app fecha as
> sessões ativas** (ver §8 e `docs/GUIDELINES.md`).
> Atualizada em 2026-11-15 para o **thick global**: Oracle Instant Client Basic 19c x64
> embarcado, sem fallback thin; TNS por conexão resolvido para descriptor e
> `sqlnet.ora`/wallet globais.
> Complementa `DESIGN.md` §2 ("Cores de conexão") e `src/styles/tokens.css` (`--conn-*`).

## 1. Decisões fechadas (grilling)

| Tema | Decisão |
| --- | --- |
| Sessões | **Multi-sessão.** Cada aba de execução tem `sessionId`, schema e transação próprios. Conectar/duplo-clicar **abre uma nova aba** e nunca fecha a anterior; a mesma conexão salva pode ter N abas. O **Program Window** de fonte também é uma aba com sessão própria (`role: 'program'`), separada da SQL Window. |
| Árvore | **Substitui o formulário** no painel "Conexão". Objetos continuam no Explorer separado, refletindo a aba ativa. |
| Formulário | **Diálogo modal** (Nova conexão / Editar). Conectar exige conexão salva — sem modo avulso. |
| Destino | **Campos separados**: tipo **Service Name** (host + porta + service name → EZCONNECT) ou **TNS** (alias do `tnsnames.ora`, com pasta `TNS_ADMIN` opcional). A separação é decisão local registrada em `GUIDELINES.md`. No thick, o alias é resolvido para descriptor antes do driver; `sqlnet.ora`/wallet são globais. |
| Cliente Oracle | **Thick global obrigatório**, com **Oracle Instant Client Basic 19c (19.28) x64** embarcado em `usr/lib` do pacote (Linux) ou `resources/instantclient` (Windows); em dev, `vendor/instantclient/<platform>-<arch>`. O main inicializa antes de qualquer conexão e exige `oracledb.thin === false`; falha abre o editor com banner e conexões desabilitadas. Não há fallback thin nem flag de modo. |
| Senha | `safeStorage` quando há keyring; sem keyring, guarda **ofuscada com aviso visível**. Checkbox "Salvar senha" por conexão. |
| Cores | **8 curadas + "Sem cor"**; exibidas no nó da árvore, na aba de execução, no editor e na status bar. |
| Escopo v1 | Salvar, editar, duplicar, excluir, testar, conectar, desconectar, cor, **pastas (1 nível)**, **reordenar por arrastar**, **importar/exportar (sem senhas)**, **Conectar como** (Normal/SYSDBA/SYSOPER), **boot desconectado**, **várias abas por conexão**. |
| Transação pendente | Guarda **por sessão/aba**. Fechar uma aba confirma o rollback só daquela sessão; desconectar a conexão confirma o rollback de todas as sessões dela. |
| Boot | App abre **desconectado**: as conexões salvas são listadas, mas nenhuma sessão é criada. Conectar é sempre explícito (duplo-clique, menu ou "Salvar e conectar"). |
| Import | **Mescla** e renomeia conflitos (`PROD (2)`, `PROD (3)`). Export omite senhas e a flag "salvar senha". |
| Editar conexão com abas | Nome/cor atualizam na hora as abas já abertas e a árvore; usuário/senha/destino/privilege **só na próxima aba** (botão "Salvar e abrir nova aba" disponível para abrir com as novas credenciais). |
| Paleta | Ametista (padrão), Azul, Ciano, Esmeralda, Âmbar, Laranja, Rosa, Vermelho, Sem cor. |

### Fora de escopo (v1)

Modos **dual session** e **single session**; **SID como tipo próprio** (legado `host:porta:SID`
continua aceito como TNS/connect string); **seletor de Oracle Home/OCI Library** (o cliente é
fixo/embarcado, com override de diagnóstico `OCTOBASE_CLIENT_LIB_DIR`); conexões avulsas sem
salvar; pastas aninhadas; importar formatos de outros produtos (XML do SQL Developer etc.);
autenticação externa, Kerberos e **wallet por conexão** (wallet/`sqlnet.ora` são globais);
cor por sessão (a cor é da conexão).

## 2. Modelo de dados

Arquivo único em `app.getPath('userData')/connections.json`, escrito pelo main com
**write atômico** (tmp + rename). Renderer nunca lê/escreve o arquivo.

```jsonc
{
  "schemaVersion": 2,
  "lastUsedId": "c1",
  "folders": [
    { "id": "f1", "name": "PROD", "order": 0, "collapsed": false }
  ],
  "connections": [
    {
      "id": "c1",
      "name": "XE local",
      "user": "des",
      "connectionType": "serviceName",     // serviceName | tns
      "host": "localhost",                 // serviceName
      "port": 1521,                         // serviceName (default 1521)
      "serviceName": "XEPDB1",              // serviceName
      "tnsAlias": "",                       // tns
      "tnsAdmin": null,                     // tns: pasta do tnsnames.ora | null = TNS_ADMIN do processo
      "connectString": "localhost:1521/XEPDB1", // derivado: EZCONNECT ou alias TNS
      "privilege": "normal",              // normal | sysdba | sysoper
      "color": "amethyst",                // chave da paleta | "none"
      "savePassword": true,
      "passwordScheme": "enc",            // enc | obf | null
      "passwordEnc": "…base64…",          // safeStorage.encryptString
      "passwordObf": null,                // fallback ofuscado (sem keyring)
      "folderId": null,                   // null = raiz
      "order": 0,
      "createdAt": "…", "updatedAt": "…"
    }
  ]
}
```

- **Destino:** `connectString` é sempre **derivado** — `host:porta/serviço` no tipo
  `serviceName`, `tnsAlias` no tipo `tns` — e continua sendo o valor entregue ao driver.
  O tipo TNS aceita um connect string completo (descritor/EZCONNECT) no campo do alias.
- **Migração v1 → v2:** na primeira leitura, `connectString` EZCONNECT vira tipo `serviceName`
  com host/porta/serviço parseados; qualquer outro formato vira tipo `tns` com o texto no
  `tnsAlias` (descritores são preservados; o formato legado `host:porta:SID` é convertido
  para um descritor com `(SID=...)` na hora de entregar ao driver). O arquivo é regravado já na v2.
- **Senhas:** `enc` = `safeStorage` (keyring/DPAPI/Keychain). Sem keyring:
  `obf` = ofuscada (não é segurança real) — a UI mostra ícone de cadeado aberto
  com tooltip e aviso ao marcar "Salvar senha". **Nunca** gravar em texto puro.
- **Validações:** `name` obrigatório, único (case-insensitive, com trim); `user` obrigatório;
  no tipo `serviceName`, `host`, `port` (1–65535) e `serviceName` obrigatórios; no tipo `tns`,
  `tnsAlias` obrigatório (a pasta é opcional e não é validada na gravação). `savePassword` exige
  senha no schema correspondente.
- Nomes duplicados em criação/edição: erro `E_NAME_DUP` → validação inline no diálogo.

## 3. IPC — extensões do `window.api`

Novos canais (convenção `connections:*`; `oracle:*` existentes permanecem):

| Canal | Entrada | Saída | Notas |
| --- | --- | --- | --- |
| `oracle:clientStatus` | — | `{ ok: true, libDir, configDir, version, source }` ou `{ ok: false, code, message, libDir, configDir, missing[], expected[] }` | Estado do Oracle Client thick, consultado no startup. `ok:false` mantém o banner, desabilita conexões e nunca cai para thin. |
| `connections:list` | — | `{ connections, folders, meta: { keyringAvailable, lastUsedId } }` | Sem senhas; cada item expõe `hasPassword` + `passwordScheme` e o destino estruturado. |
| `connections:save` | record (novo/editado) | record salvo | Gera `id`; valida nome único e o destino por tipo; aceita `password` em claro só para gravar (nunca devolve). |
| `connections:delete` | `{ id, force? }` | `{ status: 'deleted' \| 'pending-tx' \| 'not-found' \| 'debug-abort-failed', debugCount?, debugAbortFailed? }` | Fecha **todas** as sessões abertas da conexão antes de removê-la; se alguma tiver transação suja e sem `force`, retorna `pending-tx` (§7). Com debug ativo, aborta os debugs antes; se o teardown não confirmar, retorna `debug-abort-failed` e **não** remove a conexão. |
| `connections:duplicate` | `id` | record novo | Nome `"NOME (cópia)"` (com sufixo numérico se colidir); senha **não** é copiada; destino copiado inteiro. |
| `connections:test` | `{ id?, draft }` | `{ ok, latencyMs, serverVersion?, error? }` | Usa valores do formulário (campos separados ou string legada); senha vazia em edição → usa a salva. Sessão efêmera: conecta, lê `v$version` (best-effort), fecha. **Não toca nenhuma sessão aberta.** |
| `connections:open` | `{ id, password?, role?: 'sql' \| 'program' }` | `{ status: 'connected' \| 'need-password' \| 'error', user?, db?, message?, connectionId?, sessionId? }` | **Sempre cria uma sessão nova** para uma nova aba; abrir B nunca fecha A. `role: 'program'` identifica a sessão do Program Window (`ACTION = 'Program Window'`); o default é `'sql'`. Resolve credenciais e o destino no main; o alias TNS vira descriptor (pasta da conexão → `TNS_ADMIN`) antes do driver. `configDir` **não** vai no `getConnection` (é global no `initOracleClient`). `password` só quando não há salva (efêmera, não persiste) — sem senha alguma, retorna `need-password` e a UI abre o prompt (§5). Marca `lastUsedId`. Só é chamado por ação do usuário; com o client indisponível retorna `error`. |
| `connections:tnsAliases` | `{ tnsAdmin? }` | `{ ok, dir, path, aliases[], source?: 'client' \| 'parser', error? }` | Lê o `tnsnames.ora` da pasta informada ou do `TNS_ADMIN` do processo via `oracledb.getNetworkServiceNames`. Em thick, se o driver falhar ou não listar, usa o parser local (`source: 'parser'`). Pasta ausente → lista vazia + mensagem. |
| `connections:pickTnsAdmin` | `{ current? }` | `{ canceled?, path? }` | Save/open dialog nativo de diretório para o campo "Pasta do tnsnames.ora". |
| `oracle:disconnect` | `{ sessionId, force? }` | `'closed' \| 'pending-tx'` | Encerra **somente** a sessão da aba (rollback implícito). Com `txDirty` e sem `force`, retorna `pending-tx`. |
| `oracle:compile` | `{ sessionId, request: { owner, name, type, source } }` | `{ ok, executed, errors: [{ line, position, text, type, sequence }], error?, pendingTx }` | Program Window: prefixa `CREATE OR REPLACE` na mesma linha e executa o buffer na sessão própria (`role: 'program'`); consulta `ALL_ERRORS` por owner/name/type. `executed` distingue DDL submetido ao Oracle (inclusive quando o objeto fica inválido) de falha de validação/transporte/IPC. DDL comita implicitamente **apenas essa sessão**. |
| `oracle:errors` | `{ sessionId, owner, name, type? }` | `[{ line, position, text, type, sequence }]` | Consulta `ALL_ERRORS` por objeto; `type` separa `PACKAGE` de `PACKAGE BODY` e alimenta a lista/marcadores da Fonte e de Cabeçalho/Corpo. Sem `type`, mantém a consulta por owner/name. |
| `oracle:completionObjects` | `sessionId` | `[{ name, type }]` | Code Assistant camada 2: TABLE, VIEW, PROCEDURE, FUNCTION e PACKAGE do schema corrente + sinônimos públicos/do schema. Cache no renderer por sessão; DDL limpa. |
| `oracle:completionColumns` | `sessionId, owner, table` | `[{ name, type, nullable, comment }]` | Code Assistant camada 3: colunas de table/view após `alias.` ou nome da tabela. `owner` vazio resolve schema corrente → sinônimo privado → público. |
| `oracle:completionPackageMembers` | `sessionId, owner, name` | `[{ name, kind, signature, detail?, parameters: [{ name, type, mode, position }], returnType?, overload? }]` | Code Assistant camada 4: membros públicos do package após `pkg.`/`schema.pkg.`. `kind` ∈ PROCEDURE, FUNCTION, TYPE, VARIABLE, CONSTANT, EXCEPTION. Overloads vêm em itens separados; a assinatura usa `ALL_PROCEDURES`/`ALL_ARGUMENTS` e os demais membros vêm do spec em `ALL_SOURCE`. `owner` vazio resolve schema corrente → sinônimo privado → público; erro apenas omite a lista. |
| `connections:closeSessions` | `{ connectionId, force? }` | `{ status: 'closed' \| 'pending-tx' \| 'debug-abort-failed', count, debugCount?, debugAbortFailed? }` | Ação "Desconectar" da árvore: fecha todas as sessões da conexão. Se qualquer uma tiver transação suja e sem `force`, retorna `pending-tx` e não fecha nenhuma. Com debug ativo, aborta os debugs antes; falha de teardown ⇒ `debug-abort-failed` e nada é fechado. |
| `connections:layout` | `{ folders?, connections? }` (ordem / `folderId` / `collapsed`) | store público atualizado | Fase 2. Aplica reordenação/movimento, normaliza ordens por container e devolve o estado novo. |
| `folders:save` | `{ id?, name?, order?, collapsed? }` (patch) | record da pasta | Fase 2. Sem `id` cria (nome único, case-insensitive); com `id` atualiza só os campos presentes. |
| `folders:delete` | `id` | `ok` | Fase 2. Excluir pasta **move conexões para a raiz** (confirmação na UI). |
| `connections:exportFile` | — | `{ canceled?, path?, count? }` | Fase 2. Save dialog nativo (default em `downloads`); JSON **v2** sem senhas (ver §9). |
| `connections:importFile` | — | `{ canceled?, imported?, renamed?, foldersCreated? }` | Fase 2. Open dialog nativo; merge (ver §9); aceita arquivo v1 ou v2; arquivo inválido → `Error` com mensagem `Arquivo inválido: …` e **nada muda**. |
| `debug:preflight` | `{ connectionId, sessionId?, owner, name, type }` | `{ ok, canCompile, debugInfo, optimizeLevel, probe, message?, code? }` | Pré-voo do debug (Probe, `DEBUG CONNECT SESSION`, settings); `sessionId` usa a sessão do Program Window. |
| `debug:params` | `{ connectionId, sessionId?, owner, name, type, subprogram?, overload? }` | subprogramas/parâmetros de `ALL_ARGUMENTS` | Diálogo e seletor P10. |
| `debug:start` | `{ tabId, connectionId, password?, owner, name, type, subprogram?, returnType?, values[], breakpoints[], oerBreakpoints? }` | `{ ok, debugId, target, supervisor, stop, oerBreakpoints[] }` | Duas sessões (alvo/supervisora), SYNCHRONIZE e primeiro stop; teto de 3 ⇒ `E_DEBUG_LIMIT` com `active[]`. |
| `debug:continue` / `debug:stepOver` / `debug:stepInto` / `debug:stepOut` | `{ debugId, breakOnException?, skipExternal? }` | stop (`reason`, `oer`, `line`, `skippedExternal?`, `skipLimit?`) | CONTINUE com `runtime_info`, máscara 14/46 e auto-Continue externo no main. |
| `debug:stop` / `debug:end` / `debug:abort` | `{ debugId, confirmTx? }` | `{ ok, aborted, targetClosed, supervisorClosed, message? }` ou `E_DEBUG_TX_OPEN` | Abort/DEBUG_OFF/DETACH/close com teto; nunca `ALTER SYSTEM KILL SESSION`. |
| `debug:variables` / `debug:backtrace` / `debug:sourceUnit` | `{ debugId, ... }` | variáveis, frames ou fonte externa | Inspeção; `sourceUnit` lê `ALL_SOURCE` na supervisora ociosa. |
| `debug:breakpoints` | `{ debugId, op, program, line, breakpoint? }` | `{ breakpoint?, verified, reason?, executable? }` | Breakpoints de linha; `executable` só com `OCTOBASE_DEBUG_LINE_MAP=1`. |
| `debug:oerBreakpoints` | `{ debugId, op:'add'\|'remove'\|'list', oer? }` | `{ oers[], message? }` | OER breakpoints; add/remove só suspenso. |
| `debug:compileForDebug` | `{ connectionId, sessionId?, owner, name, type }` | `{ ok, executed, errors?, debugInfo }` | `ALTER ... COMPILE` com debug info; não muda parâmetros de sessão. |
| `debug:compileDependencies` | `{ sessionId, owner, name, type }` | `{ ok, dependencies[], compiled[], skipped[], failed[] }` | Compila dependências do mesmo schema com debug info antes do alvo; BFS 2 níveis/teto 20; best-effort. |

No debug, `debug:stepOut` usa `break_any_return=512` (não `break_return=16`): o
Probe retorna `reason_finish=8` com `terminated=0`, owner/unit do chamador e linha
seguinte à chamada; a sessão continua suspensa. `reason_finish` só encerra com
`terminated=1` (assim como `reason_exit/abort/knl_exit` 15/21/25). Step Into em unit
de outro owner só gera evento com `DEBUG ANY PROCEDURE`; sem o grant, permanece no
chamador. O skip não exige o grant — o fixture `QC_DEBUG_EXT` concede apenas para
provar o caminho “entrou e foi pulado” (PRD-007).
O Start compila as dependências do mesmo schema com debug info antes do alvo
(`debug:compileDependencies`; BFS 2 níveis/teto 20; `PACKAGE`→`PACKAGE BODY`).
Sem isso, o Step Into em outro objeto apenas avança a linha; falha de dependência
é best-effort e vira aviso, sem impedir o debug do alvo.

Erros de negócio via `Error` com `code` (`E_NAME_DUP`, `E_HAS_PENDING_TX`, `E_IMPORT_INVALID`…).
Regra de ouro: **o renderer nunca recebe uma senha salva.**

**Critérios de aceite — `oracle:completionPackageMembers`:**
- `pkg.` lista exatamente os membros públicos do spec; overloads aparecem como itens separados e
  cada um carrega a própria assinatura/parâmetros.
- `schema.pkg.` e nomes citados funcionam; sem owner, a resolução é schema corrente → sinônimo
  privado → público (`db_link is null`), como em `oracle:completionColumns`.
- Functions/procedures trazem `parameters` com `name`, `type` e `mode`; functions trazem
  `returnType`; types/variables/constants/exceptions trazem `signature` e `detail`.
- O renderer usa notação nomeada no snippet e não duplica `(` quando ele já existe; um qualificador
  que seja alias/tabela do statement não recebe membros de package.
- Cache por sessão + `owner.package`; DDL na própria aba limpa; falha de dicionário/source devolve
  lista vazia sem derrubar o Code Assistant.

## 4. UI — árvore de conexões (painel "Conexões")

Substitui o formulário no painel atual. Header: título + contador (`N pasta(s) · N`) e, na
barra da árvore: filtro + `+` (nova conexão) + menu de overflow (Nova pasta, Importar,
Exportar). Lista com scroll, cascata de entrada (`--i`), sem spinners.

**Nó — anatomia e interações:**
- Cápsula de cor (3×14, raio 2) + nome; estado à direita: dot muted (desconectada),
  dot `ok` com pulso perpétuo (aba ativa), dot de sessão (aberta em outra aba) ou badge `!`
  (warn, erro de conexão com tooltip).
- Conectada: tint sutil de 8% da cor na linha + subtítulo mono `user@DB_NAME`. Com mais de uma
  aba, o nó mostra um contador (`2`, `3`…) e o subtítulo `N aba(s) de execução` quando não é a ativa.
- **Duplo-clique sempre abre uma nova aba de execução** — inclusive para uma conexão que já tem
  abas. Não há troca destrutiva: abrir B preserva A. `Enter` faz o
  mesmo para teclado. Com transação pendente, a nova aba não é afetada.
- Desconectar **só** pelo menu e fecha **todas** as abas da conexão (com a guarda da §7).
- **`⋯` no hover** (e clique-direito) abre menu de contexto **em HTML** (vidro do design
  system, não menu nativo): Conectar/Nova aba de execução / Desconectar / Testar / Editar /
  Duplicar / Excluir. O rótulo de conexão é **"Nova aba de execução"** quando já há sessões abertas.
  O menu é renderizado em **portal no `body`**: `position: fixed` dentro do painel seria
  reposicionado e cortado pelo `backdrop-filter` + `overflow: hidden` do `.panel`
  (contendo block para descendentes fixos).
- Excluir pede confirmação; se houver abas abertas, encerra todas as sessões antes (com a guarda da §7).
- Erro ao conectar pela árvore: badge `!` + tooltip com a mensagem + notice `danger` inline
  no painel + texto na status bar.
- Ícone de cadeado aberto quando a senha usa `obf` (tooltip explica).

**Pastas (✅ Fase 2):** um nível; header colapsável (chevron + nome + contador) com
Nova conexão na pasta / Renomear / Excluir; colapso persistido (`folders:save`); pastas
vazias sobrevivem; excluir pasta nunca exclui conexões (a confirmação explica). Pastas
vêm antes das conexões soltas na lista.

**Drag & drop (✅ Fase 2; sem zonas desde a correção de layout):** arrastar conexão para o
cabeçalho da pasta (entra no fim), para a dica de pasta vazia ou para qualquer ponto da lista
de irmãos — a metade superior/inferior do item sob o cursor define a posição, indicada por uma
linha de 2px na cor de acento (sem elementos de "zona": nada sobrepõe as linhas). Raiz vazia
revela "soltar aqui para a raiz" durante o arrasto. Pastas também reordenáveis pela metade dos
blocos. Soltar fora cancela sem mudanças; arrasto desabilitado durante o filtro.

**Barra de filtro (✅ Fase 2):** input client-side filtra por nome/usuário/string; enquanto
filtra, a lista fica plana (sem pastas) e o arrasto é desabilitado; `Esc` limpa; vazio
mostra "nada encontrado para …".

**Abas de execução (multi-sessão):** cada aba é uma sessão Oracle independente, ligada a uma
conexão salva. A mesma conexão pode abrir N abas; na árvore, cada conexão com sessões abertas
vira um nó-pai colapsável e lista as abas como filhos verticais abaixo do nó, identificadas
pela cor de acento, nome do arquivo/objeto (ou `SQL Window`/`Modelo`/`Command`), ordinal `#N`
(quando há mais de uma SQL Window, na ordem de abertura), `user@DB`/tipo, `*` de alterado,
badge de debug, `TX` e `×`. As linhas são planas, sem cápsula (sem borda/raio/fundo de caixa); a
aba ativa usa filete lateral de 2px + tint suave na cor da conexão. Cada aba tem SQL, resultados, Explorer, fonte, detalhe de tabela,
status, erro e transação próprios — trocar de aba não mistura nada. Fechar a última aba
preserva o SQL no buffer offline; a próxima aba nasce com esse conteúdo. O Explorer e a
status bar refletem sempre a aba ativa.

**Program Window (fonte editável):** o botão **Editar** da aba Fonte — e das abas Cabeçalho/Corpo
de um package — abre o objeto em uma **nova aba de sessão** na cor da conexão. O editor compila o
buffer atual sem salvar (`CREATE OR REPLACE` prefixado no main), mostra notice de sucesso, lista
navegável de `ALL_ERRORS`, marcadores e decoração da linha no Monaco; em erro, o notice e o
cabeçalho da lista mostram também a primeira linha (`linha N`). A sessão é própria
(`ACTION = 'Program Window'`), então o commit implícito do DDL não confirma a transação da SQL
Window. Enquanto a janela está ativa, o Explorer fica indisponível (ele pertence à sessão de uma
aba SQL) e Commit/Rollback ficam desabilitados. Ao fechar a janela, o Explorer da aba de origem já
reflete o novo `STATUS` — sucesso remove o vermelho, objeto inválido fica vermelho com o chip
`invalid` — sem reconsultar o dicionário. A aba **Fonte** (e **Cabeçalho/Corpo** do package)
também exibe a lista navegável, os marcadores e a linha do erro; ao abrir um objeto que já estava
inválido, a linha vem de `ALL_ERRORS` por owner/name/type, sem exigir recompilação. Um DDL
executado, inclusive inválido, atualiza a fonte de origem com o buffer submetido para que a linha
do erro coincida com o texto exibido; sucesso limpa erros e marcadores, falha de transporte/IPC
mantém a origem anterior. Fechar uma fonte alterada e **não submetida** pede confirmação; uma
compilação que chegou ao Oracle, mesmo que o objeto tenha ficado inválido, limpa esse estado e não
bloqueia o fechamento. Desconectar ou excluir a conexão também avisa quando há buffers de Program
Window não submetidos. Ver `docs/GUIDELINES.md`.

**Identificação no `v$session`:** as sessões abertas pelo app (abas, debug, teste e logon avulso)
recebem `MODULE = 'OctoBase'` (nome provisório, centralizado em `OCTOBASE_MODULE` no
`electron/main.ts`); `ACTION` distingue o papel (`SQL Window`, `Program Window`, `DBMS_DEBUG`,
`Compile`, `Connection test`, `Direct logon`) e `CLIENT_INFO` leva o nome da conexão salva.
Sessões de debug usam `CLIENT_IDENTIFIER = 'octobase:debug-target:<debugId>'` e
`'octobase:debug-sup:<debugId>'`; as demais abas usam `'octobase:<sessionId>'`.
A marcação é best-effort: se o usuário não puder executar os pacotes de
instrumentação, a conexão continua funcionando. Para listar:

```sql
select sid, serial#, username, module, action, client_identifier, client_info
from v$session
where module = 'OctoBase';
```

Ver `docs/GUIDELINES.md`.

**Abas verticais na árvore:** não existe barra horizontal de abas no workspace; abrir qualquer
aba acrescenta um filho na conexão salva correspondente (reexpandindo-a se estiver colapsada),
sem criar linha no grid nem deslocar editor, resultados, Conexões ou Explorer. Com 0 abas não
há nó vazio. O chevron de cada conexão colapsa/expande os filhos sem encerrar sessões (estado
só de UI, não persiste); o cabeçalho da SQL Window (`sessionlabel`) e o chip da status bar
continuam identificando a sessão ativa. As linhas são planas, sem cápsula; a aba ativa é
indicada por filete lateral de 2px na cor da conexão + tint suave, nome em texto primário e
anel do dot reforçado (hover é lavado neutro, sem borda).

**Reordenação:** arrastar uma aba dentro do grupo da mesma conexão reposiciona os filhos
(HTML5 DnD, linha de inserção horizontal de 2px, autoscroll no painel; soltar fora ou em outra
conexão não muda nada). A ordem é apenas visual e não persiste entre reinícios. O `#N`
continua preso à ordem de abertura (`openSeq` da conexão), então reordenar não renumera; fechar
uma aba compacta a numeração das restantes, como antes. Abas de resultado por statement não
participam.

## 5. Diálogo de conexão (modal)

Campos: **Nome**, **Usuário**, **Senha** + checkbox "Salvar senha", **Tipo de conexão**
(Service Name / TNS), destino, **Conectar como** (Normal / SYSDBA / SYSOPER),
**Cor** (swatches das 8 + "Sem cor"), **Pasta** (select "— Sem pasta —" + pastas existentes;
criar pastas pelo menu ⋯ do painel).

- **Destino — Service Name:** campos **Host**, **Porta** (default 1521, 1–65535) e
  **Service name**; o diálogo mostra a prévia `EZCONNECT — host:porta/serviço` que será
  entregue ao driver.
- **Destino — TNS:** campo **Alias TNS** com datalist dos aliases lidos do `tnsnames.ora` e
  campo opcional **Pasta do tnsnames.ora (TNS_ADMIN)** com "Selecionar…" e "Atualizar". Sem pasta,
  vale o `TNS_ADMIN` do processo. O campo aceita também um connect string completo (descritor);
  nesse caso o hint avisa que ele é usado direto. A pasta **resolve o alias para descriptor antes
  de conectar**; `sqlnet.ora`, wallet e NNE são globais (`TNS_ADMIN` ou
  `userData/oracle-config`), não por conexão.
- **Novo:** primário "Salvar e conectar"; secundário "Só salvar"; + "Testar".
- **Edição:** primário "Salvar"; + "Testar" e "Salvar e abrir nova aba" (ação explícita; aparece
  quando a conexão já tem abas abertas).
- **Editar conexão com abas abertas:** notice info "Conexão com abas abertas: usuário/senha/destino
  valem na próxima aba; salvar não derruba as sessões atuais." Nome/cor visuais aplicam
  imediatamente **às abas já abertas** e ao nó da árvore; usuário/senha/destino/privilege só valem
  para a próxima aba.
- **Testar:** resultado inline — sucesso: dot `ok` + `OK em 312 ms — Oracle Database 21c XE`;
  fracasso: `notice--danger` com a mensagem do servidor. Latência real medida; versão real
  do servidor (fallback silencioso se sem permissão de leitura).
- **Keyring ausente + "Salvar senha"**: aviso `warn` inline — "Keyring indisponível: a senha
  será guardada ofuscada (não criptografada)".
- **Prompt de senha** (conectar sem senha salva): mini-modal com a senha + checkbox
  "Salvar senha nesta conexão"; envia `password` efêmera em `connections:open` e abre uma nova aba.
- Validação inline por campo (nome único etc.); `Esc` fecha, `Enter` = ação primária.

## 6. Cores de conexão

Paleta (chaves → papel): `amethyst` (padrão, = accent), `blue`, `cyan`, `esmeralda`,
`âmbar`, `laranja`, `rosa`, `vermelho`, `none` ("Sem cor" → muted neutro do tema).

- Tons de **esmeralda/âmbar/vermelho deliberadamente deslocados** dos semânticos
  (`ok`/`warn`/`danger`) para não confundir cor de conexão com estado da sessão.
- Tokens `--conn-*` no `tokens.css` com variante clara/escura; hex finais calibrados e
  registrados no `DESIGN.md` §2 ("Cores de conexão").
- Aplicação: **nó** (cápsula + tint 8%), **aba de execução** (dot, `#N` e filete/tint quando ativa),
  **editor** (filete de 3px no topo do painel), **status bar** (cápsula do chip de sessão com tint
  10% + dot). O indicador `TX` usa `--warn`, não a cor da conexão.
- Regras: cor nunca é o único indicador de estado; nunca em texto ou fundo de texto;
  contraste verificado nos dois temas.

## 7. Guarda de transação pendente

- O main mantém um flag `txDirty` **em cada `OracleSession`** (uma por aba). A regra por verbo vive em
  `electron/tx-state.ts`: DML (`insert`/`update`/`delete`/`merge`/`lock`, bloco PL/SQL e
  `select … for update`) abre transação; DDL (`create`/`alter table`/`drop`/`truncate`/
  `grant`/…) comita sozinha e **limpa** o flag; `select`/`with`/`explain`, `alter session`,
  `savepoint` e `rollback to savepoint` não mexem. `commit`, `rollback` e nova sessão limpam.
  **Falso-positivo é aceitável** (pede confirmação a mais); falso-negativo não.
- O renderer recebe o flag junto com `oracle:execute`/`oracle:executeScript`
  (`pendingTx`) e acende o par Commit/Rollback do topbar **da aba ativa** (DESIGN.md §§4 e 6).
  As abas verticais na árvore mostram `TX` nas abas com transação pendente, mesmo quando não estão ativas.
- `oracle:disconnect` (fechar aba) retorna `pending-tx` sem `force`; o modal diz que o fechamento
  fará **rollback daquela sessão** e que as outras abas não são afetadas. `connections:closeSessions`
  (ação "Desconectar") aplica a mesma guarda a **todas** as sessões da conexão: se qualquer uma
  estiver suja, nada é fechado até o usuário confirmar; ao confirmar, todas sofrem rollback.
- `connections:delete` aplica a guarda ao conjunto de sessões da conexão antes de removê-la.
- Abrir uma nova aba (`connections:open`) **não** toca nas sessões existentes, então não há
  `pending-tx` nesse caminho.
- Sessões de debug (alvo/supervisora) não entram no `txDirty` da aba, mas
  `closeSessions`/`delete` abortam o debug antes das sessões e devolvem
  `debugCount`/`debugAbortFailed` (PRD-006).

## 8. Startup e encerramento

- **Oracle Client thick antes da janela.** O main resolve o Instant Client
  (`usr/lib` no Linux / `resources/instantclient` no Windows, `vendor/instantclient/<platform>-<arch>` ou
  `OCTOBASE_CLIENT_LIB_DIR`), garante a pasta global (`TNS_ADMIN` ou
  `userData/oracle-config`) e chama `initOracleClient` **uma única vez**, antes de criar a janela e
  antes de qualquer IPC de conexão. Exige `oracledb.thin === false`. No Linux faz um re-exec único
  para aplicar `LD_LIBRARY_PATH` (o loader não enxerga mudanças de env depois do start). Falha não
  derruba o editor: banner com causa/caminho, conexões desabilitadas, diálogo na primeira falha e
  **nenhum** fallback thin.
- **Boot desconectado.** O startup só lê `connections:list`; nenhuma conexão salva abre sessão
  sozinha, mesmo com `savePassword` e senha gravada (`lastUsedId` continua sendo metadado do
  store, sem efeito de conexão). Conectar é sempre explícito: duplo-clique, menu "Conectar" ou
  "Salvar e conectar" no diálogo.
- **Encerramento encerra as sessões.** No `before-quit`, o main fecha todas as sessões de execução
  do registry e a sessão de debug antes de sair (rollback implícito de transações pendentes, sem
  diálogo). Há um teto de 3 s para uma conexão morta não travar o fechamento; se estourar, o app
  sai mesmo assim e o servidor descarta a sessão órfã.

## 9. Importar / Exportar

- **Export** (`connections:exportFile`): JSON `{ schemaVersion: 2, exportedAt, folders,
  connections }` **sem** `password*`, sem `savePassword`/`passwordScheme`; cada conexão leva o
  destino estruturado (`connectionType`, `host`, `port`, `serviceName`, `tnsAlias`, `tnsAdmin`)
  e o `connectString` derivado. Save dialog nativo; nome sugerido
  `octobase-conexoes-AAAA-MM-DD.json`. Pastas saem como nomes (em ordem) e cada conexão
  referencia `folderName` (null = raiz); a ordem dos itens no array preserva a ordem de exibição.
- **Import** (`connections:importFile`): open dialog; valida JSON + `schemaVersion` (**1 ou 2**) +
  estrutura + campos obrigatórios; inválido → `Arquivo inválido: …` e **nada muda**
  (validação antes de gravar). Conexões v1 (só `connectString`) são migradas pelo mesmo parser do
  store. Merge: pastas do arquivo são criadas (vazias inclusive) ou reaproveitadas por nome
  (case-insensitive); conexões entram sem senha
  (`savePassword:false`) e conflitos de nome são renomeados (`ALFA (2)`); campos cosméticos
  inválidos caem para `normal`/`amethyst`. Retorna resumo
  (`imported`, `renamed`, `foldersCreated`) exibido na status bar
  ("Importação concluída: 12 importada(s), 3 renomeada(s), 1 pasta(s) criada(s)").
- Escrita atômica após merge em memória; falha no meio não corrompe o arquivo.

## 10. Fases de implementação

**Fase 1 — núcleo (✅ concluída em 2026-10-16):** store JSON + safeStorage; canais `connections:list/save/delete/duplicate/test/open`; árvore substituindo o formulário; diálogo; CRUD completo; testar; conectar/desconectar/trocar; prompt de senha; "Conectar como"; cores (tokens + nó/editor/status bar); validações e estados vazios/erro.

**Fase 2 — organização (✅ concluída em 2026-10-16):** pastas (1 nível) com colapso persistido e ciclo criar/renomear/excluir (excluir devolve à raiz); drag & drop de conexões (mover entre pastas/raiz + reordenar) e de pastas, com linha de inserção de 2px; `connections:layout`, `folders:save/delete`; importar/exportar (JSON sem senhas, merge com renomeação de conflitos); filtro client-side; campo Pasta no diálogo. *Correções (2026-10-16): (1) o D&D foi reescrito sem elementos de zona — as antigas zonas de 10px sobrepunham 4px de cada linha (roubavam hover/clique nas bordas) e duplicavam alvos entre a última pasta e a raiz; agora o container calcula o índice pela metade do item sob o cursor e a linha de inserção é pseudo-elemento da própria linha (ritmo vertical idêntico ao da Fase 1). (2) O estado vazio do painel Conexões perdeu a lista de passos (redundante com os botões): ficou arte + título + uma linha de dica + ações em duas colunas compactas de largura igual (`width: fit-content` — nada de esticar até a borda); o corpo do painel ganhou `overflow-x: hidden` (`.panel__body--tree`) — na árvore, scroll horizontal nunca é intencional (linhas são fluidas). O `EmptyState` genérico (Resultados/Fonte) mantém os passos empilhados com o texto em `--fs-meta`. (3) Os menus `.popmenu` passaram a ser renderizados em portal no `body`: dentro do painel, o `backdrop-filter` do `.panel` virava containing block do `position: fixed` e o `overflow: hidden` cortava o menu — clicar no `⋯` não mostrava nada. (4) O estado vazio ganhou variante para a **coluna lateral**: em `>1080px` o shell vira `320px + workspace` e o painel Conexões vive na rail de 320px; lá a arte é ocultada (como nos demais painéis da lateral) e as ações empilham em largura total (`@media (min-width: 1081px)`, escopado em `.panel__body--tree`). Lado a lado, os botões ficavam com 64px (rótulo estourando) e a grade `1fr 1fr` não cabia nos ~136px de conteúdo — gerava o scroll horizontal no painel. No layout ≤1080px (painel em largura total) permanece arte + ações compactas lado a lado.*

**Fase 3 — resiliência:** guarda de transação pendente; falha com `!`; avisos de keyring por conexão; polimentos (tooltips, micro-interações, `reduced-motion`). *(A reconexão automática no startup, prevista nesta fase, foi removida em 2026-10-21 — §8.)*

**Fase 4 — multi-sessão (✅ concluída em 2026-10-20):** registry `Map<sessionId, OracleSession>` no main; toda chamada Oracle carrega `sessionId`; `connections:open` sempre cria sessão nova; `connections:closeSessions` fecha todas as sessões de uma conexão; abas de sessão verticais na árvore com nome, cor, `#N` e indicador `TX`; estado de SQL/resultados/Explorer/fonte/tabela/transação por aba; duplo-clique e menu "Nova aba de execução"; fechamento de aba e desconexão com guarda de transação por sessão. As abas ficam na janela principal.

**Fase 5 — destino da conexão (✅ concluída em 2026-10-21; ajustada ao thick em 2026-11-15):** schema v2 com `connectionType`, `host`, `port`, `serviceName`, `tnsAlias`, `tnsAdmin` e `connectString` derivado; migração automática de arquivos v1 (EZCONNECT → Service Name; demais → TNS); tipo **Service Name** gera EZCONNECT a partir dos campos separados; tipo **TNS** resolve o alias via `tnsnames.ora` e o converte para **descriptor** antes do driver (pasta da conexão → `TNS_ADMIN`; sem `configDir` no `getConnection`); canais `connections:tnsAliases` e `connections:pickTnsAdmin`; datalist de aliases, pasta TNS com "Selecionar…/Atualizar" e prévia do connect string no diálogo; validações por tipo; export v2 e import v1/v2.

## 11. Critérios de aceite (resumo)

- Salvar conexão → reabrir o app → ela persiste com cor e senha (keyring);
- Conexão **Service Name** com host/porta/serviço separados conecta e o título mostra
  `user@host:porta/serviço`;
- Conexão **TNS** com alias resolve pelo `tnsnames.ora` da pasta informada ou pelo `TNS_ADMIN`;
  pasta ausente/alias inexistente mostra a mensagem real do driver no Testar;
- Arquivo de conexões v1 (string única) é migrado na primeira leitura sem perder o destino:
  EZCONNECT vira Service Name; alias/descritor vira TNS;
- Testar com o banco fora do ar mostra a mensagem real do servidor sem afetar nenhuma sessão aberta;
- Abrir A e depois B mantém **as duas** ativas, cada uma com sua aba nomeada e cor;
- Duplo-clique na mesma conexão abre `#1`, `#2`… com resultados e transações independentes;
- Trocar entre abas **não** reconsulta o dicionário nem recarrega o detalhe/fonte: tipo,
  seleção, abas do detalhe, scroll/cursor da fonte e resultados voltam como estavam;
- Filtrar o Explorer por nome e tipo (vazio, `%`/`_`, especiais, Unicode e entradas longas); o
  X do tipo volta para `%` na hora e o owner é fixo no usuário da conexão
  não derruba a UI; um erro inesperado de render mostra um cartão recuperável em vez de tela preta;
- Commit/Rollback agem só na aba ativa; as abas verticais na árvore marcam `TX` nas demais;
- Fechar aba com transação pendente pede confirmação e faz rollback só daquela sessão;
- Fonte de procedure/function/trigger/type/package abre em Program Window na cor da conexão;
  compilar sem editar mostra sucesso, e um erro de sintaxe mostra a mensagem, o marcador, a
  decoração e a linha (`linha N` no notice e no cabeçalho da lista); um objeto que compila mas fica
  inválido mostra **"Compilação com erros"**, fica vermelho com o chip `invalid` no Explorer ao
  fechar a janela, exibe a mesma lista/marcadores na Fonte (ou Cabeçalho/Corpo) e o fechamento não
  alega que a compilação não foi feita; abrir depois um objeto já inválido também mostra a linha
  na Fonte; fechar o buffer sujo antes de compilar pede confirmação;
- "Desconectar" fecha todas as abas da conexão (com guarda de transação e de buffers de Program
  Window sujos); as demais conexões continuam ativas;
- Cor aparece nos 3 pontos (árvore, aba/editor e status bar) e sobrevive a reload e troca de tema;
- Editar conexão com abas abertas não derruba sessões; "Salvar e abrir nova aba" usa as novas credenciais;
- Pastas: criar, colapsar (persiste), arrastar conexão para dentro/fora, excluir pasta sem perder conexões;
- Export sem senhas; import mescla renomeando conflitos; arquivo inválido não altera nada;
- Reabrir o app não abre sessão nenhuma: a lista aparece desconectada até o usuário conectar;
- `v$session` identifica cada sessão aberta com `MODULE = 'OctoBase'`, ação e
  `CLIENT_IDENTIFIER` coerentes; fechar a aba remove a linha e sair do app deixa 0 sessões com a marca;
- Fechar o app encerra todas as sessões ativas (execução + debug) sem deixar conexões penduradas;
- Sem keyring → aviso claro e senha gravada como ofuscada (nunca texto puro).

## 12. Mapa de implementação

| Arquivo | Responsabilidade |
| --- | --- |
| `electron/connections-store.ts` *(novo)* | File store em `userData`, safeStorage/fallback, CRUD, validações, merge de import; alvo estruturado (`connectionType`/`host`/`port`/`serviceName`/`tnsAlias`/`tnsAdmin`), `connectString` derivado e migração v1→v2 |
| `electron/main.ts` | Canais `connections:*`, `folders:*`, `debug:*` (incl. `debug:compileDependencies`); registry multi-sessão (`Map<sessionId, OracleSession>`, `txDirty` por sessão); resolver de credenciais e de destino (alias TNS → descriptor; sem `configDir` no `getConnection`); init thick (`oracleClient`) e `oracle:clientStatus`; `connections:tnsAliases`/`connections:pickTnsAdmin`; `identifyOracleSession` (marca `MODULE`/`ACTION`/`CLIENT_IDENTIFIER`/`CLIENT_INFO` no `v$session`); `oracle:compile` (buffer atual, `ALL_ERRORS` estruturado) e `oracle:errors` (erros por objeto/tipo para a Fonte); guards de quit/reload e detector de vazamento |
| `electron/oracleClient.ts` *(novo)* | `resolveClientDir` (packaged/dev/override), `initThickClient` com `oracledb.thin === false`, códigos estáveis de erro e diagnóstico de arquivos ausentes |
| `electron/oracleConfig.ts` *(novo)* | Pasta global de configuração (`TNS_ADMIN` → `userData/oracle-config`), criação idempotente sem arquivos default |
| `electron/tnsnames.ts` *(novo)* | Parser local do `tnsnames.ora` (multilinha, comentários, casing, alias entre aspas), resolução de alias e precedência da pasta TNS |
| `electron/connectionOptions.ts` *(novo)* | Opções do driver sem `configDir`; caminho único de open/test/debug/DDL |
| `electron/debug/*` | Motor DBMS_DEBUG: `debugClient` (protocolo), `debugSession` (registry, start/continue/stop, OER, skip externo), `debugRegistry` (teto 3), `target` (binds P5), `params`/`preflight`, `compileForDebug`, `sessionCompile`, `debugModel`, `robustness` |
| `src/debug/*` | UI do debug: `programDebug` (estado/breakpoints/OER, hover helper `debugHoverContents`/`isDebugIdentifier`), `DebugParamsDialog`, `DebugInspector`, `DebugExternalView` (fonte read-only + hover GET_VALUE), `paramValues`, `commands` |
| `src/ui/ActionButton.tsx` | Botão de ação denso (`.btn--action`, 30px) com ícone + rótulo + `<kbd>`; tons semânticos accent/debug/ok/warn/danger para Editar, Debug e controles de execução |
| `scripts/setup-debug-test.sql` | Fixtures `qc_debug_test`/`qc_debug_ext`, grants, compilação debug e objetos `dbg_smoke_*`; idempotente (2× comprovado em 2026-11-09) |
| `scripts/debug-smoke.mjs` / `debug-ui-smoke.mjs` | Smokes opt-in: motor DBMS_DEBUG (18 checks) e janela Electron via CDP/preload/IPC + fluxo de clique real (4 checks); relatórios JSON no PRD-007 |
| `electron/preload.ts` | Expansão do `window.api` (sem expor segredos); toda chamada Oracle recebe `sessionId`; canais de TNS |
| `src/connections/ConnectionTree.tsx` *(novo)* | Árvore, pastas, abas verticais de sessão colapsáveis, drag & drop, menus, filtro |
| `src/connections/ConnectionDialog.tsx` *(novo)* | Modal de criar/editar + Testar + select de Pasta + "Salvar e abrir nova aba"; tipo Service Name/TNS, campos do destino e datalist de aliases |
| `src/connections/FolderDialog.tsx` *(novo)* | Modal de criar/renomear pasta |
| `src/connections/PasswordPrompt.tsx` *(novo)* | Mini-modal de senha |
| `src/connections/colors.ts` *(novo)* | Mapa chave de cor ↔ token CSS |
| `src/connections/types.ts` *(novo)* | Tipos compartilhados com o preload (`OpenResult.sessionId`, `ConnectionType`, `SaveDraft` estruturado, `TnsAliasesResult`, prévia do EZCONNECT) |
| `src/App.tsx` | Integração: `SessionTab[]` + estado por aba, Explorer/editor/resultados da aba ativa, guardas de transação, startup; `ProgramWindow`/`ProgramEditor` (Monaco editável, markers de `ALL_ERRORS`, lista navegável) e `SourceView` com erros/markers na Fonte e em Cabeçalho/Corpo; `prepareDebug` compila dependências com debug info antes do alvo |
| `src/styles/tokens.css` + `src/styles/app.css` | Tokens `--conn-*` e componentes (nó, pasta, swatch, inserção de drag) |
| `DESIGN.md` | Nova seção "Cores de conexão" (hex calibrados, Fase 1) |

## 13. Riscos e pontos em aberto

- **Heurística do `txDirty`**: decisões de `WITH`+DML (23ai) e statements aninhados serão validadas na Fase 3; na dúvida, marcar sujo.
- **Multi-sessão**: cada aba consome uma conexão Oracle real; um usuário que abra dezenas de abas pode esgotar `sessions`/`processes`. O trade-off é mais flexível, porém consome mais sessões; medir antes de impor limite. Por ora, a UI deixa explícito quantas abas estão abertas.
- **Debugger**: cada debug usa **duas** sessões (alvo + supervisora), com teto de 3 debugs; o encerramento faz rollback (nunca commit) e avisa se `V$SESSION.TADDR` estiver aberto. A compilação silenciosa com debug info **altera o objeto no banco** (`PLSQL_DEBUG=TRUE`, `PLSQL_OPTIMIZE_LEVEL=1`), inclusive as dependências do mesmo schema compiladas no Start. Reload/crash do renderer aborta os debugs no main; não há reattach de UI no v1. O smoke real de 2026-11-09 passou **18/18** (motor) e **4/4** (janela Electron/preload/IPC + fluxo de clique Explorer→Debug→Iniciar→Step Into→modal→Stop), com 0 sessões `octobase:debug-%`; Step Out usa `break_any_return=512` e `reason_finish=8`/`terminated=0` não encerra. Step Into em owner externo só entra com `DEBUG ANY PROCEDURE` (o skip não exige o grant); em dependência do mesmo schema sem debug info, o Start a compila antes do alvo. Os controles da toolbar de debug são icon-only (30×30), com rótulo/atalho no `title`/`aria-label` para o hover; Editar/Debug mantêm rótulo. O hover de variável funciona no Program Window e no popup da unit externa (GET_VALUE no frame atual); o smoke de UI valida `l_value=7` no modal e exige o tooltip a menos de 80 px do mouse. O `.dialog` usa `animation-fill-mode: backwards` para não reter transform e não deslocar widgets `fixed` do Monaco. Pixels/tema não são automatizados (sem Playwright/Xvfb); permanecem checklist manual no ledger. O `debugConn` global do MVP foi removido.
- **Keyring no Linux** depende de libsecret/kwallet; testar o caminho `obf` simulando keyring ausente.
- **TNS no thick**: a pasta por conexão deixa de ir ao driver como `configDir`; o alias é
  resolvido para descriptor por um parser local (pasta da conexão → `TNS_ADMIN`). `sqlnet.ora`,
  wallet e NNE são globais. SID como tipo próprio não existe: o legado `host:porta:SID` entra como
  TNS/connect string e o main o converte para um descritor `(SID=...)`.
- **Thick obrigatório**: não há flag para voltar a thin; um client ausente/incompatível bloqueia
  todas as conexões. O instalador cresce ~234 MB (Instant Client Basic). Linux depende de
  `libaio`/glibc; Windows depende de VC++ 2015–2022 x64. No Linux, o re-exec de
  `LD_LIBRARY_PATH` acontece **a cada abertura** (sem launcher que exporte a variável):
  o marcador `OCTOBASE_CLIENT_REEXEC` só vive no ambiente do filho. Um launcher ou
  atalho com `LD_LIBRARY_PATH` começando pela pasta do cliente elimina o reinício.
- **Wallet global**: `cwallet.sso`/`ewallet.pem` precisam estar na pasta global; não há wallet por
  conexão.
- **`tnsnames.ora`**: a leitura de aliases é best-effort (arquivo ausente/ilegível apenas esvazia o datalist); nenhum conteúdo do arquivo é executado ou logado.
- **`CLIENT_IDENTIFIER`**: a identificação usa esse campo para diferenciar abas
  (`octobase:<sessionId>`); schemas com VPD/auditoria que leem
  `SYS_CONTEXT('USERENV','CLIENT_IDENTIFIER')` passam a ver esse valor. Se o ambiente depender do
  campo, limitar a marca a `MODULE`/`CLIENT_INFO` (docs/GUIDELINES.md).
- **Hex das 8 cores**: calibrados e registrados no `DESIGN.md` §2 (implementados como `--conn-*` na Fase 1).
- `App.tsx` já é grande — a feature entra em componentes próprios (`src/connections/*`).

## 14. Troubleshooting do thick

O banner de startup mostra código, pasta esperada e arquivos ausentes. O log do main usa
`[oracle]` e nunca inclui senhas.

| Sintoma / código | Causa provável | Correção |
| --- | --- | --- |
| `DPI-1047` / `E_ORACLE_CLIENT_MISSING` | bibliotecas do cliente ausentes/incompletas (`usr/lib` no Linux, `resources/instantclient` no Windows) ou `OCTOBASE_CLIENT_LIB_DIR` inválido | Reinstalar o OctoBase ou apontar a variável para um Instant Client Basic 19c x64; conferir `oci.dll`/`libclntsh.so` e os arquivos irmãos. |
| `NJS-118` | Tentativa de conexão antes do `initOracleClient` (bug de ordem) | Reiniciar o app; se persistir, reportar com o log `[oracle]`. O guard de IPC bloqueia conexões antes do init. |
| `NJS-090` | Client já inicializado | Inofensivo; o main trata como sucesso quando `oracledb.thin === false`. |
| `NJS-500` / `NJS-532` / `ORA-12660` | Servidor exige NNE/checksumming e o client/política não bate | Colocar `sqlnet.ora` com `SQLNET.ENCRYPTION_CLIENT=REQUIRED` (e checksum, se exigido) na pasta global; confirmar os `.dll`/`.so` de crypto do Basic. |
| `libaio.so.1: cannot open shared object file` (Linux) | Dependência do Instant Client | Instalar `libaio1` (Debian/Ubuntu antigo) ou `libaio1t64` (24.04+); o `.deb` declara `libaio1 | libaio1t64`. |
| `VCRUNTIME140.dll` / `MSVCP140.dll` ausente (Windows) | VC++ 2015–2022 x64 não instalado | Instalar o Redistributable x64 (requisito do `oci.dll`); validar com `dumpbin /dependents oci.dll`. |
| Alias TNS não resolve | `tnsnames.ora` ausente/ilegível ou alias não está no arquivo | Informar a pasta no diálogo ou definir `TNS_ADMIN`; `IFILE` não é seguido pelo parser — se o alias depender dele, o valor original é entregue ao Oracle Client. |
| Wallet/`sqlnet.ora` ignorados | Arquivo no lugar errado | Colocar em `TNS_ADMIN` ou em `userData/oracle-config`; não há configuração por conexão. |
| App reinicia uma vez no Linux | Re-exec para aplicar `LD_LIBRARY_PATH` | Esperado; o marcador `OCTOBASE_CLIENT_REEXEC=1` impede loop. |

Pastas de configuração:

- Linux: `$TNS_ADMIN` ou `~/.config/octobase/oracle-config`.
- Windows: `%TNS_ADMIN%` ou `%APPDATA%\octobase\oracle-config`.
- Cliente embarcado: `$APPDIR/usr/lib` no AppImage, `/opt/OctoBase/usr/lib` no `.deb`,
  `resources\instantclient` nos artefatos Windows; `vendor/instantclient/<platform>-<arch>`
  em dev.
- Override de diagnóstico: `OCTOBASE_CLIENT_LIB_DIR` (legado: `ORACLE_CLIENT_LIB_DIR`).
- O banner lista quais arquivos globais existem (`sqlnet.ora`, `tnsnames.ora`,
  `cwallet.sso`, `ewallet.pem`); sem `sqlnet.ora` na pasta, um banco com NNE
  obrigatório falha com `NJS-500`/`NJS-532`.
- `NLS_LANG` não é definida nem removida pelo app: o `node-oracledb` thick usa
  AL32UTF8 sempre. Se vier definida no ambiente, o log registra e o valor não
  afeta o charset.

### Matriz mínima de Linux

| Distro | Pacote de `libaio` | Estado |
| --- | --- | --- |
| Ubuntu 22.04 x64 | `libaio1` | alvo declarado no `.deb`; **não testado** neste host |
| Ubuntu 24.04 x64 | `libaio1t64` | alvo declarado no `.deb` como alternativa; **não testado** |
| RHEL 9 x64 | `libaio` | alvo do AppImage; **não testado** |
| Arch/Manjaro (host de desenvolvimento) | `libaio` presente | AppImage extraído abre e inicializa thick; `ldd` sem dependência ausente |

O `.deb` declara `libaio1 | libaio1t64`; o AppImage conta com a biblioteca do
sistema (não embute `libaio` por conta do LGPL). Em qualquer distro, `ldd
usr/lib/libclntsh.so` (dentro do AppDir) com a pasta no `LD_LIBRARY_PATH` deve
resolver tudo.

### Reinício no Linux

Sem um launcher que exporte `LD_LIBRARY_PATH` começando pela pasta do cliente,
o app re-executa a si mesmo **em toda abertura** (o marcador
`OCTOBASE_CLIENT_REEXEC` existe só no ambiente do filho). É invisible para o
usuário além de um segundo de reinício; para evitá-lo, exporte a variável no
atalho/serviço.
