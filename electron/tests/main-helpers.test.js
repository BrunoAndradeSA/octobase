/** Testes dos helpers puros extraídos do G1-main (M2): SQL text, compilação/drop,
 *  erros de sessão/Kill, texto de sessão e cursores/request. Rodar via:
 *  npm run test:main-helpers (compila em .tmp/mainhelpers). */
'use strict';
const assert = require('node:assert/strict');

const {
  qQuoteClose,
  maskQQuotes,
  detectSubstitution,
  cleanStatement,
  isPlsql,
  isCommentOnly,
} = require('../../.tmp/mainhelpers/sqlText.js');
const {
  COMPILABLE_SOURCE_TYPES,
  normalizeCompileType,
  startsWithCreate,
  cleanCompileDdl,
} = require('../../.tmp/mainhelpers/compileText.js');
const {
  DROP_DDL_TYPES,
  oracleQuotedIdent,
  buildDropDdl,
} = require('../../.tmp/mainhelpers/dropDdl.js');
const { oracleMessage, sessionKillError } = require('../../.tmp/mainhelpers/sessionErrors.js');
const { truncateOracleText, connectionFingerprint } = require('../../.tmp/mainhelpers/sessionText.js');
const {
  RESULT_CURSOR_EXPIRED,
  RESULT_CURSOR_BUSY,
} = require('../../.tmp/mainhelpers/resultCursor.js');
const {
  cursorRequest,
  cursorFailure,
  isCursorBusy,
} = require('../../.tmp/mainhelpers/cursorRequest.js');
const {
  sessions,
  resultCursors,
} = require('../../.tmp/mainhelpers/oracleSessions.js');

