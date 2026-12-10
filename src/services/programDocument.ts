/* Modelo do Program Window multi-unit (package Spec & Body). Puro: nenhum
   React/Monaco/IPC aqui — App.tsx delega a criação do documento, a ordem de
   compilação, o dedupe e o estado dirty. O modelo cobre uma janela com
   sub-abas de unit no topo, estado alterado/não compilado e compilação de
   todas as units em sequência, parando no primeiro erro. */
import type { ObjectRef } from '../types/objectRef';

export type ProgramOrigin = 'source' | 'package-spec' | 'package-body';

/* Linha devolvida por ALL_ERRORS; o Monaco usa line/position 1-based. */
export type CompileError = {
  line: number;
  position: number;
  text: string;
  type?: string;
  sequence?: number;
};

export type CompileNotice = { tone: 'ok' | 'danger' | 'warn'; title: string; detail?: string };

/* Uma program unit dentro do documento. Body ausente: enabled
   false — nunca é submetida ao Oracle. */
export type ProgramUnit = {
  origin: ProgramOrigin;
  type: string;
  text: string;
  /** Última fonte submetida ao Oracle; base do estado dirty. Não implica objeto válido. */
  original: string;
  /** Buffer diferente da última fonte submetida — não é o mesmo que "objeto válido". */
  dirty: boolean;
  errors: CompileError[];
  /** Timestamp da última falha: dispara o salto para a primeira linha. */
  errorsAt: number | null;
  notice: CompileNotice | null;
  enabled: boolean;
};

export type ProgramDoc = {
  owner: string;
  name: string;
  /** Tipo do documento para rótulos (spec do package, ou o tipo único). */
  type: string;
  units: ProgramUnit[];
  /** Sub-aba ativa. Uma unit: 0. */
  unitIdx: number;
  /** Um ciclo de compilação do documento em voo (Task 2 controla por TAB). */
  compiling: boolean;
  originTabId: string | null;
};

export type SourceEditTargetLike = {
  origin: ProgramOrigin;
  owner: string;
  name: string;
  type: string;
  source: string;
  originTabId: string | null;
};

function makeUnit(origin: ProgramOrigin, type: string, source: string, enabled: boolean): ProgramUnit {
  return {
    origin,
    type,
    text: source,
    original: source,
    dirty: false,
    errors: [],
    errorsAt: null,
    notice: null,
    enabled,
  };
}

/** PACKAGE/PACKAGE BODY (companion presente) viram um documento de duas units;
    os demais tipos continuam uma unit só. O foco inicial segue a origem do
    pedido: origin package-body abre no Corpo quando ele existe. */
export function createProgramDoc(
  target: SourceEditTargetLike,
  companion?: { type: string; source: string },
): ProgramDoc {
  const owner = target.owner;
  const name = target.name;
  const originTabId = target.originTabId;
  if (companion) {
    const spec = makeUnit('package-spec', 'PACKAGE', target.source, true);
    const body = makeUnit('package-body', 'PACKAGE BODY', companion.source, companion.source.trim() !== '');
    return {
      owner,
      name,
      type: spec.type,
      units: [spec, body],
      unitIdx: target.origin === 'package-body' && body.enabled ? 1 : 0,
      compiling: false,
      originTabId,
    };
  }
  return {
    owner,
    name,
    type: target.type,
    units: [makeUnit(target.origin, target.type, target.source, true)],
    unitIdx: 0,
    compiling: false,
    originTabId,
  };
}

/** Ordem de compilação do docs/GUIDELINES.md: unidades habilitadas, da primeira para a
    última (spec antes do body). O loop do App decide o stop-on-error. */
export function compileOrder(doc: ProgramDoc): { idx: number; unit: ProgramUnit }[] {
  const runs: { idx: number; unit: ProgramUnit }[] = [];
  doc.units.forEach((unit, idx) => {
    if (unit.enabled) runs.push({ idx, unit });
  });
  return runs;
}

/** Mesma semântica do compileProgram por documento, agora por unit:
    - ok: original = buffer, dirty false, erros limpos, notice de sucesso;
    - falha com `executed` (DDL chegou ao Oracle): original = buffer, dirty false —
      fechar a janela não pode alegar que a compilação não foi feita;
    - falha de transporte: `original`/`dirty` intactos.
    `label` compõe a cópia do notice de sucesso (owner.name (type), igual ao
    App atual, §6.1 "Compilado com sucesso"); em falha o `label` é ignorado e
    o resumo de contagem fica no status do App. */
export function applyUnitCompile(
  unit: ProgramUnit,
  res: { ok?: boolean; executed?: boolean; errors?: unknown } | undefined,
  label: string,
  errorsAtStamp: number,
): ProgramUnit {
  const errors = normalizeCompileErrors(res?.errors);
  if (res?.ok) {
    return {
      ...unit,
      original: unit.text,
      dirty: false,
      errors: [],
      errorsAt: null,
      notice: {
        tone: 'ok',
        title: 'Compilação concluída com sucesso',
        detail: `${label} foi compilado no banco.`,
      },
    };
  }
  const submitted = res?.executed === true;
  return {
    ...unit,
    original: submitted ? unit.text : unit.original,
    dirty: submitted ? false : unit.dirty,
    errors,
    errorsAt: errorsAtStamp,
    notice: {
      tone: 'danger',
      title: submitted ? 'Compilação com erros' : 'Falha na compilação',
    },
  };
}

/** algum unit.dirty — o ponto amarelo e as guardas de fechamento usam isto. */
export function programHasDirtyUnits(doc: ProgramDoc | null | undefined): boolean {
  return Boolean(doc?.units.some(u => u.dirty));
}

/** Dedupe (App.openSourceEditor): doc de 2 units casa com qualquer pedido do
    package (spec ou body); nas demais janelas, casa type igual — spec não vira
    procedure de mesmo nome. */
export function programMatchesTarget(
  doc: ProgramDoc,
  target: ObjectRef,
): boolean {
  if (doc.owner !== target.owner || doc.name !== target.name) return false;
  const docIsPackage = doc.units.length === 2;
  const targetIsPackage = target.type === 'PACKAGE' || target.type === 'PACKAGE BODY';
  if (docIsPackage && targetIsPackage) return true;
  return doc.units[0].type === target.type;
}

/* Tip de ALL_ERRORS — transferida de App.tsx (line/position numéricos 1-based,
   texto aparado; aceita colunas maiúsculas do dicionário). */
export function normalizeCompileErrors(raw: unknown): CompileError[] {
  const list = Array.isArray(raw) ? (raw as any[]) : [];
  return list
    .map((e: any) => {
      const rawType = e?.type ?? e?.TYPE;
      return {
        line: Number(e?.line ?? e?.LINE) || 0,
        position: Number(e?.position ?? e?.POSITION) || 0,
        text: String(e?.text ?? e?.TEXT ?? '').trim(),
        type: rawType ? String(rawType) : undefined,
        sequence: Number(e?.sequence ?? e?.SEQUENCE) || 0,
      };
    })
    .filter(e => e.line > 0 || e.text);
}

/** Sufixo do model de Monaco por unit: um modelo por unit preserva o undo. */
export function unitPathKey(unit: ProgramUnit): 'spec' | 'body' | 'main' {
  if (unit.type === 'PACKAGE') return 'spec';
  if (unit.type === 'PACKAGE BODY') return 'body';
  return 'main';
}


