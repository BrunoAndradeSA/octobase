/* Documento SQL em arquivo: caminho, baseline do último save/open e dirty. */
export type SqlFileRef = {
  path: string;
  name: string;
  baseline: string;
  /** mtime do último open/save; usado para detectar alteração externa. */
  mtimeMs?: number;
};

export function isSqlDocumentDirty(sql: string, ref: SqlFileRef | null | undefined): boolean {
  return Boolean(ref && sql !== ref.baseline);
}

export function sqlDocumentLabel(
  ref: SqlFileRef | null | undefined,
  fallback: string,
): string {
  return ref?.name || fallback;
}

/** Basename para Windows e POSIX; vazio vira o rótulo padrão. */
export function sqlFileNameFromPath(filePath: string): string {
  const text = String(filePath ?? '').trim();
  if (!text) return 'SQL Window';
  const name = text.split(/[\\/]/).pop() ?? '';
  return name || 'SQL Window';
}
