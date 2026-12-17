import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArtConnect,
  IconAlert,
  IconCheck,
  IconChevron,
  IconCopy,
  IconCrown,
  IconDownload,
  IconFolder,
  IconFolderPlus,
  IconMore,
  IconPencil,
  IconPlug,
  IconPlus,
  IconPower,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconUnlock,
  IconUpload,
} from '../ui/icons';
import { connectionColorVar } from './colors';
import { Modal } from './Modal';
import { connectionRowAriaLabel, privilegeCrownLabel } from './privilege';
import type { FolderRecord, LayoutPayload, PublicConnection } from './types';

type Props = {
  connections: PublicConnection[];
  folders: FolderRecord[];
  activeId: string | null;
  /** Quantas abas de execução abertas por conexão (0 = desconectada). */
  tabCountById: Record<string, number>;
  session: { user: string; db: string } | null;
  errorById: Record<string, string>;
  busyId: string | null;
  /** Primeira carga do store ainda em voo: não mostrar "nenhuma conexão". */
  loading?: boolean;
  /** Recarrega o cadastro quando a lista veio vazia por falha de IPC. */
  onRetry?: () => void;
  /** Oracle Client thick indisponível: bloquear nova conexão/conectar/testar. */
  clientBlocked?: boolean;
  onNew: () => void;
  onNewInFolder: (folderId: string) => void;
  onConnect: (c: PublicConnection) => void;
  onDisconnect: (c: PublicConnection) => void;
  onTest: (c: PublicConnection) => void;
  onEdit: (c: PublicConnection) => void;
  onDuplicate: (c: PublicConnection) => void;
  onDelete: (c: PublicConnection) => void;
  onToggleFolder: (f: FolderRecord) => void;
  onRenameFolder: (f: FolderRecord) => void;
  onDeleteFolder: (f: FolderRecord) => void;
  onNewFolder: () => void;
  onLayout: (p: LayoutPayload) => void;
  onImport: () => void;
  onExport: () => void;
};

type MenuState = { kind: 'conn' | 'folder' | 'panel'; id?: string; x: number; y: number };
type DragState = { kind: 'conn' | 'folder'; id: string };
type DropState =
  | { kind: 'conn'; container: string | null; index: number; header?: boolean }
  | { kind: 'folder'; index: number }
  | null;

const PRIV_SUFFIX: Record<string, string> = { normal: '', sysdba: ' as sysdba', sysoper: ' as sysoper' };

/** Índice de inserção pela metade vertical dos itens (topo = antes, base = depois). */
function indexFromY(items: HTMLElement[], y: number): number {
  for (let i = 0; i < items.length; i++) {
    const r = items[i].getBoundingClientRect();
    if (y < r.top + r.height / 2) return i;
  }
  return items.length;
}

function directChildren(container: HTMLElement, selector: string): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(`:scope > ${selector}`)];
}

/**
 * Árvore de conexões (CONNECTIONS.md §4): duplo-clique conecta; ⋯/clique-direito abre ações.
 * Fase 2: pastas de 1 nível (colapso persistido), arrastar para mover/reordenar e filtro client-side.
 * Drag & drop sem elementos de zona: containers calculam o índice pela posição do cursor,
 * a linha de inserção é pseudo-elemento da própria linha (ritmo vertical intacto).
 */
