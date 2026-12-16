/* Harness CDP/Electron compartilhado pelos smokes E2E (M1).
 * Centraliza launch, env do Instant Client, política de stop (SIGTERM→SIGKILL),
 * espera de target/condição e o cliente CDP com coleta de erros do renderer.
 * Sem dependências além do Node — scripts CJS e ESM podem importar. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function waitFor(fn, timeoutMs = 20000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await fn();
    } catch {
      last = null;
    }
    if (last) return last;
    await sleep(intervalMs);
  }
  return last;
}

/** Pasta do Instant Client que o app usaria neste host. */
export function resolveClientDir(root) {
  const override = String(
    process.env.OCTOBASE_CLIENT_LIB_DIR ?? process.env.ORACLE_CLIENT_LIB_DIR ?? '',
  ).trim();
  if (override) return override;
  return path.join(root, 'vendor', 'instantclient', `${process.platform}-${process.arch}`);
}

/** Ambiente do Electron com o cliente thick na frente do LD_LIBRARY_PATH. */
export function electronEnv(root, { env = {}, clientDir = resolveClientDir(root) } = {}) {
  const merged = {
    ...process.env,
    ...env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    OCTOBASE_CLIENT_REEXEC: '1',
  };
  if (clientDir) {
    const current = String(merged.LD_LIBRARY_PATH ?? '').split(':').filter(Boolean);
    merged.LD_LIBRARY_PATH = [clientDir, ...current.filter(entry => entry !== clientDir)].join(':');
  }
  return merged;
}

export async function waitForTarget(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find(
          target => target.type === 'page' && /index\.html|file:/.test(target.url),
        );
        if (page?.webSocketDebuggerUrl) return page;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  const detail = lastError?.message ? ` (${lastError.message})` : '';
  throw new Error(
    `CDP não ficou pronto na porta ${port} em ${timeoutMs} ms${detail}; ` +
      'verifique se outro OctoBase/Electron está aberto (lock de instância única)',
  );
}

export class Cdp {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', event => reject(new Error(String(event?.message ?? 'ws'))));
    });
    this.ws.addEventListener('message', event => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.id) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message || 'CDP error'));
        else entry.resolve(message.result);
        return;
      }
      if (message.method === 'Runtime.exceptionThrown') {
        const text =
          message.params?.exceptionDetails?.exception?.description ??
          message.params?.exceptionDetails?.text ??
          'exception';
        this.errors.push(String(text));
      }
      if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
        this.errors.push(String(message.params.entry.text));
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params }));
    return result;
  }

  async evaluate(expression, options = true) {
    let awaitPromise = true;
    let userGesture = true;
    if (typeof options === 'boolean') awaitPromise = options;
    else if (options && typeof options === 'object') {
      if ('awaitPromise' in options) awaitPromise = Boolean(options.awaitPromise);
      if ('userGesture' in options) userGesture = Boolean(options.userGesture);
    }
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text ||
          'evaluate exception',
      );
    }
    return result.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* já fechado */
    }
  }
}

/** Sobe o binário real do Electron com os mesmos flags dos smokes. */
export function spawnElectron({
  root,
  electronBin,
  port,
  main = '.',
  userDataDir = null,
  args = [],
  env = {},
  clientDir,
  logLimit = 300,
}) {
  const electronArgs = [
    main,
    `--remote-debugging-port=${port}`,
    ...(userDataDir ? [`--user-data-dir=${userDataDir}`] : []),
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    ...args,
  ];
  const child = spawn(electronBin, electronArgs, {
    cwd: root,
    env: electronEnv(root, { env, clientDir }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', chunk => {
      log.push(String(chunk));
      if (log.length > logLimit) log.shift();
    });
  }
  child.__log = log;
  return { child, log };
}

export async function stopElectron(child, timeoutMs = 5000) {
  if (!child || child.exitCode != null) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + timeoutMs;
  while (child.exitCode == null && Date.now() < deadline) await sleep(100);
  if (child.exitCode == null) child.kill('SIGKILL');
}

export function assertClientPresent(root) {
  const dir = resolveClientDir(root);
  if (process.platform === 'linux' && !fs.existsSync(path.join(dir, 'libclntsh.so'))) {
    throw new Error(`Instant Client não encontrado em ${dir}`);
  }
  return dir;
}
