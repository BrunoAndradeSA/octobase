#!/usr/bin/env node
/* Guard do M1: o runtime grande do Monaco (edcore.main ~3,3 MB) não pode ser
 * importado estaticamente no boot; os editores passam por MonacoEditor, que
 * carrega o chunk sob demanda via monacoLoader. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = rel => fs.existsSync(path.join(root, rel));

/* Tokenizers SQL/XML/HTML e o wrapper @monaco-editor/react são pequenos e
 * usados no boot; não podem cair no mesmo chunk do runtime pesado. */
const vite = read('vite.config.ts');
assert.ok(/basic-languages\/sql/.test(vite), 'vite.config deve separar o tokenizer SQL do chunk monaco');
assert.ok(/basic-languages/.test(vite), 'vite.config deve separar basic-languages do chunk monaco');
assert.ok(
  !/node_modules\/@monaco-editor/.test(vite),
  'vite.config não deve agrupar @monaco-editor no chunk monaco',
);
assert.ok(/preload-helper/.test(vite), 'vite.config deve isolar o __vitePreload do chunk monaco');

const main = read('src/main.tsx');
assert.ok(
  !/from\s+['"]monaco-editor\/esm\/vs\/editor/.test(main),
  'src/main.tsx não pode importar estaticamente o runtime do Monaco',
);
assert.ok(
  !/loader\.config\s*\(/.test(main),
  'src/main.tsx não deve configurar o loader diretamente',
);

assert.ok(exists('src/editor/monacoLoader.ts'), 'monacoLoader.ts ausente');
const loader = read('src/editor/monacoLoader.ts');
assert.ok(
  /import\(\s*['"]monaco-editor\/esm\/vs\/editor\/edcore\.main\.js['"]\s*\)/.test(loader),
  'monacoLoader deve importar edcore.main.js dinamicamente',
);
assert.ok(/loader\.config\s*\(\s*\{\s*monaco\s*\}\s*\)/.test(loader), 'monacoLoader deve configurar loader.config({ monaco })');
assert.ok(
  /import\(\s*['"]monaco-editor\/esm\/vs\/basic-languages\/xml\/xml\.js['"]\s*\)/.test(loader) &&
    /import\(\s*['"]monaco-editor\/esm\/vs\/basic-languages\/html\/html\.js['"]\s*\)/.test(loader),
  'monacoLoader deve carregar os tokenizers xml/html sob demanda',
);
const theme = read('src/theme/monaco.ts');
assert.ok(
  !/^import\s+.*basic-languages\/(xml|html)/m.test(theme),
  'theme/monaco não pode importar xml/html estaticamente',
);

assert.ok(exists('src/editor/MonacoEditor.tsx'), 'MonacoEditor.tsx ausente');
const wrapper = read('src/editor/MonacoEditor.tsx');
assert.ok(/ensureMonaco/.test(wrapper), 'MonacoEditor deve usar ensureMonaco');
assert.ok(/<Editor\b/.test(wrapper), 'MonacoEditor deve renderizar <Editor> depois de pronto');

const editors = [
  'src/editor/SqlWorkspace.tsx',
  'src/editor/ProgramWindow.tsx',
  'src/editor/SourceView.tsx',
  'src/results/LobViewerDialog.tsx',
  'src/debug/DebugExternalView.tsx',
];
for (const rel of editors) {
  const text = read(rel);
  assert.ok(!/import\s+Editor\b/.test(text), `${rel} ainda importa Editor diretamente`);
  assert.ok(!/<Editor\b/.test(text), `${rel} ainda renderiza <Editor> diretamente`);
  assert.ok(/MonacoEditor/.test(text), `${rel} deve usar MonacoEditor`);
}

console.log('monaco-lazy: ok');
