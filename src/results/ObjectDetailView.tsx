/* Detalhe de objeto Oracle (estrutura/dados/constraints/índices/DDL/modelo)
   usado pelas abas de detalhe. Extraído do App.tsx no G1. */
import React, { Suspense } from 'react';
import type { ColumnInfo, ObjectPanel, TableSection } from '../app/types';
import { api } from '../app/helpers';
import type { LobRef } from '../../electron/lobContent';
import { NO_COMPILE_ERRORS, SourceView } from '../editor/SourceView';
import { SkeletonGrid } from '../ui/Skeletons';
import type { DataFormats } from '../services/dataFormats';
import type { LinkedQueryRequest } from './linkedQuery';
import { isDetailTab, OBJECT_KIND_LABEL } from './detailTabs';
import type { BottomTab } from './detailTypes';
import { ResultGrid } from './ResultGrid';

const GRID_ROW_CAP = 500;

const JoinModelPanel = React.lazy(() =>
  import('./JoinModelPanel').then(m => ({ default: m.JoinModelPanel })),
);
const CallModelPanel = React.lazy(() =>
  import('./CallModelPanel').then(m => ({ default: m.CallModelPanel })),
);

function TableSectionView({
  section,
  empty,
  info,
  formats,
  truncated,
  onLinkedQuery,
  onLobAction,
}: {
  section: TableSection;
  empty: string;
  info?: ColumnInfo[];
  formats: DataFormats;
  truncated?: boolean;
  onLinkedQuery?: (req: LinkedQueryRequest) => void;
  onLobAction?: (ref: LobRef, column: string, row?: number) => void;
}) {
  if (section.error) return <pre className="stmt__error table-detail__error">{section.error}</pre>;
  if (!section.rows.length) return <p className="field__hint table-detail__empty">{empty}</p>;
  return (
    <div className="table-detail__section">
      <ResultGrid
        rows={section.rows}
        columns={section.columns}
        info={info}
        formats={formats}
        onLinkedQuery={onLinkedQuery}
        onLobAction={onLobAction}
      />
      {truncated && (
        <p className="grid-note">Exibindo as {GRID_ROW_CAP} primeiras linhas.</p>
      )}
    </div>
  );
}

/* Conteúdo da aba de detalhe. Cada tipo usa um subconjunto de seções; as
   seções ausentes simplesmente não são renderizadas. */
