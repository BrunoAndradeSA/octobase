-- ============================================================================
-- OctoBase — carga de teste para o usuário DES
-- Oracle Database 21c XE (PDB XEPDB1)
--
-- Objetivo:
--   Criar um schema pequeno, mas representativo, para validar a IDE contra um
--   banco Oracle real: tabelas com PK/FK, índices, checks, sequences, views,
--   functions, procedures, package e triggers.
--
-- Execução (dentro do host, com o container oracle-db em execução):
--   docker exec -i oracle-db sqlplus -S 'DES/<senha>@localhost:1521/XEPDB1' \
--     < db/seed_des.sql
--
-- Observações:
--   * Execute conectado como DES. O script aborta se o usuário da sessão não
--     for DES, para não criar objetos no schema errado.
--   * O script é um reset dos objetos de teste: dropa e recria as tabelas,
--     sequences, views, rotinas e triggers listados abaixo.
--   * A tabela CLIENTE é preservada. O script adiciona colunas/constraints que
--     faltarem e faz MERGE dos clientes de exemplo (IDs 1..5).
--   * Não há COMMIT dentro de procedures/packages; o commit é feito ao final
--     da carga, como em uma sessão normal da IDE.
-- ============================================================================

SET SERVEROUTPUT ON SIZE UNLIMITED
SET DEFINE OFF
SET FEEDBACK OFF
SET ECHO OFF
SET VERIFY OFF
SET LINESIZE 240
SET PAGESIZE 200
WHENEVER SQLERROR EXIT SQL.SQLCODE

PROMPT === Verificando usuário ===
DECLARE
  v_user VARCHAR2(30) := SYS_CONTEXT('USERENV', 'SESSION_USER');
BEGIN
  IF v_user <> 'DES' THEN
    RAISE_APPLICATION_ERROR(-20000, 'Execute conectado como DES. Usuário atual: ' || v_user);
  END IF;
  DBMS_OUTPUT.PUT_LINE('Usuário: ' || v_user || ' | Schema: ' || SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA'));
END;
/

PROMPT === Garantindo a tabela CLIENTE ===
BEGIN
  EXECUTE IMMEDIATE 'CREATE TABLE CLIENTE (ID NUMBER, NOME VARCHAR2(100), IDADE NUMBER(3))';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE != -955 THEN RAISE; END IF; -- ORA-00955: nome já usado
END;
/

BEGIN
  EXECUTE IMMEDIATE 'ALTER TABLE CLIENTE MODIFY ID DEFAULT NULL';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE != -942 THEN RAISE; END IF; -- ORA-00942: tabela inexistente
END;
/

PROMPT === Removendo objetos de teste anteriores ===
DECLARE
  PROCEDURE drop_obj(p_type VARCHAR2, p_name VARCHAR2) IS
  BEGIN
    EXECUTE IMMEDIATE 'DROP ' || p_type || ' ' || p_name ||
      CASE WHEN UPPER(p_type) = 'TABLE' THEN ' CASCADE CONSTRAINTS PURGE' ELSE '' END;
  EXCEPTION
    WHEN OTHERS THEN
      -- -942 tabela inexistente, -4043 objeto inexistente, -2289 sequence
      -- inexistente, -1418 índice inexistente, -4080/-4091 trigger inexistente.
      IF SQLCODE NOT IN (-942, -4043, -2289, -1418, -4080, -4091) THEN RAISE; END IF;
  END;
BEGIN
  drop_obj('TRIGGER',   'TRG_CLIENTE_BIU');
  drop_obj('TRIGGER',   'TRG_PRODUTO_BIU');
  drop_obj('TRIGGER',   'TRG_PEDIDO_AU');
  drop_obj('TRIGGER',   'TRG_ITEM_PEDIDO_BI');
  drop_obj('PACKAGE',   'PKG_VENDAS');
  drop_obj('PROCEDURE', 'PRC_LISTA_PRODUTOS');
  drop_obj('PROCEDURE', 'PRC_REAJUSTA_PRECO');
  drop_obj('PROCEDURE', 'PRC_CANCELA_PEDIDO');
  drop_obj('PROCEDURE', 'PRC_ADICIONA_ITEM');
  drop_obj('PROCEDURE', 'PRC_ATUALIZA_TOTAL_PEDIDO');
  drop_obj('FUNCTION',  'FN_CLASSIFICA_ESTOQUE');
  drop_obj('FUNCTION',  'FN_ESTOQUE_DISPONIVEL');
  drop_obj('FUNCTION',  'FN_TOTAL_PEDIDO');
  drop_obj('VIEW',      'VW_AUDITORIA_RECENTE');
  drop_obj('VIEW',      'VW_CLIENTE_RESUMO');
  drop_obj('VIEW',      'VW_PEDIDO_RESUMO');
  drop_obj('VIEW',      'VW_ESTOQUE_BAIXO');
  drop_obj('VIEW',      'VW_PRODUTO_CATEGORIA');
  drop_obj('TABLE',     'LOG_AUDITORIA');
  drop_obj('TABLE',     'MOVIMENTO_ESTOQUE');
  drop_obj('TABLE',     'ITEM_PEDIDO');
  drop_obj('TABLE',     'PEDIDO');
  drop_obj('TABLE',     'PRODUTO');
  drop_obj('TABLE',     'CATEGORIA');
  drop_obj('SEQUENCE',  'SEQ_LOG');
  drop_obj('SEQUENCE',  'SEQ_MOVIMENTO');
  drop_obj('SEQUENCE',  'SEQ_ITEM_PEDIDO');
  drop_obj('SEQUENCE',  'SEQ_PEDIDO');
  drop_obj('SEQUENCE',  'SEQ_PRODUTO');
  drop_obj('SEQUENCE',  'SEQ_CATEGORIA');
  drop_obj('SEQUENCE',  'SEQ_CLIENTE');
END;
/

DECLARE
  PROCEDURE drop_cons(p_name VARCHAR2) IS
  BEGIN
    EXECUTE IMMEDIATE 'ALTER TABLE CLIENTE DROP CONSTRAINT ' || p_name;
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLCODE != -2443 THEN RAISE; END IF; -- ORA-02443: constraint inexistente
  END;
BEGIN
  drop_cons('PK_CLIENTE');
  drop_cons('UX_CLIENTE_EMAIL');
  drop_cons('CK_CLIENTE_IDADE');
  drop_cons('CK_CLIENTE_ATIVO');
END;
/

BEGIN
  EXECUTE IMMEDIATE 'DROP INDEX IX_CLIENTE_CIDADE_UF';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE != -1418 THEN RAISE; END IF; -- ORA-01418: índice inexistente
END;
/

PROMPT === Ajustando a tabela CLIENTE ===
DECLARE
  PROCEDURE add_col(p_name VARCHAR2, p_def VARCHAR2) IS
  BEGIN
    EXECUTE IMMEDIATE 'ALTER TABLE CLIENTE ADD (' || p_name || ' ' || p_def || ')';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLCODE != -1430 THEN RAISE; END IF; -- ORA-01430: coluna já existe
  END;
BEGIN
  add_col('EMAIL',         'VARCHAR2(120)');
  add_col('CIDADE',        'VARCHAR2(80)');
  add_col('UF',            'CHAR(2)');
  add_col('DATA_CADASTRO', 'DATE DEFAULT SYSDATE');
  add_col('ATIVO',         'CHAR(1) DEFAULT ''S''');
END;
/

UPDATE CLIENTE SET ATIVO = 'S' WHERE ATIVO IS NULL;
UPDATE CLIENTE SET DATA_CADASTRO = SYSDATE WHERE DATA_CADASTRO IS NULL;

DECLARE
  v_null NUMBER;
  v_dup  NUMBER;
  v_pk   VARCHAR2(30);
  v_col  VARCHAR2(30);
BEGIN
  SELECT COUNT(*) INTO v_null FROM CLIENTE WHERE ID IS NULL;
  SELECT COUNT(*) INTO v_dup  FROM (SELECT ID FROM CLIENTE GROUP BY ID HAVING COUNT(*) > 1);
  IF v_null > 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'CLIENTE.ID tem valores nulos; ajuste antes de criar a PK.');
  END IF;
  IF v_dup > 0 THEN
    RAISE_APPLICATION_ERROR(-20002, 'CLIENTE.ID tem duplicidades; ajuste antes de criar a PK.');
  END IF;

  BEGIN
    SELECT c.constraint_name, cc.column_name
      INTO v_pk, v_col
      FROM user_constraints c
      JOIN user_cons_columns cc
        ON cc.constraint_name = c.constraint_name
     WHERE c.table_name = 'CLIENTE'
       AND c.constraint_type = 'P'
       AND cc.position = 1;

    IF v_col <> 'ID' THEN
      RAISE_APPLICATION_ERROR(-20003, 'CLIENTE já possui PK em ' || v_col || '; esperado ID.');
    END IF;
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      EXECUTE IMMEDIATE 'ALTER TABLE CLIENTE ADD CONSTRAINT PK_CLIENTE PRIMARY KEY (ID)';
  END;
