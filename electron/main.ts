import { app, dialog } from 'electron';
import fs from 'node:fs';
import { migrateUserDataDir } from './userDataMigration';
import { setOracleClientState } from './connectionRuntime';
import { closeSessions } from './sessionLifecycle';
import { resultCursors, sessions, withSessionOp } from './oracleSessions';
import { closeMetadataSession, metadataSessions } from './explorerService';
import { closeAllDebugs, debugRegistry, setSuppressDebugLeakCheck } from './debug/debugMain';
import { shutdownSequence } from './debug/robustness';
import {
  getMainWindow,
  getQuitCommitSessions,
  getQuitTxDecision,
  isQuitting,
  setQuitCommitSessions,
  setQuitTxDecision,
  setQuitting,
} from './appState';
import {
  createWindow,
  ensureLinuxLibraryPath,
  installApplicationMenu,
  installFileLogger,
  startOracleClient,
} from './appShell';
import { closeAllSqlWatchers } from './sqlFilesIpc';
import './executionIpc';
import './explainPlan';
import './editIpc';
import './oracleMetadataIpc';
import './sessionOpsIpc';
import './invalidObjectsIpc';
import './explorerIpc';
import './jobActionsIpc';
import './codeAssistantIpc';
import './compileIpc';
import './connectionsIpc';

/* O app é iniciado em dev como `electron dist-electron/main.js`, sem carregar o
   package.json; sem nome explícito, o Electron usaria "Electron" e um userData
   diferente do app empacotado (perdendo connections.json). Fixa o mesmo diretório
   em dev e produção. */
app.setName('octobase');

/* Preserva connections.json e demais dados do rebrand: se o userData antigo
   (query-craft/QueryCraft) existe e o novo ainda não, renomeia uma única vez.
   Roda antes de whenReady; nunca sobrescreve um octobase existente. */
try {
  const { migratedFrom } = migrateUserDataDir(app.getPath('appData'), {
    exists: candidate => fs.existsSync(candidate),
    rename: (from, to) => fs.renameSync(from, to),
  });
  if (migratedFrom) console.info(`[octobase] userData migrado de ${migratedFrom}`);
} catch (error) {
  console.warn('[octobase] não foi possível migrar o userData legado; seguindo com o novo.', error);
}

/* O modo é sempre thick (PRD-003). A inicialização acontece em app.whenReady,
   antes de criar a janela e antes de qualquer IPC de conexão. Não existe flag
   de modo nem fallback para thin. */


/* Uma única instância: duas cópias escrevem no mesmo connections.json e no
   mesmo .tmp (última gravação vence). A segunda apenas foca a janela existente. */
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  const win = getMainWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(async () => {
  installFileLogger();
  // No Linux, o re-exec garante o LD_LIBRARY_PATH antes do loader carregar o
  // client; a segunda instância segue para o init normal.
  if (await ensureLinuxLibraryPath()) return;
  // `app.getPath('userData')` só é confiável depois de ready; o client vem antes
  // de createWindow para que nenhum IPC consiga conectar em thin.
  try {
    setOracleClientState(startOracleClient());
  } catch (error: any) {
    /* Qualquer exceção fora do init (fs, types, paths) ainda precisa deixar o
       editor abrir com diagnóstico — nunca um processo sem banner. */
    const message = error?.message ?? String(error);
    console.error(`[oracle] startup inesperado: ${message}`);
    setOracleClientState({
      ok: false,
      code: 'E_ORACLE_CLIENT_STARTUP',
      message: `Falha inesperada ao preparar o Oracle Instant Client.\n\nDetalhe: ${message}`,
      libDir: '',
      configDir: '',
      missing: [],
      expected: [],
    });
  }
  try {
    createWindow();
    installApplicationMenu();
  } catch (error: any) {
    const message = error?.stack ?? String(error);
    console.error(`[startup] createWindow failed: ${message}`);
    dialog.showErrorBox(
      'Falha ao abrir a janela do OctoBase',
      `A janela principal não pôde ser criada.\n\nDetalhe: ${error?.message ?? error}`,
    );
    app.quit();
  }
  /* O diálogo de falha é modal; ele é pedido pelo renderer depois que o banner
     já está montado (PRD-003 §4.2), para o status nunca ficar preso atrás dele. */
});
app.on('window-all-closed', () => {
  closeAllSqlWatchers();
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => closeAllSqlWatchers());

/* Encerramento do app: encerra os debugs (abort + teto) e derruba as sessões de
   execução, para não deixar conexões penduradas no servidor Oracle
   (CONNECTIONS.md §8). O debug vem primeiro: DETACH_SESSION depende do alvo vivo. */

app.on('before-quit', event => {
  if (isQuitting() || (!sessions.size && !debugRegistry.size)) return;
  /* §1.1: fechar a aplicação com transação aberta pergunta Commit/Rollback/Ask
     antes de qualquer teardown. O diálogo é nativo para funcionar mesmo com o
     renderer travado. */
  const dirty = [...sessions.values()].filter(session => session.txDirty);
  if (dirty.length && !getQuitTxDecision()) {
    const win = getMainWindow();
    const parent = win && !win.isDestroyed() ? win : undefined;
    const options = {
      type: 'question' as const,
      title: 'Transações abertas',
      message: `${dirty.length} sessão(ões) com alterações não commitadas.`,
      detail: 'O que fazer antes de sair? Sessões sem resposta sofrerão rollback.',
      buttons: ['Commit e sair', 'Rollback e sair', 'Cancelar'],
      defaultId: 2,
      cancelId: 2,
      noLink: true,
    };
    const choice = parent
      ? dialog.showMessageBoxSync(parent, options)
      : dialog.showMessageBoxSync(options);
    if (choice === 2) {
      event.preventDefault();
      return;
    }
    setQuitTxDecision(choice === 0 ? 'commit' : 'rollback');
    setQuitCommitSessions(choice === 0 ? dirty : []);
  }
  event.preventDefault();
  setQuitting(true);
  setSuppressDebugLeakCheck(true);
  /* PRD-006/FR-4: debugs primeiro (DETACH depende do alvo vivo), depois as
     sessões; cada fase tem teto de 3 s e falha individual não pula a outra. */
  void shutdownSequence({
    abortDebugs: () => closeAllDebugs(),
    closeSessions: async () => {
      const list = [...sessions.values()];
      /* Quem escolheu "Commit e sair" no diálogo nativo: aplica na própria
         sessão da aba, antes do close (o close faz rollback do restante). */
      const pendingCommit = getQuitCommitSessions();
      if (pendingCommit.length) {
        const toCommit = pendingCommit.filter(session => sessions.has(session.id));
        setQuitCommitSessions([]);
        await Promise.allSettled(
          toCommit.map(session =>
            withSessionOp(session, async () => {
              try {
                await session.conn.commit();
                session.txDirty = false;
              } catch (e: any) {
                console.warn(`[shutdown] commit da sessão ${session.id} falhou:`, e?.message ?? e);
              }
            }),
          ),
        );
      }
      /* Passa pela fila: um post em voo termina antes do close. */
      await closeSessions(list);
      /* Segurança: cursor sem sessão viva (hot reload/caminho de erro). */
      await resultCursors.closeAll();
      /* Segurança: metadata de conexões que não tinham mais abas. */
      await Promise.allSettled(
        [...metadataSessions.keys()].map(connectionId => closeMetadataSession(connectionId)),
      );
      return list.length;
    },
    timeoutMs: 3000,
    log: (line: string) => console.log(line),
  }).finally(() => app.quit());
});
