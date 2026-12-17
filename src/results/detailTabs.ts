/* Abas de detalhe por tipo de objeto, rótulos e predicados — extraído do
   App (plano estado-por-aba, Task 5). Valores compartilhados entre App e
   ResultsPanel; os tipos vêm do App só em `import type` (apagado em runtime,
   sem ciclo de valor). */
import type * as React from 'react';
import {
  IconBraces,
  IconCode,
  IconDatabase,
  IconDiagram,
  IconHash,
  IconLink,
  IconPackage,
  IconSort,
  IconTable,
} from '../ui/icons';
import type { BottomTab, DetailTab, ObjectKind } from './detailTypes';

/* Abas de detalhe por tipo de objeto. Tabela espelha o Table Definition
   Editor. View reusa estrutura/dados/constraints e ganha
   "Tabelas" (dependências em all_dependencies). Sequence e índice abrem
   "Propriedades" + "Script". Package abre
   cabeçalho e corpo juntos, como o "Cabeçalho e Corpo" do popup. */
type DetailTabDef = {
  key: DetailTab;
  label: string;
  Icon: React.ComponentType<{ size?: number }>;
};

const TABLE_TABS: DetailTabDef[] = [
  { key: 'structure', label: 'Estrutura', Icon: IconTable },
  { key: 'data', label: 'Dados', Icon: IconDatabase },
  { key: 'constraints', label: 'Constraints', Icon: IconLink },
  { key: 'indexes', label: 'Índices', Icon: IconSort },
  { key: 'ddl', label: 'Script', Icon: IconCode },
];

const VIEW_TABS: DetailTabDef[] = [
  { key: 'structure', label: 'Estrutura', Icon: IconTable },
  { key: 'data', label: 'Dados', Icon: IconDatabase },
  { key: 'constraints', label: 'Constraints', Icon: IconLink },
  { key: 'tables', label: 'Tabelas', Icon: IconTable },
  { key: 'model', label: 'Modelo', Icon: IconDiagram },
  { key: 'ddl', label: 'Script', Icon: IconCode },
];

const PROPERTY_TABS: DetailTabDef[] = [
  { key: 'properties', label: 'Propriedades', Icon: IconHash },
  { key: 'ddl', label: 'Script', Icon: IconCode },
];

const PACKAGE_TABS: DetailTabDef[] = [
  { key: 'spec', label: 'Cabeçalho', Icon: IconPackage },
  { key: 'body', label: 'Corpo', Icon: IconBraces },
  { key: 'model', label: 'Modelo', Icon: IconDiagram },
];

const JOB_TABS: DetailTabDef[] = [
  { key: 'properties', label: 'Propriedades', Icon: IconHash },
  { key: 'ddl', label: 'Script', Icon: IconCode },
];

const DETAIL_TAB_KEYS = new Set<DetailTab>(
  [...TABLE_TABS, ...VIEW_TABS, ...PROPERTY_TABS, ...PACKAGE_TABS, ...JOB_TABS].map(t => t.key),
);

export function detailTabs(kind: ObjectKind): DetailTabDef[] {
  if (kind === 'VIEW') return VIEW_TABS;
  if (kind === 'SEQUENCE' || kind === 'INDEX') return PROPERTY_TABS;
  if (kind === 'PACKAGE') return PACKAGE_TABS;
  if (kind === 'JOB') return JOB_TABS;
  return TABLE_TABS;
}

export function firstDetailTab(kind: ObjectKind): DetailTab {
  return detailTabs(kind)[0].key;
}

export function isDetailTab(tab: BottomTab): tab is DetailTab {
  return DETAIL_TAB_KEYS.has(tab as DetailTab);
}

export const OBJECT_KIND_LABEL: Record<ObjectKind, string> = {
  TABLE: 'Tabela',
  VIEW: 'View',
  SEQUENCE: 'Sequence',
  INDEX: 'Índice',
  PACKAGE: 'Package',
  JOB: 'Job',
};