END;
/

ALTER TABLE CLIENTE ADD CONSTRAINT CK_CLIENTE_IDADE CHECK (IDADE BETWEEN 0 AND 120);
ALTER TABLE CLIENTE ADD CONSTRAINT CK_CLIENTE_ATIVO CHECK (ATIVO IN ('S', 'N'));

DECLARE
  v_dup NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_dup
    FROM (SELECT EMAIL FROM CLIENTE WHERE EMAIL IS NOT NULL GROUP BY EMAIL HAVING COUNT(*) > 1);
  IF v_dup > 0 THEN
    RAISE_APPLICATION_ERROR(-20004, 'CLIENTE.EMAIL tem duplicidades; ajuste antes de criar a constraint única.');
  END IF;
  EXECUTE IMMEDIATE 'ALTER TABLE CLIENTE ADD CONSTRAINT UX_CLIENTE_EMAIL UNIQUE (EMAIL)';
END;
/

CREATE INDEX IX_CLIENTE_CIDADE_UF ON CLIENTE (CIDADE, UF);

DECLARE
  v_max   NUMBER;
  v_start NUMBER;
BEGIN
  SELECT NVL(MAX(ID), 0) INTO v_max FROM CLIENTE;
  v_start := GREATEST(100, v_max + 1);
  EXECUTE IMMEDIATE 'CREATE SEQUENCE SEQ_CLIENTE START WITH ' || v_start || ' INCREMENT BY 1 CACHE 20';
  EXECUTE IMMEDIATE 'ALTER TABLE CLIENTE MODIFY ID DEFAULT SEQ_CLIENTE.NEXTVAL';
END;
/

PROMPT === Criando sequences ===
CREATE SEQUENCE SEQ_CATEGORIA    START WITH 1 INCREMENT BY 1 CACHE 20;
CREATE SEQUENCE SEQ_PRODUTO      START WITH 1 INCREMENT BY 1 CACHE 20;
CREATE SEQUENCE SEQ_PEDIDO       START WITH 1 INCREMENT BY 1 CACHE 20;
CREATE SEQUENCE SEQ_ITEM_PEDIDO  START WITH 1 INCREMENT BY 1 CACHE 20;
CREATE SEQUENCE SEQ_MOVIMENTO    START WITH 1 INCREMENT BY 1 CACHE 20;
CREATE SEQUENCE SEQ_LOG          START WITH 1 INCREMENT BY 1 CACHE 20;

PROMPT === Criando tabelas ===
CREATE TABLE CATEGORIA (
  ID          NUMBER DEFAULT SEQ_CATEGORIA.NEXTVAL,
  NOME        VARCHAR2(80)  NOT NULL,
  DESCRICAO   VARCHAR2(255),
  ATIVO       CHAR(1)       DEFAULT 'S' NOT NULL,
  CRIADO_EM   TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
  CONSTRAINT PK_CATEGORIA      PRIMARY KEY (ID),
  CONSTRAINT UX_CATEGORIA_NOME UNIQUE (NOME),
  CONSTRAINT CK_CATEGORIA_ATIVO CHECK (ATIVO IN ('S', 'N'))
);

CREATE TABLE PRODUTO (
  ID             NUMBER DEFAULT SEQ_PRODUTO.NEXTVAL,
  CATEGORIA_ID   NUMBER        NOT NULL,
  SKU            VARCHAR2(30)  NOT NULL,
  NOME           VARCHAR2(120) NOT NULL,
  DESCRICAO      CLOB,
  PRECO          NUMBER(12,2)  NOT NULL,
  ESTOQUE        NUMBER(10)    DEFAULT 0 NOT NULL,
  ESTOQUE_MINIMO NUMBER(10)    DEFAULT 0 NOT NULL,
  ATIVO          CHAR(1)       DEFAULT 'S' NOT NULL,
  CRIADO_EM      TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
  CONSTRAINT PK_PRODUTO           PRIMARY KEY (ID),
  CONSTRAINT UX_PRODUTO_SKU       UNIQUE (SKU),
  CONSTRAINT FK_PRODUTO_CATEGORIA FOREIGN KEY (CATEGORIA_ID) REFERENCES CATEGORIA (ID),
  CONSTRAINT CK_PRODUTO_PRECO     CHECK (PRECO >= 0),
  CONSTRAINT CK_PRODUTO_ESTOQUE   CHECK (ESTOQUE >= 0 AND ESTOQUE_MINIMO >= 0),
  CONSTRAINT CK_PRODUTO_ATIVO     CHECK (ATIVO IN ('S', 'N'))
);

CREATE TABLE PEDIDO (
  ID           NUMBER DEFAULT SEQ_PEDIDO.NEXTVAL,
  CLIENTE_ID   NUMBER        NOT NULL,
  DATA_PEDIDO  DATE          DEFAULT SYSDATE NOT NULL,
  STATUS       VARCHAR2(20)  DEFAULT 'NOVO' NOT NULL,
  VALOR_TOTAL  NUMBER(14,2)  DEFAULT 0 NOT NULL,
  OBSERVACAO   CLOB,
  CONSTRAINT PK_PEDIDO           PRIMARY KEY (ID),
  CONSTRAINT FK_PEDIDO_CLIENTE   FOREIGN KEY (CLIENTE_ID) REFERENCES CLIENTE (ID),
  CONSTRAINT CK_PEDIDO_STATUS    CHECK (STATUS IN ('NOVO', 'PAGO', 'ENVIADO', 'CANCELADO')),
  CONSTRAINT CK_PEDIDO_VALOR     CHECK (VALOR_TOTAL >= 0)
);

CREATE TABLE ITEM_PEDIDO (
  ID             NUMBER DEFAULT SEQ_ITEM_PEDIDO.NEXTVAL,
  PEDIDO_ID      NUMBER        NOT NULL,
  PRODUTO_ID     NUMBER        NOT NULL,
  QUANTIDADE     NUMBER(10)    NOT NULL,
  PRECO_UNITARIO NUMBER(12,2)  NOT NULL,
  DESCONTO       NUMBER(12,2)  DEFAULT 0 NOT NULL,
  SUBTOTAL       NUMBER(14,2)  GENERATED ALWAYS AS
                   (ROUND(QUANTIDADE * PRECO_UNITARIO - DESCONTO, 2)) VIRTUAL,
  CONSTRAINT PK_ITEM_PEDIDO  PRIMARY KEY (ID),
  CONSTRAINT UX_ITEM_PEDIDO  UNIQUE (PEDIDO_ID, PRODUTO_ID),
  CONSTRAINT FK_ITEM_PEDIDO  FOREIGN KEY (PEDIDO_ID) REFERENCES PEDIDO (ID) ON DELETE CASCADE,
  CONSTRAINT FK_ITEM_PRODUTO FOREIGN KEY (PRODUTO_ID) REFERENCES PRODUTO (ID),
  CONSTRAINT CK_ITEM_QTD     CHECK (QUANTIDADE > 0),
  CONSTRAINT CK_ITEM_PRECO   CHECK (PRECO_UNITARIO >= 0),
  CONSTRAINT CK_ITEM_DESCONTO CHECK (DESCONTO >= 0 AND DESCONTO <= QUANTIDADE * PRECO_UNITARIO)
);

