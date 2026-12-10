/* Catálogo de paletas do OctoBase — fonte da verdade dos temas de UI e de
   sintaxe do editor. As paletas do VS Code são sementes em vscodePalettes.ts e
   o CSS é gerado por `npm run palettes:generate`; o Default ametista é literal.
   O teste test:preferences valida cobertura, contraste e paridade do CSS. */
import {
  buildPalette,
  type ColorScheme,
  type Palette,
  type PaletteId,
  type PaletteMonaco,
  type PalettePreview,
} from './paletteBuilder';
import { VSCODE_SEEDS_BY_SCHEME } from './vscodePalettes';

export type { ColorScheme, Palette, PaletteId, PaletteMonaco, PalettePreview } from './paletteBuilder';

const DEFAULT_DARK: Palette = {
  id: 'default',
  label: 'Default',
  accentName: 'Ametista',
  scheme: 'dark',
  source: 'OctoBase',
  preview: {
    canvas: '#0c0b12',
    veil: '#080710',
    surface: '#16151f',
    text: '#eceaf5',
    muted: '#908ca8',
    accent: '#9b87e8',
    keyword: '#ae9bf5',
    string: '#8cd9b4',
    comment: '#6e6a8a',
  },
  monaco: {
    base: 'vs-dark',
    foreground: '#e4e1f2',
    comment: '#6e6a8a',
    keyword: '#ae9bf5',
    operator: '#a6a2bb',
    delimiter: '#8e8aa6',
    string: '#8cd9b4',
    number: '#e3b87c',
    predefined: '#9ac1f0',
    type: '#d5a8ec',
    cursor: '#b3a3f2',
    lineNumber: '#5e5a76',
    widgetBg: '#1b1926f5',
    widgetBorder: '#2e2b45',
    error: '#ec8fa1',
  },
};

const DEFAULT_LIGHT: Palette = {
  id: 'default',
  label: 'Default',
  accentName: 'Ametista',
  scheme: 'light',
  source: 'OctoBase',
  preview: {
    canvas: '#f4f3f9',
    veil: '#efedf7',
    surface: '#ffffff',
    text: '#1d1a2e',
    muted: '#625d7a',
    accent: '#6b4fd0',
    keyword: '#5a3fb5',
    string: '#1f7a5c',
    comment: '#7a7690',
  },
  monaco: {
    base: 'vs',
    foreground: '#241f38',
    comment: '#7a7690',
    keyword: '#5a3fb5',
    operator: '#57536e',
    delimiter: '#6f6b88',
    string: '#1f7a5c',
    number: '#8a5a1f',
    predefined: '#33579c',
    type: '#8a3e86',
    cursor: '#6b4fd0',
    lineNumber: '#9a95af',
    widgetBg: '#fffffff7',
    widgetBorder: '#dad6e8',
    error: '#a8324c',
  },
};

const DRACULA: Palette = {
  id: 'dracula',
  label: 'Dracula',
  accentName: 'Violeta',
  scheme: 'dark',
  source: 'Dracula Theme (VS Code)',
  preview: {
    canvas: '#282a36',
    veil: '#21222c',
    surface: '#21222c',
    text: '#f8f8f2',
    muted: '#8b90b8',
    accent: '#bd93f9',
    keyword: '#ff79c6',
    string: '#f1fa8c',
    comment: '#7785b0',
  },
  monaco: {
    base: 'vs-dark',
    foreground: '#f8f8f2',
    comment: '#7785b0',
    keyword: '#ff79c6',
    operator: '#f8f8f2',
    delimiter: '#f8f8f2',
    string: '#f1fa8c',
    number: '#bd93f9',
    predefined: '#8be9fd',
    type: '#8be9fd',
    cursor: '#f8f8f2',
    lineNumber: '#6272a4',
    widgetBg: '#21222cf5',
    widgetBorder: '#44475a',
    error: '#ff5555',
  },
};

