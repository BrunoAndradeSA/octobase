#!/usr/bin/env node
/*
 * Regressão unitária do OctoBase: roda os testes que não dependem de uma
 * instância Oracle real nem de uma janela Electron/CDP. Os scripts `:live`,
 * `:ui` e os smokes continuam sob demanda (npm run test:view-model:live etc.).
 */
import { spawnSync } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const scripts = [
  'test:ensure-electron',
  'test:exec-wrap',
  'test:brand',
  'test:run-shortcut-guard',
  'test:object-navigation',
  'test:explorer-name-filter',
  'test:explorer-objects',
  'test:explorer-jobs',
  'test:group-expansion',
  'test:sql-split',
  'test:sql-describe',
  'test:sql-tokenizer',
  'test:keymap',
  'test:command-window',
  'test:command-window-ui',
  'test:sql-parameters',
  'test:sql-binds',
  'test:sql-document',
  'test:sql-history',
  'test:sql-watcher',
  'test:ipc-schema',
  'test:result-cursor',
  'test:result-paging',
  'test:number-text',
  'test:grid-cursor',
  'test:grid-selection',
  'test:grid-virtualization',
  'test:object-completion',
  'test:program-doc',
  'test:debug-client',
  'test:params',
  'test:debug-session',
  'test:debug-out-values',
  'test:debug-compile',
  'test:debug-ui',
  'test:debug-lazy-values',
  'test:param-values',
  'test:preferences',
  'test:data-formats',
  'test:formats-page-ui',
  'test:link-shape',
  'test:edit-shape',
  'test:edit-values',
  'test:edit-registry',
  'test:cell-edit',
  'test:calendar',
  'test:fk-meta',
  'test:linked-query',
  'test:lob-content',
  'test:lob-registry',
  'test:lob-io',
  'test:lob-rows',
  'test:result-export',
  'test:pdf-viewer',
  'test:text-format',
  'test:debug-model',
  'test:debug-robustness',
  'test:dbms-output',
  'test:tns',
  'test:oracle-config',
  'test:connections-store',
  'test:connection-privilege',
  'test:session-core',
  'test:session-browser-query',
  'test:tab-order',
  'test:tx-state',
  'test:statement-outcome',
  'test:statement-feedback',
  'test:compile-ddl',
  'test:invalid-objects',
  'test:sql-commit',
  'test:program-source',
  'test:render-metrics',
  'test:tab-store',
  'test:app-structure',
  'test:main-structure',
  'test:main-helpers',
  'test:pure-helpers',
  'test:monaco-keymap',
  'test:object-meta',
  'test:palette-builder',
  'test:package-members',
  'test:row-sanitize',
  'test:grid-model',
  'test:number-fetchers',
  'test:object-catalog',
  'test:ipc-registry',
  'test:sql-perf',
  'test:monaco-lazy',
  'test:e2e-fixtures',
  /* test:oracle-client depende do Instant Client/libaio da máquina; fica
     opt-in (npm run test:oracle-client), como os smokes. */
  'test:connection-target',
  'test:user-data-migration',
  'test:catalog-type',
  'test:schema-diagram',
  'test:diagram-layout',
  'test:diagram-labels',
  'test:diagram-view',
  'test:diagram-render',
  'test:diagram-panels',
  'test:view-join-graph',
  'test:plsql-call-graph',
  'test:call-diagram',
  'test:join-diagram',
  'test:view-model-tabs',
];

const failed = [];
for (const script of scripts) {
  process.stdout.write(`\n▶ ${script}\n`);
  const result = spawnSync(npm, ['run', script], {
    stdio: 'inherit',
    env: process.env,
    /* .cmd no Windows só é executável via shell. */
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) failed.push(script);
}
if (failed.length) {
  console.error(`\n${failed.length} script(s) falharam:\n- ${failed.join('\n- ')}`);
  process.exit(1);
}
console.log(`\n${scripts.length} scripts de teste passaram.`);
