/* Barra de abas de sessão: reordenação, indicadores de transação/debug e
   fechamento. Extraída do App.tsx no G1. */
import React, { useEffect, useRef, useState } from 'react';
import type { SessionTab } from '../app/types';
import { connectionColorVar } from '../connections/colors';
import { privilegeCrownLabel } from '../connections/privilege';
import { debugSubprogramLabel } from '../debug/programDebug';
import { isSqlDocumentDirty, sqlDocumentLabel } from '../editor/sqlDocument';
import { programHasDirtyUnits } from '../services/programDocument';
import { insertionIndex, sqlOrdinals } from './tabOrder';
import { IconAlert, IconBug, IconCrown, IconTerminal } from '../ui/icons';

function tabClock(epoch: number | null | undefined): string {
  if (!epoch || !Number.isFinite(epoch)) return '';
  const date = new Date(epoch);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export const SessionTabBar = React.memo(
  function SessionTabBar({
    tabs,
    activeId,
    canAdd,
    onPick,
    onClose,
    onNew,
    onNewCommand,
    onReorder,
  }: {
    tabs: SessionTab[];
    activeId: string | null;
    canAdd: boolean;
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
    <div className="sessionbar">
      <div
        className="sessionbar__tabs"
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
    if (prev.tabs.length !== next.tabs.length) return false;
    for (let i = 0; i < prev.tabs.length; i++) {
      const a = prev.tabs[i];
      const b = next.tabs[i];
      const sqlDirtyA = Boolean(a.sqlFile && a.sql !== a.sqlFile.baseline);
      const sqlDirtyB = Boolean(b.sqlFile && b.sql !== b.sqlFile.baseline);
      if (
        a.sqlFile?.name !== b.sqlFile?.name ||
        sqlDirtyA !== sqlDirtyB ||
        a.id !== b.id ||
        a.connectionName !== b.connectionName ||
        a.color !== b.color ||
        Boolean(a.command) !== Boolean(b.command) ||
        a.privilege !== b.privilege ||
        a.serverKilled !== b.serverKilled ||
        a.txPending !== b.txPending ||
        a.session.user !== b.session.user ||
        a.session.db !== b.session.db
      ) {
        return false;
      }
      if (Boolean(a.program) !== Boolean(b.program)) return false;
      if (a.program && b.program) {
        if (
          a.program.owner !== b.program.owner ||
          a.program.name !== b.program.name ||
          a.program.type !== b.program.type ||
          a.program.unitIdx !== b.program.unitIdx ||
          programHasDirtyUnits(a.program) !== programHasDirtyUnits(b.program)
        ) {
          return false;
        }
      }
      if (Boolean(a.diagram) !== Boolean(b.diagram)) return false;
      if (a.diagram && b.diagram) {
        if (
          a.diagram.owner !== b.diagram.owner ||
          a.diagram.stale !== b.diagram.stale ||
          a.diagram.loading !== b.diagram.loading ||
          a.diagram.error !== b.diagram.error ||
          a.diagram.fetchedAt !== b.diagram.fetchedAt ||
          (a.diagram.data?.tables.length ?? -1) !== (b.diagram.data?.tables.length ?? -1) ||
          (a.diagram.data?.relations.length ?? -1) !== (b.diagram.data?.relations.length ?? -1)
        ) {
          return false;
        }
      }
      if (Boolean(a.debug) !== Boolean(b.debug)) return false;
      if (a.debug && b.debug) {
        if (
          a.debug.status !== b.debug.status ||
          a.debug.owner !== b.debug.owner ||
          a.debug.name !== b.debug.name ||
          a.debug.subprogram !== b.debug.subprogram ||
          a.debug.overload !== b.debug.overload
        ) {
          return false;
        }
      }
    }
    return true;
  },
);

/* DML/DDL/PL/SQL não devolvem grid: a aba Resultados mostra o efeito do
   statement, com "1 row inserted"/"Table created". O nome do objeto vem do
   parser do main. */
