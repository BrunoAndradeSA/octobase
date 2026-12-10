/* ============================================================================
   Oracle Client thick — resolução de caminho e inicialização (PRD-003).

   O OctoBase usa thick mode global e obrigatório com o Oracle Instant Client
   Basic 19c embarcado. Não existe fallback para thin: se a inicialização
   falhar, o app abre com as conexões bloqueadas e um diagnóstico visível.

   Este módulo é puro (não importa `electron`/`vscode`) para ser testável com um
   driver falso.
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';

export const E_ORACLE_CLIENT_MISSING = 'E_ORACLE_CLIENT_MISSING';
export const E_ORACLE_CLIENT_INIT = 'E_ORACLE_CLIENT_INIT';
export const E_ORACLE_CLIENT_NOT_THICK = 'E_ORACLE_CLIENT_NOT_THICK';

export type ClientDirInput = {
  isPackaged: boolean;
  resourcesPath: string;
  appPath: string;
  platform: string;
  arch: string;
  env?: Record<string, string | undefined>;
  /** Injetável para teste: (dir, coreFile) => boolean. */
  exists?: (dir: string, coreFile: string | null) => boolean;
};

export type ClientDirResult = {
  libDir: string;
  source: 'override' | 'legacy-override' | 'packaged' | 'packaged-fallback' | 'vendor';
  platformKey: string;
};

export type ClientInitSuccess = {
  ok: true;
  libDir: string;
  configDir?: string;
  version: string;
};

export type ClientInitFailure = {
  ok: false;
  code: string;
  message: string;
  libDir: string;
  missing: string[];
  expected: string[];
};

export type ClientInitResult = ClientInitSuccess | ClientInitFailure;

export class OracleClientError extends Error {
  code: string;
  libDir: string;
  missing: string[];

  constructor(code: string, message: string, opts?: { libDir?: string; missing?: string[] }) {
    super(message);
    this.name = 'OracleClientError';
    this.code = code;
    this.libDir = opts?.libDir ?? '';
    this.missing = opts?.missing ?? [];
  }
}

/** `win32-x64` / `linux-x64` — o mesmo nome usado em vendor/instantclient. */
export function clientPlatformKey(platform: string, arch: string): string {
  return `${platform}-${arch}`;
}

/** Arquivo mínimo que o driver precisa encontrar para considerar o client válido. */
export function clientCoreFile(platform: string): string | null {
  if (platform === 'win32') return 'oci.dll';
  if (platform === 'linux') return 'libclntsh.so';
  return null;
}

/** Arquivos que o main exige para considerar o client presente.
 *  Só nomes estáveis: as bibliotecas específicas de versão (libclntsh.so.19.1,
 *  libnnz19.so, …) são conferidas pelo manifesto em `verify:instantclient`,
 *  não aqui — trocar de RU não pode exigir mexer no runtime. */
export function clientExpectedFiles(platform: string): string[] {
  const core = clientCoreFile(platform);
  return core ? [core] : [];
}

/**
 * Candidatos ao diretório do client empacotado, **em ordem de preferência**.
 *
 * Windows carrega `oci.dll` por caminho absoluto e resolve as DLLs irmãs pela
 * pasta do próprio DLL, então `resources/instantclient` basta e é o layout
 * descrito no planejamento.
 *
 * No Linux, o `AppRun` do AppImage exporta `LD_LIBRARY_PATH="$APPDIR/usr/lib"`
 * antes de o processo iniciar — é o único lugar em que o loader encontra as
 * bibliotecas irmãs **sem** re-exec. Dentro de um AppImage o caminho do pai
 * morre junto com a montagem, então reiniciar não resolve nada; por isso o
 * pacote Linux vai em `usr/lib` e ele é o primeiro candidato.
 */
export function packagedClientCandidates(resourcesPath: string, platform: string = process.platform): string[] {
  if (!resourcesPath) return [];
  const insideResources = path.join(resourcesPath, 'instantclient');
  const appDirLib = path.resolve(resourcesPath, '..', 'usr', 'lib');
  return platform === 'linux' ? [appDirLib, insideResources] : [insideResources];
}

/**
 * Resolve o diretório do Instant Client (PRD-003 FR-3/FR-4):
 * override `OCTOBASE_CLIENT_LIB_DIR` → legado `QC_ORACLE_CLIENT_LIB_DIR` →
 * legado `ORACLE_CLIENT_LIB_DIR` → empacotado (`resourcesPath/instantclient` ou `../usr/lib`) → dev
 * (`appPath/vendor/instantclient/<platform>-<arch>`).
 */
