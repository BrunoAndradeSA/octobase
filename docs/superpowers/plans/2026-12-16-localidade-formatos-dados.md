# Localidade em Formatos de Dados Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir escolher uma localidade em Preferências > Formatos de dados que preenche as cinco máscaras Oracle com os padrões da localidade (mantendo-as editáveis) e faz a formatação de datas/números respeitar essa localidade.

**Architecture:** O catálogo curado e os presets vivem em `src/services/dataFormats.ts` (módulo puro), junto com formatação locale-aware usando `Intl` cacheado. `DataFormats` ganha `locale`, as preferências sobem para v5 preservando máscaras antigas, e `FormatsPage` ganha o combo com estado `Personalizado`.

**Tech Stack:** TypeScript, React 18, Electron/Vite, testes Node com `assert` e SSR (`react-dom/server`).

**Spec:** `docs/superpowers/specs/2026-12-16-localidade-formatos-dados-design.md`

## Global Constraints

- `src/services/dataFormats.ts` é puro: sem React/Electron; roda no renderer e nos testes Node.
- Formatação é só apresentação/exportação; valor nativo, SQL, ordenação, edição, `NULL` e LOBs ficam intactos (`docs/GUIDELINES.md` §1.3).
- Preferências são versionadas e migradas (`docs/GUIDELINES.md` §1.7): schema passa a `5`, v4 preserva máscaras e recebe `locale: 'pt-BR'`; schema `> 5` cai nos defaults.
- O validador atual de máscaras é a fonte de verdade; todo preset tem de passar nele.
- Sem formato de moeda separado e sem derivação automática de máscaras via `Intl` (decisão do spec).
- A localidade é escolhida em lista fechada (12 ids): `pt-BR`, `en-US`, `en-GB`, `es-ES`, `es-MX`, `fr-FR`, `de-DE`, `it-IT`, `pt-PT`, `ja-JP`, `zh-CN`, `ru-RU`.
- Presets: `date = "<data> <hora>"`; `timestamp` insere `XFF6` antes do meridiano; `timestampTz` acrescenta ` TZR`; `timestampLtz = timestamp`; `number = "FM999G999G999G999G990D00"`. `X` é o separador decimal da localidade.
- Todo código novo tem teste; UI segue `docs/DESIGN.md` (foco/`aria-*`, sem sobreposição).

## Review Focus

- Locale inválido/desconhecido em preferência ou chamada direta nunca pode lançar: normalização e formatadores caem em `pt-BR` (testes nas Tasks 1, 2 e 3).
- Locales de 12h (`en-US`, `es-MX`) precisam colocar `XFF6` antes de `AM`/`PM` e manter `TZR` depois do meridiano; máscara precisa validar e formatar (testes nas Tasks 1 e 2; prévia na Task 4).
- Máscara numérica com `G`/`D` ou aliases `,`/`.` deve respeitar os separadores da localidade, enquanto `TM9`/vazio continuam retornando `null` (nativo) (testes na Task 2, mantendo os existentes).
- Editar uma máscara após escolher a localidade não pode perder o locale-base; `isLocalePreset` vira falso e `dataFormatsForLocale` reaplica as cinco máscaras (testes nas Tasks 1 e 4).
- Preferência v4 com máscaras customizadas migra para v5 preservando-as e recebendo `locale: 'pt-BR'` (teste na Task 3).

---

### Task 1: Catálogo de localidades, `locale` no modelo e normalização

**Files:**
- Modify: `src/services/dataFormats.ts:1-260`
- Test: `electron/tests/data-formats.test.js`

**Interfaces:**
- Consumes: validador e normalização existentes em `dataFormats.ts`.
- Produces:
  - `export interface DataFormatMasks { date: string; timestamp: string; timestampTz: string; timestampLtz: string; number: string }`
  - `export interface DataFormats extends DataFormatMasks { locale: string }`
  - `export interface DataLocale { id: string; label: string; masks: Readonly<DataFormatMasks> }`
  - `export const DEFAULT_DATA_LOCALE = 'pt-BR'`
  - `export const DATA_LOCALES: readonly DataLocale[]`
  - `export function dataLocaleById(id: unknown): DataLocale | null`
  - `export function isDataLocale(id: unknown): boolean`
  - `export function dataFormatsForLocale(id: unknown): DataFormats | null`
  - `export function isLocalePreset(formats: DataFormats): boolean`
  - `DEFAULT_DATA_FORMATS` com `locale: 'pt-BR'`; `normalizeDataFormats` validando locale.

