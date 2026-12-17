/* Chrome do App: ações da topbar, status bar e painel lateral (Conexões,
   Explorer, DER). Extraído do App.tsx no G1. */
import React from 'react';
import type { OracleClientStatus, Status } from './types';
import type { PublicConnection } from '../connections/types';
import { connectionColorVar } from '../connections/colors';
import { debugSubprogramLabel } from '../debug/programDebug';
import { DiagramInfoPanel } from '../diagram/DiagramInfoPanel';
import { ExplorerPanel, type ExplorerActions } from '../explorer/ExplorerPanel';
import { lastSqlTabForConnection } from '../sessions/tabOrder';
import { tabStore } from '../state/appStore';
import { useActiveTabField, useTabsSelector } from '../state/useTabs';
import { IconBug, IconCheck, IconUndo } from '../ui/icons';

export function TopbarActions({
  commitRef,
  rollbackRef,
}: {
  commitRef: { current: () => void | Promise<void> };
  rollbackRef: { current: () => void | Promise<void> };
}) {
  const hasTab = useActiveTabField(t => Boolean(t));
  const txPending = useActiveTabField(t => Boolean(t?.txPending));
  const serverKilled = useActiveTabField(t => Boolean(t?.serverKilled));
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const session = useActiveTabField(t => t?.session ?? null);
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  return (
    <>
    <button
      className={`btn btn--ghost btn--ok${txPending ? ' is-pending' : ''}`}
      onClick={() => void commitRef.current()}
      disabled={!hasTab || programActive || diagramActive || serverKilled}
      title={
        diagramActive
          ? 'Modelo é somente leitura; Commit/Rollback ficam nas abas SQL.'
          : programActive
          ? 'Program Window usa uma sessão própria de compilação; Commit/Rollback ficam nas abas SQL.'
          : serverKilled
            ? 'Sessão encerrada pelo servidor — abra uma nova aba.'
            : `Commit da transação da aba ativa${
              hasTab ? ` (${connectionName} · ${session?.user ?? ''}@${session?.db ?? ''})` : ''
            }${txPending ? ' · alterações pendentes' : ''}`
      }
    >
      <IconCheck />
      Commit
    </button>
    <button
      className={`btn btn--ghost${txPending ? ' is-pending' : ''}`}
      onClick={() => void rollbackRef.current()}
      disabled={!hasTab || programActive || diagramActive || serverKilled}
      title={
        diagramActive
          ? 'Modelo é somente leitura; Commit/Rollback ficam nas abas SQL.'
          : programActive
          ? 'Program Window usa uma sessão própria de compilação; Commit/Rollback ficam nas abas SQL.'
          : serverKilled
            ? 'Sessão encerrada pelo servidor — abra uma nova aba.'
            : `Rollback da transação da aba ativa${
              hasTab ? ` (${connectionName})` : ''
            }${txPending ? ' · alterações pendentes' : ''}`
      }
    >
      <IconUndo />
      Rollback
    </button>
    </>
  );
}

/* Rodapé (status + chips) — seleciona o que exibe; o status global vem do
   App (estado próprio). patchTab de status re-renderiza SÓ este componente. */
