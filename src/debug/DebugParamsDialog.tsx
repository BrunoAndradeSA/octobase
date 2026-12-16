/* Diálogo de parâmetros do debug (PRD-004, FR-3/FR-4).
 
   A validação e a conversão ficam em `paramValues.ts` (puro/testável); este
   componente só monta os campos, mostra erros inline e devolve `DebugStartValue[]`
   para o `debug:start`. Nenhum valor é interpolado em SQL aqui.
 
   Para PACKAGE o diálogo também escolhe o subprograma/overload (extensão local
   P10; o docs/GUIDELINES.md não descreve a entrada de package): a lista vem da
   sidebar/`debug:params` e a troca recarrega assinatura e parâmetros. */

import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../connections/Modal';
import { debugSubprogramOptionLabel } from './programDebug';
import {
  createParamFields,
  validateParamFields,
  baseParamType,
  type DebugParameterDescriptor,
  type DebugStartValue,
  type ParamFieldState,
} from './paramValues';

export type DebugParamsDialogProps = {
  owner: string;
  name: string;
  type: string;
  subprogram: string | null;
  /** Subprogramas do package para o seletor do próprio diálogo (P10). */
  subprograms?: {
    name: string;
    overload: string | null;
    parameters?: { name: string; mode: string; dataType: string }[];
  }[];
  /** Falso quando a entrada já foi inferida (breakpoint/seleção/cursor). */
  showSubprogramPicker?: boolean;
  parameters: DebugParameterDescriptor[];
  overloads: { subprogramId: number | null; overload: string | null }[];
  selectedOverload: string | null;
  returnType?: string;
  busy?: boolean;
  error?: string | null;
  onSelectSubprogram: (name: string, overload: string | null) => void;
  onSelectOverload: (overload: string | null) => void;
  onStart: (values: DebugStartValue[]) => void;
  onClose: () => void;
};

const EMPTY_SUBPROGRAMS: NonNullable<DebugParamsDialogProps['subprograms']> = [];

function modeLabel(mode: string): string {
  return mode === 'IN OUT' ? 'IN·OUT' : mode;
}

function isBooleanType(dataType: string): boolean {
  return baseParamType(dataType) === 'BOOLEAN';
}

function isBinaryType(dataType: string): boolean {
  const base = baseParamType(dataType);
  return base === 'RAW' || base === 'BLOB' || base === 'LONG RAW';
}

function hintFor(dataType: string): string | null {
  const base = baseParamType(dataType);
  if (base === 'DATE') return 'YYYY-MM-DD[ HH24:MI:SS] ou SYSDATE';
  if (base.startsWith('TIMESTAMP')) return 'YYYY-MM-DD HH24:MI:SS[.FF] [TZ]';
  if (base.startsWith('INTERVAL')) return 'formato INTERVAL do Oracle';
  if (base === 'ROWID' || base === 'UROWID') return 'ROWID em texto';
  if (isBinaryType(dataType)) return "hex X'..' / 0x.. (dígitos pares)";
  if (base === 'BOOLEAN') return 'TRUE / FALSE / NULL';
  return null;
}

