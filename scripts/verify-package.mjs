#!/usr/bin/env node
/*
 * Inspeciona um diretório desempacotado do electron-builder e confere:
 * - resources/instantclient presente, fora do app.asar, com arquivos/hashes do manifesto;
 * - EULA e THIRD_PARTY_NOTICES em resources/licenses;
 * - glue do oracledb da plataforma em app.asar.unpacked, sem glues estrangeiras.
 *
 * Uso:
 *   node scripts/verify-package.mjs
 *   node scripts/verify-package.mjs --dir release/linux-unpacked --platform linux-x64
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(scriptDir, 'instantclient-manifest.json'), 'utf8'));

function parseArgs(argv) {
  let dir = '';
  let platform = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir') dir = argv[++i] ?? '';
    else if (arg.startsWith('--dir=')) dir = arg.slice('--dir='.length);
    else if (arg === '--platform') platform = argv[++i] ?? '';
    else if (arg.startsWith('--platform=')) platform = arg.slice('--platform='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('Uso: node scripts/verify-package.mjs [--dir release/<target>-unpacked] [--platform win32-x64|linux-x64]');
      process.exit(0);
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }
  if (!dir) {
    const candidates = ['release/linux-unpacked', 'release/win-unpacked'].map(p => path.join(repoRoot, p));
    dir = candidates.find(p => fs.existsSync(path.join(p, 'resources'))) ?? candidates[0];
  }
  if (!platform) {
    platform = /win32/i.test(dir) ? 'win32-x64' : /linux/i.test(dir) ? 'linux-x64' : '';
  }
  return { dir: path.resolve(dir), platform };
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function dirSize(dir) {
  if (!dir || !fs.existsSync(dir)) return 0;
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  }
  return total;
}

/** Onde o cliente fica em cada pacote: Linux em `usr/lib` (o `AppRun` exporta
 *  esse caminho antes do loader rodar), Windows em `resources/instantclient`. */
function clientDir(resources, platform) {
  if (platform === 'linux-x64') {
    const usrLib = path.resolve(resources, '..', 'usr', 'lib');
    if (fs.existsSync(path.join(usrLib, 'libclntsh.so'))) return usrLib;
  }
  return path.join(resources, 'instantclient');
}

function checkInstantClient(resources, platform, errors) {
  const spec = manifest.platforms[platform];
  if (!spec) {
    errors.push(`plataforma sem manifesto: ${platform}`);
    return { dir: '', checked: 0 };
  }
  const dir = clientDir(resources, platform);
  if (!fs.existsSync(dir)) {
    errors.push(`${path.relative(path.resolve(resources, '..'), dir)} ausente`);
    return { dir, checked: 0 };
  }
  let checked = 0;
  for (const [name, expected] of Object.entries(spec.requiredFiles)) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) {
      errors.push(`${path.basename(dir)}/${name} ausente`);
      continue;
    }
    if (sha256(file) !== expected) {
      errors.push(`${path.basename(dir)}/${name} com SHA256 divergente`);
      continue;
    }
    checked++;
  }
  return { dir, checked };
}

function checkLicenses(resources, platform, clientDir, errors) {
  const eula = path.join(resources, 'licenses', 'ORACLE-INSTANT-CLIENT-EULA.txt');
  const notices = path.join(resources, 'licenses', 'THIRD_PARTY_NOTICES.md');
  if (!fs.existsSync(eula)) errors.push('resources/licenses/ORACLE-INSTANT-CLIENT-EULA.txt ausente');
  else if (fs.statSync(eula).size === 0) errors.push('resources/licenses/ORACLE-INSTANT-CLIENT-EULA.txt está vazio');
  if (!fs.existsSync(notices)) errors.push('resources/licenses/THIRD_PARTY_NOTICES.md ausente');

  /* O `BASIC_LICENSE` que a Oracle põe dentro do pacote acompanha as
     bibliotecas, seja em `resources/instantclient` (Windows) ou em `usr/lib`
     (Linux). O hash é por plataforma: Windows traz CRLF, Linux traz LF. */
  const basicLicense = path.join(clientDir, 'BASIC_LICENSE');
  const expected = manifest.license?.sha256?.[platform];
  if (!fs.existsSync(basicLicense)) {
    errors.push(`BASIC_LICENSE ausente em ${path.relative(path.resolve(resources, '..'), clientDir)}`);
  } else if (!expected) {
    errors.push(`manifesto sem license.sha256.${platform}; licença não verificável`);
  } else if (sha256(basicLicense) !== expected) {
    errors.push(
      `BASIC_LICENSE com SHA256 divergente do manifesto ` +
      `(esperado ${expected}, obtido ${sha256(basicLicense)})`,
    );
  }
}

