/** Testes do serviço de formatos de exibição (src/services/dataFormats.ts).
 *  Rodar via: npm run test:data-formats (compila em .tmp/dataformats). */
'use strict';

const assert = require('assert');

const fmt = require('../../.tmp/dataformats/services/dataFormats.js');

const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

/* ------------------------------ Task 1 ---------------------------------- */

test('defaults: máscaras Oracle canônicas', () => {
  assert.deepStrictEqual(fmt.DEFAULT_DATA_FORMATS, {
    locale: 'pt-BR',
    date: 'DD-MON-RR HH24:MI:SS',
    timestamp: 'DD-MON-RR HH.MI.SSXFF AM',
    timestampTz: 'DD-MON-RR HH.MI.SSXFF AM TZR',
    timestampLtz: 'DD-MON-RR HH.MI.SSXFF AM',
    number: 'TM9',
  });
});

test('validação: máscaras de data válidas', () => {
  assert.strictEqual(fmt.validateDataFormat('date', 'DD/MM/YYYY HH24:MI:SS'), null);
  assert.strictEqual(fmt.validateDataFormat('date', 'DD-MON-RR HH.MI.SSXFF AM'), null);
  assert.strictEqual(fmt.validateDataFormat('timestampTz', 'DD/MM/YYYY HH24:MI:SS.FF6 TZR'), null);
  assert.strictEqual(fmt.validateDataFormat('date', '"Semana" DY'), null);
});

test('validação: token desconhecido, aspas abertas, vazia e FM solto', () => {
  assert.match(fmt.validateDataFormat('date', 'DD/XYZ/YYYY'), /XYZ/);
  assert.match(fmt.validateDataFormat('date', 'DD "sem fechar'), /aspas/i);
  assert.match(fmt.validateDataFormat('date', ''), /vazia/i);
  assert.match(fmt.validateDataFormat('date', 'DD FM'), /FM/i);
});

test('validação: máscaras de número', () => {
  assert.strictEqual(fmt.validateDataFormat('number', ''), null);
  assert.strictEqual(fmt.validateDataFormat('number', 'TM9'), null);
  assert.strictEqual(fmt.validateDataFormat('number', 'FM999G999G990D00'), null);
  assert.match(fmt.validateDataFormat('number', 'FM999X'), /X/);
});

test('normalização: defaults, parcial e number vazio', () => {
  assert.deepStrictEqual(fmt.normalizeDataFormats(null), fmt.DEFAULT_DATA_FORMATS);
  assert.deepStrictEqual(
    fmt.normalizeDataFormats({ date: 'DD/MM/YYYY', number: 'nope' }),
    { ...fmt.DEFAULT_DATA_FORMATS, date: 'DD/MM/YYYY' },
  );
  assert.strictEqual(
    fmt.normalizeDataFormats({ ...fmt.DEFAULT_DATA_FORMATS, number: '' }).number,
    '',
  );
});

test('catálogo de localidades: 12 ids, Intl suportado e cinco máscaras válidas', () => {
  assert.strictEqual(fmt.DEFAULT_DATA_LOCALE, 'pt-BR');
  assert.deepStrictEqual(
    fmt.DATA_LOCALES.map(locale => locale.id),
    ['pt-BR', 'en-US', 'en-GB', 'es-ES', 'es-MX', 'fr-FR', 'de-DE', 'it-IT', 'pt-PT', 'ja-JP', 'zh-CN', 'ru-RU'],
  );
  for (const locale of fmt.DATA_LOCALES) {
    assert.ok(locale.label.length > 0);
    assert.doesNotThrow(() => new Intl.DateTimeFormat(locale.id));
    assert.doesNotThrow(() => new Intl.NumberFormat(locale.id));
    assert.deepStrictEqual(
      Object.keys(locale.masks).sort(),
      [...fmt.DATA_FORMAT_KINDS].sort(),
    );
    for (const kind of fmt.DATA_FORMAT_KINDS) {
      assert.strictEqual(
        fmt.validateDataFormat(kind, locale.masks[kind]),
        null,
        `${locale.id}/${kind}`,
      );
    }
  }
});

