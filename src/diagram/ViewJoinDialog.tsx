/** Popup do Modelo de uma view referenciada. Mantém uma pilha de navegação e
    um cache em memória; Voltar não refaz a busca. */

import React, { useEffect, useState } from 'react';
import { Modal } from '../connections/Modal';
import { JoinModelPanel } from '../results/JoinModelPanel';
import type { ViewJoinGraph, ViewJoinLink } from './types';
import { discardLoading, type ViewJoinCache } from './viewJoinCache';
import {
  currentView,
  popView,
  pushView,
  viewKey,
  type ViewJoinStack,
  type ViewRef,
} from './viewJoinNav';

export type ViewJoinDialogProps = {
  tabId: string;
  initial: ViewRef;
  loadGraph: (
    owner: string,
    name: string,
  ) => Promise<
    { ok: true; graph: ViewJoinGraph } | { ok: false; error: string }
  >;
  onClose: () => void;
};

export function ViewJoinDialog({
  tabId,
  initial,
  loadGraph,
  onClose,
}: ViewJoinDialogProps): JSX.Element {
  const [nav, setNav] = useState<ViewJoinStack>({
    stack: [initial],
    index: 0,
  });
  const [cache, setCache] = useState<ViewJoinCache>({});
  const [retryToken, setRetryToken] = useState(0);
  const current = currentView(nav);
  const key = viewKey(current);
  const entry = cache[key];

  useEffect(() => {
    if (cache[key]) return;
    let cancelled = false;
    setCache(previous => ({
      ...previous,
      [key]: previous[key] ?? { loading: true },
    }));
    loadGraph(current.owner, current.name)
      .then(result => {
        if (cancelled) return;
        setCache(previous => ({
          ...previous,
          [key]: result.ok
            ? { loading: false, graph: result.graph }
            : { loading: false, error: result.error },
        }));
      })
      .catch((error: any) => {
        if (cancelled) return;
        setCache(previous => ({
          ...previous,
          [key]: {
            loading: false,
            error: String(error?.message ?? error),
          },
        }));
      });
    return () => {
      cancelled = true;
      /* Voltar/fechar durante a busca: não deixar `loading` preso no cache;
         a próxima visita refaz a consulta. */
      setCache(previous => discardLoading(previous, key));
    };
    /* `entry`/`cache`/`loadGraph` mudam de identidade a cada render do App;
       incluí-los aqui cancelava a busca assim que o cache virava `loading`.
       O efeito só depende da view atual e do retry. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, retryToken]);

  function openView(link: ViewJoinLink): void {
    setNav(previous => pushView(previous, link));
  }

  function retry(): void {
    setCache(previous => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
    setRetryToken(token => token + 1);
  }

  const breadcrumb = nav.stack
    .slice(0, nav.index + 1)
    .map(ref => `${ref.owner}.${ref.name}`)
    .join(' › ');

  return (
    <Modal
      title={`Modelo — ${current.owner}.${current.name}`}
      onClose={onClose}
      className="dialog--join-model"
    >
      <div className="join-popup__nav" data-tab={tabId}>
        {nav.index > 0 && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setNav(previous => popView(previous))}
          >
            Voltar
          </button>
        )}
        <span className="join-popup__breadcrumb" title={breadcrumb}>
          {breadcrumb}
        </span>
      </div>
      {nav.blocked && (
        <div className="notice notice--warn join-popup__notice" role="status">
          {nav.blocked === 'cycle'
            ? 'Esta view já está no caminho atual.'
            : 'Limite de 16 views no caminho do popup.'}
        </div>
      )}
      <div className="join-popup__body">
        <JoinModelPanel
          owner={current.owner}
          name={current.name}
          graph={entry?.graph ?? null}
          loading={entry?.loading ?? true}
          error={entry?.error ?? null}
          onOpenView={openView}
          onRetry={retry}
        />
      </div>
    </Modal>
  );
}