export function resolveClientDir(input: ClientDirInput): ClientDirResult {
  const env = input.env ?? {};
  const platformKey = clientPlatformKey(input.platform, input.arch);
  const core = clientCoreFile(input.platform);
  const has = (dir: string) => {
    if (!dir) return false;
    if (!core) return fs.existsSync(dir);
    return input.exists ? input.exists(dir, core) : fs.existsSync(path.join(dir, core));
  };

  const override = String(
    env.OCTOBASE_CLIENT_LIB_DIR ?? env.QC_ORACLE_CLIENT_LIB_DIR ?? '',
  ).trim();
  if (override) {
    return { libDir: path.resolve(override), source: 'override', platformKey };
  }
  const legacy = String(env.ORACLE_CLIENT_LIB_DIR ?? '').trim();
  if (legacy) {
    return { libDir: path.resolve(legacy), source: 'legacy-override', platformKey };
  }
  if (input.isPackaged) {
    /* candidatos[0] é o layout esperado daquela plataforma; se ele não existir
       (ex.: AppImage antigo com cliente em resources/), cai no outro e o
       caminho escolhido é o que vai para o banner e para o re-exec. */
    const candidates = packagedClientCandidates(input.resourcesPath, input.platform);
    const found = candidates.find(dir => has(dir));
    const libDir = found ?? candidates[0];
    const source: ClientDirResult['source'] =
      found === undefined ? 'packaged' : found === candidates[0] ? 'packaged' : 'packaged-fallback';
    return { libDir, source, platformKey };
  }
  return {
    libDir: path.join(input.appPath, 'vendor', 'instantclient', platformKey),
    source: 'vendor',
    platformKey,
  };
}

function clientVersion(oracledb: any): string {
  const version = oracledb?.oracleClientVersionString ?? oracledb?.oracleClientVersion;
  if (version == null || version === '') return 'desconhecida';
  return String(version);
}

function failureMessage(code: string, libDir: string, expected: string[], detail?: string): string {
  const files = expected.length ? expected.join(', ') : 'arquivos do Instant Client';
  const reason = detail ? `\n\nDetalhe: ${detail}` : '';
  return (
    `O OctoBase não conseguiu inicializar o Oracle Instant Client (thick mode).\n\n` +
    `Código: ${code}\n` +
    `Pasta esperada: ${libDir || '(não resolvida)'}\n` +
    `Arquivos esperados: ${files}${reason}\n\n` +
    'Correção: reinstale o OctoBase com o Instant Client incluído ou defina ' +
    'OCTOBASE_CLIENT_LIB_DIR apontando para um Oracle Instant Client Basic 19c x64. ' +
    'As conexões ficam desabilitadas; não há fallback para thin.'
  );
}

/**
 * Inicializa o driver em thick e confirma `oracledb.thin === false`.
 *
 * `NJS-090` (client já inicializado) é tratado como sucesso **somente** se o
 * driver já estiver em thick; qualquer outra falha retorna código estável.
 */
export function initThickClient(
  oracledb: any,
  libDir: string,
  configDir?: string,
  platform: string = process.platform,
): ClientInitResult {
  const dir = String(libDir ?? '').trim();
  const expected = clientExpectedFiles(platform);
  const core = clientCoreFile(platform);
  const missing: string[] = [];

  if (!dir) {
    return {
      ok: false,
      code: E_ORACLE_CLIENT_MISSING,
      message: failureMessage(E_ORACLE_CLIENT_MISSING, dir, expected, 'diretório do cliente vazio'),
      libDir: dir,
      missing: [],
      expected,
    };
  }

  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return {
      ok: false,
      code: E_ORACLE_CLIENT_MISSING,
      message: failureMessage(E_ORACLE_CLIENT_MISSING, dir, expected, 'diretório não encontrado'),
      libDir: dir,
      missing: expected,
      expected,
    };
  }

  if (core && !fs.existsSync(path.join(dir, core))) missing.push(core);
  for (const file of expected) {
    if (!missing.includes(file) && !fs.existsSync(path.join(dir, file))) missing.push(file);
  }
  if (missing.length) {
    return {
      ok: false,
      code: E_ORACLE_CLIENT_MISSING,
      message: failureMessage(E_ORACLE_CLIENT_MISSING, dir, expected, `ausentes: ${missing.join(', ')}`),
      libDir: dir,
      missing,
      expected,
    };
  }

  if (!core) {
    return {
      ok: false,
      code: E_ORACLE_CLIENT_MISSING,
      message: failureMessage(
        E_ORACLE_CLIENT_MISSING,
        dir,
        expected,
        `plataforma não suportada nesta migração: ${platform} (apenas Windows x64 e Linux x64)`,
      ),
      libDir: dir,
      missing: [],
      expected,
    };
  }

  try {
    const options: { libDir: string; configDir?: string } = { libDir: dir };
    if (configDir) options.configDir = configDir;
    oracledb.initOracleClient(options);
  } catch (error: any) {
    const raw = String(error?.message ?? error ?? '');
    const alreadyInitialized = /NJS-090/.test(raw) || /already been initialized/i.test(raw);
    if (!alreadyInitialized) {
      return {
        ok: false,
        code: E_ORACLE_CLIENT_INIT,
        message: failureMessage(E_ORACLE_CLIENT_INIT, dir, expected, raw),
        libDir: dir,
        missing: [],
        expected,
      };
    }
  }

  if (oracledb?.thin !== false) {
    return {
      ok: false,
      code: E_ORACLE_CLIENT_NOT_THICK,
      message: failureMessage(
        E_ORACLE_CLIENT_NOT_THICK,
        dir,
        expected,
        'o driver continuou em thin depois do initOracleClient',
      ),
      libDir: dir,
      missing: [],
      expected,
    };
  }

  return { ok: true, libDir: dir, configDir: configDir || undefined, version: clientVersion(oracledb) };
}

