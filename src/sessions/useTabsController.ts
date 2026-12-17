/* Ciclo de vida de abas e conexões: abrir/fechar/reordenar, sessão por aba,
   execução de scripts, páginas de resultado e Command Window. Extraído do
   App.tsx no G1 como hook para preservar a ordem dos hooks. */
import { useCallback } from 'react';
import type { MutableRefObject } from 'react';
import type {
  BusyConnectionDeps,
  ConnectionsStore,
  DebugExternalState,
  GlobalStatusSetter,
  JoinPopupState,
  OpenConnectionOptions,
  OracleClientStatus,
  PatchTab,
  PwSetters,
  Ref,
  ScriptStatement,
  SessionTab,
  SetState,
  Status,
  StatusDeps,
  TabRefs,
  TabStoreSetters,
  TxConfirmState,
} from '../app/types';
import type { SqlHistoryEntry } from '../services/sqlHistory';
import { addSqlHistory, saveSqlHistory } from '../services/sqlHistory';
import type { LinkedQueryRequest } from '../results/linkedQuery';
import { applyResultPage, canLoadMore, markResultIncomplete } from '../results/resultPaging';
import { clearCallGraphTab } from '../diagram/callGraphCache';
import { statementFeedback } from '../services/statementFeedback';
import type { OpenResult } from '../connections/types';
import {
  capCommandLines,
  emptyCommandWindowState,
  type CommandWindowLine,
} from '../commandWindow/types';
import {
  historyStep,
  pushCommandHistory,
  redactCommandText,
} from '../commandWindow/commandHistory';
import { parseCommandWindowInput } from '../commandWindow/commandParser';
import { commandWindowHelp } from '../commandWindow/commandRegistry';
import { formatStatementOutput } from '../commandWindow/commandFormat';
import { describeObject } from '../commandWindow/commandDescribe';
import type { CommandEntry } from '../app/types';
import {
  moveTab,
  nextOpenSeq,
} from '../sessions/tabOrder';
import { api, ipcMessage } from '../app/helpers';
import { perfProbe } from '../debug/renderMetrics';
import { disposeTabMonacoModels } from '../editor/monacoModels';
import { monacoRuntime } from '../editor/monacoRuntime';

const DEFAULT_SQL = '';

export interface TabsDeps
  extends TabRefs,
    TabStoreSetters,
    BusyConnectionDeps,
    Pick<StatusDeps, 'info' | 'fail' | 'okFor' | 'failFor'>,
    Pick<GlobalStatusSetter, 'setGlobalStatus'>,
    Pick<PwSetters, 'setPwPrompt' | 'setPwError'> {
  storeRef: Ref<ConnectionsStore>;
  draftSqlRef: Ref<string>;
  sqlEditorRef: MutableRefObject<Parameters<import('@monaco-editor/react').OnMount>[0] | null>;
  sqlMonacoRef: MutableRefObject<Parameters<import('@monaco-editor/react').OnMount>[1] | null>;
  resultPagesInFlight: MutableRefObject<Set<string>>;
  resultRunSeqRef: MutableRefObject<number>;
  listSeqRef: Ref<Record<string, number>>;
  detailSeqRef: Ref<Record<string, number>>;
  diagramSeqRef: Ref<Record<string, number>>;
  debugStartSeqRef: Ref<Record<string, number>>;
  debugOpSeqRef: Ref<Record<string, number>>;
  oracleClient: OracleClientStatus | null;
  setDraftSql: SetState<string>;
  setConnError: SetState<Record<string, string>>;
  setSqlHistory: SetState<SqlHistoryEntry[]>;
  sqlHistoryRef: Ref<SqlHistoryEntry[]>;
  setDebugExternal: SetState<DebugExternalState | null>;
  setJoinPopup: SetState<JoinPopupState | null>;
  discardSqlCommit: () => void;
  loadDiagram: (tabId: string) => Promise<void>;
  patchTab: PatchTab;
  refreshAfterExecution: (tabId: string, list: ScriptStatement[]) => void;
  getCommandTx: () => {
    confirm: boolean;
    commitFor: (tabId: string) => Promise<void>;
    rollbackFor: (tabId: string) => Promise<void>;
    setTxConfirm: SetState<TxConfirmState | null>;
  };
}

