/** Testes de objectNavigationCore (src/editor/objectNavigationCore.ts) — planos
 *  2026-10-24-ctrlclick-object-navigation (resolver/URI) e 2026-10-24-objlink-
 *  signal (mapa/ranges/spans). Core puro (sem monaco).
 *  Rodar via: npm run test:object-navigation (compila em .tmp/nav). */
'use strict';
const assert = require('assert');
const {
  EDITABLE_TYPES, isEditableObjectType, resolveObjectAt,
  encodeObjectUri, parseObjectUri,
  buildEditableWordMap, wordRangesInLine, markableSpans,
} = require('../../.tmp/nav/editor/objectNavigationCore.js');

const propria = (type, name) => ({ name, type, owner: 'SCHEMA1', self: true });
const outro = (owner, type, name) => ({ name, type, owner, self: false });

const TESTS = [
  ['match case-insensitive devolve a própria entrada da lista', () => {
    const list = [propria('PROCEDURE', 'PR_MENSAGEM')];
    assert.strictEqual(resolveObjectAt('pr_mensagem', list), list[0]);
    assert.strictEqual(resolveObjectAt('PR_MENSAGEM', list), list[0]);
  }],
  ['tabela própria não distrai de sinônimo editável (Review Focus 1)', () => {
    const tabela = { name: 'REL_REG', type: 'TABLE', owner: 'SCHEMA1', self: true };
    const fn = outro('RH', 'FUNCTION', 'REL_REG');
    assert.strictEqual(resolveObjectAt('rel_reg', [tabela, fn]), fn);
  }],
  ['preferência self entre editáveis de mesmo nome (Review Focus 2)', () => {
    const minha = propria('PACKAGE', 'PX');
    const alheia = outro('RH', 'PROCEDURE', 'PX');
    assert.strictEqual(resolveObjectAt('px', [alheia, minha]), minha);
  }],
  ['sem self, usa a primeira editável (fallback)', () => {
    const segunda = outro('RH', 'PROCEDURE', 'P2');
    const terceira = outro('DBA', 'PROCEDURE', 'P2');
    assert.strictEqual(resolveObjectAt('p2', [segunda, terceira]), segunda);
  }],
  ['package/type: spec vence body no empate self (Revisão Important 1; §7.5)', () => {
    const pBody = propria('PACKAGE BODY', 'PKX');
    const pSpec = propria('PACKAGE', 'PKX');
    assert.strictEqual(resolveObjectAt('pkx', [pBody, pSpec]), pSpec);
    const tBody = propria('TYPE BODY', 'TX');
    const tSpec = propria('TYPE', 'TX');
    assert.strictEqual(resolveObjectAt('tx', [tBody, tSpec]), tSpec);
  }],
  ['só não-editáveis → null', () => {
    const list = [propria('TABLE', 'T1'), propria('VIEW', 'V1')];
    assert.strictEqual(resolveObjectAt('t1', list), null);
  }],
  ['sem match → null; palavra vazia → null', () => {
    const list = [propria('PROCEDURE', 'P1')];
    assert.strictEqual(resolveObjectAt('p9', list), null);
    assert.strictEqual(resolveObjectAt('', list), null);
  }],
  ['nome com $ # _ casa', () => {
    const list = [propria('TRIGGER', 'A$B#C_D')];
    assert.strictEqual(resolveObjectAt('a$b#c_d', list), list[0]);
  }],
  ['EDITABLE_TYPES = 7 exatos (Review Focus 3)', () => {
    assert.deepStrictEqual(
      [...EDITABLE_TYPES].sort(),
      ['FUNCTION', 'PACKAGE', 'PACKAGE BODY', 'PROCEDURE', 'TRIGGER', 'TYPE', 'TYPE BODY'],
    );
    assert.strictEqual(isEditableObjectType('type body'), true);
    assert.strictEqual(isEditableObjectType('view'), false);
  }],
  ['roundtrip do URI: normal, TYPE BODY, especiais, acentos, caixa (Review Focus 4)', () => {
    assert.deepStrictEqual(
      parseObjectUri(encodeObjectUri({ owner: 'S1', name: 'P1', type: 'PROCEDURE' })),
      { owner: 'S1', name: 'P1', type: 'PROCEDURE' },
    );
    assert.deepStrictEqual(
      parseObjectUri(encodeObjectUri({ owner: 'S1', name: 'A$B#C_X', type: 'TYPE BODY' })),
      { owner: 'S1', name: 'A$B#C_X', type: 'TYPE BODY' },
    );
    assert.deepStrictEqual(
      parseObjectUri(encodeObjectUri({ owner: 'ScEmA', name: 'Pr_MiXo Ç', type: 'PACKAGE' })),
      { owner: 'ScEmA', name: 'Pr_MiXo Ç', type: 'PACKAGE' },
    );
    assert.deepStrictEqual(
      parseObjectUri(encodeObjectUri({
        owner: 'S1', name: 'PKG', type: 'PACKAGE', subname: 'PROC Ç',
      })),
      { owner: 'S1', name: 'PKG', type: 'PACKAGE', subname: 'PROC Ç' },
    );
  }],
  ['parse rejeita scheme estranho e uri malformado', () => {
    assert.strictEqual(parseObjectUri('qcraft-x://o/S/P/Q/F'), null);
    assert.strictEqual(parseObjectUri('qcraft-obj://x/S1/PROCEDURE/P1'), null);
    assert.strictEqual(parseObjectUri('qcraft-obj://o/S1/PROCEDURE'), null);
    assert.strictEqual(parseObjectUri(''), null);
  }],
  ['wordMap: dedupe por nome com a regra do resolver (self > spec > body > chegada)', () => {
    const pm = propria('PROCEDURE', 'PR_MENSAGEM');
    const body = propria('PACKAGE BODY', 'PX');
    const spec = propria('PACKAGE', 'PX');
    const alheia = outro('RH', 'PROCEDURE', 'px');
    const m = buildEditableWordMap([pm, body, spec, alheia]);
    assert.strictEqual(m.size, 2);
    assert.strictEqual(m.get('pr_mensagem'), pm);
    assert.strictEqual(m.get('px'), spec);
  }],
  ['wordMap: só nomes de tipos editáveis entram', () => {
    assert.strictEqual(buildEditableWordMap([propria('TABLE', 'T1')]).size, 0);
  }],
  ['ranges: todas as ocorrências por linha, colunas 1-based', () => {
    const m = buildEditableWordMap([propria('PROCEDURE', 'A$B')]);
    assert.deepStrictEqual(
      wordRangesInLine(1, 'select a$b, A$B(1) from dual', [{ start: 0, end: 28 }], m),
      [ { line: 1, startCol: 8, endCol: 11 }, { line: 1, startCol: 13, endCol: 16 } ],
    );
    assert.deepStrictEqual(
      wordRangesInLine(2, '  a$b ', [{ start: 0, end: 6 }], m),
      [ { line: 2, startCol: 3, endCol: 6 } ],
    );
  }],
  ['ranges: palavra fora de span identifier não marca (literais/citados)', () => {
    const m = buildEditableWordMap([propria('PROCEDURE', 'P1')]);
    assert.deepStrictEqual(wordRangesInLine(1, 'p1 x', [{ start: 3, end: 4 }], m), []);
    assert.deepStrictEqual(
      wordRangesInLine(1, 'p1 x', [{ start: 0, end: 2 }], m),
      [ { line: 1, startCol: 1, endCol: 3 } ],
    );
  }],
  ['ranges: linha e mapa vazios → []', () => {
    const m = buildEditableWordMap([propria('PROCEDURE', 'P1')]);
    assert.deepStrictEqual(wordRangesInLine(1, '', [{ start: 0, end: 0 }], m), []);
    assert.deepStrictEqual(wordRangesInLine(1, 'P1', [{ start: 0, end: 2 }], new Map()), []);
  }],
  ['spans: identifier com postfix do Monarch marca (prefixo, não igualdade)', () => {
    assert.deepStrictEqual(
      markableSpans([{ type: 'identifier.plsql', offset: 0 }], 6),
      [{ start: 0, end: 6 }],
    );
    assert.deepStrictEqual(
      markableSpans([{ type: 'identifier', offset: 0 }], 6),
      [{ start: 0, end: 6 }],
    );
  }],
  ['spans: miolo citado não marca (delimitadores identifier.quote alternam máscara)', () => {
    assert.deepStrictEqual(
      markableSpans([
        { type: 'identifier.quote.plsql', offset: 0 },
        { type: 'identifier.plsql', offset: 1 },
        { type: 'identifier.quote.plsql', offset: 3 },
      ], 4),
      [],
    );
    assert.deepStrictEqual(
      markableSpans([
        { type: 'identifier.quote.plsql', offset: 0 },
        { type: 'identifier.plsql', offset: 1 },
        { type: 'identifier.quote.plsql', offset: 3 },
        { type: 'identifier.plsql', offset: 5 },
      ], 6),
      [{ start: 5, end: 6 }],
    );
  }],
  ['spans: string/comment/type/keyword não marcam', () => {
    assert.deepStrictEqual(
      markableSpans([
        { type: 'string.plsql', offset: 0 },
        { type: 'comment.plsql', offset: 2 },
        { type: 'type.plsql', offset: 4 },
        { type: 'keyword.plsql', offset: 6 },
      ], 8),
      [],
    );
  }],
];

let passed = 0;
const failed = [];
for (const [name, fn] of TESTS) {
  try { fn(); passed++; }
  catch (e) { failed.push(`${name}\n  ${e.message}`); }
}
assert.strictEqual(failed.length, 0,
  `${failed.length}/${TESTS.length} falharam:\n${failed.join('\n')}`);
console.log(`object-navigation: ${passed} passed`);