CREATE TABLE MOVIMENTO_ESTOQUE (
  ID              NUMBER DEFAULT SEQ_MOVIMENTO.NEXTVAL,
  PRODUTO_ID      NUMBER       NOT NULL,
  TIPO            VARCHAR2(10) NOT NULL,
  QUANTIDADE      NUMBER(10)   NOT NULL,
  DATA_MOVIMENTO  TIMESTAMP    DEFAULT SYSTIMESTAMP NOT NULL,
  ORIGEM          VARCHAR2(40),
  PEDIDO_ID       NUMBER,
  OBSERVACAO      VARCHAR2(255),
  CONSTRAINT PK_MOVIMENTO_ESTOQUE PRIMARY KEY (ID),
  CONSTRAINT FK_MOV_PRODUTO       FOREIGN KEY (PRODUTO_ID) REFERENCES PRODUTO (ID),
  CONSTRAINT FK_MOV_PEDIDO        FOREIGN KEY (PEDIDO_ID) REFERENCES PEDIDO (ID) ON DELETE SET NULL,
  CONSTRAINT CK_MOV_TIPO          CHECK (TIPO IN ('ENTRADA', 'SAIDA', 'AJUSTE')),
  CONSTRAINT CK_MOV_QTD           CHECK (QUANTIDADE <> 0)
);

CREATE TABLE LOG_AUDITORIA (
  ID           NUMBER DEFAULT SEQ_LOG.NEXTVAL,
  TABELA       VARCHAR2(30) NOT NULL,
  OPERACAO     VARCHAR2(10) NOT NULL,
  CHAVE        VARCHAR2(100),
  USUARIO      VARCHAR2(30) DEFAULT USER NOT NULL,
  DATA_EVENTO  TIMESTAMP    DEFAULT SYSTIMESTAMP NOT NULL,
  DETALHE      VARCHAR2(4000),
  CONSTRAINT PK_LOG_AUDITORIA PRIMARY KEY (ID),
  CONSTRAINT CK_LOG_OPERACAO  CHECK (OPERACAO IN ('INSERT', 'UPDATE', 'DELETE'))
);

PROMPT === Criando índices ===
CREATE INDEX IX_CATEGORIA_ATIVO         ON CATEGORIA (ATIVO);
CREATE INDEX IX_PRODUTO_CATEGORIA       ON PRODUTO (CATEGORIA_ID);
CREATE INDEX IX_PRODUTO_ATIVO_CATEGORIA ON PRODUTO (ATIVO, CATEGORIA_ID);
CREATE INDEX IX_PRODUTO_NOME_UPPER      ON PRODUTO (UPPER(NOME));
CREATE INDEX IX_PEDIDO_CLIENTE          ON PEDIDO (CLIENTE_ID);
CREATE INDEX IX_PEDIDO_STATUS_DATA      ON PEDIDO (STATUS, DATA_PEDIDO);
CREATE INDEX IX_PEDIDO_DATA_DESC        ON PEDIDO (DATA_PEDIDO DESC);
CREATE INDEX IX_ITEM_PRODUTO            ON ITEM_PEDIDO (PRODUTO_ID);
CREATE INDEX IX_MOV_PRODUTO_DATA        ON MOVIMENTO_ESTOQUE (PRODUTO_ID, DATA_MOVIMENTO);
CREATE INDEX IX_MOV_PEDIDO              ON MOVIMENTO_ESTOQUE (PEDIDO_ID);
CREATE INDEX IX_LOG_DATA                ON LOG_AUDITORIA (DATA_EVENTO);
CREATE INDEX IX_LOG_TABELA              ON LOG_AUDITORIA (TABELA, OPERACAO);

PROMPT === Comentando objetos ===
COMMENT ON TABLE CLIENTE IS 'Clientes usados nos testes da IDE OctoBase.';
COMMENT ON COLUMN CLIENTE.ID IS 'Chave primária; novas linhas usam SEQ_CLIENTE (a partir de 100).';
COMMENT ON COLUMN CLIENTE.EMAIL IS 'E-mail único; nulo permitido para clientes antigos.';
COMMENT ON COLUMN CLIENTE.ATIVO IS 'S = ativo, N = inativo.';

COMMENT ON TABLE CATEGORIA IS 'Categorias de produtos.';
COMMENT ON COLUMN CATEGORIA.ATIVO IS 'S = ativa, N = inativa.';

COMMENT ON TABLE PRODUTO IS 'Catálogo de produtos, com estoque e preço.';
COMMENT ON COLUMN PRODUTO.SKU IS 'Código único de estoque.';
COMMENT ON COLUMN PRODUTO.DESCRICAO IS 'Descrição livre (CLOB), usada para testar LOB sob demanda.';
COMMENT ON COLUMN PRODUTO.ESTOQUE_MINIMO IS 'Gatilho para a view VW_ESTOQUE_BAIXO.';

COMMENT ON TABLE PEDIDO IS 'Pedidos de venda.';
COMMENT ON COLUMN PEDIDO.VALOR_TOTAL IS 'Soma dos subtotais dos itens; mantida por PRC_ATUALIZA_TOTAL_PEDIDO.';
COMMENT ON COLUMN PEDIDO.OBSERVACAO IS 'Observação livre (CLOB).';

COMMENT ON TABLE ITEM_PEDIDO IS 'Itens dos pedidos; SUBTOTAL é coluna virtual.';
COMMENT ON COLUMN ITEM_PEDIDO.SUBTOTAL IS 'QUANTIDADE * PRECO_UNITARIO - DESCONTO (virtual).';

COMMENT ON TABLE MOVIMENTO_ESTOQUE IS 'Histórico de entradas, saídas e ajustes de estoque.';
COMMENT ON TABLE LOG_AUDITORIA IS 'Log simples de operações, alimentado por procedures e triggers.';

PROMPT === Criando functions ===
CREATE OR REPLACE FUNCTION FN_TOTAL_PEDIDO (p_pedido_id IN NUMBER) RETURN NUMBER IS
  v_total NUMBER(14,2);
BEGIN
  SELECT NVL(SUM(SUBTOTAL), 0)
    INTO v_total
    FROM ITEM_PEDIDO
   WHERE PEDIDO_ID = p_pedido_id;
  RETURN v_total;
END;
/

CREATE OR REPLACE FUNCTION FN_ESTOQUE_DISPONIVEL (p_produto_id IN NUMBER) RETURN NUMBER IS
  v_estoque NUMBER(10);
BEGIN
  SELECT ESTOQUE INTO v_estoque FROM PRODUTO WHERE ID = p_produto_id;
  RETURN v_estoque;
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    RETURN -1;
END;
/

CREATE OR REPLACE FUNCTION FN_CLASSIFICA_ESTOQUE (p_produto_id IN NUMBER) RETURN VARCHAR2 IS
  v_estoque NUMBER(10);
  v_minimo  NUMBER(10);
