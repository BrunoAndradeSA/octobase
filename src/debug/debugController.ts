/* Controlador do debug PL/SQL: breakpoints, diálogo de parâmetros, Start/
   Continue/Step/Stop, OER, watches e código externo. Extraído do App.tsx no
   G1; recebe estado/callbacks do App por injeção. */
import type {
  ConfirmSetters,
  DebugDialogState,
  DebugExternalState,
  DebugExternalTarget,
  DebugParamsResult,
  DebugStartRequest,
  DebugStopPayload,
  DebugSubprogramDescriptor,
  PatchTab,
  PwSetters,
  Ref,
  SetState,
  StatusDeps,
  TabRefs,
} from '../app/types';
import type { DebugCommandId } from './commands';
import type { DebugFrame } from '../../electron/debug/debugModel';
import type { DebugStartValue } from './paramValues';
import type { Preferences } from '../preferences/preferences';
import {
  breakpointProgramForUnit,
  classifyDebugStop,
  debugEntryType,
  debugExceptionLabel,
  debugOerLabel,
  debugOerStop,
  debugSubprogramAtLine,
  debugSubprogramForBreakpoints,
  debugUnitForEditor,
  parseOerNumber,
  toggleBreakpoint,
  type DebugTabState,
  type DebugUnitKey,
} from './programDebug';
import { programHasDirtyUnits } from '../services/programDocument';
import { api, formatDebugReturn, ipcMessage, withUiTimeout } from '../app/helpers';

export interface DebugDeps
  extends Pick<TabRefs, 'tabsRef'>,
    Pick<StatusDeps, 'infoFor' | 'failFor'>,
    PwSetters,
    Pick<ConfirmSetters, 'setConfirm'> {
  patchTab: PatchTab;
  debugDialog: DebugDialogState | null;
  skipExternal: boolean;
  compileDebugDeps: boolean;
  programCursorLineRef: Ref<number>;
  debugStartSeqRef: Ref<Record<string, number>>;
  debugOpSeqRef: Ref<Record<string, number>>;
  debugParamsSeqRef: Ref<Record<string, number>>;
  debugDependencyWarningRef: Ref<Record<string, string>>;
  debugPrecompileRef: Ref<Record<string, Promise<boolean> | undefined>>;
  debugDepsCacheRef: Ref<Record<string, { key: string; at: number }>>;
  prefs: Preferences;
  setPrefs: (next: Preferences) => void;
  compileProgram: (tabId: string, opts?: { forDebug?: boolean }) => Promise<boolean>;
  flushProgramCommit: () => void;
  setDebugDialog: SetState<DebugDialogState | null>;
  setDebugExternal: SetState<DebugExternalState | null>;
  setSkipExternal: SetState<boolean>;
}

