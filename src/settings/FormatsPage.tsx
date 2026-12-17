/* Página Formatos de dados — máscaras de exibição por tipo Oracle.
   docs/GUIDELINES.md/: a preferência vale só para o grid/exportação; o valor
   nativo e o SQL não são tocados. */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from '../connections/ConfirmDialog';
import {
  DATA_LOCALES,
  DEFAULT_DATA_FORMATS,
  DEFAULT_DATA_LOCALE,
  dataFormatsForLocale,
  dataLocaleById,
  formatDateMask,
  formatNumberMask,
  isLocalePreset,
  validateDataFormat,
  type DataFormatKind,
  type DataFormats,
  type DateFormatKind,
} from '../services/dataFormats';
import { Combobox, type ComboOption } from '../ui/Combobox';

type Props = {
  formats: DataFormats;
  onChange: (next: DataFormats) => void;
};

const SAMPLE_DATE = new Date(2026, 10, 15, 19, 37, 5, 123);
const SAMPLE_NUMBER = 1234567.89;

type DateRow = {
  key: DateFormatKind;
  label: string;
  hint: string;
};

const DATE_ROWS: DateRow[] = [
  { key: 'date', label: 'DATE', hint: 'Data e hora das colunas DATE.' },
  { key: 'timestamp', label: 'TIMESTAMP', hint: 'Data e hora com fração de segundo.' },
  {
    key: 'timestampTz',
    label: 'TIMESTAMP WITH TIME ZONE',
    hint: 'Inclui o fuso horário (TZR).',
  },
  {
    key: 'timestampLtz',
    label: 'TIMESTAMP WITH LOCAL TIME ZONE',
    hint: 'Valor já convertido para o fuso local.',
  },
];

const LOCALE_OPTIONS: ComboOption[] = DATA_LOCALES.map(locale => ({
  value: locale.id,
  label: locale.label,
}));

function previewFor(kind: DataFormatKind, mask: string, locale: string): string {
  if (validateDataFormat(kind, mask)) return '—';
  if (kind === 'number') {
    return formatNumberMask(SAMPLE_NUMBER, mask, locale) ?? String(SAMPLE_NUMBER);
  }
  return formatDateMask(SAMPLE_DATE, mask, locale) || '—';
}

