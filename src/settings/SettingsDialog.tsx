/* Preferências — página Aparência.
   Shell com trilha de categorias. As paletas alternativas são adição do
   OctoBase.
   A prévia é aplicada ao documento pelo rascunho do hook; Cancelar reverte. */
import React, { useState } from 'react';
import { Modal } from '../connections/Modal';
import { FormatsPage } from './FormatsPage';
import { ShortcutsPage } from './ShortcutsPage';
import { PALETTES, type Palette, type PaletteId } from '../theme/palettes';
import type { Preferences, Theme, ThemeMode } from '../preferences/preferences';
import { validateDataFormats } from '../services/dataFormats';
import {
  IconCheck,
  IconKeyboard,
  IconMonitor,
  IconMoon,
  IconPalette,
  IconSearch,
  IconSettings,
  IconSun,
  IconTypeDate,
} from '../ui/icons';

type Props = {
  prefs: Preferences;
  saved: Preferences;
  /** Scheme efetivo (o sistema já resolvido). */
  scheme: Theme;
  /** Paleta efetiva do scheme. */
  palette: PaletteId;
  onChange: (next: Preferences) => void;
  onApply: () => void;
  onCancel: () => void;
  onOk: () => void;
};

const MODES: Array<{ id: ThemeMode; label: string; hint: string; icon: React.ReactNode }> = [
  { id: 'light', label: 'Claro', hint: 'Usa a paleta clara selecionada.', icon: <IconSun /> },
  { id: 'system', label: 'Sistema', hint: 'Segue o tema do sistema operacional.', icon: <IconMonitor /> },
  { id: 'dark', label: 'Escuro', hint: 'Usa a paleta escura selecionada.', icon: <IconMoon /> },
];

function previewStyle(palette: Palette): React.CSSProperties {
  return {
    '--pv-canvas': palette.preview.canvas,
    '--pv-veil': palette.preview.veil,
    '--pv-surface': palette.preview.surface,
    '--pv-text': palette.preview.text,
    '--pv-muted': palette.preview.muted,
    '--pv-accent': palette.preview.accent,
    '--pv-keyword': palette.preview.keyword,
    '--pv-string': palette.preview.string,
    '--pv-comment': palette.preview.comment,
  } as React.CSSProperties;
}

function PaletteCard({
  palette,
  selected,
  inUse,
  onSelect,
}: {
  palette: Palette;
  selected: boolean;
  inUse: boolean;
  onSelect: () => void;
}) {
  return (
    <label className="palette-card" data-on={selected || undefined}>
      <input
        className="palette-card__radio"
        type="radio"
        name={`palette-${palette.scheme}`}
        value={palette.id}
        checked={selected}
        onChange={onSelect}
      />
      <span className="palette-card__preview" aria-hidden="true" style={previewStyle(palette)}>
        <span className="pv__bar">
          <span className="pv__brand" />
          <span className="pv__pill" />
        </span>
        <span className="pv__body">
          <span className="pv__rail">
            <span className="pv__rail-dot" />
            <span className="pv__rail-dot" />
            <span className="pv__rail-dot" />
          </span>
          <span className="pv__code">
            <span className="pv__line">
              <span className="pv__token pv__token--kw" />
              <span className="pv__token pv__token--str" />
            </span>
            <span className="pv__line pv__line--active">
              <span className="pv__token pv__token--com" />
            </span>
            <span className="pv__line">
              <span className="pv__token pv__token--kw pv__token--short" />
              <span className="pv__token pv__token--id" />
            </span>
            <span className="pv__cursor" />
          </span>
        </span>
      </span>
      <span className="palette-card__meta">
        <span className="palette-card__name" title={`${palette.label} · ${palette.source}`}>
          {palette.label}
        </span>
        <span className="palette-card__accent">
          <span className="palette-card__swatch" style={{ background: palette.preview.accent }} />
          {palette.accentName}
        </span>
      </span>
      {selected && (
        <span className="palette-card__check" aria-hidden="true">
          <IconCheck size={11} />
        </span>
      )}
      {inUse && <span className="palette-card__use">em uso</span>}
    </label>
  );
}

