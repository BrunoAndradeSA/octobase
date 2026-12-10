/* Exportação dos resultados da grade.
 *
 * Formatos implementados: CSV, JSON, XML e HTML. A escolha é uma decisão local
 * do OctoBase (registrada em docs/GUIDELINES.md).
 *
 * O arquivo é escrito incrementalmente: uma linha por vez, com backpressure do
 * stream. Nunca montamos o documento inteiro em memória. Os valores chegam
 * sanitizados do renderer (Date → ISO, RAW → hex, NULL → null).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { finished } from 'node:stream/promises';
import { isLobRef } from './lobContent';

export const EXPORT_FORMATS = ['csv', 'json', 'xml', 'html'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_META: Record<ExportFormat, { extension: string; label: string }> = {
  csv: { extension: 'csv', label: 'CSV' },
  json: { extension: 'json', label: 'JSON' },
  xml: { extension: 'xml', label: 'XML' },
  html: { extension: 'html', label: 'HTML' },
};

export type ResultExportPayload = {
  format: ExportFormat;
  columns: string[];
  rows: Iterable<Record<string, unknown>> | AsyncIterable<Record<string, unknown>>;
  /** CSV: cabeçalho com os nomes das colunas (default: true). */
  includeHeader?: boolean;
};

export type ResultExportSummary = {
  rows: number;
  bytes: number;
};

export type ResultExportOptions = {
  /** Aborta a escrita e remove o `.part`; usado pelo botão Cancelar. */
  signal?: AbortSignal;
  /** Progresso por linha, com bytes já escritos. */
  onProgress?: (rows: number, bytes: number) => void;
};

export function isExportFormat(value: unknown): value is ExportFormat {
  return typeof value === 'string' && (EXPORT_FORMATS as readonly string[]).includes(value);
}

/** Nome sugerido no diálogo nativo: data/hora local, sem caracteres inválidos. */
export function defaultExportFileName(format: ExportFormat, date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `octobase-resultado-${stamp}.${EXPORT_META[format].extension}`;
}

