/* IPC de edição in-cell e LOBs sob demanda: postCell (ROWID/FOR UPDATE),
   upload de BLOB, preview/leitura e gravação de CLOB/BLOB. Extraído do
   main.ts no G1. */
import { app, dialog } from 'electron';
import type { OpenDialogOptions, SaveDialogOptions } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import oracledb from 'oracledb';
import { handleIpc } from './ipcRegistry';
import { dialogWindow } from './ipcUi';
import {
  blobFileRegistry,
  editRegistry,
  sessionOf,
  sessions,
  withSessionOp,
  type OracleSession,
} from './oracleSessions';
import { EditExpiredError } from './editRegistry';
import {
  buildBlobUpdate,
  buildRefreshSelect,
  buildUpdate,
  validateEditValue,
  CLOB_EDIT_MAX_CHARS,
} from './editValues';
import { BLOB_FILE_MAX_BYTES } from './blobFiles';
import type { EditColumn, EditPlan, PostCellRequest, PostCellResult } from './editTypes';
import {
  extensionForMime,
  LOB_BLOB_PREVIEW_MAX_BYTES,
  suggestedLobFileName,
  type LobRef,
} from './lobContent';
import { lobRegistry, type LobEntry } from './lobRegistry';
import {
  LOB_EXPIRED_MESSAGE,
  LOB_PREVIEW_MAX_CHARS,
  readBlobPreview,
  readLobPreview,
  sniffLobMime,
  writeLobFile,
} from './lob-io';
import { sanitizeRows } from './rowSanitize';
import { numberTextFetcher } from './numberFetchers';
import { quoteIdent } from './objectCatalog';

/* LOB sob demanda — o renderer recebe só descritores. `lobRead` devolve o
   prefixo do CLOB para o popup; `lobSave` grava BLOB/CLOB em chunks no main. */
type LobReadRequest = {
  sessionId?: unknown;
  token?: unknown;
  maxChars?: unknown;
};

type LobSaveRequest = {
  sessionId?: unknown;
  token?: unknown;
  editId?: unknown;
  rowId?: unknown;
  column?: unknown;
  row?: unknown;
};

function lobEntryOf(request: { sessionId?: unknown; token?: unknown }) {
  const sessionId = String(request?.sessionId ?? '');
  const token = String(request?.token ?? '');
  sessionOf(sessionId);
  const entry = lobRegistry.get(sessionId, token);
  if (!entry) throw new Error(LOB_EXPIRED_MESSAGE);
  return entry;
}


/* -------------------- Edição in-cell (FOR UPDATE / ROWID) -------------------- */

