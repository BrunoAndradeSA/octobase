/** Testes de `electron/ipcRegistry.ts` — validação de origem do IPC: o main só
 *  aceita `file://` na build (ou a URL do Vite em dev). A função é pura e não
 *  toca `ipcMain`, então roda sem janela Electron.
 *  Rodar via: npm run test:ipc-registry (compila em .tmp/ipcregistry). */
'use strict';
const assert = require('node:assert/strict');

const { isTrustedSenderUrl } = require('../../.tmp/ipcregistry/electron/ipcRegistry.js');

let passed = 0;

{
  const original = process.env.VITE_DEV_SERVER_URL;
  try {
    /* Build de produção: só file:// é confiável. */
    delete process.env.VITE_DEV_SERVER_URL;
    assert.strictEqual(isTrustedSenderUrl('file:///opt/octobase/dist/index.html'), true);
    assert.strictEqual(isTrustedSenderUrl('file://'), true);
    assert.strictEqual(isTrustedSenderUrl('http://evil.example/'), false);
    assert.strictEqual(isTrustedSenderUrl('https://evil.example/'), false);

    /* Dev: só a URL exata do Vite (prefixo) é aceita. */
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
    assert.strictEqual(isTrustedSenderUrl('http://localhost:5173/index.html'), true);
    assert.strictEqual(isTrustedSenderUrl('http://localhost:5173'), false, 'sem a barra final não casa com o prefixo');
    assert.strictEqual(isTrustedSenderUrl('http://localhost:5174/index.html'), false);
    assert.strictEqual(isTrustedSenderUrl('http://evil.example/'), false);
    assert.strictEqual(isTrustedSenderUrl('file:///opt/octobase/dist/index.html'), false);
  } finally {
    if (original === undefined) delete process.env.VITE_DEV_SERVER_URL;
    else process.env.VITE_DEV_SERVER_URL = original;
  }
  passed++;
}

console.log(`ipc-registry: ${passed} passed`);
