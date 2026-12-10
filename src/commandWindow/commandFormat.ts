/* Formatação textual da Command Window. Puro: recebe o resultado que o main
   devolveu e produz linhas de transcript, sem React/Electron. */
import {
  statementFeedback,
  type StatementOutcome,
} from '../services/statementFeedback';

export type CommandOutputTone = 'output' | 'error' | 'meta';

export type CommandOutputLine = {
  tone: CommandOutputTone;
  text: string;
};

export type CommandStatementLike = {
  ok: boolean;
  error?: string;
  columns?: string[];
  rows?: Array<Record<string, unknown> | unknown[]>;
  rowsAffected?: number;
  outcome?: StatementOutcome;
  output?: { lines: string[]; capped: boolean };
  more?: boolean;
};

const MAX_CELL = 80;
const MAX_COLUMN = 40;

function cellText(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (value instanceof Uint8Array) return `[${value.length} bytes]`;
  try {
    const json = JSON.stringify(value);
    return json ?? String(value);
  } catch {
    return String(value);
  }
}

function clip(value: string, width: number): string {
  if (value.length <= width) return value.padEnd(width);
  return `${value.slice(0, Math.max(0, width - 1))}…`;
}

function rowCell(row: Record<string, unknown> | unknown[], column: string, index: number): unknown {
  if (Array.isArray(row)) return row[index];
  return row?.[column];
}

/** Tabela alinhada em texto (cabeçalho, separador e linhas), com corte visual
    por célula para o console não estourar a largura da janela. */
export function formatCommandTable(
  columns: string[],
  rows: Array<Record<string, unknown> | unknown[]>,
): string[] {
  const cells = rows.map(row =>
    columns.map((column, index) => {
      const text = cellText(rowCell(row, column, index)).replace(/\s+/g, ' ');
      return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL - 1)}…` : text;
    }),
  );
  const widths = columns.map((column, index) =>
    Math.min(
      MAX_COLUMN,
      Math.max(column.length, ...cells.map(line => line[index].length), 1),
    ),
  );
  const render = (values: string[]) =>
    values.map((value, index) => clip(value, widths[index])).join(' ').trimEnd();
  return [render(columns), render(widths.map(width => '-'.repeat(width))), ...cells.map(render)];
}

/** Linhas de transcript de um statement executado. `serverOutput` reflete o
    SET SERVEROUTPUT: OFF esconde a captura, mas nunca a mensagem de erro. */
export function formatStatementOutput(
  statement: CommandStatementLike,
  options: { serverOutput?: boolean } = {},
): CommandOutputLine[] {
  if (!statement.ok) {
    return [{ tone: 'error', text: `Erro: ${statement.error ?? 'falha desconhecida'}` }];
  }

  const lines: CommandOutputLine[] = [];
  const rows = statement.rows ?? [];
  if (statement.columns?.length) {
    if (rows.length) {
      for (const text of formatCommandTable(statement.columns, rows)) {
        lines.push({ tone: 'output', text });
      }
      const suffix = statement.more
        ? ' — (mais linhas; abra a SQL Window para paginar).'
        : '.';
      lines.push({
        tone: 'meta',
        text: `${rows.length} linha(s) retornada(s)${suffix}`,
      });
    } else {
      lines.push({ tone: 'meta', text: '(0 linha(s) retornada(s))' });
    }
  } else if (typeof statement.rowsAffected === 'number') {
    lines.push({ tone: 'meta', text: `${statement.rowsAffected} linha(s) afetada(s).` });
  }

  if (options.serverOutput && statement.output?.lines.length) {
    for (const text of statement.output.lines) {
      lines.push({ tone: 'output', text });
    }
    if (statement.output.capped) {
      lines.push({ tone: 'meta', text: '(saída truncada pelo limite de linhas)' });
    }
  }

  const feedback = statementFeedback(statement);
  if (feedback) {
    lines.push({ tone: 'output', text: feedback.title });
    if (feedback.detail && feedback.detail !== feedback.title) {
      lines.push({ tone: 'meta', text: feedback.detail });
    }
  }

  return lines;
}
