/** Testes do modelo puro da UI de debug (PRD-003, FR-5/FR-9).
 *  Rodar via: npm run test:debug-ui (compila src/debug em .tmp/debugui).
 *  Sem React/Monaco: só estado da aba, breakpoints e registro de comandos. */
'use strict';

const assert = require('assert');

const {
  debugEntryType,
  createDebugState,
  debugUnitForEditor,
  breakpointProgramForUnit,
  breakpointsForUnit,
  toggleBreakpoint,
  isDebugActive,
  formatSubprogramSignature,
  debugSubprogramLabel,
  debugSubprogramAtLine,
  debugSubprogramAtLineInfo,
  debugSubprogramForBreakpoints,
  debugSubprogramOptionLabel,
  debugBlockedForPackage,
  pruneBreakpoints,
  classifyDebugStop,
  isDebugIdentifier,
  debugHoverContents,
  parseOerNumber,
  debugOerLabel,
  debugOerStop,
  debugExceptionLabel,
  probeSupportsOer,
} = require('../../.tmp/debugui/src/debug/programDebug.js');
const {
  resolveDebugCommand,
  resolveDebugChord,
  debugCommandTitle,
  debugCommandShortcut,
  monacoKeyName,
  DEBUG_COMMANDS,
  DEBUG_KEYMAP,
} = require('../../.tmp/debugui/src/debug/commands.js');

const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

function doc(types) {
  return {
    owner: 'QC',
    name: 'PKG',
    type: types[0],
    units: types.map((type) => ({ type })),
  };
}

// ---------------------------------------------------------------------------
// entrada no debug
// ---------------------------------------------------------------------------
test('debugEntryType aceita PROCEDURE/FUNCTION/PACKAGE e normaliza PACKAGE BODY', () => {
  assert.strictEqual(debugEntryType('PROCEDURE'), 'PROCEDURE');
  assert.strictEqual(debugEntryType('function'), 'FUNCTION');
  assert.strictEqual(debugEntryType('PACKAGE'), 'PACKAGE');
  assert.strictEqual(debugEntryType('PACKAGE BODY'), 'PACKAGE');
});

test('debugEntryType recusa TRIGGER/TYPE BODY/TABLE (P6)', () => {
  for (const type of ['TRIGGER', 'TYPE', 'TYPE BODY', 'TABLE', 'VIEW', '']) {
    assert.strictEqual(debugEntryType(type), null, type || '(vazio)');
  }
});

test('createDebugState nasce idle, sem breakpoints e com debugId nulo', () => {
  const state = createDebugState({ owner: 'QC', name: 'PKG', type: 'PACKAGE BODY' });
  assert.deepStrictEqual(state, {
    owner: 'QC',
    name: 'PKG',
    type: 'PACKAGE',
    status: 'idle',
    breakpoints: [],
    pendingF9: false,
    subprogram: null,
    overload: null,
    debugId: null,
    current: null,
    breakOnException: false,
    externalWarned: false,
    parameters: [],
    returnType: null,
    watches: [],
    returnValue: undefined,
    exception: null,
    stopSeq: 0,
    currentFrame: 0,
    initialValues: {},
    oerBreakpoints: [],
    oerStop: null,
    limitActive: [],
    probeVersion: null,
  });
});

test('parseOerNumber aceita ORA positivo e rejeita inválidos', () => {
  assert.strictEqual(parseOerNumber('1403'), 1403);
  assert.strictEqual(parseOerNumber(' 6510 '), 6510);
  assert.strictEqual(parseOerNumber('0'), null);
  assert.strictEqual(parseOerNumber('-1403'), null);
  assert.strictEqual(parseOerNumber('ORA-01403'), null);
  assert.strictEqual(parseOerNumber(''), null);
});

test('debugOerLabel mapeia 1403/6510 e usa 5 dígitos nos demais', () => {
  assert.strictEqual(debugOerLabel(1403), 'ORA-01403 NO_DATA_FOUND');
  assert.strictEqual(debugOerLabel(6510), 'ORA-06510');
  assert.strictEqual(debugOerLabel(20001), 'ORA-20001');
});

