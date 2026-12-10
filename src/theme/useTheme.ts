/* Preferências de aparência do OctoBase.
   - Modo: 'system' | 'light' | 'dark' (system segue prefers-color-scheme e reage)
   - Paleta independente por modo (15 ids por modo: default + 14 alternativas)
   - Persiste em localStorage.octobase.preferences (ver src/preferences)
   - Aplica data-theme + data-theme-variant no <html>; o bootstrap do index.html
     repete a resolução antes do primeiro paint para evitar flash. */
import { useCallback, useEffect, useState } from 'react';
import {
  loadPreferences,
  resolveTheme,
  savePreferences,
  watchPreferences,
  type Preferences,
  type Theme,
} from '../preferences/preferences';
import { monacoThemeId, type PaletteId } from './palettes';

export type { Preferences, Theme, ThemeMode } from '../preferences/preferences';
export type { PaletteId } from './palettes';

function systemScheme(): Theme {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark';
}

export interface PreferencesController {
  /** Preferências efetivas: o rascunho da prévia, quando há um. */
  prefs: Preferences;
  /** Último valor persistido (base do "dirty" e do Cancelar). */
  saved: Preferences;
  scheme: Theme;
  palette: PaletteId;
  monacoTheme: string;
  /** Alias de scheme para os componentes que já falavam em tema claro/escuro. */
  theme: Theme;
  /** Prévia sem persistir (Aparência aplica ao vivo). */
  preview: (next: Preferences) => void;
  /** Persiste o rascunho atual. */
  apply: () => void;
  /** Descarta o rascunho e volta ao persistido. */
  cancel: () => void;
  /** Atalho sol/lua: fixa o modo explícito oposto ao resolvido. */
  toggle: () => void;
  /** Persiste uma preferência imediatamente (usado por toggles fora do diálogo). */
  set: (next: Preferences) => void;
}

export function usePreferences(): PreferencesController {
  const [saved, setSaved] = useState<Preferences>(loadPreferences);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [system, setSystem] = useState<Theme>(systemScheme);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setSystem(systemScheme());
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(
    () =>
      watchPreferences(next => {
        setSaved(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      }),
    [],
  );

  const prefs = draft ?? saved;
  const { scheme, palette } = resolveTheme(prefs, system);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = scheme;
    root.dataset.themeVariant = palette;
  }, [scheme, palette]);

  const preview = useCallback((next: Preferences) => {
    setDraft(next);
  }, []);

  const apply = useCallback(() => {
    const next = draft ?? saved;
    savePreferences(next);
    setSaved(next);
    setDraft(null);
  }, [draft, saved]);

  const cancel = useCallback(() => {
    setDraft(null);
  }, []);
  const set = useCallback((next: Preferences) => {
    savePreferences(next);
    setSaved(next);
    setDraft(null);
  }, []);

  const toggle = useCallback(() => {
    const next: Preferences = {
      ...prefs,
      appearance: { ...prefs.appearance, mode: scheme === 'dark' ? 'light' : 'dark' },
    };
    savePreferences(next);
    setSaved(next);
    setDraft(null);
  }, [prefs, scheme]);

  return {
    prefs,
    saved,
    scheme,
    palette,
    monacoTheme: monacoThemeId(scheme, palette),
    theme: scheme,
    preview,
    apply,
    cancel,
    toggle,
    set,
  };
}
