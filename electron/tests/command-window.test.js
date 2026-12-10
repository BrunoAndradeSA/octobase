/** Testes do registro e do parser puro da Command Window.
 *  Rodar via: npm run test:command-window (compila em .tmp/commandwindow). */
'use strict';
const assert = require('assert');
const {
  COMMAND_WINDOW_COMMANDS,
  findCommandWindowCommand,
} = require('../../.tmp/commandwindow/src/commandWindow/commandRegistry.js');
const {
  parseCommandWindowInput,
  parseObjectTarget,
} = require('../../.tmp/commandwindow/src/commandWindow/commandParser.js');

/* SQL é o modo default: o texto passa intacto para o executor da sessão. */
assert.deepStrictEqual(parseCommandWindowInput('select * from dual;'), {
  kind: 'sql',
  sql: 'select * from dual;',
});
assert.deepStrictEqual(parseCommandWindowInput('  '), { kind: 'empty' });

/* DESCRIBE usa ObjectRef: owner/name/subname normalizados como o dicionário. */
assert.deepStrictEqual(parseCommandWindowInput('desc scott.emp'), {
  kind: 'describe',
  target: { owner: 'SCOTT', name: 'EMP' },
});
assert.deepStrictEqual(parseCommandWindowInput('describe app.pkg.run'), {
  kind: 'describe',
  target: { owner: 'APP', name: 'PKG', subname: 'RUN' },
});
assert.deepStrictEqual(parseCommandWindowInput('describe "Mixed"."Tab"'), {
  kind: 'describe',
  target: { owner: 'Mixed', name: 'Tab' },
});
assert.deepStrictEqual(parseObjectTarget('"A""B".x'), {
  owner: 'A"B',
  name: 'X',
});
assert.strictEqual(parseObjectTarget('scott.emp.extra.part'), null);
assert.match(parseCommandWindowInput('describe').message, /DESCRIBE/);

/* EXEC vira bloco PL/SQL anônimo pelo mesmo wrap do SQL Window. */
assert.deepStrictEqual(parseCommandWindowInput('exec pkg.proc(1)'), {
  kind: 'sql',
  sql: 'begin\npkg.proc(1);\nend;',
});
assert.deepStrictEqual(parseCommandWindowInput('execute pkg.proc(1);'), {
  kind: 'sql',
  sql: 'begin\npkg.proc(1);\nend;',
});
assert.match(parseCommandWindowInput('exec').message, /EXEC/);

/* Comandos SET/SHOW de SERVEROUTPUT controlam a saída por execução. */
assert.deepStrictEqual(parseCommandWindowInput('set serveroutput on'), {
  kind: 'setServerOutput',
  enabled: true,
});
assert.deepStrictEqual(parseCommandWindowInput('SET SERVEROUTPUT OFF'), {
  kind: 'setServerOutput',
  enabled: false,
});
assert.match(parseCommandWindowInput('set serveroutput maybe').message, /ON|OFF/);
assert.match(parseCommandWindowInput('set linesize 200').message, /SET/);
assert.deepStrictEqual(parseCommandWindowInput('show serveroutput'), {
  kind: 'showServerOutput',
});

/* PROMPT imprime o resto da linha; CLEAR limpa o transcript. */
assert.deepStrictEqual(parseCommandWindowInput('prompt Olá, mundo'), {
  kind: 'prompt',
  text: 'Olá, mundo',
});
assert.deepStrictEqual(parseCommandWindowInput('clear'), { kind: 'clear' });
assert.deepStrictEqual(parseCommandWindowInput('cls'), { kind: 'clear' });

/* COMMIT/ROLLBACK agem na sessão da aba, nunca numa conexão global. */
assert.deepStrictEqual(parseCommandWindowInput('commit'), { kind: 'commit' });
assert.deepStrictEqual(parseCommandWindowInput('rollback;'), { kind: 'rollback' });

/* HELP consulta o mesmo registro compartilhado usado pelo parser. */
assert.deepStrictEqual(parseCommandWindowInput('help'), { kind: 'help', topic: null });
assert.deepStrictEqual(parseCommandWindowInput('help desc'), {
  kind: 'help',
  topic: 'describe',
});
assert.match(parseCommandWindowInput('help inexistente').message, /inexistente/i);

/* Registro: nomes/aliases únicos e metadados completos para o HELP. */
const names = COMMAND_WINDOW_COMMANDS.flatMap(command => command.names);
assert.strictEqual(new Set(names).size, names.length, 'alias duplicado no registro');
for (const command of COMMAND_WINDOW_COMMANDS) {
  assert.ok(command.summary.length > 0, `sem summary: ${command.id}`);
  assert.ok(command.usage.length > 0, `sem usage: ${command.id}`);
}
assert.strictEqual(findCommandWindowCommand('DESC').id, 'describe');
assert.strictEqual(findCommandWindowCommand('?').id, 'help');
assert.strictEqual(findCommandWindowCommand('select'), undefined);

/* Histórico da Command Window: sem duplicar o último e com navegação circular
   nas bordas (seta para cima no topo fica; para baixo no fim volta ao rascunho). */
const { pushCommandHistory, historyStep } = require('../../.tmp/commandwindow/src/commandWindow/commandHistory.js');
assert.deepStrictEqual(pushCommandHistory([], '  '), []);
assert.deepStrictEqual(pushCommandHistory([], 'select 1 from dual'), ['select 1 from dual']);
assert.deepStrictEqual(
  pushCommandHistory([], 'alter user scott identified by "tiger"'),
  [],
  'histórico não pode guardar DDL de senha',
);
assert.deepStrictEqual(
  pushCommandHistory([], 'connect scott/tiger@orcl'),
  [],
  'histórico não pode guardar CONNECT com senha',
);
const { redactCommandText } = require('../../.tmp/commandwindow/src/commandWindow/commandHistory.js');
assert.strictEqual(
  redactCommandText('alter user scott identified by "tiger"'),
  'alter user scott identified by ****',
);
assert.strictEqual(
  redactCommandText("alter user scott identified by 'tiger'"),
  'alter user scott identified by ****',
);
assert.strictEqual(
  redactCommandText('connect scott/tiger@orcl'),
  'connect scott/****',
);
assert.strictEqual(
  redactCommandText('select 1 from dual'),
  'select 1 from dual',
);
assert.deepStrictEqual(
  pushCommandHistory(['select 1 from dual'], 'select 1 from dual'),
  ['select 1 from dual'],
);
assert.deepStrictEqual(pushCommandHistory(['a'], 'b', 1), ['b']);
assert.deepStrictEqual(historyStep(['a', 'b'], null, -1), { index: 1, value: 'b' });
assert.deepStrictEqual(historyStep(['a', 'b'], 1, -1), { index: 0, value: 'a' });
assert.deepStrictEqual(historyStep(['a', 'b'], 0, -1), { index: 0, value: 'a' });
assert.deepStrictEqual(historyStep(['a', 'b'], 0, 1), { index: 1, value: 'b' });
assert.deepStrictEqual(historyStep(['a', 'b'], 1, 1), { index: null, value: '' });
assert.deepStrictEqual(historyStep([], null, 1), { index: null, value: '' });

console.log('command-window: ok');
