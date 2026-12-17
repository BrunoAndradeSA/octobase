/* Sidebar de Conexões — extraído do App (plano estado-por-aba, Task 3).
   React.memo: os dados vêm como props de identidade estável (patchTab não os
   muda) e o tabCountById é assinado por seletor com igualdade de CONTEÚDO —
   no App o useMemo tem deps [tabs] e recriava o objeto a cada patchTab,
   derrotando o memo. Os handlers do App são majoritariamente `function`
   declaradas (identidade nova por render): chegam aqui como trampolines
   estáveis sobre um ref sincronizado a cada render (padrão runRef). */
import { memo, type CSSProperties } from 'react';
import { ConnectionTree } from './ConnectionTree';
import { IconPlug } from '../ui/icons';
import { activeTabOfState, sameShallowFields, useTabsSelector } from '../state/useTabs';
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
}

type Props = {
  connections: PublicConnection[];
  folders: FolderRecord[];
  clientBlocked: boolean;
  errorById: Record<string, string>;
  busyId: string | null;
  /** Primeira carga do store ainda em voo. */
  loading?: boolean;
  /** Contagem por conexão vinda do App (fonte única, sem seletor O(n) aqui). */
  tabCountById: Record<string, number>;
  actions: ConnectionActions;
};

function ConnectionSidebarInner({
  connections,
  folders,
  clientBlocked,
  errorById,
  busyId,
  loading = false,
  tabCountById,
  actions,
}: Props) {
  renderProbe.bump('ConnectionSidebar');
  /* Aba ativa por um único seletor com igualdade de campos. */
  const { activeId, session } = useTabsSelector(s => {
    const tab = activeTabOfState(s);
    return {
      activeId: tab?.connectionId ?? null,
      session: tab?.session ?? null,
    };
  }, sameShallowFields);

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
          activeId={activeId}
          clientBlocked={clientBlocked}
          tabCountById={tabCountById}
          session={session}
          errorById={errorById}
          busyId={busyId}
          loading={loading}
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
