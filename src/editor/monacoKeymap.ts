/* Aplica o keymap central no Monaco. O editor consome a tecla antes do
   window, então cada comando do registro precisa de uma action com keybindings
   próprios (e a action é recriada quando a preferência muda). */
import type { CommandId } from '../services/keymap';

type MonacoApi = any;
type EditorApi = any;

const KEYCODES: Record<string, string> = {
  Enter: 'Enter',
  Escape: 'Escape',
  Space: 'Space',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'UpArrow',
  ArrowDown: 'DownArrow',
  ArrowLeft: 'LeftArrow',
  ArrowRight: 'RightArrow',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  ';': 'Semicolon',
  "'": 'Quote',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  '-': 'Minus',
  '=': 'Equal',
  '`': 'Backquote',
};

function monacoKeyCode(monaco: MonacoApi, key: string): number | null {
  const named = KEYCODES[key] ?? key;
  if (/^[A-Z]$/.test(named)) return monaco.KeyCode[`Key${named}`] ?? null;
  if (/^[0-9]$/.test(named)) return monaco.KeyCode[`Digit${named}`] ?? null;
  if (/^F\d{1,2}$/.test(named)) return monaco.KeyCode[named] ?? null;
  return monaco.KeyCode[named] ?? null;
}

export function chordToMonaco(monaco: MonacoApi, chord: string): number | null {
  const parts = String(chord ?? '').split('+');
  if (!parts.length) return null;
  const key = monacoKeyCode(monaco, parts[parts.length - 1]);
  if (key == null) return null;
  let binding = key;
  for (const modifier of parts.slice(0, -1)) {
    if (modifier === 'Ctrl') binding |= monaco.KeyMod.CtrlCmd;
    else if (modifier === 'Shift') binding |= monaco.KeyMod.Shift;
    else if (modifier === 'Alt') binding |= monaco.KeyMod.Alt;
    else return null;
  }
  return binding;
}

export type KeymapHandlers = Partial<Record<CommandId, () => void>>;

/** Cria as actions; devolve o dispose para trocar o keymap sem duplicar. */
export function installMonacoKeymap(
  monaco: MonacoApi,
  editor: EditorApi,
  keymap: Partial<Record<CommandId, readonly string[] | undefined>>,
  handlers: KeymapHandlers,
): () => void {
  /* `editor.getAction(id)` devolve InternalEditorAction, que não tem dispose;
     o descarte correto é o IDisposable retornado por `addAction`. */
  const disposables: Array<{ dispose(): void }> = [];
  for (const [commandId, handler] of Object.entries(handlers) as Array<
    [CommandId, (() => void) | undefined]
  >) {
    if (!handler) continue;
    const bindings = (keymap[commandId] ?? [])
      .map(chord => chordToMonaco(monaco, chord))
      .filter((binding): binding is number => binding != null);
    if (!bindings.length) continue;
    const id = `octobase.${commandId}`;
    const disposable = editor.addAction({
      id,
      label: commandId,
      keybindings: bindings,
      run: () => handler(),
    });
    if (disposable && typeof disposable.dispose === 'function') {
      disposables.push(disposable);
    } else {
      /* Fallback para implementações/fakes em que addAction não devolve o
         disposable: só descarta se o objeto realmente expuser dispose(). */
      const action = editor.getAction?.(id);
      if (action && typeof action.dispose === 'function') {
        disposables.push(action);
      }
    }
  }
  return () => {
    for (const disposable of disposables) {
      try {
        disposable.dispose();
      } catch {
        /* editor já descartado */
      }
    }
    disposables.length = 0;
  };
}
