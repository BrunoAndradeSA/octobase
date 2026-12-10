/** Testes de src/results/calendar.ts (grade, meses e ISO wall-clock).
 *  Rodar via: npm run test:calendar (compila em .tmp/calendar). */
'use strict';

const assert = require('assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  daysInMonth,
  monthMatrix,
  shiftMonth,
  splitIso,
  joinWallClock,
} = require('../../.tmp/calendar/results/calendar.js');

let passed = 0;

assert.strictEqual(daysInMonth(2024, 2), 29);
assert.strictEqual(daysInMonth(2023, 2), 28);
assert.strictEqual(daysInMonth(2024, 4), 30);
assert.strictEqual(daysInMonth(2024, 1), 31);
passed += 4;

{
  const grid = monthMatrix(2024, 2);
  assert.strictEqual(grid.length, 42);
  assert.strictEqual(grid[0].date, '2024-01-28');
  assert.strictEqual(grid[0].inMonth, false);
  assert.strictEqual(grid[4].date, '2024-02-01');
  assert.strictEqual(grid[4].inMonth, true);
  assert.strictEqual(grid[32].date, '2024-02-29');
  assert.strictEqual(grid[33].date, '2024-03-01');
  passed++;
}

{
  const grid = monthMatrix(2023, 2);
  assert.strictEqual(grid[3].date, '2023-02-01');
  assert.strictEqual(grid[30].date, '2023-02-28');
  assert.strictEqual(grid[31].date, '2023-03-01');
  passed++;
}

{
  const grid = monthMatrix(2024, 12);
  assert.strictEqual(grid[0].date, '2024-12-01');
  assert.strictEqual(grid[30].date, '2024-12-31');
  assert.strictEqual(grid[31].date, '2025-01-01');
  passed++;
}

assert.deepStrictEqual(shiftMonth(2024, 12, 1), { year: 2025, month: 1 });
assert.deepStrictEqual(shiftMonth(2024, 1, -1), { year: 2023, month: 12 });
assert.deepStrictEqual(shiftMonth(2024, 1, 12), { year: 2025, month: 1 });
assert.deepStrictEqual(shiftMonth(2024, 6, -18), { year: 2022, month: 12 });
passed += 4;

{
  /* ISO com Z é um instante: o editor usa os componentes LOCAIS, como o grid. */
  const zoned = new Date('2026-11-21T14:30:05.123Z');
  const pad = n => String(n).padStart(2, '0');
  assert.deepStrictEqual(splitIso('2026-11-21T14:30:05.123Z'), {
    date: `${zoned.getFullYear()}-${pad(zoned.getMonth() + 1)}-${pad(zoned.getDate())}`,
    time: `${pad(zoned.getHours())}:${pad(zoned.getMinutes())}:${pad(zoned.getSeconds())}`,
    fraction: '123',
  });
}
assert.deepStrictEqual(splitIso('2026-11-21T14:30:05'), {
  date: '2026-11-21',
  time: '14:30:05',
  fraction: '',
});
assert.deepStrictEqual(splitIso(null), { date: '', time: '00:00:00', fraction: '' });
assert.deepStrictEqual(splitIso('lixo'), { date: '', time: '00:00:00', fraction: '' });
passed += 4;

{
  /* Regressão do fuso: 13:00Z é 10:00 em America/Sao_Paulo (UTC-3). */
  const modulePath = path.resolve(__dirname, '../../.tmp/calendar/results/calendar.js');
  const out = execFileSync(
    process.execPath,
    [
      '-e',
      `const { splitIso } = require(${JSON.stringify(modulePath)}); process.stdout.write(JSON.stringify(splitIso('2026-11-21T13:00:00Z')));`,
    ],
    { env: { ...process.env, TZ: 'America/Sao_Paulo' }, encoding: 'utf8' },
  );
  assert.deepStrictEqual(JSON.parse(out), {
    date: '2026-11-21',
    time: '10:00:00',
    fraction: '',
  });
  passed++;
}

assert.strictEqual(
  joinWallClock('2026-11-21', '14:30:05', '123'),
  '2026-11-21T14:30:05.123',
);
assert.strictEqual(joinWallClock('2026-11-21', '9:5'), '2026-11-21T09:05:00');
assert.strictEqual(
  joinWallClock('2026-11-21', '14:30:05', '123456789012'),
  '2026-11-21T14:30:05.123456789',
);
assert.strictEqual(joinWallClock('2026-11-21', '14:30'), '2026-11-21T14:30:00');
passed += 4;

console.log(`${passed} passed`);
