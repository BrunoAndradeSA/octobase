/* Combobox do OctoBase: input de texto livre + lista de opções para seleção.
   - O texto continua sendo o valor (aceita padrões do Oracle: "%", "PACKAGE%").
   - A lista vai em portal no body: dentro do painel, o backdrop-filter vira
     containing block do position: fixed e o overflow cortaria o menu (DESIGN.md §6).
   - Teclado: ↑/↓ navegam, Enter seleciona (ou dispara onSubmit), Esc fecha.
   - Acessibilidade: role="combobox" + listbox com aria-activedescendant. */
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconChevronDown, IconX } from './icons';

export type ComboOption = {
  /** Valor aplicado ao selecionar (também é o texto exibido por padrão). */
  value: string;
  /** Rótulo exibido; default = value. */
  label?: string;
  /** Metadado mono à direita (contagens, dicas). */
  meta?: string;
  /** Cabeçalho de grupo — renderizado quando muda em relação à opção anterior. */
  group?: string;
  icon?: React.ReactNode;
  /** Cor do ícone (var(--conn-*)); nunca é o único indicador. */
  color?: string;
  title?: string;
};

type Props = {
  label: string;
  value: string;
  options: ComboOption[];
  onChange: (value: string) => void;
  /** Seleção explícita na lista (≠ digitar) — ex.: aplicar o filtro sem debounce. */
  onSelect?: (value: string) => void;
  /** Enter sem opção destacada (lista fechada) — ex.: listar objetos. */
  onSubmit?: () => void;
  /** Chamado quando a lista abre — carrega opções sob demanda. */
  onOpen?: () => void;
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
  loading?: boolean;
  emptyText?: string;
  /** Ícone semântico à esquerda do valor (ex.: tipo selecionado). */
  leadingIcon?: React.ReactNode;
  /** Cor do ícone à esquerda (var(--conn-*)). */
  leadingColor?: string;
  /** Texto auxiliar no cabeçalho do campo (ex.: "tabela", "todos os tipos"). */
  hint?: string;
  /** Quando definido, mostra o botão de limpar (X). */
  onClear?: () => void;
  clearLabel?: string;
};

const LIST_W_MIN = 232;
const LIST_H_ESTIMATE = 244;

