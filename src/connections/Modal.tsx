import React, { useEffect, useRef } from 'react';
import { IconX } from '../ui/icons';
import { pushOverlay } from '../ui/overlayStack';

type Props = {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  small?: boolean;
  /** Classe extra no painel (ex.: `dialog--connection`) para variantes de tamanho. */
  className?: string;
  /** id do texto descritivo do diálogo (aria-describedby). */
  describedBy?: string;
  /** Atalhos do formulário (ex.: Enter submete) sem capturar o Tab do foco. */
  onBodyKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
};

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Casca de modal: overlay de vidro + painel sólido (DESIGN.md §4 — popovers).
 *  Foco entra no painel ao abrir, Tab fica preso ao diálogo e o foco anterior
 *  volta ao fechar — `aria-modal` vale também para teclado. */
export function Modal({ title, onClose, children, footer, small, className, describedBy, onBodyKeyDown }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  /* Captura o foco ANTES do autoFocus dos campos do formulário: quando o
     efeito passivo roda, o activeElement já seria o input interno do modal. */
  const focusReturnRef = useRef<{ captured: boolean; previous: HTMLElement | null }>({
    captured: false,
    previous: null,
  });
  if (!focusReturnRef.current.captured) {
    focusReturnRef.current.captured = true;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    focusReturnRef.current.previous =
      active && typeof (active as any).focus === 'function'
        ? (active as HTMLElement)
        : null;
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      /* Modais empilhados (ex.: lista de sessões + confirmação):
         Escape fecha apenas o overlay do topo, não os dois de uma vez. */
      const overlay = panelRef.current?.closest('.overlay') ?? null;
      const overlays = document.querySelectorAll('.overlay');
      const top = overlays[overlays.length - 1] ?? null;
      if (overlay && top && overlay !== top) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const previous = focusReturnRef.current.previous;
    const releaseOverlay = pushOverlay(panel.closest('.overlay'));
    /* Deixa o autoFocus de formulários (conexão, senha) agir antes. */
    const timer = window.setTimeout(() => {
      if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      releaseOverlay();
      if (previous && !panel.contains(previous) && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        el => el.offsetParent !== null || el === document.activeElement,
      );
      if (items.length === 0) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || document.activeElement === panel) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    panel.addEventListener('keydown', onKey);
    return () => panel.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className="overlay"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={['dialog', small ? 'dialog--sm' : '', className].filter(Boolean).join(' ')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-describedby={describedBy}
        ref={panelRef}
        tabIndex={-1}
      >
        <header className="dialog__head">
          <span className="dialog__title">{title}</span>
          <button type="button" className="btn btn--icon btn--ghost" aria-label="Fechar" onClick={onClose}>
            <IconX />
          </button>
        </header>
        <div className="dialog__body" onKeyDown={onBodyKeyDown}>
          {children}
        </div>
        {footer && <footer className="dialog__foot">{footer}</footer>}
      </div>
    </div>
  );
}