function FormatRow({
  id,
  label,
  hint,
  value,
  error,
  preview,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  error: string | null;
  preview: string;
  onChange: (value: string) => void;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="format-row" data-invalid={error ? 'true' : undefined}>
      <div className="format-row__head">
        <label className="format-row__type" htmlFor={id}>
          {label}
        </label>
        <span className="format-row__desc" id={hintId}>
          {hint}
        </span>
      </div>
      <input
        id={id}
        className="input input--mono format-row__input"
        value={value}
        onChange={event => onChange(event.target.value)}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
      />
      <code className="format-row__preview" title={preview}>
        {preview}
      </code>
      {error && (
        <span className="format-row__error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function FormatsPage({ formats, onChange }: Props) {
  const [pending, setPending] = useState<
    { kind: 'locale'; id: string } | { kind: 'restore' } | null
  >(null);
  const errorOf = (kind: DataFormatKind) => validateDataFormat(kind, formats[kind]);
  const setMask = (kind: DataFormatKind, mask: string) =>
    onChange({ ...formats, [kind]: mask });
  const custom = !isLocalePreset(formats);
  const baseLocale = dataLocaleById(formats.locale) ?? dataLocaleById(DEFAULT_DATA_LOCALE);
  const localeNote = baseLocale
    ? `Personalizado — nomes e separadores usam ${baseLocale.label}.`
    : 'Personalizado.';
  const applyLocale = (id: string) => {
    if (!id) return;
    const next = dataFormatsForLocale(id);
    if (!next) return;
    if (custom) {
      setPending({ kind: 'locale', id });
      return;
    }
    onChange(next);
  };
  const restoreDefaults = () => {
    if (custom) {
      setPending({ kind: 'restore' });
      return;
    }
    onChange({ ...DEFAULT_DATA_FORMATS });
  };
  const confirmPending = () => {
    if (!pending) return;
    if (pending.kind === 'locale') {
      const next = dataFormatsForLocale(pending.id);
      if (next) onChange(next);
    } else {
      onChange({ ...DEFAULT_DATA_FORMATS });
    }
    setPending(null);
  };

  return (
    <div className="formats">
      <header className="settings__intro">
        <h2 className="settings__title">Formatos de dados</h2>
        <p className="settings__lede">
          Defina como DATE, TIMESTAMP e NUMBER aparecem no grid e na exportação. O valor
          nativo continua intacto para ordenação, SQL e futuras edições.
        </p>
      </header>

      <section className="settings__section" aria-labelledby="formats-locale">
        <div className="settings__section-head">
          <h3 className="settings__h3" id="formats-locale">
            Localidade
          </h3>
          <p className="settings__desc" id="formats-locale-desc">
            Ao escolher uma localidade, as máscaras abaixo usam os padrões dela e continuam
            editáveis.
          </p>
        </div>
        <div className="formats__locale">
          <Combobox
            id="format-locale"
            label="Localidade"
            hideLabel
            selectOnly
            mono
            value={custom ? '' : formats.locale}
            displayValue={custom ? 'Personalizado' : undefined}
            options={LOCALE_OPTIONS}
            ariaDescribedBy={
              custom ? 'formats-locale-desc formats-locale-note' : 'formats-locale-desc'
            }
            onChange={applyLocale}
          />
          {custom && (
            <p className="formats__locale-note" id="formats-locale-note">
              {localeNote}
            </p>
          )}
        </div>
      </section>

      <section className="settings__section" aria-labelledby="formats-date">
        <div className="settings__section-head">
          <h3 className="settings__h3" id="formats-date">
            Data e hora
          </h3>
          <p className="settings__desc">
            Use os elementos do Oracle; texto literal alfabético precisa de aspas duplas. Nomes
            de mês/dia e X seguem a localidade selecionada.
          </p>
        </div>
        <div className="formats__list">
          {DATE_ROWS.map(row => (
            <FormatRow
              key={row.key}
              id={`format-${row.key}`}
              label={row.label}
              hint={row.hint}
              value={formats[row.key]}
              error={errorOf(row.key)}
              preview={previewFor(row.key, formats[row.key], formats.locale)}
              onChange={mask => setMask(row.key, mask)}
            />
          ))}
        </div>
      </section>

      <section className="settings__section" aria-labelledby="formats-number">
        <div className="settings__section-head">
          <h3 className="settings__h3" id="formats-number">
            Números
          </h3>
          <p className="settings__desc">
            TM9 mantém o valor nativo; máscaras customizadas usam os separadores da localidade
            selecionada.
          </p>
        </div>
        <div className="formats__list">
          <FormatRow
            id="format-number"
            label="NUMBER"
            hint="Opcional. Vazio e TM9 exibem o valor nativo."
            value={formats.number}
            error={errorOf('number')}
            preview={previewFor('number', formats.number, formats.locale)}
            onChange={mask => setMask('number', mask)}
          />
        </div>
      </section>

      <p className="formats__help">
        <strong>Data/hora:</strong>{' '}
        <code>YYYY YY RR RRRR MM MON MONTH DD DDD DY DAY HH HH12 HH24 MI SS FF FF1…FF9 X
        AM PM A.M. P.M. AM/PM TZH TZM TZR TZD FM</code>
      </p>
      <p className="formats__help">
        <strong>Número:</strong> <code>9 0 G D FM S</code> (ou <code>,</code>/<code>.</code> como
        grupo/decimal) — usam os separadores da localidade selecionada. Valor que não cabe na
        máscara volta ao texto nativo.
      </p>

      <div className="formats__actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={restoreDefaults}
        >
          Restaurar padrões do Oracle
        </button>
      </div>
      {pending &&
        createPortal(
          <ConfirmDialog
            tone="warn"
            title={
              pending.kind === 'locale'
                ? 'Substituir máscaras personalizadas?'
                : 'Restaurar padrões do Oracle?'
            }
            body={
              pending.kind === 'locale'
                ? 'As máscaras personalizadas atuais serão substituídas pelos padrões da localidade escolhida.'
                : 'As máscaras personalizadas atuais serão substituídas pelos padrões do Oracle.'
            }
            confirmLabel={pending.kind === 'locale' ? 'Aplicar localidade' : 'Restaurar padrões'}
            busy={false}
            onConfirm={confirmPending}
            onClose={() => setPending(null)}
          />,
          document.body,
        )}
    </div>
  );
}
