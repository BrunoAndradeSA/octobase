/* Ícones SVG do OctoBase — stroke 1.5, 16px, currentColor. Nenhum emoji (DESIGN.md §7). */
import React from 'react';

type Props = { size?: number };

function Svg({ size = 15, children }: Props & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const IconPrompt = (p: Props) => (
  <Svg size={p.size ?? 16}>
    <path d="M5 5.2 8.2 8 5 10.8" />
    <path d="M9.6 10.8h3" />
  </Svg>
);

export const IconSun = (p: Props) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="3.1" />
    <path d="M8 1.6v1.5M8 12.9v1.5M1.6 8h1.5M12.9 8h1.5M3.5 3.5l1 1M11.5 11.5l1 1M12.5 3.5l-1 1M4.5 11.5l-1 1" />
  </Svg>
);

export const IconMoon = (p: Props) => (
  <Svg {...p}>
    <path d="M13 9.6A5.6 5.6 0 0 1 6.4 3a5.6 5.6 0 1 0 6.6 6.6Z" />
  </Svg>
);

export const IconPlay = (p: Props) => (
  <Svg {...p}>
    <path d="M5.6 3.8 12 8l-6.4 4.2z" />
  </Svg>
);

/* Stepping: seta entrando/saindo do frame e arco passando por cima. */
export const IconStepInto = (p: Props) => (
  <Svg {...p}>
    <path d="M3 3v10" />
    <path d="M6 8h6" />
    <path d="m9 5 3 3-3 3" />
  </Svg>
);

export const IconStepOver = (p: Props) => (
  <Svg {...p}>
    <path d="M3 12h10" />
    <path d="M4.5 9c.8-3.2 6.2-3.2 7 0" />
    <path d="m9 7 2.5 2-2.5 2" />
  </Svg>
);

export const IconStepOut = (p: Props) => (
  <Svg {...p}>
    <path d="M13 3v10" />
    <path d="M4 8h6" />
    <path d="m7 5-3 3 3 3" />
  </Svg>
);

export const IconStop = (p: Props) => (
  <Svg {...p}>
    <rect x="4" y="4" width="8" height="8" rx="1.4" />
  </Svg>
);

export const IconCursor = (p: Props) => (
  <Svg {...p}>
    <path d="m4 3 8 5-3.4 1.1L7 13z" />
  </Svg>
);

export const IconTerminal = (p: Props) => (
  <Svg {...p}>
    <path d="M4.4 6.2 6.2 8l-1.8 1.8" />
    <path d="M8.8 10.2h2.8" />
    <rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.8" />
  </Svg>
);

/* Histórico/Recall: relógio com seta circular (distinto do terminal do Command). */
export const IconHistory = (p: Props) => (
  <Svg {...p}>
    <path d="M4.7 4.7A4.8 4.8 0 1 1 3.2 8" />
    <path d="M4.7 2.8v1.9h1.9" />
    <path d="M8 5.4V8l2 1.3" />
  </Svg>
);

export const IconIndent = (p: Props) => (
  <Svg {...p}>
    <path d="M3 4.5h10M6.2 8h6.8M3 11.5h10" />
  </Svg>
);

export const IconCheck = (p: Props) => (
  <Svg {...p}>
    <path d="M3.6 8.4 6.4 11.2l6-6.4" />
  </Svg>
);

/* Compilar: check em círculo — distinto do check simples do Commit. */
export const IconCompile = (p: Props) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.4" />
    <path d="m5.5 8.2 1.7 1.7 3.4-3.9" />
  </Svg>
);

export const IconUndo = (p: Props) => (
  <Svg {...p}>
    <path d="M6.4 4.4 4 6.8l2.4 2.4" />
    <path d="M4 6.8h5.6a3.1 3.1 0 0 1 0 6.2H7.4" />
  </Svg>
);

export const IconTable = (p: Props) => (
  <Svg {...p}>
    <rect x="2.4" y="3.4" width="11.2" height="9.2" rx="1.6" />
    <path d="M2.4 6.6h11.2M6.6 6.6v6" />
  </Svg>
);

