/** Testes da configuração global Oracle (electron/oracleConfig.ts) — PRD-002.
 *  Rodar via: npm run test:oracle-config (compila em .tmp/oracleconfig). */
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  resolveOracleConfigDir,
  ensureOracleConfigDir,
  oracleConfigFiles,
  prepareOracleConfigDir,
} = require('../../.tmp/oracleconfig/oracleConfig.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-oracleconfig-'));
const userData = path.join(root, 'userData');
fs.mkdirSync(userData, { recursive: true });

const cases = [
  ['TNS_ADMIN wins over userData', () => {
    const got = resolveOracleConfigDir({
      userDataPath: userData,
      env: { TNS_ADMIN: path.join(root, 'tns-admin') },
    });
    assert.strictEqual(got, path.resolve(root, 'tns-admin'));
  }],
  ['default is userData/oracle-config', () => {
    const got = resolveOracleConfigDir({ userDataPath: userData, env: {} });
    assert.strictEqual(got, path.join(userData, 'oracle-config'));
  }],
  ['blank TNS_ADMIN falls back to userData', () => {
    const got = resolveOracleConfigDir({ userDataPath: userData, env: { TNS_ADMIN: '   ' } });
    assert.strictEqual(got, path.join(userData, 'oracle-config'));
  }],
  ['missing userData without TNS_ADMIN throws', () => {
    assert.throws(() => resolveOracleConfigDir({ userDataPath: '', env: {} }), /userDataPath/);
  }],
  ['ensureOracleConfigDir creates the directory idempotently', () => {
    const dir = path.join(root, 'nested', 'oracle-config');
    assert.strictEqual(ensureOracleConfigDir(dir), dir);
    assert.strictEqual(ensureOracleConfigDir(dir), dir);
    assert.strictEqual(fs.existsSync(dir), true);
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'não deve criar arquivos default');
  }],
  ['ensureOracleConfigDir rejects empty path', () => {
    assert.throws(() => ensureOracleConfigDir(''), /vazio/);
  }],
  ['prepareOracleConfigDir cria a pasta default do app', () => {
    const userData = path.join(root, 'prep-userdata');
    const got = prepareOracleConfigDir({ userDataPath: userData, env: {} });
    assert.strictEqual(got.dir, path.join(userData, 'oracle-config'));
    assert.strictEqual(got.configDir, got.dir);
    assert.strictEqual(fs.existsSync(got.dir), true);
    assert.strictEqual(got.reason, undefined);
  }],
  ['prepareOracleConfigDir usa TNS_ADMIN existente sem criar nada', () => {
    const existing = path.join(root, 'tns-ja-existe');
    fs.mkdirSync(existing, { recursive: true });
    const got = prepareOracleConfigDir({ userDataPath: userData, env: { TNS_ADMIN: existing } });
    assert.strictEqual(got.dir, path.resolve(existing));
    assert.strictEqual(got.configDir, path.resolve(existing));
    assert.strictEqual(fs.existsSync(path.join(userData, 'oracle-config')), false, 'não deve criar a pasta default');
  }],
  ['prepareOracleConfigDir não cria TNS_ADMIN inexistente e devolve motivo', () => {
    const missing = path.join(root, 'tns-ausente');
    const got = prepareOracleConfigDir({ userDataPath: userData, env: { TNS_ADMIN: missing } });
    assert.strictEqual(got.configDir, undefined, 'configDir não pode apontar para pasta inexistente');
    assert.match(String(got.reason), /inexistente/);
    assert.strictEqual(fs.existsSync(missing), false, 'o app não cria a pasta do usuário');
  }],
  ['oracleConfigFiles reports expected files without creating them', () => {
    const dir = path.join(root, 'diag');
    ensureOracleConfigDir(dir);
    const before = oracleConfigFiles(dir);
    assert.deepStrictEqual(before.map(f => path.basename(f.path)), [
      'sqlnet.ora', 'tnsnames.ora', 'cwallet.sso', 'ewallet.pem',
    ]);
    assert.ok(before.every(f => f.present === false));
    fs.writeFileSync(path.join(dir, 'sqlnet.ora'), 'SQLNET.ENCRYPTION_CLIENT=REQUIRED\n');
    const after = oracleConfigFiles(dir);
    assert.strictEqual(after.find(f => f.path.endsWith('sqlnet.ora')).present, true);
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
fs.rmSync(root, { recursive: true, force: true });
if (!process.exitCode) console.log(`${passed} passed`);
