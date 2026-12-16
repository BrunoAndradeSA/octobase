-- scripts/setup-debug-test.sql
-- Ambiente do POC do debugger PL/SQL (PRD-001).
--
-- Uso (como SYSDBA/DBA):
--   sqlplus sys/<senha>@<connect> as sysdba @scripts/setup-debug-test.sql
--
-- O script pede a senha de QC_DEBUG_TEST (ACCEPT ... HIDE) e o connect string
-- usado para reconectar como o próprio schema de teste. A senha deve ser a
-- mesma de QC_TEST_PASSWORD em scripts/debug-smoke.mjs.
--
-- Idempotente: pode ser executado várias vezes. Só mexe em objetos com prefixo
-- DBG_POC_/DBG_SMOKE_ no schema QC_DEBUG_TEST.

set define on
set verify off
set feedback on
set serveroutput on
set echo off
whenever sqlerror exit sql.sqlcode
whenever oserror exit failure

accept qc_password char prompt 'Senha para QC_DEBUG_TEST: ' hide
accept qc_connect char prompt 'Connect string para QC_DEBUG_TEST [localhost:1521/XEPDB1]: ' default 'localhost:1521/XEPDB1'

variable qc_pwd varchar2(128)
exec :qc_pwd := '&qc_password'

declare
  l_count number;
  l_pwd   varchar2(128) := :qc_pwd;
begin
  select count(*) into l_count
    from dba_users
   where username = 'QC_DEBUG_TEST';

  if l_count = 0 then
    execute immediate 'create user qc_debug_test identified by '
      || sys.dbms_assert.enquote_name(l_pwd, false);
    dbms_output.put_line('QC_DEBUG_TEST criado.');
  else
    execute immediate 'alter user qc_debug_test identified by '
      || sys.dbms_assert.enquote_name(l_pwd, false);
    dbms_output.put_line('QC_DEBUG_TEST atualizado.');
  end if;
end;
/

alter user qc_debug_test quota unlimited on users;

grant create session, create procedure, create table to qc_debug_test;
grant debug connect session to qc_debug_test;
-- Step Into em unit de outro owner (skip externo do PRD-006/FR-2).
grant debug any procedure to qc_debug_test;
grant select on v_$session to qc_debug_test;
grant select on v_$transaction to qc_debug_test;
-- FR-14 (captura/restore de PLSQL_DEBUG e PLSQL_OPTIMIZE_LEVEL via V$PARAMETER).
grant select on v_$parameter to qc_debug_test;

-- ---------------------------------------------------------------------------
-- Schema externo (owner ≠ alvo) para provar Step Into + skip externo.
-- Sem autenticação: só existe como owner do objeto chamado por QC_DEBUG_TEST.
-- ---------------------------------------------------------------------------
declare
  l_count number;
begin
  select count(*) into l_count
    from dba_users
   where username = 'QC_DEBUG_EXT';

  if l_count = 0 then
    execute immediate 'create user qc_debug_ext no authentication';
    dbms_output.put_line('QC_DEBUG_EXT criado.');
  end if;
end;
/

grant create procedure to qc_debug_ext;

create or replace procedure qc_debug_ext.ext_proc(p_value in number) is
  l_value number := p_value;
begin
  l_value := l_value + 1; -- EXT: body
end ext_proc;
/

alter procedure qc_debug_ext.ext_proc compile debug plsql_optimize_level=1;
grant execute on qc_debug_ext.ext_proc to qc_debug_test;

prompt Reconectando como QC_DEBUG_TEST...
connect qc_debug_test/"&qc_password"@&qc_connect

set define on
set verify off
set feedback on
set serveroutput on

column orig_plsql_debug new_value orig_plsql_debug noprint
column orig_plsql_opt   new_value orig_plsql_opt   noprint
select value as orig_plsql_debug from v$parameter where name = 'plsql_debug';
select value as orig_plsql_opt   from v$parameter where name = 'plsql_optimize_level';

alter session set plsql_debug = true;
alter session set plsql_optimize_level = 1;

-- Resíduo do FR-14 (create or replace de prova); mantém o FR-1 em 7 objetos.
begin
  execute immediate 'drop procedure dbg_poc_compile_probe';
exception when others then null;
end;
/

-- ---------------------------------------------------------------------------
-- Tabela de log (DML para provar rollback)
-- ---------------------------------------------------------------------------
declare
  l_count number;