BEGIN
  SELECT ESTOQUE, ESTOQUE_MINIMO
    INTO v_estoque, v_minimo
    FROM PRODUTO
   WHERE ID = p_produto_id;

  IF v_estoque = 0 THEN
    RETURN 'SEM ESTOQUE';
  ELSIF v_estoque <= v_minimo THEN
    RETURN 'BAIXO';
  ELSE
    RETURN 'OK';
  END IF;
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    RETURN 'INEXISTENTE';
END;
/

PROMPT === Criando procedures ===
CREATE OR REPLACE PROCEDURE PRC_ATUALIZA_TOTAL_PEDIDO (p_pedido_id IN NUMBER) IS
  v_total NUMBER(14,2);
BEGIN
  SELECT NVL(SUM(SUBTOTAL), 0)
    INTO v_total
    FROM ITEM_PEDIDO
   WHERE PEDIDO_ID = p_pedido_id;

  UPDATE PEDIDO SET VALOR_TOTAL = v_total WHERE ID = p_pedido_id;

  IF SQL%ROWCOUNT = 0 THEN
    RAISE_APPLICATION_ERROR(-20030, 'Pedido não encontrado: ' || p_pedido_id);
  END IF;
END;
/

CREATE OR REPLACE PACKAGE PKG_VENDAS AS
  FUNCTION total_pedido (p_pedido_id IN NUMBER) RETURN NUMBER;
  FUNCTION cliente_ativo (p_cliente_id IN NUMBER) RETURN CHAR;

  PROCEDURE criar_pedido (
    p_cliente_id  IN  NUMBER,
    p_observacao  IN  VARCHAR2 DEFAULT NULL,
    p_pedido_id   OUT NUMBER
  );

  PROCEDURE adicionar_item (
    p_pedido_id   IN NUMBER,
    p_produto_id  IN NUMBER,
    p_quantidade  IN NUMBER,
    p_desconto    IN NUMBER DEFAULT 0
  );

  PROCEDURE cancelar_pedido (p_pedido_id IN NUMBER);

  PROCEDURE ajustar_estoque (
    p_produto_id  IN NUMBER,
    p_quantidade  IN INTEGER,
    p_observacao  IN VARCHAR2 DEFAULT NULL
  );

  PROCEDURE relatorio_cliente (
    p_cliente_id  IN  NUMBER,
    p_cursor      OUT SYS_REFCURSOR
  );
END PKG_VENDAS;
/

CREATE OR REPLACE PACKAGE BODY PKG_VENDAS AS

  PROCEDURE log_evento (
    p_tabela    IN VARCHAR2,
    p_operacao  IN VARCHAR2,
    p_chave     IN VARCHAR2,
    p_detalhe   IN VARCHAR2
  ) IS
  BEGIN
    INSERT INTO LOG_AUDITORIA (TABELA, OPERACAO, CHAVE, DETALHE)
    VALUES (UPPER(p_tabela), UPPER(p_operacao), p_chave, p_detalhe);
  END log_evento;

  FUNCTION total_pedido (p_pedido_id IN NUMBER) RETURN NUMBER IS
  BEGIN
    RETURN FN_TOTAL_PEDIDO(p_pedido_id);
  END total_pedido;

  FUNCTION cliente_ativo (p_cliente_id IN NUMBER) RETURN CHAR IS
    v_ativo CHAR(1);
  BEGIN
    SELECT ATIVO INTO v_ativo FROM CLIENTE WHERE ID = p_cliente_id;
    RETURN v_ativo;
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      RETURN 'N';
  END cliente_ativo;

  PROCEDURE criar_pedido (
    p_cliente_id  IN  NUMBER,
    p_observacao  IN  VARCHAR2 DEFAULT NULL,
    p_pedido_id   OUT NUMBER
  ) IS
    v_ativo CHAR(1);
  BEGIN
    SELECT ATIVO INTO v_ativo FROM CLIENTE WHERE ID = p_cliente_id;

    IF v_ativo <> 'S' THEN
      RAISE_APPLICATION_ERROR(-20010, 'Cliente inativo: ' || p_cliente_id);
    END IF;

    INSERT INTO PEDIDO (CLIENTE_ID, OBSERVACAO, STATUS, VALOR_TOTAL)
    VALUES (p_cliente_id, p_observacao, 'NOVO', 0)
    RETURNING ID INTO p_pedido_id;

    log_evento('PEDIDO', 'INSERT', TO_CHAR(p_pedido_id),
               'Pedido criado para o cliente ' || p_cliente_id);
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      RAISE_APPLICATION_ERROR(-20011, 'Cliente não encontrado: ' || p_cliente_id);
  END criar_pedido;

  PROCEDURE adicionar_item (
    p_pedido_id   IN NUMBER,
    p_produto_id  IN NUMBER,
    p_quantidade  IN NUMBER,
    p_desconto    IN NUMBER DEFAULT 0
  ) IS
    v_status   VARCHAR2(20);
    v_ativo    CHAR(1);
    v_preco    NUMBER(12,2);
    v_estoque  NUMBER(10);
    v_item_id  NUMBER;
  BEGIN
    IF p_quantidade <= 0 OR p_quantidade <> TRUNC(p_quantidade) THEN
      RAISE_APPLICATION_ERROR(-20020, 'Quantidade deve ser um inteiro maior que zero.');
    END IF;

    IF p_desconto < 0 THEN
      RAISE_APPLICATION_ERROR(-20021, 'Desconto não pode ser negativo.');
    END IF;

    BEGIN
      SELECT STATUS INTO v_status FROM PEDIDO WHERE ID = p_pedido_id FOR UPDATE;
    EXCEPTION
      WHEN NO_DATA_FOUND THEN
        RAISE_APPLICATION_ERROR(-20022, 'Pedido não encontrado: ' || p_pedido_id);
    END;

    IF v_status = 'CANCELADO' THEN
      RAISE_APPLICATION_ERROR(-20023, 'Pedido cancelado não aceita itens.');
    END IF;

    IF v_status = 'ENVIADO' THEN
      RAISE_APPLICATION_ERROR(-20024, 'Pedido enviado não aceita itens.');
    END IF;

    BEGIN
      SELECT ATIVO, PRECO, ESTOQUE
        INTO v_ativo, v_preco, v_estoque
        FROM PRODUTO
       WHERE ID = p_produto_id
         FOR UPDATE;
    EXCEPTION
      WHEN NO_DATA_FOUND THEN
        RAISE_APPLICATION_ERROR(-20025, 'Produto não encontrado: ' || p_produto_id);
    END;

    IF v_ativo <> 'S' THEN
      RAISE_APPLICATION_ERROR(-20026, 'Produto inativo: ' || p_produto_id);
    END IF;

    IF v_estoque < p_quantidade THEN
      RAISE_APPLICATION_ERROR(
        -20027,
        'Estoque insuficiente para o produto ' || p_produto_id ||
        ' (disponível: ' || v_estoque || ', solicitado: ' || p_quantidade || ').'
      );
    END IF;

    IF p_desconto > ROUND(p_quantidade * v_preco, 2) THEN
      RAISE_APPLICATION_ERROR(-20028, 'Desconto maior que o valor do item.');
    END IF;

    INSERT INTO ITEM_PEDIDO (PEDIDO_ID, PRODUTO_ID, QUANTIDADE, PRECO_UNITARIO, DESCONTO)
    VALUES (p_pedido_id, p_produto_id, p_quantidade, v_preco, p_desconto)
    RETURNING ID INTO v_item_id;

    UPDATE PRODUTO SET ESTOQUE = ESTOQUE - p_quantidade WHERE ID = p_produto_id;

    INSERT INTO MOVIMENTO_ESTOQUE (PRODUTO_ID, TIPO, QUANTIDADE, ORIGEM, PEDIDO_ID, OBSERVACAO)
    VALUES (p_produto_id, 'SAIDA', p_quantidade, 'PEDIDO', p_pedido_id, 'Item ' || v_item_id);

    PRC_ATUALIZA_TOTAL_PEDIDO(p_pedido_id);

    log_evento('ITEM_PEDIDO', 'INSERT', TO_CHAR(v_item_id),
               'Pedido ' || p_pedido_id || ', produto ' || p_produto_id ||
               ', qtd ' || p_quantidade);
  EXCEPTION
    WHEN DUP_VAL_ON_INDEX THEN
      RAISE_APPLICATION_ERROR(-20029, 'Produto já incluído no pedido: ' || p_produto_id);
  END adicionar_item;

  PROCEDURE cancelar_pedido (p_pedido_id IN NUMBER) IS
    v_status VARCHAR2(20);
  BEGIN
    BEGIN
      SELECT STATUS INTO v_status FROM PEDIDO WHERE ID = p_pedido_id FOR UPDATE;
    EXCEPTION
      WHEN NO_DATA_FOUND THEN
        RAISE_APPLICATION_ERROR(-20040, 'Pedido não encontrado: ' || p_pedido_id);
    END;

    IF v_status = 'CANCELADO' THEN
      RAISE_APPLICATION_ERROR(-20041, 'Pedido já está cancelado.');
    END IF;

    IF v_status = 'ENVIADO' THEN
      RAISE_APPLICATION_ERROR(-20042, 'Pedido enviado não pode ser cancelado.');
    END IF;

    FOR r IN (SELECT PRODUTO_ID, QUANTIDADE FROM ITEM_PEDIDO WHERE PEDIDO_ID = p_pedido_id) LOOP
      UPDATE PRODUTO SET ESTOQUE = ESTOQUE + r.QUANTIDADE WHERE ID = r.PRODUTO_ID;

      INSERT INTO MOVIMENTO_ESTOQUE (PRODUTO_ID, TIPO, QUANTIDADE, ORIGEM, PEDIDO_ID, OBSERVACAO)
      VALUES (r.PRODUTO_ID, 'ENTRADA', r.QUANTIDADE, 'CANCELAMENTO', p_pedido_id,
              'Estorno do cancelamento');
    END LOOP;

    UPDATE PEDIDO SET STATUS = 'CANCELADO' WHERE ID = p_pedido_id;

    log_evento('PEDIDO', 'UPDATE', TO_CHAR(p_pedido_id),
               'Pedido cancelado; estoque estornado.');
  END cancelar_pedido;

  PROCEDURE ajustar_estoque (
    p_produto_id  IN NUMBER,
    p_quantidade  IN INTEGER,
    p_observacao  IN VARCHAR2 DEFAULT NULL
  ) IS
    v_estoque NUMBER(10);
    v_novo    NUMBER(10);
  BEGIN
    IF p_quantidade = 0 THEN
      RAISE_APPLICATION_ERROR(-20050, 'Quantidade do ajuste deve ser diferente de zero.');
    END IF;

    BEGIN
      SELECT ESTOQUE INTO v_estoque FROM PRODUTO WHERE ID = p_produto_id FOR UPDATE;
    EXCEPTION
      WHEN NO_DATA_FOUND THEN
        RAISE_APPLICATION_ERROR(-20051, 'Produto não encontrado: ' || p_produto_id);
    END;

    v_novo := v_estoque + p_quantidade;

    IF v_novo < 0 THEN
      RAISE_APPLICATION_ERROR(-20052, 'Estoque não pode ficar negativo.');
    END IF;

    UPDATE PRODUTO SET ESTOQUE = v_novo WHERE ID = p_produto_id;

    INSERT INTO MOVIMENTO_ESTOQUE (PRODUTO_ID, TIPO, QUANTIDADE, ORIGEM, OBSERVACAO)
    VALUES (p_produto_id,
            CASE WHEN p_quantidade > 0 THEN 'ENTRADA' ELSE 'SAIDA' END,
            ABS(p_quantidade), 'AJUSTE', p_observacao);

    log_evento('PRODUTO', 'UPDATE', TO_CHAR(p_produto_id),
               'Ajuste de estoque: ' || p_quantidade);
  END ajustar_estoque;

  PROCEDURE relatorio_cliente (
    p_cliente_id  IN  NUMBER,
    p_cursor      OUT SYS_REFCURSOR
  ) IS
  BEGIN
    OPEN p_cursor FOR
      SELECT p.ID AS PEDIDO_ID,
             p.DATA_PEDIDO,
             p.STATUS,
             p.VALOR_TOTAL,
             COUNT(i.ID) AS QTD_ITENS,
             NVL(SUM(i.SUBTOTAL), 0) AS TOTAL_ITENS
        FROM PEDIDO p
        LEFT JOIN ITEM_PEDIDO i ON i.PEDIDO_ID = p.ID
       WHERE p.CLIENTE_ID = p_cliente_id
       GROUP BY p.ID, p.DATA_PEDIDO, p.STATUS, p.VALOR_TOTAL
       ORDER BY p.DATA_PEDIDO DESC;
  END relatorio_cliente;

