#!/usr/bin/env node
/*
 * Poda as glues nativas do node-oracledb para a plataforma do build.
 *
 * O pacote npm traz addons para win32-x64, linux-x64, linux-arm64, darwin-x64 e
 * darwin-arm64. Levar todos aumenta o instalador sem necessidade. As glues
 * estrangeiras são MOVIDAS para .tmp/oracledb-glues (fora de node_modules e do
 * asar), preservando a possibilidade de restaurar e buildar outro alvo.
 *
 * Uso:
 *   node scripts/prune-oracledb-glues.mjs --platform linux-x64
 *   node scripts/prune-oracledb-glues.mjs --restore
 *   node scripts/prune-oracledb-glues.mjs --platform win32-x64 --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const releaseDir = path.join(repoRoot, 'node_modules', 'oracledb', 'build', 'Release');
const stashDir = path.join(repoRoot, '.tmp', 'oracledb-glues');

const PLATFORMS = new Set(['win32-x64', 'linux-x64']);

function parseArgs(argv) {
  let platform = `${process.platform}-${process.arch}`;
  let restore = false;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--restore') restore = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--platform') platform = argv[++i] ?? '';
    else if (arg.startsWith('--platform=')) platform = arg.slice('--platform='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('Uso: node scripts/prune-oracledb-glues.mjs [--platform win32-x64|linux-x64] [--restore] [--dry-run]');
      process.exit(0);
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }
  return { platform, restore, dryRun };
}

/* `--help` e `--restore` funcionam mesmo com node_modules incompleto, então a
   checagem do diretório acontece dentro de prune(). */

function listGlueFiles() {
  return fs.readdirSync(releaseDir).filter(name => /^oracledb-.*\.(node|node-buildinfo\.txt)$/.test(name));
}

function moveFile(name, fromDir, toDir) {
  const from = path.join(fromDir, name);
  const to = path.join(toDir, name);
  if (fs.existsSync(to)) fs.rmSync(to, { force: true });
  fs.renameSync(from, to);
}

function restore() {
  if (!fs.existsSync(stashDir)) {
    console.log('[glues] nada para restaurar.');
    return;
  }
  const names = fs.readdirSync(stashDir).filter(name => /^oracledb-.*\.(node|node-buildinfo\.txt)$/.test(name));
  for (const name of names) {
    const to = path.join(releaseDir, name);
    if (fs.existsSync(to)) {
      console.warn(`[glues] mantendo ${name} existente; removendo cópia guardada`);
      fs.rmSync(path.join(stashDir, name), { force: true });
    } else {
      moveFile(name, stashDir, releaseDir);
    }
  }
  fs.rmSync(stashDir, { recursive: true, force: true });
  console.log(`[glues] ${names.length} arquivo(s) restaurado(s).`);
}

function prune(platform, dryRun) {
  if (!PLATFORMS.has(platform)) {
    throw new Error(`Plataforma inválida: ${platform}. Suportadas: ${[...PLATFORMS].join(', ')}`);
  }
  const files = listGlueFiles();
  const targetGlues = files.filter(name => name.endsWith(`-${platform}.node`));
  if (!targetGlues.length) {
    throw new Error(
      `Glue do target ${platform} ausente em node_modules/oracledb/build/Release. ` +
      'Rode `npm install` ou `node scripts/prune-oracledb-glues.mjs --restore` antes do build.',
    );
  }

  const foreign = files.filter(name => {
    if (name.endsWith('-js-buildinfo.txt')) return false;
    return !name.includes(`-${platform}.node`) && !name.includes(`-${platform}.node-buildinfo.txt`);
  });
  if (!foreign.length) {
    console.log(`[glues] nenhuma glue estrangeira para ${platform}.`);
    return;
  }
  if (!dryRun) fs.mkdirSync(stashDir, { recursive: true });
  for (const name of foreign) {
    if (dryRun) {
      console.log(`[glues] removeria ${name}`);
    } else {
      moveFile(name, releaseDir, stashDir);
    }
  }
  console.log(
    `[glues] ${dryRun ? 'removeria' : 'removidos'} ${foreign.length} arquivo(s) de outras plataformas; ` +
    `mantida ${targetGlues.join(', ')}.`,
  );
}

try {
  const { platform, restore: doRestore, dryRun } = parseArgs(process.argv.slice(2));
  if (doRestore) restore();
  else prune(platform, dryRun);
} catch (err) {
  console.error(`[glues] ERRO: ${err?.message ?? err}`);
  process.exit(1);
}
