#!/usr/bin/env node
/*
 * Verifica a instalação local do Oracle Instant Client contra o manifesto.
 *
 * - relê scripts/instantclient-manifest.json (fonte de verdade);
 * - confere presença e SHA256 dos arquivos obrigatórios;
 * - confere o SHA256 dos ZIPs em cache, quando existirem;
 * - Linux: exige libclntsh.so (link simbólico ou cópia) e roda ldd;
 * - Windows: roda dumpbin /dependents quando disponível.
 *
 * Qualquer divergência retorna exit code != 0.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyWindowsDependents, parseDumpbinDependents, parseLdd } from './lib/native-deps.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const manifestPath = path.join(scriptDir, 'instantclient-manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const vendorRoot = path.join(repoRoot, manifest.vendorDir ?? 'vendor/instantclient');
const cacheDir = path.join(vendorRoot, '.cache');
function parseArgs(argv) {
  let platform = 'all';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--platform') platform = argv[++i] ?? '';
    else if (arg.startsWith('--platform=')) platform = arg.slice('--platform='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('Uso: node scripts/verify-instantclient.mjs [--platform all|win32-x64|linux-x64]');
      process.exit(0);
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }
  const known = Object.keys(manifest.platforms);
  const platforms = platform === 'all' ? known : [platform];
  for (const p of platforms) {
    if (!manifest.platforms[p]) throw new Error(`Plataforma inválida: ${p}. Suportadas: ${known.join(', ')}`);
  }
  return platforms;
}

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Arquivos em System32 (e nas pastas do PATH) para a checagem do Windows. */
function windowsSystemFiles() {
  const dirs = new Set();
  const systemRoot = String(process.env.SystemRoot ?? process.env.windir ?? '').trim();
  if (systemRoot) {
    dirs.add(path.join(systemRoot, 'System32'));
    dirs.add(path.join(systemRoot, 'SysWOW64'));
  }
  for (const entry of String(process.env.PATH ?? '').split(path.delimiter)) {
    if (entry.trim()) dirs.add(entry.trim());
  }
  const files = [];
  for (const dir of dirs) {
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (/\.dll$/i.test(entry)) files.push(entry);
      }
    } catch {
      /* pasta inacessível: a allowlist do sistema ainda cobre as DLLs do OS */
    }
  }
  return files;
}

