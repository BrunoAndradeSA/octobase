/* Program Window e ciclo de vida de abas de fonte: edição multi-unit,
   compilação, commit throttled, fechamento com transação e desconexão.
   Extraído do App.tsx no G1 como hook para preservar a ordem dos hooks. */
import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  ConfirmState,
  PatchTab,
  PwPromptState,
  SessionTab,
  SourceEditTarget,
  Status,
} from '../app/types';
import type { ProgramOrigin } from '../services/programDocument';
import {
  applyUnitCompile,
  compileOrder,
  createProgramDoc,
  normalizeCompileErrors,
  programHasDirtyUnits,
  programMatchesTarget,
  unitPathKey,
  type CompileError,
  type ProgramUnit,
} from '../services/programDocument';
import {
  createDebugState,
  debugBlockedForPackage,
  debugUnitForEditor,
  isDebugActive,
  pruneBreakpoints,
} from '../debug/programDebug';
import type { OpenResult, PublicConnection } from '../connections/types';
import { programUnitLabel } from '../app/objectMeta';
import { makeProgramCommitId, parseProgramCommitId, programModelPath, resolveProgramUnitText } from './programSource';
import { monacoRuntime } from './monacoRuntime';
import { isSqlDocumentDirty } from './sqlDocument';
import { createSqlCommitScheduler, type SqlCommitScheduler } from './sqlCommit';
import { api, ipcMessage } from '../app/helpers';

const DEFAULT_SQL = '';

export interface ProgramDeps {
  tabsRef: { current: SessionTab[] };
  setTabs: (next: SessionTab[] | ((prev: SessionTab[]) => SessionTab[])) => void;
  setActiveTabId: (id: string | null) => void;
  makeSessionTab: (args: {
    sessionId: string;
    connectionId: string;
    user: string;
    db: string;
    sql: string;
    status: Status;
  }) => SessionTab;
  activateSessionTab: (tab: SessionTab) => void;
  removeTabState: (sessionId: string) => void;
  removeConnectionTabs: (connectionId: string) => void;
  saveSqlForTab: (tabId: string, asNew?: boolean) => Promise<boolean>;
  flushSqlCommit: () => void;
  clearCompletionCache: () => void;
  patchTab: PatchTab;
  ok: (text: string) => void;
  infoFor: (id: string, text: string) => void;
  fail: (prefix: string, e: any, tabId?: string | null) => void;
  failFor: (id: string, prefix: string, e: any) => void;
  beginBusyConn: (id: string) => number;
  endBusyConn: (op: number) => void;
  setGlobalStatus: Dispatch<SetStateAction<Status>>;
  setConnError: Dispatch<SetStateAction<Record<string, string>>>;
  setPwPrompt: Dispatch<SetStateAction<PwPromptState | null>>;
  setPwError: Dispatch<SetStateAction<string | null>>;
  setConfirm: Dispatch<SetStateAction<ConfirmState | null>>;
  setConfirmBusy: Dispatch<SetStateAction<boolean>>;
  pendingProgramOpenRef: MutableRefObject<Map<string, { debug: boolean; origin: ProgramOrigin }>>;
  compileSeqRef: MutableRefObject<Record<string, number>>;
  debugStartSeqRef: MutableRefObject<Record<string, number>>;
  debugOpSeqRef: MutableRefObject<Record<string, number>>;
}