/* Diagrama ER: dois cards pais ligados a um card filho (16×16). */
export const IconDiagram = (p: Props) => (
  <Svg size={p.size ?? 16}>
    <rect x="1.8" y="2.2" width="5.4" height="3.8" rx="1" />
    <rect x="8.8" y="2.2" width="5.4" height="3.8" rx="1" />
    <rect x="5.3" y="10" width="5.4" height="3.8" rx="1" />
    <path d="M7.2 4.1h1.6M8 6v4" />
  </Svg>
);

export const IconCode = (p: Props) => (
  <Svg {...p}>
    <path d="M6.2 5.4 3.6 8l2.6 2.6M9.8 5.4 12.4 8l-2.6 2.6" />
  </Svg>
);

export const IconDatabase = (p: Props) => (
  <Svg {...p}>
    <ellipse cx="8" cy="4.4" rx="4.8" ry="1.9" />
    <path d="M3.2 4.4v7.2c0 1 2.2 1.9 4.8 1.9s4.8-.9 4.8-1.9V4.4" />
    <path d="M3.2 8c0 1 2.2 1.9 4.8 1.9S12.8 9 12.8 8" />
  </Svg>
);

export const IconCrown = (p: Props) => (
  <Svg {...p}>
    <path d="M3 5.2 5.6 7.4 8 3.6l2.4 3.8L13 5.2l-1.1 6.1H4.1z" />
    <path d="M4.4 13h7.2" />
  </Svg>
);

export const IconPlug = (p: Props) => (
  <Svg {...p}>
    <path d="M6 2.6v3M10 2.6v3" />
    <path d="M4.4 5.6h7.2v2.2a3.6 3.6 0 0 1-7.2 0z" />
    <path d="M8 11.4v2" />
  </Svg>
);

export const IconPower = (p: Props) => (
  <Svg {...p}>
    <path d="M8 2.8v4.6" />
    <path d="M5.3 4.6a4.4 4.4 0 1 0 5.4 0" />
  </Svg>
);

export const IconBug = (p: Props) => (
  <Svg {...p}>
    <path d="M6.6 6.4V5a1.4 1.4 0 0 1 2.8 0v1.4" />
    <rect x="5.4" y="6.4" width="5.2" height="5.6" rx="2.6" />
    <path d="M5.4 8.2H3.2M12.8 8.2h-2.2M5.9 11.1 4.6 12.4M10.1 11.1l1.3 1.3" />
  </Svg>
);

export const IconAlert = (p: Props) => (
  <Svg {...p}>
    <path d="M8 2.8 14 13H2z" />
    <path d="M8 6.6v3M8 11.4h.01" />
  </Svg>
);

export const IconSearch = (p: Props) => (
  <Svg {...p}>
    <circle cx="7.2" cy="7.2" r="3.8" />
    <path d="M10.2 10.2 13 13" />
  </Svg>
);

export const IconZoomIn = (p: Props) => (
  <Svg {...p}>
    <circle cx="7.2" cy="7.2" r="3.8" />
    <path d="M10.2 10.2 13 13M5.2 7.2h4M7.2 5.2v4" />
  </Svg>
);

export const IconZoomOut = (p: Props) => (
  <Svg {...p}>
    <circle cx="7.2" cy="7.2" r="3.8" />
    <path d="M10.2 10.2 13 13M5.2 7.2h4" />
  </Svg>
);

export const IconPrinter = (p: Props) => (
  <Svg {...p}>
    <path d="M5 6V3.4h6V6" />
    <rect x="3" y="6" width="10" height="5" rx="1.2" />
    <path d="M5 9.2h6v3.4H5z" />
    <path d="M11.3 7.2h.01" />
  </Svg>
);

export const IconPlus = (p: Props) => (
  <Svg {...p}>
    <path d="M8 3.4v9.2M3.4 8h9.2" />
  </Svg>
);

