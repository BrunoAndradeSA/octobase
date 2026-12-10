/** Testes do Oracle Client thick (electron/oracleClient.ts e connectionOptions.ts) — PRD-003.
 *  Rodar via: npm run test:oracle-client (compila em .tmp/oracleclient). */
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  E_ORACLE_CLIENT_INIT,
  E_ORACLE_CLIENT_MISSING,
  E_ORACLE_CLIENT_NOT_THICK,
  findEarlierClientLibrary,
  initThickClient,
  resolveClientDir,
  planLinuxReexec,
  clientExpectedFiles,
} = require('../../.tmp/oracleclient/oracleClient.js');
const { driverConnectOptions } = require('../../.tmp/oracleclient/connectionOptions.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-oracleclient-'));

function makeClient(platform, dirName) {
  const dir = path.join(root, dirName);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of clientExpectedFiles(platform)) {
    fs.writeFileSync(path.join(dir, file), `fake ${file}`);
  }
  return dir;
}

function fakeDriver({ fail, leaveThin = false, alreadyThick = false } = {}) {
  return {
    thin: alreadyThick ? false : true,
    oracleClientVersionString: '19.28.0.0.0',
    calls: [],
    initOracleClient(options) {
      this.calls.push(options);
      if (fail) throw fail;
      if (!leaveThin) this.thin = false;
    },
  };
}

const linuxDir = makeClient('linux', 'linux-ok');
const winDir = makeClient('win32', 'win-ok');
const missingCoreDir = path.join(root, 'linux-missing');
fs.mkdirSync(missingCoreDir, { recursive: true });
fs.writeFileSync(path.join(missingCoreDir, 'libnnz19.so'), 'x');

