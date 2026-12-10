#!/usr/bin/env node
/*
 * Baixa, verifica e extrai o Oracle Instant Client Basic do manifesto.
 *
 * Fonte de verdade: scripts/instantclient-manifest.json (versão, URL, SHA256,
 * arquivos obrigatórios). O script falha fechado: hash divergente, ZIP
 * corrompido ou arquivo obrigatório ausente interrompem o build antes de
 * substituir a instalação existente.
 *
 * Uso:
 *   node scripts/fetch-instantclient.mjs
 *   node scripts/fetch-instantclient.mjs --platform linux-x64
 *   INSTANTCLIENT_ZIP_LINUX_X64=/caminho/instantclient.zip node scripts/fetch-instantclient.mjs --platform linux-x64
 *   node scripts/fetch-instantclient.mjs --force
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const manifestPath = path.join(scriptDir, 'instantclient-manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const vendorRoot = path.join(repoRoot, manifest.vendorDir ?? 'vendor/instantclient');
const cacheDir = path.join(vendorRoot, '.cache');
const tmpRoot = path.join(vendorRoot, '.tmp');

const PLATFORM_ENV = {
  'win32-x64': 'INSTANTCLIENT_ZIP_WIN32_X64',
  'linux-x64': 'INSTANTCLIENT_ZIP_LINUX_X64',
};

function parseArgs(argv) {
  let platform = 'all';
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') force = true;
    else if (arg === '--platform') platform = argv[++i] ?? '';
    else if (arg.startsWith('--platform=')) platform = arg.slice('--platform='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('Uso: node scripts/fetch-instantclient.mjs [--platform all|win32-x64|linux-x64] [--force]');
      process.exit(0);
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }
  const known = Object.keys(manifest.platforms);
  const platforms = platform === 'all' ? known : [platform];
  for (const p of platforms) {
    if (!manifest.platforms[p]) {
      throw new Error(`Plataforma inválida: ${p}. Suportadas: ${known.join(', ')}`);
    }
  }
  return { platforms, force };
}

function sha256FileSync(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function sha256File(file) {
  return await new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function download(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      try { fs.rmSync(part, { force: true }); } catch { /* best effort */ }
    };

    const request = (current, redirects = 0) => {
      const mod = current.startsWith('https:') ? https : http;
      const req = mod.get(
        current,
        { headers: { 'User-Agent': 'octobase-build/instantclient-fetch' } },
        res => {
          const status = res.statusCode ?? 0;
          if ([301, 302, 303, 307, 308].includes(status)) {
            res.resume();
            if (redirects >= 5) {
              reject(new Error(`Muitos redirecionamentos ao baixar ${url}`));
              return;
            }
            const next = new URL(res.headers.location ?? '', current).toString();
            request(next, redirects + 1);
            return;
          }
          if (status !== 200) {
            res.resume();
            reject(new Error(`Download falhou (${status} ${res.statusMessage ?? ''}): ${url}`));
            return;
          }
          const out = fs.createWriteStream(part);
          res.pipe(out);
          res.on('error', err => { cleanup(); reject(err); });
          out.on('error', err => { cleanup(); reject(err); });
          out.on('finish', () => {
            out.close(err => {
              if (err) {
                cleanup();
                reject(err);
                return;
              }
              try {
                fs.renameSync(part, dest);
                resolve();
              } catch (renameError) {
                cleanup();
                reject(renameError);
              }
            });
          });
        },
      );
      req.on('error', err => { cleanup(); reject(err); });
      req.setTimeout(180000, () => req.destroy(new Error(`Timeout ao baixar ${url}`)));
    };

    request(url);
  });
}

