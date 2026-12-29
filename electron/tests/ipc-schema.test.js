/** Schemas runtime dos payloads IPC (M18).
 *  Rodar via: npm run test:ipc-schema. */
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  IPC_SCHEMAS,
  IpcSchemaError,
  assertIpcChannel,
  validateIpcArgs,
} = require('../../.tmp/ipcschema/ipcSchema.js');

const root = path.resolve(__dirname, '../..');
const preload = fs.readFileSync(path.join(root, 'electron/preload.ts'), 'utf8');

function channels(source, pattern) {
  return [...source.matchAll(pattern)].map(match => match[1]);
}

/* G1-main: os handlers são registrados nos módulos de domínio, não só no
 * main.ts; varre todo o processo principal para manter o invariante de que
 * cada canal do preload tem schema e exatamente um handler. */
function electronSources(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'tests') out.push(...electronSources(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

const invoked = channels(preload, /ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g);
const handled = electronSources(path.join(root, 'electron')).flatMap(file =>
  channels(fs.readFileSync(file, 'utf8'), /handleIpc\(\s*['"]([^'"]+)['"]/g),
);
const schemas = Object.keys(IPC_SCHEMAS).sort();

assert.strictEqual(new Set(invoked).size, invoked.length, 'preload com canal duplicado');
assert.strictEqual(new Set(handled).size, handled.length, 'processo principal com handler duplicado');
assert.deepStrictEqual([...new Set(invoked)].sort(), schemas, 'schema ausente/sobrando para canal do preload');
assert.deepStrictEqual([...new Set(handled)].sort(), schemas, 'schema ausente/sobrando para handler do processo principal');
assert.strictEqual(schemas.length, 81, 'todos os canais devem estar cobertos');

/* Amostra válida gerada do próprio schema: garante que nenhuma regra é
   impossível de satisfazer e que arrays/objetos aninhados são aceitos. */
function sample(schema) {
  if (schema.nullable) return null;
  switch (schema.kind) {
    case 'string':
      return 'x';
    case 'number':
      return schema.min ?? 1;
    case 'boolean':
      return true;
    case 'enum':
      return schema.values[0];
    case 'array':
      return schema.max === 0 ? [] : [schema.items ? sample(schema.items) : 'x'];
    case 'object': {
      const value = {};
      for (const [key, field] of Object.entries(schema.fields ?? {})) {
        value[key] = sample(field);
      }
      return value;
    }
    case 'oneOf':
      return sample(schema.options[0]);
    case 'any':
      return 'x';
    default:
      throw new Error(`kind desconhecido: ${schema.kind}`);
  }
}

for (const [channel, schema] of Object.entries(IPC_SCHEMAS)) {
  const args = schema.args.map(sample);
  assert.doesNotThrow(() => validateIpcArgs(channel, args), `amostra inválida para ${channel}`);
  /* Argumentos opcionais podem ser omitidos. */
  const required = schema.args.map((arg, index) => (arg.optional ? undefined : args[index]));
  const trimmed = [...required];
  while (trimmed.length && trimmed[trimmed.length - 1] === undefined) trimmed.pop();
  assert.doesNotThrow(() => validateIpcArgs(channel, trimmed), `requeridos inválidos para ${channel}`);
  /* Argumento extra é rejeitado em qualquer canal. */
  assert.throws(
    () => validateIpcArgs(channel, [...args, 'extra']),
    error => error instanceof IpcSchemaError && /argumento não previsto/.test(error.message),
    `extra aceito em ${channel}`,
  );
}

/* Canal desconhecido não passa. */
assert.throws(
  () => validateIpcArgs('oracle:inexistente', []),
  error => error instanceof IpcSchemaError && error.code === 'E_IPC_SCHEMA',
);
assert.throws(
  () => assertIpcChannel('oracle:inexistente'),
  /canal sem schema runtime/,
);

/* Ausência de argumento obrigatório, tipo errado, id vazio e null indevido. */
assert.throws(
  () => validateIpcArgs('oracle:commit', []),
  error => error instanceof IpcSchemaError && /args\[0\]/.test(error.path),
);
assert.throws(
  () => validateIpcArgs('oracle:commit', [42]),
  error => error instanceof IpcSchemaError && /esperado texto/.test(error.message),
);
assert.throws(
  () => validateIpcArgs('oracle:commit', ['   ']),
  error => error instanceof IpcSchemaError && /texto vazio/.test(error.message),
);
assert.throws(
  () => validateIpcArgs('oracle:disconnect', ['s-1', null]),
  error => error instanceof IpcSchemaError && /não aceita null/.test(error.message),
);
assert.doesNotThrow(() => validateIpcArgs('oracle:objectsInvalidate', [null]));

/* Drop reativo do Explorer: cascade aceita 'constraints'/'force' (string),
 * nunca boolean — handler traduz para CASCADE CONSTRAINTS/FORCE. */
assert.doesNotThrow(() =>
  validateIpcArgs('oracle:objectDrop', [
    { connectionId: 'c-1', owner: 'DES', name: 'T', type: 'TABLE', cascade: 'constraints' },
  ]),
);
assert.doesNotThrow(() =>
  validateIpcArgs('oracle:objectDrop', [
    { connectionId: 'c-1', owner: 'DES', name: 'T', type: 'TYPE', cascade: 'force' },
  ]),
);
assert.throws(
  () =>
    validateIpcArgs('oracle:objectDrop', [
      { connectionId: 'c-1', owner: 'DES', name: 'T', type: 'TABLE', cascade: true },
    ]),
  /cascade|enum|esperado/i,
);

/* Ações de job do Explorer: kind/action são enums fechados e password é opcional. */
assert.doesNotThrow(() =>
  validateIpcArgs('oracle:jobAction', [
    { connectionId: 'c-1', owner: 'APP', name: 'J1', kind: 'scheduler', action: 'run' },
  ]),
);
assert.doesNotThrow(() =>
  validateIpcArgs('oracle:jobAction', [
    {
      connectionId: 'c-1',
      owner: 'APP',
      name: '42',
      kind: 'legacy',
      action: 'disable',
      password: 'secret',
    },
  ]),
);
assert.throws(
  () =>
    validateIpcArgs('oracle:jobAction', [
      { connectionId: 'c-1', owner: 'APP', name: 'J1', kind: 'other', action: 'run' },
    ]),
  error => error instanceof IpcSchemaError && /enum permitido/.test(error.message),
);
assert.throws(
  () =>
    validateIpcArgs('oracle:jobAction', [
      { connectionId: 'c-1', owner: 'APP', name: 'J1', kind: 'scheduler', action: 'drop' },
    ]),
  error => error instanceof IpcSchemaError && /enum permitido/.test(error.message),
);

/* Command Window abre sessão própria identificada no v$session. */
assert.doesNotThrow(() =>
  validateIpcArgs('connections:open', [{ id: 'c-1', role: 'command' }]),
);
assert.throws(
  () => validateIpcArgs('connections:open', [{ id: 'c-1', role: 'spool' }]),
  error => error instanceof IpcSchemaError && /enum permitido/.test(error.message),
);

/* Enums e inteiros positivos. */
assert.throws(
  () => validateIpcArgs('results:pickExportPath', [{ format: 'pdf' }]),
  error => error instanceof IpcSchemaError && /enum permitido/.test(error.message),
);
assert.throws(
  () => validateIpcArgs('sessions:kill', [{ sessionId: 's-1', sid: 0, serial: 1 }]),
  error => error instanceof IpcSchemaError && /número menor que 1/.test(error.message),
);
assert.throws(
  () => validateIpcArgs('sessions:kill', [{ sessionId: 's-1', sid: 1.5, serial: 1 }]),
  error => error instanceof IpcSchemaError && /esperado inteiro/.test(error.message),
);

/* Objetos inválidos (decisão local §2.6): listagem por sessão; compilação
 * aceita senha opcional; nome/tipo obrigatórios na compilação individual. */
assert.doesNotThrow(() => validateIpcArgs('invalid-objects:list', [{ sessionId: 's-1' }]));
assert.throws(
  () => validateIpcArgs('invalid-objects:list', [{ sessionId: '   ' }]),
  error => error instanceof IpcSchemaError && /texto vazio/.test(error.message),
);
assert.doesNotThrow(() => validateIpcArgs('invalid-objects:compileAll', [{ sessionId: 's-1' }]));
assert.doesNotThrow(() =>
  validateIpcArgs('invalid-objects:compileAll', [{ sessionId: 's-1', password: 'segredo' }]),
);
assert.doesNotThrow(() =>
  validateIpcArgs('invalid-objects:compile', [
    { sessionId: 's-1', name: 'V_EMP', type: 'VIEW' },
  ]),
);
assert.doesNotThrow(() =>
  validateIpcArgs('invalid-objects:compile', [
    { sessionId: 's-1', name: 'MY_PKG', type: 'PACKAGE BODY', password: 'segredo' },
  ]),
);
assert.throws(
  () => validateIpcArgs('invalid-objects:compile', [{ sessionId: 's-1', name: 'V_EMP' }]),
  error => error instanceof IpcSchemaError && /type/.test(error.message),
);
assert.throws(
  () => validateIpcArgs('invalid-objects:compile', [{ sessionId: 's-1', name: 'V', type: 42 }]),
  error => error instanceof IpcSchemaError && /esperado texto/.test(error.message),
);
assert.throws(
  () => validateIpcArgs('invalid-objects:compileAll', [{ sessionId: 's-1', password: 123 }]),
  error => error instanceof IpcSchemaError && /esperado texto/.test(error.message),
);

/* Explain Plan: statement obrigatório até MAX_SQL_BYTES (20 MB). */
assert.doesNotThrow(() =>
  validateIpcArgs('oracle:explainPlan', [
    { sessionId: 's-1', statement: 'select 1 from dual' },
  ]),
);
assert.throws(
  () => validateIpcArgs('oracle:explainPlan', [{ sessionId: 's-1' }]),
  error => error instanceof IpcSchemaError && /statement/.test(error.message),
);
assert.throws(
  () =>
    validateIpcArgs('oracle:explainPlan', [
      { sessionId: 's-1', statement: 'x'.repeat(20 * 1024 * 1024 + 1) },
    ]),
  error => error instanceof IpcSchemaError && /byte\(s\)/.test(error.message),
);

/* Limites de texto e de array. */
assert.throws(
  () => validateIpcArgs('files:statSql', [{ path: 'x'.repeat(32 * 1024 + 1) }]),
  error => error instanceof IpcSchemaError && /byte\(s\)/.test(error.message),
);
assert.doesNotThrow(() => validateIpcArgs('files:watchSql', [{ path: '/tmp/a.sql' }]));
assert.doesNotThrow(() => validateIpcArgs('files:watchSql', [{ path: null }]));
assert.throws(
  () => validateIpcArgs('files:watchSql', [{ path: '   ' }]),
  error => error instanceof IpcSchemaError && /texto vazio/.test(error.message),
);
assert.throws(
  () => validateIpcArgs('debug:variables', [
    { debugId: 'd-1', names: Array.from({ length: 100_001 }, () => 'x') },
  ]),
  error => error instanceof IpcSchemaError && /array excede/.test(error.message),
);

/* Union do Explorer: aceita string ou objeto, rejeita número. */
assert.doesNotThrow(() => validateIpcArgs('oracle:objects', ['s-1', 'TABLE']));
assert.doesNotThrow(() => validateIpcArgs('oracle:objects', ['s-1', { type: 'TABLE', limit: 10 }]));
assert.throws(
  () => validateIpcArgs('oracle:objects', ['s-1', 7]),
  error => error instanceof IpcSchemaError && /nenhuma forma aceita/.test(error.message),
);

/* POST de célula: valor textual, null e { fileToken } são formas válidas. */
const postBase = {
  sessionId: 's-1',
  editId: 'e-1',
  rowId: 'row-1',
  column: 'NAME',
};
assert.doesNotThrow(() => validateIpcArgs('results:postCell', [{ ...postBase, value: 'abc' }]));
assert.doesNotThrow(() => validateIpcArgs('results:postCell', [{ ...postBase, value: null }]));
assert.doesNotThrow(() =>
  validateIpcArgs('results:postCell', [{ ...postBase, value: { fileToken: 'blob-1' } }]),
);
assert.throws(
  () => validateIpcArgs('results:postCell', [{ ...postBase, value: 10 }]),
  error => error instanceof IpcSchemaError,
);

/* Mensagem de erro não ecoa o conteúdo (senha/valores). */
try {
  validateIpcArgs('oracle:connect', [
    { user: 'scott', password: 123456, connectString: 'db' },
  ]);
  assert.fail('payload inválido passou');
} catch (error) {
  assert(error instanceof IpcSchemaError);
  assert(!error.message.includes('123456'), 'mensagem vazou o valor recebido');
}

/* Payload real do debug continua válido (regressão de forma do PRD-004). */
assert.doesNotThrow(() =>
  validateIpcArgs('debug:start', [
    {
      tabId: 't-1',
      connectionId: 'c-1',
      owner: 'SCOTT',
      name: 'PKG',
      type: 'PACKAGE',
      subprogram: 'RUN',
      returnType: null,
      values: [{ name: 'P_IN', dataType: 'NUMBER', mode: 'IN', value: '1' }],
      breakpoints: [{ owner: 'SCOTT', name: 'PKG', namespace: 1, line: 10 }],
      oerBreakpoints: [1, 2],
      targetSql: 'begin pkg.run(:p_in); end;',
      targetBinds: { p_in: '1' },
    },
  ]),
);

console.log(`ipc-schema: ok (${schemas.length} canais)`);
