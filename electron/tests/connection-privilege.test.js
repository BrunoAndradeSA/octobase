/** Testes do critério visual de privilégio (src/connections/privilege.ts).
 *  Rodar via: npm run test:connection-privilege (compila em .tmp/connpriv). */
'use strict';
const assert = require('assert');
const {
  connectionRowAriaLabel,
  privilegeCrownLabel,
} = require('../../.tmp/connpriv/connections/privilege.js');

assert.strictEqual(privilegeCrownLabel('sysdba'), 'Conexão SYSDBA');
assert.strictEqual(privilegeCrownLabel('sysoper'), 'Conexão SYSOPER');
assert.strictEqual(privilegeCrownLabel('normal'), null);

assert.strictEqual(
  connectionRowAriaLabel({ name: 'Oracle Docker SYSDBA', privilege: 'sysdba', active: true, openTabs: 2 }),
  'Oracle Docker SYSDBA, Conexão SYSDBA (aba ativa)',
);
assert.strictEqual(
  connectionRowAriaLabel({ name: 'Produção', privilege: 'normal', active: false, openTabs: 3 }),
  'Produção (3 aba(s) aberta(s))',
);
assert.strictEqual(
  connectionRowAriaLabel({ name: 'Admin', privilege: 'sysoper', active: false, openTabs: 0 }),
  'Admin, Conexão SYSOPER',
);
console.log('connection-privilege: ok');