test('presets: pt-BR e en-US, com XFF6 antes do meridiano', () => {
  assert.deepStrictEqual(fmt.dataFormatsForLocale('pt-BR'), {
    locale: 'pt-BR',
    date: 'DD/MM/YYYY HH24:MI:SS',
    timestamp: 'DD/MM/YYYY HH24:MI:SSXFF6',
    timestampTz: 'DD/MM/YYYY HH24:MI:SSXFF6 TZR',
    timestampLtz: 'DD/MM/YYYY HH24:MI:SSXFF6',
    number: 'FM999G999G999G999G990D00',
  });
  assert.deepStrictEqual(fmt.dataFormatsForLocale('en-US'), {
    locale: 'en-US',
    date: 'MM/DD/YYYY HH12:MI:SS AM',
    timestamp: 'MM/DD/YYYY HH12:MI:SSXFF6 AM',
    timestampTz: 'MM/DD/YYYY HH12:MI:SSXFF6 AM TZR',
    timestampLtz: 'MM/DD/YYYY HH12:MI:SSXFF6 AM',
    number: 'FM999G999G999G999G990D00',
  });
  assert.strictEqual(fmt.dataFormatsForLocale('xx-XX'), null);
  assert.strictEqual(fmt.isDataLocale('pt-BR'), true);
  assert.strictEqual(fmt.isDataLocale('xx-XX'), false);
});

test('normalização: locale preservado, ausente/inválido cai em pt-BR', () => {
  assert.strictEqual(fmt.normalizeDataFormats(null).locale, 'pt-BR');
  assert.strictEqual(fmt.normalizeDataFormats({ locale: 'xx-XX' }).locale, 'pt-BR');
  assert.strictEqual(fmt.normalizeDataFormats({ locale: 'en-US' }).locale, 'en-US');
});

test('Personalizado: preset exato versus máscara editada', () => {
  const pt = fmt.dataFormatsForLocale('pt-BR');
  assert.strictEqual(fmt.isLocalePreset(pt), true);
  assert.strictEqual(fmt.isLocalePreset({ ...pt, date: 'YYYY-MM-DD' }), false);
  assert.strictEqual(fmt.isLocalePreset(fmt.DEFAULT_DATA_FORMATS), false);
});

test('detecção de tipo: DATE/TIMESTAMP/TZ/LTZ', () => {
  assert.strictEqual(fmt.dateKindForType('DATE'), 'date');
  assert.strictEqual(fmt.dateKindForType('TIMESTAMP(6)'), 'timestamp');
  assert.strictEqual(fmt.dateKindForType('TIMESTAMP(6) WITH TIME ZONE'), 'timestampTz');
  assert.strictEqual(fmt.dateKindForType('TIMESTAMP(6) WITH LOCAL TIME ZONE'), 'timestampLtz');
  assert.strictEqual(fmt.dateKindForType('VARCHAR2(30)'), null);
  assert.strictEqual(fmt.dateKindForType(null), null);
});

test('detecção de tipo: números e intervalos', () => {
  assert.strictEqual(fmt.isNumberType('NUMBER(10,2)'), true);
  assert.strictEqual(fmt.isNumberType('BINARY_DOUBLE'), true);
  assert.strictEqual(fmt.isNumberType('FLOAT'), true);
  assert.strictEqual(fmt.isNumberType('INTERVAL DAY TO SECOND'), false);
  assert.strictEqual(fmt.isNumberType('VARCHAR2(30)'), false);
});

/* ------------------------------ Task 2 ---------------------------------- */

test('máscara de data: elementos numéricos e nomes', () => {
  const sample = new Date(2026, 10, 15, 19, 37, 5, 123);
  const small = new Date(2026, 10, 5, 7, 5, 5, 7);

  assert.strictEqual(fmt.formatDateMask(sample, 'DD/MM/YYYY HH24:MI:SS'), '15/11/2026 19:37:05');
  assert.strictEqual(fmt.formatDateMask(sample, 'DD-MON-RR'), '15-NOV-26');
  assert.strictEqual(fmt.formatDateMask(sample, 'mon'), 'nov');
  assert.strictEqual(fmt.formatDateMask(sample, 'DY'), 'DOM');
  assert.strictEqual(fmt.formatDateMask(sample, 'DDD'), '319');
  assert.strictEqual(fmt.formatDateMask(sample, 'HH12:MI AM'), '07:37 PM');
  assert.strictEqual(fmt.formatDateMask(sample, 'FF'), '123');
  assert.strictEqual(fmt.formatDateMask(sample, 'FF6'), '123000');
  assert.strictEqual(fmt.formatDateMask(sample, 'SSXFF'), '05,123');
  assert.strictEqual(fmt.formatDateMask(small, 'FMDD/FMHH24'), '5/7');
  assert.strictEqual(fmt.formatDateMask(sample, '"T" HH24'), 'T 19');
  assert.match(fmt.formatDateMask(sample, 'TZR'), /^[+-]\d{2}:\d{2}$/);
  assert.match(fmt.formatDateMask(sample, 'TZH:TZM'), /^[+-]\d{2}:\d{2}$/);
});

