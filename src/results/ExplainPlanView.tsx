/* Árvore visual do plano de execução (EXPLAIN PLAN): presentational, sem
   acesso a banco. A árvore é aninhada (filete de 1px por nível), com nós
   recolhíveis, barras de custo proporcionais, predicados em details e o
   caminho crítico marcado por filete + rótulo textual (cor nunca é o único
   indicador). */
import { useMemo, useState, type CSSProperties } from 'react';
import {
  IconBolt,
  IconChevron,
  IconEye,
  IconHash,
  IconLayers,
  IconLink,
  IconPlay,
  IconTable,
} from '../ui/icons';
import {
  criticalPath,
  formatCardinality,
  formatCost,
  type ExplainNode,
  type ExplainTree,
} from './explainPlanModel';

export type ExplainPlanViewProps = {
  tree: ExplainTree;
  text: string | null;
  warnings: string[];
  sql?: string;
  txPending?: boolean;
  onCopyText?: () => void;
};

function objectLabel(node: ExplainNode): string {
  const { objectOwner, objectName } = node.row;
  if (objectOwner && objectName) return `${objectOwner}.${objectName}`;
  return objectName ?? '';
}

function operationIcon(operation: string) {
  const op = operation.toUpperCase();
  if (op.includes('TABLE ACCESS')) return IconTable;
  if (op.includes('INDEX') || op.includes('ROWID')) return IconHash;
  if (op.includes('JOIN') || op.includes('NESTED LOOPS')) return IconLink;
  if (
    op.includes('SORT') ||
    op.includes('AGGREGATE') ||
    op.includes('GROUP BY') ||
    op.includes('HASH') ||
    op.includes('WINDOW') ||
    op.includes('UNION')
  ) {
    return IconLayers;
  }
  if (op.includes('VIEW')) return IconEye;
  if (
    op.includes('SELECT') ||
    op.includes('INSERT') ||
    op.includes('UPDATE') ||
    op.includes('DELETE') ||
    op.includes('MERGE')
  ) {
    return IconPlay;
  }
  return IconBolt;
}

function finiteCost(node: ExplainNode): number {
  return typeof node.row.cost === 'number' && Number.isFinite(node.row.cost) ? node.row.cost : 0;
}

type CostLevel = 'high' | 'medium' | 'low';

const COST_LEVEL_LABEL: Record<CostLevel, string> = {
  high: 'alto',
  medium: 'médio',
  low: 'baixo',
};

/* Faixas relativas ao maior custo do plano: >= 2/3 alto, >= 1/3 médio,
   abaixo disso baixo. Sem custo numérico fica neutro. */
function costLevel(cost: number | null | undefined, maxCost: number): CostLevel | null {
  if (typeof cost !== 'number' || !Number.isFinite(cost) || maxCost <= 0) return null;
  if (cost >= (maxCost * 2) / 3) return 'high';
  if (cost >= maxCost / 3) return 'medium';
  return 'low';
}

type PlanNodeProps = {
  node: ExplainNode;
  critical: ReadonlySet<ExplainNode>;
  collapsed: ReadonlySet<number>;
  maxCost: number;
  onToggle: (id: number) => void;
};

