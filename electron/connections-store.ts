/* ============================================================================
   OctoBase — Store de conexões salvas (CONNECTIONS.md §2)
   Fonte da verdade: connections.json em app.getPath('userData').
   Senhas: safeStorage (enc) ou ofuscadas (obf) — nunca texto puro.
   ========================================================================== */
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export type PrivilegeKey = 'normal' | 'sysdba' | 'sysoper';
export type ColorKey =
  | 'amethyst'
  | 'blue'
  | 'cyan'
  | 'esmeralda'
  | 'ambar'
  | 'laranja'
  | 'rosa'
  | 'vermelho'
  | 'none';

/** Tipo do alvo da conexão (CONNECTIONS.md §2): campos separados ou alias TNS. */
export type ConnectionType = 'serviceName' | 'tns';

export type ConnectionRecord = {
  id: string;
  name: string;
  user: string;
  connectionType: ConnectionType;
  /** Service Name: host, porta e service name em campos separados. */
  host: string;
  port: number;
  serviceName: string;
  /** TNS: alias do tnsnames.ora (aceita também um connect string completo). */
  tnsAlias: string;
  /** TNS: pasta do tnsnames.ora (TNS_ADMIN); null = ambiente (TNS_ADMIN do processo). */
  tnsAdmin: string | null;
  /** Derivado dos campos acima — EZCONNECT (`host:porta/serviço`) ou alias TNS: fonte do driver. */
  connectString: string;
  privilege: PrivilegeKey;
  color: ColorKey;
  savePassword: boolean;
  passwordScheme: 'enc' | 'obf' | null;
  passwordEnc: string | null;
  passwordObf: string | null;
  folderId: string | null;
  order: number;
  createdAt: string;
  updatedAt: string;
};

export type FolderRecord = { id: string; name: string; order: number; collapsed: boolean };

type StoreFile = {
  schemaVersion: number;
  lastUsedId: string | null;
  folders: FolderRecord[];
  connections: ConnectionRecord[];
};

export type PublicConnection = Omit<ConnectionRecord, 'passwordEnc' | 'passwordObf'> & {
  hasPassword: boolean;
  /** true quando o payload salvo não pode mais ser lido (ex.: keyring mudou de app). */
  passwordNeedsReentry: boolean;
};

export type PublicStore = {
  connections: PublicConnection[];
  folders: FolderRecord[];
  meta: { keyringAvailable: boolean; keyringBackend: string | null; lastUsedId: string | null };
};

export type SaveDraft = {
  id?: string;
  name: string;
  user: string;
  connectionType?: ConnectionType;
  host?: string;
  port?: number | string;
  serviceName?: string;
  tnsAlias?: string;
  tnsAdmin?: string | null;
  /** Legado (schema v1) e fallback: string única aceita quando os campos não vêm separados. */
  connectString?: string;
  privilege?: PrivilegeKey;
  color?: ColorKey;
  savePassword?: boolean;
  /** Senha em claro apenas no momento de gravar; string vazia = manter a existente. */
  password?: string;
  folderId?: string | null;
};

/* --------------------- Alvo da conexão (campos × driver) ---------------------
   Service Name gera EZCONNECT `host:porta/serviço`; TNS usa o alias do
   tnsnames.ora com a pasta TNS opcional (TNS_ADMIN por conexão), resolvida
   para descriptor no main. Os campos separados são uma decisão local
   (docs/GUIDELINES.md). */

export const STORE_SCHEMA_VERSION = 2;
export const DEFAULT_PORT = 1521;

export type TargetInput = {
  connectionType?: unknown;
  host?: unknown;
  port?: unknown;
  serviceName?: unknown;
  tnsAlias?: unknown;
  tnsAdmin?: unknown;
  connectString?: unknown;
};

export type NormalizedTarget = {
  connectionType: ConnectionType;
  host: string;
  port: number;
  serviceName: string;
  tnsAlias: string;
  tnsAdmin: string | null;
  connectString: string;
};

/** EZCONNECT `host:porta/serviço` (host IPv6 entre colchetes incluído). */
const EZCONNECT_RE = /^([^/\s@]+):(\d{1,5})\/([^/\s@]+)$/;
/** Sintaxe SQL*Plus legada `host:porta:SID`. */
const SID_RE = /^([^:/\s@]+):(\d{1,5}):([^:/\s@]+)$/;

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function connTypeOf(v: unknown): ConnectionType | null {
  const s = text(v).toLowerCase();
  if (s === 'servicename' || s === 'service' || s === 'service_name') return 'serviceName';
  if (s === 'tns') return 'tns';
  return null;
}

