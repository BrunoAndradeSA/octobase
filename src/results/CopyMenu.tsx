import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconChevronDown, IconCopy } from '../ui/icons';

/* Cópia da seleção do grid para o clipboard. O menu deixa explícito o formato
   e se o cabeçalho entra; a serialização fica em gridSelection.ts. */

type CopyFormat = 'tsv' | 'csv';

type Props = {
  disabled?: boolean;
  onCopy: (format: CopyFormat, header: boolean) => void;
};

const ITEMS: Array<{
  format: CopyFormat;
  header: boolean;
  label: string;
  description: string;
}> = [
  { format: 'tsv', header: true, label: 'TSV com cabeçalho', description: 'Colunas separadas por tab; primeira linha com nomes' },
  { format: 'tsv', header: false, label: 'TSV sem cabeçalho', description: 'Somente os dados, separados por tab' },
  { format: 'csv', header: true, label: 'CSV com cabeçalho', description: 'Vírgulas com quoting; primeira linha com nomes' },
  { format: 'csv', header: false, label: 'CSV sem cabeçalho', description: 'Somente os dados, com quoting' },
];

const MENU_WIDTH = 260;
const MENU_HEIGHT = 210;

export function CopyMenu({ disabled, onCopy }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  function openMenu() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    const below = rect.bottom + 6;
    const top = below + MENU_HEIGHT > window.innerHeight
      ? Math.max(8, rect.top - MENU_HEIGHT - 6)
      : below;
    setPos({ left, top });
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onReflow = () => setOpen(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({
      preventScroll: true,
    });
  }, [open]);

  function choose(item: (typeof ITEMS)[number]) {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
    onCopy(item.format, item.header);
  }

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[current < 0 ? 0 : (current + 1) % items.length].focus({ preventScroll: true });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length].focus({
        preventScroll: true,
      });
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0].focus({ preventScroll: true });
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1].focus({ preventScroll: true });
    } else if (event.key === 'Tab') {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn--ghost export-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        title="Copiar a seleção — TSV/CSV com ou sem cabeçalho"
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) openMenu();
          }
        }}
      >
        <IconCopy />
        <span>Copiar</span>
        <span className="export-trigger__caret" aria-hidden="true">
          <IconChevronDown size={12} />
        </span>
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            id={menuId}
            ref={menuRef}
            className="popmenu export-menu"
            style={{ left: pos.left, top: pos.top }}
            role="menu"
            aria-label="Copiar seleção do grid"
            onKeyDown={onMenuKeyDown}
          >
            <div className="export-menu__head">
              <span>Copiar seleção</span>
              <span className="export-menu__count">clipboard</span>
            </div>
            {ITEMS.map(item => (
              <button
                key={`${item.format}:${item.header}`}
                type="button"
                role="menuitem"
                className="popmenu__item export-menu__item"
                title={item.description}
                onClick={() => choose(item)}
              >
                <span className="export-menu__ext">{item.format.toUpperCase()}</span>
                <span className="export-menu__body">
                  <span>{item.label}</span>
                  <span className="popmenu__hint">{item.description}</span>
                </span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