async function fetchLobByRowId(
  session: OracleSession,
  plan: EditPlan,
  resultColumn: string,
  rowId: string,
): Promise<{ entry: LobEntry; ref: LobRef } | null> {
  const column = plan.columns[resultColumn];
  if (!column || (column.kind !== 'clob' && column.kind !== 'blob')) {
    throw new Error('A coluna não é um LOB editável.');
  }
  const r = await session.conn.execute(
    `select ${quoteIdent(column.base)} as "QC_LOB"
       from ${quoteIdent(plan.table.owner)}.${quoteIdent(plan.table.table)}
      where rowid = :rid`,
    { rid: rowId },
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  const value = (r.rows as any[])?.[0]?.QC_LOB;
  if (value == null) return null;
  const kind =
    column.kind === 'blob'
      ? 'BLOB'
      : column.nativeType.toUpperCase().startsWith('NCLOB')
        ? 'NCLOB'
        : 'CLOB';
  const ref = lobRegistry.register(session.id, kind, value);
  if (!ref) throw new Error('Não foi possível registrar o LOB atualizado.');
  const entry = lobRegistry.get(session.id, ref.__qcLob);
  if (!entry) throw new Error(LOB_EXPIRED_MESSAGE);
  return { entry, ref };
}

async function resolveLobEntry(
  session: OracleSession,
  request: { token?: unknown; editId?: unknown; rowId?: unknown; column?: unknown },
): Promise<LobEntry> {
  if (request?.token) {
    return lobEntryOf({ sessionId: session.id, token: request.token });
  }
  const editId = String(request?.editId ?? '');
  const rowId = String(request?.rowId ?? '');
  const column = String(request?.column ?? '');
  if (!editId || !rowId || !column) throw new Error('Identidade do LOB ausente.');
  const plan = editRegistry.get(editId, session.id);
  const found = await fetchLobByRowId(session, plan, column, rowId);
  if (!found) throw new Error('O LOB está nulo; nada para abrir.');
  return found.entry;
}

async function executeSingleRowUpdate(
  session: OracleSession,
  sql: string,
  binds: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await session.conn.execute(sql, binds, { autoCommit: false });
  if (Number(result.rowsAffected) !== 1) {
    return {
      ok: false,
      error: 'A linha não existe mais ou não pertence a esta transação.',
    };
  }
  return { ok: true };
}

async function refreshEditedRow(
  session: OracleSession,
  plan: EditPlan,
  edited: EditColumn,
  editedColumn: string,
  rowId: string,
): Promise<{
  row: Record<string, unknown>;
  lob?: { column: string; ref: LobRef };
  refreshWarning?: string;
}> {
  const row: Record<string, unknown> = {};
  let refreshWarning: string | undefined;
  const baseColumns: string[] = [];
  const seen = new Set<string>();
  for (const column of Object.values(plan.columns)) {
    if (!column.base || column.kind === 'clob' || column.kind === 'blob') continue;
    const key = column.base.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    baseColumns.push(column.base);
  }

  if (baseColumns.length) {
    const numberColumns = Object.values(plan.columns)
      .filter(column => column.kind === 'number' && column.base)
      .map(column => column.base);
    const sql = buildRefreshSelect(plan.table, baseColumns, rowId);
    const result = await session.conn.execute(sql, { rid: rowId }, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      ...(numberColumns.length
        ? { fetchTypeHandler: numberTextFetcher(numberColumns) }
        : {}),
    });
    const raw = (result.rows as any[])?.[0];
    if (!raw) {
      refreshWarning =
        'A linha não foi encontrada após o UPDATE; confira o resultado com uma nova execução.';
    } else {
      const sanitized = sanitizeRows([raw])[0];
      const byBase = new Map(
        Object.entries(sanitized).map(([key, value]) => [key.toUpperCase(), value]),
      );
      for (const [resultColumn, column] of Object.entries(plan.columns)) {
        if (!column.base || column.kind === 'clob' || column.kind === 'blob') continue;
        const value = byBase.get(column.base.toUpperCase());
        row[resultColumn] = value === undefined ? null : value;
      }
    }
  }

  let lob: { column: string; ref: LobRef } | undefined;
  if (edited.kind === 'clob' || edited.kind === 'blob') {
    const found = await fetchLobByRowId(session, plan, editedColumn, rowId);
    if (found) lob = { column: editedColumn, ref: found.ref };
    else row[editedColumn] = null;
  }

  return {
    row,
    ...(lob ? { lob } : {}),
    ...(refreshWarning ? { refreshWarning } : {}),
  };
}

