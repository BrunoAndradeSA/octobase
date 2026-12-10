/** Testes de electron/editValues.ts (normalização, validação e SQL do post).
 *  Rodar via: npm run test:edit-values (compila em .tmp/editvalues). */
'use strict';

const assert = require('assert');
const {
  normalizeNumberInput,
  validateEditValue,
  buildUpdate,
  buildBlobUpdate,
  buildRefreshSelect,
  CLOB_EDIT_MAX_CHARS,
} = require('../../.tmp/editvalues/editValues.js');

let passed = 0;

function textCol(over = {}) {
  return {
    base: 'ENAME',
    kind: 'text',
    nativeType: 'VARCHAR2',
    typeLabel: 'VARCHAR2(10)',
    nullable: true,
    editable: true,
    maxChars: 10,
    maxBytes: 40,
    ...over,
  };
}
function numberCol(over = {}) {
  return {
    base: 'SAL',
    kind: 'number',
    nativeType: 'NUMBER',
    typeLabel: 'NUMBER(10,2)',
    nullable: true,
    editable: true,
    precision: 10,
    scale: 2,
    ...over,
  };
}
function dateCol() {
  return {
    base: 'DT',
    kind: 'date',
    nativeType: 'DATE',
    typeLabel: 'DATE',
    nullable: true,
    editable: true,
  };
}
function tsCol() {
  return {
    base: 'TS',
    kind: 'timestamp',
    nativeType: 'TIMESTAMP',
    typeLabel: 'TIMESTAMP(6)',
    nullable: true,
    editable: true,
  };
}
function rawCol(over = {}) {
  return {
    base: 'RAW_DATA',
    kind: 'raw',
    nativeType: 'RAW',
    typeLabel: 'RAW(2)',
    nullable: true,
    editable: true,
    maxBytes: 2,
    ...over,
  };
}
function clobCol(over = {}) {
  return {
    base: 'CLOB_DATA',
    kind: 'clob',
    nativeType: 'CLOB',
    typeLabel: 'CLOB',
    nullable: true,
    editable: true,
    ...over,
  };
}
function blobCol(over = {}) {
  return {
    base: 'BLOB_DATA',
    kind: 'blob',
    nativeType: 'BLOB',
    typeLabel: 'BLOB',
    nullable: true,
    editable: true,
    ...over,
  };
}

/* ---------------------------- normalização ---------------------------- */

assert.deepStrictEqual(normalizeNumberInput('1,5'), { ok: true, value: '1.5' });
assert.deepStrictEqual(normalizeNumberInput('1.5'), { ok: true, value: '1.5' });
assert.deepStrictEqual(normalizeNumberInput('-1,5'), { ok: true, value: '-1.5' });
assert.deepStrictEqual(normalizeNumberInput('+1.5'), { ok: true, value: '1.5' });
assert.deepStrictEqual(normalizeNumberInput(' 42 '), { ok: true, value: '42' });
assert.deepStrictEqual(normalizeNumberInput('1e3'), { ok: true, value: '1000' });
assert.deepStrictEqual(normalizeNumberInput('1E-3'), { ok: true, value: '0.001' });
assert.deepStrictEqual(normalizeNumberInput('001.50'), { ok: true, value: '1.5' });
assert.deepStrictEqual(normalizeNumberInput('.5'), { ok: true, value: '0.5' });
assert.deepStrictEqual(normalizeNumberInput('5.'), { ok: true, value: '5' });
assert.deepStrictEqual(normalizeNumberInput('1,000'), { ok: true, value: '1' });
passed += 10;

for (const bad of ['1.234,56', '1,234.56', 'abc', '', '1e', '1..2', '--1']) {
  assert.strictEqual(normalizeNumberInput(bad).ok, false, `deveria rejeitar ${bad}`);
  passed++;
}

/* ------------------------------ validação ------------------------------ */

assert.deepStrictEqual(validateEditValue(textCol(), 'abc'), { ok: true, value: 'abc' });
assert.deepStrictEqual(validateEditValue(textCol(), ''), { ok: true, value: null });
assert.strictEqual(validateEditValue(textCol({ nullable: false }), '').ok, false);
assert.strictEqual(validateEditValue(textCol({ nullable: false }), null).ok, false);
assert.strictEqual(validateEditValue(textCol(), '12345678901').ok, false); // 11 chars
assert.strictEqual(validateEditValue(textCol(), '😀😀😀😀😀😀').ok, true); // 6 chars
assert.strictEqual(validateEditValue(textCol({ maxChars: 10, maxBytes: 5 }), 'ééé').ok, false); // 6 bytes
assert.strictEqual(validateEditValue(textCol({ maxChars: 10, maxBytes: 5 }), 'éé').ok, true);
passed += 9;

