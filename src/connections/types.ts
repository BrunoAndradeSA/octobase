/* Tipos compartilhados da feature de conexões salvas (CONNECTIONS.md §2-§3). */

export type PrivilegeKey = 'normal' | 'sysdba' | 'sysoper';

/** Tipo do alvo da conexão: campos separados (EZCONNECT) ou alias TNS. */
export type ConnectionType = 'serviceName' | 'tns';

export const DEFAULT_PORT = 1521;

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

export type PublicConnection = {
  id: string;
  name: string;
  user: string;
  connectionType: ConnectionType;
  host: string;
  port: number;
  serviceName: string;
  tnsAlias: string;
  tnsAdmin: string | null;
  /** Derivado dos campos acima — EZCONNECT (`host:porta/serviço`) ou alias TNS. */
  connectString: string;
  privilege: PrivilegeKey;
  color: ColorKey;
  savePassword: boolean;
  hasPassword: boolean;
  /** true quando o payload salvo não pode mais ser lido neste sistema. */
  passwordNeedsReentry: boolean;
  passwordScheme: 'enc' | 'obf' | null;
  folderId: string | null;
  order: number;
  createdAt: string;
  updatedAt: string;
};

export type FolderRecord = {
  id: string;
  name: string;
  order: number;
  collapsed: boolean;
};

export type StoreMeta = {
  keyringAvailable: boolean;
  keyringBackend: string | null;
  lastUsedId: string | null;
};

export type SaveDraft = {
  id?: string;
  name: string;
  user: string;
  connectionType: ConnectionType;
  host: string;
  port: number | string;
  serviceName: string;
  tnsAlias: string;
  tnsAdmin: string | null;
  privilege: PrivilegeKey;
  color: ColorKey;
  savePassword: boolean;
  /** Senha em claro apenas em trânsito; vazio = manter a guardada. */
  password?: string;
  folderId?: string | null;
};

/** Resultado de `connections:tnsAliases` — lista de aliases do tnsnames.ora. */
export type TnsAliasesResult = {
  ok: boolean;
  dir: string | null;
  path: string | null;
  aliases: string[];
  /** `client` = getNetworkServiceNames; `parser` = fallback local do tnsnames.ora. */
  source?: 'client' | 'parser';
  error?: string;
};

/** Prévia do connect string gerado pelos campos (mesma regra do main). */
export function draftConnectString(d: Pick<SaveDraft, 'connectionType' | 'host' | 'port' | 'serviceName' | 'tnsAlias'>): string {
  if (d.connectionType === 'tns') return (d.tnsAlias ?? '').trim();
  const host = (d.host ?? '').trim();
  const port = String(d.port ?? '').trim() || String(DEFAULT_PORT);
  const svc = (d.serviceName ?? '').trim();
  return host && svc ? `${host}:${port}/${svc}` : '';
}

export type TestResult = {
  ok: boolean;
  latencyMs?: number;
  serverVersion?: string | null;
  error?: string;
};

export type OpenResult = {
  status: 'connected' | 'need-password' | 'error';
  user?: string;
  db?: string;
  message?: string;
  connectionId?: string;
  /** Sessão Oracle da nova aba de execução; cada aba tem a própria sessão. */
  sessionId?: string;
};

export type LayoutPayload = {
  folders?: Array<{ id: string; order?: number; collapsed?: boolean }>;
  connections?: Array<{ id: string; folderId?: string | null; order?: number }>;
};

export type ExportResult = { canceled?: boolean; path?: string; count?: number };

export type ImportSummary = { canceled?: boolean; imported?: number; renamed?: number; foldersCreated?: number };
