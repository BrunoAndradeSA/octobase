/* Console da Command Window. Componente puro de apresentação: o App é dono da
   sessão e do executor; aqui só há transcript, entrada e atalhos de teclado. */
import { useEffect, useRef } from 'react';
import { IconPlay, IconStop, IconTerminal, IconTrash } from '../ui/icons';
import type { CommandWindowState } from './types';

export type CommandWindowProps = {
  state: CommandWindowState;
  connectionName: string;
  user: string;
  db: string;
  serverKilled: boolean;
  onInput: (value: string) => void;
  onRun: () => void;
  onClear: () => void;
  onHistory: (delta: -1 | 1) => void;
  onBreak: () => void;
};

export function CommandWindow({
  state,
  connectionName,
  user,
  db,
  serverKilled,
  onInput,
  onRun,
  onClear,
  onHistory,
  onBreak,
}: CommandWindowProps) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const outputRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const output = outputRef.current;
    if (output) output.scrollTop = output.scrollHeight;
  }, [state.lines.length, state.busy]);

  const disabled = state.busy || serverKilled;
  return (
    <section className="command" aria-label="Command Window">
      <header className="command__bar">
        <span className="command__title">
          <IconTerminal size={14} />
          Command Window
        </span>
        <span className="command__session" title="Sessão própria desta aba">
          {connectionName} · {user}@{db}
        </span>
        <span
          className={`command__serverout${state.serverOutput ? ' is-on' : ''}`}
          title="SET SERVEROUTPUT — controla a exibição de DBMS_OUTPUT"
        >
          SERVEROUTPUT {state.serverOutput ? 'ON' : 'OFF'}
        </span>
      </header>

      <div
        className="command__output"
        ref={outputRef}
        role="log"
        aria-live="polite"
        aria-label="Saída de comandos"
      >
        {state.lines.map(line => (
          <pre
            key={line.id}
            className={`command__line command__line--${line.tone}`}
          >
            {line.tone === 'input' ? `SQL> ${line.text}` : line.text}
          </pre>
        ))}
        {state.busy && (
          <div className="command__busy" role="status">
            Executando…
          </div>
        )}
      </div>

      <form
        className="command__form"
        onSubmit={event => {
          event.preventDefault();
          if (!disabled) onRun();
        }}
      >
        <span className="command__prompt" aria-hidden="true">
          SQL&gt;
        </span>
        <textarea
          ref={inputRef}
          className="command__input"
          aria-label="Comando"
          rows={1}
          spellCheck={false}
          value={state.input}
          disabled={disabled}
          placeholder={
            serverKilled
              ? 'Sessão encerrada pelo servidor — abra uma nova aba.'
              : 'SQL, EXEC, DESCRIBE, SET, SHOW, PROMPT, CLEAR, COMMIT, ROLLBACK ou HELP…'
          }
          onChange={event => onInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              if (!disabled) onRun();
              return;
            }
            if (event.key === 'ArrowUp' && !state.input.includes('\n')) {
              event.preventDefault();
              onHistory(-1);
              return;
            }
            if (event.key === 'ArrowDown' && !state.input.includes('\n')) {
              event.preventDefault();
              onHistory(1);
            }
          }}
        />
        <button
          type="submit"
          className="btn btn--primary"
          disabled={disabled || !state.input.trim()}
          title="Executar (Enter; Shift+Enter quebra linha)"
        >
          <IconPlay size={13} />
          Executar
        </button>
        {state.busy && (
          <button
            type="button"
            className="btn btn--danger"
            onClick={onBreak}
            title="Cancelar a execução sem fechar a sessão (Shift+Esc)"
          >
            <IconStop size={13} />
            Parar
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost command__clear"
          onClick={onClear}
          title="Limpar transcript"
          aria-label="Limpar transcript"
        >
          <IconTrash size={13} />
        </button>
      </form>
    </section>
  );
}