- [ ] **Step 1: Atualizar o teste de defaults e escrever os testes do catálogo**

Em `electron/tests/data-formats.test.js`, atualizar o primeiro teste para incluir `locale: 'pt-BR'` e adicionar:

```js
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
```

- [ ] **Step 2: Rodar o teste para ver falhar**

Run: `npm run test:data-formats`
Expected: FAIL com `dataFormatsForLocale is not a function` / defaults sem `locale`.

- [ ] **Step 3: Implementar catálogo, tipos e normalização em `src/services/dataFormats.ts`**

Adicionar os tipos e o catálogo com as datas/horas do spec:

| id | data | hora | meridiano |
| --- | --- | --- | --- |
| `pt-BR` | `DD/MM/YYYY` | `HH24:MI:SS` | — |
| `en-US` | `MM/DD/YYYY` | `HH12:MI:SS` | ` AM` |
| `en-GB` | `DD/MM/YYYY` | `HH24:MI:SS` | — |
| `es-ES` | `DD/MM/YYYY` | `HH24:MI:SS` | — |
| `es-MX` | `DD/MM/YYYY` | `HH12:MI:SS` | ` AM` |
| `fr-FR` | `DD/MM/YYYY` | `HH24:MI:SS` | — |
| `de-DE` | `DD.MM.YYYY` | `HH24:MI:SS` | — |
| `it-IT` | `DD/MM/YYYY` | `HH24:MI:SS` | — |
| `pt-PT` | `DD/MM/YYYY` | `HH24:MI:SS` | — |
| `ja-JP` | `YYYY/MM/DD` | `HH24:MI:SS` | — |
| `zh-CN` | `YYYY/MM/DD` | `HH24:MI:SS` | — |
| `ru-RU` | `DD.MM.YYYY` | `HH24:MI:SS` | — |

Um helper privado recebe `(datePattern, timePattern, meridiem)` e monta:
`date: "<date> <time><meridiem>"`,
`timestamp: "<date> <time>XFF6<meridiem>"`,
`timestampTz: "<timestamp> TZR"`,
`timestampLtz: "<timestamp>"`,
`number: "FM999G999G999G999G990D00"`.
Congelar `DATA_LOCALES` e cada `masks`; `DEFAULT_DATA_FORMATS` recebe `locale: DEFAULT_DATA_LOCALE`.
`normalizeDataFormats` escolhe `dataLocaleById(stored.locale)?.id ?? DEFAULT_DATA_LOCALE`. `isLocalePreset` compara as cinco chaves de `DATA_FORMAT_KINDS` com `locale.masks`.

- [ ] **Step 4: Rodar o teste para ver passar**

Run: `npm run test:data-formats`
Expected: PASS (todos os testes existentes + novos).

- [ ] **Step 5: Commit**

```bash
git add src/services/dataFormats.ts electron/tests/data-formats.test.js
git commit -m "feat: catálogo de localidades e locale nos formatos de dados"
```

---

### Task 2: Formatação de data, número, célula e exportação por localidade

**Files:**
- Modify: `src/services/dataFormats.ts` (a partir de `Formatação de data` até o fim)
- Test: `electron/tests/data-formats.test.js`

**Interfaces:**
- Consumes: `dataFormatsForLocale`, `DEFAULT_DATA_LOCALE`, `DataFormats` da Task 1.
- Produces:
  - `formatDateMask(date: Date, mask: string, locale?: string): string`
  - `formatNumberMask(value: unknown, mask: string, locale?: string): string | null`
  - `formatCellValue(value, type, formats)` e `formatRowsForExport(...)` usando `formats.locale`.

- [ ] **Step 1: Escrever os testes de formatação por locale**