export function Combobox({
  label,
  value,
  options,
  onChange,
  onSelect,
  onSubmit,
  onOpen,
  placeholder,
  mono,
  disabled,
  loading,
  emptyText,
  leadingIcon,
  leadingColor,
  hint,
  onClear,
  clearLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const uid = useId();
  const listId = `${uid}-list`;
  const optId = (i: number) => `${uid}-opt-${i}`;

  // Valores vindos de fora (ex.: seleção anterior, sessão nova) refletem no texto.
  useEffect(() => setText(value), [value]);

  // Ao fechar, limpa destaque e posição.
  useEffect(() => {
    if (!open) {
      setActive(-1);
      setPos(null);
    }
  }, [open]);

  const q = text.trim().toLowerCase();
  const filtering = q.length > 0 && q !== value.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!filtering) return options;
    return options.filter(o =>
      [o.value, o.label, o.meta, o.group].some(v => String(v ?? '').toLowerCase().includes(q)),
    );
  }, [options, filtering, q]);

  // Cada mudança de texto (ou abertura) recomeça o destaque do teclado.
  useEffect(() => setActive(-1), [text, open]);

  /* --------------------------- Posicionamento ---------------------------- */

  const place = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    const r = input.getBoundingClientRect();
    const h = listRef.current?.offsetHeight ?? LIST_H_ESTIMATE;
    const width = Math.max(r.width, LIST_W_MIN);
    const up = r.bottom + h + 10 > window.innerHeight && r.top - h - 10 > 0;
    const top = up ? r.top - h - 6 : r.bottom + 6;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos(prev =>
      prev && prev.left === left && prev.top === top && prev.width === width && prev.up === up
        ? prev
        : { left, top, width, up },
    );
  }, []);

  // Reprojeta a cada commit com a lista aberta: depois que o portal monta, a altura
  // real substitui a estimativa (o guard de igualdade em place() evita re-render).
  useLayoutEffect(() => {
    if (open) place();
  });

  useLayoutEffect(() => {
    if (!open) return;
    const onMove = () => place();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  /* ------------------------- Fechar ao clicar fora ----------------------- */

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  /* ------------------------------ Seleção -------------------------------- */

  function pick(opt: ComboOption) {
    setText(opt.value);
    onChange(opt.value);
    onSelect?.(opt.value);
    setOpen(false);
    inputRef.current?.focus();
  }

  function openList() {
    if (disabled) return;
    setOpen(true);
    onOpen?.();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        openList();
        return;
      }
      setActive(i => (filtered.length ? (i + 1) % filtered.length : -1));
    } else if (e.key === 'ArrowUp') {
      if (!open) return;
      e.preventDefault();
      setActive(i => (filtered.length ? (i <= 0 ? filtered.length - 1 : i - 1) : -1));
    } else if (e.key === 'Enter') {
      if (open && active >= 0 && filtered[active]) {
        e.preventDefault();
        pick(filtered[active]);
      } else {
        setOpen(false);
        onSubmit?.();
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  }

  const list =
    open && pos
      ? createPortal(
          <div
            className="combo__list"
            ref={listRef}
            role="listbox"
            id={listId}
            aria-label={label}
            style={{ left: pos.left, top: pos.top, width: pos.width }}
          >
            {loading && !filtered.length ? (
              <p className="combo__note">carregando…</p>
            ) : filtered.length ? (
              filtered.map((o, i) => (
                <React.Fragment key={`${o.value}-${i}`}>
                  {o.group && o.group !== filtered[i - 1]?.group && (
                    <p className="combo__group" role="presentation">
                      {o.group}
                    </p>
                  )}
                  <div
                    className={`combo__opt${i === active ? ' is-active' : ''}`}
                    id={optId(i)}
                    role="option"
                    aria-selected={o.value === value}
                    title={o.title ?? o.label ?? o.value}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={e => {
                      e.preventDefault();
                      pick(o);
                    }}
                  >
                    {o.icon && (
                      <span
                        className="combo__opt-icon"
                        style={o.color ? ({ '--type-color': o.color } as React.CSSProperties) : undefined}
                        aria-hidden="true"
                      >
                        {o.icon}
                      </span>
                    )}
                    <span className="combo__opt-label">{o.label ?? o.value}</span>
                    {(o.meta || o.value === value) && (
                      <span className="combo__opt-tail">
                        {o.value === value && (
                          <span className="combo__opt-check" aria-hidden="true">
                            <IconCheck size={11} />
                          </span>
                        )}
                        {o.meta && <span className="combo__opt-meta">{o.meta}</span>}
                      </span>
                    )}
                  </div>
                </React.Fragment>
              ))
            ) : (
              <p className="combo__note">{emptyText ?? 'sem opções'}</p>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="field">
      <div className="field__head">
        <span className="field__label" id={`${uid}-label`}>
          {label}
        </span>
        {hint && (
          <span className="field__hint" id={`${uid}-hint`} title={hint}>
            {hint}
          </span>
        )}
      </div>
      <div
        className={`combo${leadingIcon ? ' combo--leading' : ''}${onClear ? ' combo--clear' : ''}${
          open ? ' combo--open' : ''
        }`}
        ref={wrapRef}
      >
        {leadingIcon && (
          <span
            className="combo__leading"
            style={leadingColor ? ({ '--type-color': leadingColor } as React.CSSProperties) : undefined}
            aria-hidden="true"
          >
            {leadingIcon}
          </span>
        )}
        <input
          ref={inputRef}
          className={`input input--combo${mono ? ' input--mono' : ''}`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-labelledby={`${uid}-label`}
          aria-describedby={hint ? `${uid}-hint` : undefined}
          aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={text}
          placeholder={placeholder}
          onChange={e => {
            setText(e.target.value);
            onChange(e.target.value);
            if (!open) openList();
          }}
          onFocus={() => setActive(-1)}
          onClick={() => {
            if (!open) openList();
          }}
          onKeyDown={onKeyDown}
        />
        {onClear && (
          <button
            type="button"
            className="combo__clear"
            aria-label={clearLabel ?? 'Limpar filtro'}
            title={clearLabel ?? 'Limpar filtro'}
            disabled={disabled}
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              setOpen(false);
              onClear();
              inputRef.current?.focus();
            }}
          >
            <IconX size={12} />
          </button>
        )}
        <button
          type="button"
          className="combo__toggle"
          tabIndex={-1}
          aria-label={open ? 'Fechar lista' : 'Abrir lista'}
          disabled={disabled}
          onMouseDown={e => e.preventDefault()}
          onClick={() => {
            if (open) setOpen(false);
            else {
              openList();
              inputRef.current?.focus();
            }
          }}
        >
          <IconChevronDown size={13} />
        </button>
      </div>
      {list}
    </div>
  );
}
