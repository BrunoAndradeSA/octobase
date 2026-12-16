/* Documento SQL por aba: edição, commit throttled no Monaco, abrir/salvar
   arquivo e descarte no fechamento. Extraído do App.tsx no G1 como hook. */
import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { OnMount } from '@monaco-editor/react';
import type { PatchTab, SessionTab } from '../app/types';
import {
  sqlFileNameFromPath,
  type SqlFileRef,
} from './sqlDocument';
import { createSqlCommitScheduler, type SqlCommitScheduler } from './sqlCommit';
import { api } from '../app/helpers';

export interface SqlDocumentsDeps {
  activeTabIdRef: { current: string | null };
  tabsRef: { current: SessionTab[] };
  draftSqlRef: { current: string };
  sqlEditorRef: MutableRefObject<Parameters<OnMount>[0] | null>;
  patchTab: PatchTab;
  setDraftSql: Dispatch<SetStateAction<string>>;
  okFor: (id: string, text: string) => void;
  failFor: (id: string, prefix: string, e: any) => void;
  info: (text: string) => void;
}

export function useSqlDocuments(deps: SqlDocumentsDeps) {
  const {
    activeTabIdRef,
    tabsRef,
    draftSqlRef,
    sqlEditorRef,
    patchTab,
    setDraftSql,
    okFor,
    failFor,
    info,
  } = deps;

  const setSql = useCallback(
    (value: string) => {
      const id = activeTabIdRef.current;
      if (id) patchTab(id, { sql: value });
      else setDraftSql(value);
    },
    [patchTab],
  );

  /* Commit do texto com throttle. O SQL Editor é não-controlado: o modelo do
     Monaco é a fonte de verdade e `onChange` só reflete o texto no estado do
     React em lotes. Propagar a cada tecla chamava `patchTab` → `setTabs` e
     re-renderizava o App inteiro (grid, explorer, árvore de conexões), travando
     a thread principal e derrubando/desordenando teclas em máquinas Windows.
     O id da aba é capturado na tecla (não no disparo do timer) para não gravar
     o texto na aba errada após uma troca rápida de aba. */
  const applySqlCommit = useCallback(
    (pending: { id: string | null; value: string }) => {
      if (pending.id) patchTab(pending.id, { sql: pending.value });
      else setDraftSql(pending.value);
    },
    [patchTab],
  );
  /* Scheduler puro do throttle (src/editor/sqlCommit.ts). O commit pendente
     carrega o id capturado na tecla; o scheduler faz flush do pendente de outra
     aba antes de armar a nova janela. */
  const sqlCommitSchedulerRef = useRef<SqlCommitScheduler | null>(null);
  if (!sqlCommitSchedulerRef.current) {
    sqlCommitSchedulerRef.current = createSqlCommitScheduler({ apply: applySqlCommit });
  }
  /* Flush síncrono do pending: usado ao trocar de aba dentro da janela do
     throttle para não sobrescrever o commit da aba anterior. */
  const flushSqlCommit = useCallback(() => sqlCommitSchedulerRef.current!.flush(), []);
  /* Descarta o pending sem aplicar: usado ao fechar a última aba, quando o
     modelo vivo já é a fonte do rascunho. */
  const discardSqlCommit = useCallback(() => sqlCommitSchedulerRef.current!.discard(), []);
  const commitSqlThrottled = useCallback(
    (value: string) => {
      const id = activeTabIdRef.current;
      /* Scratch (sem aba): reflete o rascunho já, para a primeira aba nascer com
         o texto recém-digitado mesmo que conecte antes do throttle disparar. */
      if (!id) draftSqlRef.current = value;
      sqlCommitSchedulerRef.current!.commit({ id, value });
    },
    [],
  );
  /** Abre um .sql na aba ativa (M10). Só SQL Window: Program/DER têm modelo próprio. */
  async function openSqlFile(): Promise<void> {
    const tabId = activeTabIdRef.current;
    const tab = tabId ? tabsRef.current.find(item => item.id === tabId) : null;
    if (!tabId || !tab) {
      info('Abra uma SQL Window antes de carregar um arquivo .sql.');
      return;
    }
    if (tab.program || tab.diagram || tab.command) {
      info('Troque para uma SQL Window para abrir um arquivo .sql.');
      return;
    }
    flushSqlCommit();
    let result: any;
    try {
      result = await api().openSqlFile();
    } catch (e: any) {
      failFor(tabId, 'Falha ao abrir o arquivo SQL', e);
      return;
    }
    if (result?.canceled) return;
    if (activeTabIdRef.current !== tabId) {
      info('A aba ativa mudou — abra o arquivo novamente.');
      return;
    }
    const text = String(result.text ?? '');
    const file: SqlFileRef = {
      path: String(result.path ?? ''),
      name: String(result.name ?? sqlFileNameFromPath(result.path ?? '')),
      baseline: text,
      mtimeMs: Number(result.mtimeMs) || undefined,
    };
    const model = sqlEditorRef.current?.getModel();
    if (model) model.setValue(text);
    else setSql(text);
    patchTab(tabId, { sql: text, sqlFile: file });
    okFor(tabId, `SQL carregado de ${file.path}.`);
  }
  /** Salva a aba em arquivo; `asNew` força o diálogo Salvar como. */
  async function saveSqlForTab(tabId: string, asNew = false): Promise<boolean> {
    if (activeTabIdRef.current === tabId) flushSqlCommit();
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab || tab.program || tab.diagram || tab.command) {
      info('A aba ativa não é uma SQL Window.');
      return false;
    }
    const text = tab.sql;
    let result: any;
    try {
      result = await api().saveSqlFile({
        path: asNew ? null : tab.sqlFile?.path ?? null,
        text,
        suggestedName: tab.sqlFile?.name ?? `query-${tab.session.user || 'sql'}.sql`,
      });
    } catch (e: any) {
      failFor(tabId, 'Falha ao salvar o arquivo SQL', e);
      return false;
    }
    if (result?.canceled) return false;
    const file: SqlFileRef = {
      path: String(result.path ?? ''),
      name: String(result.name ?? sqlFileNameFromPath(result.path ?? '')),
      baseline: text,
      mtimeMs: Number(result.mtimeMs) || undefined,
    };
    patchTab(tabId, { sqlFile: file });
    okFor(tabId, `SQL salvo em ${file.path}.`);
    return true;
  }
  async function saveSqlFile(asNew = false): Promise<void> {
    const tabId = activeTabIdRef.current;
    if (!tabId) {
      info('Abra uma SQL Window antes de salvar.');
      return;
    }
    await saveSqlForTab(tabId, asNew);
  }
  /* Trampolins estáveis (keymap/Monaco registram uma vez): sempre chamam a
     versão mais recente do render, sem capturar a closure do primeiro render. */
  const openSqlFileRef = useRef(openSqlFile);
  const saveSqlFileRef = useRef(saveSqlFile);
  openSqlFileRef.current = openSqlFile;
  saveSqlFileRef.current = saveSqlFile;
  const openSqlFileStable = useCallback(() => {
    void openSqlFileRef.current();
  }, []);
  const saveSqlFileStable = useCallback((asNew = false) => {
    void saveSqlFileRef.current(asNew);
  }, []);
  useEffect(() => {
    return () => {
      sqlCommitSchedulerRef.current?.dispose();
    };
  }, []);

  return {
    setSql,
    flushSqlCommit,
    discardSqlCommit,
    commitSqlThrottled,
    openSqlFile,
    saveSqlForTab,
    saveSqlFile,
    openSqlFileStable,
    saveSqlFileStable,
  };
}
