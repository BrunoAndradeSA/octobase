/** Testes de `electron/packageMembers.ts` — parser do spec de package para o
 *  Code Assistant. O módulo é puro (sem Electron/Oracle) por decisão de design;
 *  aqui provamos a classificação de subprogramas/declarações, o mascaramento de
 *  strings/comentários, nomes citados e o descarte de corpo de package.
 *  Rodar via: npm run test:package-members (compila em .tmp/packagemembers). */
'use strict';
const assert = require('node:assert/strict');

const { parsePackageSpec } = require('../../.tmp/packagemembers/electron/packageMembers.js');

const spec = body => `create or replace package p is\n${body}\nend p;`;

let passed = 0;

/* Entrada vazia/inválida não derruba o parser. */
{
  assert.deepStrictEqual(parsePackageSpec(''), { declarations: [], subprograms: [] });
  assert.deepStrictEqual(parsePackageSpec(null), { declarations: [], subprograms: [] });
  assert.deepStrictEqual(parsePackageSpec('select 1 from dual'), { declarations: [], subprograms: [] });
  passed++;
}

/* Subprogramas: nome em caixa alta (não citado), assinatura preserva a fonte. */
{
  const parsed = parsePackageSpec(spec('procedure run(p_in in number);\nfunction get return number;'));
  assert.deepStrictEqual(parsed.subprograms, [
    { name: 'RUN', key: 'RUN', kind: 'PROCEDURE', signature: 'procedure run(p_in in number)' },
    { name: 'GET', key: 'GET', kind: 'FUNCTION', signature: 'function get return number' },
  ]);
  assert.deepStrictEqual(parsed.declarations, []);
  passed++;
}

/* Declarações: TYPE (record/table/subtype/object/varray/ref cursor),
   VARIABLE, CONSTANT e EXCEPTION. CURSOR/PRAGMA são ignorados. */
{
  const parsed = parsePackageSpec(spec([
    'type rec is record (a number);',
    'type tab is table of number;',
    'subtype sub is number;',
    'type obj is object (x number);',
    'type arr is varray(5) of number;',
    'type refc is ref cursor;',
    'v_count number;',
    'c_max constant number := 10;',
    'e_err exception;',
    'cursor c1 is select 1 from dual;',
    'pragma serially_reusable;',
  ].join('\n')));
  assert.deepStrictEqual(parsed.subprograms, []);

  const byName = new Map(parsed.declarations.map(d => [d.name, d]));
  assert.deepStrictEqual([...byName.keys()].sort(), [
    'ARR', 'C_MAX', 'E_ERR', 'OBJ', 'REC', 'REFC', 'SUB', 'TAB', 'V_COUNT',
  ]);
  assert.strictEqual(byName.get('REC').kind, 'TYPE');
  assert.strictEqual(byName.get('REC').detail, 'TYPE · RECORD');
  assert.strictEqual(byName.get('TAB').detail, 'TYPE · TABLE');
  assert.strictEqual(byName.get('SUB').detail, 'TYPE · SUBTYPE');
  assert.strictEqual(byName.get('OBJ').detail, 'TYPE · OBJECT');
  assert.strictEqual(byName.get('ARR').detail, 'TYPE · VARRAY');
  assert.strictEqual(byName.get('REFC').detail, 'TYPE · REF CURSOR');
  assert.strictEqual(byName.get('V_COUNT').kind, 'VARIABLE');
  assert.strictEqual(byName.get('V_COUNT').detail, 'VARIABLE · NUMBER');
  assert.strictEqual(byName.get('C_MAX').kind, 'CONSTANT');
  assert.strictEqual(byName.get('C_MAX').detail, 'CONSTANT · NUMBER');
  assert.strictEqual(byName.get('E_ERR').kind, 'EXCEPTION');
  assert.strictEqual(byName.get('E_ERR').detail, 'EXCEPTION');
  passed++;
}

/* Nomes citados preservam a caixa (chave = nome exato). */
{
  const parsed = parsePackageSpec(spec('procedure "MixedCase" (x number);'));
  assert.strictEqual(parsed.subprograms.length, 1);
  assert.strictEqual(parsed.subprograms[0].name, 'MixedCase');
  assert.strictEqual(parsed.subprograms[0].key, 'MixedCase');
  passed++;
}

/* `;` dentro de string não encerra o statement (máscara de string). */
{
  const parsed = parsePackageSpec(spec("v_str varchar2(20) := 'a;b';"));
  assert.strictEqual(parsed.subprograms.length, 0);
  assert.strictEqual(parsed.declarations.length, 1);
  assert.strictEqual(parsed.declarations[0].name, 'V_STR');
  assert.strictEqual(parsed.declarations[0].kind, 'VARIABLE');
  assert.strictEqual(parsed.declarations[0].detail, 'VARIABLE · VARCHAR2(20)');
  passed++;
}

/* Declarações repetidas com a mesma chave entram uma única vez. */
{
  const parsed = parsePackageSpec(spec('v_a number;\nv_a number;'));
  assert.strictEqual(parsed.declarations.length, 1);
  passed++;
}

/* Corpo de package (PACKAGE BODY) não é interpretado como spec. */
{
  const parsed = parsePackageSpec('create or replace package body p is\nbegin\n  null;\nend p;');
  assert.deepStrictEqual(parsed, { declarations: [], subprograms: [] });
  passed++;
}

console.log(`package-members: ${passed} passed`);
