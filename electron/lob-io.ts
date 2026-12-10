/* ============================================================================
   I/O de LOB sob demanda: preview de CLOB, sniffing de mimetype e gravação em
   chunks. Nunca materializa o arquivo inteiro e nunca deixa arquivo parcial.
   ========================================================================== */
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  LOB_BLOB_PREVIEW_MAX_BYTES,
  LOB_PREVIEW_MAX_CHARS,
  LOB_SNIFF_SAMPLE_BYTES,
  binaryPreviewKind,
  detectBinaryMime,
  detectTextMime,
  looksLikeText,
  type LobKind,
} from './lobContent';
import type { LobEntry } from './lobRegistry';

export { LOB_PREVIEW_MAX_CHARS } from './lobContent';
export const LOB_BLOB_CHUNK_BYTES = 4 * 1024 * 1024;
export const LOB_CLOB_CHUNK_CHARS = 1_000_000;
export const LOB_EXPIRED_MESSAGE =
  'Conteúdo do LOB não está mais disponível; execute a consulta novamente.';

export type LobIoSettings = {
  previewMaxChars?: number;
  previewMaxBytes?: number;
  blobChunkBytes?: number;
  clobChunkChars?: number;
};

export type LobPreview = {
  kind: LobKind;
  text: string;
  mime: string;
  size: number;
  truncated: boolean;
};

export type LobBlobPreview = {
  kind: 'BLOB';
  mime: string;
  size: number;
  preview: 'pdf' | 'image' | 'text' | 'none';
  text?: string;
  data?: Buffer;
  truncated: boolean;
  reason?: 'too-large' | 'binary' | 'empty';
};

export type WriteBytes = (
  buffer: Buffer,
  offset: number,
  length: number,
) => Promise<number>;

const LOB_ERROR_RE =
  /(?:ORA-22922|ORA-22831|NJS-022|invalid LOB|LOB locator|LOB.*(?:closed|not.*valid|does not exist))/i;

/** Converte falhas de locator em uma mensagem acionável para a UI. */
export function mapLobError(error: unknown): Error {
  const message = String((error as any)?.message ?? error ?? '').trim();
  if (LOB_ERROR_RE.test(message)) return new Error(LOB_EXPIRED_MESSAGE);
  return error instanceof Error ? error : new Error(message || 'Falha ao ler o LOB.');
}

