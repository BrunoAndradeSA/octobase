/* SQL Window — extraído do App (plano estado-por-aba, Task 6). React.memo com
   props estreitas; o wiring do Monaco (refs de providers/loaders/editor) vem
   num objeto estável (sqlWiring do App) e os handlers instáveis do App chegam
   como refs/trampolines. O onMount registra os providers do Code Assistant
   (mesmo comportamento de antes) e usa monacoRuntime compartilhado. */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { type OnMount } from '@monaco-editor/react';
import { MonacoEditor } from './MonacoEditor';
import { EditorSkeleton } from '../ui/Skeletons';
import { monacoRuntime } from '../editor/monacoRuntime';
import { renderProbe } from '../debug/renderMetrics';
import { useActiveTabField, useTabsSelector } from '../state/useTabs';
import { connectionColorVar } from '../connections/colors';
import { beautify } from '../services/beautifier';
import {
  EDITOR_OPTIONS,
  OCTOBASE_BEFORE_MOUNT,
  PLSQL_LANG,
  installEditorLayout,
} from '../theme/monaco';
import { installKeywordCase } from '../editor/keywordCase';
import { installObjectCompletion } from '../editor/objectCompletion';
import { installColumnCompletion, type CompletionColumnsLoader } from '../editor/columnCompletion';
import { installPackageCompletion, type CompletionPackageMembersLoader } from '../editor/packageCompletion';
import {
  installObjectLinkDecorations,
  installObjectNavigation,
  installObjectOpener,
  type NavigationObject,
} from '../editor/objectNavigation';
import {
  IconAlert,
  IconDiagram,
  IconDownload,
  IconFolder,
  IconHistory,
  IconIndent,
  IconLayers,
  IconPrompt,
  IconStop,
  IconTerminal,
  IconUsers,
} from '../ui/icons';
import { ActionButton } from '../ui/ActionButton';
import { isSqlDocumentDirty } from './sqlDocument';
import { installMonacoKeymap } from './monacoKeymap';
import type { CommandId } from '../services/keymap';
import type { PrivilegeKey } from '../connections/types';
import type { ObjectTarget } from '../editor/objectNavigation';
import type { InvalidDialogState } from '../app/types';


/** Wiring estável do Monaco da SQL Window (refs do App; identidade fixa). */
type SqlWiring = {
  runRef: { current: () => void | Promise<void> };
  explainRef: { current: () => void | Promise<void> };
  sqlEditorRef: { current: Parameters<OnMount>[0] | null };
  sqlMonacoRef: { current: Parameters<OnMount>[1] | null };
  sqlLayoutCleanupRef: { current: (() => void) | null };
  keywordCaseRef: { current: { dispose(): void } | null };
  objectCompletionRef: { current: { dispose(): void } | null };
  columnCompletionRef: { current: { dispose(): void } | null };
  packageCompletionRef: { current: { dispose(): void } | null };
  objectNavRef: { current: { dispose(): void } | null };
  objectDecorRef: { current: { dispose(): void } | null };
  completionLoaderRef: { current: () => Promise<NavigationObject[]> };
  columnLoaderRef: { current: CompletionColumnsLoader };
  packageLoaderRef: { current: CompletionPackageMembersLoader };
};

type Props = {
  clientBlocked: boolean;
  monacoTheme: string;
  draftSql: string;
  commitSqlThrottled: (value: string) => void;
  setSql: (value: string) => void;
  setSessionsDialog: (value: {
    sessionId: string;
    connectionName: string;
    privilege: PrivilegeKey;
  } | null) => void;
  setInvalidDialog: (value: InvalidDialogState | null) => void;
  openDiagramTab: () => void;
  openCommandWindow: () => void;
  editExplorerObject: (o: ObjectTarget, opts?: { debug?: boolean }) => Promise<void>;
  onBreak: () => void;
  onOpenSql: () => void;
  onSaveSql: (asNew?: boolean) => void;
  onRecall: () => void;
  keymap: Record<CommandId, string[]>;
  wiring: SqlWiring;
};

