/* Controlador do Explorer: listagens, contagens, busca, detalhe e ações de
   objeto. Extraído do App.tsx no G1; recebe os callbacks/estado do App por
   injeção e devolve os handlers estáveis por render. */
import type {
  ConfirmSetters,
  DropCascadeMode,
  ObjectDetails,
  ObjectPanel,
  ObjectRow,
  ObjMenuState,
  PatchTab,
  PwSetters,
  Ref,
  SetState,
  SourceEditTarget,
  StatusDeps,
  TabRefs,
  TabStoreSetters,
} from '../app/types';
import type { CompileError, ProgramUnit } from '../services/programDocument';
import { normalizeCompileErrors } from '../services/programDocument';
import {
  explorerGroupCount,
  explorerTotalForRawCounts,
  isDropEnabledType,
  objectDdlLabel,
  objectDetailsStatus,
  objectKindOf,
} from '../app/objectMeta';
import { api, ipcMessage, toObjectRow } from '../app/helpers';
import { debugEntryType } from '../debug/programDebug';
import { EXPLORER_MAX_LIMIT, EXPLORER_PAGE_SIZE } from './limits';
import {
  expandAllTypes,
  isTypeExpanded,
  replaceTypeRows,
  toggleExpandedType,
} from './groupExpansion';
import { explorerGroupKey } from './canonical';
import { filterKey } from './nameFilter';
import { isExactExplorerType, normalizeType } from './objectTypes';
import {
  jobActionErrorMessage,
  jobActionSuccessMessage,
  jobRunBlockedMessage,
  type JobActionOp,
} from './jobActions';
import { firstDetailTab, isDetailTab } from '../results/detailTabs';
import type { DetailTab, ObjectKind } from '../results/detailTypes';
import { isCompilableSourceType } from '../editor/sourceType';
import type { ObjectTarget } from '../editor/objectNavigation';
import { isCurrentSequence, pendingAfter } from '../results/viewPreload';
import type { ViewJoinGraphSection } from '../diagram/types';

export interface ExplorerDeps
  extends TabRefs,
    Pick<TabStoreSetters, 'setTabs'>,
    Pick<StatusDeps, 'okFor' | 'infoFor' | 'failFor'>,
    ConfirmSetters,
    PwSetters {
  patchTab: PatchTab;
  patchExplorerObjectStatus: (
    connectionId: string,
    owner: string,
    name: string,
    type: string,
    invalid: boolean,
  ) => void;
  patchProgramOrigin: (
    originTabId: string | null,
    doc: { owner: string; name: string },
    unit: Pick<ProgramUnit, 'origin' | 'type'>,
    outcome?: { text?: string; errors?: CompileError[]; errorsAt?: number | null },
  ) => void;
  createSourceTab: (target: SourceEditTarget, password?: string) => Promise<void>;
  clearCompletionCache: () => void;
  listSeqRef: Ref<Record<string, number>>;
  detailSeqRef: Ref<Record<string, number>>;
  ddlEpochRef: Ref<Record<string, number>>;
  setExplorerBulk: SetState<boolean>;
  setObjMenu: SetState<ObjMenuState | null>;
}

