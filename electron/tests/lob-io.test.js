/** Testes de leitura/gravação de LOB (electron/lob-io.ts).
 *  Rodar via: npm run test:lob-io (compila em .tmp/lobio). */
'use strict';

const assert = require('assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const io = require('../../.tmp/lobio/lob-io.js');

let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  void name;
}

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-lob-io-'));
  return path.join(dir, name);
}

function fakeLob(data, opts = {}) {
  const calls = [];
  return {
    length: data.length,
    calls,
    async getData(offset = 1, amount = 0) {
      calls.push([offset, amount]);
      if (opts.failAt && calls.length === opts.failAt) throw new Error('ORA-22922: LOB inexistente');
      const start = Math.max(0, offset - 1);
      const end = amount > 0 ? start + amount : undefined;
      return typeof data === 'string' ? data.slice(start, end) : data.subarray(start, end);
    },
  };
}

(async () => {
  await check('preview de texto trunca e detecta mimetype', async () => {
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 10, text: 'abcdefghij' };
    const preview = await io.readLobPreview(entry, { previewMaxChars: 5 });
    assert.strictEqual(preview.text, 'abcde');
    assert.strictEqual(preview.truncated, true);
    assert.strictEqual(preview.mime, 'text/plain');
    assert.strictEqual(preview.size, 10);
  });

  await check('preview de CLOB lê no máximo max+1', async () => {
    const lob = fakeLob('abcdefghij');
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 10, lob };
    const preview = await io.readLobPreview(entry, { previewMaxChars: 5 });
    assert.strictEqual(preview.text, 'abcde');
    assert.strictEqual(preview.truncated, true);
    assert.deepStrictEqual(lob.calls, [[1, 6]]);
  });

  await check('preview marca truncado quando OCI encolhe no boundary', async () => {
    const lob = { length: 6, async getData() { return 'abcde'; } };
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 6, lob };
    const preview = await io.readLobPreview(entry, { previewMaxChars: 5 });
    assert.strictEqual(preview.text, 'abcde');
    assert.strictEqual(preview.truncated, true);
  });

  await check('preview exato no limite não marca truncado', async () => {
    const lob = { length: 5, async getData() { return 'abcde'; } };
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 5, lob };
    const preview = await io.readLobPreview(entry, { previewMaxChars: 5 });
    assert.strictEqual(preview.text, 'abcde');
    assert.strictEqual(preview.truncated, false);
  });

  await check('preview mapeia ORA-22922 para mensagem amigável', async () => {
    const lob = { length: 6, async getData() { throw new Error('ORA-22922: nonexistent LOB value'); } };
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 6, lob };
    await assert.rejects(() => io.readLobPreview(entry, { previewMaxChars: 5 }), new RegExp(io.LOB_EXPIRED_MESSAGE));
  });

  await check('preview nulo vira mensagem amigável', async () => {
    const lob = { length: 6, async getData() { return null; } };
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 6, lob };
    await assert.rejects(() => io.readLobPreview(entry, { previewMaxChars: 5 }), new RegExp(io.LOB_EXPIRED_MESSAGE));
  });

  await check('preview de BLOB rejeita', async () => {
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 4, buffer: Buffer.from('abcd') };
    await assert.rejects(() => io.readLobPreview(entry), /BLOB/);
  });

  await check('sniff de Buffer PNG', async () => {
    const entry = {
      token: 't',
      sessionId: 's',
      kind: 'BLOB',
      size: 8,
      buffer: Buffer.from('89504E470D0A1A0A', 'hex'),
    };
    assert.strictEqual(await io.sniffLobMime(entry), 'image/png');
  });

  await check('sniff de BLOB textual devolve text/plain', async () => {
    const entry = {
      token: 't',
      sessionId: 's',
      kind: 'BLOB',
      size: 18,
      buffer: Buffer.from('texto UTF-8 ação'),
    };
    assert.strictEqual(await io.sniffLobMime(entry), 'text/plain');
  });

  await check('sniff de texto HTML', async () => {
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 20, text: '<!doctype html><p>x</p>' };
    assert.strictEqual(await io.sniffLobMime(entry), 'text/html');
  });

  await check('sniff de Lob BLOB lê até 8 KiB + 1', async () => {
    const lob = fakeLob(Buffer.from('a'.repeat(9000)));
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 9000, lob };
    assert.strictEqual(await io.sniffLobMime(entry), 'text/plain');
    assert.deepStrictEqual(lob.calls, [[1, 8193]]);
  });

  await check('sniff de Lob BLOB aceita UTF-8 cortado no boundary', async () => {
    const data = Buffer.concat([Buffer.from('a'.repeat(8191)), Buffer.from('é'), Buffer.from('tail')]);
    const lob = fakeLob(data);
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, lob };
    assert.strictEqual(await io.sniffLobMime(entry), 'text/plain');
    assert.deepStrictEqual(lob.calls, [[1, 8193]]);
  });

  await check('download BLOB grava em chunks sem chamada vazia', async () => {
    const data = Buffer.from('abcdefghij');
    const lob = fakeLob(data);
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, lob };
    const file = tmpFile('blob.bin');
    const result = await io.writeLobFile(file, entry, { blobChunkBytes: 4 });
    assert.deepStrictEqual(fs.readFileSync(file), data);
    assert.strictEqual(result.bytes, 10);
    assert.deepStrictEqual(lob.calls, [[1, 4], [5, 4], [9, 4]]);
  });

  await check('download BLOB com length desconhecido lê até o fim', async () => {
    const data = Buffer.from('abcdefghij');
    const lob = fakeLob(data);
    lob.length = 0;
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 0, lob };
    const file = tmpFile('unknown.bin');
    const result = await io.writeLobFile(file, entry, { blobChunkBytes: 4 });
    assert.deepStrictEqual(fs.readFileSync(file), data);
    assert.strictEqual(result.bytes, 10);
  });

  await check('download CLOB com length desconhecido lê até o fim', async () => {
    const data = 'abcde';
    const lob = fakeLob(data);
    lob.length = 0;
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 0, lob };
    const file = tmpFile('unknown.txt');
    const result = await io.writeLobFile(file, entry, { clobChunkChars: 2 });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), data);
    assert.strictEqual(result.bytes, Buffer.byteLength(data));
  });

  await check('download CLOB preserva surrogate partido entre chunks', async () => {
    const data = 'a😀b';
    const lob = fakeLob(data);
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: data.length, lob };
    const file = tmpFile('clob.txt');
    const result = await io.writeLobFile(file, entry, { clobChunkChars: 2 });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), data);
    assert.strictEqual(result.bytes, Buffer.byteLength(data, 'utf8'));
  });

  await check('falha ao salvar preserva o arquivo existente', async () => {
    const file = tmpFile('existente.bin');
    fs.writeFileSync(file, 'original');
    const data = Buffer.from('abcdefghij');
    const lob = fakeLob(data, { failAt: 2 });
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, lob };
    await assert.rejects(() => io.writeLobFile(file, entry, { blobChunkBytes: 4 }), new RegExp(io.LOB_EXPIRED_MESSAGE));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'original');
  });

  await check('leitura curta de BLOB falha e remove o temporário', async () => {
    const file = tmpFile('curto.bin');
    let calls = 0;
    const lob = {
      length: 10,
      async getData() {
        calls++;
        return calls === 1 ? Buffer.from('abcd') : Buffer.alloc(0);
      },
    };
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 10, lob };
    await assert.rejects(() => io.writeLobFile(file, entry, { blobChunkBytes: 4 }), new RegExp(io.LOB_EXPIRED_MESSAGE));
    assert.strictEqual(fs.existsSync(file), false);
  });

  await check('leitura curta de CLOB falha e remove o temporário', async () => {
    const file = tmpFile('curto.txt');
    let calls = 0;
    const lob = {
      length: 5,
      async getData() {
        calls++;
        return calls === 1 ? 'ab' : '';
      },
    };
    const entry = { token: 't', sessionId: 's', kind: 'CLOB', size: 5, lob };
    await assert.rejects(() => io.writeLobFile(file, entry, { clobChunkChars: 3 }), new RegExp(io.LOB_EXPIRED_MESSAGE));
    assert.strictEqual(fs.existsSync(file), false);
  });

  await check('writeAllBytes completa escrita parcial', async () => {
    let calls = 0;
    const bytes = await io.writeAllBytes(Buffer.from('abcdefghij'), async (_buf, _offset, length) => {
      calls++;
      return Math.min(2, length);
    });
    assert.strictEqual(bytes, 10);
    assert.strictEqual(calls, 5);
  });

  await check('writeAllBytes rejeita escrita zero', async () => {
    await assert.rejects(
      () => io.writeAllBytes(Buffer.from('abc'), async () => 0),
      /escrita vazia/i,
    );
  });

  await check('mapeia erro de locator para mensagem amigável', async () => {
    assert.strictEqual(io.mapLobError(new Error('ORA-22922: nonexistent LOB value')).message, io.LOB_EXPIRED_MESSAGE);
    assert.strictEqual(io.mapLobError(new Error('NJS-022: invalid LOB')).message, io.LOB_EXPIRED_MESSAGE);
    assert.strictEqual(io.mapLobError(new Error('outro erro')).message, 'outro erro');
  });

  await check('sniff de LOB vazio com tamanho conhecido falha antes do diálogo', async () => {
    const lob = { length: 6, async getData() { return Buffer.alloc(0); } };
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 6, lob };
    await assert.rejects(() => io.sniffLobMime(entry), new RegExp(io.LOB_EXPIRED_MESSAGE));
  });

  await check('sniff de LOB nulo falha antes do diálogo', async () => {
    const lob = { length: 6, async getData() { return null; } };
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 6, lob };
    await assert.rejects(() => io.sniffLobMime(entry), new RegExp(io.LOB_EXPIRED_MESSAGE));
  });

  await check('erro no meio remove o arquivo parcial', async () => {
    const data = Buffer.from('abcdefghij');
    const lob = fakeLob(data, { failAt: 2 });
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, lob };
    const file = tmpFile('parcial.bin');
    await assert.rejects(() => io.writeLobFile(file, entry, { blobChunkBytes: 4 }), new RegExp(io.LOB_EXPIRED_MESSAGE));
    assert.strictEqual(fs.existsSync(file), false);
  });

  await check('preview de BLOB PNG devolve bytes e mime', async () => {
    const data = Buffer.from('89504E470D0A1A0A', 'hex');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'image');
    assert.strictEqual(preview.mime, 'image/png');
    assert.deepStrictEqual(preview.data, data);
  });

  await check('preview de BLOB PDF devolve bytes', async () => {
    const data = Buffer.from('%PDF-1.4\nconteudo');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'pdf');
    assert.strictEqual(preview.mime, 'application/pdf');
    assert.deepStrictEqual(preview.data, data);
  });

  await check('preview de BLOB JSON devolve texto e mime', async () => {
    const data = Buffer.from('{"a":"ção"}');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'text');
    assert.strictEqual(preview.mime, 'application/json');
    assert.strictEqual(preview.text, '{"a":"ção"}');
    assert.strictEqual(preview.truncated, false);
  });

  await check('preview de BLOB com tab é texto', async () => {
    const data = Buffer.from('a\tb\nc');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'text');
    assert.strictEqual(preview.mime, 'text/plain');
  });

  await check('preview de BLOB TIFF não renderiza', async () => {
    const data = Buffer.from('49492A00', 'hex');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'none');
    assert.strictEqual(preview.reason, 'binary');
    assert.strictEqual(preview.data, undefined);
  });

  await check('preview de BLOB vazio', async () => {
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 0, buffer: Buffer.alloc(0) };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'none');
    assert.strictEqual(preview.reason, 'empty');
  });

  await check('preview de BLOB PDF acima do teto não devolve parcial', async () => {
    const data = Buffer.from('%PDF-1.4');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry, { previewMaxBytes: 4 });
    assert.strictEqual(preview.preview, 'none');
    assert.strictEqual(preview.reason, 'too-large');
    assert.strictEqual(preview.data, undefined);
  });

  await check('preview de BLOB com length 0 lê o conteúdo', async () => {
    const data = Buffer.from('%PDF-1.4');
    const lob = fakeLob(data);
    lob.length = 0;
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 0, lob };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'pdf');
    assert.deepStrictEqual(preview.data, data);
  });

  await check('preview de BLOB textual trunca em 256.000 e não corta surrogate', async () => {
    const text = 'a'.repeat(255999) + '😀b';
    const entry = {
      token: 't',
      sessionId: 's',
      kind: 'BLOB',
      size: Buffer.byteLength(text),
      buffer: Buffer.from(text),
    };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'text');
    assert.strictEqual(preview.text.length, 255999);
    assert.ok(!/[\uD800-\uDBFF]$/.test(preview.text));
    assert.strictEqual(preview.truncated, true);
  });

  await check('preview de BLOB remove BOM UTF-8', async () => {
    const data = Buffer.from('\uFEFFabc');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.text, 'abc');
  });

  await check('preview de BLOB expirado mantém mensagem amigável', async () => {
    const lob = { length: 10, async getData() { throw new Error('ORA-22922: nonexistent LOB value'); } };
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 10, lob };
    await assert.rejects(() => io.readBlobPreview(entry), new RegExp(io.LOB_EXPIRED_MESSAGE));
  });

  await check('preview de BLOB PDF com leitura curta falha', async () => {
    const lob = { length: 10, async getData() { return Buffer.from('%PDF'); } };
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 10, lob };
    await assert.rejects(() => io.readBlobPreview(entry), new RegExp(io.LOB_EXPIRED_MESSAGE));
  });

  await check('preview de BLOB PDF com buffer menor que size falha', async () => {
    const entry = {
      token: 't',
      sessionId: 's',
      kind: 'BLOB',
      size: 10,
      buffer: Buffer.from('%PDF-1.4'),
    };
    await assert.rejects(() => io.readBlobPreview(entry), new RegExp(io.LOB_EXPIRED_MESSAGE));
  });

  await check('preview de BLOB JSON grande mantém o mimetype', async () => {
    const data = Buffer.from(
      JSON.stringify({
        items: Array.from({ length: 600 }, (_, index) => ({ id: index, name: 'ação' })),
      }),
    );
    assert.ok(data.length > 8192);
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'text');
    assert.strictEqual(preview.mime, 'application/json');
  });

  await check('preview de BLOB PDF com tamanho desconhecido acima do teto', async () => {
    const data = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(20, 0x20)]);
    const lob = fakeLob(data);
    lob.length = 0;
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: 0, lob };
    const preview = await io.readBlobPreview(entry, { previewMaxBytes: 8 });
    assert.strictEqual(preview.preview, 'none');
    assert.strictEqual(preview.reason, 'too-large');
    assert.strictEqual(preview.data, undefined);
  });

  await check('preview de BLOB HTML', async () => {
    const data = Buffer.from('<!doctype html><p>ação</p>');
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'text');
    assert.strictEqual(preview.mime, 'text/html');
  });

  await check('preview de BLOB binário desconhecido', async () => {
    const data = Buffer.from([0x00, 0x01, 0x02]);
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, buffer: data };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'none');
    assert.strictEqual(preview.reason, 'binary');
    assert.strictEqual(preview.mime, 'application/octet-stream');
  });

  await check('preview de BLOB com fallback entry.text', async () => {
    const text = '{"a":"ção"}';
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: text.length, text };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'text');
    assert.strictEqual(preview.mime, 'application/json');
    assert.strictEqual(preview.text, text);
  });

  await check('preview de BLOB texto por Lob acima de 1 MiB trunca em 256.000', async () => {
    const data = Buffer.from('a'.repeat(1_100_000));
    const lob = fakeLob(data);
    const entry = { token: 't', sessionId: 's', kind: 'BLOB', size: data.length, lob };
    const preview = await io.readBlobPreview(entry);
    assert.strictEqual(preview.preview, 'text');
    assert.strictEqual(preview.text.length, 256000);
    assert.strictEqual(preview.truncated, true);
  });

  await check('readLobText aceita string, Lob e null', async () => {
    assert.strictEqual(await io.readLobText('abc'), 'abc');
    assert.strictEqual(await io.readLobText({ getData: async () => 'ddl' }), 'ddl');
    assert.strictEqual(await io.readLobText(null), '');
  });

  await check('mensagem de expiração é amigável', async () => {
    assert.match(io.LOB_EXPIRED_MESSAGE, /execute a consulta novamente/);
  });

  console.log(`lob-io: ${passed} checks passed`);
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