export function ObjectDetailView({
  panel,
  bottom,
  monacoTheme,
  tabId,
  formats,
  onLinkedQuery,
  onLobAction,
  onOpenJoinPopup,
}: {
  panel: ObjectPanel;
  bottom: BottomTab;
  monacoTheme: string;
  tabId: string | null;
  formats: DataFormats;
  onLinkedQuery?: (req: LinkedQueryRequest) => void;
  onLobAction?: (ref: LobRef, column: string, row?: number) => void;
  onOpenJoinPopup?: (link: { owner: string; name: string }) => void;
}) {
  const d = panel.details;
  const basePath = `detail-${tabId ?? 'none'}-${panel.owner}.${panel.name}`;
  if (panel.loading) return <SkeletonGrid />;
  if (panel.loadingSection === bottom) return <SkeletonGrid />;
  if (isDetailTab(bottom) && panel.loadingSections?.includes(bottom)) {
    return <SkeletonGrid />;
  }
  if (panel.error || !d) {
    return <pre className="stmt__error table-detail__error">{panel.error ?? 'Detalhes do objeto indisponíveis.'}</pre>;
  }
  if (bottom === 'model') {
    if (panel.kind === 'PACKAGE') {
      return (
        <React.Suspense fallback={<SkeletonGrid />}>
          <CallModelPanel
            tabId={tabId ?? ''}
            owner={panel.owner}
            name={panel.name}
            type="PACKAGE"
            loadGraph={(owner, name, type) =>
              api().callGraph(tabId ?? '', owner, name, type)}
            loadExpand={target => api().callExpand(tabId ?? '', target)}
          />
        </React.Suspense>
      );
    }
    const section = d.model;
    return (
      <React.Suspense fallback={<SkeletonGrid />}>
        <JoinModelPanel
          owner={panel.owner}
          name={panel.name}
          graph={section?.graph ?? null}
          loading={false}
          error={section?.error ?? null}
          onOpenView={onOpenJoinPopup}
        />
      </React.Suspense>
    );
  }
  if (bottom === 'spec') {
    if (d.spec === undefined) return null;
    return d.spec ? (
      <SourceView
        source={d.spec}
        monacoTheme={monacoTheme}
        label="Cabeçalho do package"
        path={`${basePath}-spec`}
        errors={panel.specErrors ?? NO_COMPILE_ERRORS}
        errorsAt={panel.errorsAt ?? null}
      />
    ) : (
      <p className="field__hint table-detail__empty">Cabeçalho do package não encontrado em all_source.</p>
    );
  }
  if (bottom === 'body') {
    if (d.body === undefined) return null;
    return d.body ? (
      <SourceView
        source={d.body}
        monacoTheme={monacoTheme}
        label="Corpo do package"
        path={`${basePath}-body`}
        errors={panel.bodyErrors ?? NO_COMPILE_ERRORS}
        errorsAt={panel.errorsAt ?? null}
      />
    ) : (
      <p className="field__hint table-detail__empty">
        Corpo do package não encontrado em all_source (package sem body ou fonte não visível).
      </p>
    );
  }
  if (bottom === 'structure') {
    return d.structure ? (
      <TableSectionView section={d.structure} empty="Nenhuma coluna encontrada." formats={formats} />
    ) : null;
  }
  if (bottom === 'data') {
    return d.data ? (
      <TableSectionView
        section={d.data}
        empty={panel.kind === 'VIEW' ? 'Nenhum registro na view.' : 'Nenhum registro na tabela.'}
        info={d.data.columnInfo}
        formats={formats}
        truncated={d.data.truncated}
        onLinkedQuery={onLinkedQuery}
        onLobAction={onLobAction}
      />
    ) : null;
  }
  if (bottom === 'constraints') {
    return d.constraints ? (
      <TableSectionView section={d.constraints} empty="Nenhuma constraint encontrada." formats={formats} />
    ) : null;
  }
  if (bottom === 'indexes') {
    return d.indexes ? (
      <TableSectionView section={d.indexes} empty="Nenhum índice encontrado." formats={formats} />
    ) : null;
  }
  if (bottom === 'tables') {
    return d.tables ? (
      <TableSectionView section={d.tables} empty="Nenhuma tabela participante encontrada (all_dependencies)." formats={formats} />
    ) : null;
  }
  if (bottom === 'properties') {
    return d.properties ? (
      <TableSectionView section={d.properties} empty="Nenhuma propriedade encontrada." formats={formats} />
    ) : null;
  }
  if (bottom === 'ddl') {
    if (!d.ddl) return null;
    if (d.ddl.error) {
      return <pre className="stmt__error table-detail__error">{d.ddl.error}</pre>;
    }
    if (!d.ddl.text) return <p className="field__hint table-detail__empty">Script vazio.</p>;
    return (
      <SourceView
        source={d.ddl.text}
        monacoTheme={monacoTheme}
        label={`Script de criação do ${OBJECT_KIND_LABEL[panel.kind].toLowerCase()}`}
        path={`${basePath}-ddl`}
      />
    );
  }
  return null;
}


/* Saída de DBMS_OUTPUT do statement ativo — seção do próprio statement (spec: a
   saída pertence por statement, como o Test Window lista DBMS_OUTPUT [M §11.1]). */



/* --------------------------------- App --------------------------------- */


/* Commit/Rollback do topbar — selecionam a aba ativa por seletor (Task 7 do
   plano estado-por-aba): patchTab alheio não re-renderiza o App. Handlers via
   refs estáveis (commitRef/rollbackRef atualizados a cada render). */
