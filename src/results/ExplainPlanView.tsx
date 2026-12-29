/* Árvore visual do plano de execução (EXPLAIN PLAN): presentational, sem
   acesso a banco. O caminho crítico usa filete `--danger` + custo em mono
   tabular (a cor nunca é o único indicador). */
import { useMemo, useState, type CSSProperties } from 'react';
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
  onCopyText?: () => void;
};

function objectLabel(node: ExplainNode): string {
  const { objectOwner, objectName } = node.row;
  if (objectOwner && objectName) return `${objectOwner}.${objectName}`;
  return objectName ?? '';
}

export function ExplainPlanView({ tree, text, warnings, onCopyText }: ExplainPlanViewProps) {
  const [copied, setCopied] = useState(false);
  const critical = useMemo(() => new Set(criticalPath(tree.root)), [tree.root]);
  const totalCost = tree.root?.row.cost ?? null;
  const totalLabel = tree.root ? `Custo total ${formatCost(totalCost)}` : 'Plano vazio';
  const countLabel = `${tree.nodes.length} operação(ões)`;

  const copy = () => {
    if (!text) return;
    if (onCopyText) onCopyText();
    else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopied(true);
  };

  return (
    <div className="explain">
      <header className="explain__head">
        <h3 className="explain__title">Plano de execução</h3>
        <span className="explain__meta">{`${totalLabel} · ${countLabel}`}</span>
      </header>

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
        <p className="explain__empty field__hint">
          Plano vazio — nenhuma operação foi retornada pela PLAN_TABLE para este statement.
        </p>
      ) : (
        <div className="explain-tree" role="list" aria-label="Operações do plano">
          {tree.nodes.map(node => {
            const isCritical = critical.has(node);
            const label = [node.row.operation, node.row.options].filter(Boolean).join(' ');
            const obj = objectLabel(node);
            const aria = `#${node.row.id} ${label}${obj ? ` ${obj}` : ''} — custo ${formatCost(
              node.row.cost,
            )}, cardinalidade ${formatCardinality(node.row.cardinality)}`;
            return (
              <div
                key={node.row.id}
                className={`explain-row${isCritical ? ' is-critical' : ''}`}
                role="listitem"
                aria-label={aria}
                data-id={node.row.id}
                style={{ '--depth': node.depth } as CSSProperties}
              >
                <div className="explain-row__line">
                  <span className="explain-row__id">{`#${node.row.id}`}</span>
                  <span className="explain-row__op">{label}</span>
                  {obj && <span className="explain-row__obj">{obj}</span>}
                  {node.row.objectType && (
                    <span className="explain-row__type">{node.row.objectType}</span>
                  )}
                  <span className="explain-row__metrics">
                    <span className="explain-row__metric">{`custo ${formatCost(
                      node.row.cost,
                    )}`}</span>
                    <span className="explain-row__metric">{`card ${formatCardinality(
                      node.row.cardinality,
                    )}`}</span>
                  </span>
                </div>
                {(node.row.accessPredicates || node.row.filterPredicates) && (
                  <details className="explain-row__pred">
                    <summary>Predicados</summary>
                    {node.row.accessPredicates && (
                      <p>
                        <span>Acesso:</span> <code>{node.row.accessPredicates}</code>
                      </p>
                    )}
                    {node.row.filterPredicates && (
                      <p>
                        <span>Filtro:</span> <code>{node.row.filterPredicates}</code>
                      </p>
                    )}
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}

      {text && (
        <section className="explain-text" aria-label="Plano em texto">
          <div className="explain-text__head">
            <h4>Plano em texto</h4>
            <button type="button" className="btn btn--ghost btn--compact" onClick={copy}>
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <pre className="explain-text__pre">{text}</pre>
        </section>
      )}
    </div>
  );
}
