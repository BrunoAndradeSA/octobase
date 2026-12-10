# Seed de teste — usuário `DES` (Oracle XE 21c)

Script: [`seed_des.sql`](seed_des.sql)

Cria um schema pequeno, mas representativo, para validar a IDE contra o Oracle
real que roda no container `oracle-db` (imagem `gvenzl/oracle-xe:21-slim`,
PDB `XEPDB1`).

## Como executar

Conectado como `DES`:

```bash
docker exec -i oracle-db sqlplus -S 'DES/<senha>@localhost:1521/XEPDB1' \
  < db/seed_des.sql
```

Alternativa: copie o arquivo para dentro do container e execute com `@`:

```bash
docker cp db/seed_des.sql oracle-db:/tmp/seed_des.sql
docker exec -it oracle-db sqlplus 'DES/<senha>@localhost:1521/XEPDB1' @/tmp/seed_des.sql
```

A conexão salva no OctoBase (`des` em `localhost:1521/XEPDB1`) continua
válida; o script não altera a senha do usuário.

## O que é criado

### Tabelas e relacionamentos

```
CLIENTE 1---N PEDIDO 1---N ITEM_PEDIDO N---1 PRODUTO N---1 CATEGORIA
PEDIDO  1---N MOVIMENTO_ESTOQUE
PRODUTO 1---N MOVIMENTO_ESTOQUE
LOG_AUDITORIA (tabela independente, alimentada por rotinas/triggers)
```

| Tabela | Destaques |
| --- | --- |
| `CLIENTE` | Tabela pré-existente preservada; ganha PK, e-mail único, cidade/UF, data de cadastro, ativo e índice `(CIDADE, UF)`. |
| `CATEGORIA` | PK, nome único, check de ativo, sequence. |
| `PRODUTO` | PK, FK para categoria, SKU único, `CLOB` de descrição, checks de preço/estoque, índice por categoria e índice function-based em `UPPER(NOME)`. |
| `PEDIDO` | PK, FK para cliente, check de status, índice por cliente e por `(STATUS, DATA_PEDIDO)`, observação `CLOB`. |
| `ITEM_PEDIDO` | PK, FKs para pedido/produto, unique `(PEDIDO_ID, PRODUTO_ID)`, `SUBTOTAL` como coluna virtual. |
| `MOVIMENTO_ESTOQUE` | Histórico de entrada/saída/ajuste, FKs para produto e pedido. |
| `LOG_AUDITORIA` | Log de operações com usuário e timestamp. |

### Outros artefatos

- **Sequences**: `SEQ_CLIENTE` (inicia em 100), `SEQ_CATEGORIA`, `SEQ_PRODUTO`,
  `SEQ_PEDIDO`, `SEQ_ITEM_PEDIDO`, `SEQ_MOVIMENTO`, `SEQ_LOG`.
- **Views**: `VW_PRODUTO_CATEGORIA`, `VW_ESTOQUE_BAIXO`, `VW_PEDIDO_RESUMO`,
  `VW_CLIENTE_RESUMO`, `VW_AUDITORIA_RECENTE`.
- **Functions**: `FN_TOTAL_PEDIDO`, `FN_ESTOQUE_DISPONIVEL`,
  `FN_CLASSIFICA_ESTOQUE`.
- **Procedures**: `PRC_ATUALIZA_TOTAL_PEDIDO`, `PRC_ADICIONA_ITEM`,
  `PRC_CANCELA_PEDIDO`, `PRC_REAJUSTA_PRECO`, `PRC_LISTA_PRODUTOS`
  (com `SYS_REFCURSOR` de saída).
- **Package**: `PKG_VENDAS` (spec + body) com criação de pedido, inclusão de
  item, cancelamento, ajuste de estoque e relatório por cliente.
- **Triggers**: normalização de cliente/produto, auditoria de status de pedido
  e preenchimento de preço em item.

## Dados de exemplo

- 5 clientes (um inativo), 5 categorias (uma inativa), 9 produtos
  (um sem estoque, um com estoque baixo, um inativo), 5 pedidos em status
  `NOVO`, `PAGO`, `ENVIADO` e `CANCELADO`.
- O script faz testes negativos e confirma que estoque insuficiente, cliente
  inativo e pedido cancelado são bloqueados.
- Ao final, valida que `PEDIDO.VALOR_TOTAL` bate com a soma dos itens e que o
  estoque bate com o líquido dos movimentos.
- Também coleta estatísticas do schema (`DBMS_STATS`) para o Explorer exibir
  contagens de linhas atualizadas.

## Reset

O script é um **reset dos objetos de teste**: dropa e recria as tabelas,
sequences, views, rotinas, package e triggers listados acima. A tabela
`CLIENTE` é preservada, mas as linhas de ID 1..5 são normalizadas com os dados
de exemplo. Não use este script em um schema com dados reais.
