/* Construção de paletas do OctoBase a partir de sementes (tema do VS Code).
   Gera a prévia, o tema Monaco e o bloco CSS de tokens. A calibração de
   contraste é automática: texto/semânticos usados como texto são clareados
   (tema escuro) ou escurecidos (tema claro) até ≥ 4.5:1 sobre canvas e
   superfície sólida. O Default ametista não passa por aqui — é literal em
   palettes.ts. */

export type ColorScheme = 'dark' | 'light';

export type PaletteId =
  | 'default'
  | 'dracula'
  | 'catppuccin'
  | 'tokyonight'
  | 'gruvbox'
  | 'onedarkpro'
  | 'github'
  | 'nightowl'
  | 'material'
  | 'ayu'
  | 'monokai'
  | 'winter'
  | 'onemonokai'
  | 'palenight'
  | 'nord'
  | 'onelight'
  | 'noctis'
  | 'min'
  | 'solarized'
  | 'quietlight';

export interface PalettePreview {
  canvas: string;
  veil: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  keyword: string;
  string: string;
  comment: string;
}

export interface PaletteMonaco {
  base: 'vs' | 'vs-dark';
  foreground: string;
  variable?: string;
  comment: string;
  keyword: string;
  operator: string;
  delimiter: string;
  string: string;
  number: string;
  predefined: string;
  type: string;
  cursor: string;
  lineNumber: string;
  widgetBg: string;
  widgetBorder: string;
  error: string;
}

export interface Palette {
  id: PaletteId;
  label: string;
  accentName: string;
  scheme: ColorScheme;
  /** Origem do tema (VS Code Marketplace) — documentação/atribuição. */
  source: string;
  preview: PalettePreview;
  monaco: PaletteMonaco;
}

export interface PaletteAnsi {
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
}

/** Semente de uma paleta derivada de um tema do VS Code. */
export interface PaletteSeed {
  id: PaletteId;
  label: string;
  accentName: string;
  scheme: ColorScheme;
  source: string;
  canvas: string;
  veil: string;
  surface: string;
  raised?: string;
  text: string;
  secondary: string;
  muted: string;
  accent: string;
  ok: string;
  warn: string;
  danger: string;
  comment: string;
  keyword: string;
  string: string;
  number: string;
  function: string;
  type: string;
  variable?: string;
  operator?: string;
  delimiter?: string;
  cursor?: string;
  /** Cores ANSI do tema para as cápsulas de conexão. */
  ansi: PaletteAnsi;
  /** Mantém o accent de marca mesmo sem 4.5:1 como texto (o fill usa accent-contrast). */
  keepAccent?: boolean;
  /** Overrides quando o ANSI do tema não cobre a matiz desejada. */
  blue?: string;
  cyan?: string;
  orange?: string;
  pink?: string;
}

/* ------------------------------- Cores ---------------------------------- */

export function normalizeHex(hex: string): string {
  let value = hex.trim().replace('#', '');
  if (value.length === 3) value = value.split('').map(ch => ch + ch).join('');
  value = value.slice(0, 6).toLowerCase();
  return /^[0-9a-f]{6}$/.test(value) ? `#${value}` : '#000000';
}

function channels(hex: string): [number, number, number] {
  const value = normalizeHex(hex).replace('#', '');
  return [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16)) as [number, number, number];
}

function toHex(value: number): string {
  return Math.round(Math.max(0, Math.min(255, value)))
    .toString(16)
    .padStart(2, '0');
}

