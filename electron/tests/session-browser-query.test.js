/** Regressão do filtro de sessões do próprio app (electron/sessionBrowser.ts).
 *  O rebrand não pode fazer sessões antigas aparecerem como externas.
 *  Rodar via: npm run test:session-browser-query */
'use strict';
const assert = require('assert');

const { SESSIONS_QUERY } = require('../../.tmp/sessionbrowser/sessionBrowser.js');

assert.match(SESSIONS_QUERY, /s\.type = 'USER'/);
assert.match(SESSIONS_QUERY, /not like 'octobase:sessions%'/);
assert.match(SESSIONS_QUERY, /not like 'querycraft:sessions%'/);
console.log('session-browser-query: ok');