Adicionar em `electron/tests/data-formats.test.js`:

```js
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
    [{ d: '11/15/2026 07:37:05 PM', n: '1,234.50' }],
  );
});
```

- [ ] **Step 2: Rodar o teste para ver falhar**

Run: `npm run test:data-formats`
Expected: FAIL (parâmetro `locale` ignorado: meses/dias e separadores continuam `pt-BR`).

- [ ] **Step 3: Implementar formatação locale-aware**

- Trocar as constantes `Intl` fixas de `pt-BR` por um cache `Map<string, ...>` por locale, resolvendo via `dataLocaleById(locale)?.id ?? DEFAULT_DATA_LOCALE`.
- Em `applyCase`, `monthName`, `weekdayName` e `zoneAbbreviation`, usar o locale resolvido em `toLocaleUpperCase`/`toLocaleLowerCase` e nos `Intl.DateTimeFormat`.
- `formatDateMask(date, mask, locale = DEFAULT_DATA_LOCALE)` usa o separador decimal do locale no token `X` e propaga o locale para `formatElement`/`formatFraction`.
- `formatNumberMask(value, mask, locale = DEFAULT_DATA_LOCALE)` usa `decimal`/`group` derivados de `Intl.NumberFormat(locale)` (cacheado). `TM9`/vazio e valor que não cabe continuam retornando `null`.
- `formatCellValue` passa `formats.locale` para `formatDateMask`/`formatNumberMask`; `formatRowsForExport` já herda via `formatCellValue`.

- [ ] **Step 4: Rodar o teste para ver passar**

Run: `npm run test:data-formats`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/dataFormats.ts electron/tests/data-formats.test.js
git commit -m "feat: formatação de datas e números por localidade"
```

---

### Task 3: Preferências v5 e migração de `dataFormats`

**Files:**
- Modify: `src/preferences/preferences.ts:34-132`
- Test: `electron/tests/preferences.test.js`

**Interfaces:**
- Consumes: `normalizeDataFormats` da Task 1.
- Produces: `Preferences.version: 5`, defaults v5 e migração v4 → v5.

- [ ] **Step 1: Atualizar as expectativas de versão e escrever os testes de migração**

Em `electron/tests/preferences.test.js`, trocar `version: 4` por `version: 5` nas expectativas e adicionar:

```js
['v4 migra para v5 preservando máscaras e adicionando locale pt-BR', () => {
  const migrated = prefs.normalizePreferences({
    version: 4,
    appearance: { mode: 'dark', darkPalette: 'dracula', lightPalette: 'gruvbox' },
    dataFormats: {
      date: 'DD/MM/YYYY',
      timestamp: 'HH24:MI',
      timestampTz: 'HH24:MI',
      timestampLtz: 'HH24:MI',
      number: 'TM9',
    },
  });
  assert.strictEqual(migrated.version, 5);
  assert.strictEqual(migrated.dataFormats.locale, 'pt-BR');
  assert.strictEqual(migrated.dataFormats.date, 'DD/MM/YYYY');
  assert.strictEqual(migrated.dataFormats.number, 'TM9');
}],
['v5 preserva locale válido e cai em pt-BR para locale inválido', () => {
  const preserved = prefs.normalizePreferences({
    version: 5,
    dataFormats: { ...prefs.DEFAULT_PREFERENCES.dataFormats, locale: 'en-US' },
  });
  assert.strictEqual(preserved.dataFormats.locale, 'en-US');
  const invalid = prefs.normalizePreferences({
    version: 5,
    dataFormats: { ...prefs.DEFAULT_PREFERENCES.dataFormats, locale: 'xx-XX' },
  });
  assert.strictEqual(invalid.dataFormats.locale, 'pt-BR');
}],
```

Atualizar também os nomes dos testes existentes que dizem “v4” para “v5” quando o resultado esperado passar a ser v5.

- [ ] **Step 2: Rodar o teste para ver falhar**

Run: `npm run test:preferences`
Expected: FAIL (versão retornada 4 e/ou `dataFormats.locale` indefinido).

- [ ] **Step 3: Subir o schema em `src/preferences/preferences.ts`**

Alterar `Preferences.version` e `DEFAULT_PREFERENCES.version` para `5`; no `normalizePreferences`, trocar o corte de schema futuro para `version > 5` e retornar `version: 5`. `normalizeDataFormats(storedFormats)` já cuida do locale e das máscaras.

- [ ] **Step 4: Rodar o teste para ver passar**

Run: `npm run test:preferences`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/preferences/preferences.ts electron/tests/preferences.test.js
git commit -m "feat: preferências v5 com localidade em formatos de dados"
```