export function DebugParamsDialog({
  owner,
  name,
  type,
  subprogram,
  subprograms,
  showSubprogramPicker = false,
  parameters,
  overloads,
  selectedOverload,
  returnType,
  busy = false,
  error,
  onSelectSubprogram,
  onSelectOverload,
  onStart,
  onClose,
}: DebugParamsDialogProps) {
  const [fields, setFields] = useState<ParamFieldState[]>(() =>
    createParamFields(parameters),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showAllErrors, setShowAllErrors] = useState(false);

  useEffect(() => {
    setFields(createParamFields(parameters));
    setErrors({});
    setShowAllErrors(false);
  }, [parameters]);

  const unsupported = useMemo(
    () => fields.filter(field => !field.supported).length,
    [fields],
  );
  const returnUnsupported = Boolean(
    returnType && /RECORD|REF\s*CURSOR|%ROWTYPE|TABLE OF|VARRAY/i.test(returnType),
  );

  const updateField = (index: number, patch: Partial<ParamFieldState>) => {
    setFields(current =>
      current.map((field, i) => (i === index ? { ...field, ...patch } : field)),
    );
    setErrors(current => {
      const key = fields[index]?.name;
      if (!key || !current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const submit = () => {
    const result = validateParamFields(fields);
    setShowAllErrors(true);
    setErrors(result.errors);
    if (!result.ok) return;
    onStart(result.values);
  };

  const isPackage = type === 'PACKAGE';
  const needsSubprogram = isPackage && !subprogram;
  /* Fallback estável: `?? []` criava array novo a cada render e invalidava o
     useMemo abaixo sempre que o diálogo abria sem lista de subprogramas. */
  const subprogramOptions = subprograms ?? EMPTY_SUBPROGRAMS;
  /* ALL_PROCEDURES e ALL_ARGUMENTS podem divergir no OVERLOAD; se a chave
     exata não existir, mostra o item de mesmo nome em vez de um select vazio. */
  const selectedSubprogramKey = useMemo(() => {
    const name = String(subprogram ?? '').trim();
    if (!name) return '';
    const same = (a: string | null | undefined, b: string | null | undefined) =>
      String(a ?? '').toUpperCase() === String(b ?? '').toUpperCase();
    const exact = subprogramOptions.find(
      item =>
        same(item.name, name) &&
        String(item.overload ?? '') === String(selectedOverload ?? ''),
    );
    const chosen = exact ?? subprogramOptions.find(item => same(item.name, name));
    return chosen
      ? `${chosen.name}::${chosen.overload ?? ''}`
      : `${name}::${selectedOverload ?? ''}`;
  }, [subprogram, selectedOverload, subprogramOptions]);

  const title = `Debug ${owner}.${name}${subprogram ? `.${subprogram}` : ''} (${type})`;

  return (
    <Modal
      title={title}
      className="dialog--debug-params"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={submit}
            disabled={
              busy ||
              Boolean(error) ||
              needsSubprogram ||
              unsupported > 0 ||
              returnUnsupported
            }
          >
            Iniciar debug
          </button>
        </div>
      }
    >
      {busy && <span className="busyline" />}
      <p className="dialog__lede">
        O debug executa o código <strong>compilado no banco</strong> (compilado agora se
        necessário).
      </p>

      {isPackage &&
        subprogramOptions.length > 0 &&
        (showSubprogramPicker || needsSubprogram) && (
        <label className="field">
          <span className="field__label">Subprograma</span>
          <select
            className="input input--mono"
            value={selectedSubprogramKey}
            disabled={busy}
            onChange={event => {
              const chosen = subprogramOptions.find(
                item => `${item.name}::${item.overload ?? ''}` === event.target.value,
              );
              if (chosen) onSelectSubprogram(chosen.name, chosen.overload);
            }}
          >
            <option value="">Selecione…</option>
            {subprogramOptions.map(item => (
              <option
                key={`${item.name}::${item.overload ?? ''}`}
                value={`${item.name}::${item.overload ?? ''}`}
              >
                {debugSubprogramOptionLabel(item)}
              </option>
            ))}
          </select>
          {needsSubprogram && (
            <span className="field__hint">
              Escolha o subprograma do package que será depurado.
            </span>
          )}
        </label>
      )}

      {overloads.length > 1 && subprogram && (
        <label className="field">
          <span className="field__label">Overload</span>
          <select
            className="input input--mono"
            value={selectedOverload ?? ''}
            disabled={busy}
            onChange={event => onSelectOverload(event.target.value || null)}
          >
            {overloads.map(item => (
              <option key={item.overload ?? ''} value={item.overload ?? ''}>
                {item.overload ? `overload ${item.overload}` : 'sem overload'}
              </option>
            ))}
          </select>
        </label>
      )}

      {error && (
        <div className="notice notice--danger" role="alert">
          <span>{error}</span>
        </div>
      )}

      {returnType && (
        <div className="debug-param-return">
          <span className="field__label">Retorno</span>
          <code>{returnType}</code>
          <span className="field__hint">valor exibido ao fim da execução</span>
        </div>
      )}

      {needsSubprogram ? (
        <p className="field__hint">Selecione um subprograma para ver os parâmetros.</p>
      ) : !parameters.length ? (
        <p className="field__hint">Este subprograma não tem parâmetros.</p>
      ) : (
        <div className="debug-params" role="group" aria-label="Parâmetros do debug">
          {fields.map((field, index) => {
            const fieldError = showAllErrors ? errors[field.name] : undefined;
            const boolean = isBooleanType(field.dataType);
            const binary = isBinaryType(field.dataType);
            const nullDisabled = field.mode === 'IN';
            return (
              <div
                className={`debug-param${field.supported ? '' : ' is-unsupported'}`}
                key={field.name}
              >
                <div className="debug-param__head">
                  <span className="debug-param__name">{field.name}</span>
                  <span className="debug-param__type">{field.dataType}</span>
                  <span className={`chip chip--param chip--param-${field.mode.replace(/\s+/g, '-')}`}>
                    {modeLabel(field.mode)}
                  </span>
                </div>
                <div className="debug-param__value">
                  {boolean ? (
                    <select
                      className="input input--mono"
                      value={field.value || 'NULL'}
                      disabled={busy || !field.supported || field.isNull}
                      onChange={event => updateField(index, { value: event.target.value })}
                      aria-label={`Valor de ${field.name}`}
                    >
                      <option value="TRUE">Verdadeiro</option>
                      <option value="FALSE">Falso</option>
                      <option value="NULL">Nulo</option>
                    </select>
                  ) : (
                    <input
                      className="input input--mono"
                      value={field.value}
                      disabled={busy || !field.supported || field.isNull}
                      placeholder={binary ? "X'0AFF' ou 0x0AFF" : 'valor inicial'}
                      onChange={event => updateField(index, { value: event.target.value })}
                      aria-label={`Valor de ${field.name}`}
                    />
                  )}
                  <label
                    className="check check--inline"
                    title={
                      nullDisabled
                        ? 'IN sem valor é erro no Oracle; use o valor NULL explícito no campo'
                        : 'Sem valor inicial: BIND_OUT'
                    }
                  >
                    <input
                      type="checkbox"
                      checked={field.isNull}
                      disabled={busy || !field.supported || nullDisabled}
                      onChange={event => updateField(index, { isNull: event.target.checked })}
                    />
                    NULL
                  </label>
                </div>
                {!field.supported && (
                  <span className="debug-param__reason">
                    {field.unsupportedReason || 'tipo não suportado no v1'}
                  </span>
                )}
                {field.supported && hintFor(field.dataType) && (
                  <span className="field__hint">{hintFor(field.dataType)}</span>
                )}
                {fieldError && <span className="debug-param__error">{fieldError}</span>}
              </div>
            );
          })}
        </div>
      )}

      {(unsupported > 0 || returnUnsupported) && (
        <div className="notice notice--warn" role="status">
          <span>
            {unsupported > 0
              ? `${unsupported} parâmetro(s) com tipo fora do v1`
              : `retorno ${returnType} fora do v1`}{' '}
            — o Start fica bloqueado até ajustar a assinatura.
          </span>
        </div>
      )}
    </Modal>
  );
}
