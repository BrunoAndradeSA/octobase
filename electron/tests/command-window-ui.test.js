/** Smoke de render da Command Window (SSR, sem Electron).
 *  Rodar via: npm run test:command-window-ui. */
'use strict';
const assert = require('assert');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { CommandWindow } = require('../../.tmp/commandui/commandWindow/CommandWindow.js');

const state = {
  lines: [
    { id: 1, tone: 'input', text: 'select 1 from dual;' },
    { id: 2, tone: 'output', text: '1 linha(s) retornada(s).' },
    { id: 3, tone: 'error', text: 'Erro: ORA-00942: table or view does not exist' },
  ],
  input: 'desc scott.emp',
  history: ['select 1 from dual;'],
  historyIndex: null,
  busy: false,
  serverOutput: true,
  seq: 3,
};

const html = renderToStaticMarkup(
  React.createElement(CommandWindow, {
    state,
    connectionName: 'DEV',
    user: 'SCOTT',
    db: 'ORCL',
    serverKilled: false,
    onInput: () => {},
    onRun: () => {},
    onClear: () => {},
    onHistory: () => {},
    onBreak: () => {},
  }),
);

assert.match(html, /Command Window/);
assert.match(html, /SQL&gt; select 1 from dual;/);
assert.match(html, /1 linha\(s\) retornada\(s\)\./);
assert.match(html, /ORA-00942/);
assert.match(html, /SERVEROUTPUT ON/);
assert.match(html, /desc scott\.emp/);
assert.match(html, /Executar/);
assert.match(html, /DEV · SCOTT@ORCL/);

const killed = renderToStaticMarkup(
  React.createElement(CommandWindow, {
    state: { ...state, busy: true },
    connectionName: 'DEV',
    user: 'SCOTT',
    db: 'ORCL',
    serverKilled: true,
    onInput: () => {},
    onRun: () => {},
    onClear: () => {},
    onHistory: () => {},
    onBreak: () => {},
  }),
);
assert.match(killed, /Executando…/);
assert.match(killed, /Sessão encerrada pelo servidor/);
assert.match(killed, /disabled/);
assert.match(killed, /Parar/);

console.log('command-window-ui: ok');
