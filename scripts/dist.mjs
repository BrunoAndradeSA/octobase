#!/usr/bin/env node
/*
 * Build de artefato com restauração garantida das glues do oracledb.
 *
 * `dist:win`/`dist:linux` usam este orquestrador porque as glues de outras
 * plataformas são movidas para `.tmp/oracledb-glues` antes do electron-builder;
 * se o build falhar (Wine ausente, `fpm` quebrado, erro de código), um script
 * npm `postdist` não roda e o `node_modules` ficaria sem a glue da plataforma
 * do dev. Aqui a restauração acontece em `finally`.
 *
 * Uso: node scripts/dist.mjs --platform win32-x64 [--dir-only] [--dry-run]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const TARGETS = {
  'win32-x64': { label: 'Windows x64', builder: ['--win', '--x64'], unpacked: 'win-unpacked' },
  'linux-x64': { label: 'Linux x64', builder: ['--linux', '--x64'], unpacked: 'linux-unpacked' },
};

let dryRun = false;

function parseArgs(argv) {
  let platform = `${process.platform}-${process.arch}`;
  let dirOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--platform') platform = argv[++i] ?? '';
    else if (arg.startsWith('--platform=')) platform = arg.slice('--platform='.length);
    else if (arg === '--dir-only') dirOnly = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Uso: node scripts/dist.mjs --platform win32-x64|linux-x64 [--dir-only] [--dry-run]');
      process.exit(0);
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }
  return { platform, dirOnly };
}

/** Roda um comando no repositório; retorna o exit code (1 quando não iniciou). */
function run(args, label) {
  console.log(`[dist] ${label ?? args.join(' ')}`);
  if (dryRun) return 0;
  const result = spawnSync(args[0], args.slice(1), { cwd: repoRoot, stdio: 'inherit' });
  if (result.error) {
    console.error(`[dist] não foi possível executar ${args[0]}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

const npmRun = (...script) => run([npm, 'run', ...script]);

function fail(message, code = 1) {
  console.error(`[dist] ERRO: ${message}`);
  process.exitCode = process.exitCode || code;
  return false;
}

const { platform, dirOnly } = parseArgs(process.argv.slice(2));
const target = TARGETS[platform];
if (!target) {
  console.error(`[dist] plataforma inválida: ${platform}. Suportadas: ${Object.keys(TARGETS).join(', ')}`);
  process.exit(1);
}

console.log(`[dist] alvo: ${target.label}`);
let gluesPruned = false;

try {
  /* 1. vendor íntegro conforme o manifesto, antes de mexer em node_modules. */
  if (npmRun('verify:instantclient', '--', '--platform', platform) !== 0) {
    fail(`instantclient inválido para ${platform}; rode npm run vendor:instantclient`);
    /* Nada foi mexido ainda: sai sem tocar nas glues. */
    process.exit(process.exitCode ?? 1);
  }

  /* 2. glues estrangeiras fora do pacote (restaura primeiro para o caso de
        um build anterior ter deixado o diretório podado). */
  if (npmRun('glues:restore') !== 0) fail('falha ao restaurar glues antes do build');
  if (npmRun(`glues:${platform}`) !== 0) fail('falha ao podar glues');
  gluesPruned = true;

  /* 3. renderer + main. */
  if (npmRun('build') !== 0) fail('npm run build falhou');

  /* 4. electron-builder. */
  const builderArgs = [
    npm,
    'exec',
    '--',
    'electron-builder',
    ...target.builder,
    ...(dirOnly ? ['--dir'] : []),
    '--publish',
    'never',
  ];
  if (run(builderArgs, `electron-builder ${target.builder.join(' ')}${dirOnly ? ' --dir' : ''} --publish never`) !== 0) {
    fail('electron-builder falhou (instalador não gerado neste host?)');
  }

  /* 5. inspeção do artefato desempacotado. */
  const unpacked = path.join(repoRoot, 'release', target.unpacked);
  if (fs.existsSync(path.join(unpacked, 'resources'))) {
    npmRun('verify:package', '--', '--dir', unpacked, '--platform', platform);
  } else {
    console.warn(`[dist] ${path.relative(repoRoot, unpacked)} ausente; verify:package pulado`);
  }
} finally {
  if (gluesPruned) {
    console.log('[dist] restaurando glues do oracledb');
    npmRun('glues:restore');
  }
}

process.exit(process.exitCode ?? 0);
