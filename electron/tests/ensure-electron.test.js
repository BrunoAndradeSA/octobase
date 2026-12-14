/** Testes do guard de instalação do Electron (scripts/lib/electron-install.mjs).
 *
 *  O instalador oficial (extract-zip -> yauzl -> fd-slicer) trava no Node 26 e
 *  deixa `dist/` incompleto sem erro; o guard no `build:electron` detecta esse
 *  estado e reextrai o ZIP em cache. Estes testes cobrem o que decide o reparo
 *  (layout por plataforma, cache e estado da instalação) sem tocar no
 *  node_modules real.
 *  Rodar via: npm run test:ensure-electron. */
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const LIB = path.resolve(__dirname, '..', '..', 'scripts', 'lib', 'electron-install.mjs');

const temps = [];

function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const cases = [
  ['layout do binário segue o instalador do Electron', mod => {
    assert.strictEqual(mod.electronExecutablePath('linux'), 'electron');
    assert.strictEqual(mod.electronExecutablePath('win32'), 'electron.exe');
    assert.strictEqual(mod.electronExecutablePath('darwin'), 'Electron.app/Contents/MacOS/Electron');
    assert.strictEqual(mod.electronExecutablePath('freebsd'), 'electron');
    assert.strictEqual(mod.electronExecutablePath('aix'), null);
  }],
  ['nome do artefato em cache usa versão, plataforma e arch', mod => {
    assert.strictEqual(
      mod.electronZipName({ version: '33.4.11', platform: 'linux', arch: 'x64' }),
      'electron-v33.4.11-linux-x64.zip',
    );
    assert.strictEqual(
      mod.electronZipName({ version: '33.4.11', platform: 'win32', arch: 'arm64' }),
      'electron-v33.4.11-win32-arm64.zip',
    );
  }],
  ['cache padrão segue a plataforma e respeita electron_config_cache', mod => {
    assert.deepStrictEqual(
      mod.electronCacheRoots({ platform: 'linux', env: {}, home: '/home/u' }),
      ['/home/u/.cache/electron'],
    );
    assert.deepStrictEqual(
      mod.electronCacheRoots({ platform: 'linux', env: { XDG_CACHE_HOME: '/xdg' }, home: '/home/u' }),
      ['/xdg/electron'],
    );
    assert.deepStrictEqual(
      mod.electronCacheRoots({ platform: 'darwin', env: {}, home: '/Users/u' }),
      ['/Users/u/Library/Caches/electron'],
    );
    assert.deepStrictEqual(
      mod.electronCacheRoots({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Local' }, home: 'C:\\Users\\u' }),
      [path.join('C:\\Local', 'electron', 'Cache')],
    );
    assert.deepStrictEqual(
      mod.electronCacheRoots({ platform: 'linux', env: { electron_config_cache: '/custom' }, home: '/home/u' }),
      ['/custom'],
    );
  }],
  ['acha o ZIP no diretório de hash do @electron/get', mod => {
    const root = tempDir('octobase-ezc-');
    const nested = path.join(root, '4b092cc678b6ff8448c5ab35fabca1710dccc91cfbff065280601a184126b0fe');
    const zip = path.join(nested, 'electron-v33.4.11-linux-x64.zip');
    writeFile(zip, 'zip');
    assert.strictEqual(
      mod.findElectronZip({ version: '33.4.11', platform: 'linux', arch: 'x64', cacheRoots: [root] }),
      zip,
    );
    assert.strictEqual(
      mod.findElectronZip({ version: '33.4.12', platform: 'linux', arch: 'x64', cacheRoots: [root] }),
      null,
      'versão diferente não pode ser usada',
    );
    assert.strictEqual(
      mod.findElectronZip({ version: '33.4.11', platform: 'win32', arch: 'x64', cacheRoots: [root] }),
      null,
      'plataforma diferente não pode ser usada',
    );
  }],
  ['instalação vazia é incompleta (path.txt ausente)', mod => {
    const electronDir = tempDir('octobase-ezi-');
    const state = mod.electronInstallState({ electronDir, version: '33.4.11', platform: 'linux' });
    assert.strictEqual(state.ok, false);
    assert.match(state.reason, /path\.txt/);
  }],
  ['path.txt divergente e dist/version ausente são incompletos', mod => {
    const electronDir = tempDir('octobase-ezi-');
    writeFile(path.join(electronDir, 'path.txt'), 'electron.exe');
    let state = mod.electronInstallState({ electronDir, version: '33.4.11', platform: 'linux' });
    assert.strictEqual(state.ok, false);
    assert.match(state.reason, /path\.txt/);

    writeFile(path.join(electronDir, 'path.txt'), 'electron');
    state = mod.electronInstallState({ electronDir, version: '33.4.11', platform: 'linux' });
    assert.strictEqual(state.ok, false);
    assert.match(state.reason, /dist\/version/);
  }],
  ['versão divergente e binário ausente são incompletos', mod => {
    const electronDir = tempDir('octobase-ezi-');
    writeFile(path.join(electronDir, 'path.txt'), 'electron');
    writeFile(path.join(electronDir, 'dist', 'version'), 'v33.4.10');
    let state = mod.electronInstallState({ electronDir, version: '33.4.11', platform: 'linux' });
    assert.strictEqual(state.ok, false);
    assert.match(state.reason, /33\.4\.10/);

    writeFile(path.join(electronDir, 'dist', 'version'), 'v33.4.11');
    state = mod.electronInstallState({ electronDir, version: '33.4.11', platform: 'linux' });
    assert.strictEqual(state.ok, false);
    assert.match(state.reason, /binário/);
  }],
  ['instalação completa é aceita', mod => {
    const electronDir = tempDir('octobase-ezi-');
    writeFile(path.join(electronDir, 'path.txt'), 'electron');
    writeFile(path.join(electronDir, 'dist', 'version'), 'v33.4.11\n');
    writeFile(path.join(electronDir, 'dist', 'electron'), 'bin');
    const state = mod.electronInstallState({ electronDir, version: '33.4.11', platform: 'linux' });
    assert.strictEqual(state.ok, true, state.reason);
  }],
];

(async () => {
  try {
    const mod = await import(pathToFileURL(LIB).href);
    let failed = 0;
    for (const [name, fn] of cases) {
      try {
        fn(mod);
        console.log(`ok - ${name}`);
      } catch (err) {
        failed++;
        console.error(`FAIL - ${name}\n  ${err.message}`);
      }
    }
    assert.strictEqual(failed, 0, `${failed} teste(s) do guard do Electron falharam`);
    console.log(`${cases.length} passed`);
  } finally {
    for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
  }
})();