begin
  select count(*) into l_count
    from all_tables
   where owner = 'QC_DEBUG_TEST'
     and table_name = 'DBG_POC_LOG';

  if l_count = 0 then
    execute immediate q'[
      create table dbg_poc_log (
        created_at timestamp default systimestamp,
        message    varchar2(4000)
      )
    ]';
  end if;
end;
/

-- ---------------------------------------------------------------------------
-- Package: inner (overloads), f, call_proc, bool_roundtrip
-- ---------------------------------------------------------------------------
create or replace package dbg_poc_pkg is
  procedure inner(p_value in number);
  procedure inner(p_value in varchar2);
  function  f(p_value in number) return number;
  procedure call_proc(p1 in number, p2 in out varchar2, p3 out number);
  procedure bool_roundtrip(p_in in boolean, p_out out boolean);
end dbg_poc_pkg;
/

-- Fase 1: corpo com call_proc "stub" (o procedimento standalone ainda não existe).
create or replace package body dbg_poc_pkg is
  procedure inner(p_value in number) is
    l_dummy number := p_value + 1;
  begin
    l_dummy := l_dummy + 1; -- BREAKPOINT: pkg_inner_number
  end inner;

  procedure inner(p_value in varchar2) is
    l_dummy varchar2(100) := p_value || '!';
  begin
    l_dummy := l_dummy || '?'; -- BREAKPOINT: pkg_inner_varchar
  end inner;

  function f(p_value in number) return number is
    l_result number;
  begin
    l_result := p_value * 3; -- BREAKPOINT: pkg_f
    return l_result;
  end f;

  procedure call_proc(p1 in number, p2 in out varchar2, p3 out number) is
  begin
    raise program_error; -- substituído na fase 2
  end call_proc;

  procedure bool_roundtrip(p_in in boolean, p_out out boolean) is
  begin
    p_out := not p_in; -- BREAKPOINT: pkg_bool
  end bool_roundtrip;
end dbg_poc_pkg;
/

-- ---------------------------------------------------------------------------
-- Procedure standalone: DML + chamada à package (para o backtrace)
-- ---------------------------------------------------------------------------
create or replace procedure dbg_poc_proc(
  p1 in number,
  p2 in out varchar2,
  p3 out number
) is
  l_local number := p1 * 2;
  l_text  varchar2(100) := 'linha inicial';
begin
  dbms_output.put_line('dbg_poc_proc: antes do breakpoint');
  insert into dbg_poc_log(message) values ('dbg_poc_proc start');
  l_text := 'depois do insert'; -- BREAKPOINT: proc
  dbg_poc_pkg.inner(l_local);   -- STACK: pkg_inner_number
  p2 := p2 || ':' || l_text;
  p3 := l_local + 1;
  insert into dbg_poc_log(message) values ('dbg_poc_proc end');
end dbg_poc_proc;
/

-- Fase 2: corpo real, agora que dbg_poc_proc existe.
create or replace package body dbg_poc_pkg is
  procedure inner(p_value in number) is
    l_dummy number := p_value + 1;
  begin
    l_dummy := l_dummy + 1; -- BREAKPOINT: pkg_inner_number
  end inner;

  procedure inner(p_value in varchar2) is
    l_dummy varchar2(100) := p_value || '!';
  begin
    l_dummy := l_dummy || '?'; -- BREAKPOINT: pkg_inner_varchar
  end inner;

  function f(p_value in number) return number is
    l_result number;
  begin
    l_result := p_value * 3; -- BREAKPOINT: pkg_f
    return l_result;
  end f;

  procedure call_proc(p1 in number, p2 in out varchar2, p3 out number) is
  begin
    dbg_poc_proc(p1, p2, p3);
  end call_proc;

  procedure bool_roundtrip(p_in in boolean, p_out out boolean) is
  begin
    p_out := not p_in; -- BREAKPOINT: pkg_bool
  end bool_roundtrip;
end dbg_poc_pkg;
/

alter procedure dbg_poc_proc compile debug plsql_optimize_level=1;
-- Neste Oracle 21c, `COMPILE BODY DEBUG` não é aceito; o equivalente é
-- `COMPILE BODY PLSQL_DEBUG=TRUE` (ver relatório do POC, FR-14).
alter package dbg_poc_pkg compile body plsql_debug=true plsql_optimize_level=1;
alter package dbg_poc_pkg compile debug plsql_optimize_level=1;

-- ---------------------------------------------------------------------------
-- OER: NO_DATA_FOUND (1403) e exceção de usuário (6510)
-- ---------------------------------------------------------------------------
create or replace procedure dbg_poc_err is
  l_dummy number;
