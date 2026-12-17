/* Parser puro da Command Window: transforma a linha digitada em uma ação
   executável. Comandos SQL*Plus-like vêm do registro compartilhado; qualquer
   outro texto é SQL e segue intacto para o executor da sessão da aba. */
import { wrapExecStatement } from '../../electron/exec-wrap';
import { parseObjectTarget } from '../../electron/sqlDescribe';
import { findCommandWindowCommand } from './commandRegistry';
import type { ObjectRef } from '../types/objectRef';

export { parseObjectTarget };

export type CommandWindowTarget = Pick<ObjectRef, 'owner' | 'name' | 'subname'> & {
  owner: string;
  name: string;
};

export type CommandWindowAction =
  | { kind: 'empty' }
  | { kind: 'sql'; sql: string }
  | { kind: 'describe'; target: CommandWindowTarget }
  | { kind: 'setServerOutput'; enabled: boolean }
  | { kind: 'showServerOutput' }
  | { kind: 'prompt'; text: string }
  | { kind: 'clear' }
  | { kind: 'commit' }
  | { kind: 'rollback' }
  | { kind: 'help'; topic: string | null }
  | { kind: 'error'; message: string };

/** Primeira palavra sem caixa e o resto da linha preservado. */
function headAndRest(raw: string): { head: string; rest: string } {
  const match = /^(\S+)([\s\S]*)$/.exec(raw.trim());
  if (!match) return { head: '', rest: '' };
  return {
    head: match[1].replace(/;+$/, '').toLowerCase(),
    rest: match[2].replace(/^\s+/, ''),
  };
}

export function parseCommandWindowInput(raw: string): CommandWindowAction {
  const text = raw.trim();
  if (!text || /^;+$/.test(text)) return { kind: 'empty' };

  const { head, rest } = headAndRest(text);
  const command = findCommandWindowCommand(head);

  if (!command) return { kind: 'sql', sql: text };

  if (command.id === 'prompt') {
    return { kind: 'prompt', text: rest };
  }

  if (command.id === 'clear') {
    return /^;?$/.test(rest.trim()) ? { kind: 'clear' } : {
      kind: 'error',
      message: 'CLEAR não aceita argumentos.',
    };
  }

  if (command.id === 'commit' || command.id === 'rollback') {
    if (rest.trim() && rest.trim() !== ';') {
      return { kind: 'error', message: `${command.names[0].toUpperCase()} não aceita argumentos.` };
    }
    return { kind: command.id };
  }

  if (command.id === 'help') {
    const topic = rest.trim().replace(/;$/, '').trim();
    if (!topic) return { kind: 'help', topic: null };
    const found = findCommandWindowCommand(topic);
    if (!found) {
      return {
        kind: 'error',
        message: `Comando "${topic}" não encontrado. Use HELP para listar os comandos.`,
      };
    }
    return { kind: 'help', topic: found.id };
  }

  if (command.id === 'describe') {
    const targetText = rest.trim().replace(/;$/, '').trim();
    if (!targetText) {
      return { kind: 'error', message: 'Informe o objeto: DESCRIBE [owner.]objeto[.membro].' };
    }
    const target = parseObjectTarget(targetText);
    if (!target) {
      return { kind: 'error', message: `Objeto inválido para DESCRIBE: ${targetText}.` };
    }
    return { kind: 'describe', target };
  }

  if (command.id === 'exec') {
    const sql = wrapExecStatement(text);
    if (sql === text) {
      return { kind: 'error', message: 'EXEC sem corpo: informe a chamada da rotina.' };
    }
    return { kind: 'sql', sql };
  }

  if (command.id === 'set') {
    const match = /^serveroutput\s+(on|off)\s*;?\s*$/i.exec(rest);
    if (!match) {
      return {
        kind: 'error',
        message: 'SET não suportado nesta janela; use SET SERVEROUTPUT ON|OFF.',
      };
    }
    return { kind: 'setServerOutput', enabled: match[1].toLowerCase() === 'on' };
  }

  if (command.id === 'show') {
    if (/^serveroutput\s*;?\s*$/i.test(rest)) return { kind: 'showServerOutput' };
    return {
      kind: 'error',
      message: 'SHOW não suportado nesta janela; use SHOW SERVEROUTPUT.',
    };
  }

  return { kind: 'sql', sql: text };
}
