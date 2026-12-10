-- Tabela de demonstração dos links BLOB/CLOB do OctoBase.
-- Executada pelo scripts/seed-lob-demo.cjs na conexão salva "Oracle Docker".
-- Reexecutável: recria QC_LOB_DEMO no schema corrente (DES).

begin
  execute immediate 'drop table qc_lob_demo purge';
exception
  when others then
    if sqlcode != -942 then
      raise;
    end if;
end;
/

create table qc_lob_demo (
  id         number(3) primary key,
  label      varchar2(120) not null,
  mime_hint  varchar2(80),
  blob_data  blob,
  clob_data  clob,
  nclob_data nclob,
  created_at timestamp default systimestamp
)
lob (blob_data) store as securefile (cache reads)
lob (clob_data) store as securefile (cache reads)
lob (nclob_data) store as securefile (cache reads);
/

comment on table qc_lob_demo is 'Dados de teste para os links BLOB/CLOB do grid do OctoBase';
comment on column qc_lob_demo.mime_hint is 'Só referência humana; o app detecta o mimetype pelo conteúdo';

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (
  1,
  'HTML + PNG',
  'text/html + image/png',
  hextoraw('89504E470D0A1A0A0000000D4948445200000001000000010802000000907753DE0000000C49444154789C63F8CFC0000003010100C9FE92EF0000000049454E44AE426082'),
  to_clob(q'~<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>OctoBase LOB</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 0; padding: 32px; background: #f6f3fb; color: #221d2c; }
    h1 { margin: 0 0 8px; font-size: 24px; }
    .card { max-width: 640px; padding: 24px; border: 1px solid #d9d1e6; border-radius: 14px; background: #fff; }
    code { background: #f0ebf8; padding: 2px 6px; border-radius: 6px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>OctoBase · CLOB HTML</h1>
    <p>Este conteúdo veio de um CLOB e é renderizado em iframe <code>sandbox=""</code>.</p>
    <p>Acentuação: ação, coração, São Paulo. Emoji: 🚀</p>
    <script>document.body.dataset.script = 'executou';</script>
  </div>
</body>
</html>~'),
  null
);
/

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (
  2,
  'JSON + PDF',
  'application/json + application/pdf',
  utl_raw.cast_to_raw(q'~%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [] /Count 0 >>
endobj
trailer
<< /Root 1 0 R >>
%%EOF~'),
  to_clob(q'~{"nome":"João","cidade":"São Paulo","tags":["lob","clob","ação"],"emoji":"🚀","ok":true}~'),
  null
);
/

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (
  3,
  'XML + ZIP',
  'application/xml + application/zip',
  hextoraw('504B030414000000080005AB725DA86A241423000000200000000B0000006C6569612D6D652E7478740B2C4D2DAA742E4A4C2B51F0F177524849CDCDE7723CBCFCF0E27C850FF36735700100504B0102140314000000080005AB725DA86A241423000000200000000B00000000000000000000008001000000006C6569612D6D652E747874504B05060000000001000100390000004C0000000000'),
  to_clob(q'~<?xml version="1.0" encoding="UTF-8"?>
<demo>
  <item id="1">Ação &amp; Cia</item>
  <item id="2">Emoji 🚀</item>
</demo>~'),
  null
);
/

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (
  4,
  'Texto UTF-8 + BLOB texto',
  'text/plain',
  utl_raw.cast_to_raw(q'~OctoBase LOB demo
Ação, coração e São Paulo.
Emoji: 🚀
~'),
  to_clob(q'~Texto puro em CLOB.
Acentuação: ação, coração, São Paulo.
Emoji: 🚀
Linha final.~'),
  null
);
/

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (
  5,
  'Grande: ~8 MiB BLOB / ~1,3M chars CLOB',
  'application/octet-stream + text/plain',
  empty_blob(),
  empty_clob(),
  null
);
/

begin
  declare
    v_blob blob;
    v_clob clob;
  begin
    select blob_data, clob_data
      into v_blob, v_clob
      from qc_lob_demo
     where id = 5
       for update;

    for i in 1 .. 40 loop
      dbms_lob.writeappend(v_clob, 32767, rpad('A', 32767, 'A'));
    end loop;

    for i in 1 .. 256 loop
      dbms_lob.writeappend(v_blob, 32767, utl_raw.cast_to_raw(rpad('B', 32767, 'B')));
    end loop;
  end;
end;
/

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (8, 'CLOB limite surrogate (~256k)', 'text/plain', null, empty_clob(), null);
/

begin
  declare
    v_clob clob;
  begin
    select clob_data
      into v_clob
      from qc_lob_demo
     where id = 8
       for update;

    for i in 1 .. 7 loop
      dbms_lob.writeappend(v_clob, 32767, rpad('A', 32767, 'A'));
    end loop;
    dbms_lob.writeappend(v_clob, 26630, rpad('A', 26630, 'A'));
    dbms_lob.append(v_clob, to_clob(q'~🚀~'));
    dbms_lob.append(v_clob, to_clob('BC'));
  end;
end;
/

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (6, 'Nulos', 'null', null, null, null);
/

insert into qc_lob_demo (id, label, mime_hint, blob_data, clob_data, nclob_data)
values (
  7,
  'NCLOB',
  'text/plain',
  null,
  to_clob(q'~Este CLOB também existe; o link usa o mesmo visualizador.~'),
  to_nclob(q'~NCLOB com acentuação: ação, coração, São Paulo — 🚀~')
);
/

commit;
/