async function fetchZip(spec, platform, force) {
  const envName = PLATFORM_ENV[platform];
  const override = envName ? String(process.env[envName] ?? '').trim() : '';
  if (override) {
    const file = path.resolve(override);
    if (!fs.existsSync(file)) {
      throw new Error(`${envName} aponta para um arquivo inexistente: ${file}`);
    }
    console.log(`[instantclient] ${platform}: usando ZIP offline de ${envName}`);
    return file;
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const cached = path.join(cacheDir, spec.zipName);
  if (fs.existsSync(cached) && !force) {
    const hash = await sha256File(cached);
    if (hash === spec.sha256) {
      console.log(`[instantclient] ${platform}: ZIP em cache (${spec.zipName})`);
      return cached;
    }
    console.warn(`[instantclient] ${platform}: ZIP em cache com hash divergente; baixando novamente`);
    fs.rmSync(cached, { force: true });
  }

  console.log(`[instantclient] ${platform}: baixando ${spec.url}`);
  await download(spec.url, cached);
  const bytes = fs.statSync(cached).size;
  console.log(`[instantclient] ${platform}: ${bytes} bytes baixados`);
  return cached;
}

function extractZip(zip, dest) {
  fs.mkdirSync(dest, { recursive: true });
  /* Cada tentativa recebe `cwd: dest`: `jar xf` não aceita `-C` e extrairia no
     diretório atual (poluiria o repositório e violaria o "nenhum binário fora
     de vendor/instantclient"). */
  const spawnOptions = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: dest };
  const attempts = process.platform === 'win32'
    ? [
        ['tar', ['-xf', zip, '-C', dest]],
        // Aspas simples viram duas aspas simples: caminho com apóstrofo não quebra o comando.
        ['powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${psq(zip)}' -DestinationPath '${psq(dest)}' -Force`]],
        ['7z', ['x', '-y', `-o${dest}`, zip]],
      ]
    : [
        ['unzip', ['-q', '-o', zip, '-d', dest]],
        ['bsdtar', ['-xf', zip, '-C', dest]],
        ['7z', ['x', '-y', `-o${dest}`, zip]],
        ['jar', ['xf', zip]],
      ];

  const errors = [];
  for (const [cmd, args] of attempts) {
    const result = spawnSync(cmd, args, spawnOptions);
    if (result.error?.code === 'ENOENT') continue;
    if (result.status === 0) return cmd;
    errors.push(`${cmd}: ${(result.stderr || result.stdout || '').trim().slice(0, 300)}`);
  }
  throw new Error(
    `Não foi possível extrair ${path.basename(zip)}. Instale unzip (Linux) ou use um Windows com tar.\n${errors.join('\n')}`,
  );
}

/** Escapa uma string para dentro de 'aspas simples' do PowerShell. */
function psq(value) {
  return String(value).replace(/'/g, "''");
}

function findExtractedRoot(dir, spec) {
  const direct = path.join(dir, spec.topLevelDir);
  if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) return direct;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory());
  if (entries.length === 1) return path.join(dir, entries[0].name);
  throw new Error(`Estrutura inesperada no ZIP: ${entries.map(e => e.name).join(', ') || 'vazio'}`);
}

function verifyTree(dir, spec, platform) {
  const missing = [];
  const mismatched = [];
  for (const [name, expected] of Object.entries(spec.requiredFiles)) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) {
      missing.push(name);
      continue;
    }
    const actual = sha256FileSync(file);
    if (actual !== expected) mismatched.push(name);
  }
  /* A licença distribuída no pacote também é obrigatória (FR-6) e o hash é por
     plataforma: Windows traz CRLF, Linux traz LF. */
  const licenseExpected = manifest.license?.sha256?.[platform];
  if (licenseExpected) {
    const license = path.join(dir, 'BASIC_LICENSE');
    if (!fs.existsSync(license)) missing.push('BASIC_LICENSE');
    else if (sha256FileSync(license) !== licenseExpected) mismatched.push('BASIC_LICENSE');
  }
  return { missing, mismatched };
}

function installTree(source, target) {
  const backup = `${target}.old-${process.pid}-${Date.now()}`;
  const hadTarget = fs.existsSync(target);
  if (hadTarget) fs.renameSync(target, backup);
  try {
    fs.renameSync(source, target);
  } catch (err) {
    if (hadTarget && fs.existsSync(backup)) fs.renameSync(backup, target);
    throw err;
  }
  if (hadTarget) fs.rmSync(backup, { recursive: true, force: true });
}

async function installPlatform(platform, force) {
  const spec = manifest.platforms[platform];
  const target = path.join(repoRoot, spec.extractDir ?? path.join('vendor', 'instantclient', platform));

  if (!force && fs.existsSync(target)) {
    const check = verifyTree(target, spec, platform);
    if (!check.missing.length && !check.mismatched.length) {
      console.log(`[instantclient] ${platform}: já instalado e verificado em ${path.relative(repoRoot, target)}`);
      return;
    }
    console.warn(`[instantclient] ${platform}: instalação existente inválida; reinstalando`);
  }

  const zip = await fetchZip(spec, platform, force);
  console.log(`[instantclient] ${platform}: verificando SHA256 do ZIP`);
  const zipHash = await sha256File(zip);
  if (zipHash !== spec.sha256) {
    throw new Error(
      `SHA256 divergente para ${path.basename(zip)}.\n  esperado: ${spec.sha256}\n  obtido:   ${zipHash}\n` +
      'Atualize o manifesto somente após validar a origem oficial da Oracle.',
    );
  }
  const size = fs.statSync(zip).size;
  if (size !== spec.size) {
    throw new Error(`Tamanho divergente para ${path.basename(zip)}: esperado ${spec.size}, obtido ${size}.`);
  }

  const tmp = path.join(tmpRoot, `${platform}-${process.pid}-${Date.now()}`);
  try {
    fs.mkdirSync(tmp, { recursive: true });
    const tool = extractZip(zip, tmp);
    console.log(`[instantclient] ${platform}: extraído com ${tool}`);
    const root = findExtractedRoot(tmp, spec);
    const check = verifyTree(root, spec, platform);
    if (check.missing.length || check.mismatched.length) {
      const parts = [];
      if (check.missing.length) parts.push(`ausentes: ${check.missing.join(', ')}`);
      if (check.mismatched.length) parts.push(`hash divergente: ${check.mismatched.join(', ')}`);
      throw new Error(`Pacote incompleto para ${platform}: ${parts.join('; ')}`);
    }
    fs.mkdirSync(vendorRoot, { recursive: true });
    installTree(root, target);
    const required = Object.keys(spec.requiredFiles).length;
    console.log(`[instantclient] ${platform}: instalado em ${path.relative(repoRoot, target)} (${required} arquivos obrigatórios verificados)`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * FR-7: se houver `.gitignore`, o diretório de binários precisa estar ignorado.
 * Sem git no projeto, apenas informa.
 */
function checkBinariesIgnored() {
  const gitignorePath = path.join(repoRoot, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    console.log('[instantclient] sem .gitignore; garanta que vendor/instantclient não seja versionado');
    return;
  }
  const content = fs.readFileSync(gitignorePath, 'utf8');
  const patterns = content.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const vendorRel = path.relative(repoRoot, vendorRoot).split(path.sep).join('/');
  const covered = patterns.some(pattern => {
    const clean = pattern.replace(/\/+$/, '');
    return clean === vendorRel || clean === `${vendorRel}/*` || vendorRel.startsWith(`${clean}/`);
  });
  if (!covered) {
    throw new Error(`.gitignore não ignora ${vendorRel}/ — binários da Oracle não podem ser versionados`);
  }
  console.log(`[instantclient] .gitignore cobre ${vendorRel}/`);
}

async function main() {
  const { platforms, force } = parseArgs(process.argv.slice(2));
  console.log(`[instantclient] Oracle Instant Client Basic ${manifest.version} (${manifest.architecture})`);
  checkBinariesIgnored();
  for (const platform of platforms) {
    await installPlatform(platform, force);
  }
  console.log('[instantclient] concluído.');
}

main().catch(err => {
  console.error(`[instantclient] ERRO: ${err?.message ?? err}`);
  process.exit(1);
});
