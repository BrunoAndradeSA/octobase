/* Barra de abas de sessão: reordenação, indicadores de transação/debug e
   fechamento. Extraída do App.tsx no G1. */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionTab } from '../app/types';
import { connectionColorVar } from '../connections/colors';
import { privilegeCrownLabel } from '../connections/privilege';
import { debugSubprogramLabel } from '../debug/programDebug';
import { isSqlDocumentDirty, sqlDocumentLabel } from '../editor/sqlDocument';
import { programHasDirtyUnits } from '../services/programDocument';
import { insertionIndex, sqlOrdinals } from './tabOrder';
import { IconAlert, IconBug, IconChevronLeft, IconChevronRight, IconCrown, IconTerminal } from '../ui/icons';

function tabClock(epoch: number | null | undefined): string {
  if (!epoch || !Number.isFinite(epoch)) return '';
  const date = new Date(epoch);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Igualdade do que a barra realmente desenha: usada pelo memo da barra e pelo
    seletor da montagem, que assim não re-renderiza a cada patch de aba. */
export function sameSessionTabsForBar(a: SessionTab[], b: SessionTab[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    const sqlDirtyA = Boolean(left.sqlFile && left.sql !== left.sqlFile.baseline);
    const sqlDirtyB = Boolean(right.sqlFile && right.sql !== right.sqlFile.baseline);
    if (
      left.sqlFile?.name !== right.sqlFile?.name ||
      sqlDirtyA !== sqlDirtyB ||
      left.id !== right.id ||
      left.connectionName !== right.connectionName ||
      left.color !== right.color ||
      left.privilege !== right.privilege ||
      left.serverKilled !== right.serverKilled ||
      left.txPending !== right.txPending ||
      left.session.user !== right.session.user ||
      left.session.db !== right.session.db ||
      Boolean(left.command) !== Boolean(right.command)
    ) {
      return false;
    }
    if (Boolean(left.program) !== Boolean(right.program)) return false;
    if (left.program && right.program) {
      if (
        left.program.owner !== right.program.owner ||
        left.program.name !== right.program.name ||
        left.program.type !== right.program.type ||
        left.program.unitIdx !== right.program.unitIdx ||
        programHasDirtyUnits(left.program) !== programHasDirtyUnits(right.program)
      ) {
        return false;
      }
    }
    if (Boolean(left.diagram) !== Boolean(right.diagram)) return false;
    if (left.diagram && right.diagram) {
      if (
        left.diagram.owner !== right.diagram.owner ||
        left.diagram.stale !== right.diagram.stale ||
        left.diagram.loading !== right.diagram.loading ||
        left.diagram.error !== right.diagram.error ||
        left.diagram.fetchedAt !== right.diagram.fetchedAt ||
        (left.diagram.data?.tables.length ?? -1) !== (right.diagram.data?.tables.length ?? -1) ||
        (left.diagram.data?.relations.length ?? -1) !== (right.diagram.data?.relations.length ?? -1)
      ) {
        return false;
      }
    }
    if (Boolean(left.debug) !== Boolean(right.debug)) return false;
    if (left.debug && right.debug) {
      if (
        left.debug.status !== right.debug.status ||
        left.debug.owner !== right.debug.owner ||
        left.debug.name !== right.debug.name ||
        left.debug.subprogram !== right.debug.subprogram ||
        left.debug.overload !== right.debug.overload
      ) {
        return false;
      }
    }
  }
  return true;
}

export const SessionTabBar = React.memo(
  function SessionTabBar({
    tabs,
    activeId,
    canAdd,
    inline = false,
    onPick,
    onClose,
    onNew,
    onNewCommand,
    onReorder,
  }: {
    tabs: SessionTab[];
    activeId: string | null;
    canAdd: boolean;
    /** Modo inline (topbar da SQL Window): chip compacto, sem linha própria. */
    inline?: boolean;
    onPick: (id: string) => void;
    onClose: (id: string) => void;
    onNew: () => void;
    onNewCommand: () => void;
    onReorder: (id: string, toIndex: number) => void;
  }) {
  /* O ordinal #N é das SQL Windows; Program Windows são identificados pelo
     objeto e o DER pelo próprio rótulo. A cor do dot/filete continua sendo a
     da conexão. */
  const sqlCount = new Map<string, number>();
  for (const tab of tabs) {
    if (tab.program || tab.diagram || tab.command) continue;
    sqlCount.set(tab.connectionId, (sqlCount.get(tab.connectionId) ?? 0) + 1);
  }
  const sqlOrdinal = sqlOrdinals(tabs);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  /** Último X do cursor: o autoscroll nativo rola sem emitir `dragover`. */
  const dragXRef = useRef(0);
  /** Foco após reordenar/ativar por seta (o nó pode ser recriado no render). */
  const targetTabFocusRef = useRef<HTMLElement | null>(null);
  const focusRafRef = useRef<number | null>(null);
  const tabsContainerRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollArrows = () => {
    const el = tabsContainerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  };
  useLayoutEffect(() => {
    const el = tabsContainerRef.current;
    if (el) {
      const active = el.querySelector<HTMLElement>('.sessiontab.is-active');
      if (active) {
        const box = el.getBoundingClientRect();
        const rect = active.getBoundingClientRect();
        if (rect.left < box.left) el.scrollLeft -= box.left - rect.left + 8;
        else if (rect.right > box.right) el.scrollLeft += rect.right - box.right + 8;
      }
    }
    updateScrollArrows();
  }, [tabs, activeId]);
  useEffect(() => {
    const el = tabsContainerRef.current;
    const observer =
      typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(updateScrollArrows) : null;
    if (el && observer) observer.observe(el);
    window.addEventListener('resize', updateScrollArrows);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateScrollArrows);
    };
  }, []);

  const scrollStrip = (direction: -1 | 1) => {
    const el = tabsContainerRef.current;
    if (!el) return;
    const delta = direction * Math.max(120, Math.round(el.clientWidth * 0.7));
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: delta, behavior: 'smooth' });
    } else {
      el.scrollLeft += delta;
      updateScrollArrows();
    }
  };
  useEffect(
    () => () => {
      if (focusRafRef.current !== null) cancelAnimationFrame(focusRafRef.current);
    },
    [],
  );

  function resetDrag() {
    setDragId(null);
    setDropIndex(null);
  }

  function tabMidpoints(container: HTMLElement): number[] {
    return [...container.querySelectorAll<HTMLElement>(':scope > .sessiontab')].map(el => {
      const rect = el.getBoundingClientRect();
      return rect.left + rect.width / 2;
    });
  }

  function startDrag(tabId: string, e: React.DragEvent<HTMLElement>) {
    setDragId(tabId);
    setDropIndex(null);
    e.dataTransfer.effectAllowed = 'move';
    try {
      /* MIME próprio: soltar fora da barra (inclusive no editor) não insere texto. */
      e.dataTransfer.setData('application/x-octobase-session', tabId);
    } catch {}
  }

  function dragOverTabs(e: React.DragEvent<HTMLDivElement>) {
    if (!dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    dragXRef.current = e.clientX;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    if (e.clientX < rect.left + 28) el.scrollLeft -= 14;
    else if (e.clientX > rect.right - 28) el.scrollLeft += 14;
    const index = insertionIndex(tabMidpoints(el), e.clientX);
    setDropIndex(current => (current === index ? current : index));
  }

  /** O autoscroll nativo rola a barra sem `dragover`: recalcula com o último X. */
  function scrollTabs(e: React.UIEvent<HTMLDivElement>) {
    updateScrollArrows();
    if (!dragId) return;
    const index = insertionIndex(tabMidpoints(e.currentTarget), dragXRef.current);
    setDropIndex(current => (current === index ? current : index));
  }

  function dropTabs(e: React.DragEvent<HTMLDivElement>) {
    if (!dragId) return;
    e.preventDefault();
    const index = insertionIndex(tabMidpoints(e.currentTarget), e.clientX);
    onReorder(dragId, index);
    resetDrag();
  }

  function leaveTabs(e: React.DragEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const related = e.relatedTarget as Node | null;
    if (related && el.contains(related)) return;
    setDropIndex(null);
  }

  function tabButtons(from: HTMLElement): HTMLElement[] {
    const list = from.closest('.sessionbar__tabs');
    return list ? [...list.querySelectorAll<HTMLElement>('[role="tab"]')] : [];
  }

  function focusTabAt(from: HTMLElement, index: number) {
    const buttons = tabButtons(from);
    if (!buttons.length) return;
    const nextIndex = (index + buttons.length) % buttons.length;
    targetTabFocusRef.current = buttons[nextIndex] ?? null;
    onPick(tabs[(index + tabs.length) % tabs.length]?.id ?? tabs[0].id);
    if (focusRafRef.current !== null) cancelAnimationFrame(focusRafRef.current);
    focusRafRef.current = requestAnimationFrame(() => {
      focusRafRef.current = null;
      targetTabFocusRef.current?.focus({ preventScroll: true });
    });
  }

  function onTabKeyDown(event: React.KeyboardEvent<HTMLElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusTabAt(event.currentTarget, index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusTabAt(event.currentTarget, index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusTabAt(event.currentTarget, 0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusTabAt(event.currentTarget, tabs.length - 1);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      onClose(tabs[index].id);
    }
  }

  return (
    <div className={`sessionbar${inline ? ' sessionbar--inline' : ''}`}>
      {canScrollLeft && (
        <button
          type="button"
          className="sessionbar__arrow"
          aria-label="Rolar abas para a esquerda"
          title="Rolar abas para a esquerda"
          onClick={() => scrollStrip(-1)}
        >
          <IconChevronLeft size={13} />
        </button>
      )}
      <div
        className="sessionbar__tabs"
        ref={tabsContainerRef}
        role="tablist"
        aria-label="Abas de execução"
        onDragOver={dragOverTabs}
        onDrop={dropTabs}
        onDragLeave={leaveTabs}
        onScroll={scrollTabs}
      >
        {tabs.map((tab, i) => {
          const isProgram = Boolean(tab.program);
          const isDiagram = Boolean(tab.diagram);
          const isCommand = Boolean(tab.command);
          const ordinal = sqlOrdinal.get(tab.id) ?? 0;
          const multiple = (sqlCount.get(tab.connectionId) ?? 0) > 1;
          const sqlDirty =
            !isProgram && !isDiagram && !isCommand && isSqlDocumentDirty(tab.sql, tab.sqlFile);
          const label = isDiagram
            ? 'Modelo'
            : isProgram
              ? tab.program!.name
              : isCommand
                ? 'Command'
                : sqlDocumentLabel(tab.sqlFile, tab.connectionName);
          const crown = privilegeCrownLabel(tab.privilege);
          const serverKilled = Boolean(tab.serverKilled);
          const debugVisible = Boolean(
            isProgram &&
              tab.debug &&
              tab.debug.status !== 'ended' &&
              tab.debug.status !== 'error',
          );
          const debugLabel = debugVisible && tab.debug ? debugSubprogramLabel(tab.debug) : '';
          const diagramClock = isDiagram ? tabClock(tab.diagram?.fetchedAt) : '';
          const title = isDiagram && tab.diagram
            ? `Modelo — ${tab.diagram.owner}@${tab.session.db}${
                tab.diagram.data
                  ? ` · ${tab.diagram.data.tables.length} tabelas · ${tab.diagram.data.relations.length} relações`
                  : ''
              }${diagramClock ? ` · ${diagramClock}` : ''}${
                tab.diagram.stale ? ' · desatualizado' : ''
              }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`
            : isProgram
            ? `${tab.program!.owner}.${tab.program!.name} (${tab.program!.type}) — ${tab.connectionName} · Program Window${
                debugVisible ? ` · Debug${debugLabel ? `: ${debugLabel}` : ''}` : ''
              }${programHasDirtyUnits(tab.program) ? ' · alterado, não compilado' : ''}${
                serverKilled ? ' · conexão encerrada pelo servidor' : ''
              }`
            : isCommand
            ? `${tab.connectionName} — ${tab.session.user}@${tab.session.db} · Command Window${
                tab.txPending ? ' · transação pendente' : ''
              }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`
            : `${tab.connectionName} — ${tab.session.user}@${tab.session.db}${
                tab.sqlFile ? ` · ${tab.sqlFile.name}${sqlDirty ? ' *' : ''}` : ''
              }${multiple ? ` · aba ${ordinal}` : ''}${
                tab.txPending ? ' · transação pendente' : ''
              }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`;
          return (
            <div
              key={tab.id}
              data-session-id={tab.id}
              className={`sessiontab${tab.id === activeId ? ' is-active' : ''}${tab.txPending ? ' is-tx' : ''}${
                isProgram && programHasDirtyUnits(tab.program) ? ' is-dirty' : ''
              }${debugVisible ? ' is-debug' : ''}${serverKilled ? ' is-server-killed' : ''}${
                dragId === tab.id ? ' is-dragging' : ''
              }${dropIndex === i ? ' has-drop-before' : ''}${
                dropIndex === tabs.length && i === tabs.length - 1 ? ' has-drop-after' : ''
              }`}
              style={{ '--conn-color': connectionColorVar(tab.color) } as React.CSSProperties}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeId}
                tabIndex={tab.id === activeId ? 0 : -1}
                className="sessiontab__main"
                draggable
                onDragStart={e => startDrag(tab.id, e)}
                onDragEnd={resetDrag}
                onClick={() => onPick(tab.id)}
                onKeyDown={event => onTabKeyDown(event, i)}
                title={title}
              >
                <span className="sessiontab__dot" aria-hidden="true" />
                <span className="sessiontab__name">{label}</span>
                {sqlDirty && (
                  <span
                    className="sessiontab__dirty"
                    title="SQL alterado, não salvo em arquivo"
                    aria-label="SQL alterado, não salvo em arquivo"
                  >
                    *
                  </span>
                )}
                {crown && (
                  <span className="sessiontab__crown" title={crown} role="img" aria-label={crown}>
                    <IconCrown size={12} />
                  </span>
                )}
                {debugVisible && tab.debug && (
                  <span
                    className="sessiontab__debug"
                    title={`Debug: ${tab.program!.owner}.${tab.program!.name}${debugLabel ? ` · ${debugLabel}` : ''}`}
                    aria-label="Modo debug"
                  >
                    <IconBug size={12} />
                  </span>
                )}
                {!isProgram && !isDiagram && !isCommand && multiple && <span className="sessiontab__ord">#{ordinal}</span>}
                {serverKilled ? (
                  <span className="sessiontab__killed" title="Conexão encerrada pelo servidor">
                    <IconAlert size={11} />
                    encerrada
                  </span>
                ) : (
                  <span className="sessiontab__meta">
                    {isProgram
                      ? tab.program!.type
                      : isDiagram
                        ? `${tab.diagram!.owner}@${tab.session.db}`
                        : `${tab.session.user}@${tab.session.db}`}
                  </span>
                )}
                {tab.txPending && (
                  <span className="sessiontab__tx" aria-label="Transação pendente">
                    TX
                  </span>
                )}
                {isProgram && programHasDirtyUnits(tab.program) && (
                  <span className="sessiontab__dirty" title="Alterado, não compilado" aria-label="Alterado, não compilado">
                    *
                  </span>
                )}
              </button>
              <button
                type="button"
                className="sessiontab__close"
                aria-label={`Fechar ${isProgram ? 'janela de' : 'aba de'} ${label}`}
                title={
                  isProgram
                    ? 'Fechar janela (sessão própria)'
                    : isDiagram
                      ? 'Fechar janela Modelo (sessão própria)'
                      : isCommand
                        ? 'Fechar Command Window (sessão própria)'
                        : 'Fechar aba (sessão própria)'
                }
                onClick={() => onClose(tab.id)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      {canScrollRight && (
        <button
          type="button"
          className="sessionbar__arrow"
          aria-label="Rolar abas para a direita"
          title="Rolar abas para a direita"
          onClick={() => scrollStrip(1)}
        >
          <IconChevronRight size={13} />
        </button>
      )}
      <button
        type="button"
        className="sessionbar__add sessionbar__command"
        onClick={onNewCommand}
        disabled={!canAdd}
        title={canAdd ? 'Nova Command Window (sessão própria)' : 'Conecte uma conexão para abrir uma Command Window'}
        aria-label="Nova Command Window"
      >
        <IconTerminal size={14} />
      </button>
      <button
        type="button"
        className="sessionbar__add"
        onClick={onNew}
        disabled={!canAdd}
        title={canAdd ? 'Nova aba de execução para a conexão ativa' : 'Conecte uma conexão para abrir uma aba'}
        aria-label={canAdd ? 'Nova aba de execução para a conexão ativa' : 'Conecte uma conexão para abrir uma aba'}
      >
        +
      </button>
    </div>
  );
  },
  /* FR-6: a barra só re-renderiza quando algo visível muda (badge, dirty, TX,
     estado do debug, aba ativa). Os callbacks usam refs/estado do App e podem
     ser ignorados no comparador. */
  (prev, next) => {
    if (prev.activeId !== next.activeId || prev.canAdd !== next.canAdd) return false;
    return sameSessionTabsForBar(prev.tabs, next.tabs);
  },
);

/* DML/DDL/PL/SQL não devolvem grid: a aba Resultados mostra o efeito do
   statement, com "1 row inserted"/"Table created". O nome do objeto vem do
   parser do main. */
