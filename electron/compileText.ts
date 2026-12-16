/* Utilidades puras de compilação PL/SQL: tipos compiláveis, normalização de
   tipo e ajuste do DDL antes de enviar ao Oracle. Extraídas do G1-main e
   cobertas por main-helpers.test.js (M2). */

export const COMPILABLE_SOURCE_TYPES = new Set([
  'PROCEDURE',
  'FUNCTION',
  'PACKAGE',
  'PACKAGE BODY',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
]);

/** Detecta um CREATE já presente, ignorando comentários iniciais. */
export function startsWithCreate(source: string): boolean {
  let s = source.replace(/^\uFEFF/, '');
  for (;;) {
    const m = s.match(/^\s*(?:--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)\s*/);
    if (!m) break;
    s = s.slice(m[0].length);
  }
  return /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?/i.test(s);
}

/** Mantém as linhas iniciais intactas (ALL_ERRORS.LINE ↔ editor) e remove só
    um "/" isolado na última linha, que é sintaxe de SQL*Plus, não do driver. */
export function cleanCompileDdl(ddl: string): string {
  const lines = ddl.trimEnd().split(/\r?\n/);
  if (lines.length && lines[lines.length - 1].trim() === '/') lines.pop();
  return lines.join('\n');
}

export function normalizeCompileType(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}