---

### Task 4: UI de localidade em `FormatsPage`, CSS e teste SSR

**Files:**
- Modify: `src/settings/FormatsPage.tsx`
- Modify: `src/styles/app.css` (bloco `.formats__*`, ~linha 5986)
- Modify: `package.json` (script `test:formats-page-ui`)
- Modify: `scripts/run-tests.mjs` (incluir `test:formats-page-ui`)
- Create: `electron/tests/formats-page-ui.test.js`

**Interfaces:**
- Consumes: `DATA_LOCALES`, `DEFAULT_DATA_LOCALE`, `DEFAULT_DATA_FORMATS`, `dataLocaleById`, `dataFormatsForLocale`, `isLocalePreset`, `formatDateMask`, `formatNumberMask`.
- Produces: seção `Localidade` no topo de Formatos de dados; combo fixo com opção `Personalizado`; prévias por locale.

- [ ] **Step 1: Criar o teste SSR e o script, e ver falhar**

Adicionar em `package.json`:

```json
"test:formats-page-ui": "tsc src/settings/FormatsPage.tsx src/services/dataFormats.ts --outDir .tmp/formatsui --rootDir src --module commonjs --target es2020 --strict --jsx react-jsx --esModuleInterop --skipLibCheck && node electron/tests/formats-page-ui.test.js"
```

Incluir `'test:formats-page-ui'` em `scripts/run-tests.mjs` logo após `'test:data-formats'`.
Criar `electron/tests/formats-page-ui.test.js`:

```js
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
```

Run: `npm run test:formats-page-ui`
Expected: FAIL (sem seção `Localidade`, opção `Personalizado` ou prévias localizadas).

- [ ] **Step 2: Implementar a seção e o combo em `FormatsPage.tsx`**

- Calcular `custom = !isLocalePreset(formats)` e `baseLocale = dataLocaleById(formats.locale) ?? dataLocaleById(DEFAULT_DATA_LOCALE)`.
- Renderizar, acima de “Data e hora”, uma seção `Localidade` com descrição “Ao escolher uma localidade, as máscaras abaixo usam os padrões dela e continuam editáveis.” e `<select id="format-locale" className="input">` com `aria-labelledby`/`aria-describedby`.
- Quando `custom`, renderizar primeiro `<option value="" disabled>Personalizado</option>` (selecionada via `value={custom ? '' : formats.locale}`) e uma nota `Personalizado — nomes e separadores usam {baseLocale.label}.`.
- `onChange` do select: ignorar valor vazio; caso contrário `const next = dataFormatsForLocale(value); if (next) onChange(next);`.
- `previewFor(kind, mask, locale)` passa o locale para `formatDateMask`/`formatNumberMask`; chamadas usam `formats.locale`.
- Atualizar textos de ajuda para dizer que separadores/nomes seguem a localidade selecionada (remover “(pt-BR)” fixo).
- “Restaurar padrões do Oracle” continua `onChange({ ...DEFAULT_DATA_FORMATS })` (agora inclui `locale: 'pt-BR'`).

- [ ] **Step 3: Adicionar estilos da seção no `src/styles/app.css`**

Adicionar `.formats__locale` (coluna, `gap: 8px`), `.formats__locale .input` (largura máxima ~340px) e `.formats__locale-note` (mesma tipografia de `.format-row__desc`), ao lado de `.formats__list`/`.format-row`.

- [ ] **Step 4: Rodar o teste e a verificação estática**

Run: `npm run test:formats-page-ui`
Expected: PASS.
Run: `npm run typecheck && npm run lint`
Expected: PASS sem erros.