export const IconMore = (p: Props) => (
  <Svg {...p}>
    <path d="M3.6 8h.01M8 8h.01M12.4 8h.01" />
  </Svg>
);

export const IconPencil = (p: Props) => (
  <Svg {...p}>
    <path d="m11.2 3 1.8 1.8-7.4 7.4-2.4.6.6-2.4z" />
    <path d="m9.8 4.4 1.8 1.8" />
  </Svg>
);

export const IconCopy = (p: Props) => (
  <Svg {...p}>
    <rect x="5.8" y="5.8" width="7.4" height="7.4" rx="1.6" />
    <path d="M10.2 5.8V4.4A1.6 1.6 0 0 0 8.6 2.8H4.4A1.6 1.6 0 0 0 2.8 4.4v4.2a1.6 1.6 0 0 0 1.6 1.6h1.4" />
  </Svg>
);

export const IconTrash = (p: Props) => (
  <Svg {...p}>
    <path d="M3.6 4.8h8.8M6.2 4.8V3.9c0-.7.5-1.1 1.1-1.1h1.4c.6 0 1.1.4 1.1 1.1v.9" />
    <path d="m4.8 4.8.5 7.2c.1.9.8 1.3 1.6 1.3h2.2c.8 0 1.5-.4 1.6-1.3l.5-7.2" />
    <path d="M6.7 7.2v3.4M9.3 7.2v3.4" />
  </Svg>
);

export const IconUnlock = (p: Props) => (
  <Svg {...p}>
    <rect x="3.8" y="7.2" width="8.4" height="6" rx="1.6" />
    <path d="M5.6 7.2V5.5a2.4 2.4 0 0 1 4.7-.6" />
  </Svg>
);

export const IconLock = (p: Props) => (
  <Svg {...p}>
    <rect x="3.8" y="7.2" width="8.4" height="6" rx="1.6" />
    <path d="M5.8 7.2V5.5a2.2 2.2 0 0 1 4.4 0v1.7" />
  </Svg>
);

export const IconX = (p: Props) => (
  <Svg {...p}>
    <path d="m4.4 4.4 7.2 7.2M11.6 4.4l-7.2 7.2" />
  </Svg>
);

export const IconChevronLeft = (p: Props) => (
  <Svg {...p}>
    <path d="M10.2 3.6 5.8 8l4.4 4.4" />
  </Svg>
);

export const IconChevronRight = (p: Props) => (
  <Svg {...p}>
    <path d="M5.8 3.6 10.2 8l-4.4 4.4" />
  </Svg>
);

export const IconChevron = (p: Props) => (
  <Svg {...p}>
    <path d="M6.2 4.6 9.6 8l-3.4 3.4" />
  </Svg>
);

export const IconChevronDown = (p: Props) => (
  <Svg {...p}>
    <path d="M4.6 6.4 8 9.8l3.4-3.4" />
  </Svg>
);

export const IconChevronUp = (p: Props) => (
  <Svg {...p}>
    <path d="M4.6 9.6 8 6.2l3.4 3.4" />
  </Svg>
);

export const IconUser = (p: Props) => (
  <Svg {...p}>
    <circle cx="8" cy="5.6" r="2.4" />
    <path d="M3.4 13.2c.5-2.4 2.3-3.6 4.6-3.6s4.1 1.2 4.6 3.6" />
  </Svg>
);

export const IconUsers = (p: Props) => (
  <Svg {...p}>
    <circle cx="6" cy="5.6" r="2.1" />
    <path d="M2.8 12.6c.3-2.2 1.5-3.4 3.2-3.4s2.9 1.2 3.2 3.4" />
    <path d="M10.4 4.1a2 2 0 0 1 0 3.8M11.6 9.4c1.2.3 1.9 1.4 2.1 3.2" />
  </Svg>
);

/* Ícones por tipo de objeto Oracle (Explorer — agrupamento da árvore). */

