/* Preferências — Atalhos. O mapa é `commandId -> chords[]`; o usuário captura
   a próxima tecla, pode desativar (Backspace) e vê conflitos imediatamente. */
import { useEffect, useState } from 'react';
import {
  APP_COMMANDS,
  chordLabel,
  detectConflicts,
  eventChord,
  type CommandId,
} from '../services/keymap';

type Props = {
  keymap: Record<CommandId, string[]>;
  onChange: (keymap: Record<CommandId, string[]>) => void;
};

export function ShortcutsPage({ keymap, onChange }: Props) {
  const [capturing, setCapturing] = useState<CommandId | null>(null);
  const conflicts = detectConflicts(keymap);
  const conflictById = new Map<CommandId, string>();
  for (const conflict of conflicts) {
    for (const command of conflict.commands) {
      conflictById.set(command, `Conflito: ${conflict.chord}`);
    }
  }

  useEffect(() => {
    if (!capturing) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCapturing(null);
        return;
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        onChange({ ...keymap, [capturing]: [] });
        setCapturing(null);
        return;
      }
      const chord = eventChord(event);
      if (!chord) return; // só modificador: continua capturando
      onChange({ ...keymap, [capturing]: [chord] });
      setCapturing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, keymap, onChange]);

  const reset = (id: CommandId) => {
    const command = APP_COMMANDS.find(item => item.id === id);
    if (!command) return;
    onChange({ ...keymap, [id]: [...command.defaultChords] });
  };

  return (
    <>
      <header className="settings__intro">
        <h2 className="settings__title">Atalhos</h2>
        <p className="settings__lede">
          Clique em <strong>Alterar</strong> e pressione a combinação. Backspace desativa;
          Escape cancela. Conflitos são destacados abaixo.
        </p>
      </header>
      {conflicts.length > 0 && (
        <div className="notice notice--warn" role="alert">
          {conflicts.length} conflito(s) de atalho — revise os comandos destacados.
        </div>
      )}
      <div className="shortcuts-list">
        {(['Execução', 'Documento', 'Transação', 'Aplicação', 'Debug'] as const).map(group => (
          <section className="settings__section" key={group}>
            <div className="settings__section-head">
              <h3 className="settings__h3">{group}</h3>
            </div>
            {APP_COMMANDS.filter(command => command.group === group).map(command => {
              const chords = keymap[command.id] ?? [];
              const conflict = conflictById.get(command.id);
              return (
                <div className="shortcut-row" key={command.id}>
                  <span className="shortcut-row__label">{command.label}</span>
                  <span className="shortcut-row__chords">
                    {chords.length ? (
                      chords.map(chord => <kbd className="kbd" key={chord}>{chordLabel(chord)}</kbd>)
                    ) : (
                      <span className="shortcut-row__off">desativado</span>
                    )}
                  </span>
                  {conflict && <span className="shortcut-row__conflict">{conflict}</span>}
                  <button
                    type="button"
                    className="btn btn--ghost btn--compact"
                    onClick={() => setCapturing(command.id)}
                  >
                    {capturing === command.id ? 'Pressione a tecla…' : 'Alterar'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--compact"
                    onClick={() => reset(command.id)}
                  >
                    Restaurar
                  </button>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </>
  );
}
