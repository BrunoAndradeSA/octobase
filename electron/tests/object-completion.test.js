/** Testes de objectCompletionCore (src/editor/objectCompletionCore.ts) — decisão
 *  local §7.18: nome de objeto em minúsculas e alias de iniciais para TABLE/VIEW
 *  em referência de tabela. Core puro (sem Monaco).
 *  Rodar via: npm run test:object-completion (compila em .tmp/objcompletion). */
'use strict';
const assert = require('assert');
const {
  tableRefContextAt,
  tableAlias,
  objectInsertText,
} = require('../../.tmp/objcompletion/src/editor/objectCompletionCore.js');
const { parseStatementAt, maskSql, literalAt, hasQualifierBeforeCaret } = require('../../.tmp/objcompletion/src/editor/sqlAliases.js');
const { oracleName } = require('../../.tmp/objcompletion/src/editor/oracleName.js');

const reserved = new Set([
  'SELECT', 'FROM', 'IS', 'ON', 'AS', 'IN', 'OR', 'AND', 'UPDATE', 'TABLE', 'VIEW',
]);
const sqlWindow = { lowercase: true, aliasTableRefs: true };
const lowercaseOnly = { lowercase: true };
const programWindow = {};
const noRef = { tableRef: false, aliases: [] };
const ref = (aliases = []) => ({ tableRef: true, aliases });
const atWord = (text, word, from = 0) => {
  const offset = text.indexOf(word, from);
  assert.notStrictEqual(offset, -1, `palavra ausente: ${word}`);
  return offset;
};

