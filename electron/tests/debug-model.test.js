/** Testes do modelo puro de inspeção do debug (PRD-005).
 *  Rodar via: npm run test:debug-model.
 *  Sem Oracle: parser de backtrace/declarações e normalização da matriz P5. */
'use strict';

const assert = require('assert');

const {
  parseBacktraceTable,
  parseBacktraceListing,
  normalizeDebugValue,
  parseLocalDeclarations,
} = require('../../.tmp/debugmodel/debugModel.js');

const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

// ---------------------------------------------------------------------------
// pilha
// ---------------------------------------------------------------------------
test('parseBacktraceTable lê o formato index|owner|name|line|lib|entry', () => {
  const frames = parseBacktraceTable(
    [
      '1|||0|0|<hidden>',
      '2|QC_DEBUG_TEST|DBG_POC_PROC|12|7|',
      '3|QC_DEBUG_TEST|DBG_POC_PKG|5|11|INNER',
    ].join('\n'),
  );
  assert.strictEqual(frames.length, 3);
  assert.strictEqual(frames[0].hidden, true);
  assert.strictEqual(frames[1].index, 2);
  assert.strictEqual(frames[1].owner, 'QC_DEBUG_TEST');
  assert.strictEqual(frames[1].name, 'DBG_POC_PROC');
  assert.strictEqual(frames[1].line, 12);
  assert.strictEqual(frames[1].namespace, 'TOPLEVEL');
  assert.strictEqual(frames[2].entrypoint, 'INNER');
  assert.strictEqual(frames[2].namespace, 'PACKAGE BODY');
});

test('parseBacktraceTable usa namespace quando a tabela traz 7 campos', () => {
  const frames = parseBacktraceTable(
    ['2|QC|P|12|7|1|', '3|QC|PKG|5|11|2|INNER'].join('\n'),
  );
  assert.strictEqual(frames[0].namespace, 'TOPLEVEL');
  assert.strictEqual(frames[1].namespace, 'PACKAGE BODY');
  assert.strictEqual(frames[1].entrypoint, 'INNER');
});

test('parseBacktraceTable tolera cabeçalho/rodapé e listing vazio', () => {
  assert.deepStrictEqual(parseBacktraceTable(''), []);
  assert.deepStrictEqual(parseBacktraceTable('lixo\nsem frame'), []);
  const frames = parseBacktraceTable('2|QC|P|3|7|\nrodapé');
  assert.strictEqual(frames.length, 1);
  assert.strictEqual(frames[0].line, 3);
});

test('parseBacktraceListing extrai [Line N] e ignora rodapé', () => {
  const frames = parseBacktraceListing(
    [
      ' [Line 5]     l_dummy := l_dummy + 1; -- BREAKPOINT',
      '[Line 12]   dbg_poc_pkg.inner(l_local);   -- STACK',
      '<source not available>',
    ].join('\n'),
  );
  assert.strictEqual(frames.length, 2);
  /* Listing do POC vem atual→raiz; o parser normaliza para raiz→atual. */
  assert.strictEqual(frames[0].line, 12);
  assert.match(frames[0].sourceLine, /inner/);
  assert.strictEqual(frames[1].line, 5);
  assert.match(frames[1].sourceLine, /l_dummy/);
});

// ---------------------------------------------------------------------------
// matriz P5 / apresentação
// ---------------------------------------------------------------------------
test('normalizeDebugValue normaliza BOOLEAN e NULL', () => {
  assert.strictEqual(normalizeDebugValue('1', 'BOOLEAN', 'success').text, 'TRUE');
  assert.strictEqual(normalizeDebugValue('0', 'BOOLEAN', 'success').text, 'FALSE');
  assert.strictEqual(normalizeDebugValue('TRUE', 'BOOLEAN', 'success').text, 'TRUE');
  assert.strictEqual(normalizeDebugValue(null, 'NUMBER', 'error_nullvalue').text, 'NULL');
});

