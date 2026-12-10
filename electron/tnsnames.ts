/* ============================================================================
   tnsnames.ora — parser local para resolver alias por conexão.

   O OctoBase mantém a pasta `tnsAdmin` por conexão
   como extensão local (docs/GUIDELINES.md); no thick global o alias é convertido
   para descriptor antes do `getConnection`, e `sqlnet.ora`/wallet continuam
   globais.

   Limitações declaradas (PRD-002): não segue `IFILE` nem lê `sqlnet.ora`. Se o
   alias não resolver, o valor original é devolvido ao driver.
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';

const ALIAS_RE = /^[A-Za-z0-9_.$-]+$/;

/** Um connect string “puro” que pode ser um alias TNS (sem EZ Connect, descriptor ou SID). */
export function looksLikeTnsAlias(connectString: string): boolean {
  const value = String(connectString ?? '').trim();
  if (!value || value.length > 255) return false;
  if (/[\s()=/:]/.test(value)) return false;
  return ALIAS_RE.test(value);
}

/**
 * Lê o conteúdo de um tnsnames.ora e devolve alias (minúsculo) → descriptor.
 *
 * Suporta:
 * - `DESCRIPTION` multilinha;
 * - comentários `#` até o fim da linha;
 * - alias sem aspas ou entre aspas;
 * - casing livre (chaves normalizadas para minúsculo);
 * - várias entradas no mesmo arquivo, com ou sem linha em branco entre elas.
 *
 * Não segue `IFILE`. Descriptors sem parênteses balanceados são ignorados para
 * que o driver/Oracle Client resolva o valor original.
 */
export function parseTnsnames(content: string): Map<string, string> {
  const text = String(content ?? '');
  const entries = new Map<string, string>();
  if (!text.trim()) return entries;

  let alias: string | null = null;
  let buffer = '';
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let i = 0;

  const finalize = () => {
    if (alias) {
      const key = alias.toLowerCase();
      let descriptor = buffer.trim();
      // Aceita um `;` final acidental sem alterar o descriptor.
      if (descriptor.endsWith(';')) descriptor = descriptor.slice(0, -1).trim();
      /* Só entra descriptor completo e balanceado; entradas inválidas ficam de
         fora e o alias original segue para o Oracle Client. */
      if (key !== 'ifile' && depth === 0 && descriptor.startsWith('(') && descriptor.endsWith(')')) {
        entries.set(key, descriptor);
      }
    }
    alias = null;
    buffer = '';
    depth = 0;
    quote = null;
  };

  const atLineStart = (position: number): boolean => {
    let j = position - 1;
    while (j >= 0 && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r')) j--;
    return j < 0 || text[j] === '\n';
  };

  while (i < text.length) {
    const c = text[i];

    if (quote) {
      buffer += c;
      if (c === quote) quote = null;
      i++;
      continue;
    }

    /* Um alias novo pode começar no início do arquivo ou de uma linha. A
       checagem também roda com `depth > 0` para recuperar de um descriptor
       malformado (parêntese não fechado), sem engolir as entradas seguintes. */
    if (depth === 0 || atLineStart(i)) {
      const rest = text.slice(i);
      const match = /^[ \t]*("([^"\r\n]+)"|([A-Za-z0-9_.$-]+))[ \t]*=/.exec(rest);
      if (match) {
        finalize();
        alias = String(match[2] ?? match[3] ?? '').trim() || null;
        i += match[0].length;
        continue;
      }
    }

    if (c === '#') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }

    if (c === '"' || c === "'") {
      if (alias) {
        buffer += c;
        quote = c;
      }
      i++;
      continue;
    }

    if (!alias) {
      // Texto fora de uma entrada (linha em branco, lixo): ignora.
      i++;
      continue;
    }

    buffer += c;
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    i++;
  }

  finalize();
  return entries;
}

/**
 * Resolve um alias para descriptor. Nomes "de alias" são buscados
 * case-insensitive; nomes entre aspas no arquivo (com espaços) só são
 * encontrados por correspondência exata, porque `looksLikeTnsAlias` os rejeita
 * e o diálogo não aceita espaço no campo.
 */
export function resolveTnsAlias(content: string, alias: string): string | undefined {
  const value = String(alias ?? '').trim();
  if (!value) return undefined;
  const entries = parseTnsnames(content);
  if (looksLikeTnsAlias(value)) return entries.get(value.toLowerCase());
  return undefined;
}

/** Aliases na grafia original do arquivo, para exibição (datalist).
 *  Só entram nomes que o parser realmente aceitou, na ordem do arquivo. */
export function listTnsAliases(content: string): string[] {
  const entries = parseTnsnames(content);
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of String(content ?? '').matchAll(/^[ \t]*("([^"\r\n]+)"|([A-Za-z0-9_.$#-]+))[ \t]*=/gm)) {
    const name = String(match[2] ?? match[3] ?? '').trim();
    const key = name.toLowerCase();
    if (!name || key === 'ifile' || seen.has(key)) continue;
    if (!entries.has(key)) continue;
    seen.add(key);
    found.push(name);
  }
  return found;
}

/**
 * Precedência da pasta TNS (PRD-002 FR-3):
 * `tnsAdmin` da conexão → `TNS_ADMIN` do processo → sem pasta.
 */
export function resolveTnsAdminPath(connectionValue: unknown, envValue: unknown): string | undefined {
  const connectionDir = String(connectionValue ?? '').trim();
  if (connectionDir) return path.resolve(connectionDir);
  const envDir = String(envValue ?? '').trim();
  if (envDir) return path.resolve(envDir);
  return undefined;
}

/** Lê `tnsnames.ora` de uma pasta; falha de leitura devolve `null` (fallback ao driver). */
export function readTnsnamesFile(dir: string | undefined): string | null {
  if (!dir) return null;
  try {
    return fs.readFileSync(path.join(dir, 'tnsnames.ora'), 'utf8');
  } catch {
    return null;
  }
}
