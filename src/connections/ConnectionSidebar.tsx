/* Sidebar de Conexões — extraído do App (plano estado-por-aba, Task 3).
   React.memo: os dados vêm como props de identidade estável (patchTab não os
   muda) e a lista de abas é assinada por seletor com igualdade de CONTEÚDO —
   assim as abas verticais só re-renderizam quando algo visível muda. Os
   handlers do App são majoritariamente `function` declaradas (identidade nova
   por render): chegam aqui como trampolines estáveis sobre um ref sincronizado
   a cada render (padrão runRef). */
import { memo, type CSSProperties } from 'react';
import { ConnectionTree } from './ConnectionTree';
import { IconPlug } from '../ui/icons';
import { useTabsSelector } from '../state/useTabs';
import { sameSessionTabsForBar } from '../sessions/SessionTabBar';
import { renderProbe } from '../debug/renderMetrics';
import type { FolderRecord, LayoutPayload, PublicConnection } from './types';


/** Ações do App com identidade estável (ver connectionActions no App). */
export interface ConnectionActions {
  newDialog: (folderId?: string | null) => void;
  connect: (c: PublicConnection) => void;
  disconnect: (c: PublicConnection) => void;
  test: (c: PublicConnection) => void;
  edit: (c: PublicConnection) => void;
  duplicate: (c: PublicConnection) => void;
  delete: (c: PublicConnection) => void;
  toggleFolder: (f: FolderRecord) => void;
  renameFolder: (f: FolderRecord) => void;
  deleteFolder: (f: FolderRecord) => void;
  newFolder: () => void;
  layout: (p: LayoutPayload) => void;
  importList: () => void;
  exportList: () => void;
  /** Recarrega o cadastro do main (retry do estado vazio/erro). */
  reload: () => void;
  /** Ativa uma aba de sessão pelo id (abas verticais na árvore). */
  selectTab: (tabId: string) => void;
  /** Fecha uma aba de sessão pelo id (com as guardas do App). */
  closeTab: (tabId: string) => void;
  /** Reordena abas (índice global no array de abas). */
  reorderTab: (tabId: string, toIndex: number) => void;
}

type Props = {
  connections: PublicConnection[];
  folders: FolderRecord[];
  clientBlocked: boolean;
  errorById: Record<string, string>;
  busyId: string | null;
  /** Primeira carga do store ainda em voo. */
  loading?: boolean;
  actions: ConnectionActions;
};

function ConnectionSidebarInner({
  connections,
  folders,
  clientBlocked,
  errorById,
  busyId,
  loading = false,
  actions,
}: Props) {
  renderProbe.bump('ConnectionSidebar');
  /* Lista de abas (campos visíveis) e ativa: alimentam as abas verticais
     dentro da árvore de conexões. */
  const tabs = useTabsSelector(s => s.tabs, sameSessionTabsForBar);
  const activeTabId = useTabsSelector(s => s.activeTabId);

  return (
    <section className="panel" style={{ '--i': 0 } as CSSProperties}>
      <header className="panel__head">
        <div className="panel__titles">
          <IconPlug />
          <span className="panel__title">Conexões</span>
        </div>
        <span className="panel__meta">
          {folders.length ? `${folders.length} pasta(s) · ${connections.length}` : `${connections.length}`}
        </span>
      </header>
      <div className="panel__body panel__body--tree">
        <ConnectionTree
          connections={connections}
          folders={folders}
          tabs={tabs}
          activeTabId={activeTabId}
          clientBlocked={clientBlocked}
          errorById={errorById}
          busyId={busyId}
          loading={loading}
          onSelectTab={actions.selectTab}
          onCloseTab={actions.closeTab}
          onReorderTab={actions.reorderTab}
          onRetry={actions.reload}
          onNew={() => actions.newDialog()}
          onNewInFolder={folderId => actions.newDialog(folderId)}
          onConnect={actions.connect}
          onDisconnect={actions.disconnect}
          onTest={actions.test}
          onEdit={actions.edit}
          onDuplicate={actions.duplicate}
          onDelete={actions.delete}
          onToggleFolder={actions.toggleFolder}
          onRenameFolder={actions.renameFolder}
          onDeleteFolder={actions.deleteFolder}
          onNewFolder={actions.newFolder}
          onLayout={actions.layout}
          onImport={actions.importList}
          onExport={actions.exportList}
        />
      </div>
    </section>
  );
}

export const ConnectionSidebar = memo(ConnectionSidebarInner);