test('debugOerStop só reconhece reason_oer_breakpoint=26', () => {
  assert.deepStrictEqual(debugOerStop({ reason: 26, oer: 1403 }), {
    oer: 1403,
    label: 'ORA-01403 NO_DATA_FOUND',
  });
  assert.strictEqual(debugOerStop({ reason: 11, oer: 1403 }), null);
  assert.strictEqual(debugOerStop({ reason: 26, oer: null }), null);
});

test('debugExceptionLabel usa OER (não SQLCODE) como rótulo principal', () => {
  assert.strictEqual(
    debugExceptionLabel({ oer: 1403, sqlcode: 100 }),
    'ORA-01403 NO_DATA_FOUND',
  );
  assert.strictEqual(debugExceptionLabel({ oer: 6510, sqlcode: 1 }), 'ORA-06510');
  assert.strictEqual(debugExceptionLabel({ oer: null, sqlcode: -20001 }), 'ORA-20001');
  assert.strictEqual(debugExceptionLabel(null), null);
});

test('probeSupportsOer exige Probe >= 2.4 e aceita versão desconhecida', () => {
  assert.strictEqual(probeSupportsOer('2.3'), false);
  assert.strictEqual(probeSupportsOer('2.4'), true);
  assert.strictEqual(probeSupportsOer('2.5'), true);
  assert.strictEqual(probeSupportsOer('3.0'), true);
  assert.strictEqual(probeSupportsOer(null), false);
});

test('debugBlockedForPackage só bloqueia quando o corpo é conhecido e vazio', () => {
  assert.strictEqual(debugBlockedForPackage({ type: 'PACKAGE' }), false);
  assert.strictEqual(
    debugBlockedForPackage({ type: 'PACKAGE', companion: { source: '   ' } }),
    true,
  );
  assert.strictEqual(
    debugBlockedForPackage({ type: 'PACKAGE', companion: { source: 'procedure p is begin null; end;' } }),
    false,
  );
  assert.strictEqual(debugBlockedForPackage({ type: 'PROCEDURE' }), false);
});

// ---------------------------------------------------------------------------
// unidades e gutter
// ---------------------------------------------------------------------------
test('Cabeçalho do package não tem gutter; Corpo tem', () => {
  const d = doc(['PACKAGE', 'PACKAGE BODY']);
  assert.strictEqual(debugUnitForEditor(d, 0), null);
  assert.strictEqual(debugUnitForEditor(d, 1), 'body');
});

test('procedure/function solta usa a unit main', () => {
  assert.strictEqual(debugUnitForEditor(doc(['PROCEDURE']), 0), 'main');
  assert.strictEqual(debugUnitForEditor(doc(['FUNCTION']), 0), 'main');
});

test('package body sozinho usa namespace_pkg_body', () => {
  const d = doc(['PACKAGE BODY']);
  assert.strictEqual(debugUnitForEditor(d, 0), 'body');
  assert.deepStrictEqual(breakpointProgramForUnit(d, 'body'), {
    namespace: 2,
    name: 'PKG',
    owner: 'QC',
  });
});

test('breakpointProgramForUnit: package body = namespace 2, standalone = namespace 1', () => {
  const pkg = doc(['PACKAGE', 'PACKAGE BODY']);
  assert.deepStrictEqual(breakpointProgramForUnit(pkg, 'body'), {
    namespace: 2,
    name: 'PKG',
    owner: 'QC',
  });
  assert.strictEqual(breakpointProgramForUnit(pkg, 'spec'), null);

  const proc = doc(['PROCEDURE']);
  assert.deepStrictEqual(breakpointProgramForUnit(proc, 'main'), {
    namespace: 1,
    name: 'PKG',
    owner: 'QC',
  });
});

