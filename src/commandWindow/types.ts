/* Estado persistido por aba da Command Window. Vive no SessionTab para o
   transcript e o rascunho sobreviverem à troca de abas; o histórico é apenas
   em memória da sessão. */
import type { CommandOutputTone } from './commandFormat';

export type CommandWindowLineTone = 'input' | CommandOutputTone;

export type CommandWindowLine = {
  id: number;
  tone: CommandWindowLineTone;
  text: string;
};

export const COMMAND_TRANSCRIPT_CAP = 1000;

export type CommandWindowState = {
  lines: CommandWindowLine[];
  input: string;
  history: string[];
  /** null = rascunho novo; índice em `history` = entrada exibida. */
  historyIndex: number | null;
  busy: boolean;
  serverOutput: boolean;
  /** Sequência das linhas; monotônica por aba. */
  seq: number;
  /** true quando o transcript foi cortado no teto de linhas. */
  truncated?: boolean;
};

export function capCommandLines(lines: CommandWindowLine[]): {
  lines: CommandWindowLine[];
  truncated: boolean;
} {
  if (lines.length <= COMMAND_TRANSCRIPT_CAP) return { lines, truncated: false };
  return { lines: lines.slice(-COMMAND_TRANSCRIPT_CAP), truncated: true };
}

export function emptyCommandWindowState(): CommandWindowState {
  return {
    lines: [],
    input: '',
    history: [],
    historyIndex: null,
    busy: false,
    serverOutput: false,
    seq: 0,
    truncated: false,
  };
}