export const IconPackage = (p: Props) => (
  <Svg {...p}>
    <path d="M8 2.4 13.4 5v6L8 13.6 2.6 11V5z" />
    <path d="M2.6 5 8 7.6 13.4 5" />
    <path d="M8 7.6v6" />
  </Svg>
);

export const IconBraces = (p: Props) => (
  <Svg {...p}>
    <path d="M6.2 2.8c-1.3 0-1.7.6-1.7 1.9v1.5c0 1-.5 1.6-1.3 1.8.8.2 1.3.8 1.3 1.8v1.5c0 1.3.4 1.9 1.7 1.9" />
    <path d="M9.8 2.8c1.3 0 1.7.6 1.7 1.9v1.5c0 1 .5 1.6 1.3 1.8-.8.2-1.3.8-1.3 1.8v1.5c0 1.3-.4 1.9-1.7 1.9" />
  </Svg>
);

export const IconFunction = (p: Props) => (
  <Svg {...p}>
    <path d="M7.2 3.2c-1.4-.4-2.2.2-2.2 1.6v6c0 1.1-.4 1.7-1.2 1.9" />
    <path d="M4.2 6.6h3.2" />
    <path d="m9.6 9.6 3.2 3.2M12.8 9.6l-3.2 3.2" />
  </Svg>
);

export const IconEye = (p: Props) => (
  <Svg {...p}>
    <path d="M2.2 8S4.4 4.4 8 4.4 13.8 8 13.8 8s-2.2 3.6-5.8 3.6S2.2 8 2.2 8Z" />
    <circle cx="8" cy="8" r="1.7" />
  </Svg>
);

export const IconLayers = (p: Props) => (
  <Svg {...p}>
    <path d="M8 2.6 13.6 6 8 9.4 2.4 6z" />
    <path d="M3.4 8.8 8 11.6l4.6-2.8" />
    <path d="M3.4 11.4 8 14.2l4.6-2.8" />
  </Svg>
);

export const IconBolt = (p: Props) => (
  <Svg {...p}>
    <path d="M9.2 1.8 4.2 8.8h3.4l-.8 5.4 5-7H8.4z" />
  </Svg>
);

export const IconTag = (p: Props) => (
  <Svg {...p}>
    <path d="M2.8 7.6V3.4c0-.4.2-.6.6-.6h4.2l6 6c.2.2.2.6 0 .8l-4.8 4.8c-.2.2-.6.2-.8 0z" />
    <circle cx="5.6" cy="5.6" r=".9" />
  </Svg>
);

export const IconHash = (p: Props) => (
  <Svg {...p}>
    <path d="M6.6 2.6 5.4 13.4M10.6 2.6 9.4 13.4M3.2 5.8h9.6M2.8 10.2h9.6" />
  </Svg>
);

export const IconSort = (p: Props) => (
  <Svg {...p}>
    <path d="M4.6 3.2v9.2M2.8 10.6l1.8 1.8 1.8-1.8" />
    <path d="M8.6 4.6h4.8M8.6 8h3.4M8.6 11.4h4.8" />
  </Svg>
);

/* Tipos de dados do grid — glifos compactos (12px) para o cabeçalho das colunas. */
export const IconTypeText = (p: Props) => (
  <Svg size={p.size ?? 12}>
    <path d="M3.6 4.2h8.8M8 4.2v7.6" />
  </Svg>
);

export const IconTypeDate = (p: Props) => (
  <Svg size={p.size ?? 12}>
    <rect x="2.8" y="3.9" width="10.4" height="9.1" rx="1.6" />
    <path d="M2.8 6.7h10.4M5.7 2.7v2.1M10.3 2.7v2.1" />
  </Svg>
);

