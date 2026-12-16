/* Arquivos SQL da SQL Window: abrir, stat, salvar atômico e watch de alteração
   externa com push por assinante. Extraído do main.ts no G1. */
import { app, dialog, webContents } from 'electron';
import type { OpenDialogOptions, SaveDialogOptions } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { handleIpc } from './ipcRegistry';
import { dialogWindow } from './ipcUi';
import { SqlFileWatcher, createNodeSqlWatchAdapter } from './sqlWatcher';

/* Alteração externa do .sql (M10): um watcher por assinante do renderer; o push
   vai para o webContents que registrou o arquivo. */
const sqlFileWatcher = new SqlFileWatcher(
  createNodeSqlWatchAdapter(),
  (subscriberId, notice) => {
    const target = webContents.fromId(subscriberId);
    if (target && !target.isDestroyed()) target.send('files:sqlChanged', notice);
  },
);
const sqlWatchSenders = new Set<number>();

/**
 * Diálogo de primeira falha do cliente (PRD-003 §4.2). É modal e bloqueia o
 * processo principal, então **o renderer é quem pede**: assim o banner
 * persistente já está montado e pintado quando o aviso sobe, e o usuário vê a
 * causa mesmo depois de fechar o diálogo. Mostrado uma vez por sessão.
 */

// ---- Arquivos SQL (SQL Window) ----
handleIpc('files:openSql', async () => {
  const opts: OpenDialogOptions = {
    title: 'Abrir SQL',
    properties: ['openFile'],
    filters: [
      { name: 'SQL', extensions: ['sql', 'plb', 'pkb', 'prc', 'fnc', 'trg', 'txt'] },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
  };
  const win = dialogWindow();
  const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (picked.canceled || !picked.filePaths?.length) return { canceled: true };
  const file = picked.filePaths[0];
  const stat = await fs.promises.stat(file);
  if (!stat.isFile()) throw new Error('O caminho escolhido não é um arquivo.');
  if (stat.size > 20 * 1024 * 1024) throw new Error('Arquivo SQL acima do limite de 20 MiB.');
  const text = await fs.promises.readFile(file, 'utf8');
  return {
    canceled: false,
    path: file,
    name: path.basename(file),
    text,
    mtimeMs: stat.mtimeMs,
  };
});
handleIpc('files:statSql', async (_e, p: { path?: string }) => {
  const file = typeof p?.path === 'string' ? p.path.trim() : '';
  if (!file) throw new Error('Caminho do arquivo SQL não informado.');
  const stat = await fs.promises.stat(file);
  if (!stat.isFile()) throw new Error('O caminho não é um arquivo.');
  return { ok: true, mtimeMs: stat.mtimeMs, size: stat.size };
});
handleIpc('files:watchSql', (event, p: { path?: string | null }) => {
  /* Registra o sender uma única vez para limpar o watcher se a janela cair. */
  if (!sqlWatchSenders.has(event.sender.id)) {
    sqlWatchSenders.add(event.sender.id);
    event.sender.once('destroyed', () => {
      sqlWatchSenders.delete(event.sender.id);
      sqlFileWatcher.unwatch(event.sender.id);
    });
  }
  const file = typeof p?.path === 'string' ? p.path.trim() : '';
  if (!file) {
    sqlFileWatcher.unwatch(event.sender.id);
    return { ok: true };
  }
  return sqlFileWatcher.watch(event.sender.id, file);
});
handleIpc('files:saveSql', async (
  _e,
  p: { path?: string | null; text?: string; suggestedName?: string },
) => {
  const text = String(p?.text ?? '');
  if (Buffer.byteLength(text, 'utf8') > 20 * 1024 * 1024) {
    throw new Error('Arquivo SQL acima do limite de 20 MiB.');
  }
  let file = typeof p?.path === 'string' && p.path.trim() ? p.path.trim() : null;
  if (!file) {
    let dir = '';
    try { dir = app.getPath('documents'); } catch {}
    if (!dir) dir = app.getPath('home');
    const suggested = path.basename(String(p?.suggestedName ?? '').trim()) || 'query.sql';
    const opts: SaveDialogOptions = {
      title: 'Salvar SQL',
      defaultPath: path.join(dir, suggested.endsWith('.sql') ? suggested : `${suggested}.sql`),
      filters: [
        { name: 'SQL', extensions: ['sql'] },
        { name: 'Texto', extensions: ['txt'] },
      ],
    };
    const win = dialogWindow();
    const picked = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (picked.canceled || !picked.filePath) return { canceled: true };
    file = picked.filePath;
  }
  if (!path.extname(file)) file = `${file}.sql`;
  const tmp = `${file}.part`;
  try {
    await fs.promises.writeFile(tmp, text, 'utf8');
    await fs.promises.rename(tmp, file);
  } catch (error) {
    try { await fs.promises.unlink(tmp); } catch {}
    throw error;
  }
  const stat = await fs.promises.stat(file);
  /* O rename atômico do próprio save não pode gerar aviso de alteração. */
  sqlFileWatcher.markSaved(file, stat.mtimeMs);
  return { canceled: false, path: file, name: path.basename(file), mtimeMs: stat.mtimeMs };
});

export function closeAllSqlWatchers(): void {
  sqlFileWatcher.closeAll();
}
