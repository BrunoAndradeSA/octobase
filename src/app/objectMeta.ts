/* Metadados de objetos Oracle usados por Explorer, detalhe e status bar.
   Helpers puros extraídos do App.tsx (G1). */
import { canonicalTypeCounts, explorerGroupKey } from '../explorer/canonical';
import { totalForType } from '../explorer/groupExpansion';
import { normalizeType } from '../explorer/objectTypes';
import { OBJECT_KIND_LABEL } from '../results/detailTabs';
import type { ObjectKind } from '../results/detailTypes';
import type { ObjectDetails, Status } from './types';

/* Rótulo pt-BR da unit no documento multi-unit (vocabulário §7.5). */
export function programUnitLabel(type: string): string {
  return type === 'PACKAGE' ? 'Cabeçalho' : type === 'PACKAGE BODY' ? 'Corpo' : type;
}

/* Tipos com DROP unificado pelo Explorer: DDL por tipo (`drop <tipo>`,
   `drop public synonym`, sufixos BODY/`cascade constraints`/`force`).
   LOB, JOB e SCHEDULER JOB precisam de blocos próprios ou dono diferente
   (lacuna registrada). */
const DROP_ENABLED_TYPES = new Set([
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
  'PACKAGE',
  'PACKAGE BODY',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
  'SEQUENCE',
  'INDEX',
]);

export function isDropEnabledType(type: string): boolean {
  return DROP_ENABLED_TYPES.has(normalizeType(type));
}

/** Rótulo pt-BR por tipo nos diálogos/feedback — tradução do vocabulário
    "Table dropped" etc. */
const OBJECT_DDL_LABEL: Record<string, string> = {
  TABLE: 'Tabela',
  VIEW: 'Visão',
  'MATERIALIZED VIEW': 'Visão materializada',
  SYNONYM: 'Sinônimo',
  PACKAGE: 'Package',
  'PACKAGE BODY': 'Corpo de package',
  PROCEDURE: 'Procedure',
  FUNCTION: 'Function',
  TRIGGER: 'Trigger',
  TYPE: 'Type',
  'TYPE BODY': 'Corpo de type',
  SEQUENCE: 'Sequence',
  INDEX: 'Índice',
};

export function objectDdlLabel(type: string): string {
  return OBJECT_DDL_LABEL[normalizeType(type)] ?? (normalizeType(type) || 'Objeto');
}

/** Chave do filtro que produziu a listagem do Explorer.
    O owner é fixo (usuário da conexão), então só o tipo entra na chave.
    Vazio e "%" produzem a mesma listagem; normalizar evita recarga à toa. */


export function explorerGroupCount(rawCounts: Record<string, number>, key: string): number {
  return canonicalTypeCounts(rawCounts).get(key) ?? 0;
}

/** Total do recorte (tipo exato, %, ou padrão) coerente com os grupos. */
export function explorerTotalForRawCounts(type: string, rawCounts: Record<string, number>): number {
  return totalForType(type, canonicalTypeCounts(rawCounts), explorerGroupKey);
}

/** object_type do dicionário → detalhe próprio; package body é absorvido. */
export function objectKindOf(type: string): ObjectKind | null {
  const t = normalizeType(type);
  if (t === 'PACKAGE' || t === 'PACKAGE BODY') return 'PACKAGE';
  if (t === 'JOB' || t === 'SCHEDULER JOB') return 'JOB';
  if (t === 'TABLE' || t === 'VIEW' || t === 'SEQUENCE' || t === 'INDEX') return t;
  return null;
}

/** Erros por seção do detalhe: uma linha por seção com falha + o DDL. */
export function sectionErrors(details: ObjectDetails): string[] {
  const errs: string[] = [];
  for (const section of [
    details.structure,
    details.data,
    details.constraints,
    details.indexes,
    details.tables,
    details.properties,
  ]) {
    if (section?.error) errs.push(section.error);
  }
  if (details.model?.error) errs.push(details.model.error);
  if (details.ddl?.error) errs.push(details.ddl.error);
  return errs;
}

