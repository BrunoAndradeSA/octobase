/* Execução, paginação, LOB/edição in-cell e commit/rollback. Extraído do
   App.tsx no G1; recebe a sessão/aba e os setters por injeção. */
import type { MutableRefObject } from 'react';
import type { OnMount } from '@monaco-editor/react';
import type {
  LobDialogState,
  PatchTab,
  ScriptStatement,
  SetState,
  SqlParamPromptState,
  StatusDeps,
  TabRefs,
  TxConfirmState,
} from '../app/types';
import type { BlobEditState, ClobEditState, LobEditArgs, ResultGridHandle } from './gridModel';
import type { SqlHistoryEntry } from '../services/sqlHistory';
import { saveSqlHistory } from '../services/sqlHistory';
import { inlineSqlParameters, scanSqlParameters, substituteSql } from '../services/sqlParameters';
import { api, asPreviewBytes, ipcMessage, statementAtOffset } from '../app/helpers';
import { cleanStatement, isCommentOnly, isPlsql } from '../../electron/sqlText';
import { perfProbe } from '../debug/renderMetrics';
import type { ResultExportEvent } from './ExportMenu';
import type { Preferences } from '../preferences/preferences';
import {
  captureOriginal,
  journalSize,
  restoreJournal,
  setCellValue,
} from './cellEdit';
import { ROW_ID_PROPERTY } from '../../electron/editTypes';
import {
  formatByteSize,
  LOB_PREVIEW_MAX_CHARS,
  type LobRef,
} from '../../electron/lobContent';
import type { CellCommitResult } from './CellEditor';

/* DDL muda o dicionário: a lista do Code Assistant é recarregada na próxima vez. */
const DDL_RE = /\b(?:create|alter|drop|rename|comment|grant|revoke|truncate)\b/i;
/* DDL estrutural que invalida o DER; os demais verbos ficam a cargo do Atualizar. */
const STRUCTURAL_DDL_VERBS = new Set(['CREATE', 'ALTER', 'DROP', 'RENAME', 'COMMENT']);

export interface ResultsDeps
  extends TabRefs,
    Pick<StatusDeps, 'ok' | 'info' | 'fail' | 'okFor' | 'infoFor' | 'failFor'> {
  resultRunSeqRef: MutableRefObject<number>;
  resultGridRef: MutableRefObject<ResultGridHandle | null>;
  pendingPostsRef: MutableRefObject<Map<string, Set<Promise<unknown>>>>;
  lobRequestRef: MutableRefObject<number>;
  sqlParamValuesRef: MutableRefObject<Record<string, Record<string, string>>>;
  sqlEditorRef: MutableRefObject<Parameters<OnMount>[0] | null>;
  detailSeqRef: MutableRefObject<Record<string, number>>;
  clobEdit: ClobEditState | null;
  blobEdit: BlobEditState | null;
  sqlParamPrompt: SqlParamPromptState | null;
  setClobEdit: SetState<ClobEditState | null>;
  setBlobEdit: SetState<BlobEditState | null>;
  setLobDialog: SetState<LobDialogState | null>;
  setSqlParamPrompt: SetState<SqlParamPromptState | null>;
  setTxConfirm: SetState<TxConfirmState | null>;
  setRecallOpen: SetState<boolean>;
  setSqlHistory: SetState<SqlHistoryEntry[]>;
  patchTab: PatchTab;
  setSql: (value: string) => void;
  executeSqlInTab: (
    tabId: string,
    script: string,
    scope?: string,
    lowerHead?: boolean,
    options?: { binds?: Record<string, unknown> },
  ) => Promise<ScriptStatement[]>;
  loadDiagram: (tabId: string) => Promise<void>;
  compileProgram: (tabId: string, opts?: { forDebug?: boolean }) => Promise<boolean>;
  clearCompletionCache: () => void;
  refreshExplorersForDdl: (
    connectionId: string | null,
    opts?: { keepStatusTabId?: string },
  ) => Promise<void>;
  prefs: Preferences;
}

