#!/usr/bin/env node
/* Guard estrutural do G1: o App.tsx deve ser orquestração, não depósito de
 * tipos, helpers e componentes de domínio. O teste falha se um bloco voltar
 * a ser definido no App ou se um módulo extraído desaparecer. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const appPath = path.join(root, 'src', 'App.tsx');
const app = fs.readFileSync(appPath, 'utf8');
const lineCount = app.split('\n').length;

/* Orçamento do G1 fase 1 (componentes/tipos/helpers fora do App). As fases 2
 * e 3 baixam o teto ao extrair hooks e seções de render. */
const MAX_APP_LINES = 8500;
assert.ok(
  lineCount <= MAX_APP_LINES,
  `src/App.tsx tem ${lineCount} linhas (teto ${MAX_APP_LINES}); extraia o domínio para módulos.`,
);

const forbidden = [
  ['ResultGrid', /export function ResultGrid\s*\(/],
  ['SessionTabBar', /const SessionTabBar = React\.memo/],
  ['SourceView', /export function SourceView\s*\(/],
  ['ProgramWindow', /function ProgramWindow\s*\(/],
  ['ObjectDetailView', /export function ObjectDetailView\s*\(/],
  ['TopbarActions', /function TopbarActions\s*\(/],
  ['SessionTabMount', /function SessionTabMount\s*\(/],
];
for (const [name, pattern] of forbidden) {
  assert.ok(
    !pattern.test(app),
    `src/App.tsx ainda define ${name}; mova para o módulo de domínio.`,
  );
}

const modules = {
  'src/app/types.ts': ['export type SessionTab', 'export type ObjectPanel'],
  'src/app/helpers.ts': ['export function formatWhen'],
  'src/app/objectMeta.ts': ['export function objectKindOf'],
  'src/app/pure.ts': ['export function sameStringLists'],
  'src/results/gridModel.ts': ['export function numericColumns'],
  'src/results/ResultGrid.tsx': ['export function ResultGrid'],
  'src/sessions/SessionTabBar.tsx': ['export const SessionTabBar'],
  'src/editor/SourceView.tsx': ['export function SourceView'],
  'src/editor/ProgramWindow.tsx': ['export function ProgramWindow'],
  'src/results/ObjectDetailView.tsx': ['export function ObjectDetailView'],
  'src/app/AppChrome.tsx': ['export function TopbarActions'],
  'src/app/AppMounts.tsx': ['export function SessionTabMount'],
};
for (const [relative, markers] of Object.entries(modules)) {
  const full = path.join(root, relative);
  assert.ok(fs.existsSync(full), `módulo ausente: ${relative}`);
  const text = fs.readFileSync(full, 'utf8');
  for (const marker of markers) {
    assert.ok(text.includes(marker), `${relative} não contém "${marker}"`);
  }
}

console.log(`app-structure: ok (App.tsx com ${lineCount} linhas)`);