export const IconTypeBool = (p: Props) => (
  <Svg size={p.size ?? 12}>
    <rect x="2.4" y="5" width="11.2" height="6" rx="3" />
    <circle cx="5.6" cy="8" r="1.3" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconTypeBinary = (p: Props) => (
  <Svg size={p.size ?? 12}>
    <rect x="3.2" y="4.4" width="9.6" height="7.2" rx="1.2" />
    <path d="M6 4.4v7.2M10 4.4v7.2" />
  </Svg>
);

export const IconTypeOther = (p: Props) => (
  <Svg size={p.size ?? 12}>
    <circle cx="8" cy="8" r="5.4" />
    <path d="M6.5 6.3a1.6 1.6 0 1 1 2.1 1.5c-.4.15-.6.44-.6.9M8 11.1h.01" />
  </Svg>
);

export const IconLink = (p: Props) => (
  <Svg {...p}>
    <path d="m6.6 9.4 2.8-2.8" />
    <path d="m7.4 4.6 1.2-1.2a2.4 2.4 0 0 1 3.4 3.4l-1.2 1.2" />
    <path d="m8.6 11.4-1.2 1.2a2.4 2.4 0 0 1-3.4-3.4l1.2-1.2" />
  </Svg>
);

export const IconHelp = (p: Props) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.4" />
    <path d="M6.5 6.3a1.6 1.6 0 1 1 2.1 1.5c-.4.15-.6.44-.6.9M8 11.1h.01" />
  </Svg>
);

export const IconFolder = (p: Props) => (
  <Svg {...p}>
    <path d="M2.8 4.5c0-.7.6-1.3 1.3-1.3h2l1.2 1.5h4.6c.7 0 1.3.6 1.3 1.3v5.2c0 .7-.6 1.3-1.3 1.3H4.1c-.7 0-1.3-.6-1.3-1.3z" />
  </Svg>
);

export const IconRefresh = (p: Props) => (
  <Svg {...p}>
    <path d="M13.1 6.4A5.4 5.4 0 0 0 3.5 4.6" />
    <path d="M13.1 3v3.4h-3.4" />
    <path d="M2.9 9.6a5.4 5.4 0 0 0 9.6 1.8" />
    <path d="M2.9 13v-3.4h3.4" />
  </Svg>
);

export const IconFolderPlus = (p: Props) => (
  <Svg {...p}>
    <path d="M2.8 4.5c0-.7.6-1.3 1.3-1.3h2l1.2 1.5h4.6c.7 0 1.3.6 1.3 1.3v5.2c0 .7-.6 1.3-1.3 1.3H4.1c-.7 0-1.3-.6-1.3-1.3z" />
    <path d="M8 7v3.2M6.4 8.6h3.2" />
  </Svg>
);

export const IconDownload = (p: Props) => (
  <Svg {...p}>
    <path d="M8 3v6.2M5.3 6.5 8 9.2l2.7-2.7" />
    <path d="M3.4 11v1.1c0 .7.5 1.1 1.2 1.1h6.8c.7 0 1.2-.4 1.2-1.1V11" />
  </Svg>
);

export const IconUpload = (p: Props) => (
  <Svg {...p}>
    <path d="M8 9.2V3M5.3 5.7 8 3l2.7 2.7" />
    <path d="M3.4 11v1.1c0 .7.5 1.1 1.2 1.1h6.8c.7 0 1.2-.4 1.2-1.1V11" />
  </Svg>
);

/* ------- Arte dos estados vazios (2 tons: muted + ametista) ------------- */

export const ArtGrid = ({ width = 84, height = 68 }: { width?: number; height?: number }) => (
  <svg
    width={width}
    height={height}
    viewBox="0 0 84 68"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.4}
    strokeLinecap="round"
    aria-hidden="true"
    focusable="false"
  >
    <rect x="6" y="9" width="72" height="50" rx="7" stroke="var(--border-soft)" />
    <path d="M6 22h72" stroke="var(--border-soft)" />
    <path d="M30 22v37M54 22v37" stroke="var(--border-soft)" opacity="0.7" />
    <path d="M14 16h10" stroke="var(--accent)" opacity="0.85" />
    <path d="M38 16h8M62 16h6" opacity="0.35" />
    <path d="M14 30h9M14 38h11M14 46h7" opacity="0.35" />
    <path d="M38 30h10M38 38h8M38 46h12" stroke="var(--accent)" opacity="0.45" />
    <path d="M62 30h9M62 38h6M62 46h10" opacity="0.35" />
  </svg>
);