// ---------------------------------------------------------------------------
// breakpoints efêmeros
// ---------------------------------------------------------------------------
test('toggleBreakpoint cria e remove com a chave owner.unit#line', () => {
  const base = createDebugState({ owner: 'QC', name: 'PKG', type: 'PACKAGE' });
  const program = { namespace: 2, name: 'PKG', owner: 'QC' };
  const added = toggleBreakpoint(base, { unit: 'body', line: 12, program });
  assert.strictEqual(added.added, true);
  assert.deepStrictEqual(added.state.breakpoints, [
    { id: 'QC.body#12', unit: 'body', line: 12, program },
  ]);
  assert.notStrictEqual(added.state, base, 'estado novo, sem mutar o anterior');

  const removed = toggleBreakpoint(added.state, { unit: 'body', line: 12, program });
  assert.strictEqual(removed.added, false);
  assert.deepStrictEqual(removed.state.breakpoints, []);
});

test('toggleBreakpoint ignora linha inválida', () => {
  const base = createDebugState({ owner: 'QC', name: 'PKG', type: 'PROCEDURE' });
  const program = { namespace: 1, name: 'PKG', owner: 'QC' };
  for (const line of [0, -1, 1.5, Number.NaN]) {
    const res = toggleBreakpoint(base, { unit: 'main', line, program });
    assert.strictEqual(res.added, false, `linha ${line}`);
    assert.strictEqual(res.state, base);
  }
});

test('breakpointsForUnit não mistura Cabeçalho e Corpo', () => {
  let state = createDebugState({ owner: 'QC', name: 'PKG', type: 'PACKAGE' });
  const program = { namespace: 2, name: 'PKG', owner: 'QC' };
  state = toggleBreakpoint(state, { unit: 'body', line: 9, program }).state;
  state = toggleBreakpoint(state, { unit: 'body', line: 3, program }).state;
  state = toggleBreakpoint(state, { unit: 'main', line: 7, program }).state;
  assert.deepStrictEqual(
    breakpointsForUnit(state, 'body').map((b) => b.line),
    [3, 9],
  );
  assert.deepStrictEqual(
    breakpointsForUnit(state, 'main').map((b) => b.line),
    [7],
  );
  assert.deepStrictEqual(breakpointsForUnit(state, 'spec'), []);
});

test('pruneBreakpoints descarta só a unit que encurtou e preserva a identidade sem mudança', () => {
  let state = createDebugState({ owner: 'QC', name: 'PKG', type: 'PACKAGE' });
  const program = { namespace: 2, name: 'PKG', owner: 'QC' };
  state = toggleBreakpoint(state, { unit: 'body', line: 3, program }).state;
  state = toggleBreakpoint(state, { unit: 'body', line: 9, program }).state;
  state = toggleBreakpoint(state, { unit: 'main', line: 7, program }).state;

  const pruned = pruneBreakpoints(state, 'body', 5);
  assert.deepStrictEqual(
    pruned.breakpoints.map((b) => `${b.unit}#${b.line}`),
    ['body#3', 'main#7'],
  );
  assert.strictEqual(pruneBreakpoints(pruned, 'body', 5), pruned);
});

test('classifyDebugStop separa próprio schema, unit externa e owner externo', () => {
  const doc = { owner: 'QC', name: 'PKG' };
  assert.strictEqual(
    classifyDebugStop({ ended: false, owner: 'QC', unit: 'PKG' }, doc),
    'current',
  );
  assert.strictEqual(
    classifyDebugStop({ ended: false, owner: 'QC', unit: 'OUTRA' }, doc),
    'external-unit',
  );
  assert.strictEqual(
    classifyDebugStop({ ended: false, owner: 'SYS', unit: 'DBMS_OUTPUT' }, doc),
    'external-owner',
  );
  assert.strictEqual(
    classifyDebugStop({ ended: true, owner: 'QC', unit: 'PKG' }, doc),
    'ended',
  );
  assert.strictEqual(
    classifyDebugStop({ ended: false, owner: '', unit: '' }, doc),
    'entry',
  );
  assert.strictEqual(
    classifyDebugStop({ ended: false, owner: '', unit: '', line: 4 }, doc),
    'current',
    'cursor block com owner nulo mantém a linha',
  );
});

