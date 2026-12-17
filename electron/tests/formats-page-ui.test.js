'use strict';
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { FormatsPage } = require('../../.tmp/formatsui/settings/FormatsPage.js');
const fmt = require('../../.tmp/formatsui/services/dataFormats.js');

const render = formats =>
  renderToStaticMarkup(React.createElement(FormatsPage, { formats, onChange: () => {} }));

const ptHtml = render(fmt.dataFormatsForLocale('pt-BR'));
assert.match(ptHtml, /Localidade/);
assert.match(ptHtml, /<option value="pt-BR" selected="">Brasil \(pt-BR\)<\/option>/);
assert.doesNotMatch(ptHtml, />Personalizado</);
assert.match(ptHtml, /15\/11\/2026 19:37:05/);

const customHtml = render({ ...fmt.dataFormatsForLocale('pt-BR'), date: 'YYYY-MM-DD' });
assert.match(customHtml, /<option value="" disabled="" selected="">Personalizado<\/option>/);
assert.match(customHtml, /Personalizado — nomes e separadores usam Brasil \(pt-BR\)\./);

const usHtml = render(fmt.dataFormatsForLocale('en-US'));
assert.match(usHtml, /<option value="en-US" selected="">Estados Unidos \(en-US\)<\/option>/);
assert.match(usHtml, /11\/15\/2026 07:37:05 PM/);
assert.match(usHtml, /1,234,567\.89/);
console.log('formats-page-ui: ok');
