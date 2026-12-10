/* ============================================================================
   Modelo puro de LOB para o grid de resultados.

   Este módulo é compartilhado entre o main e o renderer: não importa `fs`,
   `electron` nem `Buffer`. `LobRef.size` é bytes para BLOB e caracteres para
   CLOB/NCLOB; o rótulo decide pelo `kind`.
   ========================================================================== */

export type LobKind = 'BLOB' | 'CLOB' | 'NCLOB';

/** Limite de exibição do preview de CLOB/NCLOB (caracteres). */
export const LOB_PREVIEW_MAX_CHARS = 256_000;

export type LobRef = {
  __qcLob: string;
  kind: LobKind;
  size: number;
};

export function isLobRef(value: unknown): value is LobRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ref = value as Partial<LobRef>;
  return (
    typeof ref.__qcLob === 'string' &&
    ref.__qcLob.length > 0 &&
    (ref.kind === 'BLOB' || ref.kind === 'CLOB' || ref.kind === 'NCLOB') &&
    typeof ref.size === 'number' &&
    Number.isFinite(ref.size) &&
    ref.size >= 0
  );
}

const NUMBER_FORMAT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const INTEGER_FORMAT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

export function formatByteSize(bytes: number): string {
  const value = Math.max(0, Number(bytes) || 0);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let scaled = value;
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  const text = unit === 0 ? INTEGER_FORMAT.format(scaled) : NUMBER_FORMAT.format(scaled);
  return `${text} ${units[unit]}`;
}

export function formatCharCount(chars: number): string {
  const value = Math.max(0, Number(chars) || 0);
  return `${INTEGER_FORMAT.format(value)} ${value === 1 ? 'caractere' : 'caracteres'}`;
}

export function lobLabel(ref: Pick<LobRef, 'kind' | 'size'>): string {
  const detail = ref.kind === 'BLOB' ? formatByteSize(ref.size) : formatCharCount(ref.size);
  return `<${ref.kind} · ${detail}>`;
}