export function propertyOf(details: ObjectDetails, name: string): string | null {
  const row = details.properties?.rows.find(r => String(r?.Propriedade ?? '') === name);
  return row?.Valor == null ? null : String(row.Valor);
}

/** Texto da status bar por tipo — mesma ideia do detalhe de tabela existente. */
export function objectDetailsStatus(kind: ObjectKind, owner: string, name: string, details: ObjectDetails): Status {
  const prefix = `${OBJECT_KIND_LABEL[kind]} ${owner}.${name}`;
  const errors = sectionErrors(details);
  if (errors.length) {
    return { tone: 'warn', text: `${prefix}: ${errors.length} seção(ões) com erro — veja a aba indicada.` };
  }
  if (kind === 'TABLE') {
    const parts: string[] = [];
    if (details.structure) parts.push(`${details.structure.rows.length} coluna(s)`);
    if (details.data) parts.push(`${details.data.rows.length} linha(s)`);
    if (details.constraints) parts.push(`${details.constraints.rows.length} constraint(s)`);
    if (details.indexes) parts.push(`${details.indexes.rows.length} índice(s)`);
    if (details.ddl) parts.push(details.ddl.text ? 'script' : 'script vazio');
    return {
      tone: 'ok',
      text: `${prefix}: ${parts.join(', ') || 'carregando'}${parts.length < 5 ? ' — demais abas sob demanda' : ''}.`,
    };
  }
  if (kind === 'VIEW') {
    const parts: string[] = [];
    if (details.structure) parts.push(`${details.structure.rows.length} coluna(s)`);
    if (details.data) parts.push(`${details.data.rows.length} linha(s)`);
    if (details.constraints) parts.push(`${details.constraints.rows.length} constraint(s)`);
    if (details.tables) parts.push(`${details.tables.rows.length} tabela(s) participante(s)`);
    if (details.model?.graph) parts.push(`${details.model.graph.edges.length} join(s)`);
    if (details.ddl) parts.push(details.ddl.text ? 'script' : 'script vazio');
    return {
      tone: 'ok',
      text: `${prefix}: ${parts.join(', ') || 'carregando'}${parts.length < 6 ? ' — carregando seções' : ''}.`,
    };
  }
  if (kind === 'SEQUENCE') {
    return {
      tone: 'ok',
      text: `${prefix}: máximo ${propertyOf(details, 'Valor máximo') ?? '—'}, valor atual ${
        propertyOf(details, 'Valor atual (LAST_NUMBER)') ?? '—'
      } e script carregados.`,
    };
  }
  if (kind === 'INDEX') {
    const parts: string[] = [];
    if (details.properties) {
      parts.push(`tabela afetada ${propertyOf(details, 'Tabela afetada') ?? '—'}`);
    }
    if (details.ddl) parts.push(details.ddl.text ? 'script' : 'script vazio');
    return {
      tone: 'ok',
      text: `${prefix}: ${parts.join(', ') || 'carregando'}${
        details.ddl ? '' : ' — script sob demanda'
      }.`,
    };
  }
  if (kind === 'JOB') {
    const parts: string[] = [];
    if (details.properties) parts.push(`${details.properties.rows.length} propriedade(s)`);
    if (details.ddl) parts.push(details.ddl.text ? 'script' : 'script vazio');
    return {
      tone: 'ok',
      text: `${prefix}: ${parts.join(', ') || 'carregando'}${
        details.ddl ? '' : ' — script sob demanda'
      }.`,
    };
  }
  const specLoaded = details.spec !== undefined;
  const bodyLoaded = details.body !== undefined;
  const specLines = details.spec ? details.spec.split('\n').length : 0;
  const bodyLines = details.body ? details.body.split('\n').length : 0;
  const parts: string[] = [];
  if (specLoaded) parts.push(`cabeçalho (${specLines} linha(s))`);
  if (bodyLoaded) parts.push(`corpo (${bodyLines || 'não encontrado'}${bodyLines ? ' linha(s)' : ''})`);
  return {
    tone: bodyLoaded && !bodyLines ? 'warn' : 'ok',
    text: `${prefix}: ${parts.join(' e ') || 'carregando'}${
      bodyLoaded ? ' carregados' : ' — corpo sob demanda'
    }.`,
  };
}
