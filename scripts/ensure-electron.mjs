#!/usr/bin/env node
/* Guard da instalação local do Electron, chamado no início de build:electron.
 *
 * O postinstall do electron@33 usa extract-zip -> yauzl -> fd-slicer; no Node
 * 26 o fd-slicer entra em deadlock e a extração para no meio, com exit 0. O
 * `dist/` fica incompleto, sem `path.txt`, e o próximo `electron ...` falha com
 * "Electron failed to install correctly" — mensagem que manda apagar
 * node_modules, mas o problema volta no próximo install.
 *
 * O guard detecta esse estado e reextrai o ZIP já validado em cache pelo
 * @electron/get, usando o unzipper (não usa fd-slicer). Sem cache, falha com o
 * comando de download e a variável OCTOBASE_ELECTRON_ZIP para reparo manual.
 * Instalação íntegra é no-op: nenhuma rede e nenhum I/O além dos checks. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  electronCacheRoots,
  electronInstallState,
  electronZipName,
  extractElectronZip,
  findElectronZip,
} from './lib/electron-install.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = `Uso: node scripts/ensure-electron.mjs [--help]

Verifica a instalação local do Electron. Se \`node_modules/electron/dist\` estiver
incompleto (postinstall interrompido), reextrai o ZIP em cache e regrava
\`path.txt\`. Variáveis:
  electron_config_cache  raiz do cache do @electron/get
  OCTOBASE_ELECTRON_ZIP  ZIP explícito para o reparo manual
`;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}

function electronPackageDir() {
  const require = createRequire(import.meta.url);
  try {
    return path.dirname(require.resolve('electron/package.json'));
  } catch {
    return path.join(repoRoot, 'node_modules', 'electron');
  }
}

const electronDir = electronPackageDir();
const packageJson = JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8'));
const version = packageJson.version;
const platform = process.platform;
const arch = process.env.npm_config_arch || process.arch;
const zipName = electronZipName({ version, platform, arch });

let state = electronInstallState({ electronDir, version, platform });
if (state.ok) process.exit(0);

const explicitZip = process.env.OCTOBASE_ELECTRON_ZIP;
const zipPath = explicitZip ? path.resolve(explicitZip) : findElectronZip({
  version,
  platform,
  arch,
  cacheRoots: electronCacheRoots(),
});

if (!zipPath || !fs.existsSync(zipPath)) {
  console.error(`[electron] instalação incompleta: ${state.reason}`);
  console.error(`[electron] versão ${version} (${platform}-${arch}) não tem ZIP em cache.`);
  console.error(`[electron] baixe https://github.com/electron/electron/releases/download/v${version}/${zipName}`);
  console.error(`[electron] e rode: OCTOBASE_ELECTRON_ZIP=/caminho/${zipName} node scripts/ensure-electron.mjs`);
  process.exit(1);
}

console.log(`[electron] dist incompleto (${state.reason}); reextraindo ${path.basename(zipPath)}`);
const staging = `${state.distDir}.tmp-${process.pid}`;
fs.rmSync(staging, { recursive: true, force: true });
try {
  await extractElectronZip({ zipPath, distDir: staging });
  fs.rmSync(state.distDir, { recursive: true, force: true });
  fs.renameSync(staging, state.distDir);
} catch (err) {
  fs.rmSync(staging, { recursive: true, force: true });
  console.error(`[electron] falha ao extrair ${zipPath}: ${err.message}`);
  process.exit(1);
}

try {
  fs.writeFileSync(state.pathFile, state.expectedPath);
} catch (err) {
  console.error(`[electron] não foi possível gravar path.txt: ${err.message}`);
  process.exit(1);
}

state = electronInstallState({ electronDir, version, platform });
if (!state.ok) {
  console.error(`[electron] extração terminou, mas a instalação continua inválida: ${state.reason}`);
  process.exit(1);
}
console.log(`[electron] ${version} pronto em node_modules/electron/dist`);
