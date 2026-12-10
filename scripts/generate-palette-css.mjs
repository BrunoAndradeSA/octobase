/* Gera src/styles/palette-variants.css a partir de src/theme/vscodePalettes.ts.
   Uso: npm run palettes:generate (roda no predev/prebuild). */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { renderAllVariantCss } = require('../.tmp/palettes/theme/vscodePalettes.js');

const out = path.resolve('src/styles/palette-variants.css');
const css = renderAllVariantCss();
const temp = `${out}.tmp`;
fs.writeFileSync(temp, css, 'utf8');
fs.renameSync(temp, out);
console.log(`palette-variants.css: ${css.split('[data-theme=').length - 1} variantes`);
