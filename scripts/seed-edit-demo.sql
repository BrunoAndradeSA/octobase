-- Tabela de demonstração da edição in-cell (SELECT ... FOR UPDATE) do OctoBase.
-- Reexecutável: recria QC_EDIT_DEMO no schema corrente.
begin
  execute immediate 'drop table qc_edit_demo purge';
exception
  when others then
    if sqlcode != -942 then
      raise;
    end if;
end;
/

create table qc_edit_demo (
  id        number(6) primary key,
  txt       varchar2(40),
  num       number(10,2),
  big_num   number(38),
  dt        date,
  ts        timestamp(6),
  raw_data  raw(16),
  clob_data clob,
  blob_data blob
)
lob (clob_data) store as securefile (cache reads)
lob (blob_data) store as securefile (cache reads);
/

comment on table qc_edit_demo is 'Dados de teste para a edição in-cell FOR UPDATE do OctoBase';

insert into qc_edit_demo (id, txt, num, big_num, dt, ts, raw_data, clob_data, blob_data)
values (
  1,
  'linha editável',
  1234.56,
  12345678901234567890123456789012345678,
  to_date('2026-11-21 14:30:00', 'YYYY-MM-DD HH24:MI:SS'),
  to_timestamp('2026-11-21 14:30:00.123456', 'YYYY-MM-DD HH24:MI:SS.FF6'),
  hextoraw('DEADBEEF00112233445566778899AABB'),
  to_clob(q'~CLOB inicial com acentuação: ação, coração, São Paulo.~'),
  hextoraw('89504E470D0A1A0A0000000D4948445200000001000000010802000000907753DE0000000C49444154789C63F8CFC0000003010100C9FE92EF0000000049454E44AE426082')
);
/

insert into qc_edit_demo (id, txt, num, big_num, dt, ts, raw_data, clob_data, blob_data)
values (2, 'LOBs nulos', null, null, null, null, null, null, null);
/

commit;
/
