/* Catálogo de tipos de objeto do Explorer (object_type do dicionário).
   Cada tipo tem ícone próprio (stroke 1.5) e uma cor da paleta curada --conn-*
   — nunca uma cor nova: a ametista continua sendo o único accent (DESIGN.md §2).
   A cor só aparece em ícone, filete e tint ≤ 12%; o nome do tipo sempre acompanha,
   então cor nunca é o único indicador (DESIGN.md §7). */
import React from 'react';
import {
  IconBraces,
  IconBolt,
  IconDatabase,
  IconEye,
  IconFunction,
  IconHash,
  IconLayers,
  IconLink,
  IconPackage,
  IconSort,
  IconTable,
  IconTag,
} from '../ui/icons';

export type ObjectTypeGroup = 'estrutura' | 'plsql' | 'outros' | 'jobs';

export const TYPE_GROUP_LABEL: Record<ObjectTypeGroup, string> = {
  estrutura: 'Estrutura',
  plsql: 'PL/SQL',
  outros: 'Outros',
  jobs: 'Jobs',
};

export type ObjectTypeMeta = {
  /** Nome canônico em object_type do dicionário. */
  key: string;
  /** Rótulo curto em pt-BR (tooltip / leitura humana). */
  label: string;
  Icon: React.ComponentType<{ size?: number }>;
  /** Variável CSS da paleta curada (--conn-*). */
  color: string;
  group: ObjectTypeGroup;
};

/** Ordem de agrupamento na árvore: objetos consultáveis primeiro, infraestrutura depois.
    PACKAGE BODY não entra: o Explorer une especificação e corpo em PACKAGE. */
const TYPE_ORDER = [
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
  'PACKAGE',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
  'SEQUENCE',
  'INDEX',
  'LOB',
  'JOB',
];

/* Categoria sintética Jobs (scheduler + legados): única listagem de jobs no
   Explorer, no fim da árvore. */
const JOB_TYPE: ObjectTypeMeta = {
  key: 'JOB',
  label: 'Jobs',
  Icon: IconBolt,
  color: 'var(--conn-none)',
  group: 'jobs',
};

export const OBJECT_TYPES: ObjectTypeMeta[] = [
  { key: 'TABLE', label: 'Tabela', Icon: IconTable, color: 'var(--conn-blue)', group: 'estrutura' },
  { key: 'VIEW', label: 'Visão', Icon: IconEye, color: 'var(--conn-cyan)', group: 'estrutura' },
  { key: 'MATERIALIZED VIEW', label: 'Visão materializada', Icon: IconLayers, color: 'var(--conn-cyan)', group: 'estrutura' },
  { key: 'SYNONYM', label: 'Sinônimo', Icon: IconLink, color: 'var(--conn-vermelho)', group: 'estrutura' },
  { key: 'PACKAGE', label: 'Package', Icon: IconPackage, color: 'var(--conn-amethyst)', group: 'plsql' },
  { key: 'PROCEDURE', label: 'Procedure', Icon: IconBraces, color: 'var(--conn-esmeralda)', group: 'plsql' },
  { key: 'FUNCTION', label: 'Function', Icon: IconFunction, color: 'var(--conn-esmeralda)', group: 'plsql' },
  { key: 'TRIGGER', label: 'Trigger', Icon: IconBolt, color: 'var(--conn-ambar)', group: 'plsql' },
  { key: 'TYPE', label: 'Type (especificação)', Icon: IconTag, color: 'var(--conn-rosa)', group: 'plsql' },
  { key: 'TYPE BODY', label: 'Type (corpo)', Icon: IconTag, color: 'var(--conn-rosa)', group: 'plsql' },
  { key: 'SEQUENCE', label: 'Sequence', Icon: IconHash, color: 'var(--conn-none)', group: 'outros' },
  { key: 'INDEX', label: 'Índice', Icon: IconSort, color: 'var(--conn-none)', group: 'outros' },
  { key: 'LOB', label: 'LOB', Icon: IconLayers, color: 'var(--conn-none)', group: 'outros' },
  JOB_TYPE,
];

/* O tipo existe no dicionário, mas é absorvido por PACKAGE na listagem.
   Mantido no lookup para que um ObjectRow antigo ainda receba ícone/rótulo. */
const PACKAGE_BODY_TYPE: ObjectTypeMeta = {
  key: 'PACKAGE BODY',
  label: 'Package',
  Icon: IconPackage,
  color: 'var(--conn-amethyst)',
  group: 'plsql',
};

const BY_KEY = new Map<string, ObjectTypeMeta>([
  ...OBJECT_TYPES.map(t => [t.key, t] as const),
  [PACKAGE_BODY_TYPE.key, PACKAGE_BODY_TYPE] as const,
  /* O tipo antigo do dicionário é absorvido pela categoria Jobs. */
  ['SCHEDULER JOB', JOB_TYPE] as const,
]);

/** Tipos que não estão no catálogo caem aqui (ícone neutro, sem cor de destaque). */
export const FALLBACK_TYPE: ObjectTypeMeta = {
  key: 'OUTROS',
  label: 'Outros objetos',
  Icon: IconDatabase,
  color: 'var(--conn-none)',
  group: 'outros',
};

/** Normaliza o object_type vindo do Oracle (caixa alta, espaços) antes do lookup. */
export function normalizeType(type: string): string {
  return String(type ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

/** Tipo exato (sem curingas %/_): o Explorer lista só esse grupo. */
export function isExactExplorerType(type: string): boolean {
  const raw = String(type ?? '').trim();
  return raw !== '' && raw !== '%' && !/[%_]/.test(raw);
}

/** Metadados do tipo; tipos desconhecidos viram "OUTROS" (agrupados em conjunto). */
export function objectTypeMeta(type: string): ObjectTypeMeta {
  return BY_KEY.get(normalizeType(type)) ?? FALLBACK_TYPE;
}

function orderOf(key: string): number {
  const i = TYPE_ORDER.indexOf(key);
  return i < 0 ? TYPE_ORDER.length : i;
}

export type TypeGroup<T> = {
  meta: ObjectTypeMeta;
  /** Total de objetos do tipo (antes do teto de exibição). */
  total: number;
  /** Objetos efetivamente exibidos. */
  items: T[];
  /** Objetos do tipo ainda não carregados (contagem real − itens). */
  hidden: number;
};

/**
 * Agrupa por object_type preservando a ordem canônica (TYPE_ORDER) e a ordem
 * interna recebida do banco (já vem por object_name). O teto `cap` limita o
 * total exibido — o tamanho real de cada grupo continua visível no contador.
 */
export function groupByType<T extends { type: string }>(rows: T[], cap = Infinity): TypeGroup<T>[] {
  const groups = new Map<string, TypeGroup<T>>();
  for (const row of rows) {
    const meta = objectTypeMeta(row.type);
    let g = groups.get(meta.key);
    if (!g) {
      g = { meta, total: 0, items: [], hidden: 0 };
      groups.set(meta.key, g);
    }
    g.total += 1;
    g.items.push(row);
  }

  const list = [...groups.values()].sort(
    (a, b) => orderOf(a.meta.key) - orderOf(b.meta.key) || a.meta.key.localeCompare(b.meta.key),
  );

  let budget = cap;
  for (const g of list) {
    if (budget <= 0) {
      g.hidden = g.items.length;
      g.items = [];
      continue;
    }
    if (g.items.length > budget) {
      g.hidden = g.items.length - budget;
      g.items = g.items.slice(0, budget);
      budget = 0;
    } else {
      budget -= g.items.length;
    }
  }
  return list;
}


