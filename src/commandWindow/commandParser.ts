/* Parser puro da Command Window: transforma a linha digitada em uma ação
   executável. Comandos SQL*Plus-like vêm do registro compartilhado; qualquer
   outro texto é SQL e segue intacto para o executor da sessão da aba. */
import { wrapExecStatement } from '../../electron/exec-wrap';
import { findCommandWindowCommand } from './commandRegistry';
import type { ObjectRef } from '../types/objectRef';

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

type ParsedPart = { text: string; quoted: boolean };

/** Divide `owner.objeto.membro` respeitando identificadores citados com `""`.
    Devolve null para mais de três partes ou sintaxe inválida. */
function splitObjectParts(text: string): ParsedPart[] | null {
  const parts: ParsedPart[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) return null;
    const ch = text[i];
    if (ch === '"') {
      i++;
      let value = '';
      let closed = false;
      while (i < text.length) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        value += text[i];
        i++;
      }
      if (!closed || !value) return null;
      parts.push({ text: value, quoted: true });
    } else {
      const start = i;
      while (i < text.length && /[A-Za-z0-9_$#]/.test(text[i])) i++;
      if (i === start) return null;
      parts.push({ text: text.slice(start, i).toUpperCase(), quoted: false });
    }
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) break;
    if (text[i] !== '.') return null;
    i++;
  }
  return parts.length >= 1 && parts.length <= 3 ? parts : null;
}

/** Resolve o alvo de DESCRIBE no vocabulário do ObjectRef. Sem owner explícito
    o chamador usa o schema da sessão; aqui só preservamos o que foi digitado. */
export function parseObjectTarget(text: string): CommandWindowTarget | null {
  const parts = splitObjectParts(text.trim());
  if (!parts) return null;
  if (parts.length === 1) {
    return { owner: '', name: parts[0].text };
  }
  if (parts.length === 2) {
    return { owner: parts[0].text, name: parts[1].text };
  }
  return {
    owner: parts[0].text,
    name: parts[1].text,
    subname: parts[2].text,
  };
}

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