export function useTabsController(deps: TabsDeps) {
  const {
    activeTabIdRef,
    tabsRef,
    storeRef,
    draftSqlRef,
    sqlEditorRef,
    sqlMonacoRef,
    resultPagesInFlight,
    resultRunSeqRef,
    listSeqRef,
    detailSeqRef,
    diagramSeqRef,
    debugStartSeqRef,
    debugOpSeqRef,
    oracleClient,
    setTabs,
    setActiveTabId,
    setDraftSql,
    setGlobalStatus,
    setConnError,
    setPwPrompt,
    setPwError,
    setSqlHistory,
    sqlHistoryRef,
    setDebugExternal,
    setJoinPopup,
    beginBusyConn,
    endBusyConn,
    discardSqlCommit,
    loadDiagram,
    patchTab,
    info,
    fail,
    okFor,
    failFor,
    refreshAfterExecution,
    getCommandTx,
  } = deps;

  const removeTabState = useCallback((sessionId: string) => {
    clearCallGraphTab(sessionId);
    const prev = tabsRef.current;
    const idx = prev.findIndex(tab => tab.id === sessionId);
    if (idx < 0) return;
    /* Invalida Start/Continue em voo: a aba não pode ressuscitar depois de
       removida (FR-10). */
    debugStartSeqRef.current[sessionId] =
      (debugStartSeqRef.current[sessionId] ?? 0) + 1;
    debugOpSeqRef.current[sessionId] =
      (debugOpSeqRef.current[sessionId] ?? 0) + 1;
    setDebugExternal(current => (current?.tabId === sessionId ? null : current));
    setJoinPopup(current => (current?.tabId === sessionId ? null : current));
    const closing = prev[idx];
    const next = prev.filter(tab => tab.id !== sessionId);
    setTabs(next);
    /* Modelos Monaco da aba (SQL, Program units, Fonte/DDL do detalhe) não são
       mais alcançáveis: descarta fora do tick para o editor soltar o modelo. */
    const monaco = sqlMonacoRef.current ?? monacoRuntime.current;
    if (monaco) {
      const run = () => disposeTabMonacoModels(monaco, sessionId);
      if (typeof window !== 'undefined') window.setTimeout(run, 0);
      else queueMicrotask(run);
    }
    delete listSeqRef.current[sessionId];
    delete detailSeqRef.current[sessionId];
    delete diagramSeqRef.current[sessionId];
    if (activeTabIdRef.current === sessionId) {
      const nextActive = next[Math.min(idx, next.length - 1)] ?? null;
      setActiveTabId(nextActive?.id ?? null);
      if (!nextActive) {
        /* O texto digitado pode ainda não ter sido commitado (throttle de 150ms);
           lê o modelo vivo do editor para não perder as últimas teclas no rascunho. */
        const live = sqlEditorRef.current?.getModel()?.getValue();
        const draft = live ?? closing.sql;
        /* Descarta um commit pendente do scratch: a leitura do modelo vivo já
           cobre o conteúdo; sem isso o timer sobrescreveria o rascunho. */
        discardSqlCommit();
        draftSqlRef.current = draft;
        setDraftSql(draft);
        /* O modelo do scratch (path 'scratch.sql') é reusado pelo monaco-react e
           o defaultValue só semeia na CRIAÇÃO do modelo: sincroniza o modelo com
           o rascunho para o editor não exibir o buffer velho ao voltar. */
        const monaco = sqlMonacoRef.current;
        const scratchUri = monaco?.Uri.parse('scratch.sql');
        const scratchModel = scratchUri ? monaco?.editor.getModel(scratchUri) : null;
        if (
          scratchModel &&
          scratchModel !== sqlEditorRef.current?.getModel() &&
          scratchModel.getValue() !== draft
        ) {
          scratchModel.setValue(draft);
        }
      }
    }
  }, [discardSqlCommit, activeTabIdRef, debugOpSeqRef, debugStartSeqRef, detailSeqRef, diagramSeqRef, draftSqlRef, listSeqRef, setActiveTabId, setDebugExternal, setDraftSql, setJoinPopup, setTabs, sqlEditorRef, sqlMonacoRef, tabsRef]);

  const removeConnectionTabs = useCallback(
    (connectionId: string) => {
      const ids = tabsRef.current.filter(tab => tab.connectionId === connectionId).map(tab => tab.id);
      for (const id of ids) removeTabState(id);
    },
    [removeTabState, tabsRef],
  );

  /** Base comum às SQL Windows e Program Windows: uma aba = uma sessão. */
  const makeSessionTab = useCallback(
    (args: { sessionId: string; connectionId: string; user: string; db: string; sql: string; status: Status }): SessionTab => {
      const conn = storeRef.current.connections.find(c => c.id === args.connectionId);
      return {
        id: args.sessionId,
        connectionId: args.connectionId,
        connectionName: conn?.name ?? args.connectionId,
        color: conn?.color ?? 'amethyst',
        privilege: conn?.privilege ?? 'normal',
        session: { user: args.user, db: args.db },
        sql: args.sql,
        sqlFile: null,
        execTabs: [],
        execIdx: 0,
        lastRun: null,
        txPending: false,
        editJournal: {},
        objType: '%',
        nameFilter: '',
        listedFilter: null,
        objects: [],
        expandedTypes: [],
        groupLimits: {},
        groupSqlTypes: {},
        loadingTypes: [],
        objectCounts: {},
        objectTotal: 0,
        source: '',
        sourceErrors: [],
        sourceErrorsAt: null,
        sourceRef: null,
        program: null,
        diagram: null,
        command: null,
        debug: null,
        selected: null,
        objectPanel: null,
        bottom: 'results',
        busy: null,
        lastError: null,
        status: args.status,
      };
    },
    [storeRef],
  );

  const activateSessionTab = useCallback((tab: SessionTab) => {
    const next = [...tabsRef.current, tab];
    setTabs(next);
    setActiveTabId(tab.id);
  }, [setActiveTabId, setTabs, tabsRef]);

  /** Move a aba no array `tabs`; a posição é só visual, a sessão não muda. */
  const reorderTabs = useCallback((id: string, toIndex: number) => {
    setTabs(prev => {
      const from = prev.findIndex(tab => tab.id === id);
      if (from < 0) return prev;
      const next = moveTab(prev, from, toIndex);
      return next;
    });
  }, [setTabs]);

  /** Cauda comum de execução: usada pelo Ctrl+Enter e pela linked query de FK.
      O chamador cuida do contexto da aba (Program Window, detalhe, DDL). */
  const executeSqlInTab = useCallback(
    async (
      tabId: string,
      script: string,
      scope = '',
      lowerHead = false,
      options?: { binds?: Record<string, unknown> },
    ): Promise<ScriptStatement[]> => {
      const t0 = performance.now();
      patchTab(tabId, { busy: 'run', bottom: 'results' });
      try {
        const res = (await api().executeScript(tabId, script, options)) ?? {};
        /* Token monotônico: o grid reinicia a ordenação local só numa nova
           execução; páginas anexadas preservam o sort. */
        const runAt = ++resultRunSeqRef.current;
        const list: ScriptStatement[] = (res.statements ?? []).map((s: ScriptStatement) => ({
          ...s,
          runAt,
        }));
        const connectionName =
          tabsRef.current.find(item => item.id === tabId)?.connectionName ?? '';
        const succeeded = list.filter(statement => statement.ok && statement.sql?.trim());
        if (succeeded.length) {
          let next = sqlHistoryRef.current;
          const at = Date.now();
          for (const statement of succeeded) {
            next = addSqlHistory(next, { sql: statement.sql, at, connectionName });
          }
          sqlHistoryRef.current = next;
          saveSqlHistory(next);
          setSqlHistory(next);
        }
        const failed = list.findIndex(s => !s.ok);
        const returned = list.reduce((acc, s) => acc + (s.rows?.length ?? 0), 0);
        const affected = list.reduce((acc, s) => acc + (s.rowsAffected ?? 0), 0);
        const hasMore = list.some(s => s.ok && s.more);
        const elapsedMs = Math.round(performance.now() - t0);
        perfProbe.record('query.execute', elapsedMs);
        const patch: Partial<SessionTab> = {
          txPending: Boolean(res.pendingTx),
          execTabs: list,
          execIdx: failed >= 0 ? failed : 0,
          lastRun: { ms: elapsedMs, rows: returned, affected },
          busy: null,
          lastError: null,
        };
        if (res.txClosed) patch.editJournal = {};
        if (!list.length) {
          patch.status = { tone: 'warn', text: 'Nada para executar — o buffer não tem statements.' };
        } else if (failed >= 0) {
          const msg = list[failed]?.error ?? 'erro no statement';
          patch.lastError = msg;
          patch.status = {
            tone: list.length === 1 ? 'danger' : 'warn',
            text:
              list.length === 1
                ? `Erro na execução: ${msg}`
                : `${scope || 'Script '}interrompido no statement ${failed + 1}: ${msg}`,
          };
        } else {
          const feedback = list
            .filter(s => s.ok)
            .map(s => statementFeedback(s)?.summary)
            .filter((s): s is string => Boolean(s));
          const parts = [
            returned ? `${returned} linha(s) retornada(s)` : null,
            hasMore ? 'mais linhas sob demanda' : null,
            ...feedback,
            !feedback.length && affected ? `${affected} linha(s) afetada(s)` : null,
          ].filter(Boolean);
          const detail = parts.length ? parts.join(', ') : 'sem linhas';
          const head =
            list.length === 1 ? 'Statement executado' : `${list.length} statements executados`;
          patch.status = {
            tone: 'ok',
            text: `${scope}${lowerHead ? head.charAt(0).toLowerCase() + head.slice(1) : head} — ${detail}.`,
          };
        }
        patchTab(tabId, patch);
        return list;
      } catch (e: any) {
        perfProbe.record('query.execute', Math.round(performance.now() - t0));
        patchTab(tabId, { busy: null, execTabs: [] });
        failFor(tabId, 'Erro na execução', e);
        return [];
      }
    },
    [failFor, patchTab, resultRunSeqRef, setSqlHistory, sqlHistoryRef, tabsRef],
  );

  /** Próxima página (200 linhas) do resultado da SQL Window:
      o statement já rodou; o scroll só consome o cursor do main. */
  const loadResultRows = useCallback(
    async (tabId: string, index: number) => {
      const tab = tabsRef.current.find(item => item.id === tabId);
      const current = tab?.execTabs[index];
      if (!current?.cursorId || !canLoadMore(current)) return;
      const cursorId = current.cursorId;
      if (resultPagesInFlight.current.has(cursorId)) return;
      resultPagesInFlight.current.add(cursorId);
      patchTab(tabId, prev => {
        const target = prev.execTabs[index];
        if (!target || target.cursorId !== cursorId) return {};
        return {
          execTabs: prev.execTabs.map((stmt, i) =>
            i === index ? { ...stmt, loadingMore: true } : stmt,
          ),
          status: { tone: 'neutral', text: 'Carregando a próxima página…' },
        };
      });
      const pageStartedAt = performance.now();
      try {
        const page = await api().resultPage(tabId, cursorId, current.pageSize);
        patchTab(tabId, prev => {
          const target = prev.execTabs[index];
          /* Outra execução pode ter substituído as abas enquanto a página vinha. */
          if (!target || target.cursorId !== cursorId) return {};
          const next = applyResultPage(target, {
            rows: page?.rows ?? [],
            fetched: Number(page?.fetched) || 0,
            more: Boolean(page?.more),
          });
          const loaded = next.fetched ?? next.rows?.length ?? 0;
          return {
            execTabs: prev.execTabs.map((stmt, i) => (i === index ? next : stmt)),
            status: {
              tone: 'ok',
              text: next.more
                ? `${loaded} linha(s) carregada(s) — (mais…).`
                : `${loaded} linha(s) carregada(s) — fim do resultado.`,
            },
          };
        });
      } catch (error) {
        const message = ipcMessage(error);
        /* Concorrência transitória (runExclusive/NJS-017) não invalida o cursor:
           só libera o carregamento e deixa o usuário tentar de novo. */
        const busy = /já está sendo carregado|está em uso/i.test(message);
        patchTab(tabId, prev => {
          const target = prev.execTabs[index];
          /* Resposta de uma execução antiga: não derruba o cursor do resultado novo. */
          if (!target || target.cursorId !== cursorId) return {};
          if (busy) {
            return {
              execTabs: prev.execTabs.map((stmt, i) =>
                i === index ? { ...stmt, loadingMore: false } : stmt,
              ),
              status: { tone: 'warn', text: message },
            };
          }
          return {
            execTabs: prev.execTabs.map((stmt, i) =>
              i === index ? markResultIncomplete(stmt) : stmt,
            ),
            status: { tone: 'danger', text: `Falha ao buscar mais linhas: ${message}` },
            lastError: message,
          };
        });
      } finally {
        perfProbe.record('query.page', Math.round(performance.now() - pageStartedAt));
        resultPagesInFlight.current.delete(cursorId);
      }
    },
    [patchTab, resultPagesInFlight, tabsRef],
  );

  const openConnection = useCallback(
    async (id: string, password?: string, opts: OpenConnectionOptions = {}) => {
      if (oracleClient && !oracleClient.ok) {
        setGlobalStatus({
          tone: 'danger',
          text: 'Oracle Instant Client indisponível — conexões desabilitadas. Veja o diagnóstico no topo.',
        });
        return;
      }
      const busyOp = beginBusyConn(id);
      try {
        const r: OpenResult = await api().connectionsOpen({
          id,
          password,
          role:
            opts.mode === 'diagram'
              ? 'diagram'
              : opts.mode === 'command'
                ? 'command'
                : undefined,
        });
        if (r.status === 'connected') {
          const sessionId = r.sessionId;
          if (!sessionId) throw new Error('O main não devolveu a sessão da nova aba.');
          const tab = makeSessionTab({
            sessionId,
            connectionId: id,
            user: r.user ?? '',
            db: r.db ?? '',
            sql: opts.sql ?? (opts.mode || tabsRef.current.length ? DEFAULT_SQL : draftSqlRef.current),
            /* docs/GUIDELINES.md: o "Default user selection" do Object Browser aceita
               <CURRENT USER>, <ALL USERS> e <CURRENT SCHEMA>. O OctoBase fixa o
               owner no usuário da conexão (decisão local em docs/GUIDELINES.md) e abre o
               Tipo em `%`; o tipo default é `%` por decisão local, para não
               esconder objetos na primeira listagem. */
            status: { tone: 'ok', text: `Conectado como ${r.user}@${r.db} — aba de execução pronta.` },
          });
          if (opts.mode === 'diagram') {
            /* Dono sempre da sessão: o renderer não manda owner (§9.2). */
            const owner = String(r.user ?? '').toUpperCase();
            tab.diagram = {
              owner,
              data: null,
              loading: false,
              error: null,
              fetchedAt: null,
              stale: false,
              selected: null,
              focusToken: 0,
            };
            tab.status = { tone: 'ok', text: `Modelo de ${owner} — consultando o dicionário…` };
          } else if (opts.mode === 'command') {
            tab.command = emptyCommandWindowState();
            tab.status = {
              tone: 'ok',
              text: `Command Window conectada como ${r.user}@${r.db} — digite HELP para os comandos.`,
            };
          } else {
            /* Abas DER/Command não entram na numeração #N das SQL Windows. */
            tab.openSeq = nextOpenSeq(tabsRef.current, id);
          }
          activateSessionTab(tab);
          setConnError(prev => {
            const nextErrors = { ...prev };
            delete nextErrors[id];
            return nextErrors;
          });
          if (opts.mode === 'diagram') {
            void loadDiagram(tab.id);
          } else if (opts.mode === 'command') {
            okFor(tab.id, `Command Window pronta — ${r.user}@${r.db}. Digite HELP para os comandos.`);
          } else if (opts.autoRun && opts.sql) {
            await executeSqlInTab(tab.id, opts.sql, opts.scope ?? 'Linked query — ', false);
          } else {
            okFor(tab.id, `Conectado como ${r.user}@${r.db} — sessão thick ativa.`);
          }
        } else if (r.status === 'need-password') {
          setPwError(null);
          /* `mode` também precisa sobreviver ao prompt: sem isso o DER viraria SQL Window. */
          setPwPrompt({ id, ...(opts.sql || opts.mode ? { open: opts } : {}) });
        } else {
          const msg = r.message ?? 'falha desconhecida';
          setConnError(prev => ({ ...prev, [id]: msg }));
          fail('Falha ao conectar', new Error(msg));
        }
      } catch (e: any) {
        fail('Falha ao conectar', e);
      } finally {
        endBusyConn(busyOp);
      }
    },
    [activateSessionTab, executeSqlInTab, fail, loadDiagram, makeSessionTab, okFor, oracleClient, beginBusyConn, draftSqlRef, endBusyConn, setConnError, setGlobalStatus, setPwError, setPwPrompt, tabsRef],
  );

  /** Abre (ou reativa) o DER da conexão/owner da SQL Window ativa (§5.1/§9.2).
      Dedupe só entre abas vivas: uma DER `serverKilled` não bloqueia uma nova. */
  const openDiagramTab = useCallback(() => {
    const source = tabsRef.current.find(t => t.id === activeTabIdRef.current);
    if (!source || source.program || source.diagram || source.command) return;
    const owner = source.session.user.toUpperCase();
    const existing = tabsRef.current.find(
      t =>
        t.diagram &&
        !t.serverKilled &&
        t.connectionId === source.connectionId &&
        t.diagram.owner.toUpperCase() === owner,
    );
    if (existing) {
      setActiveTabId(existing.id);
      if (existing.diagram && (existing.diagram.stale || existing.diagram.error)) {
        void loadDiagram(existing.id);
      }
      return;
    }
    void openConnection(source.connectionId, undefined, { mode: 'diagram' });
  }, [loadDiagram, openConnection, activeTabIdRef, setActiveTabId, tabsRef]);

  /** Abre uma nova sessão da conexão de origem já com o SELECT do registro pai
      e executa na sequência. A aba de origem permanece intacta. */
  const openLinkedQuery = useCallback(
    (req: LinkedQueryRequest) => {
      const source = tabsRef.current.find(t => t.id === activeTabIdRef.current);
      if (!source) {
        info('Conecte uma conexão antes de abrir o registro vinculado.');
        return;
      }
      void openConnection(source.connectionId, undefined, {
        sql: req.sql,
        autoRun: true,
        scope: 'Linked query — ',
      });
    },
    [info, openConnection, activeTabIdRef, tabsRef],
  );

  /** Abre uma Command Window para a conexão da aba ativa. A nova aba tem sessão
      própria, como qualquer outra janela de execução (docs/GUIDELINES.md §2.1). */
  const openCommandWindow = useCallback(() => {
    const source = tabsRef.current.find(tab => tab.id === activeTabIdRef.current);
    if (!source) {
      info('Conecte uma conexão antes de abrir a Command Window.');
      return;
    }
    void openConnection(source.connectionId, undefined, { mode: 'command' });
  }, [info, openConnection, activeTabIdRef, tabsRef]);

  const appendCommandLines = useCallback(
    (tabId: string, entries: CommandEntry[]) => {
      if (!entries.length) return;
      patchTab(tabId, tab => {
        if (!tab.command) return {};
        let seq = tab.command.seq;
        const lines: CommandWindowLine[] = entries.map(entry => ({
          id: ++seq,
          tone: entry.tone,
          text: entry.text,
        }));
        const capped = capCommandLines([...tab.command.lines, ...lines]);
        return {
          command: {
            ...tab.command,
            seq,
            lines: capped.lines,
            truncated: Boolean(tab.command.truncated || capped.truncated),
          },
        };
      });
    },
    [patchTab],
  );

  const setCommandInput = useCallback(
    (tabId: string, value: string) => {
      patchTab(tabId, tab =>
        tab.command
          ? { command: { ...tab.command, input: value, historyIndex: null } }
          : {},
      );
    },
    [patchTab],
  );

  const commandHistoryStep = useCallback(
    (tabId: string, delta: -1 | 1) => {
      patchTab(tabId, tab => {
        if (!tab.command) return {};
        const step = historyStep(tab.command.history, tab.command.historyIndex, delta);
        return {
          command: {
            ...tab.command,
            input: step.value,
            historyIndex: step.index,
          },
        };
      });
    },
    [patchTab],
  );

  const clearCommandWindow = useCallback(
    (tabId: string) => {
      patchTab(tabId, tab =>
        tab.command
          ? {
              command: {
                ...tab.command,
                lines: [],
                truncated: false,
                historyIndex: null,
              },
            }
          : {},
      );
    },
    [patchTab],
  );

  /** Executa o que está no prompt da Command Window. Comandos locais não vão
      ao banco; SQL/EXEC/DESCRIBE/COMMIT/ROLLBACK usam a sessão da aba. */
  const runCommandWindow = useCallback(
    async (tabId: string) => {
      const currentTab = tabsRef.current.find(tab => tab.id === tabId);
      const command = currentTab?.command;
      if (!currentTab || !command || command.busy) return;
      if (currentTab.serverKilled) {
        appendCommandLines(tabId, [
          { tone: 'error', text: 'Sessão encerrada pelo servidor — abra uma nova aba.' },
        ]);
        return;
      }

      const raw = command.input;
      const action = parseCommandWindowInput(raw);
      if (action.kind === 'empty') return;

      const history = pushCommandHistory(command.history, raw);
      const inputEntry: CommandEntry = { tone: 'input', text: redactCommandText(raw).trim() };
      let serverOutput = command.serverOutput;
      const local: CommandEntry[] = [];
      let asyncAction = false;

      switch (action.kind) {
        case 'error':
          local.push({ tone: 'error', text: action.message });
          break;
        case 'help':
          for (const text of commandWindowHelp(action.topic)) {
            local.push({ tone: 'output', text });
          }
          break;
        case 'prompt':
          local.push({ tone: 'output', text: action.text });
          break;
        case 'clear':
          patchTab(tabId, tab =>
            tab.command
              ? {
                  command: {
                    ...tab.command,
                    lines: [],
                    truncated: false,
                    input: '',
                    history,
                    historyIndex: null,
                  },
                }
              : {},
          );
          return;
        case 'setServerOutput':
          serverOutput = action.enabled;
          local.push({ tone: 'meta', text: `SERVEROUTPUT ${serverOutput ? 'ON' : 'OFF'}` });
          break;
        case 'showServerOutput':
          local.push({ tone: 'meta', text: `SERVEROUTPUT ${serverOutput ? 'ON' : 'OFF'}` });
          break;
        case 'commit':
        case 'rollback':
        case 'describe':
        case 'sql':
          asyncAction = true;
          break;
      }

      patchTab(tabId, tab => {
        if (!tab.command) return {};
        let seq = tab.command.seq;
        const lines: CommandWindowLine[] = [inputEntry, ...local].map(entry => ({
          id: ++seq,
          tone: entry.tone,
          text: entry.text,
        }));
        const capped = capCommandLines([...tab.command.lines, ...lines]);
        return {
          ...(asyncAction ? { busy: 'run' as const } : {}),
          command: {
            ...tab.command,
            input: '',
            history,
            historyIndex: null,
            serverOutput,
            busy: asyncAction,
            seq,
            lines: capped.lines,
            truncated: Boolean(tab.command.truncated || capped.truncated),
          },
        };
      });
      if (!asyncAction) return;

      const finish = (entries: CommandEntry[], extra: Partial<SessionTab> = {}) => {
        patchTab(tabId, tab => {
          if (!tab.command) return {};
          let seq = tab.command.seq;
          const lines: CommandWindowLine[] = entries.map(entry => ({
            id: ++seq,
            tone: entry.tone,
            text: entry.text,
          }));
          const capped = capCommandLines([...tab.command.lines, ...lines]);
          return {
            ...extra,
            busy: null,
            command: {
              ...tab.command,
              busy: false,
              seq,
              lines: capped.lines,
              truncated: Boolean(tab.command.truncated || capped.truncated),
            },
          };
        });
      };

      try {
        switch (action.kind) {
          case 'commit':
          case 'rollback': {
            const label = action.kind === 'commit' ? 'COMMIT' : 'ROLLBACK';
            const tx = getCommandTx();
            const live = tabsRef.current.find(tab => tab.id === tabId);
            if (tx.confirm && live?.txPending) {
              tx.setTxConfirm({
                action: action.kind,
                tabId,
                label: live.connectionName,
              });
              finish(
                [{ tone: 'meta', text: `Confirmação de ${label} pendente no diálogo.` }],
                {
                  status: {
                    tone: 'warn',
                    text: `Command Window: confirme o ${label} no diálogo.`,
                  },
                },
              );
              break;
            }
            if (action.kind === 'commit') await tx.commitFor(tabId);
            else await tx.rollbackFor(tabId);
            const after = tabsRef.current.find(tab => tab.id === tabId);
            if (after?.lastError) {
              finish([{ tone: 'error', text: `Erro: ${after.lastError}` }]);
            } else {
              finish([
                {
                  tone: 'meta',
                  text: `${label === 'COMMIT' ? 'Commit' : 'Rollback'} aplicado na sessão desta aba.`,
                },
              ]);
            }
            break;
          }
          case 'describe': {
            const lines = await describeObject(
              async (sql, binds) => {
                const res = await api().execute(tabId, sql, binds);
                if (res?.ok === false) {
                  throw new Error(String(res?.error ?? 'falha ao consultar o dicionário'));
                }
                return Array.isArray(res?.rows) ? res.rows : [];
              },
              action.target,
              currentTab.session.user,
            );
            const failed = lines.some(line => line.tone === 'error');
            finish(lines, {
              status: {
                tone: failed ? 'warn' : 'ok',
                text: failed
                  ? `DESCRIBE ${action.target.name}: objeto não encontrado.`
                  : `DESCRIBE ${action.target.name} concluído.`,
              },
              lastError: failed ? `Objeto ${action.target.name} não encontrado.` : null,
            });
            break;
          }
          case 'sql': {
            const res = (await api().executeScript(tabId, action.sql)) ?? {};
            const statements: ScriptStatement[] = Array.isArray(res.statements)
              ? res.statements
              : [];
            const lines: CommandEntry[] = [];
            for (const statement of statements) {
              lines.push(
                ...formatStatementOutput(statement, { serverOutput: command.serverOutput }),
              );
            }
            if (!statements.length) {
              lines.push({ tone: 'meta', text: 'Nenhum statement executado.' });
            }
            const failed = statements.find(statement => !statement.ok);
            finish(lines, {
              txPending: Boolean(res.pendingTx),
              ...(res.txClosed ? { editJournal: {} } : {}),
              status: failed
                ? {
                    tone: 'danger',
                    text: `Erro na execução: ${failed.error ?? 'falha desconhecida'}`,
                  }
                : { tone: 'ok', text: 'Command Window: comando executado.' },
              lastError: failed ? String(failed.error ?? 'falha desconhecida') : null,
            });
            refreshAfterExecution(tabId, statements);
            break;
          }
        }
      } catch (error: any) {
        const message = ipcMessage(error);
        finish([{ tone: 'error', text: `Erro: ${message}` }], {
          status: { tone: 'danger', text: `Erro na Command Window: ${message}` },
          lastError: message,
        });
      }
    },
    [appendCommandLines, patchTab, getCommandTx, refreshAfterExecution, tabsRef],
  );

  /** Sincroniza a origem com o resultado do DDL. `text` só é enviado quando o
      Oracle recebeu a fonte (inclusive inválida); `errors` alimenta os markers
      da aba Fonte/Cabeçalho/Corpo. Falha de transporte mantém origem e erros.
      Assinatura estrutural mínima: nem todo caller tem doc/unit completos
      (Recompile do Explorer passa o ref direto). A unit é quem carrega
      origem/tipo/fonte (documento multi-unit). */

  return {
    removeTabState,
    removeConnectionTabs,
    makeSessionTab,
    activateSessionTab,
    reorderTabs,
    executeSqlInTab,
    loadResultRows,
    openConnection,
    openDiagramTab,
    openLinkedQuery,
    openCommandWindow,
    setCommandInput,
    commandHistoryStep,
    clearCommandWindow,
    runCommandWindow,
  };
}
