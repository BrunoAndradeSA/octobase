/* Mascarador de strings/comentários/q-quotes compartilhado por packageMembers
   (Code Assistant) e pelo parser de declarações locais do debug (PRD-005).
   Puro: sem Electron/Oracle. */

const Q_CLOSE: Record<string, string> = { '[': ']', '{': '}', '(': ')', '<': '>' };

export function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9_$#]/.test(ch));
}

export function qQuoteEnd(text: string, qIndex: number): number {
  const open = text[qIndex + 2];
  if (!open) return text.length;
  const close = Q_CLOSE[open] ?? open;
  let i = qIndex + 3;
  while (i < text.length) {
    if (text[i] === close && text[i + 1] === "'") return i + 2;
    i++;
  }
  return text.length;
}

/** Mascara strings/comentários/q-quotes, preservando comprimento e newlines.
    Identificadores entre aspas são mantidos para o splitter não cortar um `;`
    que faça parte do nome. */
export function maskSource(text: string): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;

  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };

  while (i < n) {
    const c = text[i];
    const nx = text[i + 1];

    if (c === '-' && nx === '-') {
      let j = i + 2;
      while (j < n && text[j] !== '\n') j++;
      blank(i, j);
      i = j;
      continue;
    }

    if (c === '/' && nx === '*') {
      let j = i + 2;
      while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j++;
      j = Math.min(n, j + 2);
      blank(i, j);
      i = j;
      continue;
    }

    if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (text[j] === "'") {
          if (text[j + 1] === "'") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      blank(i, j);
      i = j;
      continue;
    }

    if ((c === 'q' || c === 'Q') && nx === "'" && !isWordChar(text[i - 1])) {
      const end = qQuoteEnd(text, i);
      blank(i, end);
      i = end;
      continue;
    }
    if (
      (c === 'n' || c === 'N') &&
      (nx === 'q' || nx === 'Q') &&
      text[i + 2] === "'" &&
      !isWordChar(text[i - 1])
    ) {
      const end = qQuoteEnd(text, i + 1);
      blank(i, end);
      i = end;
      continue;
    }

    if (c === '"') {
      i++;
      while (i < n) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    i++;
  }

  return out.join('');
}

