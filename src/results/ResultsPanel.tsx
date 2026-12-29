/* Painel de Saída (Resultados/Fonte/Detalhe) — extraído do App (plano
   estado-por-aba, Task 5). React.memo com props de identidade estável: os
   campos por aba vêm como primitivos/refs que só mudam quando aquele campo
   muda; os componentes pesados (ResultGrid/SourceView/ObjectDetailView)
   chegam como referência (typeof) — mesma identidade sempre. Os handlers
   instáveis do App viram trampolines (resultsActions com ref sincronizado).
   O onPick de statement usa o TabStore direto (patch síncrono). */
import { memo, Suspense, useEffect, useMemo, type CSSProperties, type ComponentType, type ReactNode } from 'react';
import { ActionButton } from '../ui/ActionButton';
import { EmptyState } from '../ui/EmptyState';
import { SkeletonGrid } from '../ui/Skeletons';
import type { CallModelPanelProps } from './CallModelPanel';
import {
  ArtCode,
  ArtConnect,
  ArtGrid,
  IconAlert,
  IconBug,
  IconCheck,
  IconCode,
  IconDiagram,
  IconPencil,
  IconTable,
} from '../ui/icons';
import { tabStore } from '../state/appStore';
import { useActiveTabField, useTabsSelector } from '../state/useTabs';
import { renderProbe } from '../debug/renderMetrics';
import {
  resultSuccessFeedback,
  statementFeedback,
  type StatementFeedback,
} from '../services/statementFeedback';
import { getOctoBaseApi } from '../services/api';
import { isCompilableSourceType } from '../editor/sourceType';
import type { CompileError } from '../services/programDocument';
import { debugBlockedForPackage, debugEntryType } from '../debug/programDebug';
import { detailTabs, firstDetailTab, isDetailTab, OBJECT_KIND_LABEL } from './detailTabs';
import type { DataFormats } from '../services/dataFormats';
import type { LinkedQueryRequest } from './linkedQuery';
import type { ResultExportEvent } from './ExportMenu';
import type { LobRef } from '../../electron/lobContent';
import type { CellCommitResult } from './CellEditor';
import type { BottomTab, DetailTab } from './detailTypes';
import type {
  CellCommitArgs,
  LobEditArgs,
  ResultGridHandle,
} from './gridModel';
import type {
  ObjectPanel,
  ScriptStatement,
  SourceEditTarget,
  SourceRef,
} from '../app/types';
import type { SourceView } from '../editor/SourceView';
import type { ObjectDetailView } from './ObjectDetailView';
import { ResultGrid } from './ResultGrid';
import { ExplainPlanView } from './ExplainPlanView';
import { buildExplainTree } from './explainPlanModel';


/* Fallbacks com identidade estável (evitam array novo por chamada do seletor). */
const EMPTY_EXEC: ScriptStatement[] = [];
const NO_COMPILE_ERRORS: CompileError[] = [];

/** Ações do App com identidade estável (ver resultsActions no App). */
export interface ResultsActions {
  openLob: (ref: LobRef, column: string, sessionId: string, row?: number) => Promise<void>;
  openLobEdit: (tabId: string, statementIndex: number, args: LobEditArgs) => Promise<void> | void;
  postCellEdit: (
    tabId: string,
    statementIndex: number,
    args: CellCommitArgs,
  ) => Promise<CellCommitResult>;
  handleResultExport: (event: ResultExportEvent) => void;
  /** O cursor foi consumido pela exportação; a aba não deve pedir mais páginas. */
  markCursorConsumed: (tabId: string, statementIndex: number) => void;
  loadSection: (objectPanel: ObjectPanel, bottom: DetailTab) => void | Promise<void>;
}

type Props = {
  setBottom: (value: BottomTab | ((prev: BottomTab) => BottomTab)) => void;
  formats: DataFormats;
  monacoTheme: string;
  resultGridRef: React.RefObject<ResultGridHandle | null>;
  openSourceEditor: (target: SourceEditTarget) => void;
  openLinkedQuery: (req: LinkedQueryRequest) => void;
  loadResultRows: (tabId: string, index: number) => Promise<void>;
  onOpenJoinPopup: (link: { owner: string; name: string }) => void;
  resultsActions: ResultsActions;
  ResultGridC: typeof ResultGrid;
  SourceViewC: typeof SourceView;
  ObjectDetailViewC: typeof ObjectDetailView;
  CallModelPanelC: ComponentType<CallModelPanelProps>;
};