export function StatusBar({
  globalStatus,
  oracleClient,
}: {
  globalStatus: Status;
  oracleClient: OracleClientStatus | null;
}) {
  const tabStatus = useActiveTabField(t => t?.status);
  const status = tabStatus ?? globalStatus;
  const hasTab = useActiveTabField(t => Boolean(t));
  const session = useActiveTabField(t => t?.session ?? null);
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const color = useActiveTabField(t => t?.color);
  const sessionColor = color ? connectionColorVar(color) : 'var(--accent)';
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  const commandActive = useActiveTabField(t => Boolean(t?.command));
  const diagramOwner = useActiveTabField(t => t?.diagram?.owner ?? null);
  const debug = useActiveTabField(t => t?.debug ?? null);
  const debugActive = Boolean(
    debug &&
      debug.status !== 'ended' &&
      (debug.status !== 'error' || Boolean(debug.debugId)),
  );
  const tabCount = useTabsSelector(s => s.tabs.length);
  return (
    <footer className="statusbar">
      <div className="statusbar__status">
        <span className={`dot dot--${status.tone === 'neutral' ? 'neutral' : status.tone}`} aria-hidden="true" />
        <span className="statusbar__text" role="status" aria-live="polite" title={status.text}>
          {status.text}
        </span>
      </div>
      <div className="statusbar__meta">
        {session && hasTab ? (
          <span
            className="chip chip--session"
            style={{ '--session-color': sessionColor } as React.CSSProperties}
            title={`${connectionName} · sessão da aba ativa`}
          >
            <span className="dot dot--session" aria-hidden="true" />
            {connectionName} · {session.user}@{session.db}
          </span>
        ) : (
          <span className="chip">offline</span>
        )}
        {programActive && <span className="chip chip--accent">Program Window</span>}
        {commandActive && <span className="chip chip--accent">Command Window</span>}
        {diagramActive && diagramOwner && (
          <span
            className="chip chip--accent"
            title={`Modelo de ${diagramOwner} — somente leitura`}
          >
            Modelo: {diagramOwner}
          </span>
        )}
        {debug && debugActive && (
          <span
            className="chip chip--debug"
            title={`Debug: ${debug.owner}.${debug.name}${
              debugSubprogramLabel(debug)
                ? ` · ${debugSubprogramLabel(debug)}`
                : ''
            }`}
          >
            <IconBug size={12} />
            Debug: {debug.owner}.{debug.name}
          </span>
        )}
        {tabCount > 0 && <span className="chip">{tabCount} aba(s)</span>}
        <span className={`chip ${oracleClient?.ok ? 'chip--ok' : 'chip--accent'}`}>
          {oracleClient?.ok ? 'thick' : oracleClient ? 'client off' : 'thick…'}
        </span>
      </div>
    </footer>
  );
}


/* Sidebar secundária: com a aba ativa em modo DER mostra o detalhe do modelo;
   caso contrário, o Explorer. Seletores por aba — patchTab alheio não muda nada
   aqui (Task 7 do plano estado-por-aba). */
export function SidebarPanels({
  clientBlocked,
  setObjType,
  explorerBulk,
  lastUsedConnection,
  openConnection,
  selectDiagramTable,
  actions,
}: {
  clientBlocked: boolean;
  setObjType: (value: string) => void;
  explorerBulk: boolean;
  lastUsedConnection: PublicConnection | null;
  openConnection: (id: string) => void;
  selectDiagramTable: (id: string, name: string | null, focus: boolean) => void;
  actions: ExplorerActions;
}) {
  const diagramActive = useActiveTabField(t => Boolean(t?.diagram));
  const diagram = useActiveTabField(t => t?.diagram ?? null);
  const diagramConnectionId = useActiveTabField(t => t?.connectionId ?? null);
  const connectionName = useActiveTabField(t => t?.connectionName ?? '');
  const tabId = useTabsSelector(s => s.activeTabId);
  const sqlTabId = useTabsSelector(s => {
    const cur = s.tabs.find(t => t.id === s.activeTabId);
    if (!cur) return null;
    return lastSqlTabForConnection(s.tabs, cur.connectionId)?.id ?? null;
  });
  if (!diagramActive || !diagram) {
    return (
      <ExplorerPanel
        clientBlocked={clientBlocked}
        setObjType={setObjType}
        explorerBulk={explorerBulk}
        lastUsedConnection={lastUsedConnection}
        openConnection={openConnection}
        actions={actions}
      />
    );
  }
  return (
    <DiagramInfoPanel
      owner={diagram.owner}
      connectionName={connectionName}
      diagram={diagram}
      onSelect={name => tabId && selectDiagramTable(tabId, name, true)}
      onFocusTable={name => tabId && selectDiagramTable(tabId, name, true)}
      onOpenSql={() => {
        if (sqlTabId) tabStore.setActiveTabId(sqlTabId);
        else if (diagramConnectionId) void openConnection(diagramConnectionId);
      }}
    />
  );
}

/* Barra de abas de execução — assinante da lista de abas (Task 7). O
   SessionTabBar tem comparador próprio e ignora handlers instáveis. */