assert.deepStrictEqual(validateEditValue(numberCol(), '12345678.90'), { ok: true, value: '12345678.9' });
assert.strictEqual(validateEditValue(numberCol(), '123456789.0').ok, false); // 9 inteiros
assert.strictEqual(validateEditValue(numberCol(), '1.234').ok, false); // 3 decimais
assert.strictEqual(validateEditValue(numberCol(), '1.234,56').ok, false);
assert.deepStrictEqual(validateEditValue(numberCol(), '-1.5'), { ok: true, value: '-1.5' });
assert.deepStrictEqual(validateEditValue(numberCol(), ''), { ok: true, value: null });
assert.strictEqual(validateEditValue(numberCol({ nullable: false }), '').ok, false);
assert.deepStrictEqual(
  validateEditValue({ ...numberCol(), precision: null, scale: null, typeLabel: 'NUMBER' }, '12345678901234567890123456789012345678'),
  { ok: true, value: '12345678901234567890123456789012345678' },
);
assert.strictEqual(
  validateEditValue({ ...numberCol(), precision: null, scale: null }, '123456789012345678901234567890123456789').ok,
  false,
);
{
  const loose = { ...numberCol(), precision: null, scale: null, typeLabel: 'NUMBER' };
  assert.deepStrictEqual(validateEditValue(loose, '1.5'), { ok: true, value: '1.5' });
  const float = { ...loose, nativeType: 'FLOAT', typeLabel: 'FLOAT' };
  assert.deepStrictEqual(validateEditValue(float, '1.5'), { ok: true, value: '1.5' });
  const binary = { ...loose, nativeType: 'BINARY_DOUBLE', typeLabel: 'BINARY_DOUBLE' };
  assert.deepStrictEqual(validateEditValue(binary, '1.5'), { ok: true, value: '1.5' });
  const p25 = { ...numberCol(), precision: 2, scale: 5, typeLabel: 'NUMBER(2,5)' };
  assert.deepStrictEqual(validateEditValue(p25, '0.00012'), { ok: true, value: '0.00012' });
  assert.deepStrictEqual(validateEditValue(p25, '0'), { ok: true, value: '0' });
  assert.strictEqual(validateEditValue(p25, '0.0012').ok, false);
  assert.strictEqual(validateEditValue(p25, '0.12').ok, false);
  const p22 = { ...numberCol(), precision: 2, scale: 2, typeLabel: 'NUMBER(2,2)' };
  assert.deepStrictEqual(validateEditValue(p22, '0.12'), { ok: true, value: '0.12' });
  assert.strictEqual(validateEditValue(p22, '1.2').ok, false);
  /* 1e-40 tem um dígito significativo: é válido em NUMBER sem precisão,
     embora a fração tenha 40 casas. */
  const tiny = validateEditValue({ ...loose, typeLabel: 'NUMBER' }, '1e-40');
  assert.strictEqual(tiny.ok, true);
  assert.match(tiny.value, /^0\.0{39}1$/);
  passed += 9;
}
passed += 9;

assert.deepStrictEqual(validateEditValue(dateCol(), '2026-11-21T14:30:00'), {
  ok: true,
  value: '2026-11-21T14:30:00',
});
assert.strictEqual(validateEditValue(dateCol(), '2026-02-30T00:00:00').ok, false);
assert.strictEqual(validateEditValue(dateCol(), '2026-11-21 14:30:00').ok, false);
assert.deepStrictEqual(validateEditValue(dateCol(), ''), { ok: true, value: null });
assert.deepStrictEqual(validateEditValue(tsCol(), '2026-11-21T14:30:00'), {
  ok: true,
  value: '2026-11-21T14:30:00.000000000',
});
assert.deepStrictEqual(validateEditValue(tsCol(), '2026-11-21T14:30:00.123'), {
  ok: true,
  value: '2026-11-21T14:30:00.123000000',
});
assert.strictEqual(validateEditValue(tsCol(), '2026-11-21T14:30:00.1234567890').ok, false);
passed += 7;

assert.deepStrictEqual(validateEditValue(rawCol(), '0xA1b2'), { ok: true, value: 'A1B2' });
assert.strictEqual(validateEditValue(rawCol(), 'A1B').ok, false);
assert.strictEqual(validateEditValue(rawCol(), 'A1B2C3').ok, false);
assert.deepStrictEqual(validateEditValue(rawCol(), ''), { ok: true, value: null });
passed += 4;

assert.deepStrictEqual(validateEditValue(clobCol(), 'hello'), { ok: true, value: 'hello' });
assert.deepStrictEqual(validateEditValue(clobCol(), ''), { ok: true, value: '' });
assert.strictEqual(validateEditValue(clobCol(), 'x'.repeat(CLOB_EDIT_MAX_CHARS + 1)).ok, false);
assert.strictEqual(validateEditValue(blobCol(), 'abc').ok, false, 'BLOB exige upload');
assert.deepStrictEqual(validateEditValue(blobCol(), null), { ok: true, value: null });
assert.strictEqual(validateEditValue(blobCol({ nullable: false }), null).ok, false);
assert.strictEqual(validateEditValue(textCol({ editable: false }), 'x').ok, false);
passed += 7;

/* -------------------------------- SQL --------------------------------- */

