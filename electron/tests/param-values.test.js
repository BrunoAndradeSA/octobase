/** Testes do modelo puro do diálogo de parâmetros (PRD-004, FR-3/P5).
 *  Rodar via: npm run test:param-values (compila src/debug em .tmp/paramvalues). */
'use strict';

const assert = require('assert');

const {
  createParamFields,
  validateParamFields,
  normalizeParamMode,
  parseHexValue,
  formatLocalDateTime,
} = require('../../.tmp/paramvalues/paramValues.js');

const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

function param(overrides) {
  return {
    name: 'P_A',
    dataType: 'NUMBER',
    mode: 'IN',
    position: 1,
    default: null,
    supported: true,
    ...overrides,
  };
}

function field(overrides) {
  return {
    name: 'P_A',
    dataType: 'NUMBER',
    mode: 'IN',
    supported: true,
    value: '',
    isNull: false,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// inicialização
// ---------------------------------------------------------------------------
test('createParamFields preenche DEFAULT_VALUE e remove aspas de texto', () => {
  const fields = createParamFields([
    param({ name: 'P_TXT', dataType: 'VARCHAR2(30)', default: "'X'" }),
    param({ name: 'P_NUM', dataType: 'NUMBER', default: '0' }),
    param({ name: 'P_OUT', dataType: 'VARCHAR2(10)', mode: 'OUT', default: null }),
  ]);
  assert.strictEqual(fields[0].value, 'X');
  assert.strictEqual(fields[1].value, '0');
  assert.strictEqual(fields[2].isNull, true);
});

test('createParamFields normaliza IN/OUT e BOOLEAN', () => {
  assert.strictEqual(normalizeParamMode('IN/OUT'), 'IN OUT');
  assert.strictEqual(normalizeParamMode('out'), 'OUT');
  const fields = createParamFields([
    param({ name: 'B', dataType: 'BOOLEAN', mode: 'IN OUT', default: 'TRUE' }),
  ]);
  assert.strictEqual(fields[0].mode, 'IN OUT');
  assert.strictEqual(fields[0].value, 'TRUE');
  assert.strictEqual(fields[0].isNull, false);
});

// ---------------------------------------------------------------------------
// validação / valores
// ---------------------------------------------------------------------------
test('IN numérico válido vira valor e inválido vira erro inline', () => {
  const ok = validateParamFields([field({ value: '42.5' })]);
  assert.strictEqual(ok.ok, true);
  assert.deepStrictEqual(ok.values[0], {
    name: 'P_A',
    dataType: 'NUMBER',
    mode: 'IN',
    value: '42.5',
    hasValue: true,
  });

  const bad = validateParamFields([field({ value: 'abc' })]);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.errors.P_A, /numérico/i);
});

test('IN aceita NULL explícito e recusa vazio', () => {
  const nullOk = validateParamFields([field({ value: 'NULL' })]);
  assert.strictEqual(nullOk.ok, true);
  assert.strictEqual(nullOk.values[0].value, null);
  assert.strictEqual(nullOk.values[0].hasValue, true);

  const empty = validateParamFields([field({ value: '   ' })]);
  assert.strictEqual(empty.ok, false);
  assert.match(empty.errors.P_A, /valor/i);
});

test('OUT/IN OUT vazio é BIND_OUT; preenchido é BIND_INOUT', () => {
  const empty = validateParamFields([field({ mode: 'OUT', value: '', isNull: true })]);
  assert.strictEqual(empty.ok, true);
  assert.strictEqual(empty.values[0].hasValue, false);
  assert.strictEqual(empty.values[0].value, undefined);

  const filled = validateParamFields([
    field({ mode: 'IN OUT', dataType: 'VARCHAR2(10)', value: 'abc' }),
  ]);
  assert.strictEqual(filled.ok, true);
  assert.strictEqual(filled.values[0].hasValue, true);
  assert.strictEqual(filled.values[0].value, 'abc');
});

test('BOOLEAN é tri-state e rejeita valor desconhecido', () => {
  const t = validateParamFields([field({ dataType: 'BOOLEAN', value: 'TRUE' })]);
  assert.strictEqual(t.values[0].value, true);
  const f = validateParamFields([field({ dataType: 'BOOLEAN', value: 'FALSE' })]);
  assert.strictEqual(f.values[0].value, false);
  const n = validateParamFields([field({ dataType: 'BOOLEAN', value: 'NULL' })]);
  assert.strictEqual(n.values[0].value, null);
  assert.strictEqual(n.values[0].hasValue, true);
  const bad = validateParamFields([field({ dataType: 'BOOLEAN', value: 'talvez' })]);
  assert.strictEqual(bad.ok, false);
});

test('hex de RAW/BLOB aceita X, 0x e bare, exige dígitos pares', () => {
  assert.strictEqual(parseHexValue("X'0aFF'"), '0aFF');
  assert.strictEqual(parseHexValue('0xA0'), 'A0');
  assert.strictEqual(parseHexValue('beef'), 'beef');
  assert.throws(() => parseHexValue('ABC'), /pares/i);
  assert.throws(() => parseHexValue('zz'), /hexadecimal/i);

  const ok = validateParamFields([
    field({ dataType: 'RAW(16)', value: "X'0AFF'" }),
  ]);
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.values[0].value, '0AFF');
});

