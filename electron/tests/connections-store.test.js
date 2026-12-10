/** Testes do alvo de conexão (electron/connections-store.ts) — PRD-002.
 *  O módulo importa `electron`; o teste substitui o módulo por um stub antes
 *  do require. Rodar via: npm run test:connections-store. */
'use strict';
const assert = require('assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const Module = require('module');
const os = require('node:os');
const path = require('node:path');

const USER_DATA = path.join(os.tmpdir(), 'octobase-connections-store-test');
const APP_DATA = path.join(os.tmpdir(), 'octobase-connections-appdata');

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') {
    return {
      app: {
        getPath: name => (name === 'appData' ? APP_DATA : USER_DATA),
      },
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: () => Buffer.alloc(0),
        decryptString: () => { throw new Error('sem keyring'); },
      },
    };
  }
  return originalLoad.call(this, request, ...rest);
};

const store = require('../../.tmp/connstore/connections-store.js');

const cases = [
  ['TNS target carries tnsAdmin and no configDir', () => {
    const target = store.targetOf({
      connectionType: 'tns',
      tnsAlias: 'ORCL',
      tnsAdmin: '/opt/oracle/network/admin',
    });
    assert.deepStrictEqual(target, {
      connectString: 'ORCL',
      tnsAdmin: '/opt/oracle/network/admin',
    });
    assert.strictEqual(Object.prototype.hasOwnProperty.call(target, 'configDir'), false);
  }],
  ['TNS without tnsAdmin has no directory', () => {
    assert.deepStrictEqual(store.targetOf({ connectionType: 'tns', tnsAlias: 'ORCL' }), {
      connectString: 'ORCL',
    });
  }],
  ['Service Name target is EZCONNECT and ignores tnsAdmin', () => {
    assert.deepStrictEqual(
      store.targetOf({
        connectionType: 'serviceName',
        host: 'db1',
        port: 1521,
        serviceName: 'orcl',
        tnsAdmin: '/should/not/leak',
      }),
      { connectString: 'db1:1521/orcl' },
    );
  }],
  ['legacy host:port:SID becomes a descriptor', () => {
    assert.deepStrictEqual(
      store.targetOf({ connectString: 'db1:1521:OLD' }),
      {
        connectString:
          '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=db1)(PORT=1521))(CONNECT_DATA=(SID=OLD)))',
      },
    );
  }],
  ['full descriptor passes through unchanged', () => {
    const descriptor = '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=x)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=s)))';
    assert.deepStrictEqual(store.targetOf({ connectionType: 'tns', tnsAlias: descriptor }), {
      connectString: descriptor,
    });
  }],
  ['EZ Connect inside TNS type passes through', () => {
    assert.deepStrictEqual(store.targetOf({ connectionType: 'tns', tnsAlias: 'db1:1521/orcl' }), {
      connectString: 'db1:1521/orcl',
    });
  }],
  ['targetInputOf copies the TNS folder', () => {
    const input = store.targetInputOf({
      connectionType: 'tns',
      host: '',
      port: 1521,
      serviceName: '',
      tnsAlias: 'ORCL',
      tnsAdmin: '/tns',
      connectString: 'ORCL',
    });
    assert.strictEqual(input.tnsAdmin, '/tns');
    assert.strictEqual(input.tnsAlias, 'ORCL');
    assert.strictEqual(input.connectionType, 'tns');
  }],
  ['segredo obfuscado novo faz round-trip', () => {
    const sealed = store.sealObfuscated('segredo');
    assert.strictEqual(store.openObfuscated(sealed), 'segredo');
  }],
  ['senha obfuscada do QueryCraft continua legível', () => {
    const legacyPath = path.join(APP_DATA, 'query-craft');
    const key = crypto
      .createHash('sha256')
      .update(`querycraft::v1::${os.hostname()}::${legacyPath}`)
      .digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update('segredo', 'utf8'), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
    assert.strictEqual(store.openObfuscated(payload), 'segredo');
  }],
  ['senha enc ilegível após o rebrand não é anunciada como guardada', () => {
    const pub = store.toPublic({
      id: 'c1',
      passwordScheme: 'enc',
      passwordEnc: 'AAAA',
      passwordObf: null,
      savePassword: true,
    });
    assert.strictEqual(pub.hasPassword, false);
    assert.strictEqual(pub.passwordNeedsReentry, true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(pub, 'passwordEnc'), false);
  }],
  ['senha ofuscada legível continua anunciada como guardada', () => {
    const sealed = store.sealObfuscated('segredo');
    const pub = store.toPublic({
      id: 'c2',
      passwordScheme: 'obf',
      passwordEnc: null,
      passwordObf: sealed,
      savePassword: true,
    });
    assert.strictEqual(pub.hasPassword, true);
    assert.strictEqual(pub.passwordNeedsReentry, false);
  }],
  ['falha de escrita na migração não apaga o cadastro carregado', () => {
    const file = path.join(USER_DATA, 'connections.json');
    fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        lastUsedId: null,
        folders: [],
        connections: [{
          id: 'c1',
          name: 'Legado',
          user: 'scott',
          connectString: 'db1:1521/orcl',
          savePassword: false,
          passwordScheme: null,
          passwordEnc: null,
          passwordObf: null,
          folderId: null,
          order: 0,
        }],
      }),
      'utf8',
    );
    /* Diretório no caminho do .tmp força writeFileSync a falhar (EISDIR),
       simulando disco cheio/EACCES sem depender de permissões do SO. */
    const tmp = `${file}.tmp`;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp);
    try {
      const listed = store.list();
      assert.strictEqual(listed.connections.length, 1, 'cadastro foi perdido na falha de escrita');
      assert.strictEqual(listed.connections[0].name, 'Legado');
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.strictEqual(raw.connections.length, 1, 'arquivo válido foi renomeado/sobrescrito');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(file, { force: true });
      for (const entry of fs.readdirSync(USER_DATA)) {
        if (entry.startsWith('connections.json.bak-')) {
          fs.rmSync(path.join(USER_DATA, entry), { force: true });
        }
      }
    }
  }],
];

let passed = 0;
for (const [name, run] of cases) {
  try {
    run();
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}\n  ${err?.message ?? err}`);
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log(`${passed} passed`);
