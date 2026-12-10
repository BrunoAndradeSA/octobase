/* ============================================================================
   Ajuda contextual de campo — botão "?" + popover.

   O texto instrutivo não fica no corpo do formulário: vive aqui, sob demanda.
   Popover em portal no `body` (DESIGN.md §4) para não ser cortado pelo
   `overflow: auto` do corpo do modal nem pelo `backdrop-filter` do overlay.
   ========================================================================== */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconHelp } from './icons';

type Props = {
  /** Rótulo do campo; compõe o `aria-label` do botão e o nome do popover. */
  label: string;
  children: React.ReactNode;
};

type Placement = {
  top: number;
  left: number;
  below: boolean;
  arrow: number;
};

const POP_WIDTH = 264;
const GAP = 8;
const EDGE = 10;

export function FieldHelp({ label, children }: Props) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Placement | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const id = useId().replace(/:/g, '_');

  /* Posiciona em coordenadas de viewport: `fixed` + portal escapam do scroll
     do diálogo. Recalcula no scroll (capture) e no resize enquanto aberto. */
  useLayoutEffect(() => {
    if (!open) return;

    const position = () => {
      const button = buttonRef.current;
      const pop = popRef.current;
      if (!button || !pop) return;
      const rect = button.getBoundingClientRect();
      const width = Math.min(POP_WIDTH, window.innerWidth - EDGE * 2);
      const height = pop.offsetHeight;
      const spaceBelow = window.innerHeight - rect.bottom - GAP - EDGE;
      const spaceAbove = rect.top - GAP - EDGE;
      const below = height <= spaceBelow || spaceAbove < height;
      const left = Math.min(Math.max(rect.left, EDGE), window.innerWidth - width - EDGE);
      const top = below ? rect.bottom + GAP : Math.max(EDGE, rect.top - GAP - height);
      const arrow = Math.min(Math.max(rect.left + rect.width / 2 - left, 14), width - 14);
      setPlace(current =>
        current &&
        current.top === top &&
        current.left === left &&
        current.below === below &&
        current.arrow === arrow
          ? current
          : { top, left, below, arrow },
      );
    };

    position();
    const onScroll = () => position();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('mousedown', onPointer);
    /* Capture: o modal também escuta Esc no document; aqui o popover fecha
       primeiro e o diálogo não é derrubado junto. */
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="field-help"
        aria-label={`Ajuda: ${label}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(value => !value)}
      >
        <IconHelp size={11} />
      </button>
      {open &&
        createPortal(
          <div
            ref={popRef}
            id={id}
            className="help-pop"
            role="note"
            aria-label={`Ajuda: ${label}`}
            data-below={place?.below ?? true}
            style={
              {
                top: place?.top ?? 0,
                left: place?.left ?? 0,
                visibility: place ? 'visible' : 'hidden',
                '--help-arrow-x': `${place?.arrow ?? 16}px`,
              } as React.CSSProperties
            }
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}
