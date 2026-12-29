/* Keymap central `commandId -> chords[]` (AGENTS.md §1.8 / docs/GUIDELINES.md).
   Chords canônicos: `Ctrl+Shift+F10`, `Shift+Escape`, `F9`, `Ctrl+,`.
   O mapa é dado puro: App, Monaco, toolbars e Preferências consultam daqui. */
import { DEBUG_COMMANDS, chordText, type DebugCommandId } from '../debug/commands';

export type AppCommandId =
  | 'app.run'
  | 'app.explain'
  | 'app.save'
  | 'app.saveAs'
  | 'app.open'
  | 'app.recall'
  | 'app.settings'
  | 'app.commit'
  | 'app.rollback'
  | 'app.break'
  | 'app.newCommandWindow';

export type CommandId = AppCommandId | DebugCommandId;

export type CommandDef = {
  id: CommandId;
  label: string;
  group: 'Execução' | 'Documento' | 'Transação' | 'Aplicação' | 'Debug';
  defaultChords: string[];
};

export const APP_COMMANDS: CommandDef[] = [
  { id: 'app.run', label: 'Executar', group: 'Execução', defaultChords: ['Ctrl+Enter'] },
  { id: 'app.explain', label: 'Explicar plano', group: 'Execução', defaultChords: ['Ctrl+Shift+E'] },
  { id: 'app.break', label: 'Break (interromper execução)', group: 'Execução', defaultChords: ['Shift+Escape'] },
  { id: 'app.save', label: 'Salvar SQL', group: 'Documento', defaultChords: ['Ctrl+S'] },
  { id: 'app.saveAs', label: 'Salvar SQL como', group: 'Documento', defaultChords: ['Ctrl+Shift+S'] },
  { id: 'app.open', label: 'Abrir SQL', group: 'Documento', defaultChords: ['Ctrl+O'] },
  { id: 'app.recall', label: 'Recall (histórico)', group: 'Documento', defaultChords: ['Ctrl+E'] },
  { id: 'app.commit', label: 'Commit', group: 'Transação', defaultChords: ['Ctrl+Shift+F10'] },
  { id: 'app.rollback', label: 'Rollback', group: 'Transação', defaultChords: ['Ctrl+Shift+F11'] },
  { id: 'app.settings', label: 'Preferências', group: 'Aplicação', defaultChords: ['Ctrl+,'] },
  {
    id: 'app.newCommandWindow',
    label: 'Nova Command Window',
    group: 'Aplicação',
    defaultChords: ['Ctrl+Shift+N'],
  },
  ...DEBUG_COMMANDS.map(command => ({
    id: command.id,
    label: command.label,
    group: 'Debug' as const,
    defaultChords: [chordText(command.chord)],
  })),
];

export const DEFAULT_KEYMAP: Record<CommandId, string[]> = APP_COMMANDS.reduce(
  (map, command) => {
    map[command.id] = [...command.defaultChords];
    return map;
  },
  {} as Record<CommandId, string[]>,
);

const KEY_NAMES: Record<string, string> = {
  esc: 'Escape',
  escape: 'Escape',
  del: 'Delete',
  delete: 'Delete',
  ins: 'Insert',
  insert: 'Insert',
  space: 'Space',
  spacebar: 'Space',
  pgup: 'PageUp',
  pgdn: 'PageDown',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  home: 'Home',
  end: 'End',
};

function normalizeKey(raw: string): string | null {
  const key = String(raw ?? '').trim();
  if (!key) return null;
  const lower = key.toLowerCase();
  if (KEY_NAMES[lower]) return KEY_NAMES[lower];
  if (/^f\d{1,2}$/i.test(key)) return key.toUpperCase();
  if (key.length === 1) {
    if (key === '+') return null;
    return key.toUpperCase();
  }
  if (/^arrow(up|down|left|right)$/i.test(key)) {
    return `Arrow${key.slice(5).replace(/^./, c => c.toUpperCase())}`;
  }
  if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase();
  return KEY_NAMES[lower] ?? (key.replace(/^./, c => c.toUpperCase()));
}