test('isDebugIdentifier aceita nomes PL/SQL simples e citados, rejeita lixo', () => {
  for (const name of ['v_total', 'P_VALUE', 'x$1', '"nome composto"']) {
    assert.strictEqual(isDebugIdentifier(name), true, name);
  }
  for (const name of ['1abc', 'a-b', 'a b', '"sem fechar']) {
    assert.strictEqual(isDebugIdentifier(name), false, name);
  }
});

test('debugHoverContents formata valor, tipo e frame como o hover do Program Window', () => {
  assert.deepStrictEqual(debugHoverContents('V_TOTAL', '150', { type: 'NUMBER' }), {
    contents: [
      { value: '**V_TOTAL**  `150`' },
      { value: 'tipo: `NUMBER`' },
      { value: 'frame atual' },
    ],
  });
  assert.deepStrictEqual(debugHoverContents('P_VALUE', 'NULL'), {
    contents: [
      { value: '**P_VALUE**  `NULL`' },
      { value: 'frame atual' },
    ],
  });
});

test('debugHoverContents trunca valores longos e aceita rótulo de frame externo', () => {
  const hover = debugHoverContents('V_CLOB', 'C'.repeat(1100), {
    frameLabel: 'frame atual (unit externa)',
  });
  assert.ok(hover.contents[0].value.length < 1100);
  assert.ok(hover.contents[0].value.includes('…'));
  assert.ok(hover.contents[0].value.endsWith('…`'));
  assert.deepStrictEqual(hover.contents[1], { value: 'frame atual (unit externa)' });
});

test('isDebugActive cobre starting/running/suspended', () => {
  for (const status of ['starting', 'running', 'suspended', 'closing']) {
    assert.strictEqual(isDebugActive(status), true, status);
  }
  for (const status of ['idle', 'ended', 'error']) {
    assert.strictEqual(isDebugActive(status), false, status);
  }
});

// ---------------------------------------------------------------------------
// seletor de subprogramas
// ---------------------------------------------------------------------------
test('formatSubprogramSignature monta a assinatura legível', () => {
  assert.strictEqual(
    formatSubprogramSignature('PRC', [{ name: 'num', dataType: 'NUMBER', mode: 'IN' }]),
    'PRC(num IN NUMBER)',
  );
  assert.strictEqual(
    formatSubprogramSignature('prc', [
      { name: 'num', dataType: 'NUMBER', mode: 'IN' },
      { name: 'v', dataType: 'VARCHAR2', mode: 'OUT' },
    ]),
    'prc(num IN NUMBER, v OUT VARCHAR2)',
  );
  assert.strictEqual(formatSubprogramSignature('PRC', []), 'PRC');
});

test('debugSubprogramLabel mostra o overload quando existe', () => {
  assert.strictEqual(
    debugSubprogramLabel({ subprogram: 'PRC', overload: null }),
    'PRC',
  );
  assert.strictEqual(
    debugSubprogramLabel({ subprogram: 'PRC', overload: '2' }),
    'PRC (overload 2)',
  );
});

test('debugSubprogramOptionLabel mostra assinatura e overload', () => {
  assert.strictEqual(
    debugSubprogramOptionLabel({
      name: 'INNER',
      overload: '1',
      parameters: [{ name: 'P_VALUE', mode: 'IN', dataType: 'NUMBER' }],
    }),
    'INNER (P_VALUE IN NUMBER) · overload 1',
  );
  assert.strictEqual(
    debugSubprogramOptionLabel({ name: 'INNER', overload: null }),
    'INNER',
  );
});