END PKG_VENDAS;
/

CREATE OR REPLACE PROCEDURE PRC_ADICIONA_ITEM (
  p_pedido_id   IN NUMBER,
  p_produto_id  IN NUMBER,
  p_quantidade  IN NUMBER,
  p_desconto    IN NUMBER DEFAULT 0
) IS
BEGIN
  PKG_VENDAS.adicionar_item(p_pedido_id, p_produto_id, p_quantidade, p_desconto);
END;
/

CREATE OR REPLACE PROCEDURE PRC_CANCELA_PEDIDO (p_pedido_id IN NUMBER) IS
BEGIN
  PKG_VENDAS.cancelar_pedido(p_pedido_id);
END;
/

CREATE OR REPLACE PROCEDURE PRC_REAJUSTA_PRECO (
  p_categoria_id  IN NUMBER,
  p_percentual    IN NUMBER
) IS
  v_qtd             NUMBER := 0;
  v_nome_categoria  VARCHAR2(80);
BEGIN
  IF p_percentual <= -100 OR p_percentual > 100 THEN
    RAISE_APPLICATION_ERROR(-20060, 'Percentual deve estar entre -100 (exclusivo) e 100.');
  END IF;

  SELECT NOME INTO v_nome_categoria FROM CATEGORIA WHERE ID = p_categoria_id;

  UPDATE PRODUTO
     SET PRECO = ROUND(PRECO * (1 + p_percentual / 100), 2)
   WHERE CATEGORIA_ID = p_categoria_id
     AND ATIVO = 'S';

  v_qtd := SQL%ROWCOUNT;

  INSERT INTO LOG_AUDITORIA (TABELA, OPERACAO, CHAVE, DETALHE)
  VALUES ('PRODUTO', 'UPDATE', TO_CHAR(p_categoria_id),
          'Reajuste de ' || p_percentual || '% na categoria ' || v_nome_categoria ||
          ' (' || v_qtd || ' produto(s))');
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    RAISE_APPLICATION_ERROR(-20061, 'Categoria não encontrada: ' || p_categoria_id);
END;
/

CREATE OR REPLACE PROCEDURE PRC_LISTA_PRODUTOS (
  p_categoria_id  IN  NUMBER DEFAULT NULL,
  p_cursor        OUT SYS_REFCURSOR
) IS
BEGIN
  OPEN p_cursor FOR
    SELECT p.ID,
           p.SKU,
           p.NOME,
           c.NOME AS CATEGORIA,
           p.PRECO,
           p.ESTOQUE,
           FN_CLASSIFICA_ESTOQUE(p.ID) AS SITUACAO_ESTOQUE,
           p.ATIVO
      FROM PRODUTO p
      JOIN CATEGORIA c ON c.ID = p.CATEGORIA_ID
     WHERE p_categoria_id IS NULL OR p.CATEGORIA_ID = p_categoria_id
     ORDER BY c.NOME, p.NOME;
