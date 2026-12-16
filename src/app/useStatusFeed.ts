/* Status por aba/global: ok/info/fail com fallback para a status bar quando
   não há aba ativa. Extraído do App.tsx no G1. */
import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { PatchTab, Status } from './types';
import { ipcMessage } from './helpers';

export interface StatusFeedDeps {
  activeTabIdRef: { current: string | null };
  patchTab: PatchTab;
  setGlobalStatus: Dispatch<SetStateAction<Status>>;
}

export function useStatusFeed({
  activeTabIdRef,
  patchTab,
  setGlobalStatus,
}: StatusFeedDeps) {
const okFor = useCallback(
  (id: string, text: string) => patchTab(id, { status: { tone: 'ok', text }, lastError: null }),
  [patchTab],
);
const infoFor = useCallback(
  (id: string, text: string) => patchTab(id, { status: { tone: 'neutral', text } }),
  [patchTab],
);
/** Alerta de alteração externa no .sql, sem sobrescrever/descartar sozinho. */
const noteExternalSqlChange = useCallback(
  (tabId: string, name: string, mtimeMs: number | null) => {
    if (mtimeMs == null) {
      infoFor(
        tabId,
        `O arquivo ${name} foi removido do disco — salve para recriá-lo ou abra outro arquivo.`,
      );
      return;
    }
    infoFor(
      tabId,
      `O arquivo ${name} foi alterado no disco — abra novamente (Ctrl+O) para recarregar ou salve para sobrescrever.`,
    );
    /* Marca o mtime visto: o alerta não se repete a cada foco/evento. */
    patchTab(tabId, current =>
      current.sqlFile ? { sqlFile: { ...current.sqlFile, mtimeMs } } : {},
    );
  },
  [infoFor, patchTab],
);
const failFor = useCallback(
  (id: string, prefix: string, e: any) => {
    const msg = ipcMessage(e);
    patchTab(id, { status: { tone: 'danger', text: `${prefix}: ${msg}` }, lastError: msg });
  },
  [patchTab],
);
const ok = useCallback(
  (text: string) => {
    const id = activeTabIdRef.current;
    if (id) okFor(id, text);
    else setGlobalStatus({ tone: 'ok', text });
  },
  [okFor, activeTabIdRef, setGlobalStatus],
);
const info = useCallback(
  (text: string) => {
    const id = activeTabIdRef.current;
    if (id) infoFor(id, text);
    else setGlobalStatus({ tone: 'neutral', text });
  },
  [infoFor, activeTabIdRef, setGlobalStatus],
);
const fail = useCallback(
  (prefix: string, e: any, tabId?: string | null) => {
    /* Conexão/CRUD não pertencem à aba ativa: sem tabId explícito, o erro vai
       para a status global e não aparece na aba errada após uma troca. */
    if (tabId) failFor(tabId, prefix, e);
    else {
      const msg = ipcMessage(e);
      setGlobalStatus({ tone: 'danger', text: `${prefix}: ${msg}` });
    }
  },
  [failFor, setGlobalStatus],
);

/* Alteração externa do .sql: o watcher do main é o caminho principal; o foco
   da janela continua como fallback (fs.watch pode falhar em alguns mounts). */

  return { okFor, infoFor, noteExternalSqlChange, failFor, ok, info, fail };
}
