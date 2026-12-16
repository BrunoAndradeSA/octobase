/** Testes do resolutor único de alvo de conexão (electron/connectionTarget.ts) — PRD-002.
 *  Também trava o invariante "open/test/debug/DDL usam o mesmo caminho": nenhuma
 *  chamada de driver pode montar alvo a partir de `connStore.targetOf` direto.
 *  Rodar via: npm run test:connection-target. */
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const path = require('node:path');
const { resolveTargetAlias, prepareConnectionTarget } = require('../../.tmp/conntarget/connectionTarget.js');

const TNS = `
ORCL =
  (DESCRIPTION =
    (ADDRESS = (PROTOCOL = TCP)(HOST = testdb)(PORT = 1521))
    (CONNECT_DATA = (SERVICE_NAME = orcl))
  )
`;

const repoRoot = path.resolve(__dirname, '..', '..');

const cases = [
  ['alias com pasta da conexão vira descriptor', () => {
    const got = resolveTargetAlias(
      { connectString: 'ORCL', tnsAdmin: '/conn/dir' },
      { env: {}, readTnsnames: () => TNS },
    );
    assert.ok(got.connectString.startsWith('(DESCRIPTION'), got.connectString);
  }],
  ['pasta da conexão tem precedência sobre TNS_ADMIN', () => {
    const seen = [];
    resolveTargetAlias(
      { connectString: 'ORCL', tnsAdmin: '/conn/dir' },
      {
        env: { TNS_ADMIN: '/env/dir' },
        readTnsnames: dir => { seen.push(dir); return TNS; },
      },
    );
    assert.deepStrictEqual(seen, [path.resolve('/conn/dir')]);
    assert.ok(!seen.includes(path.resolve('/env/dir')), 'TNS_ADMIN não pode ser lido quando a conexão tem pasta');
  }],
  ['sem pasta da conexão usa TNS_ADMIN', () => {
    const got = resolveTargetAlias(
      { connectString: 'ORCL' },
      { env: { TNS_ADMIN: '/env/dir' }, readTnsnames: dir => dir === path.resolve('/env/dir') ? TNS : null },
    );
    assert.ok(got.connectString.startsWith('(DESCRIPTION'), got.connectString);
  }],
  ['alias ausente mantém o valor original', () => {
    const got = resolveTargetAlias({ connectString: 'NAO_EXISTE' }, { env: {}, readTnsnames: () => TNS });
    assert.strictEqual(got.connectString, 'NAO_EXISTE');
  }],
  ['tnsnames ilegível mantém o valor original', () => {
    const got = resolveTargetAlias({ connectString: 'ORCL' }, { env: {}, readTnsnames: () => null });
    assert.strictEqual(got.connectString, 'ORCL');
  }],
  ['EZ Connect e descriptor passam intactos', () => {
    const ctx = { env: {}, readTnsnames: () => TNS };
    assert.strictEqual(resolveTargetAlias({ connectString: 'db:1521/orcl' }, ctx).connectString, 'db:1521/orcl');
    const descriptor = '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=h)(PORT=1521)))';
    assert.strictEqual(resolveTargetAlias({ connectString: descriptor }, ctx).connectString, descriptor);
  }],
  ['tnsAdmin é preservado no alvo (mas nunca vai ao driver)', () => {
    const got = prepareConnectionTarget({ connectString: 'ORCL', tnsAdmin: '/conn/dir' }, { env: {}, readTnsnames: () => null });
    assert.strictEqual(got.tnsAdmin, '/conn/dir');
  }],
  ['nenhum caminho monta alvo direto do store (open/test/debug/DDL)', () => {
    /* G1-main: os caminhos vivem em connectionRuntime, connectionsIpc e
     * compileIpc; a varredura cobre todo o processo principal. */
    const sources = [];
    const walk = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'tests') walk(full);
        } else if (entry.name.endsWith('.ts')) {
          sources.push({ file: path.relative(repoRoot, full), text: fs.readFileSync(full, 'utf8') });
        }
      }
    };
    walk(path.join(repoRoot, 'electron'));
    const offenders = sources.flatMap(({ file, text }) =>
      text
        .split(/\r?\n/)
        .map((line, i) => ({ file, line, n: i + 1 }))
        .filter(({ line }) => /driverConnectOptions\(\s*connStore\.targetOf\(/.test(line)
          || /connStore\.targetOf\([^)]*\)\s*,\s*[^)]*password/.test(line)),
    );
    assert.deepStrictEqual(offenders, [], `caminhos sem resolução de alias: ${JSON.stringify(offenders)}`);
    // Toda chamada de driver passa por prepareConnectionTarget ou pelo logon cru.
    const all = sources.map(source => source.text).join('\n');
    const calls = (all.match(/oracledb\.getConnection\(/g) ?? []).length;
    const resolved = (all.match(/(?<!function )prepareConnectionTarget\(/g) ?? []).length;
    assert.ok(calls >= 4, `esperava >= 4 getConnection, vi ${calls}`);
    assert.ok(resolved >= 4, `esperava >= 4 prepareConnectionTarget (open/test/debug/DDL), vi ${resolved}`);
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