END;
/

PROMPT === Criando views ===
CREATE OR REPLACE VIEW VW_PRODUTO_CATEGORIA AS
SELECT p.ID,
       p.SKU,
       p.NOME,
       c.NOME AS CATEGORIA,
       p.PRECO,
       p.ESTOQUE,
       p.ESTOQUE_MINIMO,
       FN_CLASSIFICA_ESTOQUE(p.ID) AS SITUACAO_ESTOQUE,
       p.ATIVO,
       p.CRIADO_EM
  FROM PRODUTO p
  JOIN CATEGORIA c ON c.ID = p.CATEGORIA_ID;

CREATE OR REPLACE VIEW VW_ESTOQUE_BAIXO AS
SELECT ID, SKU, NOME, CATEGORIA, PRECO, ESTOQUE, ESTOQUE_MINIMO, SITUACAO_ESTOQUE
  FROM VW_PRODUTO_CATEGORIA
 WHERE ATIVO = 'S'
   AND SITUACAO_ESTOQUE IN ('SEM ESTOQUE', 'BAIXO')
 ORDER BY CATEGORIA, NOME;

CREATE OR REPLACE VIEW VW_PEDIDO_RESUMO AS
SELECT p.ID,
       c.NOME AS CLIENTE,
       p.DATA_PEDIDO,
       p.STATUS,
       p.VALOR_TOTAL,
       COUNT(i.ID) AS QTD_ITENS,
       NVL(SUM(i.SUBTOTAL), 0) AS TOTAL_ITENS,
       p.VALOR_TOTAL - NVL(SUM(i.SUBTOTAL), 0) AS DIFERENCA
  FROM PEDIDO p
  JOIN CLIENTE c ON c.ID = p.CLIENTE_ID
  LEFT JOIN ITEM_PEDIDO i ON i.PEDIDO_ID = p.ID
 GROUP BY p.ID, c.NOME, p.DATA_PEDIDO, p.STATUS, p.VALOR_TOTAL;

CREATE OR REPLACE VIEW VW_CLIENTE_RESUMO AS
SELECT c.ID,
       c.NOME,
       c.EMAIL,
       c.CIDADE,
       c.UF,
       c.ATIVO,
       COUNT(p.ID) AS QTD_PEDIDOS,
       NVL(SUM(CASE WHEN p.STATUS <> 'CANCELADO' THEN p.VALOR_TOTAL ELSE 0 END), 0) AS TOTAL_COMPRADO
  FROM CLIENTE c
  LEFT JOIN PEDIDO p ON p.CLIENTE_ID = c.ID
 GROUP BY c.ID, c.NOME, c.EMAIL, c.CIDADE, c.UF, c.ATIVO;

CREATE OR REPLACE VIEW VW_AUDITORIA_RECENTE AS
SELECT ID, TABELA, OPERACAO, CHAVE, USUARIO, DATA_EVENTO, DETALHE
  FROM LOG_AUDITORIA
 ORDER BY DATA_EVENTO DESC, ID DESC
 FETCH FIRST 100 ROWS ONLY;

PROMPT === Criando triggers ===
CREATE OR REPLACE TRIGGER TRG_CLIENTE_BIU
BEFORE INSERT OR UPDATE ON CLIENTE
FOR EACH ROW
BEGIN
  :NEW.NOME := TRIM(:NEW.NOME);

  IF :NEW.EMAIL IS NOT NULL THEN
    :NEW.EMAIL := LOWER(TRIM(:NEW.EMAIL));
  END IF;

  IF :NEW.UF IS NOT NULL THEN
    :NEW.UF := UPPER(TRIM(:NEW.UF));
  END IF;
END;
/

CREATE OR REPLACE TRIGGER TRG_PRODUTO_BIU
BEFORE INSERT OR UPDATE ON PRODUTO
FOR EACH ROW
BEGIN
  :NEW.SKU  := UPPER(TRIM(:NEW.SKU));
  :NEW.NOME := TRIM(:NEW.NOME);

  IF UPDATING AND :OLD.PRECO <> :NEW.PRECO THEN
    INSERT INTO LOG_AUDITORIA (TABELA, OPERACAO, CHAVE, DETALHE)
    VALUES ('PRODUTO', 'UPDATE', TO_CHAR(:NEW.ID),
            'Preço alterado de ' || :OLD.PRECO || ' para ' || :NEW.PRECO);
  END IF;
END;
/

CREATE OR REPLACE TRIGGER TRG_PEDIDO_AU
AFTER UPDATE OF STATUS ON PEDIDO
FOR EACH ROW
WHEN (OLD.STATUS <> NEW.STATUS)
BEGIN
  INSERT INTO LOG_AUDITORIA (TABELA, OPERACAO, CHAVE, DETALHE)
  VALUES ('PEDIDO', 'UPDATE', TO_CHAR(:NEW.ID),
          'Status alterado de ' || :OLD.STATUS || ' para ' || :NEW.STATUS);
END;
/

CREATE OR REPLACE TRIGGER TRG_ITEM_PEDIDO_BI
BEFORE INSERT ON ITEM_PEDIDO
FOR EACH ROW
BEGIN
  IF :NEW.PRECO_UNITARIO IS NULL THEN
    SELECT PRECO INTO :NEW.PRECO_UNITARIO FROM PRODUTO WHERE ID = :NEW.PRODUTO_ID;
  END IF;
END;
/

PROMPT === Verificando compilação ===
DECLARE
  v_count NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_count
    FROM user_errors
   WHERE name IN (
     'FN_TOTAL_PEDIDO', 'FN_ESTOQUE_DISPONIVEL', 'FN_CLASSIFICA_ESTOQUE',
     'PRC_ATUALIZA_TOTAL_PEDIDO', 'PKG_VENDAS',
     'PRC_ADICIONA_ITEM', 'PRC_CANCELA_PEDIDO', 'PRC_REAJUSTA_PRECO', 'PRC_LISTA_PRODUTOS',
     'TRG_CLIENTE_BIU', 'TRG_PRODUTO_BIU', 'TRG_PEDIDO_AU', 'TRG_ITEM_PEDIDO_BI'
   );

  IF v_count > 0 THEN
    FOR r IN (SELECT name, type, line, position, text
                FROM user_errors
               WHERE name IN (
                 'FN_TOTAL_PEDIDO', 'FN_ESTOQUE_DISPONIVEL', 'FN_CLASSIFICA_ESTOQUE',
                 'PRC_ATUALIZA_TOTAL_PEDIDO', 'PKG_VENDAS',
                 'PRC_ADICIONA_ITEM', 'PRC_CANCELA_PEDIDO', 'PRC_REAJUSTA_PRECO', 'PRC_LISTA_PRODUTOS',
                 'TRG_CLIENTE_BIU', 'TRG_PRODUTO_BIU', 'TRG_PEDIDO_AU', 'TRG_ITEM_PEDIDO_BI'
               )
               ORDER BY name, sequence) LOOP
      DBMS_OUTPUT.PUT_LINE(r.name || ' (' || r.type || ') linha ' || r.line || ': ' || r.text);
    END LOOP;
    RAISE_APPLICATION_ERROR(-20090, 'Existem erros de compilação. Corrija antes de continuar.');
  END IF;

  SELECT COUNT(*) INTO v_count
    FROM user_objects
   WHERE status <> 'VALID'
     AND object_type IN ('VIEW', 'PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY', 'TRIGGER');

  IF v_count > 0 THEN
    RAISE_APPLICATION_ERROR(-20091, 'Existem ' || v_count || ' objetos inválidos.');
  END IF;

  DBMS_OUTPUT.PUT_LINE('Compilação OK: functions, procedures, package, views e triggers válidos.');
