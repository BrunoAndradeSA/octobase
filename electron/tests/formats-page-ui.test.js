'use strict';
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { FormatsPage } = require('../../.tmp/formatsui/settings/FormatsPage.js');
const fmt = require('../../.tmp/formatsui/services/dataFormats.js');

const render = formats =>
  renderToStaticMarkup(React.createElement(FormatsPage, { formats, onChange: () => {} }));
const inputTag = html => {
  const match = html.match(/<input[^>]*id="format-locale"[^>]*>/);
  assert.ok(match, 'combo de localidade sem input#format-locale');
  return match[0];
};

const ptHtml = render(fmt.dataFormatsForLocale('pt-BR'));
assert.match(ptHtml, /Localidade/);
assert.doesNotMatch(ptHtml, /<select/);
assert.doesNotMatch(ptHtml, /class="field__label"/);
assert.match(ptHtml, /class="combo combo--select"/);
assert.match(inputTag(ptHtml), /role="combobox"/);
assert.match(inputTag(ptHtml), /aria-label="Localidade"/);
assert.match(inputTag(ptHtml), /value="Brasil \(pt-BR\)"/);
assert.match(inputTag(ptHtml), /readonly/i);
assert.match(inputTag(ptHtml), /aria-describedby="formats-locale-desc"/);
assert.match(ptHtml, /15\/11\/2026 19:37:05/);

const customHtml = render({ ...fmt.dataFormatsForLocale('pt-BR'), date: 'YYYY-MM-DD' });
assert.match(inputTag(customHtml), /value="Personalizado"/);
assert.match(
  inputTag(customHtml),
  /aria-describedby="formats-locale-desc formats-locale-note"/,
);
assert.match(customHtml, /Personalizado — nomes e separadores usam Brasil \(pt-BR\)\./);

const usHtml = render(fmt.dataFormatsForLocale('en-US'));
assert.match(inputTag(usHtml), /value="Estados Unidos \(en-US\)"/);
assert.match(usHtml, /11\/15\/2026 07:37:05 PM/);
assert.match(usHtml, /1,234,567\.89/);
console.log('formats-page-ui: ok');
