/* Contrato do preload verificado no typecheck/build (M18).
 *
 * O preload não pode importar `src/` no build Electron: isso muda o rootDir e
 * faz o tsc emitir `dist-electron/electron/main.js`, quebrando o entrypoint e
 * os caminhos relativos (`../dist`, `preload.js`). Esta checagem roda no
 * `tsconfig.json` (renderer), que inclui `electron/preload.ts`: renomear ou
 * remover um método do preload falha `npm run typecheck`/`npm run build`. */
import { api } from '../../electron/preload';
import type { OctoBaseApi } from './octobaseApi';

const checked: OctoBaseApi = api;
export default checked;