const cases = [
  ['resolveClientDir: packaged no Linux usa usr/lib (o que o AppRun exporta)', () => {
    const got = resolveClientDir({
      isPackaged: true,
      resourcesPath: '/opt/OctoBase/resources',
      appPath: '/app',
      platform: 'linux',
      arch: 'x64',
      env: {},
      exists: dir => dir === '/opt/OctoBase/usr/lib',
    });
    assert.deepStrictEqual(got, {
      libDir: '/opt/OctoBase/usr/lib',
      source: 'packaged',
      platformKey: 'linux-x64',
    });
  }],
  ['resolveClientDir: packaged cai para resources/instantclient quando não há usr/lib', () => {
    const got = resolveClientDir({
      isPackaged: true,
      resourcesPath: '/opt/OctoBase/resources',
      appPath: '/app',
      platform: 'linux',
      arch: 'x64',
      env: {},
      exists: dir => dir === '/opt/OctoBase/resources/instantclient',
    });
    assert.strictEqual(got.libDir, '/opt/OctoBase/resources/instantclient');
    assert.strictEqual(got.source, 'packaged-fallback');
  }],
  ['resolveClientDir: packaged no Windows usa resources/instantclient', () => {
    const got = resolveClientDir({
      isPackaged: true,
      resourcesPath: 'C:\\app\\resources',
      appPath: 'C:\\app',
      platform: 'win32',
      arch: 'x64',
      env: {},
      exists: (dir, core) => dir === 'C:\\app\\resources\\instantclient' && core === 'oci.dll',
    });
    assert.deepStrictEqual(got, {
      libDir: path.join('C:\\app\\resources', 'instantclient'),
      source: 'packaged',
      platformKey: 'win32-x64',
    });
  }],
  ['resolveClientDir: packaged sem cliente reporta o caminho esperado', () => {
    const got = resolveClientDir({
      isPackaged: true,
      resourcesPath: '/opt/OctoBase/resources',
      appPath: '/app',
      platform: 'linux',
      arch: 'x64',
      env: {},
      exists: () => false,
    });
    assert.strictEqual(got.libDir, '/opt/OctoBase/usr/lib');
    assert.strictEqual(got.source, 'packaged');
  }],
  ['resolveClientDir: dev uses vendor/<platform>-<arch>', () => {
    const got = resolveClientDir({
      isPackaged: false,
      resourcesPath: '/unused',
      appPath: '/project',
      platform: 'linux',
      arch: 'x64',
      env: {},
    });
    assert.deepStrictEqual(got.libDir, path.join('/project', 'vendor', 'instantclient', 'linux-x64'));
    assert.strictEqual(got.source, 'vendor');
  }],
  ['resolveClientDir: OCTOBASE_CLIENT_LIB_DIR overrides packaged/dev', () => {
    const got = resolveClientDir({
      isPackaged: true,
      resourcesPath: '/resources',
      appPath: '/app',
      platform: 'win32',
      arch: 'x64',
      env: { OCTOBASE_CLIENT_LIB_DIR: '/custom/client' },
    });
    assert.strictEqual(got.libDir, path.resolve('/custom/client'));
    assert.strictEqual(got.source, 'override');
  }],
  ['resolveClientDir: legado QC_ORACLE_CLIENT_LIB_DIR continua aceito', () => {
    const got = resolveClientDir({
      isPackaged: true,
      resourcesPath: '/resources',
      appPath: '/app',
      platform: 'win32',
      arch: 'x64',
      env: { QC_ORACLE_CLIENT_LIB_DIR: '/old/client' },
    });
    assert.strictEqual(got.libDir, path.resolve('/old/client'));
    assert.strictEqual(got.source, 'override');
  }],
  ['resolveClientDir: legacy ORACLE_CLIENT_LIB_DIR is a fallback', () => {
    const got = resolveClientDir({
      isPackaged: false,
      resourcesPath: '/resources',
      appPath: '/app',
      platform: 'win32',
      arch: 'x64',
      env: { ORACLE_CLIENT_LIB_DIR: '/legacy/client' },
    });
    assert.strictEqual(got.source, 'legacy-override');
  }],
  ['init: thick success calls initOracleClient once with libDir/configDir', () => {
    const driver = fakeDriver();
    const result = initThickClient(driver, linuxDir, '/config', 'linux');
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.version, '19.28.0.0.0');
    assert.strictEqual(driver.calls.length, 1);
    assert.deepStrictEqual(driver.calls[0], { libDir: linuxDir, configDir: '/config' });
    assert.strictEqual(driver.thin, false);
  }],
  ['init: NJS-090 is success when the driver is already thick', () => {
    const driver = fakeDriver({ fail: new Error('NJS-090: Oracle Client library has already been initialized'), alreadyThick: true });
    const result = initThickClient(driver, linuxDir, undefined, 'linux');
    assert.strictEqual(result.ok, true);
  }],
  ['init: NJS-090 with thin still true is NOT_THICK', () => {
    const driver = fakeDriver({ fail: new Error('NJS-090: already been initialized') });
    const result = initThickClient(driver, linuxDir, undefined, 'linux');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, E_ORACLE_CLIENT_NOT_THICK);
  }],
  ['init: other driver error is E_ORACLE_CLIENT_INIT', () => {
    const driver = fakeDriver({ fail: new Error('DPI-1047: Cannot locate a 64-bit Oracle Client library') });
    const result = initThickClient(driver, linuxDir, undefined, 'linux');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, E_ORACLE_CLIENT_INIT);
    assert.ok(result.message.includes('DPI-1047'), result.message);
  }],
  ['init: driver staying thin is E_ORACLE_CLIENT_NOT_THICK', () => {
    const driver = fakeDriver({ leaveThin: true });
    const result = initThickClient(driver, linuxDir, undefined, 'linux');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, E_ORACLE_CLIENT_NOT_THICK);
  }],
  ['init: missing libDir fails before calling the driver', () => {
    const driver = fakeDriver();
    const result = initThickClient(driver, path.join(root, 'does-not-exist'), undefined, 'linux');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, E_ORACLE_CLIENT_MISSING);
    assert.strictEqual(driver.calls.length, 0);
  }],
  ['init: missing core file reports the missing file', () => {
    const driver = fakeDriver();
    const result = initThickClient(driver, missingCoreDir, undefined, 'linux');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, E_ORACLE_CLIENT_MISSING);
    assert.ok(result.missing.includes('libclntsh.so'), result.missing.join(','));
    assert.strictEqual(driver.calls.length, 0);
  }],
  ['init: Windows requires oci.dll', () => {
    const driver = fakeDriver();
    const ok = initThickClient(driver, winDir, undefined, 'win32');
    assert.strictEqual(ok.ok, true);
    const emptyWin = path.join(root, 'win-empty');
    fs.mkdirSync(emptyWin, { recursive: true });
    const bad = initThickClient(fakeDriver(), emptyWin, undefined, 'win32');
    assert.strictEqual(bad.code, E_ORACLE_CLIENT_MISSING);
    assert.ok(bad.missing.includes('oci.dll'));
  }],
  ['init: unsupported platform fails closed', () => {
    const result = initThickClient(fakeDriver(), linuxDir, undefined, 'darwin');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, E_ORACLE_CLIENT_MISSING);
    assert.ok(result.message.includes('plataforma não suportada'), result.message);
  }],
  ['driverConnectOptions: no configDir and no undefined privilege', () => {
    const options = driverConnectOptions({ connectString: '(DESCRIPTION=(x))', tnsAdmin: '/tns' }, 'scott', 'tiger');
    assert.deepStrictEqual(options, {
      user: 'scott',
      password: 'tiger',
      connectString: '(DESCRIPTION=(x))',
    });
    assert.strictEqual(Object.prototype.hasOwnProperty.call(options, 'configDir'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(options, 'privilege'), false);
  }],
  ['driverConnectOptions: privilege is forwarded when present', () => {
    const options = driverConnectOptions({ connectString: 'ORCL' }, 'sys', 'pw', 2);
    assert.strictEqual(options.privilege, 2);
  }],
  ['planLinuxReexec: só Linux re-executa', () => {
    const plan = planLinuxReexec({
      platform: 'win32',
      env: {},
      libDir: 'C:\\client',
      isPackaged: false,
      execPath: 'C:\\app\\OctoBase.exe',
      exists: () => true,
      hasClient: () => true,
    });
    assert.strictEqual(plan.reexec, false);
  }],
  ['planLinuxReexec: marcador impede loop', () => {
    const plan = planLinuxReexec({
      platform: 'linux',
      env: { OCTOBASE_CLIENT_REEXEC: '1' },
      libDir: '/client',
      isPackaged: false,
      execPath: '/app/electron',
      exists: () => true,
      hasClient: () => true,
    });
    assert.strictEqual(plan.reexec, false);
  }],
  ['planLinuxReexec: sem client no libDir não re-executa', () => {
    const plan = planLinuxReexec({
      platform: 'linux',
      env: {},
      libDir: '/vazio',
      isPackaged: false,
      execPath: '/app/electron',
      exists: () => true,
      hasClient: () => false,
    });
    assert.strictEqual(plan.reexec, false);
  }],
  ['planLinuxReexec: libDir precisa ser o PRIMEIRO item', () => {
    const plan = planLinuxReexec({
      platform: 'linux',
      env: { LD_LIBRARY_PATH: `/other:${'/client'}` },
      libDir: '/client',
      isPackaged: false,
      execPath: '/app/electron',
      exists: () => true,
      hasClient: () => true,
    });
    assert.strictEqual(plan.reexec, true);
    assert.strictEqual(plan.env?.LD_LIBRARY_PATH, '/client:/other');
  }],
  ['planLinuxReexec: já primeiro, dispensa re-exec', () => {
    const plan = planLinuxReexec({
      platform: 'linux',
      env: { LD_LIBRARY_PATH: '/client:/other' },
      libDir: '/client',
      isPackaged: false,
      execPath: '/app/electron',
      exists: () => true,
      hasClient: () => true,
    });
    assert.strictEqual(plan.reexec, false);
  }],
  ['planLinuxReexec: APPIMAGE só quando empacotado', () => {
    const base = {
      platform: 'linux',
      libDir: '/client',
      execPath: '/app/electron',
      exists: () => true,
      hasClient: () => true,
    };
    const dev = planLinuxReexec({ ...base, env: { APPIMAGE: '/other.tool.AppImage' }, isPackaged: false });
    assert.strictEqual(dev.reexec, true);
    assert.strictEqual(dev.execPath, '/app/electron');

    const packaged = planLinuxReexec({ ...base, env: { APPIMAGE: '/tmp/OctoBase-0.1.0-x64.AppImage' }, isPackaged: true });
    assert.strictEqual(packaged.execPath, '/tmp/OctoBase-0.1.0-x64.AppImage');

    // AppImage de terceiros empacotado (ex.: rodando de dentro de outro AppImage)
    // não vale: o nome não é do produto.
    const foreign = planLinuxReexec({ ...base, env: { APPIMAGE: '/other/tool.AppImage' }, isPackaged: true, productName: 'OctoBase' });
    assert.strictEqual(foreign.execPath, '/app/electron');
  }],
  ['planLinuxReexec: sem executável acessível não re-executa', () => {
    const plan = planLinuxReexec({
      platform: 'linux',
      env: {},
      libDir: '/client',
      isPackaged: false,
      execPath: '/app/sumiu',
      exists: () => false,
      hasClient: () => true,
    });
    assert.strictEqual(plan.reexec, false);
    assert.match(plan.reason ?? '', /execut/);
  }],
  ['findEarlierClientLibrary: detecta client à frente (AppImage reordena o caminho)', () => {
    const exists = file => file === '/other/libclntsh.so';
    const got = findEarlierClientLibrary('/client', 'linux', { LD_LIBRARY_PATH: '/other:/client' }, exists);
    assert.strictEqual(got, '/other/libclntsh.so');
  }],
  ['findEarlierClientLibrary: nada à frente quando o cliente é primeiro', () => {
    const exists = file => file === '/client/libclntsh.so';
    assert.strictEqual(findEarlierClientLibrary('/client', 'linux', { LD_LIBRARY_PATH: '/client:/usr/lib' }, exists), null);
  }],
  ['findEarlierClientLibrary: pasta sem libclntsh.so não é conflito', () => {
    assert.strictEqual(findEarlierClientLibrary('/client', 'linux', { LD_LIBRARY_PATH: '/usr/lib:/client' }, () => false), null);
  }],
  ['findEarlierClientLibrary: ausente do caminho conta tudo antes dele', () => {
    const got = findEarlierClientLibrary('/client', 'linux', { LD_LIBRARY_PATH: '/a:/b' }, file => file === '/b/libclntsh.so');
    assert.strictEqual(got, '/b/libclntsh.so');
  }],
  ['findEarlierClientLibrary: só faz sentido no Linux', () => {
    assert.strictEqual(findEarlierClientLibrary('C:\\client', 'win32', { LD_LIBRARY_PATH: '/x' }, () => true), null);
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