export function useProgramController(deps: ProgramDeps) {
  const {
    tabsRef,
    setTabs,
    setActiveTabId,
    makeSessionTab,
    activateSessionTab,
    removeTabState,
    removeConnectionTabs,
    saveSqlForTab,
    flushSqlCommit,
    clearCompletionCache,
    patchTab,
    ok,
    infoFor,
    fail,
    failFor,
    beginBusyConn,
    endBusyConn,
    setGlobalStatus,
    setConnError,
    setPwPrompt,
    setPwError,
    setConfirm,
    setConfirmBusy,
    pendingProgramOpenRef,
    compileSeqRef,
    debugStartSeqRef,
    debugOpSeqRef,
  } = deps;

  const patchProgramOrigin = useCallback(
    (
      originTabId: string | null,
      doc: { owner: string; name: string },
      unit: Pick<ProgramUnit, 'origin' | 'type'>,
      outcome: { text?: string; errors?: CompileError[]; errorsAt?: number | null } = {},
    ) => {
      if (!originTabId) return;
      const errors = outcome.errors ?? [];
      const errorsAt = outcome.errorsAt ?? null;
      const text = outcome.text;
      const hasText = text !== undefined;
      const originLabel =
        unit.origin === 'source'
          ? `Fonte de ${doc.owner}.${doc.name}`
          : `${unit.origin === 'package-spec' ? 'Cabeçalho' : 'Corpo'} de ${doc.owner}.${doc.name}`;
      const firstError = errors.find(e => e.line > 0);
      const nextStatus: Status | null = errors.length
        ? {
            tone: 'danger',
            text: `${originLabel}: ${errors.length} erro(s) de compilação${
              firstError ? ` · primeira linha ${firstError.line}` : ''
            }.`,
          }
        : hasText
          ? { tone: 'ok', text: `${originLabel} atualizada após a compilação.` }
          : null;
      patchTab(originTabId, tab => {
        if (tab.program) return {};
        if (unit.origin === 'source') {
          const ref = tab.sourceRef;
          if (!ref || ref.owner !== doc.owner || ref.name !== doc.name || ref.type !== unit.type) {
            return {};
          }
          return {
            ...(hasText ? { source: text as string } : {}),
            sourceErrors: errors,
            sourceErrorsAt: errorsAt,
            ...(nextStatus ? { status: nextStatus } : {}),
          };
        }
        const panel = tab.objectPanel;
        if (
          !panel ||
          panel.kind !== 'PACKAGE' ||
          panel.owner !== doc.owner ||
          panel.name !== doc.name ||
          !panel.details
        ) {
          return {};
        }
        return {
          objectPanel: {
            ...panel,
            details: hasText
              ? {
                  ...panel.details,
                  ...(unit.origin === 'package-spec'
                    ? { spec: text as string }
                    : { body: text as string }),
                }
              : panel.details,
            ...(unit.origin === 'package-spec'
              ? { specErrors: errors, errorsAt }
              : { bodyErrors: errors, errorsAt }),
          },
          ...(nextStatus ? { status: nextStatus } : {}),
        };
      });
    },
    [patchTab],
  );

  /** O Explorer lista STATUS do dicionário e guarda a listagem
      em memória por aba. Sem este patch a linha só ficaria vermelha depois de
      reconsultar o dicionário (Enter, troca de filtro ou reabertura do app). O
      objeto é atualizado em todas as abas SQL da mesma conexão, não só na
      origem; vermelho + chip é decisão local de UI, não uma cor documentada. */
  const patchExplorerObjectStatus = useCallback(
    (connectionId: string, owner: string, name: string, type: string, invalid: boolean) => {
      setTabs(prev => {
        let changed = false;
        const next = prev.map(tab => {
          if (tab.connectionId !== connectionId || tab.program || tab.diagram || tab.command) return tab;
          let rowChanged = false;
          const objects = tab.objects.map(row => {
            /* O Explorer representa o package como um único objeto; compilar o
               corpo deve marcar a linha PACKAGE como inválida. */
            const sameType =
              row.type === type || (type === 'PACKAGE BODY' && row.type === 'PACKAGE');
            if (row.owner !== owner || row.name !== name || !sameType || row.invalid === invalid) {
              return row;
            }
            rowChanged = true;
            return { ...row, invalid };
          });
          if (!rowChanged) return tab;
          changed = true;
          return { ...tab, objects };
        });
        if (!changed) return prev;
        return next;
      });
    },
    [],
  );

  /** Abre a sessão própria do Program Window. Uma sessão separada garante que o
      commit implícito do DDL de compilação não confirme a transação da SQL Window. */
  const createSourceTab = useCallback(
    async (target: SourceEditTarget, password?: string) => {
      /* FR-2: package sem corpo não entra no modo debug — nada executável no
         Probe. Só bloqueia quando a ausência é conhecida (companion presente e
         vazio); alvo vindo da aba Fonte sem companion é completado antes. */
      if (target.debug && debugBlockedForPackage(target)) {
        infoFor(target.originTabId, `Package sem corpo — nada a depurar em ${target.owner}.${target.name}.`);
        return;
      }
      if (target.debug) {
        /* P3/Decisão 2: o v1 só depura o próprio schema. */
        const origin = tabsRef.current.find(item => item.id === target.originTabId);
        const user = origin?.session.user;
        if (user && target.owner.toUpperCase() !== user.toUpperCase()) {
          infoFor(
            target.originTabId,
            `Debug v1 só no próprio schema (${user}); ${target.owner}.${target.name} é externo.`,
          );
          return;
        }
      }

      /* FR-3: dedupe também neste caminho (popmenu do Explorer, Ctrl+Click e
         retomada por senha). `openSourceEditor` já deduplica, mas o fluxo
         direto do Explorer não passava por lá. */
      const existing = tabsRef.current.find(
        item =>
          item.program &&
          item.connectionId === target.connectionId &&
          programMatchesTarget(item.program, {
            owner: target.owner,
            name: target.name,
            type: target.type,
          }),
      );
      if (existing) {
        if (target.debug) {
          const body = existing.program?.units.find(unit => unit.type === 'PACKAGE BODY');
          if (target.type === 'PACKAGE' && (!body || !body.enabled)) {
            infoFor(target.originTabId, `Package sem corpo — nada a depurar em ${target.owner}.${target.name}.`);
            return;
          }
          if (!existing.debug) {
            patchTab(existing.id, {
              debug: createDebugState({
                owner: target.owner,
                name: target.name,
                type: target.type,
              }),
            });
          }
        }
        if (target.origin === 'package-body') {
          patchTab(existing.id, item => {
            const idx = item.program?.units.findIndex(
              unit => unit.type === 'PACKAGE BODY' && unit.enabled,
            ) ?? -1;
            return idx > 0 && item.program
              ? { program: { ...item.program, unitIdx: idx } }
              : {};
          });
        }
        setActiveTabId(existing.id);
        return;
      }

      const openKey = `${target.connectionId}|${target.owner}|${target.name}`;
      const pending = pendingProgramOpenRef.current.get(openKey);
      if (pending) {
        /* Duplo clique ou Editar→Debug enquanto a conexão abre: não abre uma
           segunda janela; atualiza a intenção e avisa o usuário. */
        pending.debug = pending.debug || Boolean(target.debug);
        if (target.origin === 'package-body') pending.origin = 'package-body';
        infoFor(
          target.originTabId,
          `Abrindo ${target.owner}.${target.name} — aguarde a conexão da janela.`,
        );
        return;
      }
      pendingProgramOpenRef.current.set(openKey, {
        debug: Boolean(target.debug),
        origin: target.origin,
      });

      const busyOp = beginBusyConn(target.connectionId);
      try {
        const r: OpenResult = await api().connectionsOpen({
          id: target.connectionId,
          password,
          role: 'program',
        });
        if (r.status === 'connected') {
          const sessionId = r.sessionId;
          if (!sessionId) throw new Error('O main não devolveu a sessão do editor.');
          const tab = makeSessionTab({
            sessionId,
            connectionId: target.connectionId,
            user: r.user ?? '',
            db: r.db ?? '',
            sql: DEFAULT_SQL,
            status: {
              tone: 'ok',
              text: `Program Window: ${target.owner}.${target.name} (${target.type}) aberto para edição.`,
            },
          });
          tab.program = createProgramDoc(
            {
              origin: target.origin,
              owner: target.owner,
              name: target.name,
              type: target.type,
              source: target.source,
              originTabId: target.originTabId,
            },
            target.companion,
          );
          const intent = pendingProgramOpenRef.current.get(openKey);
          if (intent?.debug) {
            tab.debug = createDebugState({
              owner: target.owner,
              name: target.name,
              type: target.type,
            });
          }
          if (intent?.origin === 'package-body' && tab.program) {
            const bodyIdx = tab.program.units.findIndex(
              unit => unit.type === 'PACKAGE BODY' && unit.enabled,
            );
            if (bodyIdx > 0) tab.program = { ...tab.program, unitIdx: bodyIdx };
          }
          activateSessionTab(tab);
          setConnError(prev => {
            const nextErrors = { ...prev };
            delete nextErrors[target.connectionId];
            return nextErrors;
          });
        } else if (r.status === 'need-password') {
          setPwError(null);
          setPwPrompt({ id: target.connectionId, source: target });
          infoFor(target.originTabId, 'Informe a senha para abrir a sessão do editor de fonte.');
        } else {
          const msg = r.message ?? 'falha desconhecida';
          setConnError(prev => ({ ...prev, [target.connectionId]: msg }));
          failFor(target.originTabId, 'Falha ao abrir o editor de fonte', new Error(msg));
        }
      } catch (e: any) {
        failFor(target.originTabId, 'Falha ao abrir o editor de fonte', e);
      } finally {
        pendingProgramOpenRef.current.delete(openKey);
        endBusyConn(busyOp);
      }
    },
    [activateSessionTab, failFor, infoFor, makeSessionTab, patchTab],
  );

  /** Troca a sub-aba de unit ativa do documento.
      Declarada antes de openSourceEditor/compileProgram, que a consomem. */
  const setProgramUnit = useCallback(
    (tabId: string, idx: number) => {
      patchTab(tabId, tab => {
        if (!tab.program) return {};
        const unit = tab.program.units[idx];
        if (!unit || !unit.enabled || idx === tab.program.unitIdx) return {};
        return { program: { ...tab.program, unitIdx: idx } };
      });
    },
    [patchTab],
  );

  const openSourceEditor = useCallback(
    (target: SourceEditTarget) => {
      /* Dedupe pelo documento, não pelo type: a janela multi-unit do package casa
         com pedido PACKAGE ou PACKAGE BODY; procedure não casa com spec. */
      const existing = tabsRef.current.find(
        t =>
          t.program &&
          t.connectionId === target.connectionId &&
          programMatchesTarget(t.program, { owner: target.owner, name: target.name, type: target.type }),
      );
      if (existing) {
        if (target.debug) {
          /* FR-2/FR-3: a mesma janela é reusada; se ela foi aberta só para
             edição, passa a modo debug sem perder o buffer. Package sem corpo
             nunca é promovido. */
          const body = existing.program?.units.find(unit => unit.type === 'PACKAGE BODY');
          if (target.type === 'PACKAGE' && (!body || !body.enabled)) {
            infoFor(target.originTabId, `Package sem corpo — nada a depurar em ${target.owner}.${target.name}.`);
            return;
          }
          if (!existing.debug) {
            patchTab(existing.id, {
              debug: createDebugState({
                owner: target.owner,
                name: target.name,
                type: target.type,
              }),
            });
          }
        }
        /* Fonte já aberta recebe o foco; pedido vindo do Corpo posiciona a
           sub-aba do Corpo (a abertura só decide o foco uma vez, §4.1). */
        if (target.origin === 'package-body') setProgramUnit(existing.id, 1);
        setActiveTabId(existing.id);
        return;
      }
      /* Pedido de package SEM companion (Editar da aba Fonte: só uma parte
         carregada) é completado aqui — §7.8 exige montar o documento com as
         DUAS unidades; assim a fonte já aberta nunca congela uma janela 1-unit.
         A parte vinda da aba Fonte preserva o foco pela origem. */
      if ((target.type === 'PACKAGE' || target.type === 'PACKAGE BODY') && !target.companion) {
        void (async () => {
          try {
            patchTab(target.originTabId, { busy: 'source' });
            const otherType = target.type === 'PACKAGE' ? 'PACKAGE BODY' : 'PACKAGE';
            const other = String((await api().source(target.originTabId, target.owner, target.name, otherType)) ?? '');
            if (target.type === 'PACKAGE') {
              /* A Fonte tinha o Cabeçalho: ele continua primary, com o foco. */
              await createSourceTab({ ...target, companion: { type: otherType, source: other } });
            } else {
              /* A Fonte tinha o Corpo: Cabeçalho vem do fetch e o foco segue. */
              await createSourceTab({
                ...target,
                origin: 'package-body',
                type: 'PACKAGE',
                source: other,
                companion: { type: 'PACKAGE BODY', source: target.source },
              });
            }
          } catch (e: any) {
            failFor(target.originTabId, 'Falha ao abrir o editor de fonte', e);
          } finally {
            patchTab(target.originTabId, { busy: null });
          }
        })();
        return;
      }
      void createSourceTab(target);
    },
    [createSourceTab, failFor, patchTab, setProgramUnit],
  );

  /** Editar invalida uma compilação em voo e limpa marcadores antigos — só da
      unit alterada (multi-unit, docs/GUIDELINES.md). */
  const changeProgramSource = useCallback(
    (tabId: string, unitIdx: number, value: string) => {
      const tab = tabsRef.current.find(t => t.id === tabId);
      if (!tab?.program) return;
      compileSeqRef.current[tabId] = (compileSeqRef.current[tabId] ?? 0) + 1;
      const changed = tab.program.units[unitIdx];
      if (!changed) return;
      const dirty = value !== changed.original;
      const unitLabel = programUnitLabel(changed.type);
      /* Breakpoint que ficou depois do fim do buffer é descartado (não
         reposicionado): o estado e a decoração não podem divergir (M1). */
      const debugUnit = debugUnitForEditor(tab.program, unitIdx);
      const lineCount = value.split('\n').length;
      const prunedDebug =
        tab.debug && debugUnit
          ? pruneBreakpoints(tab.debug, debugUnit, lineCount)
          : tab.debug;
      const debugPatch =
        prunedDebug && prunedDebug !== tab.debug ? { debug: prunedDebug } : {};
      patchTab(tabId, {
        program: {
          ...tab.program,
          compiling: false,
          units: tab.program.units.map((u, i) =>
            i === unitIdx
              ? { ...u, text: value, dirty, errors: [], errorsAt: null, notice: null }
              : u,
          ),
        },
        ...debugPatch,
        lastError: null,
        status: {
          tone: 'neutral',
          text: dirty
            ? `${unitLabel} de ${tab.program.owner}.${tab.program.name} alterada — não compilada.`
            : `${unitLabel} de ${tab.program.owner}.${tab.program.name} sem alterações.`,
        },
      });
    },
    [patchTab],
  );

  /* Commit throttled do Program Window — mesmo scheduler puro do SQL Editor
     (src/editor/sqlCommit.ts): o Monaco edita livre e o estado só re-renderiza
     ~150ms depois (antes, cada tecla rodava changeProgramSource → patchTab →
     re-render do App inteiro). O id composto `aba|unit` é capturado na tecla:
     trocar de unit/aba muda o id e o scheduler faz flush do pendente anterior,
     então o texto digitado nunca se perde. */
  const programCommitSchedulerRef = useRef<SqlCommitScheduler | null>(null);
  if (!programCommitSchedulerRef.current) {
    programCommitSchedulerRef.current = createSqlCommitScheduler({
      apply: pending => {
        const target = parseProgramCommitId(pending.id);
        if (target) changeProgramSource(target.tabId, target.unitIdx, pending.value);
      },
    });
  }
  /* Flush síncrono do pendente: usado antes de compilar/fechar, quando o
     estado precisa refletir a última tecla (guardas de dirty, `original`). */
  const flushProgramCommit = useCallback(() => programCommitSchedulerRef.current!.flush(), []);
  const commitProgramThrottled = useCallback((tabId: string, unitIdx: number, value: string) => {
    programCommitSchedulerRef.current!.commit({ id: makeProgramCommitId(tabId, unitIdx), value });
  }, []);
  useEffect(() => {
    return () => {
      programCommitSchedulerRef.current?.dispose();
    };
  }, []);

  /** Compila o DOCUMENTO: todas as units habilitadas em sequência
      (spec primeiro), independente da unit ativa; em erro a compilação termina,
      o foco vai à unit falha e a linha é revelada. Sem salvar: o DDL sai da
      sessão própria da janela. */
  const compileProgram = useCallback(
    async (tabId: string, opts?: { forDebug?: boolean }): Promise<boolean> => {
      /* Aplica o commit pendente (~150ms) antes de ler o documento: `original`,
         dirty e as units precisam da última tecla. */
      flushProgramCommit();
      const tab = tabsRef.current.find(t => t.id === tabId);
      const start = tab?.program;
      if (!tab || !start) return false;
      if (tab.serverKilled) {
        infoFor(tabId, 'Conexão encerrada pelo servidor — abra uma nova aba.');
        return false;
      }
      if (!compileOrder(start).length) return false;
      const gen = (compileSeqRef.current[tabId] ?? 0) + 1;
      compileSeqRef.current[tabId] = gen;
      const label = (u: ProgramUnit) => `${start.owner}.${start.name} (${programUnitLabel(u.type)})`;
      /* Índice da unit em voo: o catch de IPC sabe responder a quem falhou. */
      let flyingIdx = -1;
      /* Submissões concluídas no ciclo: difere "concluído com sucesso" de
         "nada foi submetido" (todas as units vazias — status honesto). */
      let submittedCount = 0;

      /* O ciclo recomeça sem erros nas units habilitadas; Corpo ausente preserva estado. */
      patchTab(tabId, {
        program: {
          ...start,
          compiling: true,
          units: start.units.map((u, i) =>
            compileOrder(start).some(r => r.idx === i) ? { ...u, errors: [], errorsAt: null, notice: null } : u,
          ),
        },
        lastError: null,
      });

      try {
        for (const { idx, unit } of compileOrder(start)) {
          if (compileSeqRef.current[tabId] !== gen) return false;
          /* Texto vivo do modelo (o estado é throttled): a unit exibida tem
             modelo aberto; as demais caem no estado — só mudam ao serem exibidas,
             e então já passam a ter modelo com o texto certo. */
          const runtimeMonaco = monacoRuntime.current;
          const unitUri = runtimeMonaco?.Uri.parse(programModelPath(tabId, unitPathKey(unit)));
          const unitModel = runtimeMonaco && unitUri ? runtimeMonaco.editor.getModel(unitUri) : null;
          const liveText = resolveProgramUnitText(unitModel, unit.text);
          if (!liveText.trim()) {
            patchTab(tabId, cur => {
              if (!cur.program) return {};
              return {
                program: {
                  ...cur.program,
                  units: cur.program.units.map((u, i) =>
                    i === idx
                      ? {
                          ...u,
                          notice: {
                            tone: 'warn',
                            title: 'Fonte vazia',
                            detail: `O ${programUnitLabel(u.type)} está vazio — não foi compilado.`,
                          },
                        }
                      : u,
                  ),
                },
                status: { tone: 'warn', text: `${label(unit)} está vazio — não compilado.` },
              };
            });
            continue;
          }

          const sourceAtCompile = liveText;
          flyingIdx = idx;
          patchTab(tabId, {
            lastError: null,
            status: { tone: 'neutral', text: `Compilando ${label(unit)}…` },
          });
          const res: any = await api().compile(tabId, {
            owner: start.owner,
            name: start.name,
            type: unit.type,
            source: sourceAtCompile,
            forDebug: Boolean(opts?.forDebug),
          });
          if (compileSeqRef.current[tabId] !== gen) return false;
          flyingIdx = -1;

          const current = tabsRef.current.find(t => t.id === tabId);
          const cur = current?.program;
          if (!current || !cur) return false;
          const curUnit = cur.units[idx];
          /* Sem drift por unit: uma edição durante o ciclo troca o gen por aba —
             o guard acima descarta a resposta e cancela as units restantes
             (invalidação por geração, §7.8). */
          const nextUnit = applyUnitCompile(curUnit, res, label(unit), Date.now());
          const errors = nextUnit.errors;
          const firstError = errors.find(e => e.line > 0);
          const summary = errors.length
            ? ` · ${errors.length} erro(s)${firstError ? `, primeira linha ${firstError.line}` : ''}`
            : '';
          const detail = String(res?.error ?? '').trim();
          const submitted = res?.executed === true;
          const ok = res?.ok === true;
          patchTab(tabId, {
            program: { ...cur, units: cur.units.map((u, i) => (i === idx ? nextUnit : u)) },
            lastError: ok ? null : detail,
            status: ok
              ? { tone: 'ok', text: `Compilado: ${label(unit)}.` }
              : {
                  tone: 'danger',
                  text: submitted
                    ? `Compilação com erros em ${label(unit)}${summary}`
                    : `Falha ao compilar ${label(unit)}: ${detail || 'sem detalhes do Oracle.'}`,
                },
          });
          if (ok || submitted) submittedCount += 1;
          if (ok) {
            clearCompletionCache();
            patchProgramOrigin(start.originTabId, cur, nextUnit, {
              text: nextUnit.text,
              errors: [],
              errorsAt: null,
            });
            patchExplorerObjectStatus(tab.connectionId, start.owner, start.name, unit.type, false);
            continue;
          }
          /* O DDL foi executado, mesmo com erros: o STATUS em ALL_OBJECTS mudou.
             Atualiza o cache do Explorer na hora; esperar a próxima listagem
             deixaria a linha com o estado antigo ao fechar o Program Window. */
          if (submitted) {
            /* O DDL inválido também é a fonte que está no banco: atualizar a
               origem é o que faz ALL_ERRORS.LINE cair na linha certa. */
            clearCompletionCache();
            patchProgramOrigin(start.originTabId, cur, nextUnit, {
              text: nextUnit.text,
              errors,
              errorsAt: nextUnit.errorsAt,
            });
            patchExplorerObjectStatus(tab.connectionId, start.owner, start.name, unit.type, true);
          }
          /* Stop-on-error do docs/GUIDELINES.md: termina aqui, foco na unit que falhou. */
          setProgramUnit(tabId, idx);
          return false;
        }

        /* Documento inteiro compilado: com submissões, sucesso nomeia as units;
           sem nenhuma (todas vazias/descartadas), avisa — não chama de sucesso. */
        patchTab(tabId, cur => {
          if (!cur.program) return {};
          const parts = compileOrder(cur.program).map(r => programUnitLabel(r.unit.type)).join(' e ');
          return {
            program: { ...cur.program, compiling: false },
            status: submittedCount
              ? {
                  tone: 'ok',
                  text: `Compilação concluída com sucesso: ${cur.program.owner}.${cur.program.name} (${parts}).`,
                }
              : {
                  tone: 'warn',
                  text: `Nada para compilar: ${cur.program.owner}.${cur.program.name} — as fontes estavam vazias.`,
                },
          };
        });
        /* DDL de compilação muda status/last_ddl: o cache do Explorer não pode
           continuar servindo a página antiga (docs/GUIDELINES.md). */
        if (submittedCount > 0) {
          try {
            await api().objectsInvalidate(tab.connectionId);
          } catch {
            /* cache é otimização */
          }
        }
        return submittedCount > 0;
      } catch (e: any) {
        if (compileSeqRef.current[tabId] !== gen) return false;
        const current = tabsRef.current.find(t => t.id === tabId);
        const failed = current?.program;
        if (!current || !failed) return false;
        const fi = flyingIdx === -1 ? failed.unitIdx : flyingIdx;
        const msg = ipcMessage(e);
        patchTab(tabId, cur => {
          if (!cur.program) return {};
          return {
            program: {
              ...cur.program,
              units: cur.program.units.map((u, i) =>
                i === fi ? { ...u, notice: { tone: 'danger', title: 'Falha na compilação', detail: msg } } : u,
              ),
            },
            lastError: msg,
            status: {
              tone: 'danger',
              text: `Falha ao compilar ${failed.owner}.${failed.name} (${programUnitLabel(failed.units[fi]?.type ?? 'Fonte')}): ${msg}`,
            },
          };
        });
        return false;
      } finally {
        /* Só o dono do gen apaga o "compilando": uma edição durante o ciclo
           assume a UI a partir daí. */
        if (compileSeqRef.current[tabId] === gen) {
          patchTab(tabId, cur => (cur.program ? { program: { ...cur.program, compiling: false } } : {}));
        }
      }
    },
    [clearCompletionCache, flushProgramCommit, patchExplorerObjectStatus, patchProgramOrigin, patchTab, setProgramUnit],
  );

  /** Fecha uma aba SQL salvando o arquivo antes (se o usuário escolheu). */
  async function closeTabWithSqlSave(sessionId: string) {
    setConfirm(null);
    setConfirmBusy(true);
    try {
      if (await saveSqlForTab(sessionId)) await closeTab(sessionId, true);
    } finally {
      setConfirmBusy(false);
    }
  }
  /** Fecha uma aba aplicando COMMIT na sessão antes do close (escolha explícita
      do diálogo de transação pendente). */
  async function closeTabWithCommit(sessionId: string) {
    setConfirm(null);
    setConfirmBusy(true);
    try {
      await api().commit(sessionId);
    } catch (e: any) {
      failFor(sessionId, 'Erro no commit', e);
      setConfirmBusy(false);
      return;
    }
    try {
      await closeTab(sessionId, true);
    } finally {
      setConfirmBusy(false);
    }
  }
  /** Fecha uma aba de execução (sessão própria) com a guarda de transação. */
  const closeTab = useCallback(
    async (sessionId: string, force = false) => {
      /* Última tecla do Program Window pode ainda estar no throttle: aplica
         antes das guardas de dirty (close/confirm) lerem o estado. */
      flushProgramCommit();
      flushSqlCommit();
      const tab = tabsRef.current.find(t => t.id === sessionId);
      if (!tab) return;
      /* Diagram Window (§9.5/§9.7): leitura pura, sem transação nem buffer sujo.
         Remove a UI na hora e desconecta a sessão própria em background; o main
         serializa o close via withSessionOp e o callTimeout evita espera infinita. */
      if (tab.diagram) {
        removeTabState(sessionId);
        void api().disconnect(sessionId, { force: true }).catch((error: any) => {
          console.warn('[der] falha ao fechar sessão:', error);
        });
        setGlobalStatus({ tone: 'neutral', text: `Aba Modelo "${tab.connectionName}" encerrada.` });
        return;
      }
      if (!force && isSqlDocumentDirty(tab.sql, tab.sqlFile)) {
        setConfirm({
          kind: 'sql-close',
          tabId: sessionId,
          label: tab.connectionName,
          fileName: tab.sqlFile!.name,
        });
        return;
      }
      const program = tab.program;
      const debug = tab.debug;
      /* FR-4: debug ativo exige confirmação explícita; confirmar faz o
         teardown/rollback do alvo e fecha. A guarda de buffer sujo é combinada
         no mesmo diálogo para não pedir duas confirmações. */
      if (debug && (isDebugActive(debug.status) || debug.debugId)) {
        if (!force) {
          setConfirm({
            kind: 'debug-close',
            tabId: sessionId,
            label: `${debug.owner}.${debug.name}`,
            dirty: Boolean(program && programHasDirtyUnits(program)),
            canStop: Boolean(debug.debugId),
          });
          return;
        }
        debugStartSeqRef.current[sessionId] =
          (debugStartSeqRef.current[sessionId] ?? 0) + 1;
        debugOpSeqRef.current[sessionId] =
          (debugOpSeqRef.current[sessionId] ?? 0) + 1;
        if (!debug.debugId) {
          /* Start em voo: a geração foi invalidada; quando o main responder, o
             runDebugStart encerra as sessões recém-abertas. */
        } else {
          try {
            /* A confirmação de fechamento já avisou do rollback: autoriza o
               teardown mesmo com TADDR aberto. */
            const stopRes: any = await api().debugStop({
              debugId: debug.debugId,
              confirmTx: true,
            });
            if (stopRes?.ok === false) {
              /* Close não confirmado: mantém a aba viva para retry do Stop. */
              patchTab(sessionId, current =>
                current.debug
                  ? {
                      debug: { ...current.debug, status: 'closing', oerStop: null },
                      status: {
                        tone: 'danger',
                        text: String(
                          stopRes?.message ??
                            'O encerramento não foi confirmado; use Stop para tentar novamente.',
                        ),
                      },
                    }
                  : {},
              );
              return;
            }
          } catch (e: any) {
            /* O teardown do main é best-effort; o fechamento da janela segue
               para não deixar a aba presa. O log guarda o motivo. */
            console.error(`[debug] stop ao fechar a aba falhou: ${ipcMessage(e)}`);
          }
        }
      }
      /* O buffer do Program Window é a fonte da compilação; fechar sem compilar
         descarta a edição local (qualquer unit alterada). A guarda é local
         (não há transação DML nele). */
      if (program && programHasDirtyUnits(program) && !force) {
        setConfirm({
          kind: 'program-close',
          tabId: sessionId,
          label: `${program.owner}.${program.name}`,
        });
        return;
      }
      /* Fechar com query em voo não pode ficar refém da fila da sessão. */
      if (tab.busy === 'run') {
        try {
          await api().break(sessionId);
        } catch {
          /* sem execução em voo ou conexão já caiu */
        }
      }
      try {
        const r = await api().disconnect(sessionId, { force });
        if (r === 'pending-tx') {
          setConfirm({
            kind: 'tx',
            action: 'close-tab',
            sessionId,
            label: tab.connectionName,
          });
          return;
        }
        removeTabState(sessionId);
        setGlobalStatus({ tone: 'neutral', text: `Aba "${tab.connectionName}" encerrada.` });
      } catch (e: any) {
        failFor(sessionId, 'Falha ao fechar a aba', e);
      }
    },
    [failFor, flushProgramCommit, removeTabState],
  );

  /** Desconecta a conexão inteira: fecha todas as abas/sessões abertas para ela. */
  const disconnectConnection = useCallback(
    async (c: PublicConnection, force = false, skipProgramGuard = false) => {
      /* Program Window com tecla no throttle: o dirty da guarda em massa
         (programHasDirtyUnits abaixo) precisa da última tecla aplicada. */
      flushProgramCommit();
      if (!force && !skipProgramGuard) {
        const dirty = tabsRef.current.filter(
          t => t.connectionId === c.id && programHasDirtyUnits(t.program),
        ).length;
        if (dirty) {
          setConfirm({ kind: 'program-discard', c, count: dirty });
          return;
        }
      }
      const busyOp = beginBusyConn(c.id);
      try {
        const r = await api().connectionsCloseSessions(c.id, { force });
        if (r?.status === 'pending-tx') {
          setConfirm({ kind: 'tx', action: 'close-connection', connectionId: c.id, name: c.name, debugCount: r?.debugCount });
          return;
        }
        if (r?.status === 'debug-abort-failed') {
          setGlobalStatus({
            tone: 'danger',
            text: `${r.debugAbortFailed ?? 1} debug(s) não confirmaram o encerramento; use Stop na aba de debug e tente novamente.`,
          });
          return;
        }
        removeConnectionTabs(c.id);
        const debugNote = r?.debugCount ? ` · ${r.debugCount} debug(s) encerrado(s)` : '';
        setGlobalStatus({ tone: 'neutral', text: `Conexão "${c.name}" desconectada — ${r?.count ?? 0} aba(s) encerrada(s)${debugNote}.` });
      } catch (e: any) {
        fail('Falha ao desconectar', e);
      } finally {
        endBusyConn(busyOp);
      }
    },
    [fail, flushProgramCommit, removeConnectionTabs],
  );

  return {
    closeTabWithSqlSave,
    closeTabWithCommit,
    patchProgramOrigin,
    patchExplorerObjectStatus,
    createSourceTab,
    setProgramUnit,
    openSourceEditor,
    changeProgramSource,
    flushProgramCommit,
    commitProgramThrottled,
    compileProgram,
    closeTab,
    disconnectConnection,
  };
}