/** Detecta o mimetype de conteúdo textual (CLOB/NCLOB) pelo prefixo. */
export function detectTextMime(text: string): string {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').trimStart();
  if (!raw) return 'text/plain';
  const lower = raw.toLowerCase();

  if (/^<!doctype\s+html\b/.test(lower) || /^<html[\s>]/.test(lower)) return 'text/html';

  if (lower.startsWith('<?xml')) {
    const afterDecl = raw.indexOf('?>');
    const body = afterDecl >= 0 ? raw.slice(afterDecl + 2) : raw;
    const root = /<\s*([A-Za-z_][\w:.-]*)/.exec(body)?.[1]?.toLowerCase();
    if (root === 'svg') return 'image/svg+xml';
    if (root === 'html') return 'application/xhtml+xml';
    return 'application/xml';
  }

  if (/^<svg[\s>]/.test(lower)) return 'image/svg+xml';

  if (/^[\[{]/.test(raw)) {
    try {
      JSON.parse(raw);
      return 'application/json';
    } catch {
      /* não é JSON válido: segue para texto */
    }
  }

  if (lower.startsWith('{\\rtf')) return 'application/rtf';
  if (lower.startsWith('%pdf')) return 'application/pdf';

  /* XML sem declaração: um root tag bem formado no começo. HTML já foi tratado. */
  if (/^<[A-Za-z_][\w:.-]*(?:\s[^>]*)?>/.test(raw)) return 'application/xml';

  return 'text/plain';
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[i] !== signature[i]) return false;
  }
  return true;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

/** Detecta o mimetype de conteúdo binário (BLOB) pelas assinaturas conhecidas. */
export function detectBinaryMime(bytes: Uint8Array): string | null {
  if (!bytes || !bytes.length) return null;

  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61])) return 'image/gif';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return 'image/gif';
  if (startsWith(bytes, [0x42, 0x4d])) return 'image/bmp';
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00])) return 'image/tiff';
  if (startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) return 'image/tiff';
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'application/pdf';
  if (
    startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWith(bytes, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return 'application/zip';
  }
  if (startsWith(bytes, [0x1f, 0x8b])) return 'application/gzip';
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === 'RIFF' &&
    ascii(bytes, 8, 4) === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

const EXTENSION_BY_MIME: Record<string, string> = {
  'text/html': 'html',
  'application/xhtml+xml': 'xhtml',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'image/svg+xml': 'svg',
  'application/json': 'json',
  'application/rtf': 'rtf',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/gzip': 'gz',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/tiff': 'tif',
  'text/plain': 'txt',
};

export function extensionForMime(mime: string): string {
  return EXTENSION_BY_MIME[String(mime ?? '').toLowerCase()] ?? 'bin';
}

/** Nome sugerido no diálogo nativo; sem separadores de caminho nem controles. */
export function suggestedLobFileName(column: string, row: number | undefined, mime: string): string {
  const base =
    String(column ?? '')
      .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'lob';
  const suffix = Number.isInteger(row) && Number(row) > 0 ? `-${row}` : '';
  return `${base}${suffix}.${extensionForMime(mime)}`;
}

export type LobPreviewKind = 'html' | 'svg' | 'json' | 'text';

export function previewKind(mime: string, truncated: boolean): LobPreviewKind {
  if (truncated) return 'text';
  switch (String(mime ?? '').toLowerCase()) {
    case 'text/html':
    case 'application/xhtml+xml':
      return 'html';
    case 'image/svg+xml':
      return 'svg';
    case 'application/json':
      return 'json';
    default:
      return 'text';
  }
}

/** Teto de bytes para preview de BLOB binário. */
export const LOB_BLOB_PREVIEW_MAX_BYTES = 16 * 1024 * 1024;
/** Amostra usada para diferenciar texto de binário e detectar assinatura. */
export const LOB_SNIFF_SAMPLE_BYTES = 8 * 1024;

export type LobBinaryPreviewKind = 'pdf' | 'image' | 'text' | 'none';

export function isTextMime(mime: string): boolean {
  const value = String(mime ?? '').toLowerCase();
  return (
    value.startsWith('text/') ||
    value === 'application/json' ||
    value === 'application/xml' ||
    value === 'application/xhtml+xml' ||
    value === 'image/svg+xml' ||
    value === 'application/rtf'
  );
}

export function binaryPreviewKind(mime: string, tooLarge: boolean): LobBinaryPreviewKind {
  const value = String(mime ?? '').toLowerCase();
  if (tooLarge) return 'none';
  if (value === 'application/pdf') return 'pdf';
  if (value.startsWith('image/') && value !== 'image/svg+xml' && value !== 'image/tiff') {
    return 'image';
  }
  return isTextMime(value) ? 'text' : 'none';
}

export function syntaxLanguage(mime: string): string {
  switch (String(mime ?? '').toLowerCase()) {
    case 'application/json':
      return 'json';
    case 'application/xml':
    case 'text/xml':
    case 'image/svg+xml':
      return 'xml';
    case 'text/html':
    case 'application/xhtml+xml':
      return 'html';
    default:
      return 'plaintext';
  }
}

/** Heurística de texto sobre uma amostra binária; aceita tab/LF/CR/FF. */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (!bytes?.length) return false;
  const sample =
    bytes.length > LOB_SNIFF_SAMPLE_BYTES ? bytes.subarray(0, LOB_SNIFF_SAMPLE_BYTES) : bytes;
  for (const byte of sample) {
    if (byte === 0x00) return false;
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0c && byte !== 0x0d) {
      return false;
    }
    if (byte === 0x7f) return false;
  }
  let text = new TextDecoder('utf-8', { fatal: false }).decode(sample);
  /* Só tolera U+FFFD no fim quando a amostra foi cortada no meio de um code point. */
  if (bytes.length > sample.length) text = text.replace(/\uFFFD+$/, '');
  return !text.includes('\uFFFD');
}