function isCallGraphSource(ref: SourceRef | null): boolean {
  const type = String(ref?.type ?? '').toUpperCase();
  return type === 'PROCEDURE' || type === 'FUNCTION';
}

/* Abas de execução: cada statement do buffer (ou da seleção) tem a própria aba,
   com o verbo/trecho do SQL e o número de linhas. Erro pinta a aba de `--danger`. */
function StatementTabs({
  tabs,
  active,
  onPick,
}: {
  tabs: ScriptStatement[];
  active: number;
  onPick: (i: number) => void;
}) {
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = (active + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
    onPick(next);
    const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    requestAnimationFrame(() => buttons[next]?.focus({ preventScroll: true }));
  };
  return (
    <div className="xtabs" role="tablist" aria-label="Resultados por statement" onKeyDown={onKeyDown}>
      {tabs.map((s, i) => {
        const rows = s.rows?.length ?? 0;
        const feedback = s.ok ? statementFeedback(s) : null;
        const meta = s.ok ? (s.more ? `${rows}+` : rows) || feedback?.meta || '' : '!';
        return (
          <button
            key={i}
            id={`exec-tab-${i}`}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-controls="exec-panel"
            tabIndex={i === active ? 0 : -1}
            className={`xtab${s.ok ? '' : ' xtab--err'}`}
            onClick={() => onPick(i)}
            title={s.ok ? s.sql : `${s.sql}\n${s.error ?? ''}`}
          >
            <span className="xtab__idx">{i + 1}</span>
            <span className="xtab__sql">{s.sql}</span>
            <span className="xtab__meta">{meta}</span>
          </button>
        );
      })}
    </div>
  );
}

function StatementFeedbackView({
  feedback,
  pendingTx,
}: {
  feedback: StatementFeedback;
  pendingTx: boolean;
}) {
  return (
    <div className="stmt-feedback" role="status">
      <span className="stmt-feedback__icon" aria-hidden="true">
        <IconCheck size={16} />
      </span>
      <div className="stmt-feedback__copy">
        <p className="stmt-feedback__title">{feedback.title}</p>
        {feedback.detail && <p className="stmt-feedback__detail">{feedback.detail}</p>}
        {feedback.kind === 'dml' && pendingTx && (
          <p className="stmt-feedback__hint">
            Transação aberta — use Commit (Ctrl+Shift+F10) ou Rollback (Ctrl+Shift+F11).
          </p>
        )}
      </div>
    </div>
  );
}

function ExecOutput({ out }: { out?: { lines: string[]; capped: boolean } }) {
  if (!out?.lines.length) return null;
  return (
    <div className="exec__output">
      <div className="exec__output-h">Saída (DBMS_OUTPUT)</div>
      <pre className="exec__output-pre">{out.lines.join('\n')}</pre>
      {out.capped && (
        <p className="exec__output-trunc">
          Exibindo as {out.lines.length} primeiras linhas de saída do statement.
        </p>
      )}
    </div>
  );
}

