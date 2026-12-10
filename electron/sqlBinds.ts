/* Bind names de um statement, ignorando strings, comentários, identificadores
   citados e q-quote. Usado para não repassar binds de outro statement do mesmo
   script ao driver. */
function isStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    (code >= 48 && code <= 57)
  );
}
function isPart(code: number): boolean {
  return isStart(code) || code === 36 || code === 35;
}
function qClose(open: string): string {
  if (open === '[') return ']';
  if (open === '{') return '}';
  if (open === '(') return ')';
  if (open === '<') return '>';
  return open;
}
export function bindNamesInStatement(sql: string): string[] {
  const text = String(sql ?? '');
  const out: string[] = [];
  const seen = new Set<string>();
  let inS = false;
  let inD = false;
  let inLC = false;
  let inBC = false;
  let inQ = false;
  let qEnd = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (inLC) {
      if (c === '\n') inLC = false;
      continue;
    }
    if (inBC) {
      if (c === '*' && next === '/') {
        inBC = false;
        i++;
      }
      continue;
    }
    if (inS) {
      if (c === "'" && next === "'") i++;
      else if (c === "'") inS = false;
      continue;
    }
    if (inD) {
      if (c === '"' && next === '"') i++;
      else if (c === '"') inD = false;
      continue;
    }
    if (inQ) {
      if (c === qEnd && next === "'") {
        inQ = false;
        i++;
      }
      continue;
    }
    if (c === '-' && next === '-') {
      inLC = true;
      i++;
      continue;
    }
    if (c === '/' && next === '*') {
      inBC = true;
      i++;
      continue;
    }
    if (c === "'") {
      inS = true;
      continue;
    }
    if (c === '"') {
      inD = true;
      continue;
    }
    if ((c === 'q' || c === 'Q') && next === "'" && (i === 0 || !isPart(text.charCodeAt(i - 1)))) {
      qEnd = qClose(text[i + 2] ?? '');
      inQ = true;
      i += 2;
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (next === 'q' || next === 'Q') &&
      text[i + 2] === "'" &&
      (i === 0 || !isPart(text.charCodeAt(i - 1)))
    ) {
      qEnd = qClose(text[i + 3] ?? '');
      inQ = true;
      i += 3;
      continue;
    }
    if (c !== ':') continue;
    if (next === '=' || next === ':') {
      i++;
      continue;
    }
    let j = i + 1;
    if (j >= text.length || !isStart(text.charCodeAt(j))) continue;
    while (j < text.length && isPart(text.charCodeAt(j))) j++;
    const name = text.slice(i + 1, j);
    if (/^(new|old)$/i.test(name) && text[j] === '.') continue;
    const key = name.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(name);
    }
    i = j - 1;
  }
  return out;
}

/** Recorta do mapa global só os binds usados no statement. */
export function pickBinds(
  sql: string,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of bindNamesInStatement(sql)) {
    const key = Object.keys(values).find(candidate => candidate.toUpperCase() === name.toUpperCase());
    if (key != null) out[name] = values[key];
  }
  return out;
}
