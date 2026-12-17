/* Painel do Explorer — extraído do App (plano estado-por-aba, Task 4).
   React.memo + props de identidade estável: os dados por aba vêm do App (refs
   que só mudam quando aquele campo muda) e o sqlTabId é um seletor estreito do
   TabStore (string). O cálculo de meta/labels e os componentes de vazio/
   skeleton migraram para cá junto com o JSX. Handlers instáveis do App chegam
   como trampolines estáveis (explorerActions com ref sincronizado). */
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Combobox, type ComboOption } from '../ui/Combobox';
import {
  IconCheck,
  IconChevron,
  IconChevronDown,
  IconCode,
  IconDatabase,
  IconPlay,
  IconPlug,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTable,
  IconX,
} from '../ui/icons';
import { useActiveTabField, useTabsSelector } from '../state/useTabs';
import { tabStore } from '../state/appStore';
import { renderProbe } from '../debug/renderMetrics';
import {
  allTypesExpanded,
  collapseAllTypes,
  isTypeExpanded,
  matchesTypePattern,
} from './groupExpansion';
import { canonicalTypeCounts, explorerGroupKey } from './canonical';
import { jobStatusBadge } from './jobActions';
import { matchesObjectName, typeFilterKey } from './nameFilter';
import {
  OBJECT_TYPES,
  TYPE_GROUP_LABEL,
  groupByType,
  isExactExplorerType,
  objectTypeMeta,
  type TypeGroup,
} from './objectTypes';
import { EXPLORER_MAX_LIMIT, EXPLORER_PAGE_SIZE } from './limits';

const OBJECT_FILTER_DEBOUNCE_MS = 420;

/* Fallbacks com identidade estável para os seletores da aba ativa. */
const EMPTY_OBJECTS: ObjectRow[] = [];
const EMPTY_NUMBER: Record<string, number> = {};
const EMPTY_STRING_LIST: string[] = [];
const EMPTY_STR_RECORD: Record<string, string> = {};

import type { PublicConnection } from '../connections/types';
import type { ObjectRow } from '../app/types';

const DEV = import.meta.env.DEV;

/** Ações do App com identidade estável (ver explorerActions no App). */
export interface ExplorerActions {
  refresh: (opts?: { invalidate?: boolean; preserveView?: boolean }) => Promise<void>;
  expandAll: (keys: string[]) => Promise<void>;
  toggleType: (key: string) => void;
  loadMore: (key: string) => void;
  loadGroup: (type: string, opts: { limit: number }) => Promise<void> | void;
  openObject: (o: ObjectRow) => void;
  openObjectMenu: (o: ObjectRow, x: number, y: number) => void;
  newDialog: () => void;
}

type Props = {
  clientBlocked: boolean;
  setObjType: (value: string) => void;
  explorerBulk: boolean;
  lastUsedConnection: PublicConnection | null;
  openConnection: (id: string) => void;
  actions: ExplorerActions;
};

function ExplorerEmpty({
  tone = 'empty',
  icon,
  title,
  hint,
  actions,
}: {
  tone?: 'connect' | 'paused' | 'empty';
  icon: ReactNode;
  title: string;
  hint: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className={`explorer-empty explorer-empty--${tone}`}>
      <div className="explorer-empty__head">
        <span className="explorer-empty__icon" aria-hidden="true">
          {icon}
        </span>
        <div className="explorer-empty__copy">
          <p className="explorer-empty__title">{title}</p>
          <p className="explorer-empty__hint">{hint}</p>
        </div>
      </div>
      {actions && <div className="explorer-empty__actions">{actions}</div>}
    </div>
  );
}

function SkeletonList({ rows = 5 }: { rows?: number }) {
  return (
    <div className="sk-list" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <span className="sk" key={i} />
      ))}
    </div>
  );
}

