/** Smoke SSR do modal de objetos inválidos (src/invalid/InvalidObjectsDialog.tsx).
 *  Sem Electron: valida a lista de duas faixas (ícone do Explorer, nome, tipo,
 *  última compilação, "por", erro) e a casca do modal (rail, botões, skeleton).
 *  Rodar via: npm run test:invalid-objects-ui. */
'use strict';
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const {
  InvalidObjectList,
  InvalidObjectsDialog,
} = require('../../.tmp/invalidui/src/invalid/InvalidObjectsDialog.js');

const objects = [
  {
    owner: 'HR',
    name: 'V_EMP',
    type: 'VIEW',
    lastDdlTime: '2026-12-10 09:00:00',
    compiledBy: 'bruno',
    errorLine: 1,
    errorText: 'ORA-00904: "C": invalid identifier',
    compilable: true,
  },
  {
    owner: 'HR',
    name: 'MY_PKG',
    type: 'PACKAGE BODY',
    lastDdlTime: '2026-12-11 10:05:00',
    compiledBy: null,
    errorLine: 12,
    errorText: 'PLS-00306: wrong number or types of arguments',
    compilable: true,
  },
  {
    owner: 'HR',
    name: 'MY_SYN',
    type: 'SYNONYM',
    lastDdlTime: '2026-12-01 08:00:00',
    compiledBy: null,
    errorLine: null,
    errorText: null,
    compilable: false,
  },
];

const listHtml = renderToStaticMarkup(
  React.createElement(InvalidObjectList, {
    objects,
    compilingKey: null,
    compilingAll: false,
    onOpenObject: () => {},
    onCompileObject: () => {},
  }),
);

assert.match(listHtml, /aria-label="Objetos inválidos do schema"/);
assert.match(listHtml, /V_EMP/);
assert.match(listHtml, /MY_PKG/);
assert.match(listHtml, /MY_SYN/);
assert.match(listHtml, />VIEW</);
assert.match(listHtml, />PACKAGE BODY</);
assert.match(listHtml, />SYNONYM</);
/* Ícone do catálogo do Explorer (cor curada + svg) em cada linha. */
assert.match(listHtml, /class="invalid-row__icon" style="color:var\(--conn-cyan\)"/);
assert.match(listHtml, /class="invalid-row__icon" style="color:var\(--conn-amethyst\)"/);
assert.equal((listHtml.match(/invalid-row__icon/g) || []).length, 3);
assert.match(listHtml, /10\/12\/2026 09:00:00/);
assert.match(listHtml, /11\/12\/2026 10:05:00/);
assert.match(listHtml, /por <b>bruno<\/b>/);
/* Sem auditoria legível o campo continua visível como "—" com tooltip honesto. */
assert.match(listHtml, /por <b>—<\/b>/);
assert.match(listHtml, /Sem registro em DBA_AUDIT_TRAIL/);
assert.match(listHtml, /linha 1: ORA-00904/);
assert.match(listHtml, /linha 12: PLS-00306/);
assert.match(listHtml, /Erro não registrado no dicionário \(USER_ERRORS vazio\)\./);

const rows = listHtml.split('<li class="invalid-row"').slice(1);
const rowFor = name => rows.find(row => row.includes(`>${name}<`));
const viewRow = rowFor('V_EMP');
const synRow = rowFor('MY_SYN');
assert.ok(viewRow && synRow, 'linhas V_EMP e MY_SYN devem existir');
assert.match(viewRow, /title="Abrir V_EMP — Visão"/);
assert.match(viewRow, /title="Compilar V_EMP \(VIEW\) em sessão transitória"/);
assert.doesNotMatch(viewRow, /invalid-row__compile"[^>]*disabled/);
assert.match(synRow, /invalid-row__compile"[^>]*disabled/);
assert.match(synRow, /SYNONYM não compila por ALTER \.\.\. COMPILE/);

const compilingHtml = renderToStaticMarkup(
  React.createElement(InvalidObjectList, {
    objects,
    compilingKey: 'VIEW|V_EMP',
    compilingAll: false,
    onOpenObject: () => {},
    onCompileObject: () => {},
  }),
);
assert.match(compilingHtml, /Compilando…/);
const compilingRow = compilingHtml
  .split('<li class="invalid-row"')
  .slice(1)
  .find(row => row.includes('>V_EMP<'));
assert.match(compilingRow, /invalid-row__compile"[^>]*disabled/);

/* --------------------------- Casca do modal ----------------------------- */
const baseProps = {
  sessionId: 's-1',
  connectionName: 'DEV',
  schema: 'HR',
  privilege: null,
  connection: null,
  keyringAvailable: true,
  onClose: () => {},
  onOpenObject: () => {},
};

const dialogHtml = renderToStaticMarkup(
  React.createElement(InvalidObjectsDialog, baseProps),
);
assert.match(dialogHtml, /Objetos inválidos/);
assert.match(dialogHtml, /class="dialog dialog--invalid"/);
assert.match(dialogHtml, /class="invalid-rail__conn" title="DEV">DEV</);
assert.match(dialogHtml, /invalid-rail__schema[^>]*>.*HR/s);
assert.doesNotMatch(dialogHtml, /invalid-rail__priv/);
assert.match(dialogHtml, /Consultando USER_OBJECTS/);
assert.match(dialogHtml, /Atualizar/);
assert.match(dialogHtml, /Compilar todos/);
assert.match(dialogHtml, /Fechar/);
assert.match(dialogHtml, /0 inválido\(s\) · atualizado —/);
assert.match(dialogHtml, /inválidos/);
assert.match(dialogHtml, /compiláveis/);
assert.match(dialogHtml, /não compiláveis/);
assert.match(dialogHtml, /Nenhum objeto inválido compilável por ALTER \.\.\. COMPILE/);

const sysHtml = renderToStaticMarkup(
  React.createElement(InvalidObjectsDialog, { ...baseProps, privilege: 'sysdba' }),
);
assert.match(sysHtml, /invalid-rail__priv/);
assert.match(sysHtml, /SYSDBA/);

console.log('invalid-objects-ui: ok');