async function main() {
  // SQL text: q-quotes, substituição e limpeza de terminadores.
  assert.equal(qQuoteClose('['), ']');
  assert.equal(qQuoteClose('{'), '}');
  assert.equal(qQuoteClose('<'), '>');
  assert.equal(qQuoteClose('x'), 'x');

  const masked = maskQQuotes("select q'[conteudo & perigoso]' as x from dual");
  assert.equal(masked.length, "select q'[conteudo & perigoso]' as x from dual".length);
  assert.ok(!masked.includes('conteudo'));
  assert.equal(maskQQuotes("select 'normal' from dual"), "select 'normal' from dual");

  assert.equal(detectSubstitution('select &nome from dual'), '&nome');
  assert.equal(detectSubstitution("select '&nome' from dual"), null);
  assert.equal(detectSubstitution("select q'[&nome]' from dual"), null);
  assert.equal(detectSubstitution('select 1 -- &nome\nfrom dual'), null);
  assert.equal(detectSubstitution('select 1 /* &nome */ from dual'), null);
  assert.equal(detectSubstitution('select 1 && 2 from dual'), '&');

  assert.equal(cleanStatement('select 1 from dual;  '), 'select 1 from dual');
  assert.equal(cleanStatement('select 1 from dual /'), 'select 1 from dual');
  assert.equal(cleanStatement('begin null; end;\n/\n'), 'begin null; end;');
  assert.equal(isPlsql('BEGIN NULL; END;'), true);
  assert.equal(isPlsql('create or replace package body p is end;'), true);
  assert.equal(isPlsql('select 1 from dual'), false);
  assert.equal(isCommentOnly('-- só comentário\n/* bloco */'), true);
  assert.equal(isCommentOnly('select 1 from dual'), false);

  // Compile text/drop DDL.
  assert.equal(normalizeCompileType('  package   body '), 'PACKAGE BODY');
  assert.equal(normalizeCompileType(undefined), '');
  assert.ok(COMPILABLE_SOURCE_TYPES.has('PACKAGE BODY'));
  assert.ok(!COMPILABLE_SOURCE_TYPES.has('VIEW'));
  assert.equal(startsWithCreate('-- comentário\nCREATE OR REPLACE PROCEDURE p IS BEGIN NULL; END;'), true);
  assert.equal(startsWithCreate('\uFEFF/* a */\ncreate procedure p is begin null; end;'), true);
  assert.equal(startsWithCreate('PROCEDURE p IS BEGIN NULL; END;'), false);
  assert.equal(cleanCompileDdl('create procedure p is\nbegin\n  null;\nend;\n/\n'), 'create procedure p is\nbegin\n  null;\nend;');

  assert.equal(oracleQuotedIdent(' My"Name '), '"My""Name"');
  assert.ok(DROP_DDL_TYPES.has('TABLE'));
  assert.ok(DROP_DDL_TYPES.has('TYPE BODY'));
  assert.ok(!DROP_DDL_TYPES.has('DATABASE LINK'));
  assert.equal(buildDropDdl('TABLE', 'SCOTT', 'EMP', ''), 'drop table "SCOTT"."EMP"');
  assert.equal(buildDropDdl('TABLE', 'SCOTT', 'EMP', 'constraints'), 'drop table "SCOTT"."EMP" cascade constraints');
  assert.equal(buildDropDdl('TYPE', 'SCOTT', 'T', 'force'), 'drop type "SCOTT"."T" force');
  assert.equal(buildDropDdl('PACKAGE BODY', 'SCOTT', 'P', ''), 'drop package body "SCOTT"."P"');
  assert.equal(buildDropDdl('SYNONYM', 'PUBLIC', 'S', ''), 'drop public synonym "S"');
  assert.equal(buildDropDdl('SYNONYM', 'SCOTT', 'S', ''), 'drop synonym "SCOTT"."S"');
  assert.throws(() => buildDropDdl('LOB', 'SCOTT', 'X', ''), /Tipo de objeto não droppável/);

  // Erros de sessão/Kill.
  assert.equal(oracleMessage(new Error('ORA-01031: insuficiente\nlinha 2')), 'ORA-01031: insuficiente');
  assert.equal(sessionKillError(new Error('ORA-01031: x')).code, 'E_PRIVILEGE');
  assert.equal(sessionKillError(new Error('ORA-00030: x')).code, 'E_NO_SESSION');
  assert.equal(sessionKillError(new Error('ORA-00031: x')).code, 'E_KILL_PENDING');
  assert.deepEqual(sessionKillError(new Error('boom')), { ok: false, code: 'E_KILL', error: 'boom' });
  assert.equal(sessionKillError(null).error, 'Falha ao encerrar a sessão.');

  // Texto/fingerprint de sessão.
  assert.equal(truncateOracleText('ação', 4), 'aç');
  assert.equal(truncateOracleText('ação', 6), 'ação');
  assert.equal(truncateOracleText('a😀b', 3), 'a');
  assert.equal(truncateOracleText('abc', 0), '');
  assert.equal(connectionFingerprint('DES', 'localhost:1521/XEPDB1'), 'DES\0localhost:1521/XEPDB1');

  // Cursores/request.
  const busy = new Error(RESULT_CURSOR_BUSY);
  const expired = new Error(RESULT_CURSOR_EXPIRED);
  assert.equal(cursorFailure(busy), busy);
  assert.equal(cursorFailure(expired), expired);
  assert.equal(cursorFailure(new Error('NJS-017: busy')).message, 'O resultado está em uso — tente novamente.');
  assert.equal(cursorFailure(new Error('boom')).message, `${RESULT_CURSOR_EXPIRED} (boom)`);
  assert.equal(isCursorBusy(new Error(RESULT_CURSOR_BUSY)), true);
  assert.equal(isCursorBusy(new Error('NJS-017: x')), true);
  assert.equal(isCursorBusy(expired), false);

  const session = {
    id: 's-unit',
    connectionId: null,
    conn: {},
    privilege: 'normal',
    connectionFingerprint: null,
    schema: 'DES',
    currentSchema: 'DES',
    txDirty: false,
    opQueue: Promise.resolve(),
  };
  sessions.set(session.id, session);
  try {
    const entry = { sessionId: session.id, pager: { close: async () => {} } };
    const cursorId = resultCursors.add(entry);
    const resolved = cursorRequest({ sessionId: session.id, cursorId });
    assert.equal(resolved.session, session);
    assert.equal(resolved.cursorId, cursorId);
    assert.equal(resolved.entry, entry);
    assert.throws(
      () => cursorRequest({ sessionId: session.id, cursorId: 'rs-missing' }),
      error => error instanceof Error && error.message === RESULT_CURSOR_EXPIRED,
    );
    await resultCursors.closeAll();
  } finally {
    sessions.delete(session.id);
  }

  console.log('main-helpers: todos os cenários passaram');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