test('debugSubprogramAtLine acha o subprograma do cursor no Corpo do package', () => {
  const source = [
    'PACKAGE BODY PKG IS',                 // 1
    '  PROCEDURE p_one IS',                // 2
    '    v_a NUMBER;',                     // 3
    '  BEGIN',                             // 4
    '    NULL;',                           // 5
    '  END p_one;',                        // 6
    '  PROCEDURE p_two IS',                // 7
    '    v_b NUMBER;',                     // 8
    '  BEGIN',                             // 9
    '    NULL;',                           // 10
    '  END p_two;',                        // 11
    'BEGIN',                               // 12
    '  NULL;',                             // 13
    'END PKG;',                            // 14
  ].join('\n');
  assert.strictEqual(debugSubprogramAtLine(source, 3), 'P_ONE');
  assert.strictEqual(debugSubprogramAtLine(source, 4), 'P_ONE');
  assert.strictEqual(debugSubprogramAtLine(source, 9), 'P_TWO');
  assert.strictEqual(debugSubprogramAtLine(source, 1), null);
  assert.strictEqual(debugSubprogramAtLine(source, 13), null);
});

test('debugSubprogramAtLine desambigua overload e ignora strings/comentários', () => {
  const source = [
    'PACKAGE BODY PKG IS',                              // 1
    '  PROCEDURE inner(p_value IN NUMBER) IS',          // 2
    '    l_total NUMBER := p_value;',                   // 3
    '  BEGIN',                                           // 4
    '    -- procedure fake_in_comment IS',               // 5
    '    NULL;',                                         // 6
    '  END inner;',                                      // 7
    '  PROCEDURE inner(p_value IN VARCHAR2) IS',        // 8
    '    l_text VARCHAR2(100) := \'procedure x is\';',   // 9
    '  BEGIN',                                           // 10
    '    NULL;',                                         // 11
    '  END inner;',                                      // 12
    'END PKG;',                                          // 13
  ].join('\n');
  assert.strictEqual(debugSubprogramAtLine(source, 3), 'INNER');
  assert.strictEqual(debugSubprogramAtLine(source, 9), 'INNER');
  assert.strictEqual(debugSubprogramAtLine(source, 5), 'INNER');
  assert.strictEqual(debugSubprogramAtLine(source, 13), null);
});

test('debugSubprogramAtLineInfo identifica a ocorrência do overload', () => {
  const source = [
    'PACKAGE BODY PKG IS',                              // 1
    '  PROCEDURE inner(p_value IN NUMBER) IS',          // 2
    '    l_total NUMBER := p_value;',                   // 3
    '  BEGIN',                                           // 4
    '    NULL;',                                         // 5
    '  END inner;',                                      // 6
    '  PROCEDURE inner(p_value IN VARCHAR2) IS',        // 7
    '    l_text VARCHAR2(100) := p_value;',             // 8
    '  BEGIN',                                           // 9
    '    NULL;',                                         // 10
    '  END inner;',                                      // 11
    'END PKG;',                                          // 12
  ].join('\n');
  assert.deepStrictEqual(debugSubprogramAtLineInfo(source, 3), {
    name: 'INNER',
    occurrence: 0,
  });
  assert.deepStrictEqual(debugSubprogramAtLineInfo(source, 9), {
    name: 'INNER',
    occurrence: 1,
  });
});