- [ ] **Step 5: Commit**

```bash
git add src/settings/FormatsPage.tsx src/styles/app.css package.json scripts/run-tests.mjs electron/tests/formats-page-ui.test.js
git commit -m "feat: combo de localidade na página de formatos de dados"
```

---

### Task 5: Fallback de data do grid respeitando a localidade

**Files:**
- Modify: `src/results/gridModel.ts:7-19`
- Modify: `src/results/ResultGrid.tsx:224`
- Test: `electron/tests/grid-model.test.js`

**Interfaces:**
- Produces: `asDate(value: any, locale?: string): { label: string; title: string } | null` (default `'pt-BR'`).
- Consumes: `formats.locale` em `ResultGrid`.

- [ ] **Step 1: Escrever o teste de locale em `asDate`**

Adicionar em `electron/tests/grid-model.test.js`:

```js
/* asDate: locale opcional define o rótulo; default continua pt-BR. */
{
  const d = new Date(2026, 10, 15, 19, 37, 5);
  assert.strictEqual(asDate(d).label, d.toLocaleString('pt-BR'));
  assert.strictEqual(asDate(d, 'en-US').label, d.toLocaleString('en-US'));
  passed++;
}
```

Run: `npm run test:grid-model`
Expected: FAIL (`asDate(d, 'en-US')` ainda devolve `pt-BR`).

- [ ] **Step 2: Implementar o parâmetro e passar `formats.locale`**

Em `gridModel.ts`, `asDate(value, locale = 'pt-BR')` passa `locale` aos dois `toLocaleString`. Em `ResultGrid.tsx`, chamar `asDate(value, formats.locale)`.

- [ ] **Step 3: Rodar o teste para ver passar**

Run: `npm run test:grid-model`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/results/gridModel.ts src/results/ResultGrid.tsx electron/tests/grid-model.test.js
git commit -m "feat: fallback de data do grid segue a localidade"
```

---

### Task 6: Documentação viva e verificação final

**Files:**
- Modify: `docs/DESIGN.md` (§ Preferências — Formatos de dados e mapa de implementação)
- Modify: `docs/GUIDELINES.md` (§1.3, §1.7 e registro de decisões de 2026-12-16)

**Interfaces:**
- Consumes: comportamento entregue nas Tasks 1–5.
- Produces: documentação coerente com o código.

- [ ] **Step 1: Atualizar `docs/DESIGN.md`**

Na seção **Preferências — Formatos de dados**, documentar: combo `Localidade` no topo com lista curada; selecionar localidade preenche as cinco máscaras e elas continuam editáveis; estado `Personalizado` com a localidade-base para nomes/separadores; prévia por linha usa a localidade; `NUMBER` usa `G`/`D` e os separadores vêm do `Intl` da localidade; “Restaurar padrões do Oracle” repõe máscaras canônicas + `pt-BR`; sem formato de moeda separado. Atualizar o mapa de implementação (`dataFormats.ts`, `FormatsPage.tsx`, `preferences.ts` para v5).

- [ ] **Step 2: Atualizar `docs/GUIDELINES.md`**

Em §1.3/§1.7, citar que datas/números seguem os formatos configurados **e a localidade selecionada**, e que a localidade é preset editável do catálogo curado. Adicionar entrada de decisão `2026-12-16 — Localidade em Formatos de dados` resumindo catálogo, `DataFormats.locale`, formatação `Intl` (nomes/caixa/separadores), presets com `XFF6`/`TZR` e `G`/`D`, migração v5 → `pt-BR`, estado `Personalizado`, ausência de moeda separada e testes.

- [ ] **Step 3: Rodar a verificação completa**

Run: `npm run typecheck`
Expected: PASS.
Run: `npm run lint`
Expected: PASS.
Run: `npm test`
Expected: todos os scripts de teste passam, incluindo `test:data-formats`, `test:preferences`, `test:formats-page-ui` e `test:grid-model`.

- [ ] **Step 4: Commit**

```bash
git add docs/DESIGN.md docs/GUIDELINES.md
git commit -m "docs: documenta localidade em formatos de dados"
```