export function createExplorerController(deps: ExplorerDeps) {
  const {
    activeTabIdRef,
    tabsRef,
    setTabs,
    patchTab,
    patchExplorerObjectStatus,
    patchProgramOrigin,
    createSourceTab,
    okFor,
    infoFor,
    failFor,
    clearCompletionCache,
    listSeqRef,
    detailSeqRef,
    ddlEpochRef,
    setExplorerBulk,
    setObjMenu,
    setConfirm,
    setConfirmBusy,
    setPwPrompt,
    setPwError,
  } = deps;

  function bumpExplorerSeq(tabId: string): number {
    const seq = (listSeqRef.current[tabId] ?? 0) + 1;
    listSeqRef.current[tabId] = seq;
    return seq;
  }

  /** Carga inicial/refresh de contagens. Não busca linhas: a pasta só consulta
      objetos quando é expandida. */
  async function loadExplorerCounts(opts: {
    tabId?: string;
    keepStatus?: boolean;
    resetView?: boolean;
    invalidate?: boolean;
    clearSelection?: boolean;
    /** Refresh com dados na tela: não troca a lista pelo skeleton. */
    silent?: boolean;
  } = {}): Promise<boolean> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return false;
    const canBeSilent =
      Boolean(opts.silent) &&
      (tab.objects.length > 0 || Object.keys(tab.objectCounts).length > 0);
    const seq = bumpExplorerSeq(tabId);
    patchTab(tabId, current =>
      canBeSilent
        ? current.busy === 'objects'
          ? { busy: null }
          : {}
        : { busy: 'objects' },
    );
    try {
      const startedAt = performance.now();
      if (opts.invalidate) {
        try {
          await api().objectsInvalidate(tab.connectionId || tab.id);
        } catch {
          /* cache é otimização: falha na invalidação não impede a listagem */
        }
      }
      const r = await api().objectCounts(tabId, {
        type: tab.objType,
        name: tab.nameFilter.trim(),
      });
      if (listSeqRef.current[tabId] !== seq) return false;
      const elapsedMs = Math.round(performance.now() - startedAt);
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : {};
      const total = explorerTotalForRawCounts(tab.objType, counts);
      const reset = Boolean(opts.resetView);
      detailSeqRef.current[tabId] = (detailSeqRef.current[tabId] ?? 0) + 1;
      patchTab(tabId, current => ({
        objectCounts: counts,
        objectTotal: total,
        ...(reset
          ? {
              objects: [],
              expandedTypes: [],
              groupLimits: {},
              groupSqlTypes: {},
              loadingTypes: [],
              selected: null,
              objectPanel: null,
              bottom: isDetailTab(current.bottom) ? 'results' : current.bottom,
            }
          : opts.clearSelection
            ? {
                /* Refresh manual/DDL: grupos expandidos serão recarregados;
                   grupos colapsados perdem as linhas velhas e consultam de novo
                   quando forem abertos. */
                objects: current.objects.filter(o =>
                  current.expandedTypes.includes(explorerGroupKey(o.type)),
                ),
                groupLimits: Object.fromEntries(
                  Object.entries(current.groupLimits).filter(([k]) =>
                    current.expandedTypes.includes(k),
                  ),
                ),
                groupSqlTypes: Object.fromEntries(
                  Object.entries(current.groupSqlTypes).filter(([k]) =>
                    current.expandedTypes.includes(k),
                  ),
                ),
                /* A geração nova descarta as cargas em voo; limpar o indicador
                   permite que o refresh recarregue os grupos expandidos. */
                loadingTypes: [],
                selected: null,
                objectPanel: null,
                bottom: isDetailTab(current.bottom) ? 'results' : current.bottom,
              }
            : {}),
        listedFilter: filterKey(tab.objType, tab.nameFilter),
        ...(canBeSilent ? {} : { busy: null }),
        ...(opts.keepStatus
          ? {}
          : {
              status: {
                tone: 'ok' as const,
                text: `Explorer: ${total} objeto(s) em "${tab.session.user}" / tipo "${tab.objType.trim() || '%'}" · ${elapsedMs} ms.`,
              },
              lastError: null,
            }),
      }));
      return true;
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return false;
      if (!canBeSilent) patchTab(tabId, { busy: null });
      failFor(tabId, 'Erro ao contar objetos', e);
      return false;
    }
  }

  /** Carrega (ou recarrega) as linhas de um único grupo de tipo. */
  async function loadExplorerGroup(
    sqlType: string,
    opts: { tabId?: string; limit?: number } = {},
  ): Promise<void> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    const key = explorerGroupKey(sqlType);
    if (tab.loadingTypes.includes(key)) return;
    const requestedLimit = opts.limit ?? tab.groupLimits[key] ?? EXPLORER_PAGE_SIZE;
    const limit = Math.min(EXPLORER_MAX_LIMIT, Math.max(1, Math.trunc(requestedLimit)));
    const seq = listSeqRef.current[tabId] ?? 0;
    patchTab(tabId, current => ({
      loadingTypes: current.loadingTypes.includes(key)
        ? current.loadingTypes
        : [...current.loadingTypes, key],
      expandedTypes: current.expandedTypes.includes(key)
        ? current.expandedTypes
        : [...current.expandedTypes, key],
    }));
    try {
      const r = await api().objects(tabId, {
        type: sqlType,
        name: tab.nameFilter.trim(),
        limit,
      });
      if (listSeqRef.current[tabId] !== seq) return;
      const rows = Array.isArray(r?.rows) ? r.rows : [];
      const list: ObjectRow[] = rows.map((raw: any) => toObjectRow(raw, tab.session.user || '%'));
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : null;
      patchTab(tabId, current => ({
        objects: replaceTypeRows(current.objects, key, list, row => explorerGroupKey(row.type)),
        ...(counts ? { objectCounts: counts } : {}),
        groupLimits: { ...current.groupLimits, [key]: limit },
        groupSqlTypes: { ...current.groupSqlTypes, [key]: sqlType },
        loadingTypes: current.loadingTypes.filter(t => t !== key),
      }));
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return;
      patchTab(tabId, current => ({
        loadingTypes: current.loadingTypes.filter(t => t !== key),
      }));
      failFor(tabId, `Erro ao listar ${key}`, e);
    }
  }

  /** Pesquisa por nome: uma página com as correspondências do recorte atual.
      Os grupos com resultados vêm expandidos; os demais tipos com contagem > 0
      ficam como pastas colapsadas. */
  async function loadExplorerSearch(opts: {
    tabId?: string;
    keepStatus?: boolean;
    invalidate?: boolean;
    /** Refresh com dados na tela: não troca a lista pelo skeleton. */
    silent?: boolean;
  } = {}): Promise<boolean> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return false;
    const canBeSilent =
      Boolean(opts.silent) &&
      (tab.objects.length > 0 || Object.keys(tab.objectCounts).length > 0);
    const seq = bumpExplorerSeq(tabId);
    patchTab(tabId, current =>
      canBeSilent
        ? current.busy === 'objects'
          ? { busy: null }
          : {}
        : { busy: 'objects' },
    );
    try {
      const startedAt = performance.now();
      if (opts.invalidate) {
        try {
          await api().objectsInvalidate(tab.connectionId || tab.id);
        } catch {
          /* cache é otimização */
        }
      }
      const limit = EXPLORER_PAGE_SIZE;
      const r = await api().objects(tabId, {
        type: tab.objType,
        name: tab.nameFilter.trim(),
        limit,
      });
      if (listSeqRef.current[tabId] !== seq) return false;
      const elapsedMs = Math.round(performance.now() - startedAt);
      const rows = Array.isArray(r?.rows) ? r.rows : [];
      const list: ObjectRow[] = rows.map((raw: any) => toObjectRow(raw, tab.session.user || '%'));
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : {};
      const total = explorerTotalForRawCounts(tab.objType, counts) || list.length;
      const present = [...new Set(list.map(o => explorerGroupKey(o.type)))];
      const limits: Record<string, number> = {};
      const sqlTypes: Record<string, string> = {};
      for (const o of list) {
        const key = explorerGroupKey(o.type);
        if (!sqlTypes[key]) sqlTypes[key] = o.type;
      }
      for (const key of present) limits[key] = limit;
      detailSeqRef.current[tabId] = (detailSeqRef.current[tabId] ?? 0) + 1;
      patchTab(tabId, current => ({
        objects: list,
        expandedTypes: present,
        groupLimits: limits,
        groupSqlTypes: sqlTypes,
        loadingTypes: [],
        objectCounts: counts,
        objectTotal: total,
        listedFilter: filterKey(tab.objType, tab.nameFilter),
        selected: null,
        objectPanel: null,
        bottom: isDetailTab(current.bottom) ? 'results' : current.bottom,
        ...(canBeSilent ? {} : { busy: null }),
        ...(opts.keepStatus
          ? {}
          : {
              status: {
                tone: 'ok' as const,
                text: `Explorer: ${list.length} de ${total} correspondência(s) para "${tab.nameFilter.trim()}" · ${elapsedMs} ms.`,
              },
              lastError: null,
            }),
      }));
      return true;
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return false;
      if (!canBeSilent) patchTab(tabId, { busy: null });
      failFor(tabId, 'Erro na busca de objetos', e);
      return false;
    }
  }

  /** Dispatcher do Explorer. Tipo/nome decidem entre overview colapsado,
      grupo único ou pesquisa. */
  async function loadObjects(opts: {
    tabId?: string;
    keepStatus?: boolean;
    invalidate?: boolean;
    /** Refresh manual/DDL: mantém os grupos expandidos e seus limits. */
    preserveView?: boolean;
  } = {}): Promise<void> {
    const tabId = opts.tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    if (tab.nameFilter.trim()) {
      await loadExplorerSearch({ ...opts, silent: Boolean(opts.preserveView) });
      return;
    }
    if (isExactExplorerType(tab.objType)) {
      const key = explorerGroupKey(tab.objType);
      const priorLimit = tab.groupLimits[key] ?? EXPLORER_PAGE_SIZE;
      if (
        !(await loadExplorerCounts({
          ...opts,
          resetView: !opts.preserveView,
          clearSelection: Boolean(opts.preserveView),
          silent: Boolean(opts.preserveView),
        }))
      ) {
        return;
      }
      const after = tabsRef.current.find(t => t.id === tabId);
      if (!after) return;
      await loadExplorerGroup(tab.objType, {
        tabId,
        limit: opts.preserveView
          ? priorLimit
          : after.groupLimits[key] ?? EXPLORER_PAGE_SIZE,
      });
      return;
    }
    if (opts.preserveView) {
      if (
        !(await loadExplorerCounts({
          ...opts,
          resetView: false,
          clearSelection: true,
          silent: true,
        }))
      ) {
        return;
      }
      const after = tabsRef.current.find(t => t.id === tabId);
      if (!after) return;
      for (const key of [...after.expandedTypes]) {
        const current = tabsRef.current.find(t => t.id === tabId);
        if (!current) return;
        const count = explorerGroupCount(current.objectCounts, key);
        if (count <= 0) {
          patchTab(tabId, tabState => ({
            objects: replaceTypeRows(tabState.objects, key, [], row => explorerGroupKey(row.type)),
            expandedTypes: tabState.expandedTypes.filter(t => t !== key),
            groupLimits: Object.fromEntries(
              Object.entries(tabState.groupLimits).filter(([k]) => k !== key),
            ),
            groupSqlTypes: Object.fromEntries(
              Object.entries(tabState.groupSqlTypes).filter(([k]) => k !== key),
            ),
            loadingTypes: tabState.loadingTypes.filter(t => t !== key),
          }));
          continue;
        }
        await loadExplorerGroup(current.groupSqlTypes[key] ?? key, {
          tabId,
          limit: current.groupLimits[key] ?? EXPLORER_PAGE_SIZE,
        });
      }
      return;
    }
    await loadExplorerCounts({ ...opts, resetView: true });
  }

  /** Clique no cabeçalho do grupo: colapsa; ao expandir, busca só aquele tipo. */
  function toggleExplorerType(key: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    const wasExpanded = isTypeExpanded(tab.expandedTypes, key);
    patchTab(tabId, { expandedTypes: toggleExpandedType(tab.expandedTypes, key) });
    if (wasExpanded) return;
    const hasRows = tab.objects.some(o => explorerGroupKey(o.type) === key);
    if (!hasRows && explorerGroupCount(tab.objectCounts, key) > 0) {
      const sqlType =
        tab.groupSqlTypes[key] ??
        (key === 'OUTROS' && isExactExplorerType(tab.objType) ? tab.objType : key);
      void loadExplorerGroup(sqlType, { tabId });
    }
  }

  /** "Carregar mais" de um grupo: cresce só o limite daquele tipo. */
  function loadMoreExplorerGroup(key: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab) return;
    const current = tab.groupLimits[key] ?? EXPLORER_PAGE_SIZE;
    if (current >= EXPLORER_MAX_LIMIT) return;
    const next = Math.min(EXPLORER_MAX_LIMIT, current + EXPLORER_PAGE_SIZE);
    const sqlType = tab.groupSqlTypes[key] ?? key;
    void loadExplorerGroup(sqlType, { tabId, limit: next });
  }

  /** "Expandir tudo" em lote: uma query devolve as primeiras N linhas de cada
   *  tipo visível, em vez de N queries sequenciais. */
  async function expandAllExplorerTypes(keys: string[]) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || keys.length === 0) return;
    const allEntries = keys
      .map(key => ({
        key,
        sqlType:
          tab.groupSqlTypes[key] ??
          (key === 'OUTROS' && isExactExplorerType(tab.objType) ? tab.objType : key),
      }))
      .filter(entry => entry.sqlType && entry.sqlType !== 'OUTROS');
    /* Grupos já carregados não precisam voltar na query; "Expandir tudo" só
       busca os que ainda não têm linhas. */
    const entries = allEntries.filter(
      entry => !tab.objects.some(o => explorerGroupKey(o.type) === entry.key),
    );
    const types = [...new Set(entries.map(entry => entry.sqlType))];

    setExplorerBulk(true);
    const seq = listSeqRef.current[tabId] ?? 0;
    const loadingKeys = entries.map(entry => entry.key);
    const requested = new Set(loadingKeys);
    patchTab(tabId, current => ({
      expandedTypes: expandAllTypes([
        ...current.expandedTypes,
        ...allEntries.map(entry => entry.key),
      ]),
      ...(loadingKeys.length
        ? { loadingTypes: [...new Set([...current.loadingTypes, ...loadingKeys])] }
        : {}),
    }));
    if (entries.length === 0 || types.length === 0) {
      setExplorerBulk(false);
      return;
    }
    try {
      const r = await api().objectsBatch(tabId, {
        types,
        name: tab.nameFilter.trim(),
        limit: EXPLORER_PAGE_SIZE,
      });
      if (listSeqRef.current[tabId] !== seq) return;
      const rows = Array.isArray(r?.rows) ? r.rows : [];
      const list: ObjectRow[] = rows.map((raw: any) => toObjectRow(raw, tab.session.user || '%'));
      const counts =
        r?.counts && typeof r.counts === 'object' ? (r.counts as Record<string, number>) : null;
      const byKey = new Map<string, ObjectRow[]>();
      for (const row of list) {
        const key = explorerGroupKey(row.type);
        const bucket = byKey.get(key);
        if (bucket) bucket.push(row);
        else byKey.set(key, [row]);
      }
      const limits = { ...tab.groupLimits };
      const sqlTypes = { ...tab.groupSqlTypes };
      for (const entry of entries) {
        limits[entry.key] = EXPLORER_PAGE_SIZE;
        sqlTypes[entry.key] = entry.sqlType;
      }
      patchTab(tabId, current => {
        let nextObjects = current.objects;
        for (const entry of entries) {
          nextObjects = replaceTypeRows(
            nextObjects,
            entry.key,
            byKey.get(entry.key) ?? [],
            row => explorerGroupKey(row.type),
          );
        }
        return {
          objects: nextObjects,
          ...(counts
            ? {
                objectCounts: counts,
                objectTotal:
                  explorerTotalForRawCounts(tab.objType, counts) || current.objectTotal,
              }
            : {}),
          groupLimits: limits,
          groupSqlTypes: sqlTypes,
          loadingTypes: current.loadingTypes.filter(key => !requested.has(key)),
        };
      });
    } catch (e: any) {
      if (listSeqRef.current[tabId] !== seq) return;
      patchTab(tabId, current => ({
        loadingTypes: current.loadingTypes.filter(key => !requested.has(key)),
      }));
      failFor(tabId, 'Erro ao expandir os tipos', e);
    } finally {
      setExplorerBulk(false);
    }
  }


  async function loadSource(o: ObjectRow) {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const seq = (detailSeqRef.current[tabId] ?? 0) + 1;
    detailSeqRef.current[tabId] = seq; // cancela um detalhe/fonte em voo
    patchTab(tabId, {
      objectPanel: null,
      busy: 'source',
      bottom: 'source',
      selected: `${o.owner}.${o.name}`,
      source: '',
      sourceErrors: [],
      sourceErrorsAt: null,
      sourceRef: { owner: o.owner, name: o.name, type: normalizeType(o.type) },
      lastError: null,
    });
    try {
      const sourceType = normalizeType(o.type);
      const sourcePromise = api().source(tabId, o.owner, o.name, o.type);
      /* ALL_ERRORS é a fonte da linha exata também para um objeto que já estava
         inválido antes desta sessão (não só após compilar no Program Window). */
      const errorsPromise = isCompilableSourceType(sourceType)
        ? api().errors(tabId, o.owner, o.name, sourceType).catch(() => [])
        : Promise.resolve([]);
      const [s, rawErrors] = await Promise.all([sourcePromise, errorsPromise]);
      if (detailSeqRef.current[tabId] !== seq) return;
      const errors = normalizeCompileErrors(rawErrors);
      const firstError = errors.find(e => e.line > 0);
      patchTab(tabId, {
        source: s ?? '',
        sourceErrors: errors,
        sourceErrorsAt: errors.length ? Date.now() : null,
        status: {
          tone: errors.length ? 'danger' : 'ok',
          text: errors.length
            ? `Fonte carregada: ${o.owner}.${o.name} (${o.type}) — ${errors.length} erro(s)${
                firstError ? ` · primeira linha ${firstError.line}` : ''
              }.`
            : s
              ? `Fonte carregada: ${o.owner}.${o.name} (${o.type}).`
              : `all_source vazio para ${o.owner}.${o.name} (${o.type}).`,
        },
        lastError: null,
      });
    } catch (e: any) {
      if (detailSeqRef.current[tabId] !== seq) return;
      failFor(tabId, `Erro ao carregar ${o.owner}.${o.name}`, e);
    } finally {
      if (detailSeqRef.current[tabId] === seq) patchTab(tabId, { busy: null });
    }
  }

  /* Objeto selecionado: uma chamada IPC traz as seções do tipo. A primeira aba
     (Estrutura, Propriedades ou Cabeçalho) abre primeiro; Dados é um SELECT
     read-only limitado à primeira página. Package recebe cabeçalho + corpo. */
  async function loadObjectDetails(o: ObjectRow, kind: ObjectKind) {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const seq = (detailSeqRef.current[tabId] ?? 0) + 1;
    detailSeqRef.current[tabId] = seq;
    /* TABLE/PACKAGE/INDEX carregam só a primeira aba; VIEW carrega as seis em
       pré-carga progressiva (Estrutura primeiro; Modelo e dicionário em
       chamadas próprias; Dados na sessão da aba). */
    const lazy =
      kind === 'TABLE' || kind === 'PACKAGE' || kind === 'INDEX';
    const viewPending: DetailTab[] = [
      'structure', 'data', 'constraints', 'tables', 'model', 'ddl',
    ];
    const first = firstDetailTab(kind);
    patchTab(tabId, {
      busy: 'detail',
      bottom: first,
      selected: `${o.owner}.${o.name}`,
      lastError: null,
      objectPanel: {
        kind,
        owner: o.owner,
        name: o.name,
        loading: true,
        loadingSection: kind === 'VIEW' ? null : lazy ? first : null,
        loadingSections: kind === 'VIEW' ? viewPending : undefined,
        specErrors: [],
        bodyErrors: [],
        errorsAt: null,
      },
    });
    try {
      if (kind === 'TABLE') {
        const structure = await api().objectSection(tabId, o.owner, o.name, kind, 'structure');
        if (detailSeqRef.current[tabId] !== seq) return;
        const details: ObjectDetails = { structure };
        patchTab(tabId, {
          objectPanel: {
            kind,
            owner: o.owner,
            name: o.name,
            loading: false,
            loadingSection: null,
            details,
            specErrors: [],
            bodyErrors: [],
            errorsAt: null,
          },
          busy: null,
          lastError: null,
          status: objectDetailsStatus(kind, o.owner, o.name, details),
        });
        return;
      }

      if (kind === 'VIEW') {
        const sectionError = (message: string) => ({
          columns: [] as string[],
          rows: [] as any[],
          error: message,
        });
        const errorDdl = (message: string) => ({ text: '', error: message });
        const merge = (patch: Partial<ObjectDetails>, done: DetailTab[]) => {
          if (detailSeqRef.current[tabId] !== seq) return;
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            const details: ObjectDetails = { ...(cp.details ?? {}), ...patch };
            return {
              objectPanel: {
                ...cp,
                details,
                loadingSections: pendingAfter(cp.loadingSections, done) as DetailTab[],
              },
              status: objectDetailsStatus('VIEW', cp.owner, cp.name, details),
            };
          });
        };

        /* Ordem obrigatória: Estrutura, Modelo e lote de dicionário. */
        const structurePromise = api().objectSection(
          tabId, o.owner, o.name, 'VIEW', 'structure',
        );
        const modelPromise = api().viewJoinGraph(tabId, o.owner, o.name);
        const dictionaryPromise = api().viewSections(tabId, o.owner, o.name);

        try {
          const structure = await structurePromise;
          if (detailSeqRef.current[tabId] !== seq) return;
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            const details: ObjectDetails = { structure };
            return {
              objectPanel: {
                ...cp,
                loading: false,
                loadingSections: pendingAfter(
                  cp.loadingSections,
                  ['structure'],
                ) as DetailTab[],
                details,
              },
              busy: null,
              lastError: null,
              status: objectDetailsStatus('VIEW', cp.owner, cp.name, details),
            };
          });
        } catch (e: any) {
          if (!isCurrentSequence(detailSeqRef.current, tabId, seq)) return;
          const message = ipcMessage(e);
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            const details: ObjectDetails = { structure: sectionError(message) };
            return {
              objectPanel: {
                ...cp,
                loading: false,
                loadingSections: pendingAfter(
                  cp.loadingSections,
                  ['structure'],
                ) as DetailTab[],
                details,
              },
              busy: null,
              lastError: message,
              status: objectDetailsStatus('VIEW', cp.owner, cp.name, details),
            };
          });
        }

        /* Um clique mais novo na mesma view invalida esta tentativa antes de
           disparar Dados na sessão da aba. */
        if (!isCurrentSequence(detailSeqRef.current, tabId, seq)) return;

        /* Só depois da Estrutura: Dados não compete com ela na fila da aba. */
        const dataPromise = api()
          .objectSection(tabId, o.owner, o.name, 'VIEW', 'data')
          .catch((e: any) => ({
            columns: [],
            rows: [],
            columnInfo: [],
            truncated: false,
            error: ipcMessage(e),
          }));

        try {
          const model: any = await modelPromise;
          if (detailSeqRef.current[tabId] !== seq) return;
          const section: ViewJoinGraphSection =
            model && model.ok === true && model.graph
              ? { graph: model.graph }
              : { error: String(model?.error ?? 'Modelo de joins indisponível.') };
          merge({ model: section }, ['model']);
        } catch (e: any) {
          merge({ model: { error: ipcMessage(e) } }, ['model']);
        }

        try {
          const dictionary: any = await dictionaryPromise;
          if (detailSeqRef.current[tabId] !== seq) return;
          merge(
            {
              constraints: dictionary?.constraints ?? sectionError('Constraints indisponíveis.'),
              tables: dictionary?.tables ?? sectionError('Tabelas indisponíveis.'),
              ddl: dictionary?.ddl ?? errorDdl('Script indisponível.'),
            },
            ['constraints', 'tables', 'ddl'],
          );
        } catch (e: any) {
          const message = ipcMessage(e);
          merge(
            {
              constraints: sectionError(message),
              tables: sectionError(message),
              ddl: errorDdl(message),
            },
            ['constraints', 'tables', 'ddl'],
          );
        }

        try {
          const data = await dataPromise;
          merge({ data }, ['data']);
        } catch (e: any) {
          merge(
            {
              data: {
                columns: [],
                rows: [],
                columnInfo: [],
                truncated: false,
                error: ipcMessage(e),
              },
            },
            ['data'],
          );
        }

        if (detailSeqRef.current[tabId] === seq) {
          patchTab(tabId, tab => {
            const cp = tab.objectPanel;
            if (!cp || cp.kind !== 'VIEW' || cp.owner !== o.owner || cp.name !== o.name) {
              return {};
            }
            return {
              busy: null,
              lastError: null,
              objectPanel: { ...cp, loading: false, loadingSections: [] },
            };
          });
        }
        return;
      }

      if (kind === 'PACKAGE') {
        const [spec, specRaw] = await Promise.all([
          api().objectSection(tabId, o.owner, o.name, 'PACKAGE', 'spec'),
          api().errors(tabId, o.owner, o.name, 'PACKAGE').catch(() => []),
        ]);
        if (detailSeqRef.current[tabId] !== seq) return;
        const details: ObjectDetails = { spec: String(spec ?? '') };
        const specErrors = normalizeCompileErrors(specRaw);
        const firstError = specErrors.find(e => e.line > 0);
        const baseStatus = objectDetailsStatus('PACKAGE', o.owner, o.name, details);
        patchTab(tabId, {
          objectPanel: {
            kind,
            owner: o.owner,
            name: o.name,
            loading: false,
            loadingSection: null,
            details,
            specErrors,
            bodyErrors: [],
            errorsAt: specErrors.length ? Date.now() : null,
          },
          busy: null,
          lastError: null,
          status: specErrors.length
            ? {
                tone: 'danger',
                text: `${baseStatus.text} — ${specErrors.length} erro(s)${
                  firstError ? ` · primeira linha ${firstError.line}` : ''
                }.`,
              }
            : baseStatus,
        });
        return;
      }

      if (kind === 'INDEX' || kind === 'JOB') {
        const properties = await api().objectSection(
          tabId,
          o.owner,
          o.name,
          kind,
          'properties',
        );
        if (detailSeqRef.current[tabId] !== seq) return;
        const details: ObjectDetails = { properties };
        patchTab(tabId, {
          objectPanel: {
            kind,
            owner: o.owner,
            name: o.name,
            loading: false,
            loadingSection: null,
            details,
            specErrors: [],
            bodyErrors: [],
            errorsAt: null,
          },
          busy: null,
          lastError: null,
          status: objectDetailsStatus(kind, o.owner, o.name, details),
        });
        return;
      }

      /* SEQUENCE: propriedades + script (START WITH vem do DDL). */
      const d = await api().objectDetails(tabId, o.owner, o.name, kind);
      if (detailSeqRef.current[tabId] !== seq) return;
      patchTab(tabId, {
        objectPanel: {
          kind,
          owner: o.owner,
          name: o.name,
          loading: false,
          loadingSection: null,
          details: d,
          specErrors: [],
          bodyErrors: [],
          errorsAt: null,
        },
        busy: null,
        lastError: null,
        status: objectDetailsStatus(kind, o.owner, o.name, d),
      });
    } catch (e: any) {
      if (detailSeqRef.current[tabId] !== seq) return;
      const msg = ipcMessage(e);
      patchTab(tabId, {
        busy: null,
        objectPanel: {
          kind,
          owner: o.owner,
          name: o.name,
          loading: false,
          loadingSection: null,
          error: msg,
        },
        status: { tone: 'danger', text: `Erro ao abrir ${o.owner}.${o.name}: ${msg}` },
        lastError: msg,
      });
    }
  }

  /** Carrega uma seção sob demanda e faz merge no painel atual. */
  async function loadObjectSection(panel: ObjectPanel, section: DetailTab) {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const current = tabsRef.current.find(t => t.id === tabId);
    const p = current?.objectPanel;
    if (
      !p ||
      p.loading ||
      p.kind !== panel.kind ||
      p.owner !== panel.owner ||
      p.name !== panel.name ||
      p.loadingSection === section ||
      p.loadingSections?.includes(section)
    ) {
      return;
    }
    if (p.details && (p.details as any)[section] !== undefined) return;
    /* O Modelo de chamadas do package é carregado pelo CallModelPanel, que
       também controla cache e expansões. */
    if (section === 'model' && p.kind === 'PACKAGE') return;
    patchTab(tabId, currentTab => {
      const cp = currentTab.objectPanel;
      if (!cp || cp.loading || cp.loadingSection === section) return {};
      return { objectPanel: { ...cp, loadingSection: section } };
    });
    try {
      if (section === 'body' && p.kind === 'PACKAGE') {
        const [body, bodyRaw] = await Promise.all([
          api().objectSection(tabId, p.owner, p.name, 'PACKAGE', 'body'),
          api().errors(tabId, p.owner, p.name, 'PACKAGE BODY').catch(() => []),
        ]);
        const bodyErrors = normalizeCompileErrors(bodyRaw);
        patchTab(tabId, currentTab => {
          const cp = currentTab.objectPanel;
          if (!cp || cp.owner !== p.owner || cp.name !== p.name || cp.kind !== p.kind) return {};
          const details: ObjectDetails = { ...cp.details, body: String(body ?? '') };
          const baseStatus = objectDetailsStatus(cp.kind, cp.owner, cp.name, details);
          const errorCount = bodyErrors.length + (cp.specErrors?.length ?? 0);
          return {
            objectPanel: {
              ...cp,
              loadingSection: null,
              details,
              bodyErrors,
              errorsAt: bodyErrors.length ? Date.now() : cp.errorsAt ?? null,
            },
            status: errorCount
              ? {
                  tone: 'danger' as const,
                  text: `${baseStatus.text} — ${errorCount} erro(s) no package.`,
                }
              : baseStatus,
          };
        });
        return;
      }

      const data = await api().objectSection(tabId, p.owner, p.name, p.kind, section);
      patchTab(tabId, currentTab => {
        const cp = currentTab.objectPanel;
        if (!cp || cp.owner !== p.owner || cp.name !== p.name || cp.kind !== p.kind) return {};
        const details: ObjectDetails = { ...cp.details, [section]: data };
        return {
          objectPanel: { ...cp, loadingSection: null, details },
          status: objectDetailsStatus(cp.kind, cp.owner, cp.name, details),
        };
      });
    } catch (e: any) {
      const msg = ipcMessage(e);
      patchTab(tabId, currentTab => {
        const cp = currentTab.objectPanel;
        if (!cp || cp.owner !== p.owner || cp.name !== p.name || cp.kind !== p.kind) return {};
        const details: ObjectDetails = {
          ...cp.details,
          [section]:
            section === 'ddl'
              ? { text: '', error: msg }
              : section === 'spec' || section === 'body'
                ? ''
                : { columns: [], rows: [], error: msg },
        };
        return {
          objectPanel: { ...cp, loadingSection: null, details },
          lastError: msg,
          status: { tone: 'danger' as const, text: `Erro ao carregar ${section} de ${cp.owner}.${cp.name}: ${msg}` },
        };
      });
    }
  }

  /** Despacho do Explorer: tipos com detalhe próprio; os demais abrem all_source. */
  function openObject(o: ObjectRow) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (tab && (tab.program || tab.diagram || tab.command)) {
      infoFor(tab.id, 'Explorer indisponível no Program Window/Modelo/Command Window — selecione uma aba SQL para navegar.');
      return;
    }
    const kind = objectKindOf(o.type);
    if (kind) void loadObjectDetails(o, kind);
    else void loadSource(o);
  }

  /* ---------------- Explorer: popup de objeto (Editar/Compilar/Dropar) -------
     O mesmo popup vale para Explorer e editor; Editar abre a definição direto
     do banco; Recompile mostra os erros na fonte do objeto; Drop tenta o DROP
     simples e reage a ORA-2449 (TABLE)/ORA-2303 (TYPE) pedindo sufixo no
     diálogo. */

  function openObjectMenu(o: ObjectRow, x: number, y: number) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const editable = isCompilableSourceType(o.type);
    const isJob = Boolean(o.job) || normalizeType(o.type) === 'JOB';
    if (!editable && !isDropEnabledType(o.type) && !isJob) return; // sem ação aplicável (LOB…)
    setObjMenu({
      tabId,
      o,
      x: Math.max(8, Math.min(x, window.innerWidth - 210)),
      y: Math.max(8, Math.min(y, window.innerHeight - 190)),
    });
  }

  /** "Editar" direto do Explorer: lê ALL_SOURCE numa sessão própria e abre o
      Program Window — literalmente o mesmo fluxo do botão Editar do painel
      Fonte; se a fonte já estiver aberta, ela recebe o foco. */
  async function editExplorerObject(o: ObjectTarget, opts?: { debug?: boolean }) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const type = normalizeType(o.type);
    if (!isCompilableSourceType(type)) return;
    const debug = Boolean(opts?.debug);
    if (debug && !debugEntryType(type)) return;
    patchTab(tabId, { busy: 'source' });
    try {
      if (type === 'PACKAGE' || type === 'PACKAGE BODY') {
        /* Package abre multi-unit: Cabeçalho e Corpo carregam
           JUNTOS na mesma janela; Corpo vazio no banco → sub-aba desabilitada. */
        const [spec, body] = await Promise.all([
          api().source(tabId, o.owner, o.name, 'PACKAGE'),
          api().source(tabId, o.owner, o.name, 'PACKAGE BODY'),
        ]);
        if (!String(spec ?? '').trim()) {
          infoFor(tabId, `all_source vazio para ${o.owner}.${o.name} (${o.type}) — nada para editar.`);
          return;
        }
        if (debug && !String(body ?? '').trim()) {
          infoFor(tabId, `Package sem corpo — nada a depurar em ${o.owner}.${o.name}.`);
          return;
        }
        await createSourceTab({
          connectionId: tab.connectionId,
          originTabId: tabId,
          origin: 'source',
          owner: o.owner,
          name: o.name,
          type: 'PACKAGE',
          source: spec,
          companion: { type: 'PACKAGE BODY', source: String(body ?? '') },
          debug,
        });
        return;
      }
      const source: string = await api().source(tabId, o.owner, o.name, o.type);
      if (!String(source ?? '').trim()) {
        infoFor(tabId, `all_source vazio para ${o.owner}.${o.name} (${o.type}) — nada para editar.`);
        return;
      }
      await createSourceTab({
        connectionId: tab.connectionId,
        originTabId: tabId,
        origin: 'source',
        owner: o.owner,
        name: o.name,
        type,
        source,
        debug,
      });
    } catch (e: any) {
      failFor(tabId, `Erro ao abrir a fonte de ${o.owner}.${o.name}`, e);
    } finally {
      patchTab(tabId, { busy: null });
    }
  }

  /** Botão/item Debug do Explorer (PRD-003): mesmo fluxo do Editar, já no
      modo debug. Package sem body é recusado antes de abrir a janela (FR-2). */
  async function openDebugExplorerObject(o: ObjectTarget) {
    await editExplorerObject(o, { debug: true });
  }

  /** "Compilar" do Explorer: recompila a fonte armazenada em ALL_SOURCE numa sessão
      de DDL transitória. */
  async function compileExplorerObject(o: ObjectRow, password?: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const type = normalizeType(o.type);
    if (!isCompilableSourceType(type)) return;
    patchTab(tabId, { busy: 'source' });
    try {
      const res: any = await api().objectCompile({
        connectionId: tab.connectionId,
        owner: o.owner,
        name: o.name,
        type,
        password,
      });
      if (res?.status === 'need-password') {
        setPwError(null);
        setPwPrompt({ id: tab.connectionId, job: { job: 'compile', o } });
        infoFor(tabId, 'Informe a senha para abrir a sessão de compilação.');
        return;
      }
      if (res?.ok) {
        /* Mensagem "Compiled successfully"; a invalidade da linha do
           Explorer é limpa como num Recompile bem-sucedido. */
        clearCompletionCache();
        patchExplorerObjectStatus(tab.connectionId, o.owner, o.name, type, false);
        try {
          await api().objectsInvalidate(tab.connectionId);
        } catch {
          /* cache é otimização */
        }
        patchProgramOrigin(
          tabId,
          { owner: o.owner, name: o.name },
          { origin: 'source', type },
          { errors: [], errorsAt: null },
        );
        okFor(tabId, `Compilação concluída com sucesso: ${o.owner}.${o.name} (${o.type}).`);
        return;
      }
      /* `executed` = o DDL chegou ao Oracle (mesmo inválido): STATUS mudou.
         Falha antes do Oracle (transporte, fonte wrapped/vazia) mantém STATUS. */
      if (res?.executed === true) {
        patchExplorerObjectStatus(tab.connectionId, o.owner, o.name, type, true);
        try {
          await api().objectsInvalidate(tab.connectionId);
        } catch {
          /* cache é otimização */
        }
      }
      await loadSource(o);
      const message = String(res?.error ?? 'A compilação falhou sem detalhes do Oracle.');
      const firstError = normalizeCompileErrors(res?.errors).find(e => e.line > 0);
      if (res?.executed === true) {
        const errors = normalizeCompileErrors(res?.errors);
        patchTab(tabId, {
          busy: null,
          lastError: `Compilação com erros em ${o.owner}.${o.name}: ${message}`,
          status: {
            tone: 'danger',
            text:
              errors.length
                ? `Compilação com erros em ${o.owner}.${o.name}: ${errors.length} erro(s)${
                    firstError ? ` · primeira linha ${firstError.line}` : ''
                  }.`
                : `Compilação com erros em ${o.owner}.${o.name}: ${message}`,
          },
        });
      } else {
        patchTab(tabId, {
          busy: null,
          lastError: `Falha ao compilar ${o.owner}.${o.name}: ${message}`,
          status: { tone: 'danger', text: `Falha ao compilar ${o.owner}.${o.name}: ${message}` },
        });
      }
    } catch (e: any) {
      failFor(tabId, `Falha ao compilar ${o.owner}.${o.name}`, e);
    } finally {
      patchTab(tabId, { busy: null });
    }
  }

  /** Invalida o DER de todas as abas vivas da conexão após DDL estrutural.
      `serverKilled` fica como está (dados antigos visíveis, §9.7).
      A época sobe mesmo sem aba DER aberta: uma carga em voo da conexão não
      pode terminar com `stale: false` depois do DDL. */
  function markDiagramsStale(connectionId: string) {
    ddlEpochRef.current[connectionId] = (ddlEpochRef.current[connectionId] ?? 0) + 1;
    setTabs(prev => {
      let changed = false;
      const next = prev.map(tab => {
        if (tab.connectionId !== connectionId || !tab.diagram || tab.serverKilled) return tab;
        changed = true;
        return { ...tab, diagram: { ...tab.diagram, stale: true } };
      });
      if (!changed) return prev;
      return next;
    });
  }

  /** Recarrega a listagem do Explorer após DDL estrutural. DDL muda o dicionário para TODA a conexão: todas as abas SQL
      dela recarregam, e a aba que originou o DDL mantém o feedback na status
      bar (keepStatus) — sem isso o texto padrão "Explorer: N objeto(s)…"
      apagaria a mensagem do DROP/CREATE dependendo da ordem dos patch. */
  async function refreshExplorersForDdl(
    connectionId: string | null,
    opts: { keepStatusTabId?: string } = {},
  ) {
    /* DDL muda o dicionário para a conexão inteira. Invalida uma vez e deixa as
       abas compartilharem o cache/in-flight da próxima página (evita N queries). */
    if (connectionId) {
      markDiagramsStale(connectionId);
      try {
        await api().objectsInvalidate(connectionId);
      } catch {
        /* cache é otimização: falha não impede o refresh; o TTL cobre o resto */
      }
    }
    /* A aba visível (e a que originou o DDL, se diferente) recarrega agora;
       as demais abas SQL da conexão só têm a listagem invalidada e consultam
       o dicionário quando voltarem a ficar ativas — evita N IPC por DDL. */
    const activeId = activeTabIdRef.current;
    const candidates = tabsRef.current.filter(
      t => !t.program && !t.diagram && !t.command && t.connectionId === connectionId,
    );
    const reloadIds = new Set<string>();
    const invalidateIds = new Set<string>();
    for (const t of candidates) {
      if (t.id === activeId || t.id === opts.keepStatusTabId) reloadIds.add(t.id);
      else if (t.listedFilter != null) invalidateIds.add(t.id);
    }
    if (invalidateIds.size) {
      setTabs(prev =>
        prev.map(t =>
          invalidateIds.has(t.id) && t.listedFilter != null
            ? { ...t, listedFilter: null }
            : t,
        ),
      );
    }
    for (const t of candidates) {
      if (!reloadIds.has(t.id)) continue;
      void loadObjects({
        tabId: t.id,
        keepStatus: opts.keepStatusTabId === t.id,
        preserveView: true,
      });
    }
  }

  /** "Dropar": confirmação, DROP numa sessão transitória e reação a
      dependências. Sem sufixo o drop simples vai primeiro; ORA-2449 (TABLE)
      pede `cascade constraints` e ORA-2303 (TYPE) pede `force` — reabre o
      diálogo confirmado pelo usuário (fluxo mensagem de drop/mensagem de drop,
      desvio de suffixo registrado em docs/GUIDELINES.md). */
  async function dropExplorerObject(o: ObjectRow, password?: string, cascade: DropCascadeMode | null = null) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const type = normalizeType(o.type);
    if (!isDropEnabledType(type)) return;
    setConfirmBusy(true);
    try {
      const res: any = await api().objectDrop({
        connectionId: tab.connectionId,
        owner: o.owner,
        name: o.name,
        type,
        password,
        cascade: cascade ?? undefined,
      });
      if (res?.status === 'need-password') {
        setConfirm(null);
        setPwError(null);
        setPwPrompt({ id: tab.connectionId, job: { job: 'drop', o } });
        infoFor(tabId, 'Informe a senha para abrir a sessão de DROP no banco.');
        return;
      }
      if (!res?.ok && res?.status === 'referenced-fk') {
        setConfirm({ kind: 'object-cascade', o, mode: 'constraints', error: String(res?.error ?? '') });
        return;
      }
      if (!res?.ok && res?.status === 'referenced-type') {
        setConfirm({ kind: 'object-cascade', o, mode: 'force', error: String(res?.error ?? '') });
        return;
      }
      setConfirm(null);
      if (res?.ok) {
        clearCompletionCache();
        /* Feedback do DROP fica na status bar (keepStatus): a recarga da listagem
           não pode sobrescrever "Drop concluído…" — mesmo padrão do feedback de CREATE. */
        void refreshExplorersForDdl(tab.connectionId, { keepStatusTabId: tabId });
        const label = objectDdlLabel(type);
        /* Feedback por tipo — "Table dropped" etc., tradução pt-BR local. */
        const note =
          type === 'TABLE'
            ? ' A tabela foi para a lixeira do banco (recycle bin) e pode ser restaurada.'
            : '';
        okFor(tabId, `Drop concluído: ${label} ${o.owner}.${o.name} removido do banco.${note}`);
      } else {
        const msg = String(res?.error ?? 'falha desconhecida');
        patchTab(tabId, {
          lastError: `Erro ao dropar ${o.owner}.${o.name}: ${msg}`,
          status: { tone: 'danger', text: `Erro ao dropar ${o.owner}.${o.name} (${o.type}): ${msg}` },
        });
      }
    } catch (e: any) {
      setConfirm(null);
      failFor(tabId, `Erro ao dropar ${o.owner}.${o.name}`, e);
    } finally {
      setConfirmBusy(false);
    }
  }

  /* ---------------- Explorer: ações de job (Habilitar/Desabilitar/Executar) */
  async function applyJobAction(o: ObjectRow, action: JobActionOp, password?: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    if (!o.job) return;
    const job = o.job;
    setConfirmBusy(true);
    patchTab(tabId, { busy: 'source' });
    try {
      const res: any = await api().jobAction({
        connectionId: tab.connectionId,
        owner: o.owner,
        name: o.name,
        kind: job.kind,
        action,
        password,
      });
      if (res?.status === 'need-password') {
        setConfirm(null);
        setPwError(null);
        const promptJob =
          action === 'enable' ? 'job-enable' : action === 'disable' ? 'job-disable' : 'job-run';
        setPwPrompt({ id: tab.connectionId, job: { job: promptJob, o } });
        infoFor(tabId, 'Informe a senha para abrir a sessão de controle do job no banco.');
        return;
      }
      setConfirm(null);
      if (res?.ok) {
        okFor(tabId, jobActionSuccessMessage(o, action));
        await loadObjects({ tabId, preserveView: true, keepStatus: true });
      } else {
        const text = jobActionErrorMessage(o, action, String(res?.error ?? ''));
        patchTab(tabId, { lastError: text, status: { tone: 'danger', text } });
        /* Recarrega o grupo para o badge refletir o estado real do banco
           (ex.: snapshot desatualizado de um job acabou de mudar). */
        await loadObjects({ tabId, preserveView: true, keepStatus: true });
      }
    } catch (e: any) {
      setConfirm(null);
      failFor(tabId, `Erro ao executar ação no job ${o.owner}.${o.name}`, e);
    } finally {
      patchTab(tabId, { busy: null });
      setConfirmBusy(false);
    }
  }

  async function enableJob(o: ObjectRow, password?: string) {
    await applyJobAction(o, 'enable', password);
  }

  async function disableJob(o: ObjectRow, password?: string) {
    await applyJobAction(o, 'disable', password);
  }

  async function runJob(o: ObjectRow, password?: string) {
    const tabId = activeTabIdRef.current;
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tabId || !tab || tab.program || tab.diagram || tab.command) return;
    const blocked = jobRunBlockedMessage(o);
    if (blocked) {
      patchTab(tabId, { status: { tone: 'warn', text: blocked } });
      return;
    }
    await applyJobAction(o, 'run', password);
  }

  /** Alterna um breakpoint efêmero no gutter (FR-5). Nunca toca no banco. */
  /** Alterna/remove breakpoint local e sincroniza com o Probe quando há sessão
      (PRD-004/FR-5). Fora de pausa o main bufferiza e aplica no próximo stop. */

  return {
    loadExplorerGroup,
    loadObjects,
    toggleExplorerType,
    loadMoreExplorerGroup,
    expandAllExplorerTypes,
    loadObjectSection,
    openObject,
    openObjectMenu,
    editExplorerObject,
    openDebugExplorerObject,
    compileExplorerObject,
    refreshExplorersForDdl,
    dropExplorerObject,
    enableJob,
    disableJob,
    runJob,
  };
}