function ExplorerPanelInner({
  clientBlocked,
  setObjType,
  explorerBulk,
  lastUsedConnection,
  openConnection,
  actions,
}: Props) {
  renderProbe.bump('ExplorerPanel');
  /* Última SQL Window (id): o objeto inteiro mudaria a cada patchTab e
     derrotaria o memo; a string não. */
  const sqlTabId = useTabsSelector(s => {
    for (let i = s.tabs.length - 1; i >= 0; i--) {
      const t = s.tabs[i];
      if (!t.program && !t.diagram) return t.id;
    }
    return null;
  });

  /* Aba ativa por seletor: patchTab alheio não muda estes campos. */
  const tabId = useTabsSelector(s => s.activeTabId);
  const session = useActiveTabField(t => t?.session ?? null);
  const programActive = useActiveTabField(t => Boolean(t?.program));
  const debugPanelOpen = useActiveTabField(t => Boolean(t?.debug && t?.program));
  const busy = useActiveTabField(t => t?.busy ?? null);
  const objType = useActiveTabField(t => t?.objType ?? '%');
  const nameFilter = useActiveTabField(t => t?.nameFilter ?? '');
  const objects = useActiveTabField(t => t?.objects ?? EMPTY_OBJECTS);
  const objectCounts = useActiveTabField(t => t?.objectCounts ?? EMPTY_NUMBER);
  const expandedTypes = useActiveTabField(t => t?.expandedTypes ?? EMPTY_STRING_LIST);
  const groupLimits = useActiveTabField(t => t?.groupLimits ?? EMPTY_NUMBER);
  const groupSqlTypes = useActiveTabField(t => t?.groupSqlTypes ?? EMPTY_STR_RECORD);
  const loadingTypes = useActiveTabField(t => t?.loadingTypes ?? EMPTY_STRING_LIST);
  const objectTotal = useActiveTabField(t => t?.objectTotal ?? 0);
  const selected = useActiveTabField(t => t?.selected ?? null);
  const programConnectionId = useActiveTabField(t => t?.connectionId ?? null);

  const [nameFilterInput, setNameFilterInput] = useState(nameFilter);
  const nameFilterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameFilterPendingRef = useRef<{ id: string | null; value: string } | null>(null);

  /* Troca de aba: o input reflete o filtro da aba recém-ativa (nameFilter é por
     aba). Sincroniza só na troca, não a cada nameFilter, para não resetar o
     input durante a digitação. */
  useEffect(() => {
    setNameFilterInput(nameFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId]); // eslint-disable-line react-hooks/exhaustive-deps

  function applyNameFilter(value: string, immediate: boolean) {
      setNameFilterInput(value);
      if (nameFilterTimerRef.current !== null) {
        clearTimeout(nameFilterTimerRef.current);
        nameFilterTimerRef.current = null;
      }
      const id = tabStore.getState().activeTabId;
      if (immediate) {
        nameFilterPendingRef.current = null;
        if (id) tabStore.patch(id, { nameFilter: value });
        return;
      }
      nameFilterPendingRef.current = { id, value };
      nameFilterTimerRef.current = setTimeout(() => {
        nameFilterTimerRef.current = null;
        const pending = nameFilterPendingRef.current;
        nameFilterPendingRef.current = null;
        if (pending && pending.id) tabStore.patch(pending.id, { nameFilter: pending.value });
      }, 150);
  }

  /* Filtro do Explorer: o input mostra o texto digitado (estado local, urgente)
     e o estado da aba só é atualizado em lotes (~150ms). Ações discretas
     (Enter/Escape/limpar/trocar tipo) usam immediate=true. */
  useEffect(
    () => () => {
      if (nameFilterTimerRef.current !== null) clearTimeout(nameFilterTimerRef.current);
    },
    [],
  );

  const listNowRef = useRef(false);
  const markListImmediate = () => {
    listNowRef.current = true;
  };

  useEffect(() => {
    const tid = tabStore.getState().activeTabId;
    const tab = tabStore.getState().tabs.find(t => t.id === tid);
    if (!tid || !tab) return;
    /* O Explorer usa a sessão de uma SQL Window; no Program Window/DER ele fica
       indisponível para não abrir detalhes que esses painéis não renderizam. */
    if (tab.program || tab.diagram) return;
    /* Trocar de aba não é mudar de filtro: cada aba guarda `objType`, a listagem
       e o detalhe abertos. Só consulta o dicionário quando o tipo atual difere
       do que produziu a última listagem daquela aba (ou na primeira vez). O owner
       é fixo no usuário da sessão e não entra mais na chave. */
    /* Só o TIPO reconsulta o dicionário. O nome é client-side (a cada tecla)
       e o Enter do campo chama actions.refresh explicitamente. */
    if (tab.listedFilter?.split('\u0000')[0] === typeFilterKey(tab.objType)) return;
    const immediate = listNowRef.current;
    listNowRef.current = false;
    const timer = window.setTimeout(
      () => void actions.refresh(),
      immediate ? 0 : OBJECT_FILTER_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [objType, tabId, actions]);


  /* Derivações do Explorer (movidas do App — dependem só dos campos acima). */
  const nameQuery = nameFilter.trim();

  // Filtro por nome é client-side: a lista já está em memória (o tipo já filtrou
  // no banco), então digitar não dispara consulta — só refina o que está na tela.
  const filteredObjects = useMemo(
    () => (nameQuery ? objects.filter(o => matchesObjectName(o.name, nameQuery)) : objects),
    [objects, nameQuery],
  );

  /* Contagens reais por tipo: vêm de uma query sem o filtro de tipo (§18.2),
     então valem para todos os tipos do combobox, não só para a página carregada. */
  const typeCountsByKey = useMemo(() => canonicalTypeCounts(objectCounts), [objectCounts]);

  const typeOptions = useMemo<ComboOption[]>(() => {
    const opts: ComboOption[] = [
      { value: '%', label: 'Todos os tipos', meta: '%', group: 'Filtro', icon: <IconDatabase size={13} /> },
    ];
    for (const t of OBJECT_TYPES) {
      const c = typeCountsByKey.get(t.key) ?? 0;
      opts.push({
        value: t.key,
        label: t.key,
        title: t.label,
        meta: c ? `${c} obj` : undefined,
        group: TYPE_GROUP_LABEL[t.group],
        icon: <t.Icon size={13} />,
        color: t.color,
      });
    }
    return opts;
  }, [typeCountsByKey]);

  /* O teto agora é o do banco: a página já chega limitada. Os grupos mostram
     o total real da contagem e o que ainda não foi carregado (g.hidden). */
  /* Os grupos aparecem como pastas colapsadas: a contagem vem do dicionário,
     sem linhas de objeto. Em `%`/padrão mostramos todos os tipos do recorte;
     no tipo exato, só o grupo carregado. */
  const rawObjType = objType.trim();
  const showTypePlaceholders = !isExactExplorerType(rawObjType);
  const typeGroups = useMemo<TypeGroup<ObjectRow>[]>(() => {
    const groups: TypeGroup<ObjectRow>[] = groupByType(filteredObjects, Infinity);
    const byKey = new Map(groups.map(g => [g.meta.key, g]));
    if (showTypePlaceholders) {
      for (const t of OBJECT_TYPES) {
        if (!matchesTypePattern(t.key, rawObjType || '%')) continue;
        const total = typeCountsByKey.get(t.key) ?? 0;
        if (total > 0 && !byKey.has(t.key)) {
          byKey.set(t.key, { meta: objectTypeMeta(t.key), total, items: [], hidden: total });
        }
      }
    } else if (isExactExplorerType(rawObjType)) {
      /* Entre a contagem e a carga do grupo exato, a "pasta" já aparece
         expandida (ou com "consultando…"), em vez do empty state. */
      const key = explorerGroupKey(rawObjType);
      if (!byKey.has(key)) {
        const total = typeCountsByKey.get(key) ?? 0;
        if (total > 0) {
          byKey.set(key, { meta: objectTypeMeta(key), total, items: [], hidden: total });
        }
      }
    }
    const order = new Map(OBJECT_TYPES.map((t, i) => [t.key, i]));
    return [...byKey.values()]
      .sort(
        (a, b) =>
          (order.get(a.meta.key) ?? 999) - (order.get(b.meta.key) ?? 999) ||
          a.meta.key.localeCompare(b.meta.key),
      )
      .map(g => {
        const total = typeCountsByKey.get(g.meta.key) ?? g.total;
        return { ...g, total, hidden: Math.max(0, total - g.items.length) };
      });
  }, [filteredObjects, typeCountsByKey, showTypePlaceholders, rawObjType]);
  const visibleGroupKeys = useMemo(() => typeGroups.map(g => g.meta.key), [typeGroups]);
  const allGroupsExpanded = allTypesExpanded(expandedTypes, visibleGroupKeys);


  /** Botão do header: expande todos os grupos visíveis ou colapsa tudo. */
  function toggleAllExplorerTypes() {
    const tid = tabStore.getState().activeTabId;
    const tab = tabStore.getState().tabs.find(t => t.id === tid);
    if (!tid || !tab || visibleGroupKeys.length === 0) return;
    if (allGroupsExpanded) {
      tabStore.patch(tid, { expandedTypes: collapseAllTypes() });
      return;
    }
    void actions.expandAll(visibleGroupKeys);
  }


  const typeFilterInfo = useMemo(() => {
    const raw = objType.trim();
    if (!raw || raw === '%') {
      return { hint: 'todos os tipos', icon: <IconDatabase size={13} />, color: undefined as string | undefined };
    }
    if (/[%_]/.test(raw)) {
      return { hint: 'padrão', icon: <IconSearch size={13} />, color: undefined as string | undefined };
    }
    const meta = objectTypeMeta(raw);
    return { hint: meta.label, icon: <meta.Icon size={13} />, color: meta.color };
  }, [objType]);
  const hasTypeFilter = objType.trim() !== '' && objType.trim() !== '%';
  const explorerOwnerLabel = session?.user ? String(session.user).toUpperCase() : '—';
  const explorerTypeLabel = hasTypeFilter ? typeFilterInfo.hint : 'todos os tipos';
  const explorerTotal = objectTotal || filteredObjects.length;
  const explorerMeta = programActive
    ? 'aguardando aba SQL'
    : !session
      ? 'sem sessão'
      : busy === 'objects'
        ? 'consultando…'
        : explorerTotal
          ? filteredObjects.length === 0 || filteredObjects.length === explorerTotal
            ? `${explorerTotal} ${explorerTotal === 1 ? 'objeto' : 'objetos'}`
            : `${filteredObjects.length}/${explorerTotal}`
          : '0 objetos';
  const explorerMetaTitle =
    explorerTotal === 0
      ? undefined
      : filteredObjects.length === 0
        ? `${explorerTotal} objeto(s) — expanda um tipo para listar`
        : filteredObjects.length === explorerTotal
          ? `${explorerTotal} objeto(s) com os filtros atuais`
          : `Mostrando ${filteredObjects.length} de ${explorerTotal} objeto(s)`;

  return (
      <section
        className="panel"
        style={{ '--i': 1, display: debugPanelOpen ? 'none' : undefined } as CSSProperties}
      >
        <header className="panel__head">
          <div className="panel__titles">
            <IconDatabase />
            <span className="panel__title">Explorer</span>
          </div>
          <div className="panel__head-side">
            <span className="panel__meta explorer-meta" title={explorerMetaTitle}>
              {explorerMeta}
            </span>
            {session && !programActive && (
              <button
                type="button"
                className="btn btn--icon explorer-expand"
                disabled={explorerBulk || busy === 'objects' || visibleGroupKeys.length === 0}
                onClick={() => toggleAllExplorerTypes()}
                aria-label={
                  allGroupsExpanded ? 'Colapsar todos os tipos' : 'Expandir todos os tipos'
                }
                title={
                  allGroupsExpanded ? 'Colapsar todos os tipos' : 'Expandir todos os tipos'
                }
              >
                <span
                  aria-hidden="true"
                  style={{
                    display: 'inline-flex',
                    transform: allGroupsExpanded ? 'rotate(180deg)' : undefined,
                  }}
                >
                  <IconChevronDown size={14} />
                </span>
              </button>
            )}
            {session && !programActive && (
              <button
                type="button"
                className="btn btn--icon explorer-refresh"
                disabled={busy === 'objects'}
                onClick={() => void actions.refresh({ invalidate: true, preserveView: true })}
                aria-label="Reconsultar objetos"
                title="Reconsultar objetos (Enter)"
              >
                <IconRefresh size={14} />
              </button>
            )}
          </div>
        </header>

        {programActive && !debugPanelOpen ? (
          <div className="panel__body">
            <ExplorerEmpty
              tone="paused"
              icon={<IconCode size={15} />}
              title="O Explorer acompanha uma aba SQL"
              hint="O Program Window usa uma sessão de compilação. Abra ou selecione uma SQL Window para navegar pelos objetos."
              actions={
                sqlTabId ? (
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => {
                      tabStore.setActiveTabId(sqlTabId);
                    }}
                  >
                    <IconTable size={13} />
                    Ir para SQL Window
                  </button>
                ) : programConnectionId ? (
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={clientBlocked}
                    onClick={() => void openConnection(programConnectionId)}
                    title={
                      clientBlocked
                        ? 'Corrija o Oracle Instant Client para abrir a sessão.'
                        : undefined
                    }
                  >
                    <IconPlus size={13} />
                    Abrir SQL Window
                  </button>
                ) : null
              }
            />
          </div>
        ) : !session ? (
          <div className="panel__body">
            <ExplorerEmpty
              tone="connect"
              icon={<IconPlug size={15} />}
              title="Navegue pelo schema da sua conexão"
              hint={
                lastUsedConnection ? (
                  <>
                    Abrir uma aba SQL carrega os objetos. Última conexão:{' '}
                    <code>{lastUsedConnection.name}</code>.
                  </>
                ) : (
                  'Crie uma conexão para listar tabelas, views, packages e procedures do schema.'
                )
              }
              actions={
                <>
                  {lastUsedConnection && (
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={clientBlocked}
                      onClick={() => void openConnection(lastUsedConnection.id)}
                      title={
                        clientBlocked
                          ? 'Corrija o Oracle Instant Client para conectar.'
                          : `Abrir ${lastUsedConnection.name}`
                      }
                    >
                      <IconPlug size={13} />
                      Conectar
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn${lastUsedConnection ? '' : ' btn--primary'}`}
                    disabled={clientBlocked}
                    onClick={() => actions.newDialog()}
                    title={
                      clientBlocked
                        ? 'Corrija o Oracle Instant Client para criar conexões.'
                        : undefined
                    }
                  >
                    <IconPlus size={13} />
                    {lastUsedConnection ? 'Nova conexão' : 'Criar conexão'}
                  </button>
                </>
              }
            />
          </div>
        ) : (
          <div className="panel__body">
            <Combobox
              label="Tipo"
              mono
              value={objType}
              options={typeOptions}
              placeholder="tipo ou padrão"
              emptyText="Nenhum tipo conhecido — digite um padrão (% para todos)."
              hint={typeFilterInfo.hint}
              leadingIcon={typeFilterInfo.icon}
              leadingColor={typeFilterInfo.color}
              onClear={
                hasTypeFilter
                  ? () => {
                      setObjType('%');
                      markListImmediate();
                    }
                  : undefined
              }
              clearLabel="Limpar filtro de tipo"
              onChange={setObjType}
              onSelect={() => {
                markListImmediate();
              }}
              onSubmit={() => void actions.refresh()}
            />

            <div
              className="filter filter--mono"
              title="Enter reconsulta · Esc limpa — o filtro procura em qualquer parte do nome"
            >
              <IconSearch size={13} />
              <input
                value={nameFilterInput}
                placeholder="filtrar por nome…"
                aria-label="Filtrar objetos pelo nome"
                onChange={e => applyNameFilter(e.target.value, false)}
                onKeyDown={e => {
                  if (e.key === 'Escape') {
                    applyNameFilter('', true);
                    markListImmediate();
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyNameFilter(nameFilterInput, true);
                    markListImmediate();
                    void actions.refresh();
                  }
                }}
              />
              {nameFilterInput && (
                <button
                  type="button"
                  className="filter__clear"
                  aria-label="Limpar filtro de nome"
                  title="Limpar filtro"
                  onClick={() => {
                    applyNameFilter('', true);
                    markListImmediate();
                  }}
                >
                  <IconX size={12} />
                </button>
              )}
            </div>

            {busy === 'objects' ? (
              <SkeletonList />
            ) : typeGroups.length ? (
              <div className="obj-list">
                {typeGroups.map((g, gi) => {
                  const expanded = isTypeExpanded(expandedTypes, g.meta.key);
                  const loading = loadingTypes.includes(g.meta.key);
                  const groupLimit = groupLimits[g.meta.key] ?? EXPLORER_PAGE_SIZE;
                  const groupSqlType =
                    groupSqlTypes[g.meta.key] ??
                    (g.meta.key === 'OUTROS' && isExactExplorerType(objType)
                      ? objType
                      : g.meta.key);
                  return (
                    <div
                      className="obj-group"
                      key={g.meta.key}
                      style={{ '--type-color': g.meta.color, '--i': Math.min(gi, 16) } as CSSProperties}
                    >
                      <button
                        type="button"
                        className="obj-group__head"
                        aria-expanded={expanded}
                        title={`${g.meta.label} — ${g.total} objeto(s)${
                          expanded ? '' : ' · clique para expandir'
                        }`}
                        onClick={() => actions.toggleType(g.meta.key)}
                      >
                        <span className={`obj-group__chev${expanded ? ' is-open' : ''}`} aria-hidden="true">
                          <IconChevron size={12} />
                        </span>
                        <span className="obj-group__icon" aria-hidden="true">
                          <g.meta.Icon size={13} />
                        </span>
                        <span className="obj-group__name">
                          {g.meta.key === 'JOB' ? g.meta.label : g.meta.key}
                        </span>
                        <span className="obj-group__count">{loading ? '…' : g.total}</span>
                      </button>

                      {expanded && (
                        <div className="obj-group__body">
                          {loading && (
                            <p className="obj-group__more">consultando {g.meta.key}…</p>
                          )}
                          {!loading && g.items.length > 0 && (
                            <>
                              {g.items.map((o, i) => {
                                const jobBadge = o.job ? jobStatusBadge(o.job) : null;
                                const jobTitle = o.job && jobBadge
                                  ? ` · ${jobBadge.title}${o.job.kind === 'legacy' ? ' · legado' : ''}`
                                  : '';
                                return (
                                  <button
                                    key={`${o.owner}.${o.name}.${i}`}
                                    className={`obj${o.invalid ? ' is-invalid' : ''}`}
                                    aria-current={selected === `${o.owner}.${o.name}`}
                                    title={`${o.owner}.${o.name} · ${o.type}${jobTitle}${
                                      o.invalid ? ' · INVALID' : ''
                                    }${o.lastDdl ? ` · última DDL ${o.lastDdl}` : ''}`}
                                    onClick={() => actions.openObject(o)}
                                    onKeyDown={e => {
                                      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                                        e.preventDefault();
                                        const rect = e.currentTarget.getBoundingClientRect();
                                        actions.openObjectMenu(o, rect.left + 16, rect.top + 16);
                                      }
                                    }}
                                    onContextMenu={e => {
                                      e.preventDefault();
                                      actions.openObjectMenu(o, e.clientX, e.clientY);
                                    }}
                                  >
                                    <span className="obj__id">
                                      <span className="obj__name">{o.name}</span>
                                    </span>
                                    <span className="obj__tags">
                                      {o.invalid && <span className="chip chip--danger">invalid</span>}
                                      {jobBadge && (
                                        <span
                                          className={`obj__status obj__status--${jobBadge.tone}`}
                                          role="img"
                                          aria-label={jobBadge.label}
                                        >
                                          {jobBadge.icon === 'run' ? (
                                            <IconPlay size={12} />
                                          ) : jobBadge.icon === 'off' ? (
                                            <IconX size={12} />
                                          ) : (
                                            <IconCheck size={12} />
                                          )}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                              {g.hidden > 0 && (
                                <>
                                  <p className="obj-group__more">
                                    + {g.hidden} objeto(s) não carregado(s)
                                  </p>
                                  <div className="obj-more">
                                    <button
                                      type="button"
                                      className="btn"
                                      disabled={groupLimit >= EXPLORER_MAX_LIMIT}
                                      onClick={() => actions.loadMore(g.meta.key)}
                                      title={
                                        groupLimit >= EXPLORER_MAX_LIMIT
                                          ? `Limite de ${EXPLORER_MAX_LIMIT} objetos neste grupo — refine o nome`
                                          : `Carrega mais ${Math.min(EXPLORER_PAGE_SIZE, g.hidden)} objeto(s) de ${g.meta.key}`
                                      }
                                    >
                                      <IconRefresh size={13} />
                                      Carregar mais
                                      {groupLimit < EXPLORER_MAX_LIMIT
                                        ? ` (+${Math.min(EXPLORER_PAGE_SIZE, g.hidden)})`
                                        : ''}
                                    </button>
                                  </div>
                                </>
                              )}
                            </>
                          )}
                          {!loading && g.items.length === 0 && (
                            explorerBulk ? (
                              <p className="obj-group__more">na fila…</p>
                            ) : (
                              <div className="obj-more">
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() =>
                                    void actions.loadGroup(groupSqlType, { limit: groupLimit })
                                  }
                                  title={`Carregar os ${g.total} objeto(s) de ${g.meta.label}`}
                                >
                                  <IconRefresh size={13} />
                                  Carregar {g.meta.key}
                                  {g.total > 0 ? ` (${g.total})` : ''}
                                </button>
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {nameQuery && objectTotal > 0 && (
                  <p className="grid-note">
                    Carregados {filteredObjects.length} de {objectTotal} correspondência(s)
                    para “{nameQuery}”.
                  </p>
                )}
              </div>
            ) : (
              <ExplorerEmpty
                tone="empty"
                icon={<IconSearch size={15} />}
                title={
                  nameQuery
                    ? `Nenhum objeto corresponde a “${nameQuery}”`
                    : 'Nenhum objeto com estes filtros'
                }
                hint={
                  nameQuery ? (
                    <>
                      O filtro de nome não encontrou correspondências em{' '}
                      <code>{explorerOwnerLabel}</code> ·{' '}
                      <code>{explorerTypeLabel}</code>.
                    </>
                  ) : (
                    <>
                      Schema <code>{explorerOwnerLabel}</code> · tipo{' '}
                      <code>{explorerTypeLabel}</code>. Ajuste o tipo ou reconsulte.
                    </>
                  )
                }
                actions={
                  <>
                    {nameQuery && (
                      <button
                        type="button"
                        className="btn btn--primary"
                        onClick={() => {
                          applyNameFilter('', true);
                          markListImmediate();
                        }}
                      >
                        <IconX size={13} />
                        Limpar filtro
                      </button>
                    )}
                    <button
                      type="button"
                      className={`btn${nameQuery ? '' : ' btn--primary'}`}
                      onClick={() => void actions.refresh({ invalidate: true, preserveView: true })}
                    >
                      <IconRefresh size={13} />
                      Reconsultar
                    </button>
                  </>
                }
              />
            )}
          </div>
        )}
      </section>
  );
}

export const ExplorerPanel = memo(
  ExplorerPanelInner,
  /* Diagnóstico DEV do gate estado-por-aba: loga quais props mudaram quando o
     memo deixa passar (igualdade rasa, igual ao padrão do React.memo). */
  DEV
    ? (prev, next) => {
        const changed = Object.keys(next).filter(key =>
          (prev as Record<string, unknown>)[key] !== (next as Record<string, unknown>)[key],
        );
        if (changed.length) console.log('[probe] ExplorerPanel props mudaram:', changed.join(', '));
        return changed.length === 0;
      }
    : undefined,
);
