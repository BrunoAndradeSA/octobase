/** Testes da exportação no main (electron/result-export.ts).
 *  Rodar via: npm run test:result-export. */
'use strict';

const assert = require('assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const exp = require('../../.tmp/resultexport/result-export.js');

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-export-'));
  return path.join(dir, name);
}

(async () => {
  const descriptor = { __qcLob: 'token-secreto', kind: 'BLOB', size: 5 };
  for (const format of ['csv', 'json', 'xml', 'html']) {
    const file = tmpFile(`saida.${format}`);
    await exp.writeResultFile(file, {
      format,
      columns: ['b', 'x'],
      rows: [{ b: descriptor, x: 1 }],
    });
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /token-secreto/, `${format} vazou o token`);
    assert.match(text, /BLOB/, `${format} perdeu o marcador`);
  }

  /* Fórmula de planilha vinda do banco não pode ser executada ao abrir o CSV.
     Prefixo `'` força o Excel/LibreOffice a tratar o valor como texto. */
  const formulaFile = tmpFile('formula.csv');
  await exp.writeResultFile(formulaFile, {
    format: 'csv',
    columns: ['a', 'b', 'c', 'd', 'e'],
    rows: [{ a: '=HYPERLINK("http://x")', b: '+cmd|calc', c: '-1+1', d: '@x', e: 'safe' }],
  });
  const formulaCsv = fs.readFileSync(formulaFile, 'utf8');
  assert.match(formulaCsv, /'=HYPERLINK/, 'fórmula = não foi neutralizada');
  assert.match(formulaCsv, /'\+cmd/, 'fórmula + não foi neutralizada');
  assert.match(formulaCsv, /'-1\+1/, 'fórmula - não foi neutralizada');
  assert.match(formulaCsv, /'@x/, 'fórmula @ não foi neutralizada');
  assert.match(formulaCsv, /,safe/, 'valor seguro não deve ser alterado');

  /* Padrão .part+rename: sobre arquivo existente, o conteúdo é substituído por
     rename atômico e não sobra temporário. */
  const existing = tmpFile('existing.csv');
  fs.writeFileSync(existing, 'ORIGINAL');
  await exp.writeResultFile(existing, { format: 'csv', columns: ['a'], rows: [{ a: 1 }] });
  const replaced = fs.readFileSync(existing, 'utf8');
  assert.match(replaced, /a\r?\n1/, 'conteúdo novo presente');
  assert.doesNotMatch(replaced, /ORIGINAL/, 'arquivo antigo substituído');
  assert.strictEqual(
    fs.readdirSync(path.dirname(existing)).filter(name => name.includes('.part')).length,
    0,
    'não deve sobrar .part após sucesso',
  );

  /* Falha (alvo é um diretório → rename falha): rejeita, preserva o alvo e não
     deixa .part órfão. */
  const failDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-export-'));
  const target = path.join(failDir, 'out.csv');
  fs.mkdirSync(target);
  await assert.rejects(
    exp.writeResultFile(target, { format: 'csv', columns: ['a'], rows: [{ a: 1 }] }),
    'alvo como diretório deve rejeitar',
  );
  assert.ok(fs.existsSync(target), 'alvo deve permanecer');
  assert.strictEqual(
    fs.readdirSync(failDir).filter(name => name.includes('.part')).length,
    0,
    'não deve sobrar .part após falha',
  );

  /* Streaming real: rows podem vir de um AsyncIterable (cursor do Oracle) e o
     progresso é reportado por linha. */
  const asyncFile = tmpFile('async.csv');
  const progress = [];
  async function* asyncRows() {
    yield { a: 1 };
    yield { a: 2 };
    yield { a: 3 };
  }
  const asyncSummary = await exp.writeResultFile(
    asyncFile,
    { format: 'csv', columns: ['a'], rows: asyncRows() },
    { onProgress: rows => progress.push(rows) },
  );
  assert.strictEqual(asyncSummary.rows, 3);
  assert.deepStrictEqual(progress, [1, 2, 3]);
  assert.match(fs.readFileSync(asyncFile, 'utf8'), /1\r?\n2\r?\n3/);

  /* Cancelamento remove o temporário e não substitui um destino existente. */
  const cancelFile = tmpFile('cancel.csv');
  const controller = new AbortController();
  async function* cancelRows() {
    yield { a: 1 };
    controller.abort();
    yield { a: 2 };
  }
  await assert.rejects(
    exp.writeResultFile(
      cancelFile,
      { format: 'csv', columns: ['a'], rows: cancelRows() },
      { signal: controller.signal },
    ),
    /cancelada/,
  );
  assert.ok(!fs.existsSync(cancelFile), 'destino não deve ser criado ao cancelar');
  assert.strictEqual(
    fs.readdirSync(path.dirname(cancelFile)).filter(name => name.includes('.part')).length,
    0,
    'não deve sobrar .part após cancelamento',
  );

  console.log('result-export: ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
