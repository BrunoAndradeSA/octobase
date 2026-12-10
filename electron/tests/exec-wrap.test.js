/** Testes de wrapExecStatement (electron/exec-wrap.ts) — plano Task 1.
 *  Rodar via: npm run test:exec-wrap (compila fallback em .tmp/execwind). */
'use strict';
const assert = require('assert');
const { wrapExecStatement } = require('../../.tmp/execwind/exec-wrap.js');

const CASES = [
  ['wraps simple procedure call',
    'EXEC PR_MENSAGEM()', 'begin\nPR_MENSAGEM();\nend;'],
  ['wraps lowercase EXECUTE',
    'execute foo_bar(1)', 'begin\nfoo_bar(1);\nend;'],
  ['drops trailing line comment after the call',
    'EXEC f(1) -- nota', 'begin\nf(1);\nend;'],
  ['drops trailing block comment after the call',
    'EXEC f(1) /* nota */', 'begin\nf(1);\nend;'],
  ['comment-only body passes through raw',
    'EXEC -- nota', 'EXEC -- nota'],
  ['trailing comment after string argument is dropped',
    "EXEC LOG('a;b') -- x", "begin\nLOG('a;b');\nend;"],
  ['normalizes trailing ; and whitespace',
    'EXEC  A.B("x") ;', 'begin\nA.B("x");\nend;'],
  ['preserves string containing semicolon',
    "EXEC LOG('a;b()')", "begin\nLOG('a;b()');\nend;"],
  ['strips leading comments from the wrap',
    '/* h */ -- c\nEXEC f(1)', 'begin\nf(1);\nend;'],
  ['keyword without body passes through',
    'EXEC', 'EXEC'],
  ['does not wrap non-exec statements',
    'select 1 from dual', 'select 1 from dual'],
  ['does not re-wrap anonymous block',
    'begin dbms_output.enable; end;', 'begin dbms_output.enable; end;'],
  ['does not wrap words that only start with EXEC',
    'EXECUTOR_HOOK(1)', 'EXECUTOR_HOOK(1)'],
  ['q-quote com apóstrofo e comentário final',
    "EXEC p(q'[it's]') -- nota", "begin\np(q'[it's]');\nend;"],
];

let passed = 0;
for (const [name, input, expected] of CASES) {
  const got = wrapExecStatement(input);
  assert.strictEqual(got, expected, `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
  passed++;
}
console.log(`${passed} passed`);
