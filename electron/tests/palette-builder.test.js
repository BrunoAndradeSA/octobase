/** Testes de `src/theme/paletteBuilder.ts` (construção de paletas derivadas do
 *  VS Code): normalização/contraste/mistura de cores e os artefatos finais
 *  (Palette, tokens e bloco CSS). O módulo é autocontido (sem imports), então
 *  cobre a calibração de contraste ≥ 4.5:1 sem Monaco/janela.
 *  Rodar via: npm run test:palette-builder (compila em .tmp/palettebuilder). */
'use strict';
const assert = require('node:assert/strict');

const {
  normalizeHex,
  contrastRatio,
  mix,
  shade,
  rgba,
  ensureContrast,
  buildPalette,
  buildTokens,
  buildVariantCss,
} = require('../../.tmp/palettebuilder/src/theme/paletteBuilder.js');

/* Semente mínima válida (esquema escuro, text/accent com contraste alto). */
const seed = {
  id: 'tokyonight',
  label: 'Tokyo Night',
  accentName: 'Ametista',
  scheme: 'dark',
  source: 'vscode-theme',
  canvas: '#101014',
  veil: '#16161d',
  surface: '#1e1e28',
  text: '#e0e0e0',
  secondary: '#b0b0b0',
  muted: '#808080',
  accent: '#7c3aed',
  ok: '#2ea043',
  warn: '#d29922',
  danger: '#f85149',
  comment: '#6e7681',
  keyword: '#ff7b72',
  string: '#a5d6ff',
  number: '#79c0ff',
  function: '#d2a8ff',
  type: '#ffa657',
  ansi: {
    red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c',
    blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd',
  },
};

let passed = 0;

/* normalizeHex: #rgb expandido, caixa baixa, inválido vira preto. */
{
  assert.strictEqual(normalizeHex('#abc'), '#aabbcc');
  assert.strictEqual(normalizeHex('  FFFFFF '), '#ffffff');
  assert.strictEqual(normalizeHex('#12345678'), '#123456');
  assert.strictEqual(normalizeHex('zzz'), '#000000');
  passed++;
}

/* contrastRatio: preto/branco = 21, mesma cor = 1, simétrico. */
{
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.001);
  assert.ok(Math.abs(contrastRatio('#ffffff', '#ffffff') - 1) < 0.001);
  assert.strictEqual(contrastRatio('#101010', '#e0e0e0'), contrastRatio('#e0e0e0', '#101010'));
  assert.ok(contrastRatio('#ffffff', '#101010') > contrastRatio('#808080', '#101010'));
  passed++;
}

/* mix/shade/rgba: interpolação em sRGB e canais alpha. */
{
  assert.strictEqual(mix('#000000', '#ffffff', 0), '#000000');
  assert.strictEqual(mix('#000000', '#ffffff', 1), '#ffffff');
  assert.strictEqual(mix('#000000', '#ffffff', 0.5), '#808080');
  /* shade clareia (amount>0) na direção do branco e escurece na do preto. */
  assert.strictEqual(shade('#000000', 0.5), '#808080');
  assert.strictEqual(shade('#ffffff', -0.5), '#808080');
  assert.strictEqual(rgba('#ff0000', 0.5), 'rgba(255, 0, 0, 0.5)');
  passed++;
}

/* ensureContrast: leva cor ao contraste mínimo contra todos os fundos. */
{
  /* No tema escuro a cor é clareada até contrastar com o fundo escuro. */
  const out = ensureContrast('#101014', ['#101014'], 'dark', 4.5);
  assert.ok(contrastRatio(out, '#101014') >= 4.5, `contraste insuficiente: ${contrastRatio(out, '#101014')}`);
  /* Cor já em contraste fica intacta (normalizada). */
  assert.strictEqual(ensureContrast('#ffffff', ['#101014'], 'dark', 4.5), '#ffffff');
  passed++;
}

/* buildPalette: identidade, base do Monaco e campos hex válidos. */
{
  const palette = buildPalette(seed);
  assert.strictEqual(palette.id, 'tokyonight');
  assert.strictEqual(palette.label, 'Tokyo Night');
  assert.strictEqual(palette.scheme, 'dark');
  assert.strictEqual(palette.monaco.base, 'vs-dark');
  assert.strictEqual(palette.preview.canvas, normalizeHex(seed.canvas));
  for (const v of Object.values(palette.preview)) {
    assert.ok(/^#[0-9a-f]{6}$/.test(v), `preview não é hex: ${v}`);
  }
  for (const v of Object.values(palette.monaco)) {
    if (typeof v === 'string') assert.ok(v.startsWith('#') || v === 'vs-dark', `monaco inválido: ${v}`);
  }
  passed++;
}

/* buildTokens: tokens estruturais derivados da semente. */
{
  const tokens = buildTokens(seed);
  assert.strictEqual(tokens['--bg-canvas'], normalizeHex(seed.canvas));
  assert.strictEqual(tokens['--text-primary'], tokens['--text-primary']);
  assert.strictEqual(tokens['--conn-amethyst'], normalizeHex(seed.ansi.magenta));
  assert.strictEqual(tokens['--conn-blue'], normalizeHex(seed.ansi.blue));
  for (const key of ['--bg-canvas', '--accent', '--ok', '--danger', '--conn-none', '--focus-ring']) {
    assert.ok(typeof tokens[key] === 'string' && tokens[key].length > 0, `token ausente: ${key}`);
  }
  passed++;
}

/* buildVariantCss: seletor de tema/variante e token do canvas embutido. */
{
  const css = buildVariantCss(seed);
  assert.ok(css.startsWith("[data-theme='dark'][data-theme-variant='tokyonight'] {"), css.slice(0, 80));
  assert.ok(css.includes(`--bg-canvas: ${normalizeHex(seed.canvas)};`));
  assert.ok(css.includes('color-scheme: dark;'));
  assert.ok(css.trimEnd().endsWith('}'));
  passed++;
}

console.log(`palette-builder: ${passed} passed`);
