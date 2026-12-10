/* Preferências do OctoBase — schema versionado, defaults, migração e
   get/set/watch (docs/GUIDELINES.md).
   Persistência: localStorage.octobase.preferences (JSON).
   Legado: localStorage.querycraft.preferences e querycraft.theme
   ('dark' | 'light', vira modo explícito). */
import {
  isPaletteId,
  type ColorScheme,
  type PaletteId,
} from '../theme/palettes';
import {
  DEFAULT_DATA_FORMATS,
  normalizeDataFormats,
  type DataFormats,
} from '../services/dataFormats';
import { DEFAULT_KEYMAP, resolveKeymap, type CommandId } from '../services/keymap';

export type Theme = ColorScheme;
export type ThemeMode = 'system' | 'light' | 'dark';

export interface AppearancePreferences {
  mode: ThemeMode;
  darkPalette: PaletteId;
  lightPalette: PaletteId;
}

export interface BehaviorPreferences {
  /** Perguntar antes de COMMIT/ROLLBACK disparado pelos botões. */
  confirmCommitRollback: boolean;
  /** Debugger atravessa stops fora do schema alvo. */
  debugSkipExternal: boolean;
}

export interface Preferences {
  version: 4;
  appearance: AppearancePreferences;
  dataFormats: DataFormats;
  behavior: BehaviorPreferences;
  /** Keymap `commandId -> chords[]` (AGENTS.md §1.8). */
  keymap: Record<CommandId, string[]>;
}

export const STORAGE_KEY = 'octobase.preferences';
export const LEGACY_STORAGE_KEY = 'querycraft.preferences';
export const LEGACY_THEME_KEY = 'querycraft.theme';

export const DEFAULT_PREFERENCES: Preferences = Object.freeze({
  version: 4,
  appearance: Object.freeze({
    mode: 'system',
    darkPalette: 'default',
    lightPalette: 'default',
  }),
  dataFormats: DEFAULT_DATA_FORMATS,
  behavior: Object.freeze({
    confirmCommitRollback: false,
    debugSkipExternal: true,
  }),
  keymap: Object.freeze({ ...DEFAULT_KEYMAP }),
});

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

type Listener = (prefs: Preferences) => void;
const listeners = new Set<Listener>();

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

/** Normaliza qualquer entrada (inclusive legado/corrompida) para o schema atual. */
export function normalizePreferences(raw: unknown, legacyTheme?: string | null): Preferences {
  const version = raw && typeof raw === 'object' ? (raw as { version?: unknown }).version : null;
  /* Schema futuro: não rebaixa nem adivinha campos — cai nos defaults. */
  if (typeof version === 'number' && version > 4) return DEFAULT_PREFERENCES;

  const appearance = raw && typeof raw === 'object' ? (raw as { appearance?: unknown }).appearance : null;
  const stored = appearance && typeof appearance === 'object' ? (appearance as Record<string, unknown>) : null;
  const storedFormats =
    raw && typeof raw === 'object' ? (raw as { dataFormats?: unknown }).dataFormats : null;
  const storedBehavior =
    raw && typeof raw === 'object' ? (raw as { behavior?: unknown }).behavior : null;
  const storedKeymap =
    raw && typeof raw === 'object' ? (raw as { keymap?: unknown }).keymap : null;
  const behavior =
    storedBehavior && typeof storedBehavior === 'object'
      ? (storedBehavior as Record<string, unknown>)
      : null;

  const legacy = isTheme(legacyTheme) ? legacyTheme : null;
  const mode = isThemeMode(stored?.mode) ? stored.mode : (legacy ?? DEFAULT_PREFERENCES.appearance.mode);
  const darkPalette = isPaletteId('dark', stored?.darkPalette) ? stored.darkPalette : 'default';
  const lightPalette = isPaletteId('light', stored?.lightPalette) ? stored.lightPalette : 'default';

  return {
    version: 4,
    appearance: { mode, darkPalette, lightPalette },
    dataFormats: normalizeDataFormats(storedFormats),
    behavior: {
      confirmCommitRollback:
        typeof behavior?.confirmCommitRollback === 'boolean'
          ? behavior.confirmCommitRollback
          : DEFAULT_PREFERENCES.behavior.confirmCommitRollback,
      debugSkipExternal:
        typeof behavior?.debugSkipExternal === 'boolean'
          ? behavior.debugSkipExternal
          : DEFAULT_PREFERENCES.behavior.debugSkipExternal,
    },
    keymap: resolveKeymap(
      storedKeymap && typeof storedKeymap === 'object'
        ? (storedKeymap as Record<string, string[]>)
        : null,
    ),
  };
}

/** Resolve o scheme efetivo e a paleta do modo (system segue o SO). */
export function resolveTheme(
  prefs: Preferences,
  systemScheme: Theme,
): { scheme: Theme; palette: PaletteId } {
  const { mode, darkPalette, lightPalette } = prefs.appearance;
  const scheme: Theme = mode === 'system' ? systemScheme : mode;
  return { scheme, palette: scheme === 'dark' ? darkPalette : lightPalette };
}

export function loadPreferences(storage: StorageLike | null = defaultStorage()): Preferences {
  let legacy: string | null = null;
  try {
    legacy = storage?.getItem(LEGACY_THEME_KEY) ?? null;
  } catch {
    legacy = null;
  }

  let raw: unknown = null;
  let migratedFromLegacy = false;
  try {
    let text = storage?.getItem(STORAGE_KEY);
    if (!text) {
      text = storage?.getItem(LEGACY_STORAGE_KEY) ?? null;
      migratedFromLegacy = Boolean(text);
    }
    if (text) raw = JSON.parse(text);
  } catch {
    raw = null;
  }

  const prefs = normalizePreferences(raw, legacy);
  if (migratedFromLegacy) {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      /* modo privado / quota: a migração ocorre na próxima gravação */
    }
  }
  return prefs;
}

export function savePreferences(
  prefs: Preferences,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    /* Migração concluída: as chaves antigas não devem ressurgir se a nova sumir. */
    storage?.removeItem?.(LEGACY_THEME_KEY);
    storage?.removeItem?.(LEGACY_STORAGE_KEY);
  } catch {
    /* modo privado / quota: a preferência continua válida em memória */
  }
  for (const listener of listeners) listener(prefs);
}

/** Observa mudanças locais e de outras janelas (evento storage). */
export function watchPreferences(
  fn: Listener,
  storage: StorageLike | null = defaultStorage(),
): () => void {
  listeners.add(fn);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) fn(loadPreferences(storage));
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}