export function createResultsController(deps: ResultsDeps) {
  const {
    activeTabIdRef,
    tabsRef,
    resultRunSeqRef,
    resultGridRef,
    pendingPostsRef,
    lobRequestRef,
    sqlParamValuesRef,
    sqlEditorRef,
    detailSeqRef,
    clobEdit,
    blobEdit,
    sqlParamPrompt,
    setClobEdit,
    setBlobEdit,
    setLobDialog,
    setSqlParamPrompt,
    setTxConfirm,
    setRecallOpen,
    setSqlHistory,
    patchTab,
    setSql,
    executeSqlInTab,
    loadDiagram,
    compileProgram,
    ok,
    info,
    fail,
    okFor,
    infoFor,
    failFor,
    clearCompletionCache,
    refreshExplorersForDdl,
    prefs,
  } = deps;

  async function run() {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) {
      info('Conecte uma conexão antes de executar.');
      return;
    }
    if (tab.serverKilled) {
      info('Conexão encerrada pelo servidor — abra uma nova aba.');
      return;
    }
    /* Reentrada: o botão fica desabilitado, mas o comando do Monaco e o
       keydown global continuam chamando run(). Sem esta guarda, dois
       Ctrl+Enter enfileiram o mesmo DML na sessão. */
    if (tab.busy === 'run') {
      info('Já existe uma execução em andamento nesta aba — aguarde ou use Break.');
      return;
    }
    if (tab.diagram) {
      /* Ctrl+Enter no DER reconsulta o dicionário; nunca executa SQL (§9.5). */
      void loadDiagram(tab.id);
      return;
    }
    if (clobEdit || blobEdit) {
      info('Aplique ou cancele o editor de LOB antes de executar.');
      return;
    }
    const flushed = await resultGridRef.current?.commitDraft();
    if (flushed === false) {
      info('Corrija a edição em andamento antes de executar.');
      return;
    }
    await waitPendingPosts(tabId);
    if (tab.program) {
      /* [M §4.4] Ctrl+Enter no Program Window compila o documento: Cabeçalho → Corpo,
         parando no primeiro erro (o manuseio de status é do compileProgram). */
      void compileProgram(tabId);
      return;
    }
    // Executar script sai do contexto de tabela: cancela um detalhe em voo e
    // troca as abas de tabela por Resultados/Fonte.
    detailSeqRef.current[tabId] = (detailSeqRef.current[tabId] ?? 0) + 1;
    patchTab(tabId, {
      objectPanel: null,
      selected: tab.objectPanel ? null : tab.selected,
    });
    const editor = sqlEditorRef.current;
    const sel = editor?.getSelection();
    const model = editor?.getModel();
    const picked = sel && model && !sel.isEmpty() ? model.getValueInRange(sel).trim() : '';
    /* O modelo do Monaco é a fonte de verdade (editor não-controlado): o commit
       do estado é throttled (~150ms), então ler `tab.sql` aqui poderia executar
       texto defasado. A seleção continua vencendo o buffer. */
    const fullScript = model ? model.getValue() : tab.sql;
    let script = picked || fullScript;
    let scope = picked ? 'Trecho selecionado — ' : '';
    let lowerHead = Boolean(picked);
    /* Sem seleção: executa o statement sob o cursor (auto-select) e só
       cai no buffer inteiro quando o cursor está fora de um statement. */
    if (!picked && editor && model) {
      const position = editor.getPosition();
      const offset = position ? model.getOffsetAt(position) : -1;
      const current = offset >= 0 ? statementAtOffset(fullScript, offset) ?? '' : '';
      if (current && current !== fullScript.trim()) {
        script = current;
        scope = 'Statement atual — ';
        lowerHead = false;
      }
    }
    // DDL pode criar/remover objetos: a lista do autocomplete não pode ficar velha.
    if (DDL_RE.test(script)) clearCompletionCache();
    const parameters = scanSqlParameters(script);
    if (parameters.length) {
      setSqlParamPrompt({
        tabId,
        script,
        scope,
        lowerHead,
        parameters,
        initial: sqlParamValuesRef.current[tabId] ?? {},
      });
      return;
    }
    const list = await executeSqlInTab(tabId, script, scope, lowerHead);
    refreshAfterExecution(tabId, list);
  }
  /** Pós-execução comum: DDL estrutural recarrega o Explorer e marca o DER. */
  function refreshAfterExecution(tabId: string, list: ScriptStatement[]) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab) return;
    if (
      list.some(
        s =>
          s.ok &&
          s.outcome?.kind === 'ddl' &&
          STRUCTURAL_DDL_VERBS.has(String(s.outcome.verb).toUpperCase()),
      )
    ) {
      void refreshExplorersForDdl(tab.connectionId, { keepStatusTabId: tabId });
    }
  }
  /** Ação Explicar (Ctrl+Shift+E): explica a seleção ou o statement sob o
      cursor e abre uma aba Resultados com a árvore do plano + texto. */
  async function explainPlanInTab() {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) {
      info('Conecte uma conexão antes de explicar o plano.');
      return;
    }
    if (tab.serverKilled) {
      info('Conexão encerrada pelo servidor — abra uma nova aba.');
      return;
    }
    if (tab.busy === 'run') {
      info('Já existe uma execução em andamento nesta aba — aguarde ou use Break.');
      return;
    }
    if (tab.program || tab.diagram || tab.command) {
      info('Explicar plano está disponível apenas na SQL Window.');
      return;
    }
    if (clobEdit || blobEdit) {
      info('Aplique ou cancele o editor de LOB antes de explicar.');
      return;
    }
    const flushed = await resultGridRef.current?.commitDraft();
    if (flushed === false) {
      info('Corrija a edição em andamento antes de explicar.');
      return;
    }
    await waitPendingPosts(tabId);
    detailSeqRef.current[tabId] = (detailSeqRef.current[tabId] ?? 0) + 1;
    patchTab(tabId, {
      objectPanel: null,
      selected: tab.objectPanel ? null : tab.selected,
    });
    const editor = sqlEditorRef.current;
    const sel = editor?.getSelection();
    const model = editor?.getModel();
    const picked = sel && model && !sel.isEmpty() ? model.getValueInRange(sel).trim() : '';
    const fullScript = model ? model.getValue() : tab.sql;
    let script = picked || fullScript;
    let scope = picked ? 'Trecho selecionado (plano) — ' : 'Plano — ';
    if (!picked && editor && model) {
      const position = editor.getPosition();
      const offset = position ? model.getOffsetAt(position) : -1;
      const current = offset >= 0 ? statementAtOffset(fullScript, offset) ?? '' : '';
      if (current && current !== fullScript.trim()) {
        script = current;
        scope = 'Statement atual (plano) — ';
      }
    }
    const clean = cleanStatement(script);
    if (!clean || isCommentOnly(clean)) {
      infoFor(tabId, 'Nenhum statement para explicar.');
      return;
    }
    if (isPlsql(clean)) {
      infoFor(
        tabId,
        'Explicar plano vale para SELECT/INSERT/UPDATE/DELETE/MERGE; use Ctrl+Enter para executar blocos PL/SQL.',
      );
      return;
    }
    const parameters = scanSqlParameters(clean);
    if (parameters.length) {
      setSqlParamPrompt({
        tabId,
        script: clean,
        scope,
        lowerHead: false,
        parameters,
        initial: sqlParamValuesRef.current[tabId] ?? {},
        intent: 'explain',
      });
      return;
    }
    await explainSqlInTab(tabId, clean, scope);
  }

  async function explainSqlInTab(tabId: string, script: string, scope = '') {
    const t0 = performance.now();
    patchTab(tabId, { busy: 'run', bottom: 'results' });
    try {
      const clean = cleanStatement(script);
      if (!clean || isCommentOnly(clean)) {
        patchTab(tabId, { busy: null });
        infoFor(tabId, 'Nenhum statement para explicar.');
        return;
      }
      const res = await api().explainPlan(tabId, clean);
      const elapsedMs = Math.round(performance.now() - t0);
      perfProbe.record('query.explain', elapsedMs);
      if (!res || !res.ok) {
        const message = res && !res.ok ? res.message : 'Falha ao explicar o plano.';
        patchTab(tabId, {
          execTabs: [{ sql: clean, ok: false, error: message, runAt: ++resultRunSeqRef.current }],
          execIdx: 0,
          lastRun: { ms: elapsedMs, rows: 0, affected: 0 },
          busy: null,
          ...(res && !res.ok && typeof res.pendingTx === 'boolean'
            ? { txPending: res.pendingTx }
            : {}),
        });
        failFor(tabId, 'Erro ao explicar plano', new Error(message));
        return;
      }
      const statement: ScriptStatement = {
        sql: clean,
        ok: true,
        runAt: ++resultRunSeqRef.current,
        plan: { rows: res.rows, text: res.text, warnings: res.warnings },
        outcome: { kind: 'other', verb: 'EXPLAIN' },
      };
      patchTab(tabId, {
        txPending: Boolean(res.pendingTx),
        execTabs: [statement],
        execIdx: 0,
        lastRun: { ms: elapsedMs, rows: 0, affected: 0 },
        busy: null,
        lastError: null,
      });
      const warningNote = res.warnings.length ? ` · ${res.warnings.length} aviso(s)` : '';
      okFor(
        tabId,
        `${scope}Plano explicado — ${res.rows.length} operação(ões) em ${elapsedMs} ms${warningNote}.`,
      );
    } catch (e: any) {
      perfProbe.record('query.explain', Math.round(performance.now() - t0));
      patchTab(tabId, { busy: null });
      failFor(tabId, 'Erro ao explicar plano', e);
    }
  }

  /** Confirmação do diálogo de parâmetros: substitui &nome e manda :binds. */
  function executeSqlWithParameters(values: Record<string, string>) {
    const prompt = sqlParamPrompt;
    if (!prompt) return;
    setSqlParamPrompt(null);
    sqlParamValuesRef.current[prompt.tabId] = values;
    if (prompt.intent === 'explain') {
      let inlined: string;
      try {
        inlined = inlineSqlParameters(prompt.script, values);
      } catch (e: any) {
        failFor(prompt.tabId, 'Parâmetros inválidos', e);
        return;
      }
      void explainSqlInTab(prompt.tabId, inlined, prompt.scope);
      return;
    }
    let substituted: string;
    try {
      substituted = substituteSql(prompt.script, values);
    } catch (e: any) {
      failFor(prompt.tabId, 'Parâmetros inválidos', e);
      return;
    }
    const binds: Record<string, string> = {};
    for (const parameter of prompt.parameters) {
      if (parameter.kind === 'bind') binds[parameter.name] = values[parameter.name] ?? '';
    }
    void executeSqlInTab(prompt.tabId, substituted, prompt.scope, prompt.lowerHead, { binds }).then(
      list => refreshAfterExecution(prompt.tabId, list),
    );
  }

  /** Recall: insere o SQL no cursor/seleção do editor ativo. */
  function insertRecallSql(sql: string): void {
    setRecallOpen(false);
    const editor = sqlEditorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) {
      setSql(sql);
      return;
    }
    const range = editor.getSelection() ?? model.getFullModelRange();
    editor.executeEdits('octobase-recall', [{ range, text: sql }]);
    editor.pushUndoStop();
    editor.focus();
  }
  function clearSqlHistory(): void {
    setSqlHistory([]);
    saveSqlHistory([]);
    info('Histórico SQL limpo.');
  }
  /** Break (Shift+Esc/Parar): interrompe o statement em voo, mantendo sessão e
      transação. Não passa pela fila da sessão no main. */
  async function breakExecution() {
    const tabId = activeTabIdRef.current;
    const tab = tabId ? tabsRef.current.find(t => t.id === tabId) : null;
    if (!tabId || !tab) return;
    if (tab.busy !== 'run') {
      infoFor(tabId, 'Nenhuma execução em andamento nesta aba.');
      return;
    }
    try {
      const result = await api().break(tabId);
      if (result?.ok === false) {
        failFor(tabId, 'Falha ao interromper a execução', new Error(result.error ?? 'Break falhou'));
        return;
      }
      infoFor(tabId, 'Interrompendo a execução…');
    } catch (e: any) {
      failFor(tabId, 'Falha ao interromper a execução', e);
    }
  }
  /* Exportação da grade: o arquivo é gravado pelo main, com o
     diálogo nativo; aqui só traduzimos o resultado para a status bar. */
  function handleResultExport(event: ResultExportEvent) {
    if (event.kind === 'done') {
      ok(`${event.rows} linha(s) exportada(s) em ${event.format.toUpperCase()} — ${event.path}.`);
    } else if (event.kind === 'canceled') {
      info('Exportação cancelada.');
    } else {
      fail(
        `Falha ao exportar ${event.format.toUpperCase()}`,
        event.error,
        activeTabIdRef.current,
      );
    }
  }
  function markCursorConsumed(tabId: string, index: number) {
    patchTab(tabId, prev => {
      const target = prev.execTabs[index];
      if (!target) return {};
      return {
        execTabs: prev.execTabs.map((stmt, i) =>
          i === index
            ? { ...stmt, cursorId: undefined, more: false, incomplete: false }
            : stmt,
        ),
        status: { tone: 'ok', text: 'Resultado completo exportado.' },
      };
    });
  }

  /* CLOB/NCLOB abre no modal com preview de texto; BLOB abre o mesmo modal
     com preview binário/textual e mantém o download no rodapé. */
  async function openLob(ref: LobRef, column: string, sessionId: string, row?: number) {
    const requestId = ++lobRequestRef.current;
    setLobDialog({
      sessionId,
      column,
      row,
      ref,
      loading: true,
      error: null,
      size: ref.size,
      truncated: false,
    });

    if (ref.kind === 'BLOB') {
      try {
        const res = await api().previewLob({ sessionId, token: ref.__qcLob });
        if (requestId !== lobRequestRef.current) return;
        const preview =
          res?.preview === 'pdf' ||
          res?.preview === 'image' ||
          res?.preview === 'text' ||
          res?.preview === 'none'
            ? res.preview
            : undefined;
        const reason =
          res?.reason === 'too-large' || res?.reason === 'binary' || res?.reason === 'empty'
            ? res.reason
            : undefined;
        setLobDialog(current =>
          current
            ? {
                ...current,
                loading: false,
                error: null,
                mime: typeof res?.mime === 'string' ? res.mime : undefined,
                size: Number(res?.size) || ref.size,
                truncated: Boolean(res?.truncated),
                preview,
                reason,
                text: typeof res?.text === 'string' ? res.text : undefined,
                data: asPreviewBytes(res?.data),
              }
            : current,
        );
      } catch (e: any) {
        if (requestId !== lobRequestRef.current) return;
        setLobDialog(current =>
          current ? { ...current, loading: false, error: ipcMessage(e) } : current,
        );
      }
      return;
    }

    try {
      const res = await api().readLob({
        sessionId,
        token: ref.__qcLob,
        maxChars: LOB_PREVIEW_MAX_CHARS,
      });
      if (requestId !== lobRequestRef.current) return;
      setLobDialog(current =>
        current
          ? {
              ...current,
              loading: false,
              error: null,
              text: String(res?.text ?? ''),
              mime: typeof res?.mime === 'string' ? res.mime : undefined,
              size: Number(res?.size) || ref.size,
              truncated: Boolean(res?.truncated),
            }
          : current,
      );
    } catch (e: any) {
      if (requestId !== lobRequestRef.current) return;
      setLobDialog(current =>
        current ? { ...current, loading: false, error: ipcMessage(e) } : current,
      );
    }
  }

  async function saveLob(sessionId: string, ref: LobRef, column: string, row?: number) {
    try {
      const res = await api().saveLob({ sessionId, token: ref.__qcLob, column, row });
      if (res?.canceled) {
        info('Download cancelado.');
        return;
      }
      const bytes = Number(res?.bytes) || 0;
      okFor(sessionId, `${ref.kind} salvo em ${res?.path ?? 'arquivo'} (${formatByteSize(bytes)}).`);
    } catch (e: any) {
      failFor(sessionId, `Falha ao salvar ${ref.kind}`, e);
    }
  }

  function closeLobDialog() {
    lobRequestRef.current += 1;
    setLobDialog(null);
  }

  /* ------------------- Edição in-cell: post e editores LOB ------------------ */

  type PostCellValue = string | null | { fileToken: string };

  async function waitPendingPosts(tabId: string) {
    for (;;) {
      const pending = pendingPostsRef.current.get(tabId);
      if (!pending || pending.size === 0) return;
      await Promise.allSettled([...pending]);
    }
  }

  async function postCellEdit(
    tabId: string,
    statementIndex: number,
    args: { rowId: string; column: string; value: PostCellValue },
  ): Promise<CellCommitResult> {
    const work = (async (): Promise<CellCommitResult> => {
      const tab = tabsRef.current.find(item => item.id === tabId);
      const statement = tab?.execTabs[statementIndex];
      const editId = statement?.edit?.id;
      if (!tab || !statement || !editId) {
        return { ok: false, error: 'Plano de edição indisponível.' };
      }
      const row = statement.rows?.find(
        item => String(item?.[ROW_ID_PROPERTY]) === args.rowId,
      );
      const original = row?.[args.column];
      const resultKey = `${statement.edit?.table ?? ''}#${statementIndex}`;
      try {
        const res = await api().postCell({
          sessionId: tabId,
          editId,
          rowId: args.rowId,
          column: args.column,
          value: args.value,
        });
        if (!res?.ok) {
          const message = String(res?.error ?? 'Falha ao gravar.');
          if (res?.code === 'expired') info(message);
          else failFor(tabId, 'Falha ao gravar', message);
          return { ok: false, error: message };
        }
        patchTab(tabId, prev => {
          const target = prev.execTabs[statementIndex];
          if (!target || target.edit?.id !== editId) return {};
          let rows = target.rows ?? [];
          if (res.row) {
            for (const [column, value] of Object.entries(res.row)) {
              rows = setCellValue(rows, args.rowId, column, value);
            }
          }
          if (res.lob) {
            rows = setCellValue(rows, args.rowId, res.lob.column, res.lob.ref);
          }
          const kind = statement.edit?.columns[args.column]?.kind;
          const primitivePosted =
            typeof args.value === 'string' || args.value === null;
          const refreshMissed =
            !res.row || !Object.prototype.hasOwnProperty.call(res.row, args.column);
          if (
            primitivePosted &&
            refreshMissed &&
            (kind === 'text' ||
              kind === 'number' ||
              kind === 'date' ||
              kind === 'timestamp' ||
              kind === 'raw')
          ) {
            rows = setCellValue(rows, args.rowId, args.column, args.value);
          }
          const journal = captureOriginal(prev.editJournal ?? {}, {
            resultKey,
            rowId: args.rowId,
            column: args.column,
            original,
          });
          return {
            execTabs: prev.execTabs.map((item, index) =>
              index === statementIndex ? { ...item, rows } : item,
            ),
            editJournal: journal,
            txPending: Boolean(res.pendingTx),
          };
        });
        if (res.refreshWarning) {
          failFor(
            tabId,
            'Valor gravado, mas a releitura falhou',
            String(res.refreshWarning),
          );
        } else {
          okFor(
            tabId,
            `1 linha atualizada${statement.edit?.table ? ` em ${statement.edit.table}` : ''}.`,
          );
        }
        return { ok: true };
      } catch (error: any) {
        const message = ipcMessage(error);
        failFor(tabId, 'Falha ao gravar', message);
        return { ok: false, error: message };
      }
    })();
    let set = pendingPostsRef.current.get(tabId);
    if (!set) {
      set = new Set();
      pendingPostsRef.current.set(tabId, set);
    }
    set.add(work);
    try {
      return await work;
    } finally {
      set.delete(work);
      if (set.size === 0) pendingPostsRef.current.delete(tabId);
    }
  }

  async function openLobEdit(
    tabId: string,
    statementIndex: number,
    args: LobEditArgs,
  ) {
    const editId = tabsRef.current.find(tab => tab.id === tabId)?.execTabs[
      statementIndex
    ]?.edit?.id;
    if (!editId) {
      info('Plano de edição indisponível.');
      return;
    }
    const rowValue = args.row?.[args.column];
    const isNull = rowValue === null || rowValue === undefined;

    if (args.columnEdit.kind === 'clob') {
      setBlobEdit(null);
      setClobEdit({
        tabId,
        statementIndex,
        rowId: args.rowId,
        rowNumber: args.rowNumber,
        column: args.column,
        edit: args.columnEdit,
        loading: !isNull,
        error: null,
        size: args.ref?.size ?? 0,
        truncated: false,
        ref: args.ref,
        ...(isNull ? { text: '' } : {}),
      });
      if (isNull) return;
      try {
        const request: any = { sessionId: tabId };
        if (args.ref) request.token = args.ref.__qcLob;
        else {
          request.editId = editId;
          request.rowId = args.rowId;
          request.column = args.column;
        }
        const res = await api().readLobText(request);
        setClobEdit(current =>
          current &&
          current.tabId === tabId &&
          current.rowId === args.rowId &&
          current.column === args.column
            ? {
                ...current,
                loading: false,
                error: null,
                text: String(res?.text ?? ''),
                mime: typeof res?.mime === 'string' ? res.mime : undefined,
                size: Number(res?.size) || current.size,
                truncated: Boolean(res?.truncated),
              }
            : current,
        );
      } catch (error: any) {
        setClobEdit(current =>
          current && current.rowId === args.rowId && current.column === args.column
            ? { ...current, loading: false, error: ipcMessage(error) }
            : current,
        );
      }
      return;
    }

    setClobEdit(null);
    setBlobEdit({
      tabId,
      statementIndex,
      rowId: args.rowId,
      rowNumber: args.rowNumber,
      column: args.column,
      edit: args.columnEdit,
      ref: args.ref,
      currentNull: isNull,
      anchor: args.anchor,
    });
  }

  function closeClobEdit() {
    setClobEdit(null);
  }

  function closeBlobEdit() {
    setBlobEdit(null);
  }

  async function applyClob(value: string | null): Promise<CellCommitResult> {
    if (!clobEdit) return { ok: false, error: 'Editor fechado.' };
    if (
      value !== null &&
      clobEdit.text !== undefined &&
      value === clobEdit.text
    ) {
      setClobEdit(null);
      return { ok: true };
    }
    const result = await postCellEdit(clobEdit.tabId, clobEdit.statementIndex, {
      rowId: clobEdit.rowId,
      column: clobEdit.column,
      value,
    });
    if (result.ok) setClobEdit(null);
    return result;
  }

  async function pickBlobFile(): Promise<{
    canceled: boolean;
    token?: string;
    name?: string;
    size?: number;
    error?: string;
  }> {
    if (!blobEdit) return { canceled: true };
    try {
      const res = await api().pickBlobFile({
        sessionId: blobEdit.tabId,
        column: blobEdit.column,
      });
      if (res?.canceled) return { canceled: true };
      return {
        canceled: false,
        token: String(res?.token ?? ''),
        name: typeof res?.name === 'string' ? res.name : undefined,
        size: Number(res?.size) || 0,
      };
    } catch (error: any) {
      return { canceled: false, error: ipcMessage(error) };
    }
  }

  async function applyBlob(
    value: { fileToken: string } | null,
  ): Promise<CellCommitResult> {
    if (!blobEdit) return { ok: false, error: 'Editor fechado.' };
    if (value === null && blobEdit.currentNull) {
      setBlobEdit(null);
      return { ok: true };
    }
    const result = await postCellEdit(blobEdit.tabId, blobEdit.statementIndex, {
      rowId: blobEdit.rowId,
      column: blobEdit.column,
      value,
    });
    if (result.ok) setBlobEdit(null);
    return result;
  }

  async function downloadLobEdit(kind: 'clob' | 'blob') {
    const state = kind === 'clob' ? clobEdit : blobEdit;
    if (!state) return;
    const tab = tabsRef.current.find(item => item.id === state.tabId);
    const editId = tab?.execTabs[state.statementIndex]?.edit?.id;
    try {
      const request: any = {
        sessionId: state.tabId,
        column: state.column,
        row: state.rowNumber,
      };
      if (state.ref) request.token = state.ref.__qcLob;
      else if (editId) {
        request.editId = editId;
        request.rowId = state.rowId;
        request.column = state.column;
      }
      const res = await api().saveLob(request);
      if (res?.canceled) {
        info('Download cancelado.');
        return;
      }
      const bytes = Number(res?.bytes) || 0;
      okFor(
        state.tabId,
        `${kind.toUpperCase()} salvo em ${res?.path ?? 'arquivo'} (${formatByteSize(bytes)}).`,
      );
    } catch (error: any) {
      failFor(state.tabId, `Falha ao salvar ${kind.toUpperCase()}`, error);
    }
  }

  async function commit() {
    const tabId = activeTabIdRef.current;
    if (!tabId) {
      info('Nenhuma sessão ativa para COMMIT.');
      return;
    }
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (prefs.behavior.confirmCommitRollback && tab?.txPending) {
      setTxConfirm({ action: 'commit', tabId, label: tab.connectionName });
      return;
    }
    await commitFor(tabId);
  }
  async function commitFor(tabId: string) {
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (tab?.serverKilled) {
      info('Conexão encerrada pelo servidor — abra uma nova aba.');
      return;
    }
    if (clobEdit || blobEdit) {
      info('Aplique ou cancele o editor de LOB antes do commit.');
      return;
    }
    const flushed = await resultGridRef.current?.commitDraft();
    if (flushed === false) {
      info('Corrija a edição em andamento antes do commit.');
      return;
    }
    await waitPendingPosts(tabId);
    try {
      const changed = journalSize(tab?.editJournal ?? {});
      const hadMore = Boolean(tab?.execTabs.some(stmt => stmt.more));
      await api().commit(tabId);
      patchTab(tabId, prev => ({
        txPending: false,
        editJournal: {},
        execTabs: prev.execTabs.map(stmt => ({
          ...stmt,
          cursorId: undefined,
          more: false,
          /* COMMIT/ROLLBACK fecham o cursor no servidor. Se ainda havia mais
             linhas, o resultado na tela é um prefixo: não pode dizer "fim". */
          incomplete: Boolean(stmt.incomplete || stmt.more),
          ...(stmt.edit?.id
            ? {
                edit: { ...stmt.edit, expired: true, reason: undefined },
              }
            : {}),
        })),
      }));
      okFor(
        tabId,
        `COMMIT aplicado — ${
          changed ? `${changed} célula(s) persistida(s).` : 'alterações persistidas na sessão.'
        }${hadMore ? ' Resultado parcial: reexecute para carregar o restante.' : ''}`,
      );
    } catch (e: any) {
      failFor(tabId, 'Erro no commit', e);
    }
  }

  async function rollback() {
    const tabId = activeTabIdRef.current;
    if (!tabId) {
      info('Nenhuma sessão ativa para ROLLBACK.');
      return;
    }
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (prefs.behavior.confirmCommitRollback && tab?.txPending) {
      setTxConfirm({ action: 'rollback', tabId, label: tab.connectionName });
      return;
    }
    await rollbackFor(tabId);
  }
  async function rollbackFor(tabId: string) {
    if (tabsRef.current.find(t => t.id === tabId)?.serverKilled) {
      info('Conexão encerrada pelo servidor — abra uma nova aba.');
      return;
    }
    closeClobEdit();
    closeBlobEdit();
    resultGridRef.current?.cancelDraft();
    await waitPendingPosts(tabId);
    try {
      const hadMore = Boolean(
        tabsRef.current.find(t => t.id === tabId)?.execTabs.some(stmt => stmt.more),
      );
      await api().rollback(tabId);
      patchTab(tabId, prev => {
        const journal = prev.editJournal ?? {};
        return {
          txPending: false,
          editJournal: {},
          execTabs: prev.execTabs.map(stmt => ({
            ...stmt,
            rows: stmt.rows ? restoreJournal(stmt.rows, journal) : stmt.rows,
            cursorId: undefined,
            more: false,
            incomplete: Boolean(stmt.incomplete || stmt.more),
            ...(stmt.edit?.id
              ? {
                  edit: { ...stmt.edit, expired: true, reason: undefined },
                }
              : {}),
          })),
        };
      });
      okFor(
        tabId,
        `ROLLBACK aplicado — alterações desfeitas.${
          hadMore ? ' Resultado parcial: reexecute para carregar o restante.' : ''
        }`,
      );
    } catch (e: any) {
      failFor(tabId, 'Erro no rollback', e);
    }
  }

  /** Geração da visão da aba: tipo/nome/refresh incrementam; uma carga de
      grupo de geração antiga é descartada ao voltar. */

  return {
    run,
    explainPlanInTab,
    refreshAfterExecution,
    executeSqlWithParameters,
    insertRecallSql,
    clearSqlHistory,
    breakExecution,
    handleResultExport,
    markCursorConsumed,
    openLob,
    saveLob,
    closeLobDialog,
    postCellEdit,
    openLobEdit,
    closeClobEdit,
    closeBlobEdit,
    applyClob,
    pickBlobFile,
    applyBlob,
    downloadLobEdit,
    commit,
    commitFor,
    rollback,
    rollbackFor,
  };
}