const TESTS = [
  ['nome simples vira minúsculo sem aspas', () => {
    assert.strictEqual(objectInsertText('EMPLOYEES', 'TABLE', noRef, reserved, lowercaseOnly), 'employees');
    assert.strictEqual(objectInsertText('A$B', 'VIEW', noRef, reserved, lowercaseOnly), 'a$b');
  }],
  ['package/procedure/function também em minúsculas', () => {
    assert.strictEqual(objectInsertText('PKG_EMP', 'PACKAGE', noRef, reserved, lowercaseOnly), 'pkg_emp');
    assert.strictEqual(objectInsertText('PR_GRAVA', 'PROCEDURE', noRef, reserved, lowercaseOnly), 'pr_grava');
    assert.strictEqual(objectInsertText('FN_TOTAL', 'FUNCTION', noRef, reserved, lowercaseOnly), 'fn_total');
  }],
  ['nome citado ou reservado preserva caixa e aspas', () => {
    assert.strictEqual(objectInsertText('Emp', 'TABLE', noRef, reserved, lowercaseOnly), '"Emp"');
    assert.strictEqual(objectInsertText('SELECT', 'TABLE', noRef, reserved, lowercaseOnly), '"SELECT"');
    assert.strictEqual(objectInsertText('My Table', 'VIEW', noRef, reserved, lowercaseOnly), '"My Table"');
  }],
  ['sem opções mantém caixa e não adiciona alias (Program Window)', () => {
    assert.strictEqual(objectInsertText('EMPLOYEES', 'TABLE', ref(), reserved, programWindow), 'EMPLOYEES');
    assert.strictEqual(objectInsertText('SELECT', 'TABLE', noRef, reserved, programWindow), '"SELECT"');
  }],
  ['coluna simples vira minúscula sem aspas (SQL Window)', () => {
    assert.strictEqual(oracleName('EMPLOYEE_ID', reserved, true), 'employee_id');
    assert.strictEqual(oracleName('A$B', reserved, true), 'a$b');
  }],
  ['coluna citada ou reservada preserva caixa e aspas', () => {
    assert.strictEqual(oracleName('Emp', reserved, true), '"Emp"');
    assert.strictEqual(oracleName('SELECT', reserved, true), '"SELECT"');
  }],
  ['coluna sem lowercase mantém a caixa do dicionário (Program Window)', () => {
    assert.strictEqual(oracleName('EMPLOYEE_ID', reserved, false), 'EMPLOYEE_ID');
    assert.strictEqual(oracleName('Emp', reserved, false), '"Emp"');
  }],
  ['FROM implícito recebe alias de uma letra', () => {
    const text = 'select * from empl';
    const ctx = tableRefContextAt(text, atWord(text, 'empl'));
    assert.deepStrictEqual(ctx, { tableRef: true, aliases: [] });
    assert.strictEqual(objectInsertText('EMPLOYEES', 'TABLE', ctx, reserved, sqlWindow), 'employees e');
  }],
  ['VIEW também recebe alias', () => {
    assert.strictEqual(objectInsertText('V_EMPLOYEES', 'VIEW', ref(), reserved, sqlWindow), 'v_employees ve');
  }],
  ['alias usa iniciais dos segmentos', () => {
    assert.strictEqual(objectInsertText('ORDER_ITEMS', 'VIEW', ref(), reserved, sqlWindow), 'order_items oi');
    assert.strictEqual(tableAlias('ORDER_ITEMS', [], reserved), 'oi');
  }],
  ['sigla reservada ganha sufixo numérico', () => {
    assert.strictEqual(
      objectInsertText('INVOICE_STATUS', 'TABLE', ref(), reserved, sqlWindow),
      'invoice_status is2',
    );
  }],
  ['colisão de alias ganha sufixo numérico', () => {
    assert.strictEqual(objectInsertText('EMPLOYEES', 'TABLE', ref(['E']), reserved, sqlWindow), 'employees e2');
    assert.strictEqual(objectInsertText('EMPLOYEES', 'TABLE', ref(['E', 'E2']), reserved, sqlWindow), 'employees e3');
    assert.strictEqual(
      objectInsertText('INVOICE_STATUS', 'TABLE', ref(['IS2']), reserved, sqlWindow),
      'invoice_status is3',
    );
  }],
  ['SELECT list e INSERT INTO não recebem alias', () => {
    assert.strictEqual(tableRefContextAt('select empl', 7).tableRef, false);
    assert.strictEqual(tableRefContextAt('insert into empl', 12).tableRef, false);
    assert.strictEqual(tableRefContextAt('select empl from dual', atWord('select empl from dual', 'empl')).tableRef, false);
  }],
  ['string, comentário e extract não são referência de tabela', () => {
    assert.strictEqual(tableRefContextAt("select 'from empl'", 13).tableRef, false);
    assert.strictEqual(tableRefContextAt('-- from empl', 8).tableRef, false);
    const extract = 'select extract(year from empl) from dual';
    assert.strictEqual(tableRefContextAt(extract, atWord(extract, 'empl')).tableRef, false);
  }],
  ['alias já presente após o nome não é duplicado', () => {
    const text = 'select * from employees e';
    assert.strictEqual(tableRefContextAt(text, atWord(text, 'employees')).tableRef, false);
  }],
  ['UPDATE, JOIN e vírgula do FROM contam', () => {
    assert.strictEqual(tableRefContextAt('update empl set x = 1', 7).tableRef, true);
    const join = 'select * from a x join b';
    const joinCtx = tableRefContextAt(join, atWord(join, 'b'));
    assert.strictEqual(joinCtx.tableRef, true);
    assert.deepStrictEqual(joinCtx.aliases, ['X']);
    const comma = 'select * from a, b';
    assert.strictEqual(tableRefContextAt(comma, atWord(comma, 'b')).tableRef, true);
  }],
  ['alias de outro statement não colide', () => {
    const text = 'select * from employees e;\nselect * from empl';
    assert.deepStrictEqual(
      tableRefContextAt(text, text.lastIndexOf('empl')),
      { tableRef: true, aliases: [] },
    );
  }],
  ['cláusula de tabela não recebe alias (evita SQL inválido)', () => {
    const texts = [
      "select * from empl pivot (sum(x) for y in ('a'))",
      "select * from employees pivot (sum(x) for y in ('a')) e",
      "select * from empl unpivot (x for y in (a, b))",
      'select * from empl partition (p1)',
      'select * from empl sample (10)',
      'select * from empl tablesample (10)',
      'select * from empl as of timestamp sysdate - 1',
      'select * from employees as of timestamp sysdate - 1 e',
      'select * from empl versions between scn 1 and 2',
    ];
    for (const text of texts) {
      const word = text.includes('employees') ? 'employees' : 'empl';
      const ctx = tableRefContextAt(text, atWord(text, word));
      assert.strictEqual(ctx.tableRef, false, text);
    }
  }],
  ['nome citado começando por dígito ganha prefixo t', () => {
    assert.strictEqual(
      objectInsertText('123', 'TABLE', ref(), reserved, sqlWindow),
      '"123" t123',
    );
  }],
  ['parseStatementAt recorta só o statement do caret', () => {
    const text = "select ';' from dual;\nselect * from empl";
    const at = text.lastIndexOf('empl');
    const statement = parseStatementAt(text, at);
    assert.strictEqual(statement.start, text.indexOf('\nselect * from empl'));
    assert.strictEqual(statement.text, '\nselect * from empl');
    assert.ok(statement.parsed.refs.some(r => r.table === 'EMPL'));
  }],
  ['statement span ignora ponto e vírgula em comentário/string/q-quote anteriores', () => {
    const cases = [
      'select 1 /* ; */ from dual;\nselect * from empl',
      "select ';' from dual;\nselect * from empl",
      "select q'[;]' from dual;\nselect * from empl",
    ];
    for (const text of cases) {
      assert.deepStrictEqual(
        tableRefContextAt(text, text.lastIndexOf('empl')),
        { tableRef: true, aliases: [] },
        text,
      );
    }
  }],
  ['maskSql mantém comprimento, quebras e nomes citados', () => {
    const sql = "select 'a''b', \"Quoted\", q'[x]' /* c */ from t -- fim\nwhere 1 = 1";
    const masked = maskSql(sql);
    assert.strictEqual(masked.length, sql.length);
    assert.strictEqual(
      masked.replace(/[^\n]/g, ''),
      sql.replace(/[^\n]/g, ''),
    );
    assert.ok(masked.includes('"Quoted"'), 'identificador citado é preservado');
    assert.ok(!masked.includes("'a''b'"), 'string é mascarada');
    assert.ok(!masked.includes('/* c */'), 'comentário de bloco é mascarado');
    assert.ok(!masked.includes('fim'), 'comentário de linha é mascarado');
    assert.ok(masked.includes('select '), 'texto não mascarado permanece');
  }],
  ['literalAt reconhece string, comentário, q-quote e nome citado', () => {
    const inside = (text, needle, expected) => {
      const at = text.indexOf(needle);
      assert.notStrictEqual(at, -1, needle);
      assert.strictEqual(literalAt(text, at), expected, `${needle} em ${JSON.stringify(text)}`);
    };
    inside("select 'abc' from dual", 'abc', true);
    inside("select 'abc' from dual", 'from', false);
    inside("select 'it''s' from dual", "s'", true);
    inside('select 1 -- comentário\nfrom dual', 'comentário', true);
    inside('select 1 -- comentário\nfrom dual', 'from', false);
    inside('select /* bloco */ 1 from dual', 'bloco', true);
    inside('select /* bloco */ 1 from dual', '1 from', false);
    inside("select q'[x;y]' from dual", ';', true);
    inside("select q'[x;y]' from dual", 'from', false);
    inside('select "Quoted" from dual', 'Quoted', true);
    inside('select "Quoted" from dual', 'from', false);
    inside("select 'x'||'y' from dual", '||', false);
  }],
  ['hasQualifierBeforeCaret só libera parse quando há ponto na linha', () => {
    assert.ok(hasQualifierBeforeCaret('select t.'));
    assert.ok(hasQualifierBeforeCaret('select t.col'));
    assert.ok(hasQualifierBeforeCaret('select schema.pkg.'));
    assert.ok(hasQualifierBeforeCaret('select "Alias".'));
    assert.ok(hasQualifierBeforeCaret('select t./* c */ col'));
    assert.ok(!hasQualifierBeforeCaret('select t'));
    assert.ok(!hasQualifierBeforeCaret('select column_name'));
    assert.ok(!hasQualifierBeforeCaret('select 1 + 2'));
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
console.log(`object-completion: ${passed} passed`);
