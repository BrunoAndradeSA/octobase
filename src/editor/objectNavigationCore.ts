/* Navegação Ctrl+Click — core puro (sem monaco, testável em node).
   O gesto, o destino e os tipos de objeto são decisão local, documentada em
   docs/GUIDELINES.md.
   O conjunto editável segue o "Editar" do Explorer. */

import type { ObjectRef } from '../types/objectRef';

export type NavigationObject = ObjectRef & { self: boolean };
export type ObjectTarget = ObjectRef;

/** Só tipos com fonte editável navegam (isCompilableSourceType do app). */
export const EDITABLE_TYPES: ReadonlySet<string> = new Set([
  'PROCEDURE',
  'FUNCTION',
  'PACKAGE',
  'PACKAGE BODY',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
]);

export function isEditableObjectType(type: string): boolean {
  return EDITABLE_TYPES.has(String(type ?? '').toUpperCase());
}

/** Resolve a palavra sob o cursor contra a lista da sessão (backend já marca
    self=1 para objetos do schema corrente e owner real para sinônimos).
    Filtra editáveis primeiro — uma TABLE própria nunca distrai um sinônimo
    editável de mesmo nome; depois prefere self; empate de self (PACKAGE vs
    PACKAGE BODY, TYPE vs TYPE BODY) prefere a spec (§7.5: body não é objeto
    separado no Editar); devolve a ENTRADA da lista. */
export function resolveObjectAt(word: string, list: NavigationObject[]): NavigationObject | null {
  const w = String(word ?? '');
  if (!w) return null;
  const needle = w.toLowerCase();
  let best: NavigationObject | null = null;
  let bestKey: [number, number] | null = null;
  for (let i = 0; i < list.length; i++) {
    const obj = list[i];
    if (!isEditableObjectType(obj.type) || obj.name.toLowerCase() !== needle) continue;
    /* Consome a preferência compartilhada; devolve a entrada da lista. */
    const key = preferenceKey(obj);
    if (bestKey === null || preferenceBetter(key, bestKey)) {
      best = obj;
      bestKey = key;
    }
  }
  return best;
}

/** Palavras que resolvem objetos editáveis, indexadas por nome lower-case —
    entrada vencedora = a que o resolver escolheria (mesma preferência). */
export function buildEditableWordMap(
  list: NavigationObject[],
): Map<string, NavigationObject> {
  const out = new Map<string, NavigationObject>();
  const keys = new Map<string, [number, number]>();
  for (let i = 0; i < list.length; i++) {
    const obj = list[i];
    if (!isEditableObjectType(obj.type)) continue;
    const name = obj.name.toLowerCase();
    if (!name) continue;
    const key = preferenceKey(obj);
    const cur = keys.get(name);
    if (cur === undefined || preferenceBetter(key, cur)) {
      keys.set(name, key);
      out.set(name, obj);
    }
  }
  return out;
}

export type WordRange = { line: number; startCol: number; endCol: number };

const WORD_RE = /[A-Za-z0-9_$#]+/g;

/** Ranges (colunas 1-based) das palavras da linha que casam com o mapa e
    estão TOTALMENTE dentro de algum span identifier (0-based exclusivo, os
    offsets do tokenizer). Literais e citados nunca chegam aqui — o glue só
    repassa spans de token `identifier`. */
export function wordRangesInLine(
  lineNo: number,
  line: string,
  spans: { start: number; end: number }[],
  map: Map<string, NavigationObject>,
): WordRange[] {
  const out: WordRange[] = [];
  if (!line || map.size === 0) return out;
  WORD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WORD_RE.exec(line)) !== null) {
    const word = m[0];
    const start = m.index;
    const end = start + word.length;
    const obj = map.get(word.toLowerCase());
    if (!obj) continue;
    if (!spans.some(s => start >= s.start && end <= s.end)) continue;
    out.push({ line: lineNo, startCol: start + 1, endCol: end + 1 });
  }
  return out;
}

/** Spans (0-based exclusivos) marcáveis de uma linha de tokens: só tipos
    `identifier*` do Monarch marcam — cuidado com o tokenPostfix: os tipos
    chegam como `identifier.plsql` (prefixo, nunca igualdade exata). O miolo
    citado emite `identifier` igual ao livre (gramática sql do monaco), então
    quem alterna a máscara são os delimitadores `identifier.quote*`. Tokens
    de string/comentário/tipo/keyword nem tocam o flag. */
export function markableSpans(
  tokens: { type: string; offset: number }[],
  lineLength: number,
): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let inQuote = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const end = i + 1 < tokens.length ? tokens[i + 1].offset : lineLength;
    if (token.type.startsWith('identifier.quote')) {
      /* Delimitador do nome citado: abre/fecha a máscara; nunca marca. */
      inQuote = !inQuote;
    } else if (!inQuote && token.type.startsWith('identifier')) {
      out.push({ start: token.offset, end });
    }
  }
  return out;
}

/** URI sintético do opener: qcraft-obj://o/<owner>/<type>/<name> — cada parte
    percent-encoded (nomes citados podem ter espaço; $ # _ não se escapam).
    `subname`, quando presente, vai em `?sub=`. */
export function encodeObjectUri(o: ObjectTarget): string {
  const base = `qcraft-obj://o/${encodeURIComponent(o.owner)}/${encodeURIComponent(o.type)}/${encodeURIComponent(o.name)}`;
  return o.subname == null || o.subname === ''
    ? base
    : `${base}?sub=${encodeURIComponent(o.subname)}`;
}

const URI_PREFIX = 'qcraft-obj://';

/** Tipos "body": no empate de mesmo nome, a spec vem primeiro (§7.5). */
const BODY_TYPES = new Set(['PACKAGE BODY', 'TYPE BODY']);

/** Chave de preferência compartilhada por resolver/mapa: self primeiro,
    spec antes de body; ordem de chegada fecha o empate. */
function preferenceKey(obj: NavigationObject): [number, number] {
  return [obj.self ? 0 : 1, BODY_TYPES.has(obj.type) ? 1 : 0];
}

function preferenceBetter(
  a: [number, number],
  b: [number, number],
): boolean {
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
}

/** Reversível de encodeObjectUri. Qualquer outra coisa devolve null. */
export function parseObjectUri(uri: string): ObjectTarget | null {
  const raw = String(uri ?? '');
  if (!raw.startsWith(URI_PREFIX)) return null;
  const queryAt = raw.indexOf('?');
  const path = queryAt >= 0 ? raw.slice(0, queryAt) : raw;
  const query = queryAt >= 0 ? raw.slice(queryAt + 1) : '';
  const parts = path.slice(URI_PREFIX.length).split('/');
  if (parts.length !== 4 || parts[0] !== 'o') return null;
  try {
    const target: ObjectTarget = {
      owner: decodeURIComponent(parts[1]),
      type: decodeURIComponent(parts[2]),
      name: decodeURIComponent(parts[3]),
    };
    const subname = new URLSearchParams(query).get('sub');
    if (subname) target.subname = subname;
    return target;
  } catch {
    return null;
  }
}
