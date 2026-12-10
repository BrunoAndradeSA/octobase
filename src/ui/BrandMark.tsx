import { useId } from 'react';

type BrandMarkProps = {
  /** Lado do símbolo em px. O badge do topbar usa 20. */
  size?: number;
  className?: string;
};

/**
 * Símbolo do OctoBase: um cilindro de banco com quatro tentáculos simétricos.
 * O topo é a elipse do cilindro; as duas pernas esquerdas são espelhadas à
 * direita com `<use>`. O id é único por instância para não colidir entre dois
 * BrandMarks na mesma página. Herda a cor via currentColor.
 */
export function BrandMark({ size = 20, className }: BrandMarkProps) {
  const legsId = `ob-legs-${useId().replace(/:/g, '')}`;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={4.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <ellipse cx="32" cy="16" rx="15" ry="4.6" />
      <path d="M17 16v12c0 3.8 6.7 6.6 15 6.6s15-2.8 15-6.6V16" />
      <path d="M17 22.5c5 3.2 25 3.2 30 0" strokeWidth={2.8} />
      <g id={legsId}>
        <path d="M19 33c-6.5 4.5-9 12-4.5 16 4 3.5 9 .5 9-3.5" />
        <path d="M27.5 34c-5 5-6 11.5-1.5 15.5 3.5 3 8 .5 8-3.2" />
      </g>
      <use href={`#${legsId}`} transform="translate(64 0) scale(-1 1)" />
    </svg>
  );
}