export function ConnectionTree({
  connections,
  folders,
  activeId,
  tabCountById,
  session,
  errorById,
  busyId,
  loading = false,
  onRetry,
  clientBlocked = false,
  onNew,
  onNewInFolder,
  onConnect,
  onDisconnect,
  onTest,
  onEdit,
  onDuplicate,
  onDelete,
  onToggleFolder,
  onRenameFolder,
  onDeleteFolder,
  onNewFolder,
  onLayout,
  onImport,
  onExport,
}: Props) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [moveConn, setMoveConn] = useState<PublicConnection | null>(null);
  const [query, setQuery] = useState('');
  const [drag, setDrag] = useState<DragState | null>(null);
  const [drop, setDrop] = useState<DropState>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (ev: MouseEvent) => {
      if (menuRef.current && ev.target instanceof Node && menuRef.current.contains(ev.target)) return;
      setMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMenu(null);
    };
    const onScroll = () => setMenu(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [menu]);

  /** Navegação por setas/Home/End entre conexões e pastas visíveis. */
  function handleTreeNav(event: React.KeyboardEvent<HTMLElement>): boolean {
    const items = [
      ...document.querySelectorAll<HTMLElement>('.tree [data-tree-item="true"]'),
    ];
    if (!items.length) return false;
    const current = items.indexOf(event.currentTarget);
    let next = -1;
    if (event.key === 'ArrowDown') next = Math.min(items.length - 1, current + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, current - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    if (next < 0) return false;
    event.preventDefault();
    items[next]?.focus({ preventScroll: true });
    return true;
  }

  function menuKeyDown(event: React.KeyboardEvent<HTMLElement>): void {
    const items = [
      ...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
    ];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (event.key === 'ArrowDown') next = Math.min(items.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Escape') {
      event.preventDefault();
      setMenu(null);
      return;
    }
    if (next >= 0) {
      event.preventDefault();
      items[next]?.focus();
    }
  }

  useEffect(() => {
    if (!menu) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    first?.focus({ preventScroll: true });
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const x = Math.min(menu.x, maxLeft);
    const y = Math.min(menu.y, maxTop);
    if (x !== menu.x || y !== menu.y) {
      setMenu(current => (current ? { ...current, x, y } : current));
    }
  }, [menu]);

  function moveConnectionTo(folderId: string | null): void {
    const connection = moveConn;
    if (!connection) return;
    setMoveConn(null);
    onLayout({
      connections: [
        {
          id: connection.id,
          folderId,
          order: folderId ? childrenOf(folderId).length : rootConns.length,
        },
      ],
    });
  }

  function openMenu(kind: MenuState['kind'], id: string | null, x: number, y: number) {
    const w = 220;
    const h = 240;
    setMenu({
      kind,
      id: id ?? undefined,
      x: Math.max(8, Math.min(x, window.innerWidth - w)),
      y: Math.max(8, Math.min(y, window.innerHeight - h)),
    });
  }

  /* --------------------------- Filtro (client) --------------------------- */

  const q = query.trim().toLowerCase();
  const filtering = q.length > 0;
  const matches = (c: PublicConnection) =>
    !filtering ||
    [c.name, c.user, c.connectString].some(v => String(v ?? '').toLowerCase().includes(q));

  const childrenOf = (folderId: string | null) => connections.filter(c => (c.folderId ?? null) === folderId);
  const rootConns = childrenOf(null);
  const found = filtering ? connections.filter(matches) : [];

  /* ------------------------ Arrastar & soltar (§4) ----------------------- */

  function dragStart(kind: 'conn' | 'folder', id: string, e: React.DragEvent) {
    setMenu(null);
    setDrag({ kind, id });
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', id);
    } catch {}
  }

  function dragEnd() {
    setDrag(null);
    setDrop(null);
  }

  function performConnDrop(container: string | null, index: number) {
    const d = drag;
    setDrag(null);
    setDrop(null);
    if (!d || d.kind !== 'conn') return;
    const dragged = connections.find(c => c.id === d.id);
    if (!dragged) return;
    const list = childrenOf(container).slice();
    const cur = list.findIndex(c => c.id === d.id);
    let i = index;
    if (cur >= 0) {
      list.splice(cur, 1);
      if (cur < i) i -= 1;
    }
    list.splice(Math.max(0, Math.min(i, list.length)), 0, dragged);
    onLayout({ connections: list.map((c, idx) => ({ id: c.id, folderId: container, order: idx })) });
  }

  function performFolderDrop(index: number) {
    const d = drag;
    setDrag(null);
    setDrop(null);
    if (!d || d.kind !== 'folder') return;
    const dragged = folders.find(f => f.id === d.id);
    if (!dragged) return;
    const list = folders.slice();
    const cur = list.findIndex(f => f.id === d.id);
    let i = index;
    if (cur >= 0) {
      list.splice(cur, 1);
      if (cur < i) i -= 1;
    }
    list.splice(Math.max(0, Math.min(i, list.length)), 0, dragged);
    onLayout({ folders: list.map((f, idx) => ({ id: f.id, order: idx })) });
  }

  /** Container de conexões (corpo de pasta ou raiz): soltar entre/sobre as linhas. */
  function connDropProps(container: string | null) {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (drag?.kind !== 'conn') return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const idx = indexFromY(directChildren(e.currentTarget as HTMLElement, '.conn'), e.clientY);
        setDrop(d =>
          d && d.kind === 'conn' && d.container === container && d.index === idx && !d.header
            ? d
            : { kind: 'conn', container, index: idx },
        );
      },
      onDrop: (e: React.DragEvent) => {
        if (drag?.kind !== 'conn') return;
        e.preventDefault();
        performConnDrop(container, indexFromY(directChildren(e.currentTarget as HTMLElement, '.conn'), e.clientY));
      },
      onDragLeave: (e: React.DragEvent) => {
        const el = e.currentTarget as HTMLElement;
        const rt = e.relatedTarget as Node | null;
        if (rt && el.contains(rt)) return;
        setDrop(d => (d && d.kind === 'conn' && d.container === container ? null : d));
      },
    };
  }

  /** Área da árvore: reordenar pastas pelas metades dos blocos. */
  function folderDropProps() {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (drag?.kind !== 'folder') return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const idx = indexFromY(directChildren(e.currentTarget as HTMLElement, '.folder'), e.clientY);
        setDrop(d => (d && d.kind === 'folder' && d.index === idx ? d : { kind: 'folder', index: idx }));
      },
      onDrop: (e: React.DragEvent) => {
        if (drag?.kind !== 'folder') return;
        e.preventDefault();
        performFolderDrop(indexFromY(directChildren(e.currentTarget as HTMLElement, '.folder'), e.clientY));
      },
      onDragLeave: (e: React.DragEvent) => {
        const el = e.currentTarget as HTMLElement;
        const rt = e.relatedTarget as Node | null;
        if (rt && el.contains(rt)) return;
        setDrop(d => (d && d.kind === 'folder' ? null : d));
      },
    };
  }

  /* ------------------------------- Linhas -------------------------------- */

  function renderConn(c: PublicConnection, idx: number, container: string | null, count: number) {
    const isActive = c.id === activeId;
    const openTabs = tabCountById[c.id] ?? 0;
    const isOpen = openTabs > 0;
    const err = errorById[c.id];
    const busy = busyId === c.id;
    const crown = privilegeCrownLabel(c.privilege);
    const title = `${c.name} — ${c.user}@${c.connectString}${PRIV_SUFFIX[c.privilege] ?? ''}${
      isOpen ? ` · ${openTabs} aba(s) de execução` : ''
    }`;
    const line =
      drop?.kind === 'conn' && drop.container === container
        ? drop.index === idx
          ? 'before'
          : drop.index === count && idx === count - 1
            ? 'after'
            : null
        : null;
    return (
      <div
        className={`conn${isActive ? ' is-active' : ''}${isOpen ? ' is-open' : ''}${err ? ' conn--err' : ''}${
          drag?.kind === 'conn' && drag.id === c.id ? ' is-dragging' : ''
        }${line ? ` conn--drop-${line}` : ''}`}
        style={{ '--conn-color': connectionColorVar(c.color), '--i': Math.min(idx, 16) } as React.CSSProperties}
        role="listitem"
        tabIndex={-1}
        data-tree-item="true"
        title={title}
        aria-label={connectionRowAriaLabel({
          name: c.name,
          privilege: c.privilege,
          active: isActive,
          openTabs,
        })}
        draggable={!filtering}
        onDragStart={e => dragStart('conn', c.id, e)}
        onDragEnd={dragEnd}
        onDoubleClick={() => {
          // Duplo-clique sempre abre uma nova aba de execução: a mesma conexão
          // pode ter várias sessões simultâneas.
          if (!busy && !clientBlocked) onConnect(c);
        }}
        onKeyDown={e => {
          if (handleTreeNav(e)) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!busy && !clientBlocked) onConnect(c);
          } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault();
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openMenu('conn', c.id, rect.left + 24, rect.top + 18);
          }
        }}
        onContextMenu={e => {
          e.preventDefault();
          openMenu('conn', c.id, e.clientX, e.clientY);
        }}
      >
        <span className="conn__color" aria-hidden="true" />
        <span className="conn__main">
          <span className="conn__title">
            <span className="conn__name">{c.name}</span>
            {crown && (
              <span className="conn__crown" title={crown} role="img" aria-label={crown}>
                <IconCrown size={12} />
              </span>
            )}
          </span>
          <span className="conn__sub">
            {isActive && session
              ? `${session.user}@${session.db}`
              : isOpen
                ? `${openTabs} aba(s) de execução`
                : `${c.user}@${c.connectString}`}
          </span>
        </span>
        <span className="conn__status">
          {busy ? (
            <span className="conn__busy">…</span>
          ) : err ? (
            <span className="chip chip--warn conn__err" title={err}>
              <IconAlert size={11} />
              erro
            </span>
          ) : isOpen ? (
            <>
              {openTabs > 1 && (
                <span className="conn__tabs" title={`${openTabs} abas de execução abertas`}>
                  {openTabs}
                </span>
              )}
              <span className={`dot${isActive ? ' dot--ok' : ' dot--session'}`} aria-hidden="true" />
            </>
          ) : c.savePassword && c.passwordScheme === 'obf' ? (
            <span className="conn__lock" title="Senha guardada ofuscada — keyring do sistema indisponível">
              <IconUnlock size={13} />
            </span>
          ) : (
            <span className="dot" aria-hidden="true" />
          )}
        </span>
        <button
          type="button"
          className="btn btn--icon btn--ghost conn__more"
          aria-label={`Ações de ${c.name}`}
          title="Ações"
          onClick={e => {
            e.stopPropagation();
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openMenu('conn', c.id, r.right - 8, r.bottom + 4);
          }}
          onDoubleClick={e => e.stopPropagation()}
        >
          <IconMore />
        </button>
      </div>
    );
  }

  function renderFolder(f: FolderRecord, fi: number) {
    const kids = childrenOf(f.id);
    const openFolder = !f.collapsed;
    const headerHot = drop?.kind === 'conn' && drop.container === f.id && drop.header === true;
    const line =
      drop?.kind === 'folder'
        ? drop.index === fi
          ? 'before'
          : drop.index === folders.length && fi === folders.length - 1
            ? 'after'
            : null
        : null;
    return (
      <div
        className={`folder${drag?.kind === 'folder' && drag.id === f.id ? ' is-dragging' : ''}`}
        role="listitem"
      >
        <div
          className={`folder__head${headerHot ? ' folder__head--drop' : ''}${line ? ` folder__head--drop-${line}` : ''}`}
          role="button"
          tabIndex={-1}
          data-tree-item="true"
          aria-expanded={openFolder}
          aria-label={`Pasta ${f.name} — ${kids.length} conexão(ões)`}
          draggable={!filtering}
          onDragStart={e => dragStart('folder', f.id, e)}
          onDragEnd={dragEnd}
          onClick={() => onToggleFolder(f)}
          onKeyDown={e => {
            if (handleTreeNav(e)) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggleFolder(f);
            } else if (e.key === 'ArrowRight' && !openFolder) {
              e.preventDefault();
              onToggleFolder(f);
            } else if (e.key === 'ArrowLeft' && openFolder) {
              e.preventDefault();
              onToggleFolder(f);
            }
          }}
          onContextMenu={e => {
            e.preventDefault();
            openMenu('folder', f.id, e.clientX, e.clientY);
          }}
          onDragOver={e => {
            if (drag?.kind !== 'conn') return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDrop(d =>
              d && d.kind === 'conn' && d.container === f.id && d.index === kids.length && d.header
                ? d
                : { kind: 'conn', container: f.id, index: kids.length, header: true },
            );
          }}
          onDrop={e => {
            if (drag?.kind !== 'conn') return;
            e.preventDefault();
            performConnDrop(f.id, kids.length);
          }}
          onDragLeave={e => {
            const el = e.currentTarget as HTMLElement;
            const rt = e.relatedTarget as Node | null;
            if (rt && el.contains(rt)) return;
            setDrop(d => (d && d.kind === 'conn' && d.container === f.id && d.header ? null : d));
          }}
        >
          <span className={`folder__chev${openFolder ? ' is-open' : ''}`} aria-hidden="true">
            <IconChevron size={12} />
          </span>
          <span className="folder__name" title={f.name}>
            {f.name}
          </span>
          <span className="folder__count">{kids.length || ''}</span>
          <button
            type="button"
            className="btn btn--icon btn--ghost folder__more"
            aria-label={`Ações da pasta ${f.name}`}
            title="Ações da pasta"
            onClick={e => {
              e.stopPropagation();
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              openMenu('folder', f.id, r.right - 8, r.bottom + 4);
            }}
            onDoubleClick={e => e.stopPropagation()}
          >
            <IconMore />
          </button>
        </div>

        {openFolder && (
          <div
            className={`folder__body${
              drop?.kind === 'conn' && drop.container === f.id && !drop.header && !kids.length ? ' folder__body--drop' : ''
            }`}
            role="list"
            aria-label={`Conexões em ${f.name}`}
            {...connDropProps(f.id)}
          >
            {!kids.length && <div className="folder__empty">vazia — arraste conexões para cá</div>}
            {kids.map((c, ci) => (
              <React.Fragment key={c.id}>{renderConn(c, ci, f.id, kids.length)}</React.Fragment>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* ------------------------------ Estado vazio --------------------------- */

  if (loading && !connections.length && !folders.length) {
    return (
      <div className="empty" role="status" aria-live="polite">
        <span className="busyline" />
        <div>
          <p className="empty__title">Carregando conexões…</p>
          <p className="empty__hint">lendo o cadastro salvo neste computador</p>
        </div>
      </div>
    );
  }

  if (!connections.length && !folders.length) {
    return (
      <div className="empty">
        <div className="empty__art" aria-hidden="true">
          <ArtConnect />
        </div>
        <div>
          <p className="empty__title">Nenhuma conexão salva</p>
          <p className="empty__hint">salve os dados uma vez — depois é só duplo-clique</p>
          <div className="empty__actions">
            <button type="button" className="btn btn--primary" onClick={onNew} disabled={clientBlocked}
              title={clientBlocked ? 'Oracle Instant Client indisponível — corrija o cliente para criar conexões.' : undefined}>
              <IconPlus />
              Nova conexão
            </button>
            {onRetry && (
              <button type="button" className="btn" onClick={onRetry}>
                <IconRefresh size={13} />
                Recarregar
              </button>
            )}
            <button type="button" className="btn" onClick={onImport}>
              <IconDownload />
              Importar…
            </button>
          </div>
        </div>
      </div>
    );
  }

  const menuConn = menu?.kind === 'conn' && menu.id ? connections.find(c => c.id === menu.id) ?? null : null;
  const menuFolder = menu?.kind === 'folder' && menu.id ? folders.find(f => f.id === menu.id) ?? null : null;

  return (
    <>
      <div className="tree__toolbar">
        <label className="filter">
          <IconSearch size={13} />
          <input
            value={query}
            placeholder="filtrar conexões…"
            aria-label="Filtrar conexões"
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                setQuery('');
              }
            }}
          />
        </label>
        <button
          type="button"
          className="btn btn--icon btn--ghost"
          aria-label="Nova conexão"
          title={clientBlocked ? 'Oracle Instant Client indisponível' : 'Nova conexão'}
          onClick={onNew}
          disabled={clientBlocked}
        >
          <IconPlus />
        </button>
        <button
          type="button"
          className="btn btn--icon btn--ghost"
          aria-label="Mais ações"
          title="Mais ações"
          onClick={e => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openMenu('panel', null, r.right - 8, r.bottom + 4);
          }}
        >
          <IconMore />
        </button>
      </div>

      <div
        className="tree"
        role="list"
        tabIndex={0}
        onKeyDown={event => {
          if (event.target !== event.currentTarget) return;
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          const items = [
            ...document.querySelectorAll<HTMLElement>('.tree [data-tree-item="true"]'),
          ];
          if (!items.length) return;
          event.preventDefault();
          const target =
            event.key === 'ArrowUp' || event.key === 'End'
              ? items[items.length - 1]
              : items[0];
          target.focus({ preventScroll: true });
        }}
        {...(filtering ? {} : folderDropProps())}
      >
        {filtering ? (
          found.length ? (
            found.map((c, i) => <React.Fragment key={c.id}>{renderConn(c, i, null, found.length)}</React.Fragment>)
          ) : (
            <p className="tree__none">nada encontrado para “{query.trim()}”</p>
          )
        ) : (
          <>
            {folders.map((f, fi) => (
              <React.Fragment key={f.id}>{renderFolder(f, fi)}</React.Fragment>
            ))}
            <div
              className={`tree__root${rootConns.length ? '' : ' tree__root--empty'}${
                drag?.kind === 'conn' && !rootConns.length ? ' tree__root--hint' : ''
              }${drop?.kind === 'conn' && drop.container === null && !rootConns.length ? ' tree__root--drop' : ''}`}
              role="list"
              aria-label="Conexões sem pasta"
              {...connDropProps(null)}
            >
              {drag?.kind === 'conn' && !rootConns.length && <span className="tree__root-hint">soltar aqui para a raiz</span>}
              {rootConns.map((c, i) => (
                <React.Fragment key={c.id}>{renderConn(c, i, null, rootConns.length)}</React.Fragment>
              ))}
            </div>
          </>
        )}
      </div>

      {menu &&
        menu.kind === 'panel' &&
        createPortal(
          <div className="popmenu" ref={menuRef} style={{ left: menu.x, top: menu.y }} role="menu" onKeyDown={menuKeyDown} aria-label="Ações do painel Conexões">
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onNewFolder();
              }}
            >
              <IconFolderPlus />
              Nova pasta
            </button>
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onImport();
              }}
            >
              <IconDownload />
              Importar…
            </button>
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onExport();
              }}
            >
              <IconUpload />
              Exportar…
            </button>
          </div>,
          document.body,
        )}

      {menu &&
        menu.kind === 'folder' &&
        menuFolder &&
        createPortal(
          <div
            className="popmenu"
            ref={menuRef}
            style={{ left: menu.x, top: menu.y }}
            role="menu" onKeyDown={menuKeyDown}
            aria-label={`Ações da pasta ${menuFolder.name}`}
          >
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              disabled={clientBlocked}
              onClick={() => {
                setMenu(null);
                onNewInFolder(menuFolder.id);
              }}
            >
              <IconPlus />
              Nova conexão na pasta
            </button>
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onRenameFolder(menuFolder);
              }}
            >
              <IconPencil />
              Renomear
            </button>
            <span className="popmenu__sep" />
            <button
              type="button"
              className="popmenu__item popmenu__item--danger"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onDeleteFolder(menuFolder);
              }}
            >
              <IconTrash />
              Excluir pasta
            </button>
          </div>,
          document.body,
        )}

      {menu &&
        menu.kind === 'conn' &&
        menuConn &&
        createPortal(
          <div className="popmenu" ref={menuRef} style={{ left: menu.x, top: menu.y }} role="menu" onKeyDown={menuKeyDown} aria-label={`Ações de ${menuConn.name}`}>
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              disabled={clientBlocked || busyId === menuConn.id}
              onClick={() => {
                setMenu(null);
                onConnect(menuConn);
              }}
            >
              <IconPlug />
              {tabCountById[menuConn.id] ? 'Nova aba de execução' : 'Conectar'}
            </button>
            {tabCountById[menuConn.id] ? (
              <button
                type="button"
                className="popmenu__item"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onDisconnect(menuConn);
                }}
              >
                <IconPower />
                Desconectar
                <span className="popmenu__hint">
                  {tabCountById[menuConn.id]} aba(s)
                </span>
              </button>
            ) : null}
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              disabled={clientBlocked}
              onClick={() => {
                setMenu(null);
                onTest(menuConn);
              }}
            >
              <IconCheck />
              Testar
            </button>
            <span className="popmenu__sep" />
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onEdit(menuConn);
              }}
            >
              <IconPencil />
              Editar
            </button>
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                setMoveConn(menuConn);
              }}
            >
              <IconFolder size={13} />
              Mover para pasta…
            </button>
            <button
              type="button"
              className="popmenu__item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onDuplicate(menuConn);
              }}
            >
              <IconCopy />
              Duplicar
            </button>
            <span className="popmenu__sep" />
            <button
              type="button"
              className="popmenu__item popmenu__item--danger"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onDelete(menuConn);
              }}
            >
              <IconTrash />
              Excluir
            </button>
          </div>,
          document.body,
        )}
      {moveConn && (
        <Modal
          small
          title={`Mover "${moveConn.name}"`}
          onClose={() => setMoveConn(null)}
          footer={
            <div className="dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setMoveConn(null)}>
                Cancelar
              </button>
            </div>
          }
        >
          <p className="dialog__text">Escolha a pasta de destino:</p>
          <div className="move-list">
            <button type="button" className="move-item" onClick={() => moveConnectionTo(null)}>
              <IconFolder size={13} />
              Raiz (sem pasta)
            </button>
            {folders.map(folder => (
              <button
                type="button"
                className="move-item"
                key={folder.id}
                onClick={() => moveConnectionTo(folder.id)}
              >
                <IconFolder size={13} />
                {folder.name}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