function PlanNode({ node, critical, collapsed, maxCost, onToggle }: PlanNodeProps) {
  const id = node.row.id;
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(id);
  const isCritical = critical.has(node);
  const level = costLevel(node.row.cost, maxCost);
  const label = [node.row.operation, node.row.options].filter(Boolean).join(' ');
  const obj = objectLabel(node);
  const aria = `#${id} ${label}${obj ? ` ${obj}` : ''} — custo ${formatCost(
    node.row.cost,
  )}${level ? ` (${COST_LEVEL_LABEL[level]})` : ''}, cardinalidade ${formatCardinality(
    node.row.cardinality,
  )}${isCritical ? ', caminho crítico' : ''}`;
  const cost = finiteCost(node);
  const barPct = maxCost > 0 ? Math.max(2, Math.min(100, Math.round((cost / maxCost) * 100))) : 0;
  const Glyph = operationIcon(node.row.operation);
  const hasPredicates = Boolean(node.row.accessPredicates || node.row.filterPredicates);

  return (
    <li className="explain-node">
      <div
        className={`explain-row${isCritical ? ' is-critical' : ''}${
          isCollapsed ? ' is-collapsed' : ''
        }${level ? ` is-cost-${level}` : ''}`}
        data-id={id}
        data-cost-level={level ?? undefined}
        aria-label={aria}
        style={{ '--cost-pct': `${barPct}%` } as CSSProperties}
      >
        <div className="explain-row__line">
          {hasChildren ? (
            <button
              type="button"
              className={`explain-row__toggle${isCollapsed ? '' : ' is-open'}`}
              aria-expanded={!isCollapsed}
              aria-label={
                isCollapsed
                  ? `Expandir operações de #${id} ${node.row.operation}`
                  : `Recolher operações de #${id} ${node.row.operation}`
              }
              title={isCollapsed ? 'Expandir suboperações' : 'Recolher suboperações'}
              onClick={() => onToggle(id)}
            >
              <IconChevron size={12} />
            </button>
          ) : (
            <span className="explain-row__toggle explain-row__toggle--leaf" aria-hidden="true" />
          )}
          <span className="explain-row__glyph" aria-hidden="true">
            <Glyph size={14} />
          </span>
          <span className="explain-row__body">
            <span className="explain-row__title">
              <span className="explain-row__op">{node.row.operation}</span>
              {node.row.options && (
                <span className="explain-row__options">{node.row.options}</span>
              )}
              {isCritical && (
                <span className="explain-row__critical" title="Caminho crítico">
                  crítico
                </span>
              )}
            </span>
            <span className="explain-row__meta">
              {obj && <span className="explain-row__obj">{obj}</span>}
              {node.row.objectType && (
                <span className="explain-row__type">{node.row.objectType}</span>
              )}
              <span className="explain-row__id">#{id}</span>
              {node.row.qblockName && (
                <span className="explain-row__qblock">{node.row.qblockName}</span>
              )}
            </span>
            <span className="explain-row__bar" aria-hidden="true">
              <span className="explain-row__bar-fill" />
            </span>
          </span>
          <span className="explain-row__metrics">
            <span className="explain-metric">
              <span className="explain-metric__value">{formatCost(node.row.cost)}</span>
              <span className="explain-metric__label">custo</span>
            </span>
            <span className="explain-metric">
              <span className="explain-metric__value">
                {formatCardinality(node.row.cardinality)}
              </span>
              <span className="explain-metric__label">linhas</span>
            </span>
          </span>
        </div>
        {hasPredicates && (
          <details className="explain-pred">
            <summary>Predicados</summary>
            <div className="explain-pred__body">
              {node.row.accessPredicates && (
                <div className="explain-pred__row">
                  <span className="explain-pred__label">Acesso</span>
                  <code>{node.row.accessPredicates}</code>
                </div>
              )}
              {node.row.filterPredicates && (
                <div className="explain-pred__row">
                  <span className="explain-pred__label">Filtro</span>
                  <code>{node.row.filterPredicates}</code>
                </div>
              )}
            </div>
          </details>
        )}
      </div>
      {hasChildren && !isCollapsed && (
        <ul className="explain-children">
          {node.children.map(child => (
            <PlanNode
              key={child.row.id}
              node={child}
              critical={critical}
              collapsed={collapsed}
              maxCost={maxCost}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function ExplainPlanView({
  tree,
  text,
  warnings,
  sql,
  txPending = false,
  onCopyText,
}: ExplainPlanViewProps) {
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const criticalNodes = useMemo(() => criticalPath(tree.root), [tree.root]);
  const critical = useMemo(() => new Set(criticalNodes), [criticalNodes]);
  const hasAnyCost = tree.nodes.some(
    node => typeof node.row.cost === 'number' && Number.isFinite(node.row.cost),
  );
  const pathCost = hasAnyCost
    ? criticalNodes.reduce((sum, node) => sum + finiteCost(node), 0)
    : null;
  const totalCost = tree.root ? tree.root.row.cost ?? pathCost : null;
  const maxCost = useMemo(
    () => tree.nodes.reduce((max, node) => Math.max(max, finiteCost(node)), 0),
    [tree.nodes],
  );
  const branchIds = useMemo(
    () => tree.nodes.filter(node => node.children.length > 0).map(node => node.row.id),
    [tree.nodes],
  );
  const allCollapsed = branchIds.length > 0 && branchIds.every(id => collapsed.has(id));

  const toggleNode = (id: number) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setCollapsed(allCollapsed ? new Set() : new Set(branchIds));
  };

  const copy = async () => {
    if (!text) return;
    try {
      if (onCopyText) onCopyText();
      else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('Clipboard indisponível');
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="explain">
      <header className="explain__head">
        <div className="explain__heading">
          <h3 className="explain__title">Plano de execução</h3>
          {sql && (
            <code className="explain__sql" title={sql}>
              {sql.replace(/\s+/g, ' ').trim()}
            </code>
          )}
        </div>
        <div className="explain__stats" role="group" aria-label="Resumo do plano">
          <div className="explain-stat" aria-label={`Custo total ${formatCost(totalCost)}`}>
            <span className="explain-stat__label">Custo total</span>
            <span className="explain-stat__value">{formatCost(totalCost)}</span>
          </div>
          <div className="explain-stat" aria-label={`Operações ${tree.nodes.length}`}>
            <span className="explain-stat__label">Operações</span>
            <span className="explain-stat__value">{tree.nodes.length}</span>
          </div>
          <div className="explain-stat" aria-label={`Caminho crítico ${formatCost(pathCost)}`}>
            <span className="explain-stat__label">Caminho crítico</span>
            <span className="explain-stat__value">{formatCost(pathCost)}</span>
          </div>
          {branchIds.length > 0 && (
            <button
              type="button"
              className="btn btn--ghost btn--compact explain__toggle-all"
              onClick={toggleAll}
            >
              {allCollapsed ? 'Expandir tudo' : 'Recolher tudo'}
            </button>
          )}
        </div>
      </header>

      {txPending && (
        <p className="explain__tx-hint">
          Transação aberta — use Commit (Ctrl+Shift+F10) ou Rollback (Ctrl+Shift+F11).
        </p>
      )}

      {warnings.length > 0 && (
        <div className="notice notice--warn explain__warnings" role="status">
          <ul>
            {warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {tree.nodes.length === 0 ? (
        <div className="explain-empty">
          <span className="explain-empty__icon" aria-hidden="true">
            <IconLayers size={18} />
          </span>
          <div>
            <p className="explain-empty__title">Plano vazio</p>
            <p className="explain-empty__hint">
              Nenhuma operação foi retornada pela PLAN_TABLE para este statement.
            </p>
          </div>
        </div>
      ) : (
        <ul className="explain-tree" aria-label="Operações do plano">
          {tree.root && (
            <PlanNode
              node={tree.root}
              critical={critical}
              collapsed={collapsed}
              maxCost={maxCost}
              onToggle={toggleNode}
            />
          )}
        </ul>
      )}

      {text && (
        <details className="explain-text">
          <summary className="explain-text__head">
            <span className="explain-text__summary">
              <h4>Plano em texto</h4>
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={event => {
                  event.preventDefault();
                  event.stopPropagation();
                  void copy();
                }}
              >
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </span>
          </summary>
          <pre className="explain-text__pre">{text}</pre>
        </details>
      )}
    </div>
  );
}
