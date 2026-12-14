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

/* Orçamento do G1: componentes, tipos, helpers e hooks de domínio fora do App.
 * O render principal permanece no App de propósito (view-model de 87 campos
 * traria perda de tipos); o teto trava regressões. */
const MAX_APP_LINES = 2800;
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
  'src/app/useStatusFeed.ts': ['export function useStatusFeed'],
  'src/editor/useCompletion.ts': ['export function useCompletion'],
  'src/editor/useSqlDocuments.ts': ['export function useSqlDocuments'],
  'src/editor/useProgramController.ts': ['export function useProgramController'],
  'src/sessions/useTabsController.ts': ['export function useTabsController'],
  'src/explorer/explorerController.ts': ['export function createExplorerController'],
  'src/debug/debugController.ts': ['export function createDebugController'],
  'src/connections/useConnectionsController.ts': ['export function useConnectionsController'],
  'src/results/resultsController.ts': ['export function createResultsController'],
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
