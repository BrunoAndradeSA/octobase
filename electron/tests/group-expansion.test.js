/** Testes de src/explorer/groupExpansion.ts (estado puro dos grupos do Explorer).
 *  Rodar via: npm run test:group-expansion. */
'use strict';

const assert = require('assert');
const {
  aggregateCounts,
  allTypesExpanded,
  collapseAllTypes,
  expandAllTypes,
  isTypeExpanded,
  matchesTypePattern,
  replaceTypeRows,
  toggleExpandedType,
  totalForType,
} = require('../../.tmp/groupexpansion/explorer/groupExpansion.js');

let passed = 0;

/* Default: nenhum tipo expandido. */
{
  assert.strictEqual(collapseAllTypes().length, 0);
  assert.strictEqual(isTypeExpanded([], 'TABLE'), false);
  passed++;
}

/* Expandir adiciona; colapsar remove; os demais tipos permanecem. */
{
  const one = toggleExpandedType([], 'TABLE');
  assert.deepStrictEqual(one, ['TABLE']);
  const two = toggleExpandedType(one, 'VIEW');
  assert.deepStrictEqual(two, ['TABLE', 'VIEW']);
  const back = toggleExpandedType(two, 'TABLE');
  assert.deepStrictEqual(back, ['VIEW']);
  assert.strictEqual(isTypeExpanded(back, 'TABLE'), false);
  assert.strictEqual(isTypeExpanded(back, 'VIEW'), true);
  passed++;
}

/* Expandir duas vezes não duplica. */
{
  assert.deepStrictEqual(toggleExpandedType(['TABLE'], 'TABLE'), []);
  assert.deepStrictEqual(expandAllTypes(['TABLE', 'VIEW', 'TABLE']), ['TABLE', 'VIEW']);
  passed++;
}

/* "Expandir tudo" usa os tipos visíveis, sem duplicatas. */
{
  assert.deepStrictEqual(expandAllTypes(['TABLE']), ['TABLE']);
  assert.deepStrictEqual(expandAllTypes([]), []);
  passed++;
}

/* "Tudo expandido" só é verdadeiro quando todos os visíveis estão no set. */
{
  assert.strictEqual(allTypesExpanded([], []), false);
  assert.strictEqual(allTypesExpanded(['TABLE'], ['TABLE']), true);
  assert.strictEqual(allTypesExpanded(['TABLE'], ['TABLE', 'VIEW']), false);
  assert.strictEqual(allTypesExpanded(['TABLE', 'VIEW'], ['TABLE', 'VIEW']), true);
  passed++;
}

/* Carregar um grupo substitui só as linhas daquele tipo. */
{
  const rows = [
    { type: 'TABLE', name: 'A' },
    { type: 'VIEW', name: 'V' },
    { type: 'TABLE', name: 'B' },
  ];
  const next = replaceTypeRows(rows, 'TABLE', [{ type: 'TABLE', name: 'C' }], row => row.type);
  assert.deepStrictEqual(next, [
    { type: 'VIEW', name: 'V' },
    { type: 'TABLE', name: 'C' },
  ]);
  passed++;
}

/* Padrões do campo Tipo seguem LIKE (% e _), sem regex acidental. */
{
  assert.strictEqual(matchesTypePattern('TABLE', '%'), true);
  assert.strictEqual(matchesTypePattern('TABLE', ' table '), true);
  assert.strictEqual(matchesTypePattern('MATERIALIZED VIEW', 'MATERIALIZED%'), true);
  assert.strictEqual(matchesTypePattern('TYPE BODY', '%BODY'), true);
  assert.strictEqual(matchesTypePattern('TABLE', 'T_BLE'), true);
  assert.strictEqual(matchesTypePattern('TABLE', 'VIEW%'), false);
  assert.strictEqual(matchesTypePattern('TABLE', 'T[ABLE'), false);
  passed++;
}

/* Contagens cruas agregadas pela chave canônica do grupo. */
{
  const keyOf = type => {
    const up = String(type).toUpperCase();
    return up === 'PACKAGE BODY' ? 'PACKAGE' : up === 'JAVA SOURCE' ? 'OUTROS' : up;
  };
  const counts = aggregateCounts(
    { TABLE: 2, 'PACKAGE BODY': 1, PACKAGE: 3, 'JAVA SOURCE': 4, VIEW: 5 },
    keyOf,
  );
  assert.deepStrictEqual(
    [...counts.entries()].sort(),
    [
      ['OUTROS', 4],
      ['PACKAGE', 4],
      ['TABLE', 2],
      ['VIEW', 5],
    ],
  );
  passed++;
}

/* Total do recorte é coerente com a chave canônica (inclui OUTROS e padrão). */
{
  const keyOf = type => {
    const up = String(type).toUpperCase();
    return up === 'PACKAGE BODY' ? 'PACKAGE' : up === 'JAVA SOURCE' ? 'OUTROS' : up;
  };
  const counts = aggregateCounts(
    { TABLE: 2, 'PACKAGE BODY': 1, PACKAGE: 3, 'JAVA SOURCE': 4, VIEW: 5 },
    keyOf,
  );
  assert.strictEqual(totalForType('%', counts, keyOf), 15);
  assert.strictEqual(totalForType('table', counts, keyOf), 2);
  assert.strictEqual(totalForType('PACKAGE BODY', counts, keyOf), 4);
  assert.strictEqual(totalForType('P%', counts, keyOf), 4);
  assert.strictEqual(totalForType('JAVA SOURCE', counts, keyOf), 4);
  passed++;
}

/* Carregar um grupo vazio remove as linhas antigas daquele tipo. */
{
  const rows = [
    { type: 'TABLE', name: 'A' },
    { type: 'VIEW', name: 'V' },
  ];
  assert.deepStrictEqual(replaceTypeRows(rows, 'TABLE', [], row => row.type), [
    { type: 'VIEW', name: 'V' },
  ]);
  passed++;
}

console.log(`${passed} passed`);
