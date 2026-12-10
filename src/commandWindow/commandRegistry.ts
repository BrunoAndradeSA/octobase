/* Registro único dos comandos da Command Window. O parser, o HELP e a UI
   consultam esta tabela; nomes e aliases são comparados sem caixa. Módulo puro,
   sem Electron/DOM. */

export type CommandWindowCommandId =
  | 'help'
  | 'describe'
  | 'exec'
  | 'set'
  | 'show'
  | 'prompt'
  | 'clear'
  | 'commit'
  | 'rollback';

export type CommandWindowCommand = {
  id: CommandWindowCommandId;
  /** Primeiro nome é o canônico; os demais são aliases aceitos. */
  names: string[];
  usage: string;
  summary: string;
};

export const COMMAND_WINDOW_COMMANDS: readonly CommandWindowCommand[] = [
  {
    id: 'help',
    names: ['help', '?'],
    usage: 'HELP [comando]',
    summary: 'Lista os comandos disponíveis ou detalha um comando.',
  },
  {
    id: 'describe',
    names: ['describe', 'desc'],
    usage: 'DESCRIBE [owner.]objeto[.membro]',
    summary: 'Mostra colunas de uma tabela/view ou a assinatura de uma rotina.',
  },
  {
    id: 'exec',
    names: ['exec', 'execute'],
    usage: 'EXEC rotina(args)',
    summary: 'Executa uma rotina PL/SQL como bloco anônimo.',
  },
  {
    id: 'set',
    names: ['set'],
    usage: 'SET SERVEROUTPUT ON|OFF',
    summary: 'Liga ou desliga a captura de DBMS_OUTPUT nas próximas execuções.',
  },
  {
    id: 'show',
    names: ['show'],
    usage: 'SHOW SERVEROUTPUT',
    summary: 'Mostra o estado atual da captura de DBMS_OUTPUT.',
  },
  {
    id: 'prompt',
    names: ['prompt', 'pro'],
    usage: 'PROMPT texto',
    summary: 'Escreve texto no transcript sem executar SQL.',
  },
  {
    id: 'clear',
    names: ['clear', 'cls'],
    usage: 'CLEAR',
    summary: 'Limpa o transcript da Command Window.',
  },
  {
    id: 'commit',
    names: ['commit', 'com'],
    usage: 'COMMIT',
    summary: 'Confirma a transação da sessão desta aba.',
  },
  {
    id: 'rollback',
    names: ['rollback', 'roll'],
    usage: 'ROLLBACK',
    summary: 'Desfaz a transação da sessão desta aba.',
  },
];

const BY_NAME = new Map<string, CommandWindowCommand>();
for (const command of COMMAND_WINDOW_COMMANDS) {
  for (const name of command.names) BY_NAME.set(name.toLowerCase(), command);
}

export function findCommandWindowCommand(name: string): CommandWindowCommand | undefined {
  return BY_NAME.get(name.trim().toLowerCase());
}

/** Texto do HELP. Sem tópico lista o registro inteiro; com tópico/alias mostra
    uso, resumo e aliases do mesmo registro usado pelo parser. */
export function commandWindowHelp(topic: string | null): string[] {
  if (topic) {
    const command = findCommandWindowCommand(topic);
    if (!command) return [`Comando "${topic}" não encontrado.`];
    return [
      command.usage,
      command.summary,
      `Aliases: ${command.names.join(', ')}`,
    ];
  }
  return [
    'Comandos disponíveis:',
    ...COMMAND_WINDOW_COMMANDS.map(
      command => `  ${command.usage.padEnd(42)} ${command.summary}`,
    ),
  ];
}
