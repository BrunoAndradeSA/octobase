#!/usr/bin/env node
/* Testes puros da suíte E2E (G3): fixtures versionadas DML/DDL/compile/debug,
 * validação do contrato, interpolação e parsing de conexão. Não depende de
 * Oracle nem de janela Electron. Rodar via: npm run test:e2e-fixtures. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..', '..');
const fixturesDir = path.join(root, 'scripts', 'e2e', 'fixtures');
const runnerPath = path.join(root, 'scripts', 'e2e-suite.mjs');

async function main() {
  const {
    FIXTURE_VERSION,
    FIXTURE_DOMAINS,
    FixtureError,
    loadFixtures,
    validateFixture,
    selectScenarios,
    interpolate,
    parseConnectTarget,
    buildConnectionDraft,
  } = await import(pathToFileURL(path.join(root, 'scripts', 'lib', 'e2e-fixtures.mjs')).href);

  const cases = [];
  const test = (name, fn) => cases.push([name, fn]);

  test('fixtures versionadas cobrem DML, DDL, compile e debug', () => {
    const fixtures = loadFixtures(fixturesDir);
    assert.equal(fixtures.length, 5);
    assert.deepEqual(
      fixtures.map(fixture => fixture.domain).sort(),
      [...FIXTURE_DOMAINS].sort(),
    );
    for (const fixture of fixtures) {
      assert.equal(fixture.version, FIXTURE_VERSION);
      assert.ok(fixture.scenarios.length > 0, `${fixture.domain} sem cenários`);
    }
    const ids = fixtures.flatMap(fixture => fixture.scenarios.map(scenario => scenario.id));
    assert.equal(new Set(ids).size, ids.length, 'ids de cenário duplicados');
    const opsByDomain = Object.fromEntries(
      fixtures.map(fixture => [
        fixture.domain,
        new Set(fixture.scenarios.flatMap(scenario => scenario.steps.map(step => step.op))),
      ]),
    );
    assert.ok(opsByDomain.dml.has('sql'));
    assert.ok(opsByDomain.ddl.has('sql') && opsByDomain.ddl.has('objectDrop'));
    assert.ok(opsByDomain.compile.has('compile'));
    assert.ok(opsByDomain.debug.has('debug'));
    assert.ok(opsByDomain.ui.has('ui'));
    const debugStep = fixtures
      .find(fixture => fixture.domain === 'debug')
      .scenarios.flatMap(scenario => scenario.steps)
      .find(step => step.op === 'debug');
    assert.ok(debugStep.breakpoints.some(bp => bp.marker === 'E2E_DEBUG_BREAK'));
    assert.ok(debugStep.actions.some(action => action.action === 'variables'));
    assert.ok(debugStep.actions.some(action => action.action === 'backtrace'));
  });

  test('fixture de debug cobre stepInto/stepOut e retorno/OUT de function', () => {
    const debug = loadFixtures(fixturesDir).find(fixture => fixture.domain === 'debug');
    const actions = new Set(
      debug.scenarios.flatMap(scenario =>
        scenario.steps.filter(s => s.op === 'debug').flatMap(s => s.actions.map(a => a.action)),
      ),
    );
    assert.ok(actions.has('stepInto'), 'stepInto ausente no fixture de debug');
    assert.ok(actions.has('stepOut'), 'stepOut ausente no fixture de debug');

    const fnScenario = debug.scenarios.find(s => s.id === 'debug-function-return-out');
    assert.ok(fnScenario, 'cenário debug-function-return-out ausente');
    const fnStep = fnScenario.steps.find(s => s.op === 'debug');
    assert.ok(fnStep.type === 'FUNCTION');
    const finalContinue = fnStep.actions.find(a => a.action === 'continue' && a.expect?.returnValue !== undefined);
    assert.ok(finalContinue, 'continue final sem returnValue');
    assert.strictEqual(finalContinue.expect.returnValue, 12);
  });

  test('fixture de UI cobre conectar, Explorer, célula, LOB e debug via UI', () => {
    const ui = loadFixtures(fixturesDir).find(fixture => fixture.domain === 'ui');
    const actions = new Set(ui.scenarios.flatMap(scenario => scenario.steps.filter(s => s.op === 'ui').map(s => s.action)));
    for (const expected of ['connect', 'expandExplorer', 'runSql', 'editCell', 'openLob', 'startDebugProcedure', 'stopDebug']) {
      assert.ok(actions.has(expected), `ação de UI ausente no fixture: ${expected}`);
    }
  });

  test('validateFixture rejeita versão, domínio e op inválidos', () => {
    assert.throws(
      () => validateFixture({ version: 2, domain: 'dml', description: 'x', scenarios: [] }, 'x.json'),
      error => error instanceof FixtureError && /version deve ser 1/.test(error.message),
    );
    assert.throws(
      () => validateFixture({ version: 1, domain: 'spool', description: 'x', scenarios: [] }, 'x.json'),
      error => error instanceof FixtureError && /domain inválido/.test(error.message),
    );
    assert.throws(
      () =>
        validateFixture(
          {
            version: 1,
            domain: 'dml',
            description: 'x',
            scenarios: [{ id: 'bad-op', description: 'x', steps: [{ op: 'shell', sql: 'select 1' }] }],
          },
          'x.json',
        ),
      error => error instanceof FixtureError && /op inválido/.test(error.message),
    );
    assert.throws(
      () =>
        validateFixture(
          {
            version: 1,
            domain: 'ui',
            description: 'x',
            scenarios: [{ id: 'bad-ui', description: 'x', steps: [{ op: 'ui', action: 'shell' }] }],
          },
          'x.json',
        ),
      error => error instanceof FixtureError && /action inválida/.test(error.message),
    );
  });

  test('loadFixtures detecta id de cenário duplicado entre arquivos', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octobase-e2e-fixtures-'));
    try {
      const fixture = {
        version: 1,
        domain: 'dml',
        description: 'dup',
        scenarios: [{ id: 'same-id', description: 'x', steps: [{ op: 'sql', sql: 'select 1 from dual' }] }],
      };
      fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(fixture));
      fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ ...fixture, domain: 'ddl' }));
      assert.throws(
        () => loadFixtures(dir),
        error => error instanceof FixtureError && /id de cenário duplicado: same-id/.test(error.message),
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('selectScenarios filtra por domínio e cenário', () => {
    const fixtures = loadFixtures(fixturesDir);
    const ddl = selectScenarios(fixtures, { domains: ['ddl'] });
    assert.deepEqual(ddl.map(fixture => fixture.domain), ['ddl']);
    const single = selectScenarios(fixtures, { scenarios: ['compile-package-spec-and-body'] });
    assert.deepEqual(
      single.flatMap(fixture => fixture.scenarios.map(scenario => scenario.id)),
      ['compile-package-spec-and-body'],
    );
    assert.equal(selectScenarios(fixtures, { domains: ['nope'] }).length, 0);
  });

  test('interpolate troca placeholders e rejeita placeholder desconhecido', () => {
    assert.equal(interpolate('select * from {{owner}}.t', { owner: 'DES' }), 'select * from DES.t');
    assert.throws(
      () => interpolate('select {{missing}} from dual', { owner: 'DES' }),
      error => error instanceof FixtureError && /placeholder desconhecido: \{\{missing\}\}/.test(error.message),
    );
  });

  test('parseConnectTarget separa EZCONNECT e preserva TNS/connect string', () => {
    assert.deepEqual(parseConnectTarget('localhost:1521/XEPDB1'), {
      connectionType: 'serviceName',
      host: 'localhost',
      port: 1521,
      serviceName: 'XEPDB1',
    });
    assert.deepEqual(parseConnectTarget('ORCL'), { connectionType: 'tns', tnsAlias: 'ORCL' });
    assert.throws(() => parseConnectTarget('   '), /connect vazio/);
  });

  test('buildConnectionDraft monta o draft do modo credenciais', () => {
    const draft = buildConnectionDraft({
      connection: 'E2E Oracle',
      user: 'QC_E2E_ENV',
      password: 'segredo',
      connect: 'localhost:1521/XEPDB1',
    });
    assert.deepEqual(draft, {
      name: 'E2E Oracle',
      user: 'QC_E2E_ENV',
      password: 'segredo',
      savePassword: true,
      privilege: 'normal',
      connectionType: 'serviceName',
      host: 'localhost',
      port: 1521,
      serviceName: 'XEPDB1',
    });
    assert.deepEqual(
      buildConnectionDraft({ connection: 'X', user: 'U', password: 'P', connect: 'ORCL' }),
      {
        name: 'X',
        user: 'U',
        password: 'P',
        savePassword: true,
        privilege: 'normal',
        connectionType: 'tns',
        tnsAlias: 'ORCL',
      },
    );
    assert.throws(
      () => buildConnectionDraft({ connection: 'X', user: 'U', password: '', connect: 'ORCL' }),
      /senha vazia/,
    );
  });

  test('runner --help e --list funcionam sem Oracle', () => {
    const help = spawnSync(process.execPath, [runnerPath, '--help'], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Uso:/);
    assert.match(help.stdout, /OCTOBASE_E2E_PASSWORD/);
    const list = spawnSync(process.execPath, [runnerPath, '--list'], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /dml-select-roundtrip/);
    assert.match(list.stdout, /compile-procedure-valid-and-invalid/);
    assert.match(list.stdout, /debug-procedure-breakpoint-step/);
  });

  let passed = 0;
  for (const [name, fn] of cases) {
    try {
      await fn();
      passed++;
    } catch (error) {
      console.error(`FAIL: ${name}\n  ${error?.stack ?? error}`);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log(`e2e-fixtures: ${passed} passed`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
