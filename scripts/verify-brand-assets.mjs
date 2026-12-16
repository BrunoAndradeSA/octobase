#!/usr/bin/env node
/**
 * Verifica a identidade visual do OctoBase: SVGs mestres, ícones rasterizados,
 * favicon e integração do BrandMark no topbar.
 *
 * Rodar via: npm run test:brand
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];

function fail(message) {
  failures.push(message);
}

function read(relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) {
    fail(`ausente: ${relative}`);
    return '';
  }
  return fs.readFileSync(file, 'utf8');
}

function pngSize(relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) {
    fail(`ausente: ${relative}`);
    return null;
  }
  const buf = fs.readFileSync(file);
  const signature = '89504e470d0a1a0a';
  if (buf.subarray(0, 8).toString('hex') !== signature) {
    fail(`PNG inválido: ${relative}`);
    return null;
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function icoSizes(relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) {
    fail(`ausente: ${relative}`);
    return [];
  }
  const buf = fs.readFileSync(file);
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) {
    fail(`ICO inválido: ${relative}`);
    return [];
  }
  const count = buf.readUInt16LE(4);
  const sizes = [];
  for (let index = 0; index < count; index += 1) {
    const offset = 6 + index * 16;
    const width = buf[offset] === 0 ? 256 : buf[offset];
    const height = buf[offset + 1] === 0 ? 256 : buf[offset + 1];
    sizes.push(`${width}x${height}`);
  }
  return sizes;
}

for (const [relative, viewBox] of [
  ['assets/brand/octobase-mark.svg', '0 0 64 64'],
  ['assets/brand/octobase-appicon.svg', '0 0 1024 1024'],
  ['assets/brand/octobase-appicon-small.svg', '0 0 1024 1024'],
]) {
  const svg = read(relative);
  if (svg) {
    if (!svg.trimStart().startsWith('<svg')) fail(`não começa com <svg>: ${relative}`);
    if (!svg.includes(`viewBox="${viewBox}"`)) fail(`viewBox ${viewBox} ausente: ${relative}`);
  }
}

for (const relative of [
  'assets/brand/octobase-logo.svg',
  'assets/brand/octobase-logo-light.svg',
]) {
  const svg = read(relative);
  if (svg && !svg.includes('OctoBase')) fail(`wordmark OctoBase ausente em ${relative}`);
}

const icon = pngSize('build/icon.png');
if (icon && (icon.width !== 1024 || icon.height !== 1024)) {
  fail(`build/icon.png deve ser 1024x1024, veio ${icon.width}x${icon.height}`);
}

const touch = pngSize('public/apple-touch-icon.png');
if (touch && (touch.width !== 180 || touch.height !== 180)) {
  fail(`public/apple-touch-icon.png deve ser 180x180, veio ${touch.width}x${touch.height}`);
}

for (const size of [16, 32, 48, 256]) {
  const relative = `build/icons/${size}x${size}.png`;
  const dims = pngSize(relative);
  if (dims && (dims.width !== size || dims.height !== size)) {
    fail(`${relative} deveria ser ${size}x${size}, veio ${dims.width}x${dims.height}`);
  }
}

const ico = icoSizes('build/icon.ico');
if (ico.length && !['16x16', '32x32', '48x48', '256x256'].every(size => ico.includes(size))) {
  fail(`build/icon.ico sem os tamanhos mínimos (tem ${ico.join(', ')})`);
}

const html = read('index.html');
if (html && !html.includes('rel="icon"') ) fail('index.html sem <link rel="icon">');
if (html && !html.includes('/favicon.svg')) fail('index.html sem /favicon.svg');

const shell = read('src/app/AppView.tsx');
if (shell && !shell.includes('<BrandMark')) fail('src/app/AppView.tsx não usa <BrandMark>');

const brandMark = read('src/ui/BrandMark.tsx');
if (brandMark && !brandMark.includes('viewBox="0 0 64 64"')) {
  fail('BrandMark.tsx sem viewBox 0 0 64 64');
}

if (failures.length) {
  console.error('brand-assets: FALHOU');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('brand-assets: ok');
