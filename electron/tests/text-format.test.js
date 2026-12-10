/** Testes dos formatadores de exibição (src/results/textFormat.ts).
 *  Rodar via: npm run test:text-format (compila em .tmp/textformat). */
'use strict';

const assert = require('assert');
const tf = require('../../.tmp/textformat/results/textFormat.js');

let passed = 0;
function check(name, actual, expected) {
  assert.deepStrictEqual(actual, expected, name);
  passed++;
}

check('JSON indentado', tf.prettyJson('{"a":1,"b":[2]}'), '{\n  "a": 1,\n  "b": [\n    2\n  ]\n}');
check('JSON inválido fica igual', tf.prettyJson('{a:1}'), '{a:1}');

const nested = '<root><a>1</a><b x="2">two</b><c/></root>';
const nestedPretty = '<root>\n  <a>1</a>\n  <b x="2">two</b>\n  <c/>\n</root>';
check('XML aninhado', tf.prettyXml(nested), nestedPretty);
check('XML idempotente', tf.prettyXml(nestedPretty), nestedPretty);
check(
  'comentário',
  tf.prettyXml('<root><!-- hi --><a>1</a></root>'),
  '<root>\n  <!-- hi -->\n  <a>1</a>\n</root>',
);
check(
  'CDATA preservado',
  tf.prettyXml('<root><script><![CDATA[if (a < b) x();]]></script></root>'),
  '<root>\n  <script><![CDATA[if (a < b) x();]]></script>\n</root>',
);
check(
  'conteúdo misto inline',
  tf.prettyXml('<root><p>Hello <b>world</b>!</p><q/></root>'),
  '<root>\n  <p>Hello <b>world</b>!</p>\n  <q/>\n</root>',
);
check(
  'atributo com > em quotes',
  tf.prettyXml('<root><a title="x > y"><b/></a></root>'),
  '<root>\n  <a title="x > y">\n    <b/>\n  </a>\n</root>',
);
check(
  'declaração e doctype',
  tf.prettyXml('<?xml version="1.0"?><!DOCTYPE root [<!ENTITY x "y">]><root><a/></root>'),
  '<?xml version="1.0"?>\n<!DOCTYPE root [<!ENTITY x "y">]>\n<root>\n  <a/>\n</root>',
);
check(
  'texto interno preservado',
  tf.prettyXml('<root>  hello  </root>'),
  '<root>  hello  </root>',
);
check(
  'self-closing',
  tf.prettyXml('<root><a/></root>'),
  '<root>\n  <a/>\n</root>',
);
check(
  'malformado devolve original',
  tf.prettyXml('<root><a></root>'),
  '<root><a></root>',
);
check(
  'incompleto devolve original',
  tf.prettyXml('<root><a>'),
  '<root><a>',
);
check('vazio devolve vazio', tf.prettyXml(''), '');
check(
  'normaliza whitespace entre elementos',
  tf.prettyXml('  <root> <a>1</a> </root> '),
  '<root>\n  <a>1</a>\n</root>',
);

console.log(`text-format: ${passed} checks passed`);
