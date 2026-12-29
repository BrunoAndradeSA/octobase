/** Guarda de sintaxe e de CLI dos scripts de build (PRD-001/004/005).
 *
 *  Dois regressos reais aconteceram porque scripts .mjs foram editados e nunca
 *  re-executados: uma declaração `const manifest` duplicada (SyntaxError) e um
 *  bloco `} else {` repetido. `node --check` pega os dois, e o `--help` pega
 *  CLI quebrada. Rodar via: npm run test:scripts */
'use strict';
const assert = require('assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..', '..');
const SCRIPTS = [
  'scripts/ensure-electron.mjs',
  'scripts/fetch-instantclient.mjs',
  'scripts/verify-instantclient.mjs',
  'scripts/verify-package.mjs',
  'scripts/prune-oracledb-glues.mjs',
  'scripts/smoke-thick.mjs',
  'scripts/dist.mjs',
  'scripts/debug-smoke.mjs',
  'scripts/debug-ui-smoke.mjs',
  'scripts/explain-plan-smoke.mjs',
  'scripts/seed-lob-demo.cjs',
  'scripts/lib/native-deps.mjs',
  'scripts/lib/smoke-checks.mjs',
  'scripts/generate-palette-css.mjs',
  'scripts/e2e-suite.mjs',
  'scripts/lib/e2e-fixtures.mjs',
  'scripts/lib/cdp-harness.mjs',
];

const results = [];

for (const script of SCRIPTS) {
  const check = spawnSync(process.execPath, ['--check', path.join(repoRoot, script)], { encoding: 'utf8' });
  results.push([`--check ${script}`, check.status === 0, (check.stderr || '').trim().split('\n').slice(0, 4).join(' | ')]);
}

/* `--help` precisa funcionar sem tocar em rede, vendor ou node_modules. */
for (const script of ['scripts/ensure-electron.mjs', 'scripts/fetch-instantclient.mjs', 'scripts/verify-instantclient.mjs', 'scripts/verify-package.mjs', 'scripts/prune-oracledb-glues.mjs', 'scripts/dist.mjs', 'scripts/e2e-suite.mjs']) {
  const help = spawnSync(process.execPath, [path.join(repoRoot, script), '--help'], { encoding: 'utf8' });
  results.push([`--help ${script}`, help.status === 0 && /Uso:/.test(help.stdout), (help.stderr || '').trim().split('\n').slice(0, 4).join(' | ')]);
}

/* Os módulos puros precisam importar sem efeitos colaterais. */
for (const lib of ['scripts/lib/native-deps.mjs', 'scripts/lib/smoke-checks.mjs', 'scripts/lib/cdp-harness.mjs']) {
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `await import('${path.join(repoRoot, lib)}');`], { encoding: 'utf8' });
  results.push([`import ${lib}`, probe.status === 0, (probe.stderr || '').trim().split('\n').slice(0, 4).join(' | ')]);
}

let failed = 0;
for (const [name, ok, detail] of results) {
  if (!ok) {
    failed++;
    console.error(`FAIL: ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}
try {
  assert.strictEqual(failed, 0, `${failed} checagem(ns) de script falhou`);
  console.log(`${results.length} passed`);
} catch (err) {
  process.exitCode = 1;
}
