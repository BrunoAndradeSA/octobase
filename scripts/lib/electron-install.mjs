/* Estado e reparo da instalação local do Electron.
 *
 * O instalador oficial (`electron/install.js`) usa extract-zip -> yauzl ->
 * fd-slicer; no Node 26 o ReadStream do fd-slicer entra em deadlock com a
 * máquina de flow do Readable: a extração para em ~400 KiB, o processo sai com
 * código 0 e `dist/` fica incompleto, sem `path.txt`. O `electron` então falha
 * com "Electron failed to install correctly", que sugere apagar node_modules.
 *
 * Aqui ficam só as decisões (layout por plataforma, cache do @electron/get e
 * estado da instalação) para serem testadas sem tocar no node_modules real. A
 * extração usa `unzipper` (JS puro), que não depende do fd-slicer. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

/* Mesmo mapeamento de `electron/install.js`. */
export function electronExecutablePath(platform) {
  switch (platform) {
    case 'mas':
    case 'darwin':
      return 'Electron.app/Contents/MacOS/Electron';
    case 'freebsd':
    case 'openbsd':
    case 'linux':
      return 'electron';
    case 'win32':
      return 'electron.exe';
    default:
      return null;
  }
}

export function electronZipName({ version, platform, arch = process.arch }) {
  return `electron-v${version}-${platform}-${arch}.zip`;
}

/* Raízes usadas pelo @electron/get/instalador do Electron; a env
 * `electron_config_cache` tem precedência, como em `install.js`. */
export function electronCacheRoots({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const roots = [];
  /* Como no install.js, a env substitui a raiz padrão em vez de somar. */
  if (env.electron_config_cache) return [env.electron_config_cache];
  if (platform === 'linux' || platform === 'freebsd' || platform === 'openbsd') {
    roots.push(env.XDG_CACHE_HOME ? path.join(env.XDG_CACHE_HOME, 'electron') : path.join(home, '.cache', 'electron'));
  } else if (platform === 'darwin' || platform === 'mas') {
    roots.push(path.join(home, 'Library', 'Caches', 'electron'));
  } else if (platform === 'win32') {
    roots.push(path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'electron', 'Cache'));
  }
  return [...new Set(roots)];
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/* O @electron/get guarda o artefato em um diretório cujo nome é o hash da URL. */
export function findElectronZip({ version, platform, arch, cacheRoots }) {
  const name = electronZipName({ version, platform, arch });
  const found = [];
  for (const root of cacheRoots) {
    const direct = path.join(root, name);
    if (isFile(direct)) found.push(direct);
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const nested = path.join(root, entry.name, name);
      if (isFile(nested)) found.push(nested);
    }
  }
  /* Mais de um cache (ex.: ZIP antigo em outra raiz): usa o mais recente. */
  found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs || a.localeCompare(b));
  return found[0] || null;
}

export function electronInstallState({ electronDir, version, platform }) {
  const expectedPath = electronExecutablePath(platform);
  const distDir = path.join(electronDir, 'dist');
  const pathFile = path.join(electronDir, 'path.txt');
  const base = { expectedPath, distDir, pathFile, reason: null };

  if (!expectedPath) {
    return { ...base, ok: false, reason: `o Electron não publica build para ${platform}` };
  }

  let recordedPath = null;
  try {
    recordedPath = fs.readFileSync(pathFile, 'utf8').trim();
  } catch {
    return { ...base, ok: false, reason: 'path.txt ausente' };
  }
  if (recordedPath !== expectedPath) {
    return { ...base, ok: false, reason: `path.txt aponta para "${recordedPath}", esperado "${expectedPath}"` };
  }

  let distVersion = null;
  try {
    distVersion = fs.readFileSync(path.join(distDir, 'version'), 'utf8').trim();
  } catch {
    return { ...base, ok: false, reason: 'dist/version ausente' };
  }
  if (distVersion.replace(/^v/, '') !== version) {
    return { ...base, ok: false, reason: `dist/version "${distVersion}" diferente de ${version}` };
  }

  if (!isFile(path.join(distDir, expectedPath))) {
    return { ...base, ok: false, reason: `binário ausente: dist/${expectedPath}` };
  }

  return { ...base, ok: true };
}

function loadUnzipper() {
  const require = createRequire(import.meta.url);
  try {
    return require('unzipper');
  } catch {
    throw new Error('unzipper não encontrado; rode `npm install` antes de reparar o Electron');
  }
}

/* Extrai para um diretório de staging; preserva o bit de execução gravado no
 * ZIP (o unzipper.extract não aplica modo). O chamador troca o dist ao final. */
export async function extractElectronZip({ zipPath, distDir }) {
  const unzipper = loadUnzipper();
  const directory = await unzipper.Open.file(zipPath);
  const root = path.resolve(distDir);
  await fs.promises.mkdir(root, { recursive: true });

  for (const file of directory.files) {
    const dest = path.resolve(root, file.path);
    if (dest !== root && !dest.startsWith(root + path.sep)) {
      throw new Error(`entrada fora do destino: ${file.path}`);
    }
    const type = (file.externalFileAttributes >>> 16) & 0o170000;
    if (type === 0o120000) {
      throw new Error(`symlink não suportado no ZIP: ${file.path}`);
    }
    if (file.type === 'Directory' || file.path.endsWith('/')) {
      await fs.promises.mkdir(dest, { recursive: true });
      continue;
    }
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await pipeline(file.stream(), createWriteStream(dest));
    const mode = (file.externalFileAttributes >>> 16) & 0o777;
    if (mode && process.platform !== 'win32') {
      await fs.promises.chmod(dest, mode);
    }
  }
  return directory.files.length;
}
