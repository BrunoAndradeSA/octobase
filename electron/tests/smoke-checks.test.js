/** Testes das checagens puras do smoke thick (scripts/lib/smoke-checks.mjs) — PRD-005.
 *  Cobrem exatamente as regras que o PRD exige e que não podem depender de banco:
 *  NLS_LANG não definido, charset observado, 11g sem banner, NNE esperado.
 *  Rodar via: npm run test:smoke-checks */
'use strict';
const assert = require('assert');
const {
  checkCharset,
  checkNlsLang,
  checkNne,
  checkTnsResolution,
  checkVersionBanner,
  finalize,
} = require('../../scripts/lib/smoke-checks.mjs');

const rows = (...pairs) => pairs.map(([parameter, value]) => ({ PARAMETER: parameter, VALUE: value }));

const cases = [
  ['NLS_LANG definido é falha', () => {
    assert.match(String(checkNlsLang({ NLS_LANG: 'AMERICAN_AMERICA.WE8MSWIN1252' }).failure), /NLS_LANG está definido/);
  }],
  ['NLS_LANG ausente passa', () => {
    const got = checkNlsLang({});
    assert.strictEqual(got.set, false);
    assert.strictEqual(got.failure, null);
  }],
  ['NLS_LANG em branco não conta como definido', () => {
    assert.strictEqual(checkNlsLang({ NLS_LANG: '  ' }).set, false);
  }],
  ['charset lido de NLS_SESSION_PARAMETERS quando banco não responde', () => {
    const got = checkCharset({
      sessionRows: rows(['NLS_CHARACTERSET', 'AL32UTF8']),
      databaseRows: [],
      unicodeRoundTrip: true,
    });
    assert.strictEqual(got.observedCharset, 'AL32UTF8');
    assert.deepStrictEqual(got.failures, []);
  }],
  ['charset lido de NLS_DATABASE_PARAMETERS tem prioridade', () => {
    const got = checkCharset({
      sessionRows: rows(['NLS_LANGUAGE', 'AMERICAN']),
      databaseRows: rows(['NLS_CHARACTERSET', 'WE8MSWIN1252'], ['NLS_NCHAR_CHARACTERSET', 'AL16UTF16']),
      unicodeRoundTrip: true,
    });
    assert.strictEqual(got.observedCharset, 'WE8MSWIN1252');
  }],
  ['expectativa AL32UTF8 sem nenhum charset observado falha', () => {
    const got = checkCharset({ sessionRows: [], databaseRows: [], unicodeRoundTrip: true, expectAl32Utf8: true });
    assert.ok(got.failures.some(f => /nenhum NLS_CHARACTERSET foi observado/.test(f)), JSON.stringify(got.failures));
  }],
  ['expectativa AL32UTF8 aceita AL16UTF16 como charset nacional', () => {
    const got = checkCharset({
      sessionRows: [],
      databaseRows: rows(['NLS_CHARACTERSET', 'AL32UTF8'], ['NLS_NCHAR_CHARACTERSET', 'AL16UTF16']),
      unicodeRoundTrip: true,
      expectAl32Utf8: true,
    });
    assert.deepStrictEqual(got.failures, []);
  }],
  ['expectativa AL32UTF8 rejeita charset nacional inesperado', () => {
    const got = checkCharset({
      sessionRows: [],
      databaseRows: rows(['NLS_CHARACTERSET', 'AL32UTF8'], ['NLS_NCHAR_CHARACTERSET', 'WE8ISO8859P1']),
      unicodeRoundTrip: true,
      expectAl32Utf8: true,
    });
    assert.ok(got.failures.some(f => /NLS_NCHAR_CHARACTERSET inesperado/.test(f)), JSON.stringify(got.failures));
  }],
  ['expectativa AL32UTF8 com banco outro charset falha', () => {
    const got = checkCharset({
      sessionRows: [],
      databaseRows: rows(['NLS_CHARACTERSET', 'WE8MSWIN1252']),
      unicodeRoundTrip: true,
      expectAl32Utf8: true,
    });
    assert.ok(got.failures.some(f => /não AL32UTF8/.test(f)), JSON.stringify(got.failures));
  }],
  ['round-trip Unicode é sempre evidência obrigatória', () => {
    const got = checkCharset({
      sessionRows: rows(['NLS_CHARACTERSET', 'AL32UTF8']),
      databaseRows: [],
      unicodeRoundTrip: false,
    });
    assert.ok(got.failures.some(f => /AL32UTF8/.test(f)), JSON.stringify(got.failures));
  }],
  ['11g sem banner disponível falha (não é pulado)', () => {
    const got = checkVersionBanner({ banner: null, bannerError: 'ORA-00942', expect11g: true });
    assert.ok(got.failures.length === 1, JSON.stringify(got.failures));
    assert.match(got.failures[0], /v\$version não pôde ser lido/);
  }],
  ['11g com banner de outra versão falha', () => {
    const got = checkVersionBanner({ banner: 'Oracle Database 21c Enterprise Edition', expect11g: true });
    assert.strictEqual(got.matches, false);
    assert.match(got.failures[0], /não é Oracle Database 11/);
  }],
  ['11g com banner 11.2 passa', () => {
    const got = checkVersionBanner({ banner: 'Oracle Database 11g Enterprise Edition Release 11.2.0.4.0', expect11g: true });
    assert.deepStrictEqual(got.failures, []);
    assert.strictEqual(got.matches, true);
  }],
  ['sem expectativa, banner indisponível não falha', () => {
    const got = checkVersionBanner({ banner: null, bannerError: 'ORA-00942' });
    assert.deepStrictEqual(got.failures, []);
  }],
  ['NNE esperado exige encryption e integrity', () => {
    const ok = checkNne({
      banners: ['Encryption service for Linux-amd64:192bit AES, enabled', 'Checksuming service for Linux-amd64: SHA256, required'],
      expectNne: true,
    });
    assert.strictEqual(ok.encryption, true);
    assert.strictEqual(ok.integrity, true);
    assert.deepStrictEqual(ok.failures, []);

    const bad = checkNne({ banners: ['Oracle Net not supported'], expectNne: true });
    assert.strictEqual(bad.encryption, false);
    assert.ok(bad.failures.length >= 1);
  }],
  ['NNE com erro de vista falha quando esperado', () => {
    const got = checkNne({ banners: [], error: 'ORA-00942: tabela ou view não existe', expectNne: true });
    assert.match(got.failures[0], /v\$session_connect_info falhou/);
  }],
  ['alias TNS esperado mas não resolvido falha', () => {
    assert.deepStrictEqual(checkTnsResolution({ tnsAdmin: '/d', alias: 'ORCL', descriptor: undefined, expectAlias: true }).failures,
      ['alias ORCL não resolveu para descriptor em /d']);
    assert.deepStrictEqual(checkTnsResolution({ tnsAdmin: '', alias: 'ORCL', descriptor: '(DESC)', expectAlias: true }).failures[0],
      'QC_SMOKE_EXPECT_TNS=1 mas QC_SMOKE_TNS_ADMIN não foi definido');
    assert.deepStrictEqual(checkTnsResolution({ tnsAdmin: '/d', alias: 'ORCL', descriptor: '(DESC)', expectAlias: true }).failures, []);
  }],
  ['finalize exige thin false', () => {
    assert.strictEqual(finalize({ thin: false, assertions: [] }).ok, true);
    assert.strictEqual(finalize({ thin: true, assertions: [] }).ok, false);
    assert.ok(finalize({ thin: false, assertions: ['x'] }).failures.includes('x'));
  }],
  ['finalize em modo skipped mantém ok', () => {
    const got = finalize({ thin: false, assertions: [], skipped: 'sem banco' });
    assert.strictEqual(got.ok, true);
    assert.deepStrictEqual(got.failures, []);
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
