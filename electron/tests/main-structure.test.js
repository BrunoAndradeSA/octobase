#!/usr/bin/env node
/* Guard estrutural do G1-main: `electron/main.ts` deve ficar só com o wiring do
 * app (single instance, whenReady, shutdown e imports de efeito). Domínios,
 * handlers IPC e helpers de shell vivem em módulos próprios. O teste falha se
 * um bloco voltar para o main ou se um módulo extraído desaparecer. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const mainPath = path.join(root, 'electron', 'main.ts');
const main = fs.readFileSync(mainPath, 'utf8');
const lineCount = main.split('\n').length;

/* Teto do G1-main: o main era um depósito de 6.119 linhas com 78 canais IPC.
 * O wiring do processo permanece aqui de propósito; o teto trava regressões. */
const MAX_MAIN_LINES = 260;
assert.ok(
  lineCount <= MAX_MAIN_LINES,
  `electron/main.ts tem ${lineCount} linhas (teto ${MAX_MAIN_LINES}); extraia o domínio para módulos.`,
);

const forbidden = [
  ['registro de IPC', /\bhandleIpc\s*\(/],
  ['runExecuteScript', /function runExecuteScript\s*\(/],
  ['createWindow', /function createWindow\s*\(/],
  ['dialogWindow', /function dialogWindow\s*\(/],
  ['watcher de SQL', /new SqlFileWatcher\s*\(/],
  ['handler oracle:tableDetails', /oracle:tableDetails/],
  ['handler oracle:compile', /oracle:compile/],
  ['handler connections:open', /connections:open/],
];
for (const [name, pattern] of forbidden) {
  assert.ok(
    !pattern.test(main),
    `electron/main.ts ainda define/tem ${name}; mova para o módulo de domínio.`,
  );
}

const modules = {
  'electron/appState.ts': ['export function getMainWindow', 'export function isQuitting'],
  'electron/appShell.ts': ['export function createWindow', 'export function startupFailurePage'],
  'electron/ipcRegistry.ts': ['export function handleIpc'],
  'electron/ipcUi.ts': ['export function dialogWindow'],
  'electron/oracleSessions.ts': ['export const sessions', 'export function withSessionOp'],
  'electron/sessionLifecycle.ts': ['export async function closeSession'],
  'electron/sessionIdentity.ts': ['export async function readOracleSessionIdentity'],
  'electron/connectionRuntime.ts': ['export function assertOracleClientReady'],
  'electron/explorerService.ts': ['export function readExplorerCounts'],
  'electron/objectCatalog.ts': ['export async function loadTableMeta'],
  'electron/rowSanitize.ts': ['export function sanitizeResultRows'],
  'electron/numberFetchers.ts': ['export function allNumberTextFetcher'],
  'electron/sqlText.ts': ['export function maskQQuotes', 'export function cleanStatement'],
  'electron/targetDraft.ts': ['export function targetInputFromDraft'],
  'electron/debug/debugMain.ts': ['export const debugRegistry', "handleIpc('debug:start'"],
  'electron/executionIpc.ts': ['async function runExecuteScript', "handleIpc('oracle:executeScript'"],
  'electron/explainPlan.ts': ['export async function explainPlan', "handleIpc('oracle:explainPlan'"],
  'electron/editIpc.ts': ["handleIpc('results:postCell'", "handleIpc('results:lobSave'"],
  'electron/oracleMetadataIpc.ts': ["handleIpc('oracle:objectDetails'", "oracle:viewJoinGraph"],
  'electron/sessionOpsIpc.ts': ["handleIpc('oracle:commit'", "handleIpc(\n  'sessions:kill'"],
  'electron/invalidObjectsIpc.ts': [
    "handleIpc('invalid-objects:list'",
    "handleIpc('invalid-objects:compileAll'",
    "handleIpc(\n  'invalid-objects:compile'",
  ],
  'electron/explorerIpc.ts': ["handleIpc(\n  'oracle:objects'", "oracle:objectsBatch"],
  'electron/codeAssistantIpc.ts': ['export async function resolveEditTarget'],
  'electron/compileText.ts': ['export const COMPILABLE_SOURCE_TYPES', 'export function normalizeCompileType', 'export function startsWithCreate'],
  'electron/dropDdl.ts': ['export const DROP_DDL_TYPES', 'export function buildDropDdl'],
  'electron/sessionErrors.ts': ['export function sessionKillError'],
  'electron/sessionText.ts': ['export function truncateOracleText', 'export function connectionFingerprint'],
  'electron/cursorRequest.ts': ['export function cursorRequest', 'export function cursorFailure'],
  'electron/compileIpc.ts': ["handleIpc('oracle:compile'", "handleIpc('oracle:objectDrop'"],
  'electron/transientSession.ts': ['export async function openTransientSession'],
  'electron/jobActionsIpc.ts': ["handleIpc('oracle:jobAction'", 'openTransientSession'],
  'electron/sqlFilesIpc.ts': ["handleIpc('files:watchSql'", 'export function closeAllSqlWatchers'],
  'electron/connectionsIpc.ts': ["handleIpc('connections:open'", "handleIpc('connections:tnsAliases'"],
};
for (const [relative, markers] of Object.entries(modules)) {
  const full = path.join(root, relative);
  assert.ok(fs.existsSync(full), `módulo ausente: ${relative}`);
  const text = fs.readFileSync(full, 'utf8');
  for (const marker of markers) {
    assert.ok(text.includes(marker), `${relative} não contém "${marker}"`);
  }
}

/* Ações de job nunca rodam na sessão/transação da aba. */
const jobActionsSource = fs.readFileSync(path.join(root, 'electron', 'jobActionsIpc.ts'), 'utf8');
assert.ok(
  !/\bwithSessionOp\s*\(|\bsessionOf\s*\(/.test(jobActionsSource),
  'jobActionsIpc não pode usar a sessão/transação da aba',
);

/* Compilação de objetos inválidos roda em sessão transitória própria, nunca na
   fila/transação da sessão da aba (DDL faz commit implícito). */
const invalidIpcSource = fs.readFileSync(
  path.join(root, 'electron', 'invalidObjectsIpc.ts'),
  'utf8',
);
assert.ok(
  invalidIpcSource.includes('openTransientSession('),
  'invalidObjectsIpc precisa abrir sessão transitória para compilar',
);
assert.ok(
  !/\bwithSessionOp\s*\(/.test(invalidIpcSource),
  'invalidObjectsIpc não pode rodar DDL na fila da sessão da aba',
);

console.log(`main-structure: ok (main.ts com ${lineCount} linhas)`);