test('debugSubprogramForBreakpoints escolhe o overload e separa breakpoint privado', () => {
  const source = [
    'PACKAGE BODY PKG IS',                                // 1
    '  PROCEDURE p_priv IS',                              // 2
    '  BEGIN NULL; END p_priv;',                          // 3
    '  PROCEDURE inner(p_value IN NUMBER) IS',            // 4
    '  BEGIN NULL; END inner;',                           // 5
    '  PROCEDURE inner(p_value IN VARCHAR2) IS',          // 6
    '  BEGIN NULL; END inner;',                           // 7
    'END PKG;',                                            // 8
  ].join('\n');
  const subprograms = [
    { name: 'INNER', overload: '1' },
    { name: 'INNER', overload: '2' },
  ];
  const sourceForUnit = (unit) => (unit === 'body' ? source : '');
  const first = debugSubprogramForBreakpoints(
    subprograms,
    [{ unit: 'body', line: 5 }],
    sourceForUnit,
  );
  assert.deepStrictEqual(first, { subprogram: subprograms[0], privateName: null });

  const second = debugSubprogramForBreakpoints(
    subprograms,
    [{ unit: 'body', line: 7 }],
    sourceForUnit,
  );
  assert.deepStrictEqual(second, { subprogram: subprograms[1], privateName: null });

  const privateBp = debugSubprogramForBreakpoints(
    subprograms,
    [{ unit: 'body', line: 3 }],
    sourceForUnit,
  );
  assert.deepStrictEqual(privateBp, { subprogram: null, privateName: 'P_PRIV' });

  const none = debugSubprogramForBreakpoints(
    subprograms,
    [{ unit: 'body', line: 1 }],
    sourceForUnit,
  );
  assert.deepStrictEqual(none, { subprogram: null, privateName: null });
});

test('debugSubprogramAtLine acha a declaração no Cabeçalho do package', () => {
  const source = [
    'PACKAGE PKG IS',                    // 1
    '  PROCEDURE p_one;',                // 2
    '  FUNCTION f_two RETURN NUMBER;',   // 3
    'END PKG;',                          // 4
  ].join('\n');
  assert.strictEqual(debugSubprogramAtLine(source, 2), 'P_ONE');
  assert.strictEqual(debugSubprogramAtLine(source, 3), 'F_TWO');
  assert.strictEqual(debugSubprogramAtLine(source, 1), null);
});

// ---------------------------------------------------------------------------
// despacho central de comandos (P1/FR-9)
// ---------------------------------------------------------------------------
test('F9 resolve Iniciar no idle e Continuar quando suspenso', () => {
  assert.strictEqual(resolveDebugCommand({ key: 'F9' }, 'idle'), 'debug.start');
  assert.strictEqual(resolveDebugCommand({ key: 'F9' }, 'suspended'), 'debug.continue');
});

test('F10/F11/Shift+F11 são os steps com a sessão suspensa', () => {
  assert.strictEqual(resolveDebugCommand({ key: 'F10' }, 'suspended'), 'debug.stepOver');
  assert.strictEqual(resolveDebugCommand({ key: 'F11' }, 'suspended'), 'debug.stepInto');
  assert.strictEqual(
    resolveDebugCommand({ key: 'F11', shiftKey: true }, 'suspended'),
    'debug.stepOut',
  );
  assert.strictEqual(resolveDebugCommand({ key: 'F10' }, 'idle'), null);
});

test('Shift+F5 é Stop quando há sessão ativa', () => {
  for (const status of ['starting', 'running', 'suspended']) {
    assert.strictEqual(
      resolveDebugCommand({ key: 'F5', shiftKey: true }, status),
      'debug.stop',
      status,
    );
  }
  assert.strictEqual(resolveDebugCommand({ key: 'F5', shiftKey: true }, 'idle'), null);
});

test('Ctrl+B alterna breakpoint em qualquer estado', () => {
  for (const status of ['idle', 'starting', 'running', 'suspended']) {
    assert.strictEqual(
      resolveDebugCommand({ key: 'b', ctrlKey: true }, status),
      'debug.toggleBreakpoint',
      status,
    );
  }
});

test('monacoKeyName traduz os chords do registro para o KeyCode do Monaco', () => {
  assert.strictEqual(monacoKeyName({ key: 'F9' }), 'F9');
  assert.strictEqual(monacoKeyName({ key: 'F10' }), 'F10');
  assert.strictEqual(monacoKeyName({ key: 'B', ctrl: true }), 'KeyB');
});

