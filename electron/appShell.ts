/* Shell do Electron: janela principal, menu, logger, estado de janela,
   página de diagnóstico, guarda de lifecycle do renderer, re-exec Linux e
   inicialização do Oracle Client thick. Extraído do main.ts no G1. */
import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import type { MenuItemConstructorOptions, WebContents } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import util from 'node:util';
import { spawn } from 'node:child_process';
import oracledb from 'oracledb';
import { isTrustedSenderUrl } from './ipcRegistry';
import { getOracleClientState, type OracleClientState } from './connectionRuntime';
import { getMainWindow, setMainWindow, isQuitting, getQuitTxDecision, setQuitTxDecision, setQuitCommitSessions } from './appState';
import { sessions, OCTOBASE_MODULE } from './oracleSessions';
import { closeSessions } from './sessionLifecycle';
import { abortAllDebugsForRenderer } from './debug/debugMain';
import {
  findEarlierClientLibrary,
  initThickClient,
  planLinuxReexec,
  resolveClientDir,
} from './oracleClient';
import { prepareOracleConfigDir } from './oracleConfig';
import { installDebugReloadGuard } from './debug/robustness';

let clientFailureDialogShown = false;

export function showClientFailureDialog(): { shown: boolean } {
  const clientState = getOracleClientState();
  if (!clientState || clientState.ok) return { shown: false };
  if (clientFailureDialogShown) return { shown: false };
  clientFailureDialogShown = true;
  const failure = clientState;
  dialog.showErrorBox(
    'Oracle Instant Client indisponível',
    [
      failure.message,
      failure.configWarning,
      `Pasta de configuração: ${failure.configDir || 'não resolvida'}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return { shown: true };
}

/** Página mínima de diagnóstico quando o renderer não carrega. Sem ela a
 *  janela fica invisível (`show: false` + `ready-to-show` que nunca dispara) e
 *  o app parece "não inicializar". */
export function startupFailurePage(url: string, detail: string): string {
  const dev = Boolean(process.env.VITE_DEV_SERVER_URL);
  const title = dev
    ? 'Servidor de desenvolvimento indisponível'
    : 'Falha ao carregar a interface';
  const hint = dev
    ? 'O Electron aponta para o Vite, mas a página não carregou. ' +
      'Verifique se `npm run dev` está rodando (porta 5173) ou use `npm run dev:electron` ' +
      'para abrir a build local sem Vite.'
    : app.isPackaged
      ? 'A instalação não contém a interface esperada. Reinstale o OctoBase ou abra um chamado com o detalhe abaixo.'
      : 'A build local da interface não carregou. Rode `npm run build` e abra o app novamente.';
  const escape = (value: string) =>
    String(value).replace(/[&<>"']/g, (ch) =>
      ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
    );
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>OctoBase — ${escape(title)}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: #0c0b12; color: #e8e5f2;
      font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    main {
      width: min(720px, calc(100vw - 48px)); padding: 28px 30px;
      border: 1px solid #332c48; border-radius: 14px; background: #151120;
      box-shadow: 0 24px 70px rgb(0 0 0 / .45);
    }
    h1 { margin: 0 0 10px; font-size: 20px; color: #f2d479; }
    p { margin: 0 0 12px; }
    code { color: #b9e3ff; }
    .detail {
      margin-top: 18px; padding: 12px 14px; border-radius: 9px;
      background: #0b0911; border: 1px solid #2b2440;
      color: #b8b0cd; font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
      white-space: pre-wrap; word-break: break-word;
    }
  </style>
</head>
<body>
  <main>
    <h1>${escape(title)}</h1>
    <p>${escape(hint)}</p>
    <div class="detail">${escape(url)}${detail ? `\n\n${escape(detail)}` : ''}</div>
  </main>
</body>
</html>`;
}

type PersistedWindowState = {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
};
export function windowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}
export function loadWindowState(): PersistedWindowState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8')) as Partial<PersistedWindowState>;
    const width = Number(raw?.width);
    const height = Number(raw?.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    if (width < 960 || height < 640) return null;
    const x = Number(raw?.x);
    const y = Number(raw?.y);
    return {
      width: Math.round(width),
      height: Math.round(height),
      ...(Number.isFinite(x) && Number.isFinite(y) ? { x: Math.round(x), y: Math.round(y) } : {}),
      maximized: Boolean(raw?.maximized),
    };
  } catch {
    return null;
  }
}
export function saveWindowState(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    const data: PersistedWindowState = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: win.isMaximized(),
    };
    const file = windowStatePath();
    const tmp = `${file}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    /* estado de janela é conveniência; nunca impede abrir/fechar */
  }
}
export function installApplicationMenu(): void {
  const about = () => {
    const client = getOracleClientState();
    void dialog.showMessageBox({
      type: 'info',
      title: 'Sobre o OctoBase',
      message: `OctoBase ${app.getVersion()}`,
      detail: [
        `Electron ${process.versions.electron}`,
        `Chromium ${process.versions.chrome}`,
        `Node ${process.versions.node}`,
        client?.ok ? `Oracle Instant Client ${client.version}` : 'Oracle Instant Client indisponível',
      ].join('\n'),
    });
  };
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: 'Arquivo', submenu: [{ role: process.platform === 'darwin' ? 'close' : 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'Exibir',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        /* Sem accelerator: F11 pertence ao Step Into do debugger. */
        {
          label: 'Tela cheia',
          click: () => {
            const win = getMainWindow();
            if (win) win.setFullScreen(!win.isFullScreen());
          },
        },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [{ label: 'Sobre o OctoBase', click: about }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
export function installFileLogger(): void {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'octobase.log');
    try {
      if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
    } catch {
      /* arquivo ainda não existe */
    }
    const stream = fs.createWriteStream(file, { flags: 'a' });
    const original = {
      log: console.log.bind(console),
      info: console.info.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
    };
    const format = (value: unknown) =>
      value instanceof Error
        ? value.stack ?? value.message
        : typeof value === 'string'
          ? value
          : util.inspect(value, { depth: 4, breakLength: 160 });
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      console[level] = (...args: unknown[]) => {
        original[level](...args);
        try {
          stream.write(`${new Date().toISOString()} [${level}] ${args.map(format).join(' ')}\n`);
        } catch {
          /* log nunca derruba o main */
        }
      };
    }
    app.once('will-quit', () => stream.end());
  } catch {
    /* sem pasta/stream: segue só no console */
  }
  process.on('unhandledRejection', reason => {
    console.error('[unhandledRejection]', reason);
  });
  process.on('uncaughtException', error => {
    console.error('[uncaughtException]', error);
  });
}
/** Reload/crash do renderer não pode deixar sessões Oracle/locks órfãos. */
export function installRendererLifecycleGuard(contents: WebContents): void {
  let loadedOnce = false;
  const closeOrphans = (reason: string) => {
    if (isQuitting()) return;
    const list = [...sessions.values()];
    if (!list.length) return;
    console.warn(`[lifecycle] renderer ${reason}: encerrando ${list.length} sessão(ões) órfã(s).`);
    void (async () => {
      /* Break primeiro: uma query presa não pode segurar o close da fila. */
      for (const session of list) {
        try {
          await session.conn.breakExecution();
        } catch {
          /* sem execução em voo */
        }
      }
      await closeSessions(list);
    })();
  };
  contents.on('did-finish-load', () => {
    loadedOnce = true;
  });
  contents.on('did-start-loading', () => {
    if (!loadedOnce) return;
    loadedOnce = false;
    closeOrphans('reload');
  });
  contents.on('render-process-gone', () => closeOrphans('crash'));
  contents.on('destroyed', () => closeOrphans('destroyed'));
}

export function createWindow() {
  const saved = loadWindowState();
  const win = new BrowserWindow({
    width: saved?.width ?? 1400,
    height: saved?.height ?? 900,
    ...(saved?.x != null && saved?.y != null ? { x: saved.x, y: saved.y } : {}),
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0c0b12',
    autoHideMenuBar: true,
    title: 'OctoBase — Oracle IDE',
    show: false,
    ...(app.isPackaged ? {} : { icon: path.join(__dirname, '../build/icon.png') }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  setMainWindow(win);
  win.on('closed', () => {
    if (getMainWindow() === win) setMainWindow(null);
  });
  if (saved?.maximized) win.once('ready-to-show', () => win.maximize());
  let stateTimer: NodeJS.Timeout | undefined;
  const scheduleState = () => {
    if (stateTimer) clearTimeout(stateTimer);
    stateTimer = setTimeout(() => saveWindowState(win), 300);
  };
  win.on('resize', scheduleState);
  win.on('move', scheduleState);
  win.on('close', event => {
    if (stateTimer) clearTimeout(stateTimer);
    saveWindowState(win);
    if (isQuitting() || getQuitTxDecision()) return;
    const dirty = [...sessions.values()].filter(session => session.txDirty);
    if (!dirty.length) return;
    /* Fechar pelo X precisa perguntar ANTES de destruir a janela. Cancelar
       mantém a janela e as sessões; Commit/Rollback segue para o shutdown. */
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: 'Transações abertas',
      message: `${dirty.length} sessão(ões) com alterações não commitadas.`,
      detail: 'O que fazer antes de fechar?',
      buttons: ['Commit e sair', 'Rollback e sair', 'Cancelar'],
      defaultId: 2,
      cancelId: 2,
      noLink: true,
    });
    if (choice === 2) return;
    setQuitTxDecision(choice === 0 ? 'commit' : 'rollback');
    if (choice === 0) setQuitCommitSessions(dirty);
    win.close();
  });
  /* Navegação: a janela só pode continuar no próprio app. Links externos vão
     para o navegador; qualquer outra navegação é negada. */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isTrustedSenderUrl(url) || url.startsWith('data:text/html')) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  installDebugReloadGuard(win.webContents, reason => {
    void abortAllDebugsForRenderer(reason);
  });
  installRendererLifecycleGuard(win.webContents);

  let shown = false;
  const showWindow = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
  };
  /* `ready-to-show` pode nunca chegar se o load falhar (Vite fora do ar,
     dist ausente, build em andamento). O teto garante que a janela apareça
     com o erro em vez de deixar o app sem interface. */
  const showFallback = setTimeout(showWindow, 5000);
  win.once('ready-to-show', () => {
    clearTimeout(showFallback);
    showWindow();
  });
  win.once('closed', () => clearTimeout(showFallback));

  win.webContents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    /* -3 = ERR_ABORTED (navegação cancelada/redirecionada), não é falha real. */
    if (!isMainFrame || code === -3) return;
    console.error(`[startup] falha ao carregar ${failedUrl}: ${code} ${description}`);
    clearTimeout(showFallback);
    const page = startupFailurePage(failedUrl, `${code}: ${description}`);
    win
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
      .catch(error => console.error(`[startup] falha ao exibir diagnóstico: ${error?.message ?? error}`));
    showWindow();
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL).catch(error => {
      /* O `did-fail-load` cobre a maior parte; ERR_ABORTED é a navegação
         original cancelada pela página de diagnóstico, não uma falha nova. */
      if (error?.code === 'ERR_ABORTED' || /ERR_ABORTED/.test(String(error?.message ?? ''))) {
        return;
      }
      console.error(`[startup] loadURL falhou: ${error?.message ?? error}`);
    });
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html')).catch(error => {
      if (error?.code === 'ERR_ABORTED' || /ERR_ABORTED/.test(String(error?.message ?? ''))) {
        return;
      }
      console.error(`[startup] loadFile falhou: ${error?.message ?? error}`);
    });
  }
}

/** No Linux, `libclntsh.so` resolve as dependências irmãs apenas se a pasta
 *  estiver **primeira** no `LD_LIBRARY_PATH` antes de o processo iniciar;
 *  alterar `process.env` depois não afeta o loader. Resolve `true` quando um
 *  re-exec foi confirmado (o processo vai morrer), `false` quando dispensado ou
 *  quando o spawn falhou — nesse caso o init continua e falha fechado. */
export function ensureLinuxLibraryPath(): Promise<boolean> {
  const resolved = resolveClientDir({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    /* Em dev o main roda de dist-electron/main.js; a raiz do projeto é um nível
       acima. Empacotado usa resourcesPath e ignora appPath. */
    appPath: path.resolve(__dirname, '..'),
    platform: process.platform,
    arch: process.arch,
    env: process.env,
  });

  const plan = planLinuxReexec({
    platform: process.platform,
    env: process.env,
    libDir: resolved.libDir,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    /* `OCTOBASE_MODULE` é o nome público do produto (também usado no
       `v$session.module`); o AppImage gerado começa com ele. */
    productName: OCTOBASE_MODULE,
  });
  if (!plan.reexec) {
    if (process.platform === 'linux') console.log(`[oracle] re-exec dispensado: ${plan.reason}`);
    return Promise.resolve(false);
  }

  return new Promise<boolean>(resolve => {
    let settled = false;
    const child = spawn(plan.execPath, process.argv.slice(1), {
      detached: true,
      stdio: 'inherit',
      env: plan.env,
      cwd: process.cwd(),
    });
    /* `app.relaunch()` não propaga `process.env` alterado, por isso o spawn
       explícito. Só saímos depois que a nova instância subiu: se o spawn
       falhar (ENOENT/EACCES), sair deixaria o usuário sem janela e sem banner. */
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      console.log(`[oracle] reiniciando com LD_LIBRARY_PATH=${resolved.libDir} (${plan.execPath})`);
      child.unref();
      resolve(true);
      app.exit(0);
    });
    child.once('error', error => {
      if (settled) return;
      settled = true;
      console.error(
        `[oracle] re-exec falhou (${error?.message ?? error}); ` +
        'init continua sem LD_LIBRARY_PATH e deve falhar com banner',
      );
      resolve(false);
    });
  });
}

/** Inicializa o thick antes de qualquer janela/IPC de conexão. */
export function startOracleClient(): OracleClientState {
  /* `TNS_ADMIN` é pasta do usuário: nunca é criada (um mkdir em montagem morta
     travaria o startup). Só `userData/oracle-config` é criada quando falta.
     Sem pasta utilizável, o init roda com os padrões do client. */
  const config = prepareOracleConfigDir({ userDataPath: app.getPath('userData'), env: process.env });
  if (config.reason) console.warn(`[oracle] configuração global: ${config.reason}`);
  const configDir = config.configDir;

  /* `NLS_LANG` não é definida nem removida pelo app: o node-oracledb thick usa
     AL32UTF8 sempre. Se o ambiente do usuário a define, registramos para o
     diagnóstico não parecer que o charset veio dela. */
  if (String(process.env.NLS_LANG ?? '').trim()) {
    console.warn(
      '[oracle] NLS_LANG está definida no ambiente; o node-oracledb thick a ignora (charset AL32UTF8)',
    );
  }

  const resolved = resolveClientDir({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    /* Mesma regra do re-exec: em dev, a raiz do projeto fica acima de
       dist-electron; empacotado usa resourcesPath/instantclient. */
    appPath: path.resolve(__dirname, '..'),
    platform: process.platform,
    arch: process.arch,
    env: process.env,
  });
  const result = initThickClient(oracledb, resolved.libDir, configDir);

  /* Conflito de `LD_LIBRARY_PATH` (AppImage re-exporta `$APPDIR/usr/lib` na
     frente do nosso): se outra pasta com `libclntsh.so` vem antes, o client
     carregado pode ser de outra Release Update. Registrado no diagnóstico. */
  const conflicting = findEarlierClientLibrary(resolved.libDir, process.platform, process.env);
  if (conflicting) {
    console.warn(
      `[oracle] outra biblioteca do Oracle Client vem antes no LD_LIBRARY_PATH: ${conflicting} ` +
      `(esperado ${resolved.libDir}); confira a versão carregada em v$version/CLIENT_VERSION`,
    );
  }
  const clientWarning = conflicting
    ? `Existe outro Oracle Client antes no LD_LIBRARY_PATH (${conflicting}). ` +
      'O cliente carregado pode não ser o 19c embarcado.'
    : undefined;

  const warnings = [config.reason, clientWarning].filter(Boolean);
  const configWarning = warnings.length ? warnings.join(' ') : undefined;

  if (result.ok) {
    console.log(
      `[oracle] thick mode enabled: ${result.version} ` +
      `(${resolved.source}: ${result.libDir}; config: ${result.configDir ?? 'padrões do client'}; pasta: ${config.dir})`,
    );
    return {
      ok: true,
      libDir: result.libDir,
      configDir: result.configDir ?? config.dir,
      version: result.version,
      source: resolved.source,
      configWarning,
    };
  }

  console.error(
    `[oracle] thick startup failed: ${result.code}: ${result.message} ` +
    `(libDir=${resolved.libDir}; configDir=${config.configDir ?? 'não usada'})`,
  );
  return {
    ok: false,
    code: result.code,
    message: result.message,
    libDir: result.libDir,
    configDir: config.dir,
    configWarning,
    missing: result.missing,
    expected: result.expected,
  };
}