/** Se o usuário apagar a extensão, o filtro escolhido continua valendo. */
export function ensureExportExtension(filePath: string, format: ExportFormat): string {
  return path.extname(filePath) ? filePath : `${filePath}.${EXPORT_META[format].extension}`;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  /* Última barreira do main: token nunca vai para o arquivo. */
  if (isLobRef(value)) return `<${value.kind}>`;
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/* --------------------------------- CSV ---------------------------------- */

/** Número “de verdade” (inclui notação localizada) não é fórmula. */
const NUMERIC_TEXT = /^[+-]?(?:\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/;
function csvCell(value: unknown): string {
  let text = cellText(value);
  /* CSV injection: Excel/LibreOffice interpretam =, +, - e @ como início de
     fórmula. Prefixar com apóstrofo força texto. Números negativos/locais
     legítimos ficam intactos para não virar string no consumo do arquivo. */
  if (/^[=@]/.test(text) || (/^[+-]/.test(text) && !NUMERIC_TEXT.test(text))) {
    text = `'${text}`;
  }
  // RFC 4180: aspas duplicadas dentro de campo citado; espaços nas bordas também
  // são citados para não sumirem ao abrir em planilhas.
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/* --------------------------------- JSON --------------------------------- */

function jsonRow(row: Record<string, unknown>, columns: string[]): Record<string, unknown> {
  // null-prototype evita que um alias chamado "__proto__" mexa no objeto.
  const out: Record<string, unknown> = Object.create(null);
  for (const column of columns) {
    const value = row[column];
    out[column] = isLobRef(value)
      ? `<${value.kind}>`
      : value === undefined
        ? null
        : value;
  }
  return out;
}

/* ---------------------------------- XML --------------------------------- */

/** Nome de elemento XML válido; o nome original vai em `name` quando muda. */
function xmlName(column: string): string {
  const cleaned = String(column)
    .replace(/[^\p{L}\p{N}_.-]/gu, '_')
    .replace(/^[^\p{L}_]+/u, prefix => `_${prefix}`.replace(/[^\p{L}\p{N}_.-]/gu, '_'));
  return cleaned || 'COLUMN';
}

function xmlEscape(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/* --------------------------------- HTML --------------------------------- */

const HTML_STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 28px;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: #211d2b;
    background: #f7f5fb;
  }
  main { max-width: 1400px; margin: 0 auto; }
  header { margin-bottom: 16px; }
  h1 { margin: 0 0 4px; font-size: 18px; font-weight: 650; letter-spacing: -0.01em; }
  .meta { margin: 0; color: #6d6580; font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .table-wrap { overflow: auto; border: 1px solid #ded8ea; border-radius: 10px; background: #fff; }
  table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 13px; }
  thead th {
    position: sticky; top: 0;
    padding: 9px 12px;
    text-align: left;
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: #6d6580;
    background: #fbfaff;
    border-bottom: 1px solid #ded8ea;
    white-space: nowrap;
  }
  tbody td { padding: 7px 12px; border-bottom: 1px solid #eee9f6; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #fbfaff; }
  tbody tr:last-child td { border-bottom: 0; }
  td.num { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
  td.null { color: #9b92ad; font: italic 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  td.text { white-space: pre-wrap; overflow-wrap: anywhere; }
  footer { margin-top: 12px; color: #8a819b; font: 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  @media (prefers-color-scheme: dark) {
    body { color: #ece8f4; background: #14111c; }
    .meta, thead th { color: #a79db9; }
    .table-wrap { background: #1b1725; border-color: #322b42; }
    thead th { background: #221d2e; border-bottom-color: #322b42; }
    tbody td { border-bottom-color: #2a2438; }
    tbody tr:nth-child(even) td { background: #1e1929; }
    td.null { color: #7f7591; }
    footer { color: #8a819b; }
  }
`;

function htmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlCell(value: unknown): string {
  if (value === null || value === undefined) return '<td class="null">NULL</td>';
  const text = cellText(value);
  if (typeof value === 'number') return `<td class="num">${htmlEscape(text)}</td>`;
  return `<td class="text">${htmlEscape(text)}</td>`;
}

/* ------------------------------- Escrita -------------------------------- */

type WriteChunk = (chunk: string) => Promise<void>;

type RowHook = () => void;

async function writeCsv(
  write: WriteChunk,
  payload: ResultExportPayload,
  onRow?: RowHook,
): Promise<void> {
  const { columns, rows, includeHeader = true } = payload;
  if (includeHeader && columns.length) {
    await write(`${columns.map(csvCell).join(',')}\r\n`);
  }
  for await (const row of rows) {
    await write(`${columns.map(column => csvCell(row[column])).join(',')}\r\n`);
    onRow?.();
  }
}

async function writeJson(
  write: WriteChunk,
  payload: ResultExportPayload,
  onRow?: RowHook,
): Promise<void> {
  const { columns, rows } = payload;
  await write('[\n');
  let first = true;
  for await (const row of rows) {
    const text = JSON.stringify(jsonRow(row, columns), null, 2) ?? 'null';
    const indented = text.replace(/^/gm, '  ');
    await write(`${first ? '' : ',\n'}${indented}`);
    first = false;
    onRow?.();
  }
  await write(first ? ']\n' : '\n]\n');
}

async function writeXml(
  write: WriteChunk,
  payload: ResultExportPayload,
  onRow?: RowHook,
): Promise<void> {
  const { columns, rows } = payload;
  await write('<?xml version="1.0" encoding="UTF-8"?>\n<ROWSET>\n');
  for await (const row of rows) {
    let chunk = '  <ROW>\n';
    for (const column of columns) {
      const tag = xmlName(column);
      const nameAttr = tag === column ? '' : ` name="${xmlEscape(column)}"`;
      const value = row[column];
      if (value === null || value === undefined) {
        // `null="true"` distingue NULL de string vazia sem exigir namespace xsi.
        chunk += `    <${tag}${nameAttr} null="true"/>\n`;
      } else {
        chunk += `    <${tag}${nameAttr}>${xmlEscape(cellText(value))}</${tag}>\n`;
      }
    }
    chunk += '  </ROW>\n';
    await write(chunk);
    onRow?.();
  }
  await write('</ROWSET>\n');
}

async function writeHtml(
  write: WriteChunk,
  payload: ResultExportPayload,
  onRow?: RowHook,
): Promise<void> {
  const { columns, rows } = payload;
  const generatedAt = new Date();
  const headerCells = columns.map(column => `<th scope="col">${htmlEscape(column)}</th>\n`).join('');
  await write('<!DOCTYPE html>\n<html lang="pt-BR">\n<head>\n');
  await write('<meta charset="utf-8">\n');
  await write('<meta name="viewport" content="width=device-width, initial-scale=1">\n');
  await write('<meta name="generator" content="OctoBase">\n');
  await write('<title>Resultado da consulta — OctoBase</title>\n');
  await write(`<style>${HTML_STYLE}</style>\n</head>\n<body>\n<main>\n<header>\n`);
  await write('<h1>Resultado da consulta</h1>\n');
  await write(
    `<p class="meta">${columns.length} coluna(s) · ` +
      `gerado em ${htmlEscape(generatedAt.toLocaleString('pt-BR'))}</p>\n`,
  );
  await write('</header>\n<div class="table-wrap">\n<table>\n<thead>\n<tr>\n');
  await write(headerCells);
  await write('</tr>\n</thead>\n<tbody>\n');
  let count = 0;
  for await (const row of rows) {
    let chunk = '<tr>\n';
    for (const column of columns) chunk += `${htmlCell(row[column])}\n`;
    chunk += '</tr>\n';
    await write(chunk);
    count += 1;
    onRow?.();
  }
  await write('</tbody>\n</table>\n</div>\n');
  await write(
    `<footer>Exportado pelo OctoBase · ${count} linha(s)</footer>\n</main>\n</body>\n</html>\n`,
  );
}

async function writePayload(
  write: WriteChunk,
  payload: ResultExportPayload,
  onRow?: RowHook,
): Promise<void> {
  switch (payload.format) {
    case 'csv':
      return writeCsv(write, payload, onRow);
    case 'json':
      return writeJson(write, payload, onRow);
    case 'xml':
      return writeXml(write, payload, onRow);
    case 'html':
      return writeHtml(write, payload, onRow);
  }
}

/**
 * Grava o resultado no caminho escolhido. Padrão docs/GUIDELINES.md-356 (mesmo do
 * `writeLobFile`): grava num temporário irmão e só substitui o destino no rename
 * final. Assim uma falha no meio (disco cheio, EACCES) nunca trunca nem apaga um
 * arquivo pré-existente — só remove o `.part`.
 */
export async function writeResultFile(
  filePath: string,
  payload: ResultExportPayload,
  options: ResultExportOptions = {},
): Promise<ResultExportSummary> {
  const tempPath = `${filePath}.${randomUUID()}.part`;
  const stream = fs.createWriteStream(tempPath);
  let bytes = 0;
  let rows = 0;
  const abortError = () => {
    const error = new Error('Exportação cancelada.');
    error.name = 'AbortError';
    return error;
  };
  // O stream emite 'error' também na abertura (diretório inexistente, permissão).
  // Sem listener, o processo principal cairia; ele também rejeita a escrita em voo.
  let rejectPending: ((reason?: unknown) => void) | null = null;
  stream.on('error', error => {
    rejectPending?.(error);
    rejectPending = null;
  });

  const onAbort = () => {
    stream.destroy(abortError());
  };
  if (options.signal?.aborted) {
    stream.destroy();
    throw abortError();
  }
  options.signal?.addEventListener('abort', onAbort, { once: true });

  const write: WriteChunk = chunk =>
    new Promise<void>((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(abortError());
        return;
      }
      bytes += Buffer.byteLength(chunk, 'utf8');
      rejectPending = reject;
      try {
        stream.write(chunk, 'utf8', error => {
          rejectPending = null;
          if (error) reject(error);
          else resolve();
        });
      } catch (error) {
        rejectPending = null;
        reject(error);
      }
    });

  try {
    await writePayload(write, payload, () => {
      rows += 1;
      options.onProgress?.(rows, bytes);
    });
    stream.end();
    await finished(stream);
    /* Só substitui o destino depois de o temporário estar íntegro e fechado. */
    await fs.promises.rename(tempPath, filePath);
    return { rows, bytes };
  } catch (error) {
    stream.destroy();
    try {
      await finished(stream);
    } catch {
      /* o erro original é mais útil */
    }
    try {
      fs.unlinkSync(tempPath);
    } catch {
      /* temporário já removido/inexistente */
    }
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
}
