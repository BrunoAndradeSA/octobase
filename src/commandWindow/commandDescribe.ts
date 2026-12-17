/* DESCRIBE da Command Window. Não conhece IPC: recebe um executor injetado e
   devolve linhas de transcript a partir do mesmo resultado estruturado usado
   pela SQL Window (electron/sqlDescribe.ts). */
import { formatCommandTable, type CommandOutputLine } from './commandFormat';
import type { CommandWindowTarget } from './commandParser';
import { describeTarget, type DescribeExecutor as SharedDescribeExecutor } from '../../electron/sqlDescribe';

export type DescribeRow = Record<string, any>;
export type DescribeExecutor = SharedDescribeExecutor;

function tableLines(columns: string[], rows: DescribeRow[]): CommandOutputLine[] {
  return formatCommandTable(columns, rows).map(text => ({ tone: 'output', text }));
}

export async function describeObject(
  exec: DescribeExecutor,
  target: CommandWindowTarget,
  currentUser: string,
): Promise<CommandOutputLine[]> {
  const result = await describeTarget(exec, target, currentUser);
  if (result.missing) {
    return [{ tone: 'error', text: `Objeto ${result.label} não encontrado.` }];
  }

  const lines: CommandOutputLine[] = [
    { tone: 'meta', text: `DESCRIBE ${result.label} — ${result.objectType}` },
  ];
  if (!result.rows.length) {
    lines.push({ tone: 'meta', text: result.emptyText ?? '(sem linhas)' });
  } else {
    lines.push(...tableLines(result.columns, result.rows));
  }
  return lines;
}