test('formatação por localidade: data, nomes/caixa e número', () => {
  const sample = new Date(2026, 10, 15, 19, 37, 5, 123);
  const pt = fmt.dataFormatsForLocale('pt-BR');
  const us = fmt.dataFormatsForLocale('en-US');
  assert.strictEqual(fmt.formatDateMask(sample, pt.date, 'pt-BR'), '15/11/2026 19:37:05');
  assert.strictEqual(fmt.formatDateMask(sample, pt.timestamp, 'pt-BR'), '15/11/2026 19:37:05,123000');
  assert.strictEqual(fmt.formatDateMask(sample, us.date, 'en-US'), '11/15/2026 07:37:05 PM');
  assert.strictEqual(fmt.formatDateMask(sample, us.timestamp, 'en-US'), '11/15/2026 07:37:05.123000 PM');
  assert.strictEqual(fmt.formatDateMask(sample, 'Day', 'en-US'), 'Sunday');
  assert.strictEqual(fmt.formatDateMask(sample, 'Day', 'pt-BR'), 'Domingo');
  assert.strictEqual(fmt.formatDateMask(sample, 'DY', 'en-US'), 'SUN');
  assert.strictEqual(fmt.formatNumberMask(1234567.89, pt.number, 'pt-BR'), '1.234.567,89');
  assert.strictEqual(fmt.formatNumberMask(1234567.89, us.number, 'en-US'), '1,234,567.89');
  assert.strictEqual(fmt.formatNumberMask(1234.5, 'FM999,999.00', 'en-US'), '1,234.50');
  assert.strictEqual(fmt.formatNumberMask(1234.5, 'FM999,999.00', 'pt-BR'), '1.234,50');
  assert.strictEqual(fmt.formatDateMask(sample, pt.date, 'xx-XX'), '15/11/2026 19:37:05');
  assert.strictEqual(fmt.formatNumberMask(1234567.89, pt.number, 'xx-XX'), '1.234.567,89');
});

test('célula e exportação usam formats.locale', () => {
  const iso = new Date(2026, 10, 15, 19, 37, 5, 123).toISOString();
  const us = fmt.dataFormatsForLocale('en-US');
  assert.deepStrictEqual(fmt.formatCellValue(iso, 'DATE', us), {
    text: '11/15/2026 07:37:05 PM',
    kind: 'date',
  });
  assert.deepStrictEqual(fmt.formatCellValue(1234567.89, 'NUMBER', us), {
    text: '1,234,567.89',
    kind: 'number',
  });
  assert.deepStrictEqual(
    fmt.formatRowsForExport(
      [{ d: iso, n: 1234.5 }],
      ['d', 'n'],
      c => (c === 'd' ? 'DATE' : 'NUMBER'),
      us,
    ),
    [{ d: '11/15/2026 07:37:05 PM', n: '1,234.5' }],
  );
});

test('precisão do campo NUMBER define as casas decimais', () => {
  const pt = fmt.dataFormatsForLocale('pt-BR');
  const us = fmt.dataFormatsForLocale('en-US');
  assert.deepStrictEqual(fmt.formatCellValue(1, 'NUMBER', pt), { text: '1', kind: 'number' });
  assert.deepStrictEqual(fmt.formatCellValue(1.5, 'NUMBER', pt), { text: '1,5', kind: 'number' });
  assert.deepStrictEqual(fmt.formatCellValue(1234.567, 'NUMBER', pt), {
    text: '1.234,567',
    kind: 'number',
  });
  assert.deepStrictEqual(fmt.formatCellValue(1, 'NUMBER', us), { text: '1', kind: 'number' });
  assert.deepStrictEqual(fmt.formatCellValue(1.5, 'NUMBER', us), { text: '1.5', kind: 'number' });
  assert.deepStrictEqual(fmt.formatCellValue(1, 'NUMBER(10,2)', pt), {
    text: '1,00',
    kind: 'number',
  });
  assert.deepStrictEqual(fmt.formatCellValue(1.5, 'NUMBER(10,2)', pt), {
    text: '1,50',
    kind: 'number',
  });
  assert.deepStrictEqual(fmt.formatCellValue(1, 'NUMBER(10,2)', us), {
    text: '1.00',
    kind: 'number',
  });
  assert.deepStrictEqual(fmt.formatCellValue(1, 'NUMBER(10)', pt), { text: '1', kind: 'number' });
  assert.deepStrictEqual(fmt.formatCellValue(1.23456, 'NUMBER(10,4)', pt), {
    text: '1,2346',
    kind: 'number',
  });
  assert.deepStrictEqual(fmt.formatCellValue(1, 'BINARY_DOUBLE', pt), {
    text: '1',
    kind: 'number',
  });
  assert.deepStrictEqual(fmt.formatCellValue(1.25, 'BINARY_DOUBLE', pt), {
    text: '1,25',
    kind: 'number',
  });
  assert.deepStrictEqual(
    fmt.formatCellValue(1.4, 'NUMBER(10,2)', { ...pt, number: 'FM999G999' }),
    { text: '1', kind: 'number' },
  );
  assert.deepStrictEqual(
    fmt.formatRowsForExport(
      [{ n: 1, m: 1, p: 1 }],
      ['n', 'm', 'p'],
      c => ({ n: 'NUMBER', m: 'NUMBER(10,2)', p: 'BINARY_DOUBLE' })[c],
      pt,
    ),
    [{ n: '1', m: '1,00', p: '1' }],
  );
});