function ResultsPanelInner({
  setBottom,
  formats,
  monacoTheme,
  resultGridRef,
  openSourceEditor,
  openLinkedQuery,
  loadResultRows,
  onOpenJoinPopup,
  resultsActions,
  ResultGridC,
  SourceViewC,
  ObjectDetailViewC,
  CallModelPanelC,
}: Props) {
  renderProbe.bump('ResultsPanel');
  /* Dados da aba ativa/execução por seletor: patchTab alheio não muda estes
     campos e o memo segura o painel. */
  const tabId = useTabsSelector(s => s.activeTabId);
  const connectionName = useActiveTabField(t => t?.connectionName ?? null);
  const connectionId = useActiveTabField(t => t?.connectionId ?? '');
  const session = useActiveTabField(t => t?.session ?? null);
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const bottom = useActiveTabField(t => t?.bottom ?? 'results');
  const objectPanel = useActiveTabField(t => t?.objectPanel ?? null);
  const source = useActiveTabField(t => t?.source ?? '');
  const sourceLines = useMemo(() => (source ? source.split('\n').length : 0), [source]);
  const sourceRef = useActiveTabField(t => t?.sourceRef ?? null);
  const sourceErrors = useActiveTabField(t => t?.sourceErrors) ?? NO_COMPILE_ERRORS;
  const sourceErrorsAt = useActiveTabField(t => t?.sourceErrorsAt ?? null);
  const selected = useActiveTabField(t => t?.selected ?? null);
  const lastError = useActiveTabField(t => t?.lastError ?? null);
  const lastRun = useActiveTabField(t => t?.lastRun ?? null);
  const txPending = useActiveTabField(t => Boolean(t?.txPending));
  const editJournal = useActiveTabField(t => t?.editJournal);
  const busy = useActiveTabField(t => t?.busy ?? null);
  const busyRun = busy === 'run';
  const execTabs = useActiveTabField(t => t?.execTabs ?? EMPTY_EXEC);
  const execIdx = useActiveTabField(t => t?.execIdx ?? 0);
  const execTab = execTabs[execIdx] ?? null;
  const execRows = execTab?.rows?.length ?? 0;
  const execPlanTree = useMemo(
    () => (execTab?.plan ? buildExplainTree(execTab.plan.rows) : null),
    [execTab],
  );
  const execFeedback = useMemo(() => (execTab?.ok ? statementFeedback(execTab) : null), [execTab]);
  const execSuccess = useMemo(
    () => (execTab?.ok ? resultSuccessFeedback(execTab) : null),
    [execTab],
  );

  /* Seções sob demanda do detalhe (movido do App — o painel é o dono de
     bottom/objectPanel; patchTab de bottom roda isto AQUI, sem tocar o App). */
  useEffect(() => {
    if (!objectPanel || objectPanel.loading || objectPanel.error) return;
    if (!isDetailTab(bottom)) return;
    if (
      objectPanel.kind !== 'TABLE' &&
      objectPanel.kind !== 'VIEW' &&
      objectPanel.kind !== 'PACKAGE' &&
      objectPanel.kind !== 'INDEX' &&
      objectPanel.kind !== 'JOB'
    ) {
      return;
    }
    if (objectPanel.details && (objectPanel.details as any)[bottom] !== undefined) return;
    if (objectPanel.loadingSection === bottom) return;
    if (objectPanel.loadingSections?.includes(bottom)) return;
    void resultsActions.loadSection(objectPanel, bottom);
  }, [bottom, objectPanel, resultsActions]);

  /* Contagem por aba de detalhe (antes no App; lê só objectPanel). O painel
     re-renderiza a cada tecla e patch, e contar linhas de spec/body/ddl fazia
     `split` de textos grandes em todo render; agora o cálculo roda uma vez
     por identidade de objectPanel. */
  const detailTabCount = useMemo(() => {
    const counts = new Map<DetailTab, ReactNode>();
    const count = (key: DetailTab): ReactNode => {
      if (!objectPanel) return '·';
      if (objectPanel.loadingSections?.includes(key)) return '…';
      if (objectPanel.loadingSection === key) return '…';
      if (objectPanel.loading) return '·';
      const d = objectPanel.details;
      if (!d) return '!';
      if (key === 'model') {
        if (d.model?.error) return '!';
        if (!d.model?.graph) return '·';
        return d.model.graph.parsed ? d.model.graph.edges.length : '!';
      }
      if (key === 'spec') return d.spec ? d.spec.split('\n').length : '·';
      if (key === 'body') return d.body ? d.body.split('\n').length : '·';
      if (key === 'ddl') return d.ddl?.text ? d.ddl.text.split('\n').length : d.ddl?.error ? '!' : '·';
      if (key === 'data') {
        const data = d.data;
        if (!data) return '·';
        return data.rows.length
          ? `${data.rows.length}${data.truncated ? '+' : ''}`
          : data.error
            ? '!'
            : '·';
      }
      const section =
        key === 'structure'
          ? d.structure
          : key === 'constraints'
            ? d.constraints
            : key === 'indexes'
              ? d.indexes
              : key === 'tables'
                ? d.tables
                : key === 'properties'
                  ? d.properties
                  : undefined;
      return section ? section.rows.length || (section.error ? '!' : '·') : '·';
    };
    for (const t of detailTabs(objectPanel?.kind ?? 'TABLE')) {
      counts.set(t.key, count(t.key));
    }
    return (key: DetailTab): ReactNode => counts.get(key) ?? '·';
  }, [objectPanel]);

  /* Navegação por setas nas abas de saída (antes no App). */
  const tabKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const visible: BottomTab[] = objectPanel
      ? detailTabs(objectPanel.kind).map(t => t.key)
      : ['results', 'source', ...(isCallGraphSource(sourceRef) ? ['calls' as BottomTab] : [])];
    const current = visible.indexOf(bottom);
    const start = current >= 0 ? current : 0;
    const step = e.key === 'ArrowRight' ? 1 : visible.length - 1;
    const next = visible[(start + step) % visible.length];
    setBottom(next);
    const nextId = `tab-${next}`;
    requestAnimationFrame(() => {
      document.getElementById(nextId)?.focus({ preventScroll: true });
    });
  };

  /* Metas do cabeçalho (antes no App). */
  const resultsMeta = !execTabs.length
    ? 'aguardando execução'
    : [
        execTabs.length > 1 ? `${execTabs.length} stmt` : null,
        lastRun ? `${lastRun.ms} ms` : null,
        execTab && !execTab.ok
          ? 'erro'
          : execRows
            ? `${execRows} linha(s)`
            : execFeedback?.meta ?? 'sem linhas',
      ]
        .filter(Boolean)
        .join(' · ');

  const objectMeta = objectPanel
    ? `${objectPanel.owner}.${objectPanel.name} · ${
        objectPanel.loading ? 'carregando…' : OBJECT_KIND_LABEL[objectPanel.kind].toUpperCase()
      }`
    : 'objeto';

  /* Empty states (antes no App). */
  const emptyResults = !session ? (
    <EmptyState
      art={<ArtConnect />}
      title="Nenhuma aba de execução"
      steps={[
        ['Conectar', 'duplo-clique numa conexão — cada duplo-clique abre uma nova aba/sessão'],
        ['Multisessão', 'várias conexões e várias abas da mesma conexão ficam ativas ao mesmo tempo'],
        ['Ctrl+Enter', 'executa a seleção — ou o buffer inteiro, um statement por aba; no Program Window, compila o documento (Cabeçalho → Corpo, para no primeiro erro)'],
      ]}
    />
  ) : (
    <EmptyState
      art={<ArtGrid />}
      title="Aguardando execução"
      steps={[
        ['Ctrl+Enter', 'executa a seleção ou todos os statements do buffer; no Program Window, compila o documento (Cabeçalho → Corpo, para no primeiro erro)'],
        ['Abas', 'cada statement aberto tem a própria aba de resultado'],
        ['Sessão', `${connectionName ?? ''} tem transação e schema próprios nesta aba`],
      ]}
    />
  );

  const emptySource = (
    <EmptyState
      art={<ArtCode />}
      title="Nenhuma fonte carregada"
      steps={[
        ['Explorer', 'liste os objetos do owner desejado'],
        ['Clique', 'selecione um objeto para ler all_source linha a linha'],
      ]}
    />
  );

  /* Alvos dos botões Editar/Debug (antes no App; deps estreitas por prop). */
  const sourceEditTarget = useMemo<SourceEditTarget | null>(() => {
    if (!tabId || programActive) return null;
    if (objectPanel) {
      if (objectPanel.kind !== 'PACKAGE' || objectPanel.loading || !objectPanel.details) return null;
      const base = {
        connectionId: connectionId,
        originTabId: tabId,
        owner: objectPanel.owner,
        name: objectPanel.name,
      };
      if (bottom === 'spec' && objectPanel.details.spec) {
        return {
          ...base,
          origin: 'package-spec',
          type: 'PACKAGE',
          source: objectPanel.details.spec,
          /* O documento carrega as duas units juntas (§4.1): a origem decide a
             sub-aba inicial (createProgramDoc), o Corpo nunca fica de fora. */
          companion: { type: 'PACKAGE BODY', source: objectPanel.details.body ?? '' },
        };
      }
      if (bottom === 'body' && objectPanel.details.body) {
        return {
          ...base,
          origin: 'package-body',
          type: 'PACKAGE',
          source: objectPanel.details.spec ?? '',
          companion: { type: 'PACKAGE BODY', source: objectPanel.details.body },
        };
      }
      return null;
    }
    if (bottom !== 'source' || !sourceRef || !source) return null;
    if (!isCompilableSourceType(sourceRef.type)) return null;
    return {
      connectionId: connectionId,
      originTabId: tabId,
      origin: 'source',
      owner: sourceRef.owner,
      name: sourceRef.name,
      type: sourceRef.type,
      source: source,
    };
  }, [tabId, programActive, connectionId, sourceRef, source, bottom, objectPanel]);

  /* Alvo do botão Debug: só PROCEDURE/FUNCTION/PACKAGE (FR-1); package sem
     corpo fica bloqueado com tooltip (FR-2). */
  const sourceDebugTarget = useMemo<SourceEditTarget | null>(() => {
    if (!sourceEditTarget || !debugEntryType(sourceEditTarget.type)) return null;
    return { ...sourceEditTarget, debug: true };
  }, [sourceEditTarget]);
  const sourceDebugBlocked = sourceDebugTarget
    ? debugBlockedForPackage(sourceDebugTarget)
    : false;

  return (
      <section className="panel" style={{ '--i': 1 } as CSSProperties}>
        <header className="panel__head">
          <div className="tabs" role="tablist" aria-label="Saída" onKeyDown={tabKeyDown}>
            {!objectPanel && (
              <button
                id="tab-results"
                className="tab"
                role="tab"
                aria-selected={bottom === 'results'}
                aria-controls="panel-output"
                tabIndex={bottom === 'results' ? 0 : -1}
                onClick={() => setBottom('results')}
              >
                <IconTable />
                Resultados
                <span className="tab__count">
                  {execTabs.length > 1
                    ? execTabs.length
                    : execRows || execFeedback?.meta || '·'}
                </span>
              </button>
            )}
            {objectPanel ? (
              detailTabs(objectPanel.kind).map(t => (
                <button
                  key={t.key}
                  id={`tab-${t.key}`}
                  className="tab"
                  role="tab"
                  aria-selected={bottom === t.key}
                  aria-controls="panel-output"
                  tabIndex={bottom === t.key ? 0 : -1}
                  title={
                    t.key === 'ddl'
                      ? objectPanel.kind === 'JOB'
                        ? 'Script do job (DDL do scheduler ou reconstruído para job legado)'
                        : `Script de criação do ${OBJECT_KIND_LABEL[objectPanel.kind].toLowerCase()} (DDL via DBMS_METADATA)`
                      : t.key === 'data'
                        ? 'Dados — somente leitura, primeiras 500 linhas'
                        : t.key === 'tables'
                          ? 'Tabelas participantes da view (all_dependencies, expandidas)'
                          : t.key === 'model'
                            ? objectPanel.kind === 'VIEW'
                              ? 'Modelo — grafo dos joins que compõem a view'
                              : 'Modelo — árvore de chamadas do package'
                            : t.key === 'properties'
                            ? objectPanel.kind === 'JOB'
                              ? 'Propriedades do job'
                              : objectPanel.kind === 'SEQUENCE'
                              ? 'Propriedades da sequence'
                              : 'Propriedades do índice e tabela afetada'
                            : t.key === 'spec'
                              ? 'Especificação do package (all_source)'
                              : t.key === 'body'
                                ? 'Corpo do package (all_source)'
                                : t.label
                  }
                  onClick={() => setBottom(t.key)}
                >
                  <t.Icon />
                  {t.label}
                  <span className="tab__count">{detailTabCount(t.key)}</span>
                </button>
              ))
            ) : (
              <>
                <button
                  id="tab-source"
                  className="tab"
                  role="tab"
                  aria-selected={bottom === 'source'}
                  aria-controls="panel-output"
                  tabIndex={bottom === 'source' ? 0 : -1}
                  onClick={() => setBottom('source')}
                >
                  <IconCode />
                  Fonte
                  <span className="tab__count">{sourceLines || '·'}</span>
                </button>
                {isCallGraphSource(sourceRef) && (
                  <button
                    id="tab-calls"
                    className="tab"
                    role="tab"
                    aria-selected={bottom === 'calls'}
                    aria-controls="panel-output"
                    tabIndex={bottom === 'calls' ? 0 : -1}
                    onClick={() => setBottom('calls')}
                    title="Modelo — árvore de chamadas da rotina"
                  >
                    <IconDiagram />
                    Modelo
                    <span className="tab__count">·</span>
                  </button>
                )}
              </>
            )}
          </div>
          <div className="panel__head-side">
            {sourceEditTarget && (
              <ActionButton
                tone="accent"
                icon={<IconPencil size={14} />}
                onClick={() => openSourceEditor(sourceEditTarget)}
                title={`Abrir ${sourceEditTarget.owner}.${sourceEditTarget.name} (${sourceEditTarget.type}) em uma nova aba de edição — Program Window com sessão própria`}
              >
                Editar
              </ActionButton>
            )}
            {sourceDebugTarget && (
              <ActionButton
                tone="debug"
                icon={<IconBug size={14} />}
                disabled={sourceDebugBlocked}
                onClick={() => openSourceEditor(sourceDebugTarget)}
                title={
                  sourceDebugBlocked
                    ? 'Package sem corpo — nada a depurar'
                    : `Depurar ${sourceDebugTarget.owner}.${sourceDebugTarget.name} (${sourceDebugTarget.type}) no Program Window em modo debug`
                }
              >
                Debug
              </ActionButton>
            )}
            <span className="panel__meta">
              {objectPanel
                ? objectMeta
                : bottom === 'results'
                  ? resultsMeta
                  : bottom === 'calls' && sourceRef
                    ? `${sourceRef.owner}.${sourceRef.name} · chamadas`
                    : selected
                      ? `${selected} · all_source`
                      : 'all_source'}
            </span>
          </div>
        </header>

        {lastError && (
          <div className="notice notice--danger" role="alert">
            <IconAlert />
            <span>{lastError}</span>
          </div>
        )}

        <div
          id="panel-output"
          className="panel__body panel__body--flush"
          role="tabpanel"
          aria-labelledby={
            objectPanel
              ? isDetailTab(bottom)
                ? `tab-${bottom}`
                : `tab-${firstDetailTab(objectPanel.kind)}`
              : bottom === 'source'
                ? 'tab-source'
                : bottom === 'calls'
                  ? 'tab-calls'
                  : 'tab-results'
          }
        >
          {!objectPanel && bottom === 'results' ? (
            busyRun && !execTabs.length ? (
              <SkeletonGrid />
            ) : execTab ? (
              <div className="exec">
                {execTabs.length > 1 && (
                  <StatementTabs
                    tabs={execTabs}
                    active={execIdx}
                    onPick={i => {
                      const id = tabStore.getState().activeTabId;
                      if (id) tabStore.patch(id, { execIdx: i });
                    }}
                  />
                )}
                <div
                  className="exec__body"
                  id="exec-panel"
                  role="tabpanel"
                  aria-labelledby={execTabs.length > 1 ? `exec-tab-${execIdx}` : undefined}
                >
                  {execTab.ok ? (
                    <>
                      {execTab.plan && execPlanTree ? (
                        <ExplainPlanView
                          tree={execPlanTree}
                          text={execTab.plan.text}
                          warnings={execTab.plan.warnings}
                          sql={execTab.sql}
                          txPending={txPending}
                        />
                      ) : execRows || (execTab.columns?.length && execTab.outcome?.kind === 'query') ? (
                        <>
                          <ResultGridC
                            rows={execTab.rows ?? []}
                            columns={execTab.columns}
                            info={execTab.columnInfo}
                            formats={formats}
                            dim={busyRun}
                            incomplete={execTab.incomplete}
                            more={execTab.more}
                            cursorId={execTab.cursorId}
                            sessionId={tabId ?? undefined}
                            loadingMore={execTab.loadingMore}
                            onLoadMore={tabId ? () => void loadResultRows(tabId, execIdx) : undefined}
                            resetToken={`${execTab.runAt ?? 0}:${execIdx}`}
                            onExportEvent={resultsActions.handleResultExport}
                            onCursorConsumed={
                              tabId
                                ? () => resultsActions.markCursorConsumed(tabId, execIdx)
                                : undefined
                            }
                            onLinkedQuery={openLinkedQuery}
                            onLobAction={(ref, column, row) => {
                              if (tabId) void resultsActions.openLob(ref, column, tabId, row);
                            }}
                            edit={execTab.edit}
                            editJournal={editJournal}
                            editResultKey={
                              execTab.edit
                                ? `${execTab.edit.table}#${execIdx}`
                                : undefined
                            }
                            onCellCommit={tabId ? args => resultsActions.postCellEdit(tabId, execIdx, args) : undefined}
                            onLobEdit={tabId ? args => resultsActions.openLobEdit(tabId, execIdx, args) : undefined}
                            gridRef={resultGridRef}
                          />
                        </>
                      ) : execSuccess?.mode === 'feedback' ? (
                        <StatementFeedbackView
                          feedback={execSuccess.feedback}
                          pendingTx={txPending}
                        />
                      ) : execSuccess?.mode === 'fallback' ? (
                        <StatementFeedbackView
                          feedback={{
                            kind: 'other',
                            title: 'Statement executado com sucesso',
                            summary: 'statement executado',
                            meta: 'ok',
                          }}
                          pendingTx={false}
                        />
                      ) : null}
                    </>
                  ) : (
                    <>
                      <pre className="stmt__error">{execTab.error}</pre>
                    </>
                  )}
                  <ExecOutput out={execTab.output} />
                </div>
              </div>
            ) : (
              emptyResults
            )
          ) : !objectPanel && bottom === 'calls' ? (
            sourceRef && isCallGraphSource(sourceRef) ? (
              <Suspense fallback={<SkeletonGrid />}>
                <CallModelPanelC
                  tabId={tabId ?? ''}
                  owner={sourceRef.owner}
                  name={sourceRef.name}
                  type={sourceRef.type as 'PROCEDURE' | 'FUNCTION'}
                  loadGraph={(owner, name, type) =>
                    getOctoBaseApi().callGraph(tabId ?? '', owner, name, type)}
                  loadExpand={target => getOctoBaseApi().callExpand(tabId ?? '', target)}
                />
              </Suspense>
            ) : (
              <p className="field__hint table-detail__empty">
                Selecione uma procedure ou function no Explorer para ver as chamadas.
              </p>
            )
          ) : !objectPanel && bottom === 'source' ? (
            busy === 'source' ? (
              <SkeletonGrid />
            ) : source ? (
              <SourceViewC
                source={source}
                monacoTheme={monacoTheme}
                path={`source-${tabId ?? 'none'}-${selected ?? ''}`}
                errors={sourceErrors}
                errorsAt={sourceErrorsAt}
              />
            ) : (
              emptySource
            )
          ) : objectPanel ? (
            <ObjectDetailViewC
              panel={objectPanel}
              bottom={bottom}
              monacoTheme={monacoTheme}
              tabId={tabId}
              formats={formats}
              onLinkedQuery={openLinkedQuery}
              onOpenJoinPopup={onOpenJoinPopup}
              onLobAction={(ref, column, row) => {
                if (tabId) void resultsActions.openLob(ref, column, tabId, row);
              }}
            />
          ) : (
            <p className="field__hint table-detail__empty">
              Selecione uma tabela, view, sequence, índice ou package no Explorer para ver os detalhes.
            </p>
          )}
        </div>
        {busyRun && <span className="busyline" />}
      </section>
  );
}

export const ResultsPanel = memo(ResultsPanelInner);