function checkAsar(resources, platform, errors) {
  const asarPath = path.join(resources, 'app.asar');
  if (!fs.existsSync(asarPath)) {
    errors.push('resources/app.asar ausente');
    return;
  }
  let entries;
  try {
    const asar = require('@electron/asar');
    entries = asar.listPackage(asarPath);
  } catch (err) {
    errors.push(`não foi possível listar app.asar: ${err?.message ?? err}`);
    return;
  }
  const leaked = entries.filter(entry => /(^|[\\/])instantclient([\\/]|$)/.test(entry));
  if (leaked.length) errors.push(`app.asar contém instantclient: ${leaked.slice(0, 3).join(', ')}`);

  const unpacked = path.join(resources, 'app.asar.unpacked', 'node_modules', 'oracledb', 'build', 'Release');
  if (!fs.existsSync(unpacked)) {
    errors.push('glue do oracledb não está em app.asar.unpacked/node_modules/oracledb/build/Release');
    return;
  }
  const glues = fs.readdirSync(unpacked).filter(name => /^oracledb-.*\.(node|node-buildinfo\.txt)$/.test(name));
  const target = glues.filter(name => name.endsWith(`-${platform}.node`));
  if (!target.length) errors.push(`glue ${platform} ausente em app.asar.unpacked (encontradas: ${glues.filter(n => n.endsWith('.node')).join(', ') || 'nenhuma'})`);
  /* `.node` e os `.node-buildinfo.txt` do mesmo alvo: uma buildinfo estrangeira
     indica que a poda não rodou antes do empacotamento. */
  const expectedToken = platform === 'win32-x64' ? 'win32-x64' : 'linux-x64';
  const foreign = glues.filter(name => !name.includes(expectedToken));
  if (foreign.length) errors.push(`arquivos estrangeiros do oracledb no artefato: ${foreign.join(', ')}`);
}

function checkWindowsBranding(dir, errors) {
  const exe = path.join(dir, 'OctoBase.exe');
  if (!fs.existsSync(exe)) {
    errors.push('OctoBase.exe ausente para checar ícone/metadados');
    return { icons: 0, product: null };
  }
  try {
    const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');
    const source = Data.IconFile.from(fs.readFileSync(path.join(repoRoot, 'build', 'icon.ico')));
    const expected = source.icons
      .map(icon => `${icon.width || 256}x${icon.height || 256}`)
      .sort();
    const resources = NtExecutableResource.from(NtExecutable.from(fs.readFileSync(exe)));
    const actual = Resource.IconGroupEntry.fromEntries(resources.entries)
      .flatMap(group => group.icons.map(icon => `${icon.width || 256}x${icon.height || 256}`))
      .sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      errors.push(`ícone do exe divergente (esperado ${expected.join(',')}; obtido ${actual.join(',')})`);
    }

    const version = Resource.VersionInfo.fromEntries(resources.entries)[0];
    if (!version) {
      errors.push('exe sem VersionInfo');
      return { icons: actual.length, product: null };
    }
    const language = version.getAllLanguagesForStringValues()[0] ?? { lang: 1033, codepage: 1200 };
    const values = version.getStringValues(language);
    if (values.ProductName !== 'OctoBase') errors.push(`ProductName do exe: ${values.ProductName ?? 'ausente'}`);
    if (values.OriginalFilename !== 'OctoBase.exe') errors.push(`OriginalFilename do exe: ${values.OriginalFilename ?? 'ausente'}`);
    if (!String(values.FileVersion ?? '').startsWith('0.1.0')) errors.push(`FileVersion do exe: ${values.FileVersion ?? 'ausente'}`);
    return { icons: actual.length, product: values.ProductName ?? null };
  } catch (error) {
    errors.push(`não foi possível ler ícone/metadados do exe: ${error?.message ?? error}`);
    return { icons: 0, product: null };
  }
}

function main() {
  const { dir, platform } = parseArgs(process.argv.slice(2));
  if (!platform) {
    console.error('[package] ERRO: não foi possível inferir a plataforma; use --platform.');
    process.exit(1);
  }
  const resources = path.join(dir, 'resources');
  if (!fs.existsSync(resources)) {
    console.error(`[package] ERRO: ${resources} não encontrado. Rode o build antes.`);
    process.exit(1);
  }

  const errors = [];
  const client = checkInstantClient(resources, platform, errors);
  checkLicenses(resources, platform, client.dir, errors);
  checkAsar(resources, platform, errors);
  const winBranding =
    platform === 'win32-x64' ? checkWindowsBranding(dir, errors) : { icons: 0, product: null };

  const clientLabel = path.relative(path.resolve(dir), client.dir) || client.dir;
  console.log(`[package] ${platform}: ${dir}`);
  console.log(`[package] ${clientLabel}: ${client.checked} arquivos obrigatórios conferem com o manifesto`);
  if (platform === 'win32-x64') {
    console.log(`[package] ícone do exe: ${winBranding.icons} tamanhos conferem com build/icon.ico`);
    console.log(`[package] metadados do exe: ProductName=${winBranding.product ?? 'ausente'}`);
  }
  console.log(`[package] tamanho desempacotado: ${(dirSize(dir) / (1024 * 1024)).toFixed(1)} MB`);
  console.log(`[package] ${clientLabel}: ${(dirSize(client.dir) / (1024 * 1024)).toFixed(1)} MB`);

  if (errors.length) {
    for (const error of errors) console.error(`[package] ERRO: ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log('[package] ok: cliente fora do asar, glue correta e licenças presentes.');
}

try {
  main();
} catch (err) {
  console.error(`[package] ERRO: ${err?.message ?? err}`);
  process.exit(1);
}