begin
  select 1 into l_dummy from dual where 1 = 0;
end dbg_poc_err;
/

create or replace procedure dbg_poc_err_user is
  e_user exception;
begin
  raise e_user;
end dbg_poc_err_user;
/

-- ---------------------------------------------------------------------------
-- Matriz de tipos (GET_VALUE)
-- ---------------------------------------------------------------------------
create or replace procedure dbg_poc_types is
  v_number    number := 123.45;
  v_varchar   varchar2(100) := 'Ação çãõ';
  v_date      date := date '2026-11-05';
  v_timestamp timestamp := timestamp '2026-11-05 12:34:56.789';
  v_clob      clob;
  v_bigclob   clob;
  v_blob      blob;
  v_raw       raw(8) := hextoraw('DEADBEEF');
  v_bool      boolean := true;
  v_pls       pls_integer := 42;
  v_bf        binary_float := 3.14;
  v_null      number;
begin
  v_clob := rpad('C', 5000, 'C');
  -- 40.000 chars truncam a tabela de linhas do debug (limitação observada);
  -- 8.000 chars ainda exercitam CLOB > 4 KB e mantêm o debug info utilizável.
  v_bigclob := rpad('D', 8000, 'D');
  v_blob := to_blob(hextoraw(rpad('AB', 10000, 'AB')));
  null;
  dbms_output.put_line('types'); -- BREAKPOINT: types
end dbg_poc_types;
/

-- ---------------------------------------------------------------------------
-- Procedimento longo (Stop rodando / timeout / CONTINUE longo)
-- ---------------------------------------------------------------------------
create or replace procedure dbg_poc_slow(p_seconds in number) is
begin
  dbms_session.sleep(p_seconds); -- BREAKPOINT: slow
end dbg_poc_slow;
/

-- ---------------------------------------------------------------------------
-- Objetos do smoke E2E (PRD-007): DML/rollback, overloads, BOOLEAN, OER e
-- matriz P5. Mesmo schema/prefixos; idempotente como o restante do script.
-- ---------------------------------------------------------------------------
declare
  l_count number;
begin
  select count(*) into l_count
    from all_tables
   where owner = 'QC_DEBUG_TEST'
     and table_name = 'DBG_SMOKE_LOG';

  if l_count = 0 then
    execute immediate q'[
      create table dbg_smoke_log (
        created_at timestamp default systimestamp,
        message    varchar2(4000)
      )
    ]';
  end if;
end;
/

create or replace package dbg_smoke_pkg is
  procedure inner(p_value in number);
  procedure inner(p_value in varchar2);
  function  f(p_value in number) return number;
  procedure bool_roundtrip(p_in in boolean, p_out out boolean);
end dbg_smoke_pkg;
/

create or replace package body dbg_smoke_pkg is
  procedure inner(p_value in number) is
    l_total number := p_value;
  begin
    l_total := l_total + 1; -- SMOKE: pkg_inner
  end inner;

  procedure inner(p_value in varchar2) is
    l_text varchar2(100) := p_value;
  begin
    l_text := l_text || '!'; -- SMOKE: pkg_inner_varchar
  end inner;

  function f(p_value in number) return number is
    l_result number;
  begin
    l_result := p_value * 3; -- SMOKE: pkg_f
    return l_result;
  end f;

  procedure bool_roundtrip(p_in in boolean, p_out out boolean) is
  begin
    p_out := not p_in; -- SMOKE: pkg_bool
  end bool_roundtrip;
end dbg_smoke_pkg;
/

create or replace procedure dbg_smoke_proc(
  p1 in number,
  p2 in out varchar2,
  p3 out number
) is
  l_local number := p1 * 2;
  l_text  varchar2(100) := 'smoke';
begin
  insert into dbg_smoke_log(message) values ('dbg_smoke_proc start');
  l_text := 'depois do insert'; -- SMOKE: proc
  dbg_smoke_pkg.inner(l_local); -- SMOKE: call
  p2 := p2 || ':' || l_text;
  p3 := l_local + 1;
  insert into dbg_smoke_log(message) values ('dbg_smoke_proc end');
end dbg_smoke_proc;
/

create or replace procedure dbg_smoke_err is
  l_dummy number;
begin
  select 1 into l_dummy from dual where 1 = 0; -- SMOKE: err
end dbg_smoke_err;
/

create or replace function dbg_smoke_func(p_value in number) return number is
  l_result number;
begin
  l_result := p_value * 3; -- SMOKE: func
  return l_result;