handleIpc('results:postCell', async (_e, request: PostCellRequest) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  return withSessionOp(session, async (): Promise<PostCellResult> => {
    try {
      const plan = editRegistry.get(String(request?.editId ?? ''), session.id);
      const column = String(request?.column ?? '');
      const definition = plan.columns[column];
      if (!definition || !definition.editable) {
        return { ok: false, code: 'validation', error: 'Coluna não editável neste resultado.' };
      }
      const rowId = String(request?.rowId ?? '');
      if (!rowId) {
        return { ok: false, code: 'validation', error: 'ROWID da linha ausente.' };
      }

      const value = request?.value;
      const fileValue =
        value && typeof value === 'object' && 'fileToken' in value
          ? value
          : null;

      if (fileValue) {
        if (definition.kind !== 'blob') {
          return { ok: false, code: 'validation', error: 'Upload de arquivo só vale para BLOB.' };
        }
        const fileToken = String(fileValue.fileToken);
        let file: { path: string; name: string; size: number };
        try {
          /* peek: o token só é consumido depois do UPDATE bem-sucedido; uma
             falha de stat/stale permite tentar de novo sem reescolher. */
          file = blobFileRegistry.peek(fileToken, session.id);
        } catch (error: any) {
          return { ok: false, code: 'validation', error: String(error?.message ?? error) };
        }
        let stat: fs.Stats;
        try {
          stat = await fs.promises.stat(file.path);
        } catch {
          return { ok: false, code: 'validation', error: 'O arquivo escolhido não existe mais.' };
        }
        if (!stat.isFile()) {
          return { ok: false, code: 'validation', error: 'O caminho escolhido não é um arquivo.' };
        }
        if (stat.size > BLOB_FILE_MAX_BYTES) {
          return { ok: false, code: 'validation', error: 'Arquivo excede o limite de 512 MiB.' };
        }

        if (stat.size === 0) {
          const update = buildBlobUpdate(plan.table, definition, rowId, true);
          const result = await executeSingleRowUpdate(session, update.sql, update.binds);
          if (!result.ok) return { ok: false, code: 'stale', error: result.error };
        } else {
          const lob = await session.conn.createLob(oracledb.BLOB);
          try {
            await pipeline(fs.createReadStream(file.path, { highWaterMark: 4 * 1024 * 1024 }), lob);
            const update = buildBlobUpdate(plan.table, definition, rowId, false);
            const result = await executeSingleRowUpdate(session, update.sql, {
              ...update.binds,
              v: lob,
            });
            if (!result.ok) return { ok: false, code: 'stale', error: result.error };
          } finally {
            try {
              await lob.destroy();
            } catch {
              /* LOB temporário já liberado */
            }
          }
        }
        blobFileRegistry.consume(fileToken, session.id);
      } else {
        const raw = value === null || value === undefined ? null : String(value);
        const validated = validateEditValue(definition, raw);
        if (!validated.ok) {
          return { ok: false, code: 'validation', error: validated.error };
        }
        const update = buildUpdate(plan.table, definition, rowId, validated.value);
        const binds: Record<string, any> = { ...update.binds };
        if (update.lobType && 'v' in binds) {
          binds.v = {
            val: binds.v,
            type:
              update.lobType === 'nclob'
                ? oracledb.DB_TYPE_NCLOB
                : oracledb.DB_TYPE_CLOB,
          };
        }
        const result = await executeSingleRowUpdate(session, update.sql, binds);
        if (!result.ok) return { ok: false, code: 'stale', error: result.error };
      }

      session.txDirty = true;
      let refreshed: {
        row: Record<string, unknown>;
        lob?: { column: string; ref: LobRef };
        refreshWarning?: string;
      } = { row: {} };
      try {
        refreshed = await refreshEditedRow(session, plan, definition, column, rowId);
      } catch (error: any) {
        refreshed = {
          row: {},
          refreshWarning: `O valor foi gravado, mas a releitura falhou: ${String(
            error?.message ?? error,
          )}`,
        };
      }
      return {
        ok: true,
        ...(Object.keys(refreshed.row).length ? { row: refreshed.row } : {}),
        ...(refreshed.lob ? { lob: refreshed.lob } : {}),
        pendingTx: true,
        rowsAffected: 1,
        ...(refreshed.refreshWarning
          ? { refreshWarning: refreshed.refreshWarning }
          : {}),
      };
    } catch (error) {
      if (error instanceof EditExpiredError) {
        return { ok: false, code: 'expired', error: error.message };
      }
      return {
        ok: false,
        code: 'oracle',
        error: String((error as any)?.message ?? error),
      };
    }
  });
});