export function createDebugController(deps: DebugDeps) {
  const {
    tabsRef,
    patchTab,
    debugDialog,
    skipExternal,
    compileDebugDeps,
    programCursorLineRef,
    debugStartSeqRef,
    debugOpSeqRef,
    debugParamsSeqRef,
    debugDependencyWarningRef,
    debugPrecompileRef,
    debugDepsCacheRef,
    prefs,
    setPrefs,
    compileProgram,
    flushProgramCommit,
    infoFor,
    failFor,
    setDebugDialog,
    setDebugExternal,
    setSkipExternal,
    setConfirm,
    setPwPrompt,
    setPwError,
  } = deps;

  async function changeProgramBreakpoint(
    tabId: string,
    unit: DebugUnitKey,
    line: number,
    mode: 'toggle' | 'delete',
  ) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return;
    const program = breakpointProgramForUnit(tab.program, unit);
    if (!program) return;
    const existing = tab.debug.breakpoints.find(
      breakpoint => breakpoint.unit === unit && breakpoint.line === line,
    );
    const op = mode === 'delete' || existing ? 'delete' : 'set';

    if (op === 'set') {
      const result = toggleBreakpoint(tab.debug, { unit, line, program });
      if (result.state === tab.debug) return;
      patchTab(tabId, { debug: result.state });
      if (!tab.debug.debugId) return;
      try {
        const res: any = await api().debugBreakpoints({
          debugId: tab.debug.debugId,
          op: 'set',
          program,
          line,
        });
        if (res?.ok === false) {
          if (handleDebugFatal(tabId, res)) return;
          infoFor(tabId, `Breakpoint local criado, mas o Probe não confirmou: ${res.message}`);
          return;
        }
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  breakpoints: current.debug.breakpoints.map(breakpoint =>
                    breakpoint.unit === unit && breakpoint.line === line
                      ? {
                          ...breakpoint,
                          breakpoint: res?.breakpoint ?? null,
                          verified: Boolean(res?.verified),
                          pending: !res?.verified,
                          ...(res && 'executable' in res
                            ? { executable: res.executable ?? null }
                            : {}),
                        }
                      : breakpoint,
                  ),
                },
              }
            : {},
        );
      } catch (e: any) {
        infoFor(tabId, `Breakpoint local criado, mas o Probe não confirmou: ${ipcMessage(e)}`);
      }
      return;
    }

    if (!existing) return;
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              breakpoints: current.debug.breakpoints.filter(
                breakpoint => !(breakpoint.unit === unit && breakpoint.line === line),
              ),
            },
          }
        : {},
    );
    if (!tab.debug.debugId) return;
    try {
      const res: any = await api().debugBreakpoints({
        debugId: tab.debug.debugId,
        op: 'delete',
        program,
        line,
        breakpoint: existing.breakpoint ?? undefined,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return;
        infoFor(tabId, `Breakpoint removido da UI, mas o Probe não confirmou: ${res.message}`);
      }
    } catch (e: any) {
      infoFor(tabId, `Breakpoint removido da UI, mas o Probe não confirmou: ${ipcMessage(e)}`);
    }
  }

  function toggleProgramBreakpoint(tabId: string, line: number) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return;
    const unit = debugUnitForEditor(tab.program, tab.program.unitIdx);
    if (!unit) return;
    void changeProgramBreakpoint(tabId, unit, line, 'toggle');
  }

  function selectDebugSubprogram(
    tabId: string,
    subprogram: string | null,
    overload: string | null,
  ) {
    patchTab(tabId, tab =>
      tab.debug ? { debug: { ...tab.debug, subprogram, overload } } : {},
    );
  }

  function removeProgramBreakpoint(tabId: string, unit: DebugUnitKey, line: number) {
    void changeProgramBreakpoint(tabId, unit, line, 'delete');
  }

  function addDebugWatch(tabId: string, name: string) {
    patchTab(tabId, tab =>
      tab.debug
        ? {
            debug: {
              ...tab.debug,
              watches: [...new Set([...tab.debug.watches, name])],
            },
          }
        : {},
    );
  }

  function removeDebugWatch(tabId: string, name: string) {
    patchTab(tabId, tab =>
      tab.debug
        ? {
            debug: {
              ...tab.debug,
              watches: tab.debug.watches.filter(watch => watch !== name),
            },
          }
        : {},
    );
  }

  /** OER breakpoint (PRD-006/P2): só suspenso; o número é a identidade. */
  async function addDebugOer(tabId: string, raw: string): Promise<boolean> {
    const oer = parseOerNumber(raw);
    if (oer == null) {
      infoFor(tabId, 'Informe um número ORA positivo (ex.: 1403).');
      return false;
    }
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug?.debugId || tab.debug.status !== 'suspended') {
      infoFor(tabId, 'OER breakpoints só estão disponíveis com o debug suspenso.');
      return false;
    }
    try {
      const res: any = await api().debugOerBreakpoints({
        debugId: tab.debug.debugId,
        op: 'add',
        oer,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return false;
        infoFor(tabId, `OER breakpoint não adicionado: ${res.message}`);
        return false;
      }
      const oers = Array.isArray(res?.oers) ? res.oers : tab.debug.oerBreakpoints;
      patchTab(tabId, current =>
        current.debug ? { debug: { ...current.debug, oerBreakpoints: oers } } : {},
      );
      if (res?.message) infoFor(tabId, `OER breakpoint: ${res.message}`);
      return oers.includes(oer);
    } catch (e: any) {
      infoFor(tabId, `OER breakpoint não adicionado: ${ipcMessage(e)}`);
      return false;
    }
  }

  async function removeDebugOer(tabId: string, oer: number): Promise<void> {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug?.debugId || tab.debug.status !== 'suspended') {
      infoFor(tabId, 'OER breakpoints só estão disponíveis com o debug suspenso.');
      return;
    }
    try {
      const res: any = await api().debugOerBreakpoints({
        debugId: tab.debug.debugId,
        op: 'remove',
        oer,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return;
        infoFor(tabId, `OER breakpoint não removido: ${res.message}`);
        return;
      }
      const oers = Array.isArray(res?.oers) ? res.oers : [];
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: {
                ...current.debug,
                oerBreakpoints: oers,
                oerStop:
                  current.debug.oerStop?.oer === oer ? null : current.debug.oerStop,
              },
            }
          : {},
      );
      if (res?.message && res.message !== 'error_no_such_breakpt') {
        infoFor(tabId, `OER breakpoint: ${res.message}`);
      }
    } catch (e: any) {
      infoFor(tabId, `OER breakpoint não removido: ${ipcMessage(e)}`);
    }
  }

  async function clearDebugOer(tabId: string): Promise<void> {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug) return;
    for (const oer of [...tab.debug.oerBreakpoints]) {
      await removeDebugOer(tabId, oer);
    }
  }

  /** Clique na Pilha: navega para a unit/linha do frame; unit externa usa a
      mesma janela read-only do PRD-004. */
  function navigateDebugFrame(tabId: string, frame: DebugFrame) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug || frame.hidden || !frame.owner) return;
    const namespace = frame.namespace === 'PACKAGE BODY' || frame.entrypoint ? 2 : 1;
    if (frame.owner === tab.program.owner && frame.name === tab.program.name) {
      patchTab(tabId, current => {
        if (!current.program) return {};
        const bodyIdx = current.program.units.findIndex(
          unit => unit.type === 'PACKAGE BODY' && unit.enabled,
        );
        return {
          ...(namespace === 2 && bodyIdx > 0
            ? { program: { ...current.program, unitIdx: bodyIdx } }
            : {}),
          debug: current.debug
            ? {
                ...current.debug,
                currentFrame: frame.index,
                current: {
                  owner: frame.owner,
                  unit: frame.name,
                  namespace,
                  entrypoint: frame.entrypoint,
                  line: frame.line,
                },
              }
            : current.debug,
        };
      });
      return;
    }
    void openExternalUnit(tabId, {
      owner: frame.owner,
      unit: frame.name,
      namespace,
      line: frame.line,
    });
  }

  /** Carrega os parâmetros do alvo e abre o diálogo de Start (FR-3/FR-4).
      Para PACKAGE o diálogo também escolhe o subprograma/overload (P10): o
      usuário pode iniciar o debug sem procurar o nome na sidebar. */
  function nextDebugParamsToken(tabId: string): number {
    const token = (debugParamsSeqRef.current[tabId] ?? 0) + 1;
    debugParamsSeqRef.current[tabId] = token;
    return token;
  }

  function isCurrentDebugParamsToken(tabId: string, token: number): boolean {
    return debugParamsSeqRef.current[tabId] === token;
  }

  function closeDebugDialog(): void {
    const tabId = debugDialog?.tabId;
    if (tabId) nextDebugParamsToken(tabId);
    setDebugDialog(null);
  }

  async function openDebugParams(tabId: string) {
    const token = nextDebugParamsToken(tabId);
    /* Espera a pré-compilação silenciosa do entry: o diálogo precisa listar os
       subprogramas/parâmetros do objeto já compilado com debug info. */
    const pending = debugPrecompileRef.current[tabId];
    if (pending) await pending.catch(() => false);
    if (!isCurrentDebugParamsToken(tabId, token)) return;
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return;
    const type = debugEntryType(tab.program.type) ?? tab.program.type;
    if (type !== 'PROCEDURE' && type !== 'FUNCTION' && type !== 'PACKAGE') return;
    if (
      tab.session.user &&
      tab.program.owner.toUpperCase() !== tab.session.user.toUpperCase()
    ) {
      infoFor(
        tabId,
        `Debug v1 só no próprio schema (${tab.session.user}); ${tab.program.owner}.${tab.program.name} é externo.`,
      );
      return;
    }
    const base = {
      tabId,
      owner: tab.program.owner,
      name: tab.program.name,
      type,
    };
    setDebugDialog({
      ...base,
      subprogram: null,
      subprograms: [],
      showSubprogramPicker: false,
      overload: null,
      parameters: [],
      overloads: [],
      loading: true,
      error: null,
    });
    try {
      if (type === 'PACKAGE') {
        const program = tab.program;
        /* Lista pública do package (ALL_PROCEDURES + ALL_ARGUMENTS). A lista é
           enriquecimento do seletor: se o dicionário falhar e já houver uma
           seleção na aba, ainda é possível carregar os parâmetros dela. */
        let subprograms: DebugSubprogramDescriptor[] = [];
        let listError: string | null = null;
        try {
          const listRes: DebugParamsResult = await withUiTimeout(
            api().debugParams({
              connectionId: tab.connectionId,
              sessionId: tab.id,
              owner: base.owner,
              name: base.name,
              type,
            }),
            30000,
          );
          if (!isCurrentDebugParamsToken(tabId, token)) return;
          if (listRes.ok === false) {
            listError = listRes.message;
          } else if (listRes.kind !== 'subprograms') {
            listError = 'O dicionário não devolveu os subprogramas do package.';
          } else {
            subprograms = listRes.subprograms ?? [];
          }
        } catch (e: any) {
          if (!isCurrentDebugParamsToken(tabId, token)) return;
          listError = ipcMessage(e);
        }
        if (!isCurrentDebugParamsToken(tabId, token)) return;

        const sameName = (a: string | null | undefined, b: string | null | undefined) =>
          Boolean(a && b && String(a).toUpperCase() === String(b).toUpperCase());
        const currentUnit = program.units[program.unitIdx];
        const atCursor = debugSubprogramAtLine(
          currentUnit?.text ?? '',
          programCursorLineRef.current,
        );
        const selectedSubprogram = tab.debug.subprogram;
        const selectedOverload = tab.debug.overload;
        let chosen: DebugSubprogramDescriptor | undefined = selectedSubprogram
          ? subprograms.find(
              item =>
                sameName(item.name, selectedSubprogram) &&
                (selectedOverload == null || item.overload === selectedOverload),
            ) ?? subprograms.find(item => sameName(item.name, selectedSubprogram))
          : undefined;
        if (!chosen && !subprograms.length && selectedSubprogram && listError) {
          /* Lista indisponível, mas a seleção da sidebar ainda identifica o alvo. */
          chosen = {
            name: selectedSubprogram,
            subprogramId: null,
            overload: selectedOverload,
          };
        }

        /* Breakpoint marcado no corpo vence o cursor: clicar no gutter não move
           o cursor do editor e o usuário espera depurar o subprograma onde
           marcou a parada. Overloads são desambiguados pela ordem no fonte. */
        let breakpointPrivate: string | null = null;
        if (!chosen) {
          const sourceForUnit = (unit: DebugUnitKey): string => {
            if (unit === 'body') {
              return (
                program.units.find(
                  item => item.type === 'PACKAGE BODY' && item.enabled,
                )?.text ?? ''
              );
            }
            if (unit === 'main') return program.units[0]?.text ?? '';
            return program.units.find(item => item.type === 'PACKAGE')?.text ?? '';
          };
          const inferred = debugSubprogramForBreakpoints(
            subprograms,
            tab.debug.breakpoints,
            sourceForUnit,
          );
          if (inferred.subprogram) chosen = inferred.subprogram;
          breakpointPrivate = inferred.privateName;
        }

        if (!chosen && atCursor) {
          chosen = subprograms.find(item => sameName(item.name, atCursor));
        }
        if (!chosen && subprograms.length === 1) chosen = subprograms[0];

        if (!chosen && subprograms.length) {
          if (breakpointPrivate) {
            infoFor(
              tabId,
              `O breakpoint está em ${breakpointPrivate}, que não é público no package; escolha um ponto de entrada público que o chame.`,
            );
          } else if (atCursor) {
            const isPublic = subprograms.some(item => sameName(item.name, atCursor));
            if (!isPublic) {
              infoFor(
                tabId,
                `${atCursor} é privado no package; escolha um ponto de entrada público e use um breakpoint no subprograma privado.`,
              );
            }
          }
        }

        if (!chosen) {
          if (!subprograms.length) {
            setDebugDialog(null);
            failFor(
              tabId,
              'Falha ao carregar subprogramas do debug',
              new Error(
                listError ??
                  'Nenhum subprograma público encontrado no package; compile-o e verifique ALL_PROCEDURES.',
              ),
            );
            return;
          }
          /* Sem seleção/contexto: o próprio diálogo pede o subprograma. */
          selectDebugSubprogram(tabId, null, null);
          setDebugDialog({
            ...base,
            subprogram: null,
            subprograms,
            showSubprogramPicker: true,
            overload: null,
            parameters: [],
            overloads: [],
            loading: false,
            error: null,
          });
          return;
        }

        const res: DebugParamsResult = await withUiTimeout(
          api().debugParams({
            connectionId: tab.connectionId,
            sessionId: tab.id,
            owner: base.owner,
            name: base.name,
            type,
            subprogram: chosen.name,
            overload: chosen.overload,
          }),
          30000,
        );
        if (!isCurrentDebugParamsToken(tabId, token)) return;
        if (res.ok === false) {
          setDebugDialog(null);
          failFor(tabId, 'Falha ao carregar parâmetros do debug', new Error(res.message));
          return;
        }
        if (res.kind !== 'parameters') {
          setDebugDialog(null);
          failFor(
            tabId,
            'Falha ao carregar parâmetros do debug',
            new Error('O dicionário não devolveu os parâmetros do subprograma.'),
          );
          return;
        }
        const effectiveOverload =
          chosen.overload ?? res.overloads?.[0]?.overload ?? null;
        selectDebugSubprogram(tabId, chosen.name, effectiveOverload);
        setDebugDialog({
          ...base,
          subprogram: chosen.name,
          subprograms,
          showSubprogramPicker: false,
          overload: effectiveOverload,
          parameters: res.parameters ?? [],
          overloads: res.overloads ?? [],
          returnType: res.returnType,
          loading: false,
          error: null,
        });
        return;
      }

      const res: DebugParamsResult = await withUiTimeout(
        api().debugParams({
          connectionId: tab.connectionId,
          sessionId: tab.id,
          owner: base.owner,
          name: base.name,
          type,
          subprogram: null,
          overload: null,
        }),
        30000,
      );
      if (!isCurrentDebugParamsToken(tabId, token)) return;
      if (res.ok === false) {
        setDebugDialog(null);
        failFor(tabId, 'Falha ao carregar parâmetros do debug', new Error(res.message));
        return;
      }
      if (res.kind !== 'parameters') {
        setDebugDialog(null);
        failFor(
          tabId,
          'Falha ao carregar parâmetros do debug',
          new Error('O dicionário não devolveu os parâmetros do alvo.'),
        );
        return;
      }
      setDebugDialog({
        ...base,
        subprogram: null,
        subprograms: [],
        showSubprogramPicker: false,
        overload: res.overloads?.[0]?.overload ?? null,
        parameters: res.parameters ?? [],
        overloads: res.overloads ?? [],
        returnType: res.returnType,
        loading: false,
        error: null,
      });
    } catch (e: any) {
      if (!isCurrentDebugParamsToken(tabId, token)) return;
      setDebugDialog(null);
      failFor(tabId, 'Falha ao carregar parâmetros do debug', e);
    }
  }

  /** Troca o overload no diálogo sem fechar/reabrir a janela (FR-4). */
  /** Troca subprograma/overload no diálogo sem fechar/reabrir (FR-4/P10). */
  async function reloadDebugDialogSelection(
    subprogram: string | null,
    overload: string | null,
  ) {
    const dialog = debugDialog;
    if (!dialog) return;
    const tab = tabsRef.current.find(item => item.id === dialog.tabId);
    if (!tab?.debug) return;
    const token = nextDebugParamsToken(dialog.tabId);
    patchTab(dialog.tabId, current =>
      current.debug ? { debug: { ...current.debug, subprogram, overload } } : {},
    );
    setDebugDialog(current =>
      current ? { ...current, subprogram, overload, loading: true, error: null } : current,
    );
    try {
      const res: DebugParamsResult = await withUiTimeout(
        api().debugParams({
          connectionId: tab.connectionId,
          sessionId: dialog.tabId,
          owner: dialog.owner,
          name: dialog.name,
          type: dialog.type,
          subprogram,
          overload,
        }),
        30000,
      );
      if (!isCurrentDebugParamsToken(dialog.tabId, token)) return;
      if (res.ok === false) {
        setDebugDialog(current =>
          current ? { ...current, loading: false, error: res.message } : current,
        );
        return;
      }
      if (res.kind !== 'parameters') {
        setDebugDialog(current =>
          current
            ? {
                ...current,
                loading: false,
                error: 'O dicionário não devolveu os parâmetros do subprograma.',
              }
            : current,
        );
        return;
      }
      const effectiveOverload = overload ?? res.overloads?.[0]?.overload ?? null;
      setDebugDialog(current =>
        current
          ? {
              ...current,
              subprogram,
              overload: effectiveOverload,
              parameters: res.parameters ?? [],
              overloads: res.overloads ?? [],
              returnType: res.returnType,
              loading: false,
              error: null,
            }
          : current,
      );
      patchTab(dialog.tabId, current =>
        current.debug
          ? { debug: { ...current.debug, subprogram, overload: effectiveOverload } }
          : {},
      );
    } catch (e: any) {
      if (!isCurrentDebugParamsToken(dialog.tabId, token)) return;
      setDebugDialog(current =>
        current ? { ...current, loading: false, error: ipcMessage(e) } : current,
      );
    }
  }

  function reloadDebugDialogOverload(overload: string | null) {
    void reloadDebugDialogSelection(debugDialog?.subprogram ?? null, overload);
  }

  function reloadDebugDialogSubprogram(subprogram: string, overload: string | null) {
    void reloadDebugDialogSelection(subprogram, overload);
  }

  /** Compilação silenciosa antes de abrir as sessões (FR-1/FR-2). */
  async function prepareDebug(
    tabId: string,
    opts: { quiet?: boolean; skipDependencies?: boolean } = {},
  ): Promise<boolean> {
    /* Compilação/debug usam o documento: aplica a última tecla no throttle. */
    flushProgramCommit();
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.program || !tab.debug) return false;
    const program = tab.program;

    if (!opts.skipDependencies) {
      /* Step Into só entra em unit compilada com debug info. Compila as
         dependências do alvo ANTES do alvo, para o DDL delas não invalidar a
         compilação debug que o Start acabou de fazer (PRD-007). Cache curto:
         F9 repetido no mesmo alvo não refaz o DDL de até 20 objetos. */
      const depsKey = `${tab.id}|${program.owner}.${program.name}.${program.type}`;
      const cached = debugDepsCacheRef.current[tabId];
      if (cached && cached.key === depsKey && Date.now() - cached.at < 60_000) {
        /* cache hit: segue para a compilação do alvo */
      } else {
      if (!opts.quiet) {
        patchTab(tabId, {
          status: { tone: 'neutral', text: 'Compilando dependências com debug info…' },
        });
      }
      try {
        const deps: any = await api().debugCompileDependencies({
          sessionId: tab.id,
          owner: program.owner,
          name: program.name,
          type: program.type,
        });
        debugDepsCacheRef.current[tabId] = { key: depsKey, at: Date.now() };
        const failed = Array.isArray(deps?.failed) ? deps.failed : [];
        if (failed.length) {
          const names = failed
            .map((item: any) => {
              const dep = item?.dependency ?? {};
              return `${dep.owner ?? '?'}.${dep.name ?? '?'}`;
            })
            .join(', ');
          const message = `${failed.length} dependência(s) sem debug info (${names}); Step Into pode não entrar nelas.`;
          debugDependencyWarningRef.current[tabId] = message;
          console.warn(`[debug] ${message}`);
        } else {
          delete debugDependencyWarningRef.current[tabId];
          if (deps?.ok === false) {
            console.warn(
              `[debug] dependências com debug info: ${deps.message ?? deps.code ?? 'falha'}`,
            );
          }
        }
      } catch (error: any) {
        /* Best-effort: dicionário/DDL de dependência indisponível não impede o
           debug do alvo; o Step Into pode apenas não entrar nelas. */
        console.warn(`[debug] dependências com debug info: ${error?.message ?? error}`);
      }
      }
    }

    if (programHasDirtyUnits(program)) {
      if (!opts.quiet) {
        patchTab(tabId, {
          status: { tone: 'neutral', text: 'Compilando o buffer com debug info…' },
        });
      }
      const ok = await compileProgram(tabId, { forDebug: true });
      if (!ok) {
        patchTab(tabId, current =>
          current.debug ? { debug: { ...current.debug, status: 'error' } } : {},
        );
        return false;
      }
      /* Compilou: ainda consulta o Probe para habilitar OER só com >= 2.4. */
      try {
        const pre: any = await api().debugPreflight({
          connectionId: tab.connectionId,
          sessionId: tab.id,
          owner: program.owner,
          name: program.name,
          type: program.type,
        });
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  probeVersion: pre?.probe?.version ?? null,
                },
              }
            : {},
        );
      } catch {
        /* best-effort: OER fica desabilitado se a versão não for conhecida */
      }
      return true;
    }

    const pre: any = await api().debugPreflight({
      connectionId: tab.connectionId,
      sessionId: tab.id,
      owner: program.owner,
      name: program.name,
      type: program.type,
    });
    if (pre?.ok === false) {
      const message = String(pre.message ?? 'Pré-voo do debug falhou.');
      const code = pre.code ? `[${pre.code}] ` : '';
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: { ...current.debug, status: 'error' },
              lastError: `${code}${message}`,
              status: { tone: 'danger', text: `Debug não iniciado: ${code}${message}` },
            }
          : {},
      );
      return false;
    }
    /* OER (PRD-006/A): guarda a versão do Probe para habilitar/desabilitar o
       menu com hint quando < 2.4. */
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              probeVersion: pre?.probe?.version ?? null,
            },
          }
        : {},
    );
    /* Só pula a compilação quando debug info E otimização estão no ponto. */
    if (pre?.debugInfo === 'yes' && pre?.optimizeLevel === 1) return true;

    /* Buffer limpo sem debug info: recompila por tipo na própria sessão do
       Program Window (sem senha/conexão transitória). */
    const types = program.units
      .filter(
        unit =>
          unit.enabled &&
          ['PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY'].includes(unit.type),
      )
      .map(unit => unit.type);
    /* O body é quem carrega o debug info dos subprogramas; compilar só o body
       evita o falso negativo do PACKAGE e não invalida o corpo recompilando a
       spec depois. */
    const orderedTypes = types.includes('PACKAGE BODY') ? ['PACKAGE BODY'] : types;
    for (const type of orderedTypes) {
      const res: any = await api().debugCompileForDebug({
        connectionId: tab.connectionId,
        sessionId: tab.id,
        owner: program.owner,
        name: program.name,
        type,
      });
      const debugInfo = res?.debugInfo;
      const debugInfoOk =
        !debugInfo ||
        String(debugInfo.plsqlDebug ?? '').toUpperCase() === 'UNKNOWN' ||
        (String(debugInfo.plsqlDebug ?? '').toUpperCase() === 'TRUE' &&
          Number(debugInfo.optimizeLevel) === 1);
      if (res?.ok === false || !debugInfoOk) {
        const code = res?.code ? `[${res.code}] ` : '';
        const message =
          res?.ok === false
            ? `${code}${String(res?.error ?? 'Falha ao compilar com debug info.')}`
            : `${code}${program.owner}.${program.name} (${type}) não ficou com PLSQL_DEBUG=TRUE e PLSQL_OPTIMIZE_LEVEL=1.`;
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: { ...current.debug, status: 'error' },
                lastError: message,
                status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
              }
            : {},
        );
        return false;
      }
    }
    return true;
  }

  /** Pré-compilação silenciosa ao entrar no modo debug (sem modal).
      O Start também compila; aqui antecipamos o trabalho para o diálogo de
      parâmetros e os breakpoints já enxergarem o objeto com debug info. Buffer
      sujo é compilado com CREATE OR REPLACE (a intenção do usuário ao clicar em
      Debug); dependências ficam para o Start, que é best-effort. */
  function precompileDebugAtEntry(tabId: string): Promise<boolean> {
    const existing = debugPrecompileRef.current[tabId];
    if (existing) return existing;
    const tab = tabsRef.current.find(item => item.id === tabId);
    const type = tab?.program ? debugEntryType(tab.program.type) ?? tab.program.type : '';
    const supported = type === 'PROCEDURE' || type === 'FUNCTION' || type === 'PACKAGE';
    if (!tab?.program || !tab.debug || tab.debug.status !== 'idle' || !supported) {
      const done = Promise.resolve(false);
      debugPrecompileRef.current[tabId] = done;
      return done;
    }
    if (
      tab.session.user &&
      tab.program.owner.toUpperCase() !== tab.session.user.toUpperCase()
    ) {
      const done = Promise.resolve(false);
      debugPrecompileRef.current[tabId] = done;
      return done;
    }
    const promise = prepareDebug(tabId, { quiet: true, skipDependencies: true }).catch(
      (error: any) => {
        console.warn(
          `[debug] pré-compilação silenciosa de ${tab.program?.owner}.${tab.program?.name}: ${
            error?.message ?? error
          }`,
        );
        return false;
      },
    );
    debugPrecompileRef.current[tabId] = promise;
    return promise;
  }

  /** Aplica o retorno de SYNCHRONIZE/CONTINUE na aba (linha e estado). */
  async function openExternalUnit(tabId: string, stop: DebugExternalTarget) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug?.debugId) return;
    try {
      const res: any = await api().debugSourceUnit({
        debugId: tab.debug.debugId,
        owner: stop.owner,
        name: stop.unit,
        namespace: stop.namespace,
        line: stop.line,
      });
      if (res?.ok === false) {
        if (handleDebugFatal(tabId, res)) return;
        infoFor(tabId, String(res.message ?? 'Fonte externa indisponível.'));
        return;
      }
      setDebugExternal({
        tabId,
        owner: res.owner,
        name: res.name,
        type: res.type,
        source: res.source,
        line: res.line ?? stop.line,
        originLabel: `${tab.program?.owner}.${tab.program?.name}`,
      });
    } catch (e: any) {
      infoFor(tabId, `Fonte externa indisponível: ${ipcMessage(e)}`);
    }
  }

  /** Queda de comunicação: o main já fez teardown. Se o close não confirmou,
      mantém o debugId em `closing` para o retry do Stop (PRD-006/FR-6). */
  function handleDebugFatal(tabId: string, res: any): boolean {
    if (res?.code !== 'E_DEBUG_COMMUNICATION') return false;
    const message = String(res.message ?? 'A conexão caiu durante o debug.');
    const closing = Boolean(res.debugId);
    setDebugExternal(null);
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              status: closing ? 'closing' : 'ended',
              debugId: closing ? String(res.debugId) : null,
              current: null,
              oerStop: null,
              stopSeq: current.debug.stopSeq + 1,
            },
            lastError: message,
            status: { tone: 'danger', text: message },
          }
        : {},
    );
    return true;
  }

  function applyDebugStop(tabId: string, stop: DebugStopPayload) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const doc = tab?.program;
    const disposition = classifyDebugStop(stop, doc ?? null);
    const ended = disposition === 'ended';
    const exception = stop.exception;
    const exceptionLabel = debugExceptionLabel(stop.exception);
    /* reason 26 é OER explícito; reason_handler (16) + OER registrado também
       mostra o banner OER. reason_exception (11) usa o banner de exceção com
       ORA-<oer> (PRD-006/Riscos). */
    const registeredOer =
      Number(stop.reason) === 16 &&
      stop.oer != null &&
      tab?.debug?.oerBreakpoints.includes(Number(stop.oer))
        ? { oer: Number(stop.oer), label: debugOerLabel(Number(stop.oer)) }
        : null;
    const oerStop = debugOerStop(stop) ?? registeredOer;
    const appliedBreakpoints = stop.breakpoints ?? [];
    const mergeApplied = (breakpoints: DebugTabState['breakpoints']) =>
      breakpoints.map(breakpoint => {
        const applied = appliedBreakpoints.find(
          item =>
            item.owner === breakpoint.program.owner &&
            item.name === breakpoint.program.name &&
            item.line === breakpoint.line,
        );
        return applied
          ? {
              ...breakpoint,
              breakpoint: applied.breakpoint ?? breakpoint.breakpoint,
              verified: Boolean(applied.verified),
              pending: Boolean(applied.pending),
              ...(applied.executable !== undefined
                ? { executable: applied.executable ?? null }
                : {}),
            }
          : breakpoint;
      });

    if (ended) setDebugExternal(null);

    /* "Ignorar código externo" (PRD-006/FR-2): o main atravessa os stops
       externos; o aviso é único por sessão. O laço de 20 para e avisa. */
    if (stop.skippedExternal && !tab?.debug?.externalWarned) {
      patchTab(tabId, current =>
        current.debug ? { debug: { ...current.debug, externalWarned: true } } : {},
      );
      infoFor(
        tabId,
        `Código externo em ${stop.skippedExternal.owner}${
          stop.skippedExternal.unit ? `.${stop.skippedExternal.unit}` : ''
        } — ignorado; desligue "Ignorar código externo" para entrar (P3).`,
      );
    }
    if (stop.skipLimit) {
      infoFor(
        tabId,
        'O debug passou por 20 stops de código externo e parou para evitar um laço; verifique o fluxo ou desligue "Ignorar código externo".',
      );
    }

    /* Entry stop: o Probe ainda não tem program_info/linha. Não é código
       externo; abre o painel com os parâmetros do diálogo e aguarda o primeiro
       passo/Continue (PRD-005 FR-3). */
    if (disposition === 'entry') {
      setDebugExternal(null);
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: {
                ...current.debug,
                status: 'suspended',
                current: null,
                stopSeq: current.debug.stopSeq + 1,
                currentFrame: 0,
                returnValue: stop.returnValue,
                outValues: stop.outValues,
                breakpoints: mergeApplied(current.debug.breakpoints),
                oerStop,
                limitActive: [],
                exception: exceptionLabel ?? stop.targetError ?? null,
              },
              status: {
                tone: 'neutral',
                text: 'Debug pausado no entry — use Continuar/Step para chegar à primeira linha.',
              },
            }
          : {},
      );
      return;
    }

    /* Stop em owner externo com "Ignorar código externo" desligado: para e
       abre a unit externa read-only, como qualquer unit fora do alvo. */
    const externalUnit =
      disposition === 'external-unit' || disposition === 'external-owner';
    patchTab(tabId, current => {
      if (!current.debug) return {};
      /* Stop no Corpo do package: troca a sub-aba para a unit executada. */
      const bodyIdx =
        !ended && stop.namespace === 2 && current.program
          ? current.program.units.findIndex(
              unit => unit.type === 'PACKAGE BODY' && unit.enabled,
            )
          : -1;
      return {
        ...(bodyIdx > 0 && current.program
          ? { program: { ...current.program, unitIdx: bodyIdx } }
          : {}),
        debug: {
          ...current.debug,
          status: ended ? 'ended' : 'suspended',
          debugId: ended ? null : current.debug.debugId,
          current:
            ended || externalUnit || stop.line == null
              ? null
              : {
                  owner: stop.owner,
                  unit: stop.unit,
                  namespace: stop.namespace,
                  entrypoint: stop.entrypoint ?? null,
                  line: Number(stop.line),
                },
          stopSeq: current.debug.stopSeq + 1,
          currentFrame: 0,
          returnValue: stop.returnValue,
          outValues: stop.outValues,
          breakpoints: mergeApplied(current.debug.breakpoints),
          oerStop,
          limitActive: [],
          exception: exceptionLabel ?? stop.targetError ?? null,
        },
        status: ended
          ? {
              tone: exception || stop.targetError ? 'danger' : 'neutral',
              text: exception
                ? `Debug finalizado com exceção: ${exceptionLabel ?? 'exceção'}.`
                : stop.targetError
                  ? `Debug finalizado com erro do alvo: ${stop.targetError}`
                  : `Debug finalizado: ${stop.owner}.${stop.unit}.${
                      stop.returnValue !== undefined
                        ? ` Retorno: ${formatDebugReturn(stop.returnValue)}.`
                        : ''
                    }`,
            }
          : {
              tone: oerStop || exception ? 'danger' : 'neutral',
              text: oerStop
                ? `Parada em OER breakpoint: ${oerStop.label} em ${stop.owner}.${stop.unit}:${stop.line}.`
                : exception
                  ? `Exceção ${exceptionLabel ?? 'Oracle'} em ${stop.owner}.${stop.unit}:${stop.line}.`
                  : externalUnit
                    ? `Debug pausado em unit externa ${stop.owner}.${stop.unit}:${stop.line}.`
                    : `Debug pausado em ${stop.owner}.${stop.unit}:${stop.line}.`,
            },
      };
    });

    if (!ended) {
      if (externalUnit) void openExternalUnit(tabId, stop);
      else setDebugExternal(null);
    }
  }

  /** Start real: compila, abre alvo/supervisora e aplica o primeiro stop. */
  async function runDebugStart(
    request: DebugStartRequest,
    values: DebugStartValue[],
    password?: string,
  ) {
    const tab = tabsRef.current.find(item => item.id === request.tabId);
    if (!tab?.program || !tab.debug) return;
    if (tab.debug.status === 'starting' || tab.debug.status === 'running') return;

    const gen = (debugStartSeqRef.current[request.tabId] ?? 0) + 1;
    debugStartSeqRef.current[request.tabId] = gen;
    const opGen = (debugOpSeqRef.current[request.tabId] ?? 0) + 1;
    debugOpSeqRef.current[request.tabId] = opGen;

    patchTab(request.tabId, {
      debug: { ...tab.debug, status: 'starting', debugId: null, current: null },
      lastError: null,
      status: {
        tone: 'neutral',
        text: `Preparando debug de ${request.owner}.${request.name}…`,
      },
    });

    /* A pré-compilação do entry pode estar em voo; termina antes de repetir o
       prepareDebug do Start (que só recompila se ainda faltar debug info). */
    const pendingPrecompile = debugPrecompileRef.current[request.tabId];
    if (pendingPrecompile) await pendingPrecompile.catch(() => false);

    try {
      const prepared = await prepareDebug(request.tabId, {
        skipDependencies: !compileDebugDeps,
      });
      if (debugStartSeqRef.current[request.tabId] !== gen) return;
      if (!prepared) return;

      const res: any = await api().debugStart({
        tabId: request.tabId,
        connectionId: request.connectionId,
        password,
        owner: request.owner,
        name: request.name,
        type: request.type,
        subprogram: request.subprogram,
        returnType: request.returnType,
        values,
        breakpoints: request.breakpoints,
        oerBreakpoints: request.oerBreakpoints,
      });
      if (
        debugStartSeqRef.current[request.tabId] !== gen ||
        debugOpSeqRef.current[request.tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === request.tabId)
      ) {
        /* A aba foi fechada/Stop durante o Start: o main já abriu as sessões;
           encerra imediatamente para não deixar debug órfão. */
        if (res?.ok && res.debugId) {
          await api().debugStop({ debugId: res.debugId, confirmTx: true }).catch(() => undefined);
        }
        return;
      }
      if (res?.ok === false) {
        if (res.code === 'E_DEBUG_NO_CONNECTION' && !password) {
          patchTab(request.tabId, current =>
            current.debug ? { debug: { ...current.debug, status: 'idle' } } : {},
          );
          setPwError(null);
          setPwPrompt({
            id: request.connectionId,
            debugStart: { request, values },
          });
          infoFor(request.tabId, 'Informe a senha para abrir as sessões do debug.');
          return;
        }
        const message = String(res.message ?? 'falha desconhecida');
        if (res.code === 'E_DEBUG_LIMIT' && Array.isArray(res.active)) {
          patchTab(request.tabId, current =>
            current.debug
              ? {
                  debug: {
                    ...current.debug,
                    status: 'error',
                    limitActive: res.active.map((item: any) => ({
                      debugId: String(item.debugId),
                      tabId: String(item.tabId),
                      label: String(item.label ?? item.tabId),
                    })),
                  },
                  lastError: message,
                  status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
                }
              : {},
          );
          return;
        }
        patchTab(request.tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  /* Close não confirmado no teardown de falha: mantém o id
                     para o Stop/retry em `closing`. */
                  status: res.debugId ? 'closing' : 'error',
                  debugId: res.debugId ? String(res.debugId) : null,
                },
                lastError: message,
                status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
              }
            : {},
        );
        return;
      }

      patchTab(request.tabId, current =>
        current.debug
          ? {
              debug: {
                ...current.debug,
                debugId: res.debugId,
                status: 'suspended',
                externalWarned: false,
                limitActive: [],
                oerBreakpoints: Array.isArray(res.oerBreakpoints)
                  ? res.oerBreakpoints
                  : current.debug.oerBreakpoints,
              },
            }
          : {},
      );
      /* Breakpoints criados/removidos enquanto o Start compilava: o snapshot
         foi tirado no diálogo; sincroniza a diferença agora. */
      await new Promise(resolve => window.setTimeout(resolve, 0));
      const latest = tabsRef.current.find(item => item.id === request.tabId);
      const bpKey = (bp: { owner: string; namespace: number; name: string; line: number }) =>
        `${bp.owner}|${bp.namespace}|${bp.name}|${bp.line}`;
      const sent = new Set(request.breakpoints.map(bpKey));
      const currentBps = latest?.debug?.breakpoints ?? [];
      const currentKeys = new Set(
        currentBps.map(bp => bpKey({ ...bp.program, line: bp.line })),
      );
      for (const bp of currentBps) {
        const key = bpKey({ ...bp.program, line: bp.line });
        if (sent.has(key)) continue;
        await api()
          .debugBreakpoints({
            debugId: res.debugId,
            op: 'set',
            program: bp.program,
            line: bp.line,
          })
          .catch(() => undefined);
      }
      for (const bp of request.breakpoints) {
        if (currentKeys.has(bpKey(bp))) continue;
        await api()
          .debugBreakpoints({
            debugId: res.debugId,
            op: 'delete',
            program: { namespace: bp.namespace, name: bp.name, owner: bp.owner },
            line: bp.line,
          })
          .catch(() => undefined);
      }
      if (
        debugOpSeqRef.current[request.tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === request.tabId)
      ) {
        await api().debugStop({ debugId: res.debugId, confirmTx: true }).catch(() => undefined);
        return;
      }
      if (res.stop) applyDebugStop(request.tabId, res.stop as DebugStopPayload);
      const dependencyWarning = debugDependencyWarningRef.current[request.tabId];
      if (dependencyWarning) {
        delete debugDependencyWarningRef.current[request.tabId];
        patchTab(request.tabId, current =>
          current.debug
            ? { status: { tone: 'warn', text: dependencyWarning } }
            : {},
        );
      }
    } catch (e: any) {
      if (
        debugStartSeqRef.current[request.tabId] !== gen ||
        !tabsRef.current.some(item => item.id === request.tabId)
      ) {
        return;
      }
      const message = ipcMessage(e);
      patchTab(request.tabId, current =>
        current.debug
          ? {
              debug: { ...current.debug, status: 'error' },
              lastError: message,
              status: { tone: 'danger', text: `Debug não iniciado: ${message}` },
            }
          : {},
      );
    }
  }

  /** Fecha o diálogo e dispara o Start com os valores validados. */
  function startDebugFromDialog(values: DebugStartValue[]) {
    const dialog = debugDialog;
    if (!dialog) return;
    const tab = tabsRef.current.find(item => item.id === dialog.tabId);
    if (!tab?.debug) return;
    const request: DebugStartRequest = {
      tabId: dialog.tabId,
      connectionId: tab.connectionId,
      owner: dialog.owner,
      name: dialog.name,
      type: dialog.type,
      subprogram: dialog.subprogram,
      returnType: dialog.returnType ?? null,
      breakpoints: tab.debug.breakpoints.map(breakpoint => ({
        namespace: breakpoint.program.namespace,
        name: breakpoint.program.name,
        owner: breakpoint.program.owner,
        line: breakpoint.line,
      })),
      oerBreakpoints: [...tab.debug.oerBreakpoints],
    };
    patchTab(dialog.tabId, current =>
      current.debug
        ? {
            debug: {
              ...current.debug,
              parameters: dialog.parameters.map(parameter => ({
                name: parameter.name,
                dataType: parameter.dataType,
                mode: parameter.mode,
                supported: parameter.supported,
                ...(parameter.unsupportedReason
                  ? { unsupportedReason: parameter.unsupportedReason }
                  : {}),
              })),
              returnType: dialog.returnType ?? null,
              watches: [],
              returnValue: undefined,
              exception: null,
              stopSeq: 0,
              currentFrame: 0,
              initialValues: Object.fromEntries(
                values
                  .filter(value => value.hasValue !== false && value.value !== undefined)
                  .map(value => [value.name, value.value]),
              ),
            },
          }
        : {},
    );
    closeDebugDialog();
    void runDebugStart(request, values);
  }

  /** Continue/Step com a sessão suspensa (FR-5/FR-7). */
  async function debugContinueProgram(
    tabId: string,
    command: 'continue' | 'stepOver' | 'stepInto' | 'stepOut',
  ) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debug = tab?.debug;
    if (!tab?.program || !debug?.debugId) {
      infoFor(tabId, 'Inicie o debug antes de continuar.');
      return;
    }
    if (debug.status !== 'suspended') {
      infoFor(tabId, 'O debug não está pausado.');
      return;
    }
    const opGen = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    debugOpSeqRef.current[tabId] = opGen;
    patchTab(tabId, {
      debug: { ...debug, status: 'running', current: null, oerStop: null },
      status: { tone: 'neutral', text: 'Executando…' },
    });
    try {
      const payload = {
        debugId: debug.debugId,
        breakOnException: debug.breakOnException,
        skipExternal,
      };
      const res: any =
        command === 'continue'
          ? await api().debugContinue(payload)
          : command === 'stepOver'
            ? await api().debugStepOver(payload)
            : command === 'stepInto'
              ? await api().debugStepInto(payload)
              : await api().debugStepOut(payload);
      /* Stop/Close/novo Start invalidou esta operação enquanto o CONTINUE
         estava em voo: a resposta não pode ressuscitar a aba. */
      if (
        debugOpSeqRef.current[tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === tabId)
      ) {
        return;
      }
      if (res?.ok === false) {
        const message = String(res.message ?? 'falha desconhecida');
        if (handleDebugFatal(tabId, res)) return;
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: {
                  ...current.debug,
                  status:
                    res.code === 'E_DEBUG_TIMEOUT' || res.code === 'E_DEBUG_CONTINUE'
                      ? 'running'
                      : 'suspended',
                },
                lastError: message,
                status: { tone: 'danger', text: message },
              }
            : {},
        );
        return;
      }
      applyDebugStop(tabId, res as DebugStopPayload);
    } catch (e: any) {
      if (
        debugOpSeqRef.current[tabId] !== opGen ||
        !tabsRef.current.some(item => item.id === tabId)
      ) {
        return;
      }
      const message = ipcMessage(e);
      patchTab(tabId, current =>
        current.debug
          ? {
              debug: { ...current.debug, status: 'error' },
              lastError: message,
              status: { tone: 'danger', text: message },
            }
          : {},
      );
    }
  }

  function finishDebugStop(tabId: string, res: any) {
    debugOpSeqRef.current[tabId] = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    setDebugExternal(null);
    patchTab(tabId, tab => {
      if (!tab.debug) return {};
      const ok = res?.ok !== false;
      return {
        debug: {
          ...tab.debug,
          /* Se o close não confirmou, mantém o debugId para retry do Stop
             (o main conserva a entrada em `closing`). */
          status: ok ? 'ended' : 'closing',
          debugId: ok ? null : tab.debug.debugId,
          current: null,
          stopSeq: tab.debug.stopSeq + 1,
          watches: [],
          exception: null,
        },
        status: ok
          ? { tone: 'neutral', text: String(res?.message ?? 'Debug finalizado.') }
          : {
              tone: 'danger',
              text: String(
                res?.message ??
                  'O encerramento não foi confirmado; use Stop para tentar novamente.',
              ),
            },
      };
    });
  }

  /** Stop conservador; TADDR aberto pede confirmação antes do teardown (B6). */
  async function debugStopProgram(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debugId = tab?.debug?.debugId;
    if (!tab?.debug) return;
    debugOpSeqRef.current[tabId] = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    if (!debugId) {
      if (tab.debug.status === 'starting') {
        /* Cancela a geração; o Start em voo encerra as sessões quando voltar. */
        debugStartSeqRef.current[tabId] =
          (debugStartSeqRef.current[tabId] ?? 0) + 1;
      }
      finishDebugStop(tabId, { ok: true });
      return;
    }
    const previousStatus = tab.debug.status;
    /* FR-7: a aba sai de running/suspended imediatamente; o teardown pode
       demorar (close com teto) e o retry fica disponível em `closing`. */
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: { ...current.debug, status: 'closing', oerStop: null },
            status: { tone: 'neutral', text: 'Encerrando debug…' },
          }
        : {},
    );
    try {
      const res: any = await api().debugStop({ debugId });
      if (res?.code === 'E_DEBUG_TX_OPEN') {
        patchTab(tabId, current =>
          current.debug
            ? {
                debug: { ...current.debug, status: previousStatus },
                status: {
                  tone: 'warn',
                  text: 'Há alterações não commitadas no alvo — confirme o rollback.',
                },
              }
            : {},
        );
        setConfirm({
          kind: 'debug-tx-stop',
          tabId,
          message: String(res.message ?? 'Há alterações não commitadas no alvo.'),
        });
        return;
      }
      finishDebugStop(tabId, res);
    } catch (e: any) {
      finishDebugStop(tabId, { ok: false, message: ipcMessage(e) });
    }
  }

  /** Run to Cursor: breakpoint temporário + Continue + delete (PRD-004 D). */
  async function debugRunToCursor(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debug = tab?.debug;
    if (!tab?.program || !debug?.debugId || debug.status !== 'suspended') return;
    const unit = debugUnitForEditor(tab.program, tab.program.unitIdx);
    const program = unit ? breakpointProgramForUnit(tab.program, unit) : null;
    const line = programCursorLineRef.current;
    if (!program || !line) return;
    /* Se já existe breakpoint do usuário na linha, não cria/remove nada. */
    if (
      debug.breakpoints.some(
        breakpoint => breakpoint.unit === unit && breakpoint.line === line,
      )
    ) {
      await debugContinueProgram(tabId, 'continue');
      return;
    }
    try {
      const setRes: any = await api().debugBreakpoints({
        debugId: debug.debugId,
        op: 'set',
        program,
        line,
      });
      if (setRes?.ok === false || setRes?.breakpoint == null || !setRes?.verified) {
        if (setRes?.breakpoint != null) {
          await api()
            .debugBreakpoints({
              debugId: debug.debugId,
              op: 'delete',
              program,
              line,
              breakpoint: setRes.breakpoint,
            })
            .catch(() => undefined);
        }
        infoFor(
          tabId,
          String(setRes?.message ?? 'A linha não aceitou o breakpoint temporário.'),
        );
        return;
      }
      try {
        await debugContinueProgram(tabId, 'continue');
      } finally {
        const latest = tabsRef.current.find(item => item.id === tabId);
        const debugId = latest?.debug?.debugId;
        if (debugId) {
          await api()
            .debugBreakpoints({
              debugId,
              op: 'delete',
              program,
              line,
              breakpoint: setRes.breakpoint,
            })
            .catch(() => undefined);
        }
      }
    } catch (e: any) {
      infoFor(tabId, `Run to Cursor falhou: ${ipcMessage(e)}`);
    }
  }

  /** Confirmação do TADDR aberto: agora sim faz teardown/rollback. */
  async function confirmDebugStop(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    const debugId = tab?.debug?.debugId;
    if (!debugId) return;
    debugOpSeqRef.current[tabId] = (debugOpSeqRef.current[tabId] ?? 0) + 1;
    patchTab(tabId, current =>
      current.debug
        ? {
            debug: { ...current.debug, status: 'closing', oerStop: null },
            status: { tone: 'neutral', text: 'Encerrando debug…' },
          }
        : {},
    );
    try {
      const res: any = await api().debugStop({ debugId, confirmTx: true });
      finishDebugStop(tabId, res);
    } catch (e: any) {
      finishDebugStop(tabId, { ok: false, message: ipcMessage(e) });
    }
  }

  /** Despacho único dos comandos de debug (toolbar, editor e janela). */
  function dispatchDebugCommand(tabId: string, command: DebugCommandId) {
    switch (command) {
      case 'debug.start':
        void openDebugParams(tabId);
        break;
      case 'debug.continue':
        void debugContinueProgram(tabId, 'continue');
        break;
      case 'debug.stepOver':
        void debugContinueProgram(tabId, 'stepOver');
        break;
      case 'debug.stepInto':
        void debugContinueProgram(tabId, 'stepInto');
        break;
      case 'debug.stepOut':
        void debugContinueProgram(tabId, 'stepOut');
        break;
      case 'debug.stop':
        void debugStopProgram(tabId);
        break;
      case 'debug.toggleBreakpoint':
        toggleProgramBreakpoint(tabId, programCursorLineRef.current);
        break;
    }
  }

  function toggleBreakOnException(tabId: string) {
    patchTab(tabId, tab =>
      tab.debug
        ? { debug: { ...tab.debug, breakOnException: !tab.debug.breakOnException } }
        : {},
    );
  }

  function toggleSkipExternal() {
    const next = !skipExternal;
    setSkipExternal(next);
    setPrefs({
      ...prefs,
      behavior: { ...prefs.behavior, debugSkipExternal: next },
    });
  }

  /** Iniciar/Continuar: F9 alterna pelo estado da sessão. */
  function debugStartProgram(tabId: string) {
    const tab = tabsRef.current.find(item => item.id === tabId);
    if (!tab?.debug) return;
    if (tab.debug.status === 'suspended') {
      void debugContinueProgram(tabId, 'continue');
      return;
    }
    if (
      tab.debug.status === 'running' ||
      tab.debug.status === 'starting' ||
      tab.debug.status === 'closing'
    ) {
      return;
    }
    void openDebugParams(tabId);
  }

  /* ------------------------ Auto-filtro (Explorer) ----------------------- */

  // O tipo consulta o banco a cada mudança: imediato quando vem de uma seleção
  // na lista (onSelect), com debounce quando vem de digitação. Sem conexão nada é
  // consultado — o campo segue aceitando padrões livremente.

  /* Seções sob demanda: clique/teclado na aba de um detalhe TABLE/VIEW/PACKAGE
     dispara só aquela consulta (Dados/DDL/Constraints/Índices/corpo). */
  /* --------------------------- Atalhos --------------------------------- */

  return {
    toggleProgramBreakpoint,
    selectDebugSubprogram,
    removeProgramBreakpoint,
    addDebugWatch,
    removeDebugWatch,
    addDebugOer,
    removeDebugOer,
    clearDebugOer,
    navigateDebugFrame,
    reloadDebugDialogOverload,
    reloadDebugDialogSubprogram,
    closeDebugDialog,
    precompileDebugAtEntry,
    handleDebugFatal,
    runDebugStart,
    startDebugFromDialog,
    debugContinueProgram,
    debugStopProgram,
    debugRunToCursor,
    confirmDebugStop,
    dispatchDebugCommand,
    toggleBreakOnException,
    toggleSkipExternal,
    debugStartProgram,
  };
}