export const ArtCode = ({ width = 84, height = 68 }: { width?: number; height?: number }) => (
  <svg
    width={width}
    height={height}
    viewBox="0 0 84 68"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <rect x="6" y="9" width="72" height="50" rx="7" stroke="var(--border-soft)" />
    <path d="M6 19h72" stroke="var(--border-soft)" />
    <path d="M11 14h1.6M16 14h1.6M21 14h1.6" opacity="0.4" />
    <path d="M26 30 19 37l7 7M38 30l7 7-7 7" stroke="var(--accent)" opacity="0.75" />
    <path d="M33 47 39 27" opacity="0.4" />
    <path d="M52 31h18M52 38h12M52 45h15" opacity="0.3" />
  </svg>
);

export const ArtConnect = ({ width = 84, height = 68 }: { width?: number; height?: number }) => (
  <svg
    width={width}
    height={height}
    viewBox="0 0 84 68"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <ellipse cx="24" cy="21" rx="13" ry="5.4" stroke="var(--accent)" opacity="0.8" />
    <path d="M11 21v22c0 3 5.8 5.4 13 5.4s13-2.4 13-5.4V21" stroke="var(--accent)" opacity="0.8" />
    <path d="M11 32c0 3 5.8 5.4 13 5.4s13-2.4 13-5.4" stroke="var(--accent)" opacity="0.45" />
    <path d="M46 34h26" stroke="var(--border-soft)" />
    <circle cx="62" cy="34" r="9" stroke="var(--border-soft)" />
    <path d="M58.6 34h6.8M62 30.6v6.8" opacity="0.5" />
  </svg>
);

export const IconKeyboard = (p: Props) => (
  <Svg {...p}>
    <rect x="2" y="4" width="12" height="8" rx="1.5" />
    <path d="M4.5 6.6h.01M7 6.6h.01M9.5 6.6h.01M12 6.6h.01M4.5 9.4h7" />
  </Svg>
);

export const IconSettings = (p: Props) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M6.9 1.8h2.2l.3 1.5c.4.15.8.35 1.1.6l1.4-.6 1.1 1.1-.6 1.4c.25.35.45.7.6 1.1l1.5.3v2.2l-1.5.3c-.15.4-.35.8-.6 1.1l.6 1.4-1.1 1.1-1.4-.6c-.35.25-.7.45-1.1.6l-.3 1.5H6.9l-.3-1.5c-.4-.15-.8-.35-1.1-.6l-1.4.6-1.1-1.1.6-1.4c-.25-.35-.45-.7-.6-1.1l-1.5-.3V6.9l1.5-.3c.15-.4.35-.8.6-1.1l-.6-1.4 1.1-1.1 1.4.6c.35-.25.7-.45 1.1-.6z" />
  </Svg>
);

export const IconMonitor = (p: Props) => (
  <Svg {...p}>
    <rect x="2" y="3" width="12" height="8.4" rx="1.4" />
    <path d="M8 11.4v2.6M5.2 14h5.6" />
  </Svg>
);

export const IconPalette = (p: Props) => (
  <Svg {...p}>
    <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4c1.2 0 1.6-.7 1.6-1.5 0-.5-.2-.8-.5-1.2-.3-.4-.5-.8-.5-1.3 0-.9.7-1.6 1.7-1.6h1.2c1.6 0 2.8-1.2 2.8-2.8C14.3 4 11.5 1.8 8 1.8Z" />
    <circle cx="5" cy="6.2" r=".8" />
    <circle cx="8" cy="4.6" r=".8" />
    <circle cx="11" cy="6.2" r=".8" />
    <circle cx="5.4" cy="9.2" r=".8" />
  </Svg>
);
