/* Contratos puros da suíte E2E versionada (G3): carregamento/validação dos
 * fixtures DML/DDL/compile/debug, interpolação e parsing do alvo EZCONNECT.
 * Sem Electron, sem Oracle e sem efeitos colaterais — testável por `npm test`. */
import fs from 'node:fs';
import path from 'node:path';

export const FIXTURE_VERSION = 1;
export const FIXTURE_DOMAINS = ['dml', 'ddl', 'compile', 'debug', 'ui'];
export const FIXTURE_OPS = ['sql', 'compile', 'objectDrop', 'debug', 'ui'];
export const UI_ACTIONS = [
  'connect',
  'expandExplorer',
  'runSql',
  'editCell',
  'openLob',
  'startDebugProcedure',
  'stopDebug',
];

export const DEBUG_ACTIONS = [
  'continue',
  'stepOver',
  'stepInto',
  'stepOut',
  'variables',
  'backtrace',
  'stop',
];

export class FixtureError extends Error {
  constructor(file, issues) {
    const list = Array.isArray(issues) ? issues : [issues];
    super(`${file}: ${list.join('; ')}`);
    this.name = 'FixtureError';
    this.file = file;
    this.issues = list;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = value => typeof value === 'string' && value.trim().length > 0;

/** Troca `{{nome}}` por variáveis do runner (`{{owner}}`, etc.). Placeholder
 *  desconhecido é erro de fixture — nunca vira SQL com chave literal. */
export function interpolate(template, vars = {}) {
  return String(template).replace(/\{\{(\w+)\}\}/g, (_match, key) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) {
      throw new FixtureError('<template>', `placeholder desconhecido: {{${key}}}`);
    }
    return String(vars[key]);
  });
}

/** Converte `host:porta/serviço` em draft de conexão; qualquer outro valor
 *  vira TNS/connect string (o app resolve alias ou EZCONNECT igual). */
export function parseConnectTarget(connect) {
  const raw = String(connect ?? '').trim();
  if (!raw) throw new Error('connect vazio');
  const match = /^([^/\s@]+):(\d{1,5})\/([^/\s@]+)$/.exec(raw);
  if (match) {
    return {
      connectionType: 'serviceName',
      host: match[1],
      port: Number(match[2]),
      serviceName: match[3],
    };
  }
  return { connectionType: 'tns', tnsAlias: raw };
}

/** Draft salvo via connections:save no modo credenciais do test:e2e (M3).
 *  Guarda a senha só no armazenamento local do Electron; nunca é logada. */
export function buildConnectionDraft({ connection, user, password, connect }) {
  const name = String(connection ?? '').trim();
  const username = String(user ?? '').trim();
  const secret = String(password ?? '');
  if (!name) throw new Error('nome da conexão vazio');
  if (!username) throw new Error('usuário vazio');
  if (!secret) throw new Error('senha vazia');
  return {
    name,
    user: username,
    password: secret,
    savePassword: true,
    privilege: 'normal',
    ...parseConnectTarget(connect),
  };
}

function validateExpect(expect, where, issues) {
  if (expect == null) return;
  if (!isObject(expect)) {
    issues.push(`${where}.expect deve ser objeto`);
    return;
  }
  for (const [key, value] of Object.entries(expect)) {
    if (value === undefined) continue;
    const allowedScalar =
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null;
    if (!allowedScalar && !Array.isArray(value) && !isObject(value)) {
      issues.push(`${where}.expect.${key} tem tipo inválido`);
    }
  }
}

function validateDebugAction(action, where, issues) {
  if (!isObject(action)) {
    issues.push(`${where} deve ser objeto`);
    return;
  }
  if (!DEBUG_ACTIONS.includes(action.action)) {
    issues.push(`${where}.action inválida: ${String(action.action)}`);
  }
  validateExpect(action.expect, where, issues);
  if (action.action === 'variables' && action.names != null) {
    if (!Array.isArray(action.names) || !action.names.every(nonEmpty)) {
      issues.push(`${where}.names deve ser array de strings`);
    }
  }
}