END;
/

PROMPT === Carregando dados de exemplo ===
DECLARE
  v_cat_inf NUMBER;
  v_cat_per NUMBER;
  v_cat_esc NUMBER;
  v_cat_sof NUMBER;
  v_cat_ina NUMBER;

  v_prod_nb  NUMBER;
  v_prod_pc  NUMBER;
  v_prod_mon NUMBER;
  v_prod_tec NUMBER;
  v_prod_mou NUMBER;
  v_prod_pap NUMBER;
  v_prod_can NUMBER;
  v_prod_lic NUMBER;
  v_prod_old NUMBER;

  v_ped1 NUMBER;
  v_ped2 NUMBER;
  v_ped3 NUMBER;
  v_ped4 NUMBER;
  v_ped5 NUMBER;
  v_tmp  NUMBER;
BEGIN
  -- Clientes: preserva a tabela existente, mas normaliza os IDs 1..5.
  MERGE INTO CLIENTE c
  USING (
    SELECT 1 AS id, 'Bruno Almeida' AS nome, 38 AS idade,
           'bruno.almeida@example.com' AS email, 'São Paulo' AS cidade, 'SP' AS uf,
           DATE '2025-01-15' AS data_cadastro, 'S' AS ativo FROM dual
    UNION ALL
    SELECT 2, 'Tetê', 8, 'tete@example.com', 'Campinas', 'SP', DATE '2025-02-01', 'S' FROM dual
    UNION ALL
    SELECT 3, 'Carla Souza', 29, 'carla.souza@example.com', 'Rio de Janeiro', 'RJ', DATE '2025-03-10', 'S' FROM dual
    UNION ALL
    SELECT 4, 'Diego Martins', 41, 'diego.martins@example.com', 'Belo Horizonte', 'MG', DATE '2025-04-22', 'S' FROM dual
    UNION ALL
    SELECT 5, 'Elisa Nogueira', 35, 'elisa.nogueira@example.com', 'Curitiba', 'PR', DATE '2025-05-05', 'N' FROM dual
  ) s
  ON (c.ID = s.id)
  WHEN MATCHED THEN
    UPDATE SET c.NOME = s.nome,
               c.IDADE = s.idade,
               c.EMAIL = s.email,
               c.CIDADE = s.cidade,
               c.UF = s.uf,
               c.DATA_CADASTRO = s.data_cadastro,
               c.ATIVO = s.ativo
  WHEN NOT MATCHED THEN
    INSERT (ID, NOME, IDADE, EMAIL, CIDADE, UF, DATA_CADASTRO, ATIVO)
    VALUES (s.id, s.nome, s.idade, s.email, s.cidade, s.uf, s.data_cadastro, s.ativo);

  -- Categorias
  INSERT INTO CATEGORIA (NOME, DESCRICAO, ATIVO)
  VALUES ('Informática', 'Computadores, notebooks e componentes', 'S')
  RETURNING ID INTO v_cat_inf;

  INSERT INTO CATEGORIA (NOME, DESCRICAO, ATIVO)
  VALUES ('Periféricos', 'Teclados, mouses, monitores e acessórios', 'S')
  RETURNING ID INTO v_cat_per;

  INSERT INTO CATEGORIA (NOME, DESCRICAO, ATIVO)
  VALUES ('Escritório', 'Material de escritório e papelaria', 'S')
  RETURNING ID INTO v_cat_esc;

  INSERT INTO CATEGORIA (NOME, DESCRICAO, ATIVO)
  VALUES ('Software', 'Licenças e assinaturas', 'S')
  RETURNING ID INTO v_cat_sof;

  INSERT INTO CATEGORIA (NOME, DESCRICAO, ATIVO)
  VALUES ('Descontinuados', 'Categoria inativa usada em testes', 'N')
  RETURNING ID INTO v_cat_ina;

  -- Produtos
  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_inf, 'NB-DELL-01', 'Notebook Dell Inspiron 15',
          TO_CLOB('Notebook 15,6 polegadas, 16 GB RAM, SSD 512 GB e teclado ABNT2.'),
          3899.90, 12, 3, 'S')
  RETURNING ID INTO v_prod_nb;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_inf, 'PC-HP-01', 'Desktop HP ProDesk',
          'Desktop com processador Intel Core i5, 8 GB RAM e SSD 256 GB.',
          2799.00, 5, 2, 'S')
  RETURNING ID INTO v_prod_pc;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_per, 'MON-LG-27', 'Monitor LG 27 IPS',
          'Monitor IPS de 27 polegadas, Full HD, com entrada HDMI.',
          1299.90, 8, 4, 'S')
  RETURNING ID INTO v_prod_mon;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_per, 'TEC-MEC-01', 'Teclado mecânico RGB',
          'Teclado mecânico com switches azuis e iluminação RGB.',
          349.90, 25, 10, 'S')
  RETURNING ID INTO v_prod_tec;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_per, 'MOU-LOG-01', 'Mouse Logitech MX Master 3S',
          'Mouse sem fio ergonômico com sensor de 8.000 DPI.',
          549.90, 3, 5, 'S')
  RETURNING ID INTO v_prod_mou;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_esc, 'PAP-A4-01', 'Papel A4 500 folhas',
          'Resma de papel A4, 75 g/m², 500 folhas.',
          29.90, 100, 20, 'S')
  RETURNING ID INTO v_prod_pap;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_esc, 'CAN-ESF-01', 'Caneta esferográfica azul',
          NULL,
          2.50, 0, 50, 'S')
  RETURNING ID INTO v_prod_can;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_sof, 'LIC-OFF-01', 'Licença Office 365 (1 ano)',
          'Assinatura anual do Microsoft 365 para uma pessoa.',
          499.00, 999, 0, 'S')
  RETURNING ID INTO v_prod_lic;

  INSERT INTO PRODUTO (CATEGORIA_ID, SKU, NOME, DESCRICAO, PRECO, ESTOQUE, ESTOQUE_MINIMO, ATIVO)
  VALUES (v_cat_ina, 'PROD-OLD-01', 'Produto legado',
          'Produto de categoria inativa, usado para validar filtros.',
          99.90, 10, 5, 'N')
  RETURNING ID INTO v_prod_old;

  -- Carga inicial de estoque como movimento, para permitir reconciliação.
  INSERT INTO MOVIMENTO_ESTOQUE (PRODUTO_ID, TIPO, QUANTIDADE, ORIGEM, OBSERVACAO)
  SELECT ID, 'ENTRADA', ESTOQUE, 'CARGA_INICIAL', 'Estoque inicial de ' || SKU
    FROM PRODUTO
   WHERE ESTOQUE > 0;

  -- Pedido 1: notebook + mouse, depois marcado como PAGO.
  PKG_VENDAS.criar_pedido(1, 'Pedido de teste: notebook e mouse', v_ped1);
  PKG_VENDAS.adicionar_item(v_ped1, v_prod_nb, 1);
  PKG_VENDAS.adicionar_item(v_ped1, v_prod_mou, 2, 20);
  UPDATE PEDIDO
     SET STATUS = 'PAGO', DATA_PEDIDO = TRUNC(SYSDATE) - 20
   WHERE ID = v_ped1;

  -- Pedido 2: monitor + teclados, permanece NOVO.
  PKG_VENDAS.criar_pedido(3, 'Pedido de teste: monitor e teclados', v_ped2);
  PKG_VENDAS.adicionar_item(v_ped2, v_prod_mon, 1, 50);
  PKG_VENDAS.adicionar_item(v_ped2, v_prod_tec, 2);
  UPDATE PEDIDO SET DATA_PEDIDO = TRUNC(SYSDATE) - 10 WHERE ID = v_ped2;

  -- Pedido 3: papel, marcado como ENVIADO.
  PKG_VENDAS.criar_pedido(4, 'Pedido de teste: papel A4', v_ped3);
  PKG_VENDAS.adicionar_item(v_ped3, v_prod_pap, 10);
  UPDATE PEDIDO
     SET STATUS = 'ENVIADO', DATA_PEDIDO = TRUNC(SYSDATE) - 5
   WHERE ID = v_ped3;

  -- Pedido 4: teclado, depois cancelado (estorna o estoque).
  PKG_VENDAS.criar_pedido(2, 'Pedido de teste: será cancelado', v_ped4);
  PKG_VENDAS.adicionar_item(v_ped4, v_prod_tec, 1);
  PKG_VENDAS.cancelar_pedido(v_ped4);
  UPDATE PEDIDO SET DATA_PEDIDO = TRUNC(SYSDATE) - 2 WHERE ID = v_ped4;

  -- Pedido 5: sem itens; recebe item via procedure standalone (wrapper).
  PKG_VENDAS.criar_pedido(1, 'Pedido de teste: item via procedure', v_ped5);
  PRC_ADICIONA_ITEM(v_ped5, v_prod_pap, 2);

  -- Testes negativos: devem falhar e não alterar os dados.
  BEGIN
    PKG_VENDAS.adicionar_item(v_ped5, v_prod_can, 1);
    RAISE_APPLICATION_ERROR(-20999, 'Falha no teste: caneta sem estoque foi aceita.');
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLCODE = -20999 THEN RAISE; END IF;
      DBMS_OUTPUT.PUT_LINE('OK: estoque insuficiente bloqueado -> ' || SQLERRM);
  END;

  BEGIN
    PKG_VENDAS.criar_pedido(5, 'Teste de cliente inativo', v_tmp);
    RAISE_APPLICATION_ERROR(-20998, 'Falha no teste: cliente inativo foi aceito.');
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLCODE = -20998 THEN RAISE; END IF;
      DBMS_OUTPUT.PUT_LINE('OK: cliente inativo bloqueado -> ' || SQLERRM);
  END;

  BEGIN
    PKG_VENDAS.adicionar_item(v_ped4, v_prod_pap, 1);
    RAISE_APPLICATION_ERROR(-20997, 'Falha no teste: pedido cancelado aceitou item.');
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLCODE = -20997 THEN RAISE; END IF;
      DBMS_OUTPUT.PUT_LINE('OK: pedido cancelado bloqueado -> ' || SQLERRM);
  END;

  -- Reposição e reajustes de preço.
  PKG_VENDAS.ajustar_estoque(v_prod_can, 5, 'Reposição inicial de canetas');
  PRC_REAJUSTA_PRECO(v_cat_sof, 10);
  PRC_REAJUSTA_PRECO(v_cat_esc, -5);

  DBMS_OUTPUT.PUT_LINE('Carga concluída: 5 clientes, 5 categorias, 9 produtos, 5 pedidos.');