function fromChannels(r: number, g: number, b: number): string {
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = channels(hex);
    const f = (channel: number) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Mistura `a` em direção a `b` (peso de b: 0..1). */
export function mix(a: string, b: string, weight: number): string {
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  return fromChannels(ar + (br - ar) * weight, ag + (bg - ag) * weight, ab + (bb - ab) * weight);
}

/** Clareia (amount > 0) ou escurece (amount < 0) em sRGB. */
export function shade(hex: string, amount: number): string {
  return amount >= 0 ? mix(hex, '#ffffff', amount) : mix(hex, '#000000', -amount);
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = channels(hex);
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`;
}

/** Ajusta a cor para ≥ `min` contra todos os fundos, no sentido do scheme. */
export function ensureContrast(
  hex: string,
  backgrounds: string[],
  scheme: ColorScheme,
  min = 4.6,
): string {
  let out = normalizeHex(hex);
  const direction = scheme === 'dark' ? 0.015 : -0.015;
  for (let i = 0; i < 80; i++) {
    if (backgrounds.every(bg => contrastRatio(out, bg) >= min)) return out;
    out = shade(out, direction);
  }
  return scheme === 'dark' ? '#ffffff' : '#000000';
}

function accentContrast(accent: string): string {
  return contrastRatio(accent, '#ffffff') >= contrastRatio(accent, '#101010') ? '#ffffff' : '#101010';
}

interface ResolvedSeed extends Required<Pick<PaletteSeed, 'variable' | 'operator' | 'delimiter' | 'cursor'>> {
  seed: PaletteSeed;
  canvas: string;
  veil: string;
  surface: string;
  raised: string;
  text: string;
  secondary: string;
  muted: string;
  accent: string;
  accentStrong: string;
  accentContrast: string;
  ok: string;
  warn: string;
  danger: string;
  comment: string;
}

function resolveSeed(seed: PaletteSeed): ResolvedSeed {
  const scheme = seed.scheme;
  const canvas = normalizeHex(seed.canvas);
  let veil = normalizeHex(seed.veil);
  if (veil === canvas) veil = shade(canvas, scheme === 'dark' ? -0.035 : -0.02);
  let surface = normalizeHex(seed.surface);
  if (surface === canvas) surface = shade(canvas, scheme === 'dark' ? 0.045 : -0.02);
  const raised = seed.raised ? normalizeHex(seed.raised) : shade(surface, scheme === 'dark' ? 0.07 : -0.035);
  const dark = scheme === 'dark';
  /* Fundos compostos que a UI realmente pinta: vidro, cabeçalho, tint de accent
     e tints semânticos. Calibrar só canvas/solid deixava textos abaixo de AA
     nos cards selecionados, chips e status bar. */
  const glass = mix(canvas, surface, dark ? 0.55 : 0.62);
  const glassStrong = mix(canvas, veil, dark ? 0.78 : 0.85);
  const surfaceHead = mix(surface, normalizeHex(seed.text), dark ? 0.03 : 0.04);
  const accent = seed.keepAccent ? normalizeHex(seed.accent) : ensureContrast(seed.accent, [canvas, surface], scheme, 4.5);
  const accentSoft = mix(surface, accent, dark ? 0.14 : 0.1);
  const textBackgrounds = [canvas, surface, glass, glassStrong, surfaceHead, accentSoft];
  const text = ensureContrast(seed.text, textBackgrounds, scheme, 4.6);
  const secondary = ensureContrast(seed.secondary, textBackgrounds, scheme, 4.6);
  const muted = ensureContrast(seed.muted, textBackgrounds, scheme, 4.6);
  const accentStrong = ensureContrast(
    shade(accent, dark ? 0.12 : -0.1),
    [canvas, surface, accentSoft],
    scheme,
    4.6,
  );
  const calibrateSemantic = (raw: string, alpha: number) => {
    let color = normalizeHex(raw);
    for (let i = 0; i < 3; i++) {
      const softSolid = mix(surface, color, alpha);
      const softGlass = mix(glass, color, alpha);
      const softGlassStrong = mix(glassStrong, color, alpha);
      color = ensureContrast(
        color,
        [canvas, surface, glass, glassStrong, softSolid, softGlass, softGlassStrong],
        scheme,
        4.6,
      );
    }
    return color;
  };
  return {
    seed,
    canvas,
    veil,
    surface,
    raised,
    text,
    secondary,
    muted,
    accent,
    accentStrong,
    accentContrast: accentContrast(accent),
    ok: calibrateSemantic(seed.ok, dark ? 0.12 : 0.1),
    warn: calibrateSemantic(seed.warn, dark ? 0.12 : 0.1),
    danger: calibrateSemantic(seed.danger, dark ? 0.13 : 0.1),
    comment: ensureContrast(seed.comment, [canvas, glassStrong], scheme, 3.8),
    variable: seed.variable ? normalizeHex(seed.variable) : text,
    operator: seed.operator ? normalizeHex(seed.operator) : text,
    delimiter: seed.delimiter ? normalizeHex(seed.delimiter) : muted,
    cursor: seed.cursor ? normalizeHex(seed.cursor) : accentStrong,
  };
}

/* ----------------------------- Paleta ----------------------------------- */

export function buildPalette(seed: PaletteSeed): Palette {
  const r = resolveSeed(seed);
  const dark = seed.scheme === 'dark';
  return {
    id: seed.id,
    label: seed.label,
    accentName: seed.accentName,
    scheme: seed.scheme,
    source: seed.source,
    preview: {
      canvas: r.canvas,
      veil: r.veil,
      surface: r.surface,
      text: r.text,
      muted: r.muted,
      accent: r.accent,
      keyword: normalizeHex(seed.keyword),
      string: normalizeHex(seed.string),
      comment: r.comment,
    },
    monaco: {
      base: dark ? 'vs-dark' : 'vs',
      foreground: r.text,
      comment: r.comment,
      keyword: normalizeHex(seed.keyword),
      operator: r.operator,
      delimiter: r.delimiter,
      string: normalizeHex(seed.string),
      number: normalizeHex(seed.number),
      predefined: normalizeHex(seed.function),
      type: normalizeHex(seed.type),
      variable: r.variable,
      cursor: r.cursor,
      lineNumber: mix(r.muted, r.canvas, dark ? 0.35 : 0.45),
      widgetBg: `${r.surface}f5`,
      widgetBorder: r.raised,
      error: r.danger,
    },
  };
}

/* ------------------------------ Tokens ---------------------------------- */

export function buildTokens(seed: PaletteSeed): Record<string, string> {
  const r = resolveSeed(seed);
  const dark = seed.scheme === 'dark';
  const alpha = (value: number) => rgba(r.accent, value);
  const connAmethyst = normalizeHex(seed.ansi.magenta);
  const connBlue = normalizeHex(seed.blue ?? seed.ansi.blue);
  const connCyan = normalizeHex(seed.cyan ?? seed.ansi.cyan);
  const connGreen = normalizeHex(seed.ansi.green);
  const connYellow = normalizeHex(seed.ansi.yellow);
  const connOrange = seed.orange ? normalizeHex(seed.orange) : mix(seed.ansi.yellow, seed.ansi.red, 0.45);
  const connPink = seed.pink ? normalizeHex(seed.pink) : mix(seed.ansi.magenta, seed.ansi.red, 0.35);
  const connRed = normalizeHex(seed.ansi.red);
  const shadowBase = shade(r.canvas, -0.5);
  return {
    '--bg-canvas': r.canvas,
    '--bg-veil': r.veil,
    '--surface-glass': rgba(r.surface, dark ? 0.55 : 0.62),
    '--surface-glass-strong': rgba(r.veil, dark ? 0.78 : 0.85),
    '--surface-solid': r.surface,
    '--surface-raised': r.raised,
    '--surface-input': dark ? rgba(r.canvas, 0.55) : rgba('#ffffff', 0.7),
    '--surface-head': rgba(r.text, dark ? 0.03 : 0.04),
    '--row-alt': rgba(r.text, dark ? 0.018 : 0.02),
    '--grid-line': rgba(r.text, dark ? 0.055 : 0.07),
    '--border-hairline': rgba(r.text, dark ? 0.08 : 0.14),
    '--border-soft': rgba(r.text, dark ? 0.15 : 0.24),
    '--text-primary': r.text,
    '--text-secondary': r.secondary,
    '--text-muted': r.muted,
    '--accent': r.accent,
    '--accent-strong': r.accentStrong,
    /* Fill de hover: precisa contrastar com accent-contrast, não com o canvas. */
    '--accent-hover': shade(r.accent, r.accentContrast === '#ffffff' ? -0.1 : 0.1),
    '--accent-deep': shade(r.accent, -0.18),
    '--accent-soft': alpha(dark ? 0.14 : 0.1),
    '--accent-line': alpha(dark ? 0.34 : 0.3),
    '--accent-contrast': r.accentContrast,
    '--ok': r.ok,
    '--ok-soft': rgba(r.ok, dark ? 0.12 : 0.1),
    '--warn': r.warn,
    '--warn-soft': rgba(r.warn, dark ? 0.12 : 0.1),
    '--danger': r.danger,
    '--danger-soft': rgba(r.danger, dark ? 0.13 : 0.1),
    '--conn-amethyst': connAmethyst,
    '--conn-blue': connBlue,
    '--conn-cyan': connCyan,
    '--conn-esmeralda': connGreen,
    '--conn-ambar': connYellow,
    '--conn-laranja': connOrange,
    '--conn-rosa': connPink,
    '--conn-vermelho': connRed,
    '--conn-none': r.muted,
    '--shadow-panel': dark
      ? `0 20px 44px -28px ${rgba(shade(r.canvas, -0.55), 0.9)}, inset 0 1px 0 ${rgba(r.text, 0.045)}`
      : `0 16px 38px -26px ${rgba(shadowBase, 0.28)}, inset 0 1px 0 rgba(255, 255, 255, 0.85)`,
    '--shadow-pop': dark
      ? `0 28px 64px -24px ${rgba(shade(r.canvas, -0.6), 0.94)}`
      : `0 26px 56px -26px ${rgba(shadowBase, 0.32)}`,
    '--aurora-a': rgba(r.accent, dark ? 0.22 : 0.12),
    '--aurora-b': rgba(seed.keyword, dark ? 0.14 : 0.1),
    '--aurora-c': rgba(seed.type, dark ? 0.1 : 0.08),
    '--sk-base': rgba(r.text, dark ? 0.05 : 0.06),
    '--sk-hi': rgba(r.text, dark ? 0.1 : 0.11),
    '--scroll-thumb': rgba(r.text, dark ? 0.14 : 0.18),
    '--scroll-thumb-hi': rgba(r.accent, dark ? 0.4 : 0.42),
    '--focus-ring': '0 0 0 3px var(--accent-soft), 0 0 0 1px var(--accent-strong)',
  };
}

const GROUPS: Array<{ title: string; keys: string[] }> = [
  {
    title: 'superfícies',
    keys: [
      '--bg-canvas', '--bg-veil', '--surface-glass', '--surface-glass-strong', '--surface-solid',
      '--surface-raised', '--surface-input', '--surface-head', '--row-alt', '--grid-line',
    ],
  },
  { title: 'hachuras', keys: ['--border-hairline', '--border-soft'] },
  { title: 'texto', keys: ['--text-primary', '--text-secondary', '--text-muted'] },
  {
    title: 'accent',
    keys: [
      '--accent', '--accent-strong', '--accent-hover', '--accent-deep', '--accent-soft',
      '--accent-line', '--accent-contrast',
    ],
  },
  {
    title: 'semânticos',
    keys: ['--ok', '--ok-soft', '--warn', '--warn-soft', '--danger', '--danger-soft'],
  },
  {
    title: 'conexões',
    keys: [
      '--conn-amethyst', '--conn-blue', '--conn-cyan', '--conn-esmeralda', '--conn-ambar',
      '--conn-laranja', '--conn-rosa', '--conn-vermelho', '--conn-none',
    ],
  },
  {
    title: 'sombras, névoa e scroll',
    keys: [
      '--shadow-panel', '--shadow-pop', '--aurora-a', '--aurora-b', '--aurora-c',
      '--sk-base', '--sk-hi', '--scroll-thumb', '--scroll-thumb-hi', '--focus-ring',
    ],
  },
];

export function buildVariantCss(seed: PaletteSeed): string {
  const tokens = buildTokens(seed);
  const blocks = GROUPS.map(
    group =>
      `  /* ${group.title} */\n` +
      group.keys.map(key => `  ${key}: ${tokens[key]};`).join('\n'),
  ).join('\n\n');
  return `[data-theme='${seed.scheme}'][data-theme-variant='${seed.id}'] {\n  color-scheme: ${seed.scheme};\n\n${blocks}\n}`;
}