function verifyPlatform(platform) {
  const spec = manifest.platforms[platform];
  const dir = path.join(repoRoot, spec.extractDir ?? path.join('vendor', 'instantclient', platform));
  const errors = [];
  const notes = [];

  if (!fs.existsSync(dir)) {
    return [`diretório ausente: ${path.relative(repoRoot, dir)}`];
  }

  let verified = 0;
  for (const [name, expected] of Object.entries(spec.requiredFiles)) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) {
      errors.push(`arquivo obrigatório ausente: ${name}`);
      continue;
    }
    let actual;
    try {
      actual = sha256File(file);
    } catch (err) {
      errors.push(`não foi possível ler ${name}: ${err?.message ?? err}`);
      continue;
    }
    if (actual !== expected) {
      errors.push(`SHA256 divergente em ${name}: esperado ${expected}, obtido ${actual}`);
      continue;
    }
    verified++;
  }

  /* LICENSE: o `BASIC_LICENSE` do pacote tem o hash da plataforma no manifesto
     (Windows traz CRLF, Linux traz LF); o texto no repositório tem o docSha256.
     Presença sozinha não prova que a licença distribuída é a oficial. */
  const licenseExpected = manifest.license?.sha256?.[platform];
  const shippedLicense = path.join(dir, 'BASIC_LICENSE');
  if (licenseExpected) {
    if (!fs.existsSync(shippedLicense)) {
      errors.push(`BASIC_LICENSE ausente em ${platform}`);
    } else {
      const actual = sha256File(shippedLicense);
      if (actual !== licenseExpected) {
        errors.push(`BASIC_LICENSE de ${platform} com SHA256 divergente: esperado ${licenseExpected}, obtido ${actual}`);
      } else {
        notes.push('BASIC_LICENSE confere com o manifesto');
      }
    }
  } else {
    errors.push(`manifesto sem license.sha256.${platform}; licença não verificável`);
  }

  const docEula = path.join(repoRoot, manifest.license?.file ?? '');
  if (manifest.license?.docSha256) {
    if (!fs.existsSync(docEula)) {
      errors.push(`texto de licença do repositório ausente: ${manifest.license.file}`);
    } else if (sha256File(docEula) !== manifest.license.docSha256) {
      errors.push(
        `${manifest.license.file} divergente do manifesto: ` +
        `esperado ${manifest.license.docSha256}, obtido ${sha256File(docEula)}`,
      );
    } else {
      notes.push(`licença do repositório confere (${manifest.license.file})`);
    }
  }

  const cachedZip = path.join(cacheDir, spec.zipName);
  if (fs.existsSync(cachedZip)) {
    const actual = sha256File(cachedZip);
    if (actual !== spec.sha256) {
      errors.push(`SHA256 divergente no ZIP em cache ${spec.zipName}: esperado ${spec.sha256}, obtido ${actual}`);
    } else {
      notes.push(`ZIP em cache verificado (${spec.zipName})`);
    }
  } else {
    notes.push('ZIP em cache ausente; árvore extraída verificada por arquivo');
  }

  if (platform === 'linux-x64') {
    const cln = path.join(dir, 'libclntsh.so');
    if (!fs.existsSync(cln)) {
      errors.push('libclntsh.so ausente (nome sem versão exigido pelo node-oracledb)');
    } else if (fs.lstatSync(cln).isSymbolicLink()) {
      notes.push(`libclntsh.so -> ${fs.readlinkSync(cln)}`);
    }
    const ldd = spawnSync('ldd', [cln], {
      encoding: 'utf8',
      env: { ...process.env, LD_LIBRARY_PATH: dir },
    });
    if (ldd.error?.code === 'ENOENT') {
      notes.push('ldd indisponível; dependências dinâmicas não verificadas');
    } else if (ldd.status !== 0) {
      errors.push(`ldd falhou: ${(ldd.stderr || ldd.stdout || '').trim()}`);
    } else {
      const { missing, found } = parseLdd(ldd.stdout);
      if (missing.length) {
        const libaio = missing.filter(name => /^libaio\.so/i.test(name));
        if (libaio.length) {
          errors.push(
            `ldd: ${libaio.join(', ')} não encontrada — instale libaio1 (Debian/Ubuntu <24.04) ou ` +
            'libaio1t64 (Ubuntu 24.04+); o .deb já declara a dependência',
          );
        }
        errors.push(`ldd: dependências não encontradas:\n    ${missing.join('\n    ')}`);
      } else {
        notes.push(`ldd: ${found.length} dependências resolvidas`);
      }
    }
  }

  if (platform === 'win32-x64') {
    const oci = path.join(dir, 'oci.dll');
    if (!fs.existsSync(oci)) {
      errors.push('oci.dll ausente; dependências nativas não verificáveis');
    } else {
      const dumpbin = spawnSync('dumpbin', ['/dependents', oci], { encoding: 'utf8' });
      if (dumpbin.error?.code === 'ENOENT') {
        /* Ferramenta do Visual Studio indisponível no host: não é falha do
           pacote, mas a checagem fica explicitamente não executada. */
        notes.push('dumpbin indisponível neste host; dependências da oci.dll NÃO verificadas (rodar em Windows com VS)');
      } else if (dumpbin.status !== 0) {
        errors.push(
          `dumpbin /dependents falhou em oci.dll (status ${dumpbin.status}): ` +
          `${(dumpbin.stderr || dumpbin.stdout || '').trim().slice(0, 400)}`,
        );
      } else {
        const dependents = parseDumpbinDependents(dumpbin.stdout);
        if (!dependents.length) {
          errors.push('dumpbin não listou nenhuma dependência de oci.dll (saída inesperada)');
        } else {
          const clientFiles = fs.readdirSync(dir);
          const systemFiles = windowsSystemFiles();
          const classified = classifyWindowsDependents({ dependents, clientFiles, systemFiles });
          notes.push(`dumpbin: ${dependents.length} dependências; ${classified.resolved.length} resolvidas`);
          if (classified.missing.length) {
            errors.push(`dependências da oci.dll não encontradas: ${classified.missing.join(', ')}`);
          }
          if (classified.vcppMissing.length) {
            errors.push(
              `runtime VC++ ausente (${classified.vcppMissing.join(', ')}): instale o ` +
              'Visual C++ 2015–2022 Redistributable x64 ou declare-o no instalador',
            );
          }
        }
      }
    }
  }

  if (errors.length) return errors;
  console.log(`[verify] ${platform}: ok (${verified} arquivos obrigatórios, versão ${manifest.version})`);
  for (const note of notes) console.log(`[verify] ${platform}: ${note}`);
  return [];
}

function main() {
  const platforms = parseArgs(process.argv.slice(2));
  console.log(`[verify] Oracle Instant Client Basic ${manifest.version} (${manifest.architecture})`);
  const errors = [];
  for (const platform of platforms) errors.push(...verifyPlatform(platform));
  if (errors.length) {
    for (const error of errors) console.error(`[verify] ERRO: ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log('[verify] todos os arquivos obrigatórios conferem com o manifesto.');
}

try {
  main();
} catch (err) {
  console.error(`[verify] ERRO: ${err?.message ?? err}`);
  process.exit(1);
}
