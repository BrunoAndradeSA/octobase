/** Testes da migração do diretório userData (electron/userDataMigration.ts).
 *  Rodar via: npm run test:user-data-migration */
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { migrateUserDataDir } = require('../../.tmp/userdata/userDataMigration.js');

const fsLike = {
  exists: candidate => fs.existsSync(candidate),
  rename: (from, to) => fs.renameSync(from, to),
};

function makeAppData() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'octobase-userdata-'));
}

const cases = [
  ['renomeia query-craft para octobase preservando o conteúdo', () => {
    const root = makeAppData();
    try {
      const legacy = path.join(root, 'query-craft');
      fs.mkdirSync(legacy);
      fs.writeFileSync(path.join(legacy, 'connections.json'), '{"x":1}');
      const result = migrateUserDataDir(root, fsLike);
      assert.strictEqual(result.target, path.join(root, 'octobase'));
      assert.strictEqual(result.migratedFrom, legacy);
      assert.strictEqual(fs.readFileSync(path.join(root, 'octobase', 'connections.json'), 'utf8'), '{"x":1}');
      assert.strictEqual(fs.existsSync(legacy), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }],

  ['renomeia QueryCraft (productName antigo) para octobase', () => {
    const root = makeAppData();
    try {
      const legacy = path.join(root, 'QueryCraft');
      fs.mkdirSync(legacy);
      fs.writeFileSync(path.join(legacy, 'marker'), 'ok');
      const result = migrateUserDataDir(root, fsLike);
      assert.strictEqual(result.migratedFrom, legacy);
      assert.strictEqual(fs.readFileSync(path.join(root, 'octobase', 'marker'), 'utf8'), 'ok');
      assert.strictEqual(fs.existsSync(legacy), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }],

  ['nunca sobrescreve um octobase existente', () => {
    const root = makeAppData();
    try {
      fs.mkdirSync(path.join(root, 'octobase'));
      fs.writeFileSync(path.join(root, 'octobase', 'marker'), 'novo');
      const legacy = path.join(root, 'query-craft');
      fs.mkdirSync(legacy);
      fs.writeFileSync(path.join(legacy, 'marker'), 'antigo');
      const result = migrateUserDataDir(root, fsLike);
      assert.strictEqual(result.migratedFrom, null);
      assert.strictEqual(fs.readFileSync(path.join(root, 'octobase', 'marker'), 'utf8'), 'novo');
      assert.strictEqual(fs.readFileSync(path.join(legacy, 'marker'), 'utf8'), 'antigo');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }],

  ['sem diretório antigo não cria nada', () => {
    const root = makeAppData();
    try {
      const result = migrateUserDataDir(root, fsLike);
      assert.strictEqual(result.target, path.join(root, 'octobase'));
      assert.strictEqual(result.migratedFrom, null);
      assert.strictEqual(fs.existsSync(result.target), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }],
];

for (const [name, run] of cases) {
  run();
  console.log(`ok: ${name}`);
}

console.log('user-data-migration: ok');