const CATPPUCCIN_DARK: Palette = {
  id: 'catppuccin',
  label: 'Catppuccin Mocha',
  accentName: 'Mauve',
  scheme: 'dark',
  source: 'Catppuccin (VS Code)',
  preview: {
    canvas: '#1e1e2e',
    veil: '#181825',
    surface: '#181825',
    text: '#cdd6f4',
    muted: '#9399b2',
    accent: '#cba6f7',
    keyword: '#cba6f7',
    string: '#a6e3a1',
    comment: '#797d93',
  },
  monaco: {
    base: 'vs-dark',
    foreground: '#cdd6f4',
    comment: '#797d93',
    keyword: '#cba6f7',
    operator: '#bac2de',
    delimiter: '#9399b2',
    string: '#a6e3a1',
    number: '#fab387',
    predefined: '#89b4fa',
    type: '#f5c2e7',
    cursor: '#cba6f7',
    lineNumber: '#6c7086',
    widgetBg: '#181825f5',
    widgetBorder: '#313244',
    error: '#f38ba8',
  },
};

const TOKYO_NIGHT_DARK: Palette = {
  id: 'tokyonight',
  label: 'Tokyo Night',
  accentName: 'Azul',
  scheme: 'dark',
  source: 'Tokyo Night (VS Code)',
  preview: {
    canvas: '#1a1b26',
    veil: '#16161e',
    surface: '#16161e',
    text: '#c0caf5',
    muted: '#858cb5',
    accent: '#7aa2f7',
    keyword: '#bb9af7',
    string: '#9ece6a',
    comment: '#6e78a4',
  },
  monaco: {
    base: 'vs-dark',
    foreground: '#c0caf5',
    comment: '#6e78a4',
    keyword: '#bb9af7',
    operator: '#89ddff',
    delimiter: '#737aa2',
    string: '#9ece6a',
    number: '#ff9e64',
    predefined: '#7aa2f7',
    type: '#2ac3de',
    cursor: '#c0caf5',
    lineNumber: '#3b4261',
    widgetBg: '#16161ef5',
    widgetBorder: '#292e42',
    error: '#f7768e',
  },
};

const GRUVBOX_DARK: Palette = {
  id: 'gruvbox',
  label: 'Gruvbox Dark',
  accentName: 'Âmbar',
  scheme: 'dark',
  source: 'Gruvbox (VS Code)',
  preview: {
    canvas: '#282828',
    veil: '#1d2021',
    surface: '#32302f',
    text: '#ebdbb2',
    muted: '#ad9f8b',
    accent: '#fabd2f',
    keyword: '#fb4934',
    string: '#b8bb26',
    comment: '#928374',
  },
  monaco: {
    base: 'vs-dark',
    foreground: '#ebdbb2',
    comment: '#928374',
    keyword: '#fb4934',
    operator: '#ebdbb2',
    delimiter: '#a89984',
    string: '#b8bb26',
    number: '#d3869b',
    predefined: '#83a598',
    type: '#fabd2f',
    cursor: '#ebdbb2',
    lineNumber: '#7c6f64',
    widgetBg: '#32302ff5',
    widgetBorder: '#504945',
    error: '#fb4934',
  },
};

const ALUCARD: Palette = {
  id: 'dracula',
  label: 'Dracula Alucard',
  accentName: 'Roxo',
  scheme: 'light',
  source: 'Dracula Theme (VS Code)',
  preview: {
    canvas: '#fffbeb',
    veil: '#f3edd3',
    surface: '#fffdf4',
    text: '#1f1f1f',
    muted: '#6c664b',
    accent: '#644ac9',
    keyword: '#a3144d',
    string: '#14710a',
    comment: '#6c664b',
  },
  monaco: {
    base: 'vs',
    foreground: '#1f1f1f',
    comment: '#6c664b',
    keyword: '#a3144d',
    operator: '#1f1f1f',
    delimiter: '#6c664b',
    string: '#14710a',
    number: '#644ac9',
    predefined: '#036a96',
    type: '#846e15',
    cursor: '#644ac9',
    lineNumber: '#a39d80',
    widgetBg: '#fffdf4f7',
    widgetBorder: '#d8d2bd',
    error: '#cb3a2a',
  },
};

const CATPPUCCIN_LIGHT: Palette = {
  id: 'catppuccin',
  label: 'Catppuccin Latte',
  accentName: 'Mauve',
  scheme: 'light',
  source: 'Catppuccin (VS Code)',
  preview: {
    canvas: '#eff1f5',
    veil: '#e6e9ef',
    surface: '#ffffff',
    text: '#4c4f69',
    muted: '#65687e',
    accent: '#8839ef',
    keyword: '#8839ef',
    string: '#40a02b',
    comment: '#73768c',
  },
  monaco: {
    base: 'vs',
    foreground: '#4c4f69',
    comment: '#73768c',
    keyword: '#8839ef',
    operator: '#5c5f77',
    delimiter: '#8c8fa1',
    string: '#40a02b',
    number: '#fe640b',
    predefined: '#1e66f5',
    type: '#ea76cb',
    cursor: '#8839ef',
    lineNumber: '#9ca0b0',
    widgetBg: '#fffffff7',
    widgetBorder: '#ccd0da',
    error: '#d20f39',
  },
};