handleIpc('results:pickBlobFile', async (_e, request: { sessionId?: unknown; column?: unknown }) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  const column = String(request?.column ?? 'BLOB').slice(0, 80);
  const opts: OpenDialogOptions = {
    title: `Carregar arquivo para ${column}`,
    properties: ['openFile'],
  };
  const win = dialogWindow();
  const picked = win
    ? await dialog.showOpenDialog(win, opts)
    : await dialog.showOpenDialog(opts);
  if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
  const filePath = picked.filePaths[0];
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) throw new Error('O caminho escolhido não é um arquivo.');
  if (stat.size > BLOB_FILE_MAX_BYTES) {
    throw new Error('Arquivo excede o limite de 512 MiB para upload de BLOB.');
  }
  /* A aba pode ter sido fechada enquanto o diálogo nativo estava aberto; o
     closeSession já drenou o registry dela. Não cria token órfão. */
  if (!sessions.has(session.id)) {
    throw new Error('A sessão foi encerrada durante a escolha do arquivo.');
  }
  const token = blobFileRegistry.add(session.id, {
    path: filePath,
    name: path.basename(filePath),
    size: stat.size,
  });
  return {
    canceled: false,
    token,
    name: path.basename(filePath),
    size: stat.size,
  };
});

handleIpc('results:lobEditText', async (_e, request: LobReadRequest) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  return withSessionOp(session, async () => {
    const entry = await resolveLobEntry(session, request ?? {});
    return readLobPreview(entry, { previewMaxChars: CLOB_EDIT_MAX_CHARS });
  });
});

handleIpc('results:lobRead', async (_e, request: LobReadRequest) => {
  const entry = lobEntryOf(request ?? {});
  if (entry.kind === 'BLOB') throw new Error('BLOB não tem preview de texto; use o download.');
  const requested = Number(request?.maxChars);
  const maxChars =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), LOB_PREVIEW_MAX_CHARS)
      : LOB_PREVIEW_MAX_CHARS;
  return readLobPreview(entry, { previewMaxChars: maxChars });
});

handleIpc('results:lobPreview', async (_e, request: { sessionId?: unknown; token?: unknown; maxBytes?: unknown }) => {
  const entry = lobEntryOf(request ?? {});
  if (entry.kind !== 'BLOB') throw new Error('Preview binário disponível apenas para BLOB.');
  const requested = Number(request?.maxBytes);
  const maxBytes =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), LOB_BLOB_PREVIEW_MAX_BYTES)
      : LOB_BLOB_PREVIEW_MAX_BYTES;
  return readBlobPreview(entry, { previewMaxBytes: maxBytes });
});

handleIpc('results:lobSave', async (_e, request: LobSaveRequest) => {
  const session = sessionOf(String(request?.sessionId ?? ''));
  const entry = request?.token
    ? lobEntryOf(request ?? {})
    : await withSessionOp(session, () => resolveLobEntry(session, request ?? {}));
  const column = String(request?.column ?? 'LOB').slice(0, 80);
  const rowNumber = Number(request?.row);
  const row = Number.isInteger(rowNumber) && rowNumber > 0 ? rowNumber : undefined;

  /* Falha de locator precisa aparecer antes do diálogo nativo, não depois. */
  const mime = await sniffLobMime(entry);

  let dir = '';
  try { dir = app.getPath('downloads'); } catch {}
  if (!dir) dir = app.getPath('home');
  const ext = extensionForMime(mime);
  const opts: SaveDialogOptions = {
    title: `Salvar ${entry.kind} — ${column}`,
    defaultPath: path.join(dir, suggestedLobFileName(column, row, mime)),
    filters: [
      { name: ext.toUpperCase(), extensions: [ext] },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
  };
  const win = dialogWindow();
  const picked = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (picked.canceled || !picked.filePath) return { canceled: true };

  const target = path.extname(picked.filePath) ? picked.filePath : `${picked.filePath}.${ext}`;
  const summary = await writeLobFile(target, entry);
  return { canceled: false, path: target, bytes: summary.bytes, mime };
});
