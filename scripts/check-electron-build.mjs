/* Garante o layout esperado pela entrada Electron.
 *
 * O preload não pode importar `src/`: isso inferiria rootDir na raiz e emitiria
 * `dist-electron/electron/main.js`, enquanto `package.json`/smoke usam
 * `dist-electron/main.js`. O erro é silencioso (o build "passa"), então o check
 * roda depois do tsc e falha o build. */
import fs from 'node:fs';

const out = new URL('../dist-electron/', import.meta.url);
const required = ['main.js', 'preload.js'];
const missing = required.filter(file => !fs.existsSync(new URL(file, out)));
if (missing.length) {
  console.error(`[build] saída Electron incompleta: ${missing.join(', ')}`);
  process.exit(1);
}
if (fs.existsSync(new URL('electron/main.js', out))) {
  console.error('[build] layout inesperado: dist-electron/electron/main.js');
  process.exit(1);
}