test('normalizeDebugValue mapeia erros por item', () => {
  assert.strictEqual(
    normalizeDebugValue(null, 'NUMBER', 'error_no_such_object').text,
    'não encontrada',
  );
  assert.strictEqual(
    normalizeDebugValue(null, 'NUMBER', 'error_bogus_frame').text,
    'fora de escopo',
  );
  assert.strictEqual(
    normalizeDebugValue(null, 'NUMBER', 'error_no_debug_info').text,
    'sem debug info',
  );
  assert.strictEqual(
    normalizeDebugValue(null, 'NUMBER', 'error_communication').text,
    'não disponível',
  );
});

test('normalizeDebugValue trunca CLOB/VARCHAR2 e RAW/BLOB com tamanho', () => {
  const clob = normalizeDebugValue('x'.repeat(3000), 'CLOB', 'success');
  assert.strictEqual(clob.truncated, true);
  assert.match(clob.text, /3000 caracteres/);
  assert.ok(clob.text.length < 2100);

  const text = normalizeDebugValue('y'.repeat(5000), 'VARCHAR2(32767)', 'success');
  assert.strictEqual(text.truncated, true);
  assert.match(text.text, /5000 caracteres/);

  const raw = normalizeDebugValue('ab'.repeat(5000), 'RAW(5000)', 'success');
  assert.strictEqual(raw.truncated, true);
  assert.match(raw.text, /5000 bytes/);
  assert.ok(raw.text.length < 4200);
});

test('normalizeDebugValue lê o descritor de CLOB/BLOB do POC', () => {
  const clob = normalizeDebugValue(
    'open=F, temp=T, length=5000, chunksize=32600, data=' + 'C'.repeat(128),
    'CLOB',
    'success',
  );
  assert.doesNotMatch(clob.text, /open=/);
  assert.match(clob.text, /^C+/);
  assert.match(clob.text, /5000 caracteres/);
  assert.strictEqual(clob.truncated, true);
  assert.strictEqual(clob.length, 5000);

  const blob = normalizeDebugValue(
    'open=F, temp=T, length=5000, chunksize=32600, data=' + 'AB'.repeat(64),
    'BLOB',
    'success',
  );
  assert.doesNotMatch(blob.text, /open=/);
  assert.match(blob.text, /^AB/);
  assert.match(blob.text, /5000 bytes/);
  assert.strictEqual(blob.length, 5000);
});

test('normalizeDebugValue exibe RAW em maiúsculas', () => {
  const raw = normalizeDebugValue('deadbeef', 'RAW(8)', 'success');
  assert.strictEqual(raw.text, 'DEADBEEF');
});

test('normalizeDebugValue mantém DATE/TIMESTAMP/ROWID como texto', () => {
  assert.strictEqual(
    normalizeDebugValue('2026-11-08 10:20:30', 'DATE', 'success').text,
    '2026-11-08 10:20:30',
  );
  assert.strictEqual(
    normalizeDebugValue('2026-11-08 10:20:30.123', 'TIMESTAMP(3)', 'success').text,
    '2026-11-08 10:20:30.123',
  );
  assert.strictEqual(
    normalizeDebugValue('AAAR1qAAEAAA', 'ROWID', 'success').text,
    'AAAR1qAAEAAA',
  );
});

// ---------------------------------------------------------------------------
// declarações locais
// ---------------------------------------------------------------------------
test('parseLocalDeclarations lista locais na ordem, com tipo e CONSTANT', () => {
  const source = [
    'PROCEDURE p IS',
    '  v_total NUMBER := 0;',
    '  v_txt VARCHAR2(100) := \'a;b\'; -- ; em string/comentário',
    '  c_limit CONSTANT NUMBER := 10;',
    'BEGIN',
    '  v_total := 1;',
    'END;',
  ].join('\n');
  const result = parseLocalDeclarations(source, {});
  assert.deepStrictEqual(result.locals.map((l) => l.name), ['v_total', 'v_txt', 'c_limit']);
  assert.strictEqual(result.locals[0].type, 'NUMBER');
  assert.strictEqual(result.locals[1].type, 'VARCHAR2(100)');
  assert.strictEqual(result.locals[2].constant, true);
  assert.strictEqual(result.packageGlobals, false);
});

