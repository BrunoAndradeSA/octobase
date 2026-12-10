/* Construtor do SELECT da linked query de FK — puro, sem React/Electron.
   A aba gerada é autossuficiente (literais Oracle escapados) para continuar
   editável e reexecutável. DATE/TIMESTAMP ficam de fora: o renderer só tem o
   ISO sanitizado e reconstruir o literal poderia buscar a linha errada. */

export type FkRef = {
  constraint: string;
  refOwner: string;
  refTable: string;
  columns: string[];
  refColumns: string[];
};

export type LinkedQueryRequest = { sql: string; label: string };

const NUMERIC = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function typeName(type: string | null | undefined): string {
  return String(type ?? '').trim().toUpperCase();
}

function isNumericType(type: string): boolean {
  return (
    type.startsWith('NUMBER') ||
    type.startsWith('FLOAT') ||
    type.startsWith('BINARY_FLOAT') ||
    type.startsWith('BINARY_DOUBLE') ||
    type.startsWith('INTEGER') ||
    type.startsWith('DECIMAL')
  );
}

function isCharType(type: string): boolean {
  return (
    type.startsWith('VARCHAR2') ||
    type.startsWith('NVARCHAR2') ||
    type.startsWith('CHAR') ||
    type.startsWith('NCHAR')
  );
}

function isTimeType(type: string): boolean {
  return type.startsWith('DATE') || type.startsWith('TIMESTAMP') || type.startsWith('INTERVAL');
}

export function quoteOracleIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function sqlLiteral(value: unknown, type: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const t = typeName(type);
  if (!t || isTimeType(t) || t.startsWith('ROWID') || t.startsWith('UROWID')) return null;

  if (isCharType(t)) {
    if (typeof value === 'object') return null;
    const text = String(value);
    if (text === '') return null;
    const prefix = t.startsWith('NCHAR') || t.startsWith('NVARCHAR2') ? 'N' : '';
    return `${prefix}'${text.replace(/'/g, "''")}'`;
  }

  if (isNumericType(t)) {
    const text =
      typeof value === 'number'
        ? Number.isFinite(value)
          ? String(value)
          : ''
        : String(value).trim();
    return NUMERIC.test(text) ? text : null;
  }

  if (t.startsWith('RAW')) {
    if (typeof value !== 'string') return null;
    const hex = value.trim();
    if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length % 2 !== 0) return null;
    return `hextoraw('${hex.toUpperCase()}')`;
  }

  return null;
}

export function buildLinkedQuery(
  fk: FkRef,
  row: Record<string, unknown>,
  typeOf: (column: string) => string | null | undefined,
): LinkedQueryRequest | null {
  if (!fk?.refOwner || !fk?.refTable) return null;
  if (!Array.isArray(fk.columns) || !Array.isArray(fk.refColumns)) return null;
  if (!fk.columns.length || fk.columns.length !== fk.refColumns.length) return null;

  const predicates: string[] = [];
  for (let i = 0; i < fk.columns.length; i++) {
    const source = fk.columns[i];
    const target = fk.refColumns[i];
    const value = row?.[source];
    if (value === null || value === undefined) return null;
    const literal = sqlLiteral(value, typeOf(source));
    if (literal === null) return null;
    predicates.push(`${quoteOracleIdent(target)} = ${literal}`);
  }

  const target = `${quoteOracleIdent(fk.refOwner)}.${quoteOracleIdent(fk.refTable)}`;
  return {
    sql: `select * from ${target} where ${predicates.join(' and ')}`,
    label: `${fk.refOwner}.${fk.refTable} (${fk.constraint})`,
  };
}

/* O grid re-renderiza a cada tecla e a cada patch do tab. O SELECT de FK só
   depende da linha (objeto imutável: editar cria um novo) e da definição da
   FK, então o cache por linha evita remontar a mesma query a cada render.
   `null` também é memorizado: a célula sem link não recalcula a elegibilidade. */
const linkedCache = new WeakMap<object, Map<string, LinkedQueryRequest | null>>();
function fkKey(fk: FkRef): string {
  return [
    fk.constraint,
    fk.refOwner,
    fk.refTable,
    fk.columns.join(','),
    fk.refColumns.join(','),
  ].join('\u0000');
}
export function cachedLinkedQuery(
  fk: FkRef,
  row: Record<string, unknown>,
  typeOf: (column: string) => string | null | undefined,
): LinkedQueryRequest | null {
  if (!row || typeof row !== 'object') return buildLinkedQuery(fk, row, typeOf);
  let byFk = linkedCache.get(row);
  if (!byFk) {
    byFk = new Map();
    linkedCache.set(row, byFk);
  }
  const key = fkKey(fk);
  if (byFk.has(key)) return byFk.get(key) ?? null;
  const built = buildLinkedQuery(fk, row, typeOf);
  byFk.set(key, built);
  return built;
}
