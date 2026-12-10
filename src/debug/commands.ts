/* Registro central dos comandos de debug (P1 / FR-9).

   O PRD-003 registra os comandos como **dados** (`commandId -> chords[]`) e a
   resolução por estado da aba. O binding global (window/Monaco) é do PRD-004,
   conforme `GUIDELINES.md` §4: até lá nenhum atalho de debug é registrado.
   Componentes usam os títulos daqui — nada de `F9` hardcoded na UI. */

import type { DebugStatus } from './programDebug';

export type DebugCommandId =
  | 'debug.start'
  | 'debug.continue'
  | 'debug.stepOver'
  | 'debug.stepInto'
  | 'debug.stepOut'
  | 'debug.stop'
  | 'debug.toggleBreakpoint';

/** Quando o comando é válido; F9 muda de Start para Continue pelo estado. */
export type DebugCommandWhen = 'idle' | 'suspended' | 'active' | 'always';

export type CommandChord = {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
};

export type DebugCommand = {
  id: DebugCommandId;
  label: string;
  chord: CommandChord;
  when: DebugCommandWhen;
};

export const DEBUG_COMMANDS: DebugCommand[] = [
  { id: 'debug.start', label: 'Iniciar', chord: { key: 'F9' }, when: 'idle' },
  { id: 'debug.continue', label: 'Continuar', chord: { key: 'F9' }, when: 'suspended' },
  { id: 'debug.stepOver', label: 'Step Over', chord: { key: 'F10' }, when: 'suspended' },
  { id: 'debug.stepInto', label: 'Step Into', chord: { key: 'F11' }, when: 'suspended' },
  {
    id: 'debug.stepOut',
    label: 'Step Out',
    chord: { key: 'F11', shift: true },
    when: 'suspended',
  },
  {
    id: 'debug.stop',
    label: 'Stop',
    chord: { key: 'F5', shift: true },
    when: 'active',
  },
  {
    id: 'debug.toggleBreakpoint',
    label: 'Alternar breakpoint',
    chord: { key: 'B', ctrl: true },
    when: 'always',
  },
];

/** Keymap central `commandId -> chords[]` (AGENTS.md): a UI/binding consulta
    este mapa, não o array de metadados. */
export const DEBUG_KEYMAP: Record<DebugCommandId, CommandChord[]> =
  DEBUG_COMMANDS.reduce(
    (map, command) => {
      (map[command.id] ??= []).push(command.chord);
      return map;
    },
    {} as Record<DebugCommandId, CommandChord[]>,
  );

export type CommandKeyEvent = {
  key: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
};

function normalizeKey(key: string): string {
  return key.length === 1 ? key.toUpperCase() : key;
}

function chordMatches(chord: CommandChord, event: CommandKeyEvent): boolean {
  return (
    normalizeKey(String(event.key ?? '')) === normalizeKey(chord.key) &&
    Boolean(event.ctrlKey) === Boolean(chord.ctrl) &&
    Boolean(event.shiftKey) === Boolean(chord.shift) &&
    Boolean(event.altKey) === Boolean(chord.alt) &&
    Boolean(event.metaKey) === Boolean(chord.meta)
  );
}

export function debugCommandApplies(when: DebugCommandWhen, status: DebugStatus): boolean {
  if (when === 'always') return true;
  if (when === 'idle') {
    return status === 'idle' || status === 'ended' || status === 'error';
  }
  if (when === 'suspended') return status === 'suspended';
  return status === 'starting' || status === 'running' || status === 'suspended';
}

/** Resolve o comando do registro para a tecla e o estado atuais. */
export function resolveDebugCommand(
  event: CommandKeyEvent,
  status: DebugStatus,
): DebugCommandId | null {
  for (const command of DEBUG_COMMANDS) {
    if (!debugCommandApplies(command.when, status)) continue;
    for (const chord of DEBUG_KEYMAP[command.id] ?? []) {
      if (chordMatches(chord, event)) return command.id;
    }
  }
  return null;
}

/** Resolve um chord canônico (`F9`, `Ctrl+F9`) contra o keymap central. */
export function resolveDebugChord(
  chord: string | null,
  status: DebugStatus,
  keymap?: DebugKeymap,
): DebugCommandId | null {
  if (!chord) return null;
  for (const command of DEBUG_COMMANDS) {
    if (!debugCommandApplies(command.when, status)) continue;
    const chords = keymap
      ? keymap[command.id] ?? []
      : (DEBUG_KEYMAP[command.id]?.map(chordText) ?? [chordText(command.chord)]);
    if (chords.includes(chord)) return command.id;
  }
  return null;
}

export function chordText(chord: CommandChord): string {
  const parts: string[] = [];
  if (chord.ctrl) parts.push('Ctrl');
  if (chord.meta) parts.push('Meta');
  if (chord.alt) parts.push('Alt');
  if (chord.shift) parts.push('Shift');
  parts.push(normalizeKey(chord.key));
  return parts.join('+');
}

/** Nome do `monaco.KeyCode` para o chord (`F9`, `KeyB`, ...). */
export function monacoKeyName(chord: CommandChord): string {
  const key = normalizeKey(chord.key);
  if (/^F\d{1,2}$/.test(key)) return key;
  if (key.length === 1) return `Key${key}`;
  return key;
}

/** Chords resolvidos pelo keymap central; ausente = usa os defaults do registro. */
export type DebugKeymap = Readonly<Record<string, readonly string[] | undefined>>;

/** Título pronto para botões/tooltips: `Iniciar (F9)`. */
export function debugCommandTitle(id: DebugCommandId, keymap?: DebugKeymap): string {
  const command = DEBUG_COMMANDS.find((item) => item.id === id);
  if (!command) return id;
  const shortcut = debugCommandShortcut(id, keymap);
  return shortcut ? `${command.label} (${shortcut})` : command.label;
}

/** Atalho legível para o badge `<kbd>` do botão (ex.: `Shift+F11`).
    Com o keymap central, respeita o chord customizado; `[]` desativa o badge. */
export function debugCommandShortcut(id: DebugCommandId, keymap?: DebugKeymap): string {
  if (keymap && Object.prototype.hasOwnProperty.call(keymap, id)) {
    return keymap[id]?.[0] ?? '';
  }
  const command = DEBUG_COMMANDS.find((item) => item.id === id);
  if (!command) return '';
  return chordText(DEBUG_KEYMAP[id]?.[0] ?? command.chord);
}