function modifierFlags(parts: string[]): { ctrl: boolean; alt: boolean; shift: boolean } {
  let ctrl = false;
  let alt = false;
  let shift = false;
  for (const part of parts) {
    const token = part.toLowerCase();
    if (token === 'ctrl' || token === 'control' || token === 'cmd' || token === 'command' || token === 'meta') {
      ctrl = true;
    } else if (token === 'alt' || token === 'option') {
      alt = true;
    } else if (token === 'shift') {
      shift = true;
    }
  }
  return { ctrl, alt, shift };
}

/** Normaliza para a forma canônica ou null quando não há tecla válida. */
export function normalizeChord(chord: string): string | null {
  const parts = String(chord ?? '').split('+').map(part => part.trim());
  if (parts.length < 1) return null;
  const key = normalizeKey(parts[parts.length - 1] ?? '');
  if (!key) return null;
  const { ctrl, alt, shift } = modifierFlags(parts.slice(0, -1));
  return [ctrl ? 'Ctrl' : '', alt ? 'Alt' : '', shift ? 'Shift' : '', key]
    .filter(Boolean)
    .join('+');
}

export type KeyEventLike = {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
};

/** Chord canônico do evento; null para teclas modificadoras isoladas. */
export function eventChord(event: KeyEventLike): string | null {
  const key = normalizeKey(String(event.key ?? ''));
  if (!key || ['Control', 'Shift', 'Alt', 'Meta', 'CapsLock'].includes(key)) return null;
  const ctrl = Boolean(event.ctrlKey || event.metaKey);
  return [ctrl ? 'Ctrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key]
    .filter(Boolean)
    .join('+');
}

/** Mescla defaults com overrides válidos; comando desconhecido é ignorado. */
export function resolveKeymap(
  overrides: Record<string, string[]> | null | undefined,
): Record<CommandId, string[]> {
  const out = {} as Record<CommandId, string[]>;
  for (const command of APP_COMMANDS) {
    const candidate = overrides?.[command.id];
    if (!Array.isArray(candidate)) {
      out[command.id] = [...DEFAULT_KEYMAP[command.id]];
      continue;
    }
    const chords: string[] = [];
    for (const chord of candidate) {
      const normalized = normalizeChord(String(chord));
      if (normalized && !chords.includes(normalized)) chords.push(normalized);
    }
    out[command.id] = chords;
  }
  return out;
}

/** Comando cujo chord bate com o evento, na ordem do registro. */
export function commandForEvent(
  event: KeyEventLike,
  keymap: Record<CommandId, string[]>,
): CommandId | null {
  const chord = eventChord(event);
  if (!chord) return null;
  for (const command of APP_COMMANDS) {
    if (keymap[command.id]?.includes(chord)) return command.id;
  }
  return null;
}

export type KeymapConflict = { chord: string; commands: CommandId[] };

export function detectConflicts(
  keymap: Record<CommandId, string[]>,
): KeymapConflict[] {
  const byChord = new Map<string, CommandId[]>();
  for (const command of APP_COMMANDS) {
    for (const chord of keymap[command.id] ?? []) {
      const list = byChord.get(chord) ?? [];
      list.push(command.id);
      byChord.set(chord, list);
    }
  }
  return [...byChord.entries()]
    .filter(([, commands]) => {
      if (commands.length <= 1) return false;
      /* F9 é Start quando idle e Continue quando suspenso: mesmo chord, estados
         mutuamente exclusivos — não é conflito real. */
      const onlyStartContinue = commands.every(
        id => id === 'debug.start' || id === 'debug.continue',
      );
      return !onlyStartContinue;
    })
    .map(([chord, commands]) => ({ chord, commands }));
}

/** Texto para `<kbd>`/tooltips (o chord já é a forma canônica). */
export function chordLabel(chord: string | null | undefined): string {
  return chord ? String(chord) : '';
}

export function commandLabel(id: CommandId): string {
  return APP_COMMANDS.find(command => command.id === id)?.label ?? id;
}
