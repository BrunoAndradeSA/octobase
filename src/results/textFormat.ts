/* Formatadores somente de exibição para CLOB/BLOB.
   O texto original nunca é alterado; o chamador decide usar o resultado
   formatado apenas no Monaco. */

export function prettyJson(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

type XmlNode =
  | { kind: 'element'; name: string; open: string; close: string; selfClosing: boolean; children: XmlNode[] }
  | { kind: 'text'; value: string }
  | { kind: 'comment' | 'cdata' | 'pi' | 'doctype'; raw: string };

function findTagEnd(source: string, start: number): number {
  let quote = '';
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') return i;
  }
  return -1;
}

function findDoctypeEnd(source: string, start: number): number {
  let quote = '';
  let brackets = 0;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '[') brackets++;
    else if (char === ']') brackets = Math.max(0, brackets - 1);
    else if (char === '>' && brackets === 0) return i;
  }
  return -1;
}

function tagName(raw: string, closing: boolean): string {
  let start = closing ? 2 : 1;
  while (start < raw.length && /\s/.test(raw[start])) start++;
  let end = start;
  while (end < raw.length && !/[\s/>]/.test(raw[end])) end++;
  return raw.slice(start, end);
}

function parseXml(source: string): XmlNode[] | null {
  const document: XmlNode[] = [];
  const stack: Extract<XmlNode, { kind: 'element' }>[] = [];
  const append = (node: XmlNode) => {
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else document.push(node);
  };

  let i = 0;
  while (i < source.length) {
    if (source[i] !== '<') {
      const next = source.indexOf('<', i);
      const end = next < 0 ? source.length : next;
      append({ kind: 'text', value: source.slice(i, end) });
      i = end;
      continue;
    }

    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      if (end < 0) return null;
      append({ kind: 'comment', raw: source.slice(i, end + 3) });
      i = end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9);
      if (end < 0) return null;
      append({ kind: 'cdata', raw: source.slice(i, end + 3) });
      i = end + 3;
      continue;
    }
    if (source.startsWith('<?', i)) {
      const end = source.indexOf('?>', i + 2);
      if (end < 0) return null;
      append({ kind: 'pi', raw: source.slice(i, end + 2) });
      i = end + 2;
      continue;
    }
    if (source.slice(i, i + 9).toUpperCase() === '<!DOCTYPE') {
      const end = findDoctypeEnd(source, i + 2);
      if (end < 0) return null;
      append({ kind: 'doctype', raw: source.slice(i, end + 1) });
      i = end + 1;
      continue;
    }
    if (source.startsWith('</', i)) {
      const end = findTagEnd(source, i + 2);
      if (end < 0) return null;
      const raw = source.slice(i, end + 1);
      const name = tagName(raw, true);
      const current = stack[stack.length - 1];
      if (!current || !name || current.name !== name) return null;
      current.close = raw;
      stack.pop();
      i = end + 1;
      continue;
    }

    const end = findTagEnd(source, i + 1);
    if (end < 0) return null;
    const raw = source.slice(i, end + 1);
    const name = tagName(raw, false);
    if (!name) return null;
    const selfClosing = /\/\s*>$/.test(raw);
    const element: Extract<XmlNode, { kind: 'element' }> = {
      kind: 'element',
      name,
      open: raw,
      close: '',
      selfClosing,
      children: [],
    };
    append(element);
    if (!selfClosing) stack.push(element);
    i = end + 1;
  }

  return stack.length ? null : document;
}

function isBlankText(node: XmlNode): boolean {
  return node.kind === 'text' && !node.value.trim();
}

function hasInlineText(children: XmlNode[]): boolean {
  return children.some(
    node => (node.kind === 'text' && Boolean(node.value.trim())) || node.kind === 'cdata',
  );
}

function inlineNode(node: XmlNode): string {
  if (node.kind === 'text') return node.value;
  if (node.kind !== 'element') return node.raw;
  if (node.selfClosing) return node.open;
  return `${node.open}${node.children.map(inlineNode).join('')}${node.close}`;
}

function indent(depth: number): string {
  return '  '.repeat(Math.max(0, depth));
}

function formatNode(node: XmlNode, depth: number): string {
  if (node.kind === 'text') {
    const text = node.value.trim();
    return text ? indent(depth) + text : '';
  }
  if (node.kind !== 'element') return indent(depth) + node.raw.trim();
  if (node.selfClosing) return indent(depth) + node.open;
  if (hasInlineText(node.children)) return indent(depth) + inlineNode(node);

  const meaningful = node.children.filter(child => !isBlankText(child));
  if (!meaningful.length) return indent(depth) + node.open + node.close;
  const inner = meaningful
    .map(child => formatNode(child, depth + 1))
    .filter(Boolean)
    .join('\n');
  return `${indent(depth)}${node.open}\n${inner}\n${indent(depth)}${node.close}`;
}

export function prettyXml(value: string): string {
  if (!value.trim()) return value;
  const parsed = parseXml(value);
  if (!parsed) return value;
  const formatted = parsed
    .filter(node => !isBlankText(node))
    .map(node => formatNode(node, 0))
    .filter(Boolean)
    .join('\n');
  return formatted || value;
}
