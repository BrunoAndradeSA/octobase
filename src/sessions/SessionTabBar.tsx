/* Abas de sessão em árvore: filhos verticais colapsáveis de cada conexão na
   sidebar Conexões. Cada linha escolhe a aba ativa, fecha a sessão e permite
   reordenar dentro da mesma conexão; o colapso/foco do nó fica no
   ConnectionTree. Extraída do App.tsx no G1 e migrada para o modelo vertical
   em 2026-12-23. */
import React, { useEffect, useRef, useState } from 'react';
import type { SessionTab } from '../app/types';
import { connectionColorVar } from '../connections/colors';
import { privilegeCrownLabel } from '../connections/privilege';
import { debugSubprogramLabel } from '../debug/programDebug';
import { isSqlDocumentDirty } from '../editor/sqlDocument';
import { programHasDirtyUnits } from '../services/programDocument';
import { insertionIndex, sqlOrdinals } from './tabOrder';
import { IconAlert, IconBug, IconCrown } from '../ui/icons';

function tabClock(epoch: number | null | undefined): string {
  if (!epoch || !Number.isFinite(epoch)) return '';
  const date = new Date(epoch);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Igualdade do que a árvore realmente desenha: usada pelo memo das linhas e
    pelo seletor da sidebar, que assim não re-renderiza a cada patch de aba. */
export function sameSessionTabsForBar(a: SessionTab[], b: SessionTab[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    const sqlDirtyA = Boolean(left.sqlFile && left.sql !== left.sqlFile.baseline);
    const sqlDirtyB = Boolean(right.sqlFile && right.sql !== right.sqlFile.baseline);
    if (
      left.id !== right.id ||
      left.connectionId !== right.connectionId ||
      left.openSeq !== right.openSeq ||
      left.sqlFile?.name !== right.sqlFile?.name ||
      sqlDirtyA !== sqlDirtyB ||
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
    id,
    connectionName,
    tabs,
    activeId,
    onPick,
    onClose,
    onReorder,
    onTreeNav,
  }: {
    /** Id do grupo para o aria-controls do chevron da conexão. */
    id?: string;
    connectionName: string;
    tabs: SessionTab[];
    activeId: string | null;
    onPick: (id: string) => void;
    onClose: (id: string) => void;
    /** Reordena dentro da conexão; recebe o índice local (0..tabs.length). */
    onReorder?: (id: string, toIndex: number) => void;
    /** Navegação por setas/Home/End da árvore inteira (ConnectionTree). */
    onTreeNav?: (event: React.KeyboardEvent<HTMLElement>) => boolean;
  }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  /* O ordinal #N é das SQL Windows; Program/DER/Command são identificados pelo
     próprio rótulo. A cor do dot/filete continua sendo a da conexão. */
  let sqlCount = 0;
  for (const tab of tabs) {
    if (!tab.program && !tab.diagram && !tab.command) sqlCount += 1;
  }
  const multiple = sqlCount > 1;
  const sqlOrdinal = sqlOrdinals(tabs);

  useEffect(() => {
    if (!activeId) return;
    const rows = listRef.current
      ? [...listRef.current.querySelectorAll<HTMLElement>(':scope > .session-node')]
      : [];
    const row = rows.find(el => el.dataset.sessionId === activeId);
    if (row && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId]);

  function resetDrag() {
    setDragId(null);
    setDropIndex(null);
  }

  function rowMidpoints(container: HTMLElement): number[] {
    return [...container.querySelectorAll<HTMLElement>(':scope > .session-node')].map(el => {
      const rect = el.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
  }

  function startDrag(tabId: string, e: React.DragEvent<HTMLElement>) {
    if (!onReorder) return;
    setDragId(tabId);
    setDropIndex(null);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('application/x-octobase-session', tabId);
    } catch {}
  }

  function dragOverList(e: React.DragEvent<HTMLDivElement>) {
    if (!dragId || !onReorder) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const el = e.currentTarget;
    const body = el.closest<HTMLElement>('.panel__body');
    if (body) {
      const rect = body.getBoundingClientRect();
      if (e.clientY < rect.top + 26) body.scrollTop -= 12;
      else if (e.clientY > rect.bottom - 26) body.scrollTop += 12;
    }
    const index = insertionIndex(rowMidpoints(el), e.clientY);
    setDropIndex(current => (current === index ? current : index));
  }

  function dropList(e: React.DragEvent<HTMLDivElement>) {
    if (!dragId || !onReorder) return;
    e.preventDefault();
    const index = insertionIndex(rowMidpoints(e.currentTarget), e.clientY);
    onReorder(dragId, index);
    resetDrag();
  }

  function leaveList(e: React.DragEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const related = e.relatedTarget as Node | null;
    if (related && el.contains(related)) return;
    setDropIndex(null);
  }

  function onRowKeyDown(
    event: React.KeyboardEvent<HTMLElement>,
    tab: SessionTab,
  ) {
    if (onTreeNav?.(event)) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPick(tab.id);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      onClose(tab.id);
    }
  }

  if (!tabs.length) return null;

  return (
    <div
      id={id}
      ref={listRef}
      className="conn-sessions"
      role="list"
      aria-label={`Abas de execução — ${connectionName}`}
      onDragOver={dragOverList}
      onDrop={dropList}
      onDragLeave={leaveList}
    >
      {tabs.map((tab, i) => {
        const isProgram = Boolean(tab.program);
        const isDiagram = Boolean(tab.diagram);
        const isCommand = Boolean(tab.command);
        const ordinal = sqlOrdinal.get(tab.id) ?? 0;
        const sqlDirty =
          !isProgram && !isDiagram && !isCommand && isSqlDocumentDirty(tab.sql, tab.sqlFile);
        const programDirty = Boolean(isProgram && tab.program && programHasDirtyUnits(tab.program));
        const label = isDiagram
          ? 'Modelo'
          : isProgram
            ? tab.program!.name
            : isCommand
              ? 'Command'
              : tab.sqlFile?.name || 'SQL Window';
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
              }${programDirty ? ' · alterado, não compilado' : ''}${
                serverKilled ? ' · conexão encerrada pelo servidor' : ''
              }`
            : isCommand
              ? `${tab.connectionName} — ${tab.session.user}@${tab.session.db} · Command Window${
                  tab.txPending ? ' · transação pendente' : ''
                }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`
              : `${tab.connectionName} — ${tab.session.user}@${tab.session.db} · SQL Window${
                  tab.sqlFile ? ` · ${tab.sqlFile.name}${sqlDirty ? ' *' : ''}` : ''
                }${multiple ? ` · aba ${ordinal}` : ''}${
                  tab.txPending ? ' · transação pendente' : ''
                }${serverKilled ? ' · conexão encerrada pelo servidor' : ''}`;
        const meta = isProgram
          ? tab.program!.type
          : isDiagram
            ? `${tab.diagram!.owner}@${tab.session.db}`
            : `${tab.session.user}@${tab.session.db}`;
        const isActive = tab.id === activeId;
        return (
          <div
            key={tab.id}
            data-session-id={tab.id}
            className={`session-node${isActive ? ' is-active' : ''}${tab.txPending ? ' is-tx' : ''}${
              programDirty ? ' is-dirty' : ''
            }${debugVisible ? ' is-debug' : ''}${serverKilled ? ' is-server-killed' : ''}${
              dragId === tab.id ? ' is-dragging' : ''
            }${dropIndex === i ? ' has-drop-before' : ''}${
              dropIndex === tabs.length && i === tabs.length - 1 ? ' has-drop-after' : ''
            }`}
            role="listitem"
            style={{ '--conn-color': connectionColorVar(tab.color) } as React.CSSProperties}
          >
            <button
              type="button"
              className="session-node__main"
              data-tree-item="true"
              tabIndex={-1}
              aria-current={isActive ? 'true' : undefined}
              title={title}
              draggable={Boolean(onReorder)}
              onDragStart={e => startDrag(tab.id, e)}
              onDragEnd={resetDrag}
              onClick={() => onPick(tab.id)}
              onKeyDown={event => onRowKeyDown(event, tab)}
            >
              <span className="session-node__dot" aria-hidden="true" />
              <span className="session-node__name">{label}</span>
              {sqlDirty && (
                <span
                  className="session-node__dirty"
                  title="SQL alterado, não salvo em arquivo"
                  aria-label="SQL alterado, não salvo em arquivo"
                >
                  *
                </span>
              )}
              {crown && (
                <span className="session-node__crown" title={crown} role="img" aria-label={crown}>
                  <IconCrown size={12} />
                </span>
              )}
              {debugVisible && tab.debug && (
                <span
                  className="session-node__debug"
                  title={`Debug: ${tab.program!.owner}.${tab.program!.name}${debugLabel ? ` · ${debugLabel}` : ''}`}
                  aria-label="Modo debug"
                >
                  <IconBug size={12} />
                </span>
              )}
              {!isProgram && !isDiagram && !isCommand && multiple && (
                <span className="session-node__ord">#{ordinal}</span>
              )}
              {serverKilled && (
                <span className="session-node__killed" title="Conexão encerrada pelo servidor">
                  <IconAlert size={11} />
                  encerrada
                </span>
              )}
              {tab.txPending && (
                <span className="session-node__tx" aria-label="Transação pendente">
                  TX
                </span>
              )}
              {programDirty && (
                <span
                  className="session-node__dirty"
                  title="Alterado, não compilado"
                  aria-label="Alterado, não compilado"
                >
                  *
                </span>
              )}
              <span className="session-node__meta">{meta}</span>
            </button>
            <button
              type="button"
              className="session-node__close"
              tabIndex={-1}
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
              onClick={e => {
                e.stopPropagation();
                onClose(tab.id);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
  },
  (prev, next) => {
    if (
      prev.id !== next.id ||
      prev.connectionName !== next.connectionName ||
      prev.activeId !== next.activeId
    ) {
      return false;
    }
    return sameSessionTabsForBar(prev.tabs, next.tabs);
  },
);