test('parseLocalDeclarations desambigua overload pela linha do stop', () => {
  const source = [
    'PACKAGE BODY PKG IS',
    '  PROCEDURE inner(p_value IN NUMBER) IS',        // 2
    '    l_total NUMBER := p_value;',                  // 3
    '  BEGIN',                                          // 4
    '    NULL;',                                        // 5
    '  END inner;',                                     // 6
    '',
    '  PROCEDURE inner(p_value IN VARCHAR2) IS',        // 8
    '    l_text VARCHAR2(100) := p_value;',             // 9
    '  BEGIN',                                          // 10
    '    NULL;',                                        // 11
    '  END inner;',                                     // 12
    'BEGIN',                                            // 13
    '  NULL;',                                          // 14
    'END PKG;',                                         // 15
  ].join('\n');
  const second = parseLocalDeclarations(source, {
    packageBody: true,
    subprogram: 'inner',
    line: 10,
  });
  assert.deepStrictEqual(second.locals.map((l) => l.name), ['l_text']);
  assert.strictEqual(second.locals[0].type, 'VARCHAR2(100)');

  const first = parseLocalDeclarations(source, {
    packageBody: true,
    subprogram: 'inner',
    line: 3,
  });
  assert.deepStrictEqual(first.locals.map((l) => l.name), ['l_total']);

  /* entrypointname pode vir nulo: o nome escolhido não contém a linha do stop
     (Step Into em outro subprograma do mesmo package) — o cabeçalho interno
     da linha ainda define a unit atual. */
  const steppedInto = parseLocalDeclarations(source, {
    packageBody: true,
    subprogram: 'another_proc',
    line: 9,
  });
  assert.deepStrictEqual(steppedInto.locals.map((l) => l.name), ['l_text']);
});

test('parseLocalDeclarations de package body usa o subprograma escolhido', () => {
  const source = [
    'PACKAGE BODY PKG IS',
    '  g_global NUMBER := 1;',
    '  PROCEDURE p IS',
    '    v_a NUMBER := 2;',
    '  BEGIN',
    '    NULL;',
    '  END;',
    'BEGIN',
    '  NULL;',
    'END PKG;',
  ].join('\n');
  const result = parseLocalDeclarations(source, {
    packageBody: true,
    subprogram: 'p',
  });
  assert.deepStrictEqual(result.locals.map((l) => l.name), ['v_a']);
  assert.strictEqual(result.packageGlobals, false);
});

test('parseLocalDeclarations de package sem subprograma não lista globais', () => {
  const source = 'PACKAGE BODY PKG IS\n  g_global NUMBER := 1;\nBEGIN\n  NULL;\nEND;';
  const result = parseLocalDeclarations(source, { packageBody: true });
  assert.deepStrictEqual(result.locals, []);
  assert.strictEqual(result.packageGlobals, true);
});

test('parseLocalDeclarations tolera declarações não reconhecidas', () => {
  const source = [
    'PROCEDURE p IS',
    '  v_ok NUMBER;',
    '  CURSOR c IS SELECT 1 FROM dual;',
    '  TYPE t IS TABLE OF NUMBER;',
    '  v_bad ???;',
    'BEGIN',
    '  NULL;',
    'END;',
  ].join('\n');
  const result = parseLocalDeclarations(source, {});
  assert.deepStrictEqual(result.locals.map((l) => l.name), ['v_ok']);
  assert.ok(result.unidentified >= 1);
});

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------
(async () => {
  let passed = 0;
  const failures = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      failures.push(`${name}: ${e && e.message ? e.message : e}`);
    }
  }
  if (failures.length) {
    console.error(`${failures.length} failed, ${passed} passed`);
    for (const f of failures) console.error(`- ${f}`);
    process.exit(1);
  }
  console.log(`${passed} passed`);
})();
