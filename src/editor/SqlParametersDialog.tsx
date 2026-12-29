/* Diálogo de parâmetros do SQL Window (motor único de §1.5): `&nome` é
   substituição textual citada/escapada; `:nome` é bind enviado ao driver.
   Os valores ficam em memória por aba (sem credenciais/senha). */
import { useState } from 'react';
import { Modal } from '../connections/Modal';
import { IconPlay } from '../ui/icons';
import type { SqlParameter } from '../services/sqlParameters';

type Props = {
  parameters: SqlParameter[];
  initial: Record<string, string>;
  intent?: 'explain';
  onSubmit: (values: Record<string, string>) => void;
  onClose: () => void;
};

export function SqlParametersDialog({ parameters, initial, intent, onSubmit, onClose }: Props) {
  const isExplain = intent === 'explain';
  const [values, setValues] = useState<Record<string, string>>(() => {
    const next: Record<string, string> = {};
    for (const parameter of parameters) next[parameter.name] = initial[parameter.name] ?? '';
    return next;
  });
  const submit = () => onSubmit(values);
  return (
    <Modal
      title={isExplain ? 'Parâmetros do plano' : 'Parâmetros da execução'}
      className="dialog--sql-params"
      describedBy="sql-params-desc"
      onClose={onClose}
      footer={
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn--primary" onClick={submit}>
            <IconPlay />
            {isExplain ? 'Explicar plano' : 'Executar'}
          </button>
        </div>
      }
    >
      <p className="dialog__text" id="sql-params-desc">
        {isExplain ? (
          <>
            Preencha os parâmetros detectados no SQL. Para <strong>EXPLAIN PLAN</strong>,{' '}
            <code>&amp;nome</code> e <code>:nome</code> são substituídos como literais citados e
            escapados (o plano não aceita binds no statement explicado).
          </>
        ) : (
          <>
            Preencha os parâmetros detectados no SQL. Texto de <code>&amp;nome</code> é citado e
            escapado; <code>:nome</code> viaja como bind (nunca interpolado).
          </>
        )}
      </p>
      {parameters.map((parameter, index) => (
        <div className="field" key={`${parameter.kind}-${parameter.name}`}>
          <div className="field__head">
            <label className="field__label" htmlFor={`sql-param-${parameter.kind}-${parameter.name}`}>
              {parameter.kind === 'substitution' ? '&' : ':'}
              {parameter.name}
            </label>
            <span className="field__hint">
              {parameter.kind === 'substitution' ? 'substituição textual' : 'bind'}
            </span>
          </div>
          <input
            id={`sql-param-${parameter.kind}-${parameter.name}`}
            className="input input--mono"
            autoFocus={index === 0}
            value={values[parameter.name] ?? ''}
            onChange={event =>
              setValues(current => ({ ...current, [parameter.name]: event.target.value }))
            }
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submit();
              }
            }}
          />
        </div>
      ))}
    </Modal>
  );
}
