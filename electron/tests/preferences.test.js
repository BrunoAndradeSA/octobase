/** Testes do modelo de preferências (src/preferences/preferences.ts) e do
 *  catálogo de paletas (src/theme/palettes.ts).
 *  Rodar via: npm run test:preferences */
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const path = require('node:path');

const prefs = require('../../.tmp/prefs/src/preferences/preferences.js');
const palettes = require('../../.tmp/prefs/src/theme/palettes.js');
const monacoTheme = require('../../.tmp/prefs/src/theme/monacoTheme.js');

const PALETTE_CSS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'src', 'styles', 'palette-variants.css'),
  'utf8',
);
const TOKENS_CSS =
  fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'styles', 'tokens.css'), 'utf8') +
  '\n' +
  PALETTE_CSS;
const { renderAllVariantCss } = require('../../.tmp/prefs/src/theme/vscodePalettes.js');

/** Custom properties declaradas no bloco CSS exato (sem casar variantes). */
function cssBlock(selector) {
  const start = TOKENS_CSS.indexOf(`${selector} {`);
  assert.ok(start >= 0, `tokens.css sem bloco ${selector}`);
  const bodyStart = TOKENS_CSS.indexOf('{', start) + 1;
  const bodyEnd = TOKENS_CSS.indexOf('}', bodyStart);
  const vars = {};
  for (const match of TOKENS_CSS.slice(bodyStart, bodyEnd).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

function rgb(hex) {
  const value = hex.trim().replace('#', '');
  assert.match(value, /^[0-9a-f]{6}$/i, `cor não-hex no teste de contraste: ${hex}`);
  const n = parseInt(value, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(color) {
  const [r, g, b] = color.map(channel => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const la = luminance(rgb(a));
  const lb = luminance(rgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Cor CSS (hex ou rgba) → canais + alfa. */
function parseColor(value) {
  const text = value.trim();
  if (text.startsWith('#')) {
    const value = text.slice(1);
    const [r, g, b] = [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16));
    const a = value.length >= 8 ? parseInt(value.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const match = text.match(/^rgba?\(([^)]+)\)$/i);
  assert.ok(match, `cor não suportada: ${value}`);
  const parts = match[1].split(',').map(Number);
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}

function composite(fg, bg) {
  const f = parseColor(fg);
  const b = typeof bg === 'string' ? parseColor(bg) : bg;
  return {
    r: f.r * f.a + b.r * (1 - f.a),
    g: f.g * f.a + b.g * (1 - f.a),
    b: f.b * f.a + b.b * (1 - f.a),
    a: 1,
  };
}

function contrastColors(a, b) {
  const lum = color => {
    const f = channel => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(color.r) + 0.7152 * f(color.g) + 0.0722 * f(color.b);
  };
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Resolve `var(--token)` para o valor declarado no mesmo bloco. */
function resolveVar(vars, value) {
  const match = value.match(/^var\((--[a-z0-9-]+)\)$/i);
  return match ? vars[match[1]] : value;
}

class MemoryStorage {
  constructor(initial = {}) {
    this.data = { ...initial };
  }
  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null;
  }
  setItem(key, value) {
    this.data[key] = String(value);
  }
  removeItem(key) {
    delete this.data[key];
  }
}

const cases = [
  ['sem nada salvo: segue o sistema com paletas default', () => {
    assert.deepStrictEqual(prefs.normalizePreferences(null), {
      version: 5,
      appearance: { mode: 'system', darkPalette: 'default', lightPalette: 'default' },
      dataFormats: prefs.DEFAULT_PREFERENCES.dataFormats,
      behavior: prefs.DEFAULT_PREFERENCES.behavior,
      keymap: prefs.DEFAULT_PREFERENCES.keymap,
    });
  }],

  ['legado querycraft.theme vira modo explícito', () => {
    assert.strictEqual(prefs.normalizePreferences(null, 'light').appearance.mode, 'light');
    assert.strictEqual(prefs.normalizePreferences(null, 'dark').appearance.mode, 'dark');
    assert.strictEqual(prefs.normalizePreferences(null, 'bogus').appearance.mode, 'system');
  }],

  ['preferência válida é preservada; paleta desconhecida cai em default', () => {
    const normalized = prefs.normalizePreferences({
      version: 2,
      appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'nope' },
    });
    assert.deepStrictEqual(normalized.appearance, {
      mode: 'dark',
      darkPalette: 'dracula',
      lightPalette: 'default',
    });
    assert.strictEqual(normalized.version, 5);
  }],

  ['schema v1 migra para v5 preservando aparência e preenchendo formatos', () => {
    const migrated = prefs.normalizePreferences({
      version: 1,
      appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'gruvbox' },
    });
    assert.strictEqual(migrated.version, 5);
    assert.deepStrictEqual(migrated.appearance, {
      mode: 'dark',
      darkPalette: 'dracula',
      lightPalette: 'gruvbox',
    });
    assert.deepStrictEqual(migrated.dataFormats, prefs.DEFAULT_PREFERENCES.dataFormats);
  }],

  ['dataFormats inválido cai no default; number vazio é nativo', () => {
    const normalized = prefs.normalizePreferences({
      version: 2,
      appearance: { mode: 'system', darkPalette: 'default', lightPalette: 'default' },
      dataFormats: { date: 'DD/XYZ', number: '', timestamp: 'HH24:MI' },
    });
    assert.strictEqual(normalized.dataFormats.date, prefs.DEFAULT_PREFERENCES.dataFormats.date);
    assert.strictEqual(normalized.dataFormats.timestamp, 'HH24:MI');
    assert.strictEqual(normalized.dataFormats.number, '');
    assert.strictEqual(
      normalized.dataFormats.timestampTz,
      prefs.DEFAULT_PREFERENCES.dataFormats.timestampTz,
    );
  }],

  ['resolveTheme: system usa o scheme do SO; explícito ignora o SO', () => {
    const system = prefs.normalizePreferences({
      version: 2,
      appearance: { mode: 'system', darkPalette: 'dracula', lightPalette: 'catppuccin' },
    });
    assert.deepStrictEqual(prefs.resolveTheme(system, 'light'), {
      scheme: 'light',
      palette: 'catppuccin',
    });
    assert.deepStrictEqual(prefs.resolveTheme(system, 'dark'), {
      scheme: 'dark',
      palette: 'dracula',
    });
    assert.deepStrictEqual(
      prefs.resolveTheme({ ...system, appearance: { ...system.appearance, mode: 'light' } }, 'dark'),
      { scheme: 'light', palette: 'catppuccin' },
    );
  }],

  ['save/load fazem round-trip e watch é notificado', () => {
    const storage = new MemoryStorage();
    const next = prefs.normalizePreferences({
      version: 2,
      appearance: { mode: 'light', darkPalette: 'gruvbox', lightPalette: 'gruvbox' },
      dataFormats: { ...prefs.DEFAULT_PREFERENCES.dataFormats, date: 'DD/MM/YYYY' },
    });
    let watched = null;
    const stop = prefs.watchPreferences(value => {
      watched = value;
    });
    prefs.savePreferences(next, storage);
    stop();
    assert.deepStrictEqual(prefs.loadPreferences(storage), next);
    assert.deepStrictEqual(watched, next);
  }],

  ['v3 migra para v5 com keymap default e overrides válidos', () => {
    const migrated = prefs.normalizePreferences({
      version: 3,
      appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'gruvbox' },
      dataFormats: prefs.DEFAULT_PREFERENCES.dataFormats,
      behavior: { confirmCommitRollback: true, debugSkipExternal: false },
    });
    assert.strictEqual(migrated.version, 5);
    assert.deepStrictEqual(migrated.keymap['app.run'], ['Ctrl+Enter']);
    assert.strictEqual(migrated.behavior.confirmCommitRollback, true);
    const custom = prefs.normalizePreferences({
      version: 4,
      keymap: { 'app.run': ['F8', 'bad+'], 'app.save': [] },
    });
    assert.deepStrictEqual(custom.keymap['app.run'], ['F8']);
    assert.deepStrictEqual(custom.keymap['app.save'], []);
  }],
  ['v2 migra para v5 preservando aparência e formatos, com defaults de comportamento', () => {
    const migrated = prefs.normalizePreferences({
      version: 2,
      appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'gruvbox' },
      dataFormats: { ...prefs.DEFAULT_PREFERENCES.dataFormats, date: 'DD/MM/YYYY' },
    });
    assert.strictEqual(migrated.version, 5);
    assert.strictEqual(migrated.appearance.darkPalette, 'dracula');
    assert.strictEqual(migrated.dataFormats.date, 'DD/MM/YYYY');
    assert.deepStrictEqual(migrated.behavior, {
      confirmCommitRollback: false,
      debugSkipExternal: true,
    });
  }],
  ['v4 migra para v5 preservando máscaras e adicionando locale pt-BR', () => {
    const migrated = prefs.normalizePreferences({
      version: 4,
      appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'gruvbox' },
      dataFormats: {
        date: 'DD/MM/YYYY',
        timestamp: 'HH24:MI',
        timestampTz: 'HH24:MI',
        timestampLtz: 'HH24:MI',
        number: 'TM9',
      },
    });
    assert.strictEqual(migrated.version, 5);
    assert.strictEqual(migrated.dataFormats.locale, 'pt-BR');
    assert.strictEqual(migrated.dataFormats.date, 'DD/MM/YYYY');
    assert.strictEqual(migrated.dataFormats.number, 'TM9');
  }],
  ['v5 preserva locale válido e cai em pt-BR para locale inválido', () => {
    const preserved = prefs.normalizePreferences({
      version: 5,
      dataFormats: { ...prefs.DEFAULT_PREFERENCES.dataFormats, locale: 'en-US' },
    });
    assert.strictEqual(preserved.dataFormats.locale, 'en-US');
    const invalid = prefs.normalizePreferences({
      version: 5,
      dataFormats: { ...prefs.DEFAULT_PREFERENCES.dataFormats, locale: 'xx-XX' },
    });
    assert.strictEqual(invalid.dataFormats.locale, 'pt-BR');
  }],
  ['behavior faz round-trip e normaliza booleanos inválidos', () => {
    const normalized = prefs.normalizePreferences({
      version: 3,
      appearance: { mode: 'system', darkPalette: 'default', lightPalette: 'default' },
      dataFormats: prefs.DEFAULT_PREFERENCES.dataFormats,
      behavior: { confirmCommitRollback: true, debugSkipExternal: 'nope' },
    });
    assert.strictEqual(normalized.behavior.confirmCommitRollback, true);
    assert.strictEqual(normalized.behavior.debugSkipExternal, true);
  }],
  ['JSON corrompido cai nos defaults (ou no legado)', () => {
    const storage = new MemoryStorage({ [prefs.STORAGE_KEY]: '{oops' });
    assert.deepStrictEqual(prefs.loadPreferences(storage), prefs.DEFAULT_PREFERENCES);
    const legacy = new MemoryStorage({ [prefs.LEGACY_THEME_KEY]: 'light' });
    assert.strictEqual(prefs.loadPreferences(legacy).appearance.mode, 'light');
  }],

  ['preferências legadas querycraft.preferences migram para octobase.preferences', () => {
    const legacy = JSON.stringify({
      version: 2,
      appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'gruvbox' },
      dataFormats: prefs.DEFAULT_PREFERENCES.dataFormats,
    });
    const storage = new MemoryStorage({ 'querycraft.preferences': legacy });
    const loaded = prefs.loadPreferences(storage);
    assert.strictEqual(loaded.appearance.mode, 'dark');
    assert.strictEqual(loaded.appearance.darkPalette, 'dracula');
    assert.strictEqual(storage.getItem('octobase.preferences'), JSON.stringify(loaded));
  }],

  ['catálogo: 15 paletas por scheme, ids estáveis e hex válidos', () => {
    assert.strictEqual(palettes.PALETTES.dark.length, 15);
    assert.strictEqual(palettes.PALETTES.light.length, 15);
    assert.strictEqual(palettes.PALETTE_IDS.length, 20);
    for (const scheme of ['dark', 'light']) {
      const ids = palettes.PALETTES[scheme].map(p => p.id);
      assert.strictEqual(new Set(ids).size, ids.length, `${scheme}: id duplicado`);
      for (const id of ids) {
        assert.ok(palettes.PALETTE_IDS.includes(id), `${scheme}: ${id} fora de PALETTE_IDS`);
      }
      for (const palette of palettes.PALETTES[scheme]) {
        assert.strictEqual(palette.scheme, scheme);
        for (const [group, values] of Object.entries({
          preview: palette.preview,
          monaco: palette.monaco,
        })) {
          for (const [key, value] of Object.entries(values)) {
            if (key === 'base') continue;
            assert.match(
              value,
              /^#[0-9A-F]{6}([0-9A-F]{2})?$/i,
              `${scheme}/${palette.id}/${group}.${key} não é hex: ${value}`,
            );
          }
        }
      }
    }
  }],

  ['schema futuro não é rebaixado silenciosamente', () => {
    const normalized = prefs.normalizePreferences({
      version: 99,
      appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'gruvbox' },
    });
    assert.deepStrictEqual(normalized, prefs.DEFAULT_PREFERENCES);
  }],

  ['save conclui a migração e remove as chaves legadas', () => {
    const storage = new MemoryStorage({
      'querycraft.preferences': '{}',
      'querycraft.theme': 'light',
    });
    prefs.savePreferences(prefs.DEFAULT_PREFERENCES, storage);
    assert.strictEqual(storage.getItem('querycraft.theme'), null);
    assert.strictEqual(storage.getItem('querycraft.preferences'), null);
    assert.ok(storage.getItem(prefs.STORAGE_KEY));
  }],

  ['monaco: alfa em RGBA (regressão do destaque verde da linha)', () => {
    assert.strictEqual(monacoTheme.withAlpha('#9b87e8', 0.25), '#9B87E840');
    assert.strictEqual(monacoTheme.withAlpha('#bd93f9', 0.06), '#BD93F90F');
    const dark = monacoTheme.buildMonacoTheme(palettes.paletteFor('dark', 'default'));
    assert.strictEqual(dark.colors['editor.lineHighlightBackground'], '#9B87E80F');
    assert.strictEqual(dark.colors['editor.selectionBackground'], '#9B87E840');
    assert.strictEqual(dark.colors['editor.lineHighlightBorder'], '#00000000');
    const dracula = monacoTheme.buildMonacoTheme(palettes.paletteFor('dark', 'dracula'));
    assert.strictEqual(dracula.colors['editor.lineHighlightBackground'], '#BD93F90F');
    assert.strictEqual(dracula.colors['editor.selectionBackground'], '#BD93F940');
    /* Regressão: sem `focusBorder` no tema, o Monaco pinta o outline de foco
       (inclusive em volta do editor) com o azul default #007FD4 do VS Code. */
    assert.strictEqual(dark.colors['focusBorder'], '#9B87E8CC');
    assert.strictEqual(dracula.colors['focusBorder'], '#BD93F9CC');
    assert.strictEqual(dracula.rules.find(rule => rule.token === 'keyword').foreground, 'FF79C6');
    assert.strictEqual(monacoTheme.allMonacoThemes().length, 30);
  }],

  ['preview das 30 paletas espelha o CSS aplicado', () => {
    for (const scheme of ['dark', 'light']) {
      for (const palette of palettes.PALETTES[scheme]) {
        const vars =
          palette.id === 'default'
            ? cssBlock(`[data-theme='${scheme}']`)
            : cssBlock(`[data-theme='${scheme}'][data-theme-variant='${palette.id}']`);
        const pairs = [
          ['--bg-canvas', palette.preview.canvas],
          ['--bg-veil', palette.preview.veil],
          ['--surface-solid', palette.preview.surface],
          ['--text-primary', palette.preview.text],
          ['--text-muted', palette.preview.muted],
          ['--accent', palette.preview.accent],
        ];
        for (const [token, expected] of pairs) {
          assert.strictEqual(
            vars[token].toLowerCase(),
            expected.toLowerCase(),
            `${scheme}/${palette.id}: preview ≠ ${token}`,
          );
        }
      }
    }
  }],

  ['sementes do VS Code têm cores hex válidas e ids únicos por scheme', () => {
    const { VSCODE_SEEDS } = require('../../.tmp/prefs/src/theme/vscodePalettes.js');
    const hex = /^#[0-9a-f]{6}$/i;
    const fields = [
      'canvas', 'veil', 'surface', 'raised', 'text', 'secondary', 'muted', 'accent',
      'ok', 'warn', 'danger', 'comment', 'keyword', 'string', 'number', 'function',
      'type', 'variable', 'operator', 'delimiter', 'cursor', 'blue', 'cyan', 'orange', 'pink',
    ];
    for (const seed of VSCODE_SEEDS) {
      for (const field of fields) {
        if (seed[field] !== undefined) {
          assert.match(seed[field], hex, `${seed.id}: ${field} inválido`);
        }
      }
      for (const [name, value] of Object.entries(seed.ansi)) {
        assert.match(value, hex, `${seed.id}: ansi.${name} inválido`);
      }
      assert.ok(seed.label && seed.source, `${seed.id}: label/source ausente`);
    }
    for (const scheme of ['dark', 'light']) {
      const ids = VSCODE_SEEDS.filter(seed => seed.scheme === scheme).map(seed => seed.id);
      assert.strictEqual(new Set(ids).size, ids.length, `${scheme}: id duplicado nas sementes`);
    }
  }],

  ['monaco: texto mantém contraste sobre seleção e find', () => {
    for (const scheme of ['dark', 'light']) {
      for (const palette of palettes.PALETTES[scheme]) {
        const theme = monacoTheme.buildMonacoTheme(palette);
        const foreground = parseColor(palette.monaco.foreground);
        for (const key of ['editor.selectionBackground', 'editor.findMatchBackground']) {
          const overlay = composite(theme.colors[key], palette.preview.surface);
          assert.ok(
            contrastColors(foreground, overlay) >= 4.5,
            `${scheme}/${palette.id}: foreground sobre ${key} < 4.5`,
          );
        }
      }
    }
  }],

  ['catálogo: paletteFor cai na default e monacoThemeId é estável', () => {
    assert.strictEqual(palettes.paletteFor('dark', 'dracula').label, 'Dracula');
    assert.strictEqual(palettes.paletteFor('dark', 'nope').id, 'default');
    assert.strictEqual(palettes.paletteFor('light', 'onedarkpro').id, 'default');
    assert.strictEqual(palettes.paletteFor('dark', 'quietlight').id, 'default');
    assert.strictEqual(palettes.monacoThemeId('dark', 'dracula'), 'octobase-dark-dracula');
  }],

  ['validação de paleta é por scheme (temas só-dark/só-light)', () => {
    const mixed = prefs.normalizePreferences({
      version: 2,
      appearance: { mode: 'dark', darkPalette: 'onedarkpro', lightPalette: 'onedarkpro' },
    });
    assert.strictEqual(mixed.appearance.darkPalette, 'onedarkpro');
    assert.strictEqual(mixed.appearance.lightPalette, 'default');
    const light = prefs.normalizePreferences({
      version: 2,
      appearance: { mode: 'light', darkPalette: 'quietlight', lightPalette: 'quietlight' },
    });
    assert.strictEqual(light.appearance.darkPalette, 'default');
    assert.strictEqual(light.appearance.lightPalette, 'quietlight');
  }],

  ['palette-variants.css está em paridade com as sementes', () => {
    assert.strictEqual(PALETTE_CSS, renderAllVariantCss());
  }],

  ['bootstrap do index.html espelha as paletas por scheme', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
    assert.match(html, /prefs\.version\s*>\s*5/);
    const dark = html.match(/dark:\s*\[([^\]]*)\]/);
    const light = html.match(/light:\s*\[([^\]]*)\]/);
    assert.ok(dark && light, 'index.html sem as listas de paletas');
    const parse = value =>
      value[1]
        .split(',')
        .map(item => item.trim().replace(/^'|'$/g, ''))
        .filter(Boolean)
        .sort();
    assert.deepStrictEqual(parse(dark), palettes.PALETTES.dark.map(palette => palette.id).sort());
    assert.deepStrictEqual(parse(light), palettes.PALETTES.light.map(palette => palette.id).sort());
  }],

  ['tokens.css tem bloco para cada paleta não-default', () => {
    for (const scheme of ['dark', 'light']) {
      for (const palette of palettes.PALETTES[scheme]) {
        if (palette.id === 'default') continue;
        assert.ok(
          TOKENS_CSS.includes(`[data-theme='${scheme}'][data-theme-variant='${palette.id}']`),
          `CSS sem bloco ${scheme}/${palette.id}`,
        );
      }
    }
  }],

  ['contraste: texto, semânticos e accent em todas as paletas', () => {
    for (const scheme of ['dark', 'light']) {
      const variants = [
        ['default', cssBlock(`[data-theme='${scheme}']`)],
        ...palettes.PALETTES[scheme]
          .filter(palette => palette.id !== 'default')
          .map(palette => [
            palette.id,
            cssBlock(`[data-theme='${scheme}'][data-theme-variant='${palette.id}']`),
          ]),
      ];
      for (const [id, vars] of variants) {
        const canvas = vars['--bg-canvas'];
        const solid = vars['--surface-solid'];
        const label = `${scheme}/${id}`;
        for (const token of ['--text-primary', '--text-secondary', '--ok', '--warn', '--danger']) {
          assert.ok(contrast(vars[token], canvas) >= 4.5, `${label}: ${token} sobre canvas < 4.5`);
          assert.ok(contrast(vars[token], solid) >= 4.5, `${label}: ${token} sobre solid < 4.5`);
        }
        assert.ok(contrast(vars['--text-muted'], canvas) >= 4.5, `${label}: muted sobre canvas < 4.5`);
        assert.ok(contrast(vars['--text-muted'], solid) >= 4.5, `${label}: muted sobre solid < 4.5`);
        /* --accent é fill/borda (o contraste do texto é accent-contrast);
           --accent-strong é o token usado como texto. */
        assert.ok(contrast(vars['--accent-strong'], canvas) >= 4.5, `${label}: accent-strong sobre canvas < 4.5`);
        assert.ok(contrast(vars['--accent-strong'], solid) >= 4.5, `${label}: accent-strong sobre solid < 4.5`);
        assert.ok(
          contrast(vars['--accent-contrast'], vars['--accent']) >= 4.5,
          `${label}: texto sobre accent < 4.5`,
        );
        assert.ok(vars['--accent-hover'], `${label}: sem accent-hover`);
        assert.ok(
          contrast(resolveVar(vars, vars['--accent-hover']), vars['--accent-contrast']) >= 4.5,
          `${label}: texto sobre hover < 4.5`,
        );

        /* Fundos compostos que a UI realmente pinta (cards selecionados, chips,
           status bar, cabeçalhos de painel). */
        const accentSoft = composite(vars['--accent-soft'], solid);
        const surfaceHead = composite(vars['--surface-head'], solid);
        const glassStrong = composite(vars['--surface-glass-strong'], vars['--bg-canvas']);
        const glass = composite(vars['--surface-glass'], vars['--bg-canvas']);
        const soft = (token, background = solid) => composite(vars[token], background);
        const pairs = [
          ['text-primary', 'accent-soft', contrastColors(parseColor(vars['--text-primary']), accentSoft)],
          ['text-secondary', 'accent-soft', contrastColors(parseColor(vars['--text-secondary']), accentSoft)],
          ['text-secondary', 'glass-strong', contrastColors(parseColor(vars['--text-secondary']), glassStrong)],
          ['accent-strong', 'accent-soft', contrastColors(parseColor(vars['--accent-strong']), accentSoft)],
          ['ok', 'ok-soft', contrastColors(parseColor(vars['--ok']), soft('--ok-soft'))],
          ['warn', 'warn-soft', contrastColors(parseColor(vars['--warn']), soft('--warn-soft'))],
          ['danger', 'danger-soft', contrastColors(parseColor(vars['--danger']), soft('--danger-soft'))],
          ['ok', 'ok-soft/glass', contrastColors(parseColor(vars['--ok']), soft('--ok-soft', glass))],
          ['warn', 'warn-soft/glass', contrastColors(parseColor(vars['--warn']), soft('--warn-soft', glass))],
          ['danger', 'danger-soft/glass', contrastColors(parseColor(vars['--danger']), soft('--danger-soft', glass))],
          ['ok', 'ok-soft/glass-strong', contrastColors(parseColor(vars['--ok']), soft('--ok-soft', glassStrong))],
          ['warn', 'warn-soft/glass-strong', contrastColors(parseColor(vars['--warn']), soft('--warn-soft', glassStrong))],
          ['danger', 'danger-soft/glass-strong', contrastColors(parseColor(vars['--danger']), soft('--danger-soft', glassStrong))],
        ];
        pairs.push([
          'text-muted',
          'surface-head',
          contrastColors(parseColor(vars['--text-muted']), surfaceHead),
        ]);
        for (const [fg, bg, ratio] of pairs) {
          assert.ok(ratio >= 4.5, `${label}: ${fg} sobre ${bg} < 4.5 (${ratio.toFixed(2)})`);
        }
      }
    }
  }],
];

let passed = 0;
for (const [name, run] of cases) {
  try {
    run();
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}\n  ${err?.message ?? err}`);
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log(`${passed} passed`);
