/** Testes do parser tnsnames.ora (electron/tnsnames.ts) — PRD-002.
 *  Rodar via: npm run test:tns (compila em .tmp/tns). */
'use strict';
const assert = require('assert');
const {
  looksLikeTnsAlias,
  listTnsAliases,
  parseTnsnames,
  resolveTnsAlias,
  resolveTnsAdminPath,
} = require('../../.tmp/tns/tnsnames.js');

const SAMPLE = `
# comentário de topo
ORCL =
  (DESCRIPTION =
    (ADDRESS = (PROTOCOL = TCP)(HOST = db1)(PORT = 1521))
    (CONNECT_DATA =
      (SERVER = DEDICATED)
      (SERVICE_NAME = orcl)
    )
  )

"legacy db" =
  (DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=old)(PORT=1521))(CONNECT_DATA=(SID=OLD)))

IFILE = /etc/oracle/extra_tnsnames.ora
IFILE=/another/file.ora

BROKEN = (DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=x)(PORT=1521)

duplicate = (DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=first)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=one)))
DUPLICATE = (DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=second)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=two)))

same = (DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=line1)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=a))) other = (DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=line2)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=b)))

quotedhash = (DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=db)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=x)(PASSWORD="a#b")))
`;

const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const parsed = parseTnsnames(SAMPLE);

const cases = [
  ['simple/multiline alias is parsed', () => {
    const desc = parsed.get('orcl');
    assert.ok(desc, 'alias orcl ausente');
    assert.ok(norm(desc).startsWith('(DESCRIPTION ='), norm(desc));
    assert.ok(norm(desc).includes('(HOST = db1)'), norm(desc));
    assert.ok(norm(desc).includes('(SERVICE_NAME = orcl)'), norm(desc));
  }],
  ['comments are ignored', () => {
    assert.ok(!parsed.has('#'), 'comentário virou alias');
    assert.ok(!norm(parsed.get('orcl')).includes('comentário'), 'comentário entrou no descriptor');
  }],
  ['quoted alias with space is parsed', () => {
    const desc = parsed.get('legacy db');
    assert.ok(desc, 'alias com aspas ausente');
    assert.ok(norm(desc).includes('(SID=OLD)'), norm(desc));
  }],
  ['IFILE entries are ignored', () => {
    assert.ok(!parsed.has('ifile'), 'IFILE não deveria ser alias');
  }],
  ['unbalanced descriptor is ignored', () => {
    assert.ok(!parsed.has('broken'), 'descriptor inválido entrou no mapa');
  }],
  ['duplicate alias: last definition wins', () => {
    const desc = norm(resolveTnsAlias(SAMPLE, 'DUPLICATE'));
    assert.ok(desc.includes('HOST=second'), desc);
    assert.ok(!desc.includes('HOST=first'), desc);
  }],
  ['two entries on the same line are separated', () => {
    assert.ok(parsed.has('same'), 'primeiro alias ausente');
    assert.ok(parsed.has('other'), 'segundo alias ausente');
    assert.ok(norm(parsed.get('same')).includes('HOST=line1'));
    assert.ok(norm(parsed.get('other')).includes('HOST=line2'));
  }],
  ['# inside a quoted string is preserved', () => {
    const desc = norm(parsed.get('quotedhash'));
    assert.ok(desc.includes('"a#b"'), desc);
  }],
  ['resolveTnsAlias is case-insensitive', () => {
    assert.strictEqual(norm(resolveTnsAlias(SAMPLE, 'OrCl')), norm(parsed.get('orcl')));
  }],
  ['unknown alias returns undefined', () => {
    assert.strictEqual(resolveTnsAlias(SAMPLE, 'NOPE'), undefined);
  }],
  ['descriptor / EZ Connect are not aliases', () => {
    assert.strictEqual(looksLikeTnsAlias('(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=x)(PORT=1521)))'), false);
    assert.strictEqual(looksLikeTnsAlias('db1:1521/orcl'), false);
    assert.strictEqual(looksLikeTnsAlias('host:1521:SID'), false);
    assert.strictEqual(looksLikeTnsAlias(''), false);
    assert.strictEqual(looksLikeTnsAlias('my alias'), false);
  }],
  ['plain aliases are accepted', () => {
    assert.strictEqual(looksLikeTnsAlias('ORCL'), true);
    assert.strictEqual(looksLikeTnsAlias('orcl.world'), true);
    assert.strictEqual(looksLikeTnsAlias('ORCL_1$'), true);
  }],
  ['empty content yields empty map', () => {
    assert.strictEqual(parseTnsnames('').size, 0);
    assert.strictEqual(parseTnsnames('   \n# x\n').size, 0);
  }],
  ['listTnsAliases preserva a grafia do arquivo', () => {
    const listed = listTnsAliases(SAMPLE);
    assert.ok(listed.includes('ORCL'), listed.join(','));
    assert.ok(listed.includes('DUPLICATE') || listed.includes('duplicate'), listed.join(','));
    assert.ok(!listed.includes('IFILE'), 'IFILE não é alias');
    // só entram nomes que o parser aceitou (nada de lixo de linha de continuation)
    for (const name of listed) assert.ok(parsed.has(name.toLowerCase()), `${name} listado mas não parseado`);
  }],
  ['resolveTnsAlias com nome vazio ou não-alias devolve undefined', () => {
    assert.strictEqual(resolveTnsAlias(SAMPLE, ''), undefined);
    assert.strictEqual(resolveTnsAlias(SAMPLE, '  '), undefined);
    assert.strictEqual(resolveTnsAlias(SAMPLE, '(DESCRIPTION=(X=1))'), undefined);
  }],
  ['TNS_ADMIN precedence: connection → env → undefined', () => {
    assert.strictEqual(resolveTnsAdminPath('/conn', '/env'), '/conn');
    assert.strictEqual(resolveTnsAdminPath('', '/env'), '/env');
    assert.strictEqual(resolveTnsAdminPath(null, undefined), undefined);
    assert.strictEqual(resolveTnsAdminPath('  ', '  '), undefined);
  }],
];

let passed = 0;
for (const [name, run] of cases) {
  try {
    run();
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}\n  ${err?.message ?? err}`);
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log(`${passed} passed`);