test('badge e tooltip de debug usam o keymap central customizado', () => {
  const keymap = {
    'debug.start': ['Ctrl+F9'],
    'debug.continue': ['Ctrl+F9'],
    'debug.stepOver': ['Alt+F10'],
    'debug.stop': [],
  };
  assert.strictEqual(debugCommandShortcut('debug.start', keymap), 'Ctrl+F9');
  assert.strictEqual(debugCommandTitle('debug.start', keymap), 'Iniciar (Ctrl+F9)');
  assert.strictEqual(debugCommandShortcut('debug.stepOver', keymap), 'Alt+F10');
  /* Comando desativado: sem badge e sem sufixo no tooltip. */
  assert.strictEqual(debugCommandShortcut('debug.stop', keymap), '');
  assert.strictEqual(debugCommandTitle('debug.stop', keymap), 'Stop');
  /* Comando ausente no mapa cai no default; sem mapa também. */
  assert.strictEqual(debugCommandShortcut('debug.stepInto', keymap), 'F11');
  assert.strictEqual(debugCommandShortcut('debug.start'), 'F9');
});

test('resolveDebugChord aplica o keymap central e o estado da sessão', () => {
  const keymap = {
    'debug.start': ['Ctrl+F9'],
    'debug.continue': ['Ctrl+F9'],
    'debug.stepOver': ['Alt+F10'],
    'debug.stop': [],
  };
  assert.strictEqual(resolveDebugChord('Ctrl+F9', 'idle', keymap), 'debug.start');
  assert.strictEqual(resolveDebugChord('Ctrl+F9', 'suspended', keymap), 'debug.continue');
  /* O default F9 não vale quando o usuário trocou o chord. */
  assert.strictEqual(resolveDebugChord('F9', 'idle', keymap), null);
  assert.strictEqual(resolveDebugChord('Alt+F10', 'suspended', keymap), 'debug.stepOver');
  assert.strictEqual(resolveDebugChord('Alt+F10', 'idle', keymap), null);
  /* Comando desativado ([]): o chord default não dispara mais. */
  assert.strictEqual(resolveDebugChord('Shift+F5', 'running', keymap), null);
  /* Sem keymap, defaults do registro. */
  assert.strictEqual(resolveDebugChord('F9', 'idle'), 'debug.start');
});

test('registro central cobre os comandos do PRD-003 sem hardcode nos componentes', () => {
  const ids = DEBUG_COMMANDS.map((c) => c.id);
  for (const id of [
    'debug.start',
    'debug.continue',
    'debug.stepOver',
    'debug.stepInto',
    'debug.stepOut',
    'debug.stop',
    'debug.toggleBreakpoint',
  ]) {
    assert.ok(ids.includes(id), id);
  }
  assert.strictEqual(debugCommandTitle('debug.start'), 'Iniciar (F9)');
  assert.strictEqual(debugCommandTitle('debug.continue'), 'Continuar (F9)');
  assert.strictEqual(debugCommandTitle('debug.stop'), 'Stop (Shift+F5)');
  assert.strictEqual(debugCommandTitle('debug.toggleBreakpoint'), 'Alternar breakpoint (Ctrl+B)');
  assert.deepStrictEqual(DEBUG_KEYMAP['debug.start'], [{ key: 'F9' }]);
  assert.deepStrictEqual(DEBUG_KEYMAP['debug.stop'], [{ key: 'F5', shift: true }]);
});

test('debugCommandShortcut devolve o badge kbd de cada comando', () => {
  assert.strictEqual(debugCommandShortcut('debug.start'), 'F9');
  assert.strictEqual(debugCommandShortcut('debug.continue'), 'F9');
  assert.strictEqual(debugCommandShortcut('debug.stepOver'), 'F10');
  assert.strictEqual(debugCommandShortcut('debug.stepInto'), 'F11');
  assert.strictEqual(debugCommandShortcut('debug.stepOut'), 'Shift+F11');
  assert.strictEqual(debugCommandShortcut('debug.stop'), 'Shift+F5');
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