function parsePort(v: unknown): number | null {
  const n = typeof v === 'number' ? v : /^\d{1,5}$/.test(text(v)) ? Number(text(v)) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

/** Normaliza o alvo; sem tipo explícito, infere a partir da string única (migração v1). */
export function normalizeTarget(input: TargetInput): NormalizedTarget {
  const legacy = text(input.connectString);
  const explicit = connTypeOf(input.connectionType);
  const parsed = EZCONNECT_RE.exec(legacy);

  let type: ConnectionType;
  let host = text(input.host);
  let port = parsePort(input.port);
  let serviceName = text(input.serviceName);
  let tnsAlias = text(input.tnsAlias);

  if (!explicit) {
    if (parsed) {
      type = 'serviceName';
      host = host || parsed[1];
      port = port ?? parsePort(parsed[2]);
      serviceName = serviceName || parsed[3];
    } else {
      type = 'tns';
      tnsAlias = tnsAlias || legacy;
    }
  } else {
    type = explicit;
    if (type === 'serviceName' && parsed && (!host || !serviceName || port == null)) {
      host = host || parsed[1];
      port = port ?? parsePort(parsed[2]);
      serviceName = serviceName || parsed[3];
    }
    // Em TNS o campo guarda o alias ou o connect string completo, inclusive EZCONNECT.
    if (type === 'tns' && !tnsAlias && legacy) tnsAlias = legacy;
  }

  if (port == null) port = DEFAULT_PORT;
  const tnsAdmin = type === 'tns' ? text(input.tnsAdmin) || null : null;
  const connectString =
    type === 'serviceName'
      ? host || serviceName
        ? `${host}:${port}/${serviceName}`
        : legacy
      : tnsAlias || legacy;

  return { connectionType: type, host, port, serviceName, tnsAlias, tnsAdmin, connectString };
}

/** Mensagem de validação do alvo (null = válido). Usada no save e no testar. */
export function targetError(input: TargetInput): string | null {
  const type = connTypeOf(input.connectionType);
  if (!type) {
    // Sem tipo explícito: aceita apenas a string legada (ainda que vazia, o save cobra depois).
    return text(input.connectString) ? null : 'Informe o tipo de conexão (Service Name ou TNS).';
  }
  if (type === 'serviceName') {
    const host = text(input.host);
    if (!host) return 'Informe o host.';
    if (/[:\s/@]/.test(host.replace(/^\[[^\]]+\]$/, ''))) return 'Host inválido (use `[IPv6]` para endereços IPv6).';
    if (parsePort(input.port) == null) return 'Informe a porta (1–65535).';
    const svc = text(input.serviceName);
    if (!svc) return 'Informe o service name.';
    if (/[:\s/@]/.test(svc)) return 'Service name inválido.';
    return null;
  }
  const alias = text(input.tnsAlias) || text(input.connectString);
  if (!alias) return 'Informe o alias TNS (ou cole um connect string).';
  // Descritor completo pode vir formatado em várias linhas; alias simples não aceita espaços.
  if (!alias.startsWith('(') && /\s/.test(alias)) return 'Alias TNS inválido (sem espaços).';
  return null;
}

/**
 * O Thin do node-oracledb não aceita a sintaxe SQL*Plus `host:porta:SID`; converte
 * para o descritor equivalente com `(SID=...)`. Demais formatos passam intactos.
 */