end dbg_smoke_func;
/

create or replace procedure dbg_smoke_external is
  l_value number := 0;
begin
  qc_debug_ext.ext_proc(41); -- SMOKE: external_call
  l_value := 1; -- SMOKE: external_after
end dbg_smoke_external;
/

create or replace procedure dbg_smoke_caller is
  l_value number := 0;
begin
  l_value := 1; -- SMOKE: caller_before
  dbg_smoke_pkg.inner(7); -- SMOKE: caller_call
  l_value := l_value + 1; -- SMOKE: caller_after
end dbg_smoke_caller;
/

-- Step Into em dependência SEM debug info: o filho é compilado de propósito
-- com PLSQL_DEBUG=FALSE/OPT=2; o Start deve compilá-lo com debug info antes do
-- alvo para o Probe gerar reason_enter (PRD-007).
alter session set plsql_debug = false;
alter session set plsql_optimize_level = 2;

create or replace procedure dbg_smoke_child_nodebug(p_value in number) is
  l_value number := p_value;
begin
  l_value := l_value + 1; -- SMOKE: child_nodebug
end dbg_smoke_child_nodebug;
/

alter session set plsql_debug = true;
alter session set plsql_optimize_level = 1;

create or replace procedure dbg_smoke_parent_nodebug is
  l_value number := 0;
begin
  l_value := 1; -- SMOKE: parent_nodebug_before
  dbg_smoke_child_nodebug(7); -- SMOKE: parent_nodebug_call
  l_value := l_value + 1; -- SMOKE: parent_nodebug_after
end dbg_smoke_parent_nodebug;
/

create or replace procedure dbg_smoke_types is
  v_number    number := 123.45;
  v_varchar   varchar2(100) := 'Ação çãõ';
  v_date      date := date '2026-11-08';
  v_timestamp timestamp := timestamp '2026-11-08 12:34:56.789';
  v_interval  interval day to second := interval '1 02:03:04' day to second;
  v_rowid     rowid;
  v_clob      clob;
  v_blob      blob;
  v_raw       raw(8) := hextoraw('DEADBEEF');
  v_bool      boolean := true;
  v_null      number;
begin
  v_clob := rpad('C', 5000, 'C');
  v_blob := to_blob(hextoraw(rpad('AB', 10000, 'AB')));
  select rowid into v_rowid from dual;
  dbms_output.put_line('types'); -- SMOKE: types
end dbg_smoke_types;
/

create or replace procedure dbg_smoke_types_in(
  p_raw  in raw,
  p_blob in blob,
  p_out  out varchar2
) is
begin
  p_out := length(p_raw) || ':' || dbms_lob.getlength(p_blob); -- SMOKE: types_in
end dbg_smoke_types_in;
/

alter procedure dbg_smoke_proc compile debug plsql_optimize_level=1;
alter package dbg_smoke_pkg compile body plsql_debug=true plsql_optimize_level=1;
alter package dbg_smoke_pkg compile debug plsql_optimize_level=1;
alter procedure dbg_smoke_err compile debug plsql_optimize_level=1;
alter function dbg_smoke_func compile debug plsql_optimize_level=1;
alter procedure dbg_smoke_external compile debug plsql_optimize_level=1;
alter procedure dbg_smoke_caller compile debug plsql_optimize_level=1;
alter procedure dbg_smoke_parent_nodebug compile debug plsql_optimize_level=1;
alter procedure dbg_smoke_types compile debug plsql_optimize_level=1;
alter procedure dbg_smoke_types_in compile debug plsql_optimize_level=1;

-- ---------------------------------------------------------------------------
-- Restaura os parâmetros de sessão e confere as settings dos objetos
-- ---------------------------------------------------------------------------
alter session set plsql_debug = &orig_plsql_debug;
alter session set plsql_optimize_level = &orig_plsql_opt;

prompt
prompt Settings dos objetos de teste (esperado PLSQL_DEBUG=YES/TRUE, PLSQL_OPTIMIZE_LEVEL=1;
prompt exceção intencional: DBG_SMOKE_CHILD_NODEBUG = FALSE/2 para o teste de dependência):
select name,
       type,
       plsql_debug,
       plsql_optimize_level
  from all_plsql_object_settings
 where owner = 'QC_DEBUG_TEST'
   and (name like 'DBG_POC%' or name like 'DBG_SMOKE%')
 order by name, type;

prompt
prompt Setup concluido. Rode novamente para provar a idempotencia.
exit