export function SettingsDialog({
  prefs,
  saved,
  scheme,
  palette,
  onChange,
  onApply,
  onCancel,
  onOk,
}: Props) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<'appearance' | 'formats' | 'behavior' | 'keys'>('appearance');
  const dirty = JSON.stringify(prefs) !== JSON.stringify(saved);
  const formatErrors = validateDataFormats(prefs.dataFormats);
  const hasFormatErrors = Object.keys(formatErrors).length > 0;
  const mode = prefs.appearance.mode;
  const normalize = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR');
  const filter = normalize(query.trim());
  const matches = (palette: Palette) =>
    !filter || normalize(`${palette.label} ${palette.accentName} ${palette.source}`).includes(filter);

  const setMode = (next: ThemeMode) => {
    if (next === mode) return;
    onChange({ ...prefs, appearance: { ...prefs.appearance, mode: next } });
  };

  const setPalette = (nextScheme: Theme, id: PaletteId) => {
    const key = nextScheme === 'dark' ? 'darkPalette' : 'lightPalette';
    if (prefs.appearance[key] === id) return;
    onChange({ ...prefs, appearance: { ...prefs.appearance, [key]: id } });
  };

  return (
    <Modal
      title="Preferências"
      className="dialog--settings"
      onClose={onCancel}
      footer={
        <>
          <span className="settings__foot-hint">Prévia ao vivo · salvo neste computador</span>
          <div className="dialog__actions">
            <button type="button" className="btn btn--ghost" onClick={onCancel}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={onApply}
              disabled={!dirty || hasFormatErrors}
              title={hasFormatErrors ? 'Corrija as máscaras inválidas antes de aplicar.' : undefined}
            >
              Aplicar
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={onOk}
              disabled={hasFormatErrors}
              title={hasFormatErrors ? 'Corrija as máscaras inválidas antes de salvar.' : undefined}
            >
              OK
            </button>
          </div>
        </>
      }
    >
      <div className="settings">
        <nav className="settings__rail" aria-label="Categorias de preferências">
          <span className="settings__rail-label">Configurações</span>
          <button
            type="button"
            className={page === 'appearance' ? 'settings__nav is-active' : 'settings__nav'}
            aria-current={page === 'appearance' ? 'page' : undefined}
            onClick={() => setPage('appearance')}
          >
            <IconPalette />
            Aparência
          </button>
          <button
            type="button"
            className={page === 'formats' ? 'settings__nav is-active' : 'settings__nav'}
            aria-current={page === 'formats' ? 'page' : undefined}
            onClick={() => setPage('formats')}
          >
            <IconTypeDate size={16} />
            Formatos de dados
          </button>
          <button
            type="button"
            className={page === 'behavior' ? 'settings__nav is-active' : 'settings__nav'}
            aria-current={page === 'behavior' ? 'page' : undefined}
            onClick={() => setPage('behavior')}
          >
            <IconSettings size={16} />
            Comportamento
          </button>
          <button
            type="button"
            className={page === 'keys' ? 'settings__nav is-active' : 'settings__nav'}
            aria-current={page === 'keys' ? 'page' : undefined}
            onClick={() => setPage('keys')}
          >
            <IconKeyboard size={16} />
            Atalhos
          </button>
          <p className="settings__rail-note">
            Editor, Fontes e Conexões entram nas próximas páginas.
          </p>
        </nav>

        <div className="settings__main">
          {page === 'appearance' && (
            <>
          <header className="settings__intro">
            <h2 className="settings__title">Aparência</h2>
            <p className="settings__lede">
              Escolha como o OctoBase se apresenta. O modo define a claridade; a paleta pinta
              o chrome e a sintaxe do editor.
            </p>
            <label className="settings__search">
              <IconSearch />
              <input
                type="search"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Filtrar temas…"
                aria-label="Filtrar temas"
              />
            </label>
          </header>

          <section className="settings__section" aria-labelledby="settings-mode">
            <div className="settings__section-head">
              <h3 className="settings__h3" id="settings-mode">
                Tema do aplicativo
              </h3>
              <p className="settings__desc">
                Em Sistema, o OctoBase acompanha o tema do SO e reage quando ele muda.
              </p>
            </div>
            <div className="tabs settings__modes" role="group" aria-label="Tema do aplicativo">
              {MODES.map(option => (
                <button
                  key={option.id}
                  type="button"
                  className="tab"
                  data-on={mode === option.id || undefined}
                  aria-pressed={mode === option.id}
                  title={option.hint}
                  onClick={() => setMode(option.id)}
                >
                  <span className="settings__mode-icon">{option.icon}</span>
                  {option.label}
                </button>
              ))}
            </div>
            {mode === 'system' && (
              <p className="settings__note">
                Sistema em modo <strong>{scheme === 'dark' ? 'escuro' : 'claro'}</strong> agora.
              </p>
            )}
          </section>

          {(['dark', 'light'] as const).map(sectionScheme => {
            const options = PALETTES[sectionScheme].filter(matches);
            return (
              <section
                className="settings__section"
                key={sectionScheme}
                aria-labelledby={`settings-${sectionScheme}`}
              >
                <div className="settings__section-head">
                  <h3 className="settings__h3" id={`settings-${sectionScheme}`}>
                    Temas {sectionScheme === 'dark' ? 'escuros' : 'claros'}
                    <span className="settings__count" aria-live="polite">
                      {options.length}
                    </span>
                    {scheme === sectionScheme && <span className="settings__live">em uso</span>}
                  </h3>
                  <p className="settings__desc">
                    {sectionScheme === 'dark'
                      ? 'Aplicado quando o tema do aplicativo é escuro.'
                      : 'Aplicado quando o tema do aplicativo é claro.'}
                  </p>
                </div>
                {options.length ? (
                  <div
                    className="palette-grid"
                    role="radiogroup"
                    aria-label={sectionScheme === 'dark' ? 'Tema escuro' : 'Tema claro'}
                  >
                    {options.map(option => (
                      <PaletteCard
                        key={option.id}
                        palette={option}
                        selected={prefs.appearance[sectionScheme === 'dark' ? 'darkPalette' : 'lightPalette'] === option.id}
                        inUse={scheme === sectionScheme && palette === option.id}
                        onSelect={() => setPalette(sectionScheme, option.id)}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="settings__empty">Nenhum tema corresponde a “{query}”.</p>
                )}
              </section>
            );
          })}
            </>
          )}
          {page === 'formats' && (
            <FormatsPage
              formats={prefs.dataFormats}
              onChange={dataFormats => onChange({ ...prefs, dataFormats })}
            />
          )}
          {page === 'behavior' && (
            <>
              <header className="settings__intro">
                <h2 className="settings__title">Comportamento</h2>
                <p className="settings__lede">
                  Confirmações e o comportamento padrão do debugger. As mudanças passam a valer
                  ao salvar as preferências.
                </p>
              </header>
              <section className="settings__section">
                <div className="settings__section-head">
                  <h3 className="settings__h3">Transações</h3>
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={prefs.behavior.confirmCommitRollback}
                    onChange={event =>
                      onChange({
                        ...prefs,
                        behavior: {
                          ...prefs.behavior,
                          confirmCommitRollback: event.target.checked,
                        },
                      })
                    }
                  />
                  Confirmar COMMIT e ROLLBACK
                </label>
                <p className="settings__lede">
                  Pede confirmação antes de persistir ou desfazer alterações da aba ativa.
                </p>
              </section>
              <section className="settings__section">
                <div className="settings__section-head">
                  <h3 className="settings__h3">Debugger</h3>
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={prefs.behavior.debugSkipExternal}
                    onChange={event =>
                      onChange({
                        ...prefs,
                        behavior: {
                          ...prefs.behavior,
                          debugSkipExternal: event.target.checked,
                        },
                      })
                    }
                  />
                  Ignorar código externo
                </label>
                <p className="settings__lede">
                  Atravessa stops em units fora do schema alvo. Desligue para entrar no código externo.
                </p>
              </section>
            </>
          )}
          {page === 'keys' && (
            <ShortcutsPage
              keymap={prefs.keymap}
              onChange={keymap => onChange({ ...prefs, keymap })}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
