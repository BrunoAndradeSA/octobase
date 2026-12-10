/** Testes da leitura de dependências nativas (scripts/lib/native-deps.mjs) — PRD-004/005.
 *  Rodar via: npm run test:native-deps */
'use strict';
const assert = require('assert');
const {
  VCPP_RUNTIMES,
  classifyWindowsDependents,
  parseDumpbinDependents,
  parseLdd,
} = require('../../scripts/lib/native-deps.mjs');

const DUMPBIN_FIXTURE = `
Microsoft (R) COFF/PE Dumper Version 14.38.33133.0
Copyright (C) Microsoft Corporation.  All rights reserved.


Dump of file oci.dll

File Type: DLL

  Image has the following dependencies:

    KERNEL32.dll
    ADVAPI32.dll
    OLEAUT32.dll
    msvcrt.dll
    WS2_32.dll
    oci.dll
    oraociei19.dll
    VCRUNTIME140.dll
    VCRUNTIME140_1.dll
    MSVCP140.dll
    oramysql19.dll

  Summary
`;

const LDD_FIXTURE = `
	linux-vdso.so.1 (0x00007f00)
	libnnz19.so => /client/libnnz19.so (0x00007f01)
	libdl.so.2 => /usr/lib/libdl.so.2 (0x00007f02)
	libaio.so.1 => not found
	libclntshcore.so.19.1 => /client/libclntshcore.so.19.1 (0x00007f03)
	libc.so.6 => /usr/lib/libc.so.6 (0x00007f04)
	/lib64/ld-linux-x86-64.so.2 (0x00007f05)
`;

const cases = [
  ['dumpbin lista as DLLs e remove duplicatas', () => {
    const list = parseDumpbinDependents(DUMPBIN_FIXTURE);
    for (const expected of ['KERNEL32.dll', 'WS2_32.dll', 'VCRUNTIME140.dll', 'MSVCP140.dll', 'oraociei19.dll']) {
      assert.ok(list.includes(expected), `${expected} ausente de ${list.join(',')}`);
    }
    assert.strictEqual(new Set(list).size, list.length, 'duplicata');
    assert.deepStrictEqual(parseDumpbinDependents(''), []);
  }],
  ['dumpbin ignora linhas que não são DLL', () => {
    assert.deepStrictEqual(parseDumpbinDependents('  File Type: DLL\n  Summary\n'), []);
  }],
  ['ldd separa resolvidas de ausentes', () => {
    const got = parseLdd(LDD_FIXTURE);
    assert.ok(got.missing.includes('libaio.so.1'), JSON.stringify(got.missing));
    assert.ok(got.found.includes('libnnz19.so'), JSON.stringify(got.found));
    assert.ok(got.found.includes('libc.so.6'), JSON.stringify(got.found));
    assert.ok(got.found.includes('ld-linux-x86-64.so.2'), `loader não parseado: ${got.found.join(',')}`);
    assert.ok(got.paths.includes('/usr/lib/libc.so.6'), JSON.stringify(got.paths));
  }],
  ['ldd sem saída não inventa nada', () => {
    assert.deepStrictEqual(parseLdd(''), { found: [], missing: [], paths: [] });
  }],
  ['dependências do Windows são resolvidas pela allowlist do SO', () => {
    const got = classifyWindowsDependents({
      dependents: ['KERNEL32.dll', 'ADVAPI32.dll', 'WS2_32.dll', 'msvcrt.dll', 'OLEAUT32.dll'],
      clientFiles: [],
      systemFiles: [],
    });
    assert.deepStrictEqual(got.missing, []);
    assert.deepStrictEqual(got.vcppMissing, []);
    assert.strictEqual(got.resolved.length, 5);
  }],
  ['DLL do próprio pacote conta como resolvida', () => {
    const got = classifyWindowsDependents({
      dependents: ['oci.dll', 'oraociei19.dll', 'orasql19.dll'],
      clientFiles: ['oci.dll', 'oraociei19.dll', 'orasql19.dll'],
      systemFiles: [],
    });
    assert.deepStrictEqual(got.missing, []);
    assert.ok(got.resolved.includes('orasql19.dll'));
    assert.ok(got.resolved.includes('oraociei19.dll'));
    assert.ok(!got.resolved.includes('oci.dll'), 'oci.dll é o arquivo dumpado, não uma dependência');
  }],
  ['VC++ ausente vira mensagem própria, não dependência genérica', () => {
    const got = classifyWindowsDependents({
      dependents: ['KERNEL32.dll', ...VCPP_RUNTIMES],
      clientFiles: [],
      systemFiles: [],
    });
    assert.deepStrictEqual(got.missing, []);
    assert.deepStrictEqual(got.vcppMissing.sort(), [...VCPP_RUNTIMES].sort());
  }],
  ['VC++ presente em System32 é resolvido', () => {
    const got = classifyWindowsDependents({
      dependents: ['VCRUNTIME140.dll'],
      clientFiles: [],
      systemFiles: ['vcruntime140.dll'],
    });
    assert.deepStrictEqual(got.vcppMissing, []);
    assert.deepStrictEqual(got.missing, []);
  }],
  ['dependência inesperada é reportada como ausente', () => {
    const got = classifyWindowsDependents({
      dependents: ['libcef.dll'],
      clientFiles: [],
      systemFiles: [],
    });
    assert.deepStrictEqual(got.missing, ['libcef.dll']);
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