function validateScenario(scenario, issues, index) {
  const where = `scenarios[${index}]`;
  if (!isObject(scenario)) {
    issues.push(`${where} deve ser objeto`);
    return;
  }
  if (!nonEmpty(scenario.id) || !/^[a-z0-9][a-z0-9-]*$/.test(scenario.id)) {
    issues.push(`${where}.id inválido: ${String(scenario.id)}`);
  }
  if (!nonEmpty(scenario.description)) issues.push(`${where}.description obrigatória`);
  if (scenario.cleanup != null) {
    if (!Array.isArray(scenario.cleanup) || !scenario.cleanup.every(nonEmpty)) {
      issues.push(`${where}.cleanup deve ser array de SQL`);
    }
  }
  if (!Array.isArray(scenario.steps) || scenario.steps.length === 0) {
    issues.push(`${where}.steps deve ser array não vazio`);
    return;
  }
  scenario.steps.forEach((step, stepIndex) => {
    const sw = `${where}.steps[${stepIndex}]`;
    if (!isObject(step)) {
      issues.push(`${sw} deve ser objeto`);
      return;
    }
    if (!FIXTURE_OPS.includes(step.op)) {
      issues.push(`${sw}.op inválido: ${String(step.op)}`);
      return;
    }
    validateExpect(step.expect, sw, issues);
    if (step.op === 'sql') {
      if (!nonEmpty(step.sql)) issues.push(`${sw}.sql obrigatório`);
    } else if (step.op === 'compile') {
      if (!nonEmpty(step.name)) issues.push(`${sw}.name obrigatório`);
      if (!nonEmpty(step.type)) issues.push(`${sw}.type obrigatório`);
      if (!nonEmpty(step.source)) issues.push(`${sw}.source obrigatório`);
    } else if (step.op === 'objectDrop') {
      if (!nonEmpty(step.name)) issues.push(`${sw}.name obrigatório`);
      if (!nonEmpty(step.type)) issues.push(`${sw}.type obrigatório`);
    } else if (step.op === 'debug') {
      if (!nonEmpty(step.name)) issues.push(`${sw}.name obrigatório`);
      if (!nonEmpty(step.type)) issues.push(`${sw}.type obrigatório`);
      if (step.breakpoints != null) {
        if (!Array.isArray(step.breakpoints)) {
          issues.push(`${sw}.breakpoints deve ser array`);
        } else {
          step.breakpoints.forEach((bp, bpIndex) => {
            const bw = `${sw}.breakpoints[${bpIndex}]`;
            if (!isObject(bp) || (!nonEmpty(bp.marker) && !(Number.isInteger(bp.line) && bp.line > 0))) {
              issues.push(`${bw} exige marker ou line > 0`);
            }
          });
        }
      }
      if (!Array.isArray(step.actions) || step.actions.length === 0) {
        issues.push(`${sw}.actions deve ser array não vazio`);
      } else {
        step.actions.forEach((action, actionIndex) =>
          validateDebugAction(action, `${sw}.actions[${actionIndex}]`, issues),
        );
      }
    } else if (step.op === 'ui') {
      if (!UI_ACTIONS.includes(step.action)) {
        issues.push(`${sw}.action inválida: ${String(step.action)}`);
      }
      if (step.action === 'expandExplorer' && !nonEmpty(step.type)) issues.push(`${sw}.type obrigatório`);
      if (step.action === 'runSql' && !nonEmpty(step.sql)) issues.push(`${sw}.sql obrigatório`);
      if (step.action === 'editCell') {
        if (!nonEmpty(step.column)) issues.push(`${sw}.column obrigatório`);
        if (typeof step.value !== 'string') issues.push(`${sw}.value obrigatório`);
      }
      if (step.action === 'openLob' && !nonEmpty(step.column)) issues.push(`${sw}.column obrigatório`);
      if (step.action === 'startDebugProcedure' && !nonEmpty(step.name)) issues.push(`${sw}.name obrigatório`);
    }
  });
}

export function validateFixture(fixture, file = '<fixture>') {
  const issues = [];
  if (!isObject(fixture)) throw new FixtureError(file, 'fixture deve ser objeto JSON');
  if (fixture.version !== FIXTURE_VERSION) {
    issues.push(`version deve ser ${FIXTURE_VERSION} (recebeu ${String(fixture.version)})`);
  }
  if (!FIXTURE_DOMAINS.includes(fixture.domain)) {
    issues.push(`domain inválido: ${String(fixture.domain)}`);
  }
  if (!nonEmpty(fixture.description)) issues.push('description obrigatória');
  if (!Array.isArray(fixture.scenarios) || fixture.scenarios.length === 0) {
    issues.push('scenarios deve ser array não vazio');
  } else {
    fixture.scenarios.forEach((scenario, index) =>
      validateScenario(scenario, issues, index),
    );
  }
  if (issues.length) throw new FixtureError(file, issues);
  return fixture;
}

/** Lê e valida todos os `*.json` do diretório, em ordem determinística. */
export function loadFixtures(dir) {
  if (!dir || !fs.existsSync(dir)) {
    throw new FixtureError(String(dir), 'diretório de fixtures ausente');
  }
  const files = fs
    .readdirSync(dir)
    .filter(name => name.endsWith('.json'))
    .sort();
  if (!files.length) throw new FixtureError(dir, 'nenhum fixture JSON encontrado');
  const fixtures = [];
  const ids = new Map();
  for (const name of files) {
    const full = path.join(dir, name);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (error) {
      throw new FixtureError(name, `JSON inválido: ${error?.message ?? error}`);
    }
    validateFixture(parsed, name);
    for (const scenario of parsed.scenarios) {
      if (ids.has(scenario.id)) {
        throw new FixtureError(name, `id de cenário duplicado: ${scenario.id} (já em ${ids.get(scenario.id)})`);
      }
      ids.set(scenario.id, name);
    }
    fixtures.push({ file: full, ...parsed });
  }
  return fixtures;
}

export function selectScenarios(fixtures, { domains = [], scenarios = [] } = {}) {
  const domainSet = new Set(domains);
  const scenarioSet = new Set(scenarios);
  return fixtures
    .map(fixture => ({
      ...fixture,
      scenarios: fixture.scenarios.filter(scenario => {
        if (domainSet.size && !domainSet.has(fixture.domain)) return false;
        if (scenarioSet.size && !scenarioSet.has(scenario.id)) return false;
        return true;
      }),
    }))
    .filter(fixture => fixture.scenarios.length > 0);
}