/**
 * Conflito de cliente no Linux. O `AppRun` de um AppImage exporta
 * `LD_LIBRARY_PATH=$APPDIR/usr/lib` **na frente** do ambiente herdado, então
 * "cliente primeiro" não é garantido depois do re-exec. Se outra pasta anterior
 * no caminho também tiver `libclntsh.so`, pode ser carregada uma Release
 * Update diferente da pinada — o app sobe thick, mas com o client errado.
 * Detectamos e mostramos no diagnóstico em vez de fingir que não existe.
 */
export function findEarlierClientLibrary(
  libDir: string,
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env,
  exists: (file: string) => boolean = file => fs.existsSync(file),
): string | null {
  if (platform !== 'linux') return null;
  const entries = String(env.LD_LIBRARY_PATH ?? '').split(':').filter(Boolean);
  const index = entries.indexOf(libDir);
  const before = index === -1 ? entries : entries.slice(0, index);
  for (const entry of before) {
    const candidate = path.join(entry, LINUX_CORE_FILE);
    if (exists(candidate)) return candidate;
  }
  return null;
}

/**
 * Plano de re-exec para o Linux (PRD-003), puro para ser testável.
 *
 * `libclntsh.so` resolve as bibliotecas irmãs pelo `LD_LIBRARY_PATH` **antes**
 * de o processo iniciar; mudar `process.env` depois não afeta o `dlopen`.
 *
 * Regras:
 * - só Linux, e nunca quando o marcador de re-exec já está no ambiente;
 * - a pasta só conta se for o **primeiro** item de `LD_LIBRARY_PATH` — estar
 *   presente não basta, um caminho anterior pode fornecer libs de outra RU;
 * - `APPIMAGE` só é usado quando o app está empacotado **e** o caminho termina
 *   em `.appimage`; caso contrário usa `process.execPath`. Sem isso, rodar
 *   dentro de outro AppImage spawnaria o app errado e o OctoBase nunca
 *   abriria;
 * - sem executável acessível, não re-executa (o init falha fechado com banner).
 */
export type ReexecInput = {
  platform: string;
  env?: Record<string, string | undefined>;
  libDir: string;
  isPackaged: boolean;
  execPath: string;
  /** Nome do produto (build.productName); valida que o `APPIMAGE` é nosso. */
  productName?: string;
  /** Variável que marca o re-exec; o smoke usa a sua própria. */
  marker?: string;
  exists?: (file: string) => boolean;
  hasClient?: (dir: string) => boolean;
};

export type ReexecPlan =
  | { reexec: false; reason: string }
  | { reexec: true; execPath: string; env: Record<string, string | undefined> };

const LINUX_CORE_FILE = 'libclntsh.so';

export function planLinuxReexec(input: ReexecInput): ReexecPlan {
  if (input.platform !== 'linux') return { reexec: false, reason: 'plataforma não é Linux' };

  const env = input.env ?? process.env;
  const marker = input.marker ?? 'OCTOBASE_CLIENT_REEXEC';
  if (String(env[marker] ?? '') === '1') {
    return { reexec: false, reason: `re-exec já aplicado (${marker}=1)` };
  }

  const hasClient = input.hasClient ?? ((dir: string) => Boolean(dir) && fs.existsSync(path.join(dir, LINUX_CORE_FILE)));
  if (!hasClient(input.libDir)) return { reexec: false, reason: 'cliente não encontrado no libDir' };

  const exists = input.exists ?? ((file: string) => Boolean(file) && fs.existsSync(file));
  const current = String(env.LD_LIBRARY_PATH ?? '').split(':').filter(Boolean);
  if (current[0] === input.libDir) return { reexec: false, reason: 'LD_LIBRARY_PATH já começa com o libDir' };

  const appImage = String(env.APPIMAGE ?? '').trim();
  const product = String(input.productName ?? '').trim().toLowerCase().replace(/\s+/g, '');
  /* `APPIMAGE` pode pertencer a outro AppImage que lançou este processo. Só é
     confiável quando empacotado e o nome do arquivo começa com o nome do
     produto; caso contrário, usa o próprio executável. */
  const useAppImage =
    input.isPackaged &&
    appImage !== '' &&
    appImage.toLowerCase().endsWith('.appimage') &&
    (product === '' || path.basename(appImage).toLowerCase().startsWith(product));
  const execPath = useAppImage ? appImage : input.execPath;
  if (!exists(execPath)) {
    return { reexec: false, reason: `executável indisponível para re-exec: ${execPath}` };
  }

  return {
    reexec: true,
    execPath,
    env: {
      ...env,
      /* Cliente primeiro e sem duplicata: um caminho anterior no ambiente do
         usuário pode fornecer bibliotecas de outra Release Update. */
      LD_LIBRARY_PATH: [input.libDir, ...current.filter(entry => entry !== input.libDir)].join(':'),
      OCTOBASE_CLIENT_REEXEC: '1',
    },
  };
}