const TOKYO_NIGHT_LIGHT: Palette = {
  id: 'tokyonight',
  label: 'Tokyo Night Day',
  accentName: 'Azul',
  scheme: 'light',
  source: 'Tokyo Night (VS Code)',
  preview: {
    canvas: '#e1e2e7',
    veil: '#d0d5e3',
    surface: '#f7f8fb',
    text: '#3760bf',
    muted: '#515d8c',
    accent: '#1759bd',
    keyword: '#9854f1',
    string: '#587539',
    comment: '#616ba0',
  },
  monaco: {
    base: 'vs',
    foreground: '#3760bf',
    comment: '#616ba0',
    keyword: '#9854f1',
    operator: '#6172b0',
    delimiter: '#848cb5',
    string: '#587539',
    number: '#b15c00',
    predefined: '#2e7de9',
    type: '#007197',
    cursor: '#3760bf',
    lineNumber: '#a8aecb',
    widgetBg: '#f7f8fbf7',
    widgetBorder: '#c4c8da',
    error: '#f52a65',
  },
};

const GRUVBOX_LIGHT: Palette = {
  id: 'gruvbox',
  label: 'Gruvbox Light',
  accentName: 'Laranja',
  scheme: 'light',
  source: 'Gruvbox (VS Code)',
  preview: {
    canvas: '#fbf1c7',
    veil: '#f2e5bc',
    surface: '#fdf6d8',
    text: '#3c3836',
    muted: '#75685d',
    accent: '#af3a03',
    keyword: '#9d0006',
    string: '#79740e',
    comment: '#7d7062',
  },
  monaco: {
    base: 'vs',
    foreground: '#3c3836',
    comment: '#7d7062',
    keyword: '#9d0006',
    operator: '#3c3836',
    delimiter: '#7c6f64',
    string: '#79740e',
    number: '#8f3f71',
    predefined: '#076678',
    type: '#b57614',
    cursor: '#3c3836',
    lineNumber: '#a89984',
    widgetBg: '#fdf6d8f7',
    widgetBorder: '#d5c4a1',
    error: '#9d0006',
  },
};

const BASE_DARK: Palette[] = [DEFAULT_DARK, DRACULA, CATPPUCCIN_DARK, TOKYO_NIGHT_DARK, GRUVBOX_DARK];
const BASE_LIGHT: Palette[] = [DEFAULT_LIGHT, ALUCARD, CATPPUCCIN_LIGHT, TOKYO_NIGHT_LIGHT, GRUVBOX_LIGHT];

const VSCODE_DARK = VSCODE_SEEDS_BY_SCHEME.dark.map(buildPalette);
const VSCODE_LIGHT = VSCODE_SEEDS_BY_SCHEME.light.map(buildPalette);

export const PALETTES: Record<ColorScheme, readonly Palette[]> = {
  dark: [...BASE_DARK, ...VSCODE_DARK],
  light: [...BASE_LIGHT, ...VSCODE_LIGHT],
};

export const PALETTE_IDS_BY_SCHEME: Record<ColorScheme, readonly PaletteId[]> = {
  dark: PALETTES.dark.map(p => p.id),
  light: PALETTES.light.map(p => p.id),
};

export const PALETTE_IDS: readonly PaletteId[] = [
  ...new Set([...PALETTE_IDS_BY_SCHEME.dark, ...PALETTE_IDS_BY_SCHEME.light]),
];

/** Valida o id contra as paletas disponíveis no modo (há temas só-dark/só-light). */
export function isPaletteId(scheme: ColorScheme, value: unknown): value is PaletteId {
  return typeof value === 'string' && (PALETTE_IDS_BY_SCHEME[scheme] as readonly string[]).includes(value);
}

export function paletteFor(scheme: ColorScheme, id: string): Palette {
  const list = PALETTES[scheme];
  return list.find(p => p.id === id) ?? list[0];
}

export function monacoThemeId(scheme: ColorScheme, id: PaletteId): string {
  return `octobase-${scheme}-${id}`;
}