function SqlWorkspaceInner({
  clientBlocked,
  monacoTheme,
  draftSql,
  commitSqlThrottled,
  setSql,
  setSessionsDialog,
  setInvalidDialog,
  openDiagramTab,
  openCommandWindow,
  editExplorerObject,
  onBreak,
  onOpenSql,
  onSaveSql,
  onRecall,
  keymap,
  wiring,
}: Props) {
  renderProbe.bump('SqlWorkspace');
  const actionsRef = useRef({ open: onOpenSql, save: onSaveSql, recall: onRecall });
  actionsRef.current = { open: onOpenSql, save: onSaveSql, recall: onRecall };
  const [editorReady, setEditorReady] = useState(0);
  const keymapCleanupRef = useRef<(() => void) | null>(null);
  /* Dados da aba ativa por seletor: patchTab alheio não re-renderiza o painel. */
  const tabId = useTabsSelector(s => s.activeTabId);
  const connectionId = useActiveTabField(t => t?.connectionId ?? '');
  const connectionName = useActiveTabField(t => t?.connectionName ?? null);
  const sessionUser = useActiveTabField(t => t?.session.user ?? '');
  const privilege = useActiveTabField(t => t?.privilege ?? null);
  const serverKilled = useActiveTabField(t => Boolean(t?.serverKilled));
  const colorKey = useActiveTabField(t => t?.color);
  const sessionColor = colorKey ? connectionColorVar(colorKey) : 'var(--accent)';
  const tabSql = useActiveTabField(t => t?.sql);
  const sql = tabSql ?? draftSql;
  const sqlLines = useMemo(() => sql.split('\n').length, [sql]);
  const busyRun = useActiveTabField(t => t?.busy === 'run');
  const sqlFile = useActiveTabField(t => t?.sqlFile ?? null);
  const sqlDirty = useActiveTabField(t => (t ? isSqlDocumentDirty(t.sql, t.sqlFile) : false));
  const chordFor = (id: CommandId) => keymap[id]?.[0] ?? '';
  const handleEditorChange = useCallback(
    (value: string | undefined) => commitSqlThrottled(value ?? ''),
    [commitSqlThrottled],
  );
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  const {
    runRef,
    explainRef,
    sqlEditorRef,
    sqlMonacoRef,
    sqlLayoutCleanupRef,
    keywordCaseRef,
    objectCompletionRef,
    columnCompletionRef,
    packageCompletionRef,
    objectNavRef,
    objectDecorRef,
    completionLoaderRef,
    columnLoaderRef,
    packageLoaderRef,
  } = wiring;
  /* Última versão por render: o onMount (dispara uma vez) chama por referência,
     sem closure velha — melhora o comportamento antigo, que capturava a 1ª. */
  const editRef = useRef(editExplorerObject);
  useEffect(() => {
    editRef.current = editExplorerObject;
  });
  /* Reinstala as actions quando o keymap muda (o Monaco consome a tecla antes
     do window; sem isso, um atalho customizado não valeria dentro do editor). */
  useEffect(() => {
    if (!editorReady) return;
    const editor = sqlEditorRef.current;
    const monaco = sqlMonacoRef.current;
    if (!editor || !monaco) return;
    keymapCleanupRef.current?.();
    keymapCleanupRef.current = installMonacoKeymap(monaco, editor, keymap, {
      'app.run': () => void runRef.current(),
      'app.explain': () => void explainRef.current(),
      'app.save': () => actionsRef.current.save(false),
      'app.saveAs': () => actionsRef.current.save(true),
      'app.open': () => actionsRef.current.open(),
      'app.recall': () => actionsRef.current.recall(),
    });
    return () => {
      keymapCleanupRef.current?.();
      keymapCleanupRef.current = null;
    };
  }, [editorReady, keymap, runRef, explainRef, sqlEditorRef, sqlMonacoRef]);

  return (
      <section
        className={`panel panel--strong${tabId ? ' panel--session' : ''}`}
        style={{ '--i': 0, '--session-color': sessionColor } as CSSProperties}
      >
        <header className="panel__head">
          <div className="panel__titles">
            <IconTerminal />
            <span className="panel__title">SQL Window</span>
            {connectionName && <span className="sessionlabel">{connectionName}</span>}
            <span className="panel__meta">
              {sqlFile ? `${sqlFile.name}${sqlDirty ? ' *' : ''} · ` : ''}
              {sqlLines} ln · {sql.length} car
            </span>
          </div>
          <div className="toolbar" role="toolbar" aria-label="Ações da SQL Window">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void runRef.current()}
              disabled={busyRun || serverKilled}
              title={
                serverKilled
                  ? 'Sessão encerrada pelo servidor — abra uma nova aba'
                  : 'Executar a seleção ou o statement sob o cursor — sem statement, o buffer inteiro'
              }
            >
              <IconPrompt />
              Executar
              {chordFor('app.run') && <span className="kbd">{chordFor('app.run')}</span>}
            </button>
            {busyRun && (
              <ActionButton
                tone="danger"
                iconOnly
                label="Parar"
                icon={<IconStop />}
                shortcut={chordFor('app.break') || null}
                title={`Cancelar a execução sem fechar a sessão${
                  chordFor('app.break') ? ` (${chordFor('app.break')})` : ''
                }`}
                onClick={onBreak}
              />
            )}
            <ActionButton
              iconOnly
              label="Explicar plano"
              icon={<IconLayers />}
              shortcut={chordFor('app.explain') || null}
              disabled={!tabId || busyRun || programActive || diagramActive || serverKilled || clientBlocked}
              title={`Explicar o plano da seleção ou do statement sob o cursor — árvore visual + plano em texto${
                chordFor('app.explain') ? ` (${chordFor('app.explain')})` : ''
              }`}
              onClick={() => void explainRef.current()}
            />
            <ActionButton
              iconOnly
              label="Abrir arquivo .sql"
              icon={<IconFolder />}
              shortcut={chordFor('app.open') || null}
              onClick={onOpenSql}
            />
            <ActionButton
              iconOnly
              label={sqlDirty ? 'Salvar arquivo .sql — alterações pendentes' : 'Salvar arquivo .sql'}
              icon={<IconDownload />}
              shortcut={chordFor('app.save') || null}
              badge={sqlDirty ? '*' : undefined}
              title={`Salvar arquivo .sql${sqlDirty ? ' — alterações pendentes' : ''}${
                chordFor('app.save') ? ` (${chordFor('app.save')})` : ''
              }${chordFor('app.saveAs') ? `; ${chordFor('app.saveAs')} salva como` : ''}`}
              onClick={() => onSaveSql(false)}
            />
            <ActionButton
              iconOnly
              label="Recall"
              icon={<IconHistory />}
              shortcut={chordFor('app.recall') || null}
              title={`Recall — statements executados${
                chordFor('app.recall') ? ` (${chordFor('app.recall')})` : ''
              }`}
              onClick={onRecall}
            />
            <ActionButton
              iconOnly
              label="Normalizar formatação"
              icon={<IconIndent />}
              onClick={() => {
                const beautifyEditor = sqlEditorRef.current;
                const beautifyModel = beautifyEditor?.getModel();
                if (!beautifyEditor || !beautifyModel) return;
                const next = beautify(beautifyModel.getValue());
                if (next === beautifyModel.getValue()) return;
                beautifyEditor.executeEdits('octobase-beautify', [
                  { range: beautifyModel.getFullModelRange(), text: next },
                ]);
                beautifyEditor.pushUndoStop();
                setSql(next);
              }}
            />
            <ActionButton
              iconOnly
              label="Modelo (DER)"
              icon={<IconDiagram />}
              disabled={
                !tabId ||
                programActive ||
                diagramActive ||
                serverKilled ||
                clientBlocked
              }
              title={
                !tabId
                  ? 'Modelo (DER) indisponível — conecte uma sessão'
                  : programActive
                    ? 'Modelo (DER) indisponível na Program Window'
                    : diagramActive
                      ? 'Modelo (DER) já está aberto nesta aba'
                      : serverKilled
                        ? 'Sessão encerrada pelo servidor — abra uma nova aba'
                        : clientBlocked
                          ? 'Modelo (DER) indisponível — Oracle Instant Client sem diagnóstico ok'
                          : `Abrir o Modelo de ${sessionUser} — Diagrama Entidade-Relacionamento, somente tabelas do usuário`
              }
              onClick={openDiagramTab}
            />
            <ActionButton
              iconOnly
              label="Command Window"
              icon={<IconTerminal />}
              shortcut={chordFor('app.newCommandWindow') || null}
              disabled={!tabId || programActive || diagramActive || serverKilled || clientBlocked}
              title={`Nova Command Window — console SQL*Plus-like com sessão própria${
                chordFor('app.newCommandWindow') ? ` (${chordFor('app.newCommandWindow')})` : ''
              }`}
              onClick={openCommandWindow}
            />
            {
              (privilege === 'sysdba' || privilege === 'sysoper') && (
                <ActionButton
                  iconOnly
                  label="Conexões ativas"
                  icon={<IconUsers />}
                  disabled={serverKilled}
                  title={
                    serverKilled
                      ? 'Sessão encerrada pelo servidor — abra uma nova aba'
                      : privilege === 'sysoper'
                        ? 'Conexões ativas (SYSOPER requer SELECT em V$SESSION e ALTER SYSTEM)'
                        : 'Conexões ativas (SYSDBA)'
                  }
                  onClick={() =>
                    setSessionsDialog({
                      sessionId: tabId!,
                      connectionName: connectionName ?? '',
                      privilege: privilege!,
                    })
                  }
                />
              )
            }
            <ActionButton
              iconOnly
              label="Objetos inválidos"
              icon={<IconAlert />}
              disabled={!tabId || serverKilled}
              title={
                serverKilled
                  ? 'Sessão encerrada pelo servidor — abra uma nova aba'
                  : `Objetos inválidos do schema ${sessionUser || 'do usuário'} — listar e compilar`
              }
              onClick={() =>
                setInvalidDialog({
                  sessionId: tabId!,
                  connectionId,
                  connectionName: connectionName ?? '',
                  schema: sessionUser,
                  privilege,
                })
              }
            />
          </div>
        </header>
        {serverKilled && (
          <div className="session-killed" role="alert">
            <IconAlert size={14} />
            <span>
              Conexão encerrada pelo servidor. Feche esta aba e abra uma nova sessão.
            </span>
          </div>
        )}
        <div className="panel__body panel__body--editor">
          <MonacoEditor
            height="100%"
            language={PLSQL_LANG}
            theme={monacoTheme}
            path={tabId ? `session-${tabId}.sql` : 'scratch.sql'}
            defaultValue={sql}
            keepCurrentModel
            onChange={handleEditorChange}
            beforeMount={OCTOBASE_BEFORE_MOUNT}
            onMount={(editor, monaco) => {
              /* Remontagem do editor (tema/skeleton) rearmaria outro listener/provider. */
              monacoRuntime.current = monaco;
              sqlMonacoRef.current = monaco;
              sqlLayoutCleanupRef.current?.();
              sqlLayoutCleanupRef.current = installEditorLayout(editor);
              keywordCaseRef.current?.dispose();
              keywordCaseRef.current = installKeywordCase(monaco, editor);
              objectCompletionRef.current?.dispose();
              objectCompletionRef.current = installObjectCompletion(
                monaco,
                () => completionLoaderRef.current(),
                model => model === sqlEditorRef.current?.getModel(),
                { lowercaseObjects: true, aliasTableRefs: true },
              );
              columnCompletionRef.current?.dispose();
              columnCompletionRef.current = installColumnCompletion(
                monaco,
                (owner, table) => columnLoaderRef.current(owner, table),
                model => model === sqlEditorRef.current?.getModel(),
                { lowercaseIdentifiers: true },
              );
              packageCompletionRef.current?.dispose();
              packageCompletionRef.current = installPackageCompletion(
                monaco,
                (owner, name) => packageLoaderRef.current(owner, name),
                model => model === sqlEditorRef.current?.getModel(),
                { lowercaseIdentifiers: true },
              );
              objectNavRef.current?.dispose();
              objectNavRef.current = installObjectNavigation(
                monaco,
                {
                  load: () => completionLoaderRef.current(),
                  isModelActive: model => model === sqlEditorRef.current?.getModel(),
                },
              );
              installObjectOpener(monaco, target => { void editRef.current(target); });
              /* Sinalização persistente: mesma lista do provider, zero consultas novas. */
              objectDecorRef.current?.dispose();
              objectDecorRef.current = installObjectLinkDecorations(monaco, {
                editor,
                load: () => completionLoaderRef.current(),
              });
              /* R1: com o foco dentro do Monaco, o keydown global não chega
                 ao window — o efeito abaixo instala as actions do keymap central
                 (run/save/open/recall) no editor. */
              sqlEditorRef.current = editor;
              setEditorReady(n => n + 1);
            }}
            options={EDITOR_OPTIONS}
            loading={<EditorSkeleton />}
          />
          {busyRun && <span className="busyline" />}
        </div>
      </section>
  );
}

export const SqlWorkspace = memo(SqlWorkspaceInner);