END;
/

COMMIT;

PROMPT === Coletando estatísticas ===
BEGIN
  DBMS_STATS.GATHER_SCHEMA_STATS(
    ownname       => USER,
    cascade       => TRUE,
    no_invalidate => FALSE
  );
END;
/

PROMPT === Validando dados ===
DECLARE
  v_diff    NUMBER;
  v_estoque NUMBER;
  v_count   NUMBER;
BEGIN
  -- Totais dos pedidos devem bater com a soma dos itens.
  SELECT COUNT(*) INTO v_diff
    FROM (
      SELECT p.ID
        FROM PEDIDO p
        LEFT JOIN ITEM_PEDIDO i ON i.PEDIDO_ID = p.ID
       GROUP BY p.ID, p.VALOR_TOTAL
      HAVING ABS(p.VALOR_TOTAL - NVL(SUM(i.SUBTOTAL), 0)) > 0.01
    );

  IF v_diff > 0 THEN
    RAISE_APPLICATION_ERROR(-20092, 'Totais inconsistentes em ' || v_diff || ' pedido(s).');
  END IF;

  -- Estoque atual deve bater com o líquido dos movimentos.
  SELECT COUNT(*) INTO v_estoque
    FROM (
      SELECT p.ID
        FROM PRODUTO p
        LEFT JOIN MOVIMENTO_ESTOQUE m ON m.PRODUTO_ID = p.ID
       GROUP BY p.ID, p.ESTOQUE
      HAVING p.ESTOQUE <> NVL(SUM(CASE WHEN m.TIPO = 'ENTRADA' THEN m.QUANTIDADE
                                      WHEN m.TIPO = 'SAIDA' THEN -m.QUANTIDADE
                                      ELSE 0 END), 0)
    );

  IF v_estoque > 0 THEN
    RAISE_APPLICATION_ERROR(-20093, 'Estoque inconsistente em ' || v_estoque || ' produto(s).');
  END IF;

  SELECT COUNT(*) INTO v_count
    FROM user_objects
   WHERE status <> 'VALID'
     AND object_type IN ('VIEW', 'PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY', 'TRIGGER');

  IF v_count > 0 THEN
    RAISE_APPLICATION_ERROR(-20094, 'Existem ' || v_count || ' objetos inválidos.');
  END IF;

  DBMS_OUTPUT.PUT_LINE('Validação OK: totais dos pedidos, estoque e objetos consistentes.');
END;
/

PROMPT === Objetos criados ===
SELECT object_type, COUNT(*) AS QTD
  FROM user_objects
 WHERE object_type IN ('TABLE', 'SEQUENCE', 'INDEX', 'VIEW', 'FUNCTION', 'PROCEDURE', 'PACKAGE', 'PACKAGE BODY', 'TRIGGER')
 GROUP BY object_type
 ORDER BY object_type;

PROMPT === Constraints ===
SELECT table_name, constraint_type, constraint_name, status, validated
  FROM user_constraints
 WHERE table_name IN ('CLIENTE', 'CATEGORIA', 'PRODUTO', 'PEDIDO', 'ITEM_PEDIDO', 'MOVIMENTO_ESTOQUE', 'LOG_AUDITORIA')
 ORDER BY table_name, constraint_type, constraint_name;

PROMPT === Índices ===
SELECT table_name, index_name, uniqueness, status
  FROM user_indexes
 WHERE table_name IN ('CLIENTE', 'CATEGORIA', 'PRODUTO', 'PEDIDO', 'ITEM_PEDIDO', 'MOVIMENTO_ESTOQUE', 'LOG_AUDITORIA')
 ORDER BY table_name, index_name;

PROMPT === Views de validação ===
SELECT * FROM VW_PEDIDO_RESUMO ORDER BY ID;
SELECT * FROM VW_CLIENTE_RESUMO ORDER BY ID;
SELECT * FROM VW_ESTOQUE_BAIXO ORDER BY CATEGORIA, NOME;
SELECT * FROM VW_AUDITORIA_RECENTE;

PROMPT === Funções ===
SELECT FN_TOTAL_PEDIDO((SELECT MIN(ID) FROM PEDIDO)) AS TOTAL_PEDIDO,
       FN_ESTOQUE_DISPONIVEL((SELECT MIN(ID) FROM PRODUTO)) AS ESTOQUE_PRODUTO,
       FN_CLASSIFICA_ESTOQUE((SELECT MIN(ID) FROM PRODUTO)) AS CLASSIFICACAO
  FROM dual;

PROMPT === Package: ref cursor de produtos ===
VARIABLE rc_prod REFCURSOR
EXEC PRC_LISTA_PRODUTOS(NULL, :rc_prod)
PRINT rc_prod

PROMPT === Package: relatório do cliente 1 ===
VARIABLE rc_cli REFCURSOR
EXEC PKG_VENDAS.relatorio_cliente(1, :rc_cli)
PRINT rc_cli

PROMPT === Fim da carga ===