async function getLobData(entry: LobEntry, offset: number, amount: number): Promise<any> {
  try {
    return await entry.lob.getData(offset, amount);
  } catch (error) {
    throw mapLobError(error);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function toBuffer(value: unknown): Buffer {
  if (value == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  return Buffer.from(value as any);
}

function decodeBlobText(
  bytes: Buffer,
  maxChars: number,
  cut: boolean,
): { text: string; truncated: boolean } {
  let text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (cut) text = text.replace(/\uFFFD+$/, '');
  text = text.replace(/^\uFEFF/, '');
  let truncated = cut || text.length > maxChars;
  if (text.length > maxChars) text = text.slice(0, maxChars);
  if (truncated && text.length && isHighSurrogate(text.charCodeAt(text.length - 1))) {
    text = text.slice(0, -1);
  }
  return { text, truncated };
}

async function readBytesAtMost(
  entry: LobEntry,
  amount: number,
): Promise<{ bytes: Buffer; tooLarge: boolean }> {
  if (entry.buffer) {
    return {
      bytes: entry.buffer.subarray(0, amount),
      tooLarge: entry.buffer.length > amount,
    };
  }
  if (entry.text != null) {
    const bytes = Buffer.from(entry.text, 'utf8');
    return {
      bytes: bytes.subarray(0, amount),
      tooLarge: bytes.length > amount,
    };
  }
  if (entry.lob) {
    const raw = await getLobData(entry, 1, amount + 1);
    if (raw == null) {
      if (entry.size > 0) throw new Error(LOB_EXPIRED_MESSAGE);
      return { bytes: Buffer.alloc(0), tooLarge: false };
    }
    const bytes = toBuffer(raw);
    if (entry.size > 0 && bytes.length === 0) throw new Error(LOB_EXPIRED_MESSAGE);
    const tooLarge = bytes.length > amount;
    return {
      bytes: tooLarge ? bytes.subarray(0, amount) : bytes,
      tooLarge,
    };
  }
  return { bytes: Buffer.alloc(0), tooLarge: false };
}

/** Lê o BLOB sob demanda para o popup: PDF/imagem, texto ou só metadados. */
export async function readBlobPreview(
  entry: LobEntry,
  settings: LobIoSettings = {},
): Promise<LobBlobPreview> {
  const maxBytes = clamp(
    settings.previewMaxBytes ?? LOB_BLOB_PREVIEW_MAX_BYTES,
    1,
    LOB_BLOB_PREVIEW_MAX_BYTES,
  );
  const maxChars = clamp(settings.previewMaxChars ?? LOB_PREVIEW_MAX_CHARS, 1, LOB_PREVIEW_MAX_CHARS);
  const known = Math.max(0, Number(entry.size) || 0);
  const none = (
    mime: string,
    reason: 'too-large' | 'binary' | 'empty',
  ): LobBlobPreview => ({
    kind: 'BLOB',
    mime,
    size: entry.size,
    preview: 'none',
    truncated: false,
    reason,
  });

  /* Fallback textual do registry: não há Buffer nem Lob para sondar. */
  if (entry.text != null) {
    const mime = detectTextMime(entry.text.slice(0, 4096));
    let text = entry.text.slice(0, maxChars + 1);
    const truncated = entry.text.length > maxChars;
    if (truncated) {
      text = text.slice(0, maxChars);
      if (text && isHighSurrogate(text.charCodeAt(text.length - 1))) text = text.slice(0, -1);
    }
    return {
      kind: 'BLOB',
      mime,
      size: entry.size,
      preview: 'text',
      text,
      truncated,
    };
  }

  let probeAll: Buffer;
  if (entry.buffer) {
    probeAll = entry.buffer.subarray(0, LOB_SNIFF_SAMPLE_BYTES + 1);
  } else if (entry.lob) {
    const raw = await getLobData(entry, 1, LOB_SNIFF_SAMPLE_BYTES + 1);
    if (raw == null) {
      if (known > 0) throw new Error(LOB_EXPIRED_MESSAGE);
      probeAll = Buffer.alloc(0);
    } else {
      const bytes = toBuffer(raw);
      if (known > 0 && bytes.length === 0) throw new Error(LOB_EXPIRED_MESSAGE);
      probeAll = bytes.subarray(0, LOB_SNIFF_SAMPLE_BYTES + 1);
    }
  } else {
    probeAll = Buffer.alloc(0);
  }

  if (!probeAll.length) return none('application/octet-stream', 'empty');

  const sample = probeAll.subarray(0, LOB_SNIFF_SAMPLE_BYTES);
  const binaryMime = detectBinaryMime(sample.subarray(0, 64));
  let mime = binaryMime ?? '';
  if (!binaryMime) {
    if (looksLikeText(probeAll)) {
      const sampleText = new TextDecoder('utf-8', { fatal: false })
        .decode(sample)
        .replace(/^\uFEFF/, '');
      mime = detectTextMime(sampleText);
    } else {
      mime = 'application/octet-stream';
    }
  }

  const base = binaryPreviewKind(mime, false);
  if (base === 'text') {
    const textLimit = Math.min(maxBytes, maxChars * 4 + 4);
    const { bytes, tooLarge } = await readBytesAtMost(entry, textLimit);
    const cut = tooLarge || known > bytes.length;
    const decoded = decodeBlobText(bytes, maxChars, cut);
    const decodedMime = decoded.text ? detectTextMime(decoded.text) : mime;
    return {
      kind: 'BLOB',
      mime: decodedMime,
      size: entry.size,
      preview: 'text',
      text: decoded.text,
      truncated: decoded.truncated,
    };
  }

  if (base === 'pdf' || base === 'image') {
    if (known > maxBytes) return none(mime, 'too-large');
    const { bytes, tooLarge } = await readBytesAtMost(entry, maxBytes);
    if (tooLarge) return none(mime, 'too-large');
    if (!bytes.length) return none(mime, 'empty');
    if (known > 0 && bytes.length < known) throw new Error(LOB_EXPIRED_MESSAGE);
    return {
      kind: 'BLOB',
      mime,
      size: entry.size,
      preview: base,
      data: bytes,
      truncated: false,
    };
  }

  return none(mime || 'application/octet-stream', 'binary');
}


/** Lê só o prefixo do CLOB necessário para o popup. */
export async function readLobPreview(
  entry: LobEntry,
  settings: LobIoSettings = {},
): Promise<LobPreview> {
  if (entry.kind === 'BLOB') {
    throw new Error('BLOB não tem preview de texto; use o download.');
  }

  const max = clamp(settings.previewMaxChars ?? LOB_PREVIEW_MAX_CHARS, 1, LOB_PREVIEW_MAX_CHARS);
  const knownSize = Math.max(0, Number(entry.size) || 0);
  let raw = '';

  if (entry.text != null) {
    raw = entry.text.slice(0, max + 1);
  } else if (entry.lob) {
    const value = await getLobData(entry, 1, max + 1);
    if (value == null) {
      if (knownSize > 0) throw new Error(LOB_EXPIRED_MESSAGE);
      raw = '';
    } else {
      raw = String(value);
      if (knownSize > 0 && raw.length === 0) throw new Error(LOB_EXPIRED_MESSAGE);
    }
  }

  /* OCI pode devolver exatamente `max` unidades quando o próximo caractere é
     um par surrogate que não cabe no range. Nesse caso `raw.length > max` é
     falso, mas `knownSize > raw.length` prova que ainda há conteúdo. */
  const truncated =
    raw.length > max || (knownSize > 0 ? raw.length < knownSize : raw.length >= max);
  let text = truncated ? raw.slice(0, max) : raw;
  /* Não devolve metade de um par surrogate; o próximo caractere é descartado. */
  if (truncated && text.length && isHighSurrogate(text.charCodeAt(text.length - 1))) {
    text = text.slice(0, -1);
  }

  return {
    kind: entry.kind,
    text,
    mime: detectTextMime(text),
    size: entry.size,
    truncated,
  };
}

function textMimeFromBytes(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, 4096))
    .replace(/^\uFEFF/, '');
  return detectTextMime(text);
}

/** Mimetype para o nome do arquivo; lê no máximo 8 KiB de BLOB. */
export async function sniffLobMime(entry: LobEntry): Promise<string> {
  if (entry.text != null) return detectTextMime(entry.text.slice(0, 4096));
  if (entry.buffer) {
    return (
      detectBinaryMime(entry.buffer) ??
      (looksLikeText(entry.buffer) ? textMimeFromBytes(entry.buffer) : 'application/octet-stream')
    );
  }

  if (entry.lob) {
    if (entry.kind === 'BLOB') {
      const head = await getLobData(entry, 1, LOB_SNIFF_SAMPLE_BYTES + 1);
      if (head == null) {
        if (entry.size > 0) throw new Error(LOB_EXPIRED_MESSAGE);
        return 'application/octet-stream';
      }
      const bytes = Buffer.isBuffer(head) ? head : Buffer.from(head ?? []);
      if (entry.size > 0 && bytes.length === 0) throw new Error(LOB_EXPIRED_MESSAGE);
      return (
        detectBinaryMime(bytes) ??
        (looksLikeText(bytes) ? textMimeFromBytes(bytes) : 'application/octet-stream')
      );
    }
    const head = await getLobData(entry, 1, 512);
    if (head == null) {
      if (entry.size > 0) throw new Error(LOB_EXPIRED_MESSAGE);
      return 'text/plain';
    }
    const text = String(head);
    if (entry.size > 0 && text.length === 0) throw new Error(LOB_EXPIRED_MESSAGE);
    return detectTextMime(text);
  }

  return entry.kind === 'BLOB' ? 'application/octet-stream' : 'text/plain';
}

/** Grava todos os bytes, respeitando escritas parciais do FileHandle. */
export async function writeAllBytes(data: Buffer, write: WriteBytes): Promise<number> {
  let offset = 0;
  while (offset < data.length) {
    const written = await write(data, offset, data.length - offset);
    if (!Number.isInteger(written) || written <= 0) {
      throw new Error('Falha ao gravar o arquivo (escrita vazia).');
    }
    offset += written;
  }
  return data.length;
}

async function writeBuffer(handle: fs.promises.FileHandle, buffer: Buffer): Promise<number> {
  return writeAllBytes(buffer, async (chunk, offset, length) => {
    const result = await handle.write(chunk, offset, length);
    return result.bytesWritten;
  });
}

async function writeText(handle: fs.promises.FileHandle, text: string): Promise<number> {
  const buffer = Buffer.from(text, 'utf8');
  await writeBuffer(handle, buffer);
  return buffer.length;
}

/**
 * Grava o LOB no caminho escolhido. Usa um arquivo temporário irmão e só faz
 * rename depois de fechar/validar: uma falha nunca destrói o arquivo original.
 */
export async function writeLobFile(
  filePath: string,
  entry: LobEntry,
  settings: LobIoSettings = {},
): Promise<{ bytes: number }> {
  const tempPath = `${filePath}.${randomUUID()}.part`;
  const handle = await fs.promises.open(tempPath, 'w');
  let bytes = 0;
  let ok = false;
  let closed = false;

  try {
    if (entry.text != null) {
      bytes = await writeText(handle, entry.text);
    } else if (entry.buffer) {
      bytes = await writeBuffer(handle, entry.buffer);
    } else if (entry.lob) {
      if (entry.kind === 'BLOB') {
        const chunkSize = clamp(settings.blobChunkBytes ?? LOB_BLOB_CHUNK_BYTES, 1, 64 * 1024 * 1024);
        let offset = 1;
        let streamed = 0;
        while (entry.size <= 0 || offset <= entry.size) {
          const chunk = await getLobData(entry, offset, chunkSize);
          if (chunk == null) {
            if (entry.size > 0) throw new Error(LOB_EXPIRED_MESSAGE);
            break;
          }
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk ?? []);
          if (!buf.length) {
            if (entry.size > 0 && offset <= entry.size) throw new Error(LOB_EXPIRED_MESSAGE);
            break;
          }
          streamed += await writeBuffer(handle, buf);
          offset += buf.length;
          if (entry.size > 0 && streamed >= entry.size) break;
        }
        if (entry.size > 0 && streamed < entry.size) throw new Error(LOB_EXPIRED_MESSAGE);
        bytes = streamed;
      } else {
        const chunkChars = clamp(
          settings.clobChunkChars ?? LOB_CLOB_CHUNK_CHARS,
          1,
          4 * 1024 * 1024,
        );
        let offset = 1;
        let consumed = 0;
        let carry = '';
        while (entry.size <= 0 || offset <= entry.size) {
          const rawChunk = await getLobData(entry, offset, chunkChars);
          if (rawChunk == null) {
            if (entry.size > 0) throw new Error(LOB_EXPIRED_MESSAGE);
            break;
          }
          const chunk = String(rawChunk);
          if (!chunk) {
            if (entry.size > 0 && offset <= entry.size) throw new Error(LOB_EXPIRED_MESSAGE);
            break;
          }
          let text = carry + chunk;
          carry = '';
          if (text.length && isHighSurrogate(text.charCodeAt(text.length - 1))) {
            carry = text.slice(-1);
            text = text.slice(0, -1);
          }
          if (text) {
            bytes += await writeText(handle, text);
          }
          consumed += chunk.length;
          offset += chunk.length;
          if (entry.size > 0 && consumed >= entry.size) break;
        }
        if (carry) {
          bytes += await writeText(handle, carry);
        }
        if (entry.size > 0 && consumed < entry.size) throw new Error(LOB_EXPIRED_MESSAGE);
      }
    }

    /* close() também descarrega o arquivo: uma falha aqui não pode virar
       "download concluído". Só depois do close o rename substitui o alvo. */
    await handle.close();
    closed = true;
    await fs.promises.rename(tempPath, filePath);
    ok = true;
    return { bytes };
  } finally {
    if (!closed) {
      try {
        await handle.close();
      } catch {
        /* a falha original é mais útil */
      }
    }
    if (!ok) {
      try {
        await fs.promises.unlink(tempPath);
      } catch {
        /* temporário já removido/inexistente */
      }
    }
  }
}

/** Leitura integral usada só por DDL/metadados pequenos (DBMS_METADATA). */
export async function readLobText(value: unknown): Promise<string> {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof (value as any).getData === 'function') {
    return String((await (value as any).getData()) ?? '');
  }
  return String(value);
}