function driverConnectString(connectString: string): string {
  const m = SID_RE.exec(connectString.trim());
  const port = m ? parsePort(m[2]) : null;
  if (!m || port == null) return connectString;
  return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${m[1]})(PORT=${port}))(CONNECT_DATA=(SID=${m[3]})))`;
}

/** Destino efetivo para o driver: connect string + pasta TNS da conexão.
    A pasta não vai mais ao driver (`configDir`); o main resolve o alias para
    descriptor antes do `getConnection` (PRD-002). */
export function targetOf(input: TargetInput): { connectString: string; tnsAdmin?: string } {
  const t = normalizeTarget(input);
  const out: { connectString: string; tnsAdmin?: string } = { connectString: driverConnectString(t.connectString) };
  if (t.connectionType === 'tns' && t.tnsAdmin) out.tnsAdmin = t.tnsAdmin;
  return out;
}

/** Campos do alvo de um registro — base para merge de draft/legado. */
export function targetInputOf(rec: ConnectionRecord): TargetInput {
  return {
    connectionType: rec.connectionType,
    host: rec.host,
    port: rec.port,
    serviceName: rec.serviceName,
    tnsAlias: rec.tnsAlias,
    tnsAdmin: rec.tnsAdmin,
    connectString: rec.connectString,
  };
}

const COLORS: ColorKey[] = ['amethyst', 'blue', 'cyan', 'esmeralda', 'ambar', 'laranja', 'rosa', 'vermelho', 'none'];
const PRIVS: PrivilegeKey[] = ['normal', 'sysdba', 'sysoper'];

function filePath(): string {
  return path.join(app.getPath('userData'), 'connections.json');
}

function emptyStore(): StoreFile {
  return { schemaVersion: STORE_SCHEMA_VERSION, lastUsedId: null, folders: [], connections: [] };
}

/** Migra um registro v1 (string única) para o alvo estruturado do schema v2. */
function migrateConnection(raw: any): ConnectionRecord {
  const target = normalizeTarget(raw ?? {});
  return { ...(raw as ConnectionRecord), ...target };
}

function load(): StoreFile {
  const p = filePath();
  let data: StoreFile;
  let needsMigration = false;
  try {
    if (!fs.existsSync(p)) return emptyStore();
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<StoreFile>;
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.connections) || !Array.isArray(raw.folders)) {
      throw new Error('estrutura inválida');
    }
    data = {
      schemaVersion: STORE_SCHEMA_VERSION,
      lastUsedId: typeof raw.lastUsedId === 'string' ? raw.lastUsedId : null,
      folders: raw.folders,
      connections: raw.connections.map(migrateConnection),
    };
    needsMigration = raw.schemaVersion !== STORE_SCHEMA_VERSION;
  } catch (e) {
    // Arquivo ilegível não pode derrubar o app: preserva um backup e recomeça vazio.
    try {
      fs.renameSync(p, `${p}.bak-${Date.now()}`);
    } catch {}
    console.warn('[connections] store ilegível, reiniciando:', e);
    return emptyStore();
  }
  /* Migração de schema é persistida na primeira leitura (write atômico).
     Falha de escrita NÃO é corrupção: o cadastro carregado continua válido em
     memória e não pode ser renomeado/apagado pelo caminho de recuperação. */
  if (needsMigration) {
    try {
      persist(data);
    } catch (e) {
      console.warn('[connections] migração não persistida; mantendo cadastro em memória:', e);
    }
  }
  return data;
}

function persist(data: StoreFile): void {
  const p = filePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

/* -------------------------- Senhas (enc | obf) -------------------------- */

export function keyringInfo(): { available: boolean; backend: string | null } {
  let backend: string | null = null;
  try {
    const fn = (safeStorage as any).getSelectedStorageBackend;
    if (typeof fn === 'function') backend = fn.call(safeStorage);
  } catch {}
  let available = false;
  try {
    available = safeStorage.isEncryptionAvailable();
  } catch {}
  // basic_text = sem keyring real (chave hardcoded): tratar como indisponível.
  if (backend === 'basic_text') available = false;
  return { available, backend };
}

const OBFUSCATION_SALT = 'octobase::v1';
const LEGACY_OBFUSCATION_SALT = 'querycraft::v1';

function obfuscationKey(salt: string, userDataPath: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`${salt}::${os.hostname()}::${userDataPath}`)
    .digest();
}

/** Chave nova + chaves legadas. O rebrand renomeia o userData; as senhas
 *  gravadas antes precisam continuar legíveis (a chave antiga incluía o path
 *  antigo). Ao salvar de novo, o payload passa a usar a chave nova. */
function obfuscationKeys(): Buffer[] {
  const current = app.getPath('userData');
  const appData = app.getPath('appData');
  return [
    obfuscationKey(OBFUSCATION_SALT, current),
    obfuscationKey(LEGACY_OBFUSCATION_SALT, current),
    obfuscationKey(LEGACY_OBFUSCATION_SALT, path.join(appData, 'query-craft')),
    obfuscationKey(LEGACY_OBFUSCATION_SALT, path.join(appData, 'QueryCraft')),
  ];
}

export function sealObfuscated(text: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', obfuscationKeys()[0], iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}

export function openObfuscated(payload: string): string | null {
  let buf: Buffer;
  try {
    buf = Buffer.from(payload, 'base64');
  } catch {
    return null;
  }
  if (buf.length <= 28) return null;

  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  for (const key of obfuscationKeys()) {
    try {
      const dec = crypto.createDecipheriv('aes-256-gcm', key, iv);
      dec.setAuthTag(tag);
      return Buffer.concat([dec.update(data), dec.final()]).toString('utf8');
    } catch {
      /* Chave errada: tenta a próxima candidata. */
    }
  }
  return null;
}

function sealPassword(plain: string): Pick<ConnectionRecord, 'passwordScheme' | 'passwordEnc' | 'passwordObf'> {
  if (keyringInfo().available) {
    try {
      return { passwordScheme: 'enc', passwordEnc: safeStorage.encryptString(plain).toString('base64'), passwordObf: null };
    } catch {}
  }
  return { passwordScheme: 'obf', passwordEnc: null, passwordObf: sealObfuscated(plain) };
}

function openPassword(rec: ConnectionRecord): string | null {
  if (rec.passwordScheme === 'enc' && rec.passwordEnc) {
    try {
      return safeStorage.decryptString(Buffer.from(rec.passwordEnc, 'base64'));
    } catch {
      return null;
    }
  }
  if (rec.passwordScheme === 'obf' && rec.passwordObf) return openObfuscated(rec.passwordObf);
  return null;
}

/* ------------------------------- Público -------------------------------- */

export function toPublic(rec: ConnectionRecord): PublicConnection {
  const { passwordEnc, passwordObf, ...rest } = rec;
  let hasPassword = Boolean(passwordEnc || passwordObf);
  let passwordNeedsReentry = false;
  /* O rebrand muda o nome do app; no Linux/macOS o safeStorage pode ter sido
     criado sob o nome antigo. Não anunciar "guardada" se o payload não abre. */
  if (rec.passwordScheme === 'enc' && passwordEnc) {
    try {
      safeStorage.decryptString(Buffer.from(passwordEnc, 'base64'));
    } catch {
      hasPassword = false;
      passwordNeedsReentry = true;
    }
  } else if (rec.passwordScheme === 'obf' && passwordObf) {
    hasPassword = openObfuscated(passwordObf) !== null;
    passwordNeedsReentry = !hasPassword;
  }
  return { ...rest, hasPassword, passwordNeedsReentry };
}

export function list(): PublicStore {
  const data = load();
  const { available, backend } = keyringInfo();
  return {
    connections: data.connections.slice().sort((a, b) => a.order - b.order).map(toPublic),
    folders: data.folders.slice().sort((a, b) => a.order - b.order),
    meta: { keyringAvailable: available, keyringBackend: backend, lastUsedId: data.lastUsedId },
  };
}

/* --------------------------------- CRUD --------------------------------- */

export function get(id: string): ConnectionRecord | null {
  return load().connections.find(c => c.id === id) ?? null;
}

/** Credenciais resolvidas: overridePassword (efêmera) tem prioridade sobre a guardada. */
export function resolve(id: string, overridePassword?: string): { rec: ConnectionRecord; password: string | null } | null {
  const rec = get(id);
  if (!rec) return null;
  const pw = overridePassword && overridePassword.length ? overridePassword : openPassword(rec);
  return { rec, password: pw };
}

export function save(draft: SaveDraft): PublicConnection {
  const data = load();
  const name = (draft.name ?? '').trim();
  const user = (draft.user ?? '').trim();

  if (!name) throw new Error('Informe um nome para a conexão.');
  if (!user) throw new Error('Informe o usuário.');
  const targetMsg = targetError(draft);
  if (targetMsg) throw new Error(targetMsg);
  const target = normalizeTarget(draft);
  if (!target.connectString) throw new Error('Informe o destino da conexão (host/porta/serviço ou alias TNS).');
  const dup = data.connections.find(c => c.id !== draft.id && c.name.trim().toUpperCase() === name.toUpperCase());
  if (dup) throw new Error(`Já existe uma conexão chamada "${dup.name}".`);

  const now = new Date().toISOString();
  const privilege: PrivilegeKey = PRIVS.includes(draft.privilege as PrivilegeKey) ? (draft.privilege as PrivilegeKey) : 'normal';
  const color: ColorKey = COLORS.includes(draft.color as ColorKey) ? (draft.color as ColorKey) : 'amethyst';

  let rec = draft.id ? data.connections.find(c => c.id === draft.id) : undefined;
  if (!rec) {
    rec = {
      id: crypto.randomUUID(),
      name,
      user,
      ...target,
      privilege,
      color,
      savePassword: false,
      passwordScheme: null,
      passwordEnc: null,
      passwordObf: null,
      folderId: draft.folderId ?? null,
      order: data.connections.reduce((m, c) => Math.max(m, c.order), -1) + 1,
      createdAt: now,
      updatedAt: now,
    };
    data.connections.push(rec);
  }

  rec.name = name;
  rec.user = user;
  Object.assign(rec, target);
  rec.privilege = privilege;
  rec.color = color;
  rec.updatedAt = now;
  if (draft.folderId !== undefined) rec.folderId = draft.folderId ?? null;

  const savePassword = draft.savePassword === true;
  rec.savePassword = savePassword;
  if (!savePassword) {
    rec.passwordScheme = null;
    rec.passwordEnc = null;
    rec.passwordObf = null;
  } else {
    const incoming = draft.password ?? '';
    if (incoming.length) {
      Object.assign(rec, sealPassword(incoming));
    } else if (!rec.passwordEnc && !rec.passwordObf) {
      throw new Error('Informe a senha (ou desmarque "Salvar senha").');
    }
  }

  persist(data);
  return toPublic(rec);
}

export function remove(id: string): boolean {
  const data = load();
  const before = data.connections.length;
  data.connections = data.connections.filter(c => c.id !== id);
  if (data.lastUsedId === id) data.lastUsedId = null;
  const changed = data.connections.length !== before;
  if (changed) persist(data);
  return changed;
}

export function duplicate(id: string): PublicConnection {
  const data = load();
  const src = data.connections.find(c => c.id === id);
  if (!src) throw new Error('Conexão não encontrada.');

  const names = new Set(data.connections.map(c => c.name.trim().toUpperCase()));
  let candidate = `${src.name} (cópia)`;
  let n = 2;
  while (names.has(candidate.toUpperCase())) candidate = `${src.name} (cópia ${n++})`;

  const now = new Date().toISOString();
  const rec: ConnectionRecord = {
    id: crypto.randomUUID(),
    name: candidate,
    user: src.user,
    ...normalizeTarget(targetInputOf(src)),
    privilege: src.privilege,
    color: src.color,
    savePassword: false,
    passwordScheme: null,
    passwordEnc: null,
    passwordObf: null,
    folderId: src.folderId,
    order: data.connections.reduce((m, c) => Math.max(m, c.order), -1) + 1,
    createdAt: now,
    updatedAt: now,
  };
  data.connections.push(rec);
  persist(data);
  return toPublic(rec);
}

export function setLastUsed(id: string): void {
  const data = load();
  if (data.connections.some(c => c.id === id)) {
    data.lastUsedId = id;
    persist(data);
  }
}

/* ---------------------- Pastas e organização (§4) ----------------------- */

export type FolderPatch = { id?: string; name?: string; order?: number; collapsed?: boolean };

export type LayoutPatch = {
  folders?: Array<{ id: string; order?: number; collapsed?: boolean }>;
  connections?: Array<{ id: string; folderId?: string | null; order?: number }>;
};

/** Reatribui ordens 0..n por container e limpa folderId órfãos (determinístico). */
function normalizeOrders(data: StoreFile): void {
  const groups = new Map<string | null, ConnectionRecord[]>();
  for (const c of data.connections) {
    const key = c.folderId && data.folders.some(f => f.id === c.folderId) ? c.folderId : null;
    c.folderId = key;
    const arr = groups.get(key) ?? [];
    arr.push(c);
    groups.set(key, arr);
  }
  for (const arr of groups.values()) {
    arr.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    arr.forEach((c, i) => {
      c.order = i;
    });
  }
  const fs2 = data.folders.slice().sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  fs2.forEach((f, i) => {
    f.order = i;
  });
  data.folders = fs2;
}

export function folderSave(patch: FolderPatch): FolderRecord {
  const data = load();
  const name = (patch.name ?? '').trim();

  if (!patch.id) {
    if (!name) throw new Error('Informe um nome para a pasta.');
    if (data.folders.some(f => f.name.trim().toUpperCase() === name.toUpperCase())) {
      throw new Error(`Já existe uma pasta chamada "${name}".`);
    }
    const rec: FolderRecord = {
      id: crypto.randomUUID(),
      name,
      order: data.folders.reduce((m, f) => Math.max(m, f.order), -1) + 1,
      collapsed: false,
    };
    data.folders.push(rec);
    persist(data);
    return rec;
  }

  const rec = data.folders.find(f => f.id === patch.id);
  if (!rec) throw new Error('Pasta não encontrada.');
  if (typeof patch.name === 'string') {
    if (!name) throw new Error('Informe um nome para a pasta.');
    if (data.folders.some(f => f.id !== rec.id && f.name.trim().toUpperCase() === name.toUpperCase())) {
      throw new Error(`Já existe uma pasta chamada "${name}".`);
    }
    rec.name = name;
  }
  if (typeof patch.order === 'number') rec.order = patch.order;
  if (typeof patch.collapsed === 'boolean') rec.collapsed = patch.collapsed;
  persist(data);
  return rec;
}

/** Exclui a pasta movendo as conexões para a raiz — nunca exclui conexões. */
export function folderDelete(id: string): boolean {
  const data = load();
  if (!data.folders.some(f => f.id === id)) return false;
  data.folders = data.folders.filter(f => f.id !== id);
  let bump = data.connections.filter(c => !c.folderId).reduce((m, c) => Math.max(m, c.order), -1);
  for (const c of data.connections) {
    if (c.folderId === id) {
      c.folderId = null;
      c.order = ++bump;
    }
  }
  normalizeOrders(data);
  persist(data);
  return true;
}

/** Aplica reordenação/movimento da árvore (drag & drop) e devolve o estado público. */
export function applyLayout(p: LayoutPatch): PublicStore {
  const data = load();
  const folderIds = new Set(data.folders.map(f => f.id));

  if (Array.isArray(p?.folders)) {
    for (const f of p.folders) {
      const rec = data.folders.find(x => x.id === f.id);
      if (!rec) continue;
      if (typeof f.order === 'number') rec.order = f.order;
      if (typeof f.collapsed === 'boolean') rec.collapsed = f.collapsed;
    }
  }

  if (Array.isArray(p?.connections)) {
    for (const c of p.connections) {
      const rec = data.connections.find(x => x.id === c.id);
      if (!rec) continue;
      if (c.folderId === null) rec.folderId = null;
      else if (typeof c.folderId === 'string' && folderIds.has(c.folderId)) rec.folderId = c.folderId;
      if (typeof c.order === 'number') rec.order = c.order;
    }
  }

  normalizeOrders(data);
  persist(data);
  return list();
}

/* ----------------------- Importar / exportar (§9) ----------------------- */

export type ExportFile = {
  schemaVersion: number;
  exportedAt: string;
  folders: Array<{ name: string }>;
  connections: Array<{
    name: string;
    user: string;
    connectionType: ConnectionType;
    host: string;
    port: number;
    serviceName: string;
    tnsAlias: string;
    tnsAdmin: string | null;
    /** Derivado; mantido no arquivo para interoperar com exports v1. */
    connectString: string;
    privilege: PrivilegeKey;
    color: ColorKey;
    folderName: string | null;
  }>;
};

/** Exporta sem senhas e sem flag de senha; pastas/conexões em ordem de exibição. */
export function exportData(): ExportFile {
  const data = load();
  const folderById = new Map(data.folders.map(f => [f.id, f] as const));
  const orderedFolders = data.folders.slice().sort((a, b) => a.order - b.order);

  const ordered: ConnectionRecord[] = [];
  for (const f of orderedFolders) {
    ordered.push(...data.connections.filter(c => c.folderId === f.id).sort((a, b) => a.order - b.order));
  }
  ordered.push(
    ...data.connections
      .filter(c => !c.folderId || !folderById.has(c.folderId))
      .sort((a, b) => a.order - b.order),
  );

  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    folders: orderedFolders.map(f => ({ name: f.name })),
    connections: ordered.map(c => ({
      name: c.name,
      user: c.user,
      connectionType: c.connectionType,
      host: c.host,
      port: c.port,
      serviceName: c.serviceName,
      tnsAlias: c.tnsAlias,
      tnsAdmin: c.tnsAdmin,
      connectString: c.connectString,
      privilege: c.privilege,
      color: c.color,
      folderName: c.folderId && folderById.has(c.folderId) ? folderById.get(c.folderId)!.name : null,
    })),
  };
}

/**
 * Mescla um arquivo exportado: pastas existentes são reaproveitadas por nome
 * (case-insensitive); conflitos de conexão ganham sufixo " (n)"; tudo entra
 * sem senha. Arquivo inválido → erro e nada muda (validação antes de gravar).
 */
export function importMerge(payload: unknown): { imported: number; renamed: number; foldersCreated: number } {
  const p = payload as Partial<ExportFile> | null;
  if (!p || typeof p !== 'object') throw new Error('Arquivo inválido: JSON não reconhecido.');
  if (p.schemaVersion !== 1 && p.schemaVersion !== STORE_SCHEMA_VERSION) {
    throw new Error('Arquivo inválido: versão de schema não suportada.');
  }
  if (!Array.isArray(p.folders) || !Array.isArray(p.connections)) {
    throw new Error('Arquivo inválido: estrutura inesperada.');
  }

  const incomingFolders: string[] = [];
  for (const f of p.folders) {
    const name = typeof (f as any)?.name === 'string' ? String((f as any).name).trim() : '';
    if (name) incomingFolders.push(name);
  }

  const incoming: Array<{
    name: string;
    user: string;
    target: NormalizedTarget;
    privilege: PrivilegeKey;
    color: ColorKey;
    folderName: string | null;
  }> = [];
  for (const raw of p.connections) {
    const r = raw as any;
    if (!r || typeof r !== 'object') throw new Error('Arquivo inválido: conexão malformada.');
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    const user = typeof r.user === 'string' ? r.user.trim() : '';
    // v2 traz os campos separados; v1 traz só connectString (migração em normalizeTarget).
    const target = normalizeTarget(r);
    if (!name || !user || !target.connectString) {
      throw new Error('Arquivo inválido: conexão sem nome, usuário ou destino.');
    }
    incoming.push({
      name,
      user,
      target,
      privilege: PRIVS.includes(r.privilege) ? (r.privilege as PrivilegeKey) : 'normal',
      color: COLORS.includes(r.color) ? (r.color as ColorKey) : 'amethyst',
      folderName: typeof r.folderName === 'string' && r.folderName.trim() ? r.folderName.trim() : null,
    });
  }

  const data = load();
  const folderIdByKey = new Map<string, string>();
  for (const f of data.folders) folderIdByKey.set(f.name.trim().toUpperCase(), f.id);

  let foldersCreated = 0;
  const ensureFolder = (name: string): string => {
    const key = name.trim().toUpperCase();
    const existing = folderIdByKey.get(key);
    if (existing) return existing;
    const rec: FolderRecord = {
      id: crypto.randomUUID(),
      name: name.trim(),
      order: data.folders.reduce((m, f) => Math.max(m, f.order), -1) + 1,
      collapsed: false,
    };
    data.folders.push(rec);
    folderIdByKey.set(key, rec.id);
    foldersCreated += 1;
    return rec.id;
  };

  for (const name of incomingFolders) ensureFolder(name);

  const names = new Set(data.connections.map(c => c.name.trim().toUpperCase()));
  let renamed = 0;
  let order = data.connections.reduce((m, c) => Math.max(m, c.order), -1) + 1;
  const now = new Date().toISOString();

  for (const inc of incoming) {
    let name = inc.name;
    if (names.has(name.toUpperCase())) {
      let n = 2;
      while (names.has(`${inc.name} (${n})`.toUpperCase())) n += 1;
      name = `${inc.name} (${n})`;
      renamed += 1;
    }
    names.add(name.toUpperCase());
    data.connections.push({
      id: crypto.randomUUID(),
      name,
      user: inc.user,
      ...inc.target,
      privilege: inc.privilege,
      color: inc.color,
      savePassword: false,
      passwordScheme: null,
      passwordEnc: null,
      passwordObf: null,
      folderId: inc.folderName ? ensureFolder(inc.folderName) : null,
      order: order++,
      createdAt: now,
      updatedAt: now,
    });
  }

  normalizeOrders(data);
  persist(data);
  return { imported: incoming.length, renamed, foldersCreated };
}
