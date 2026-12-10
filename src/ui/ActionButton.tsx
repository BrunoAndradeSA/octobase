import React from 'react';

export type ActionTone =
  | 'default'
  | 'accent'
  | 'debug'
  | 'ok'
  | 'warn'
  | 'danger';

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: React.ReactNode;
  /** Atalho visível e anunciado por `aria-keyshortcuts` (ex.: `F9`). */
  shortcut?: string | null;
  /** Rótulo textual; obrigatório no modo `iconOnly` para o hover/aria-label. */
  label?: string;
  /** Só o ícone (30×30); o rótulo aparece no `title`/`aria-label` do hover. */
  iconOnly?: boolean;
  /** Contador curto sobre o ícone (ex.: OER breakpoints ativos). */
  badge?: React.ReactNode;
  /** Tom semântico; `debug` é o âmbar de identidade do modo debug. */
  tone?: ActionTone;
};

/** Botão de ação denso e consistente (Editar/Debug e controles de debug):
    30px, ícone + rótulo + atalho — ou só o ícone no modo `iconOnly`, com o
    rótulo no hover. O tom comunica a função sem criar uma segunda paleta —
    accent=editar/entrar, debug=âmbar, ok=continuar, danger=parar e
    warn=toggles de exceção. */
export function ActionButton({
  icon,
  shortcut,
  label,
  iconOnly = false,
  badge,
  tone = 'default',
  className = '',
  children,
  title,
  ...rest
}: Props) {
  const classes = [
    'btn',
    'btn--action',
    iconOnly ? 'btn--icon-only' : '',
    tone === 'default' ? '' : `btn--${tone}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const hoverLabel = label
    ? `${label}${shortcut ? ` (${shortcut})` : ''}`
    : undefined;
  const accessibleLabel = rest['aria-label'] ?? hoverLabel;
  return (
    <button
      type="button"
      className={classes}
      aria-label={accessibleLabel}
      aria-keyshortcuts={shortcut || undefined}
      title={title ?? hoverLabel}
      {...rest}
    >
      {icon ? (
        <span className="btn__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {iconOnly ? (
        badge != null ? <span className="btn__badge">{badge}</span> : null
      ) : (
        <>
          <span className="btn__label">{children ?? label}</span>
          {shortcut ? <kbd className="kbd">{shortcut}</kbd> : null}
        </>
      )}
    </button>
  );
}
