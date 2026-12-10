/* Geração pura dos temas do Monaco a partir de uma paleta.
   Separado de monaco.ts (que carrega o editor) para ser testável em Node:
   o bug de alfa ARGB/RGBA só aparecia no editor, não no typecheck.

   O Monaco aceita cor de 8 dígitos como #RRGGBBAA (CSS), não #AARRGGBB. */
import { PALETTES, monacoThemeId, type Palette } from './palettes';
import { contrastRatio, mix } from './paletteBuilder';

export interface MonacoThemeRule {
  token: string;
  foreground?: string;
  fontStyle?: string;
}

export interface MonacoThemeData {
  base: 'vs' | 'vs-dark';
  inherit: true;
  rules: MonacoThemeRule[];
  colors: Record<string, string>;
}

/** Hex de 6 dígitos + alpha (0..1) no formato RGBA do Monaco (#RRGGBBAA). */
export function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${hex.replace('#', '').slice(0, 6)}${a}`.toUpperCase();
}

/** Foreground de token sem `#` (formato das regras do Monaco). */
function tokenColor(hex: string): string {
  return hex.replace('#', '').slice(0, 6).toUpperCase();
}

export function monacoColors(palette: Palette): Record<string, string> {
  const { preview, monaco } = palette;
  const accent = preview.accent;
  const background = preview.surface;
  /* O texto precisa continuar legível sobre o tint do highlight: reduz o alfa
     do accent até o foreground manter ≥ 4.5:1. */
  const textAlpha = (desired: number) => {
    let value = desired;
    while (value > 0.04) {
      if (contrastRatio(monaco.foreground, mix(background, accent, value)) >= 4.5) return value;
      value -= 0.01;
    }
    return 0.04;
  };
  const alpha = (value: number) => withAlpha(accent, textAlpha(value));
  const fill = (value: number) => withAlpha(accent, value);
  return {
    'editor.background': '#00000000',
    'editor.foreground': monaco.foreground,
    'editorCursor.foreground': monaco.cursor,
    'editor.lineHighlightBackground': alpha(0.06),
    'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': alpha(0.25),
    'editor.inactiveSelectionBackground': alpha(0.15),
    'editor.selectionHighlightBackground': alpha(0.15),
    'editor.wordHighlightBackground': alpha(0.12),
    'editor.findMatchBackground': alpha(0.3),
    'editor.findMatchBorder': monaco.cursor,
    'editor.findMatchHighlightBackground': alpha(0.18),
    'editor.findMatchHighlightBorder': withAlpha(monaco.cursor, 0.55),
    'editorGutter.background': '#00000000',
    'editorLineNumber.foreground': monaco.lineNumber,
    'editorLineNumber.activeForeground': monaco.cursor,
    'editorIndentGuide.background1': withAlpha(preview.muted, 0.28),
    'editorIndentGuide.activeBackground1': withAlpha(preview.muted, 0.5),
    'editorBracketMatch.background': alpha(0.18),
    'editorBracketMatch.border': fill(0.4),
    'editorWhitespace.foreground': withAlpha(preview.muted, 0.5),
    'editorOverviewRuler.border': '#00000000',
    'editorWidget.background': monaco.widgetBg,
    'editorWidget.border': monaco.widgetBorder,
    /* Monaco desenha `outline: 1px` no editor focado (e nos widgets) com
       `focusBorder`; sem esta chave o fallback é o azul #007FD4 do VS Code,
       que destoa do tema. Usa o accent da paleta, como o `--focus-ring`. */
    'focusBorder': withAlpha(accent, 0.8),
    'editorSuggestWidget.background': monaco.widgetBg,
    'editorSuggestWidget.border': monaco.widgetBorder,
    'editorSuggestWidget.selectedBackground': alpha(0.18),
    'editorSuggestWidget.highlightForeground': monaco.cursor,
    'editorHoverWidget.background': monaco.widgetBg,
    'editorHoverWidget.border': monaco.widgetBorder,
    'editorError.foreground': monaco.error,
    'editorError.border': '#00000000',
    'scrollbarSlider.background': fill(0.18),
    'scrollbarSlider.hoverBackground': fill(0.28),
    'scrollbarSlider.activeBackground': fill(0.4),
    'scrollbar.shadow': '#00000000',
    'minimap.background': '#00000000',
  };
}

export function buildMonacoTheme(palette: Palette): MonacoThemeData {
  return {
    base: palette.monaco.base,
    inherit: true,
    rules: [
      { token: '', foreground: tokenColor(palette.monaco.foreground) },
      { token: 'comment', foreground: tokenColor(palette.monaco.comment), fontStyle: 'italic' },
      { token: 'keyword', foreground: tokenColor(palette.monaco.keyword) },
      { token: 'operator', foreground: tokenColor(palette.monaco.operator) },
      { token: 'delimiter', foreground: tokenColor(palette.monaco.delimiter) },
      { token: 'string', foreground: tokenColor(palette.monaco.string) },
      { token: 'number', foreground: tokenColor(palette.monaco.number) },
      { token: 'predefined', foreground: tokenColor(palette.monaco.predefined) },
      { token: 'function', foreground: tokenColor(palette.monaco.predefined) },
      { token: 'type', foreground: tokenColor(palette.monaco.type) },
      { token: 'variable', foreground: tokenColor(palette.monaco.variable ?? palette.monaco.foreground) },
      { token: 'identifier', foreground: tokenColor(palette.monaco.foreground) },
    ],
    colors: monacoColors(palette),
  };
}

export function allMonacoThemes(): Array<{ id: string; data: MonacoThemeData }> {
  return [...PALETTES.dark, ...PALETTES.light].map(palette => ({
    id: monacoThemeId(palette.scheme, palette.id),
    data: buildMonacoTheme(palette),
  }));
}