/* ------------------------------ Task 3 ---------------------------------- */

test('máscara de número: TM9 nativo, grouping e sinal', () => {
  assert.strictEqual(fmt.formatNumberMask(1234567.89, 'TM9'), null);
  assert.strictEqual(fmt.formatNumberMask(1234567.89, ''), null);
  assert.strictEqual(fmt.formatNumberMask(1234567.89, 'FM999G999G990D00'), '1.234.567,89');
  assert.strictEqual(fmt.formatNumberMask(-42.5, 'FM999D00'), '-42,50');
assert.strictEqual(fmt.formatNumberMask(1234.5, 'FM999,999.00'), '1.234,50');
assert.strictEqual(fmt.formatNumberMask(12.5, 'FM999.99'), '12,50');
  assert.strictEqual(fmt.formatNumberMask(1234, '999'), null);
  assert.strictEqual(fmt.formatNumberMask('12.5', 'FM990D0'), '12,5');
});

test('célula: formata só por tipo de coluna', () => {
  const iso = new Date(2026, 10, 15, 19, 37, 5, 123).toISOString();
  assert.deepStrictEqual(fmt.formatCellValue(iso, 'DATE', fmt.DEFAULT_DATA_FORMATS), {
    text: '15-NOV-26 19:37:05',
    kind: 'date',
  });
  assert.strictEqual(fmt.formatCellValue(iso, 'VARCHAR2(30)', fmt.DEFAULT_DATA_FORMATS), null);
  assert.deepStrictEqual(
    fmt.formatCellValue(1234.5, 'NUMBER(10,2)', {
      ...fmt.DEFAULT_DATA_FORMATS,
      number: 'FM999G999D00',
    }),
    { text: '1.234,50', kind: 'number' },
  );
  assert.strictEqual(
    fmt.formatCellValue(1234.5, 'NUMBER(10,2)', fmt.DEFAULT_DATA_FORMATS),
    null,
  );
  assert.strictEqual(fmt.formatCellValue(null, 'DATE', fmt.DEFAULT_DATA_FORMATS), null);
});

test('exportação: formata datas, preserva número nativo/null e não muta origem', () => {
  const iso = new Date(2026, 10, 15, 19, 37, 5, 123).toISOString();
  const rows = [{ d: iso, n: 1234.5, s: '2026-11-15T19:37:05.000Z', v: null }];
  const exported = fmt.formatRowsForExport(
    rows,
    ['d', 'n', 's', 'v'],
    c => ({ d: 'DATE', n: 'NUMBER', s: 'VARCHAR2(40)', v: 'DATE' })[c],
    fmt.DEFAULT_DATA_FORMATS,
  );
  assert.deepStrictEqual(exported, [{
    d: '15-NOV-26 19:37:05',
    n: 1234.5,
    s: '2026-11-15T19:37:05.000Z',
    v: null,
  }]);
  assert.strictEqual(rows[0].d, iso);
});

test('máscara numérica extrema não derruba o renderer', () => {
  const extreme = '9D' + '0'.repeat(101);
  assert.match(fmt.validateDataFormat('number', extreme), /100|decimais/i);
  assert.strictEqual(fmt.formatNumberMask(1.5, extreme), null);
});

test('exportação: descritor LOB vira marcador, nunca o token', () => {
  const blob = { __qcLob: 'token-secreto', kind: 'BLOB', size: 1536 };
  const clob = { __qcLob: 'outro-token', kind: 'CLOB', size: 12 };
  const exported = fmt.formatRowsForExport(
    [{ b: blob, c: clob, x: 1 }],
    ['b', 'c', 'x'],
    c => ({ b: 'BLOB', c: 'CLOB', x: 'NUMBER' })[c],
    fmt.DEFAULT_DATA_FORMATS,
  );
  assert.deepStrictEqual(exported, [{ b: '<BLOB>', c: '<CLOB>', x: 1 }]);
  assert.ok(!JSON.stringify(exported).includes('token'));
});

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------
let passed = 0;
const failures = [];
for (const [name, fn] of tests) {
  try {
    fn();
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