{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, textCol(), 'AAA', 'abc');
  assert.strictEqual(
    update.sql,
    'update "SCOTT"."EMP" set "ENAME" = :v where rowid = :rid',
  );
  assert.deepStrictEqual(update.binds, { v: 'abc', rid: 'AAA' });
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, textCol(), 'AAA', null);
  assert.strictEqual(update.sql, 'update "SCOTT"."EMP" set "ENAME" = NULL where rowid = :rid');
  assert.deepStrictEqual(update.binds, { rid: 'AAA' });
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, numberCol(), 'AAA', '1.5');
  assert.match(update.sql, /to_number\(:v, '9+D9+', 'NLS_NUMERIC_CHARACTERS=''\.\,'''\)/i);
  assert.deepStrictEqual(update.binds, { v: '1.5', rid: 'AAA' });
  const integer = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, numberCol(), 'AAA', '42');
  assert.match(integer.sql, /to_number\(:v, '9+', 'NLS_NUMERIC_CHARACTERS=''\.\,'''\)/i);
  assert.doesNotMatch(integer.sql, /D9/);
  const negative = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, numberCol(), 'AAA', '-1.5');
  assert.match(negative.sql, /to_number\(:v, 'S9+D9+', 'NLS_NUMERIC_CHARACTERS=''\.\,'''\)/i);
  const formatOf = sql => /to_number\(:v, '([^']+)'/i.exec(sql)?.[1] ?? '';
  for (const [col, value] of [
    [numberCol(), '1.5'],
    [{ ...numberCol(), precision: 38, scale: 38, typeLabel: 'NUMBER(38,38)' }, '0.123456789'],
    [{ ...numberCol(), precision: 2, scale: 5, typeLabel: 'NUMBER(2,5)' }, '0.00012'],
    [{ ...numberCol(), precision: null, scale: null, typeLabel: 'NUMBER' }, '1234.56'],
  ]) {
    const sql = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, col, 'AAA', value).sql;
    const format = formatOf(sql);
    assert.ok(format.length > 0 && format.length <= 63, `formato ${format} (${format.length})`);
  }
  const binary = buildUpdate(
    { owner: 'SCOTT', table: 'EMP' },
    { ...numberCol(), nativeType: 'BINARY_DOUBLE', typeLabel: 'BINARY_DOUBLE' },
    'AAA',
    '1.5',
  );
  assert.strictEqual(binary.sql, 'update "SCOTT"."EMP" set "SAL" = :v where rowid = :rid');
  assert.deepStrictEqual(binary.binds, { v: 1.5, rid: 'AAA' });
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, dateCol(), 'AAA', '2026-11-21T14:30:00');
  assert.match(update.sql, /to_date\(:v, 'YYYY-MM-DD"T"HH24:MI:SS'\)/i);
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, tsCol(), 'AAA', '2026-11-21T14:30:00.123000000');
  assert.match(update.sql, /to_timestamp\(:v, 'YYYY-MM-DD"T"HH24:MI:SS\.FF9'\)/i);
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, rawCol(), 'AAA', 'A1B2');
  assert.match(update.sql, /hextoraw\(:v\)/i);
  assert.deepStrictEqual(update.binds, { v: 'A1B2', rid: 'AAA' });
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, clobCol(), 'AAA', 'hello');
  assert.strictEqual(update.lobType, 'clob');
  assert.deepStrictEqual(update.binds, { v: 'hello', rid: 'AAA' });
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, clobCol(), 'AAA', '');
  assert.match(update.sql, /set "CLOB_DATA" = EMPTY_CLOB\(\)/i);
  assert.deepStrictEqual(update.binds, { rid: 'AAA' });
  passed++;
}
{
  const update = buildUpdate({ owner: 'SCOTT', table: 'EMP' }, clobCol({ nativeType: 'NCLOB', typeLabel: 'NCLOB' }), 'AAA', 'x');
  assert.strictEqual(update.lobType, 'nclob');
  passed++;
}
{
  const update = buildBlobUpdate({ owner: 'SCOTT', table: 'EMP' }, blobCol(), 'AAA', false);
  assert.strictEqual(update.sql, 'update "SCOTT"."EMP" set "BLOB_DATA" = :v where rowid = :rid');
  assert.deepStrictEqual(update.binds, { rid: 'AAA' });
  passed++;
}
{
  const update = buildBlobUpdate({ owner: 'SCOTT', table: 'EMP' }, blobCol(), 'AAA', true);
  assert.match(update.sql, /set "BLOB_DATA" = EMPTY_BLOB\(\)/i);
  passed++;
}
{
  const select = buildRefreshSelect({ owner: 'SCOTT', table: 'EMP' }, ['EMPNO', 'SAL'], 'AAA');
  assert.strictEqual(
    select,
    'select "EMPNO", "SAL" from "SCOTT"."EMP" where rowid = :rid',
  );
  passed++;
}
{
  const select = buildRefreshSelect({ owner: 'SCOTT', table: 'EMP' }, ['A"B'], 'AAA');
  assert.match(select, /"A""B"/);
  passed++;
}

console.log(`${passed} passed`);