test('DATE valida ISO e aceita SYSDATE; inválida não vai ao Oracle', () => {
  for (const value of ['2026-01-02', '2026-01-02 03:04:05']) {
    const ok = validateParamFields([field({ dataType: 'DATE', value })]);
    assert.strictEqual(ok.ok, true, value);
  }
  const sys = validateParamFields([field({ dataType: 'DATE', value: 'SYSDATE' })]);
  assert.strictEqual(sys.ok, true);
  const bad = validateParamFields([field({ dataType: 'DATE', value: '02/01/2026' })]);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.errors.P_A, /data/i);
});
test('SYSDATE usa a data/hora local, não o UTC do relógio do cliente', () => {
  assert.strictEqual(
    formatLocalDateTime(new Date(2026, 0, 2, 3, 4, 5)),
    '2026-01-02 03:04:05',
  );
});
test('texto preserva espaços e aceita NULL literal entre aspas', () => {
  const spaced = validateParamFields([
    field({ dataType: 'VARCHAR2(10)', value: '  x  ' }),
  ]);
  assert.strictEqual(spaced.ok, true);
  assert.strictEqual(spaced.values[0].value, '  x  ');

  const sqlNull = validateParamFields([field({ dataType: 'VARCHAR2(10)', value: 'NULL' })]);
  assert.strictEqual(sqlNull.values[0].value, null);

  const literal = validateParamFields([
    field({ dataType: 'VARCHAR2(10)', value: "'NULL'" }),
  ]);
  assert.strictEqual(literal.ok, true);
  assert.strictEqual(literal.values[0].value, 'NULL');
});

test('respeita o comprimento de VARCHAR2/CHAR e o teto de 32 KB do hex', () => {
  const longText = validateParamFields([
    field({ dataType: 'VARCHAR2(3)', value: 'abcd' }),
  ]);
  assert.strictEqual(longText.ok, false);
  assert.match(longText.errors.P_A, /comprimento/i);

  const hugeHex = validateParamFields([
    field({ dataType: 'RAW(40000)', value: 'AA'.repeat(33000) }),
  ]);
  assert.strictEqual(hugeHex.ok, false);
  assert.match(hugeHex.errors.P_A, /32 KB/i);
});

test('tipo não suportado bloqueia com a razão do descritor', () => {
  const res = validateParamFields([
    field({
      dataType: 'EMP%ROWTYPE',
      supported: false,
      unsupportedReason: '%ROWTYPE não suportado no v1',
    }),
  ]);
  assert.strictEqual(res.ok, false);
  assert.match(res.errors.P_A, /%ROWTYPE/);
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
