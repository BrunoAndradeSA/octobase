/* Remove a saída anterior do Electron antes do tsc.
 *
 * Sem isso, um build antigo pode deixar `dist-electron/electron/main.js`
 * (layout que o preload importando `src/` já produziu) e o entrypoint real
 * `dist-electron/main.js` fica ambíguo. O tsc não limpa a pasta. */
import fs from 'node:fs';

fs.rmSync(new URL('../dist-electron', import.meta.url), {
  recursive: true,
  force: true,
});
