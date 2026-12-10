/* Rótulo de tipo de coluna a partir do dicionário (ALL_TAB_COLUMNS).
   Mantém a mesma forma usada pelo Describe e pelo Table Definition Editor. */

export type CatalogTypeRow = {
  DATA_TYPE?: unknown;
  DATA_LENGTH?: unknown;
  CHAR_LENGTH?: unknown;
  DATA_PRECISION?: unknown;
  DATA_SCALE?: unknown;
};

/** Rótulo do tipo a partir de ALL_TAB_COLUMNS (mesma forma usada pelo Describe). */
export function catalogColumnType(row: CatalogTypeRow): string {
  const dataType = String(row.DATA_TYPE ?? '').toUpperCase();
  const charLength = Number(row.CHAR_LENGTH) || 0;
  const dataLength = Number(row.DATA_LENGTH) || 0;
  const precision = row.DATA_PRECISION == null ? null : Number(row.DATA_PRECISION);
  const scale = row.DATA_SCALE == null ? null : Number(row.DATA_SCALE);
  let type = dataType;
  if (/^(VARCHAR2|NVARCHAR2|CHAR|NCHAR)$/.test(dataType)) {
    const size = charLength || dataLength;
    if (size) type = `${dataType}(${size})`;
  } else if (dataType === 'RAW' && dataLength) {
    type = `RAW(${dataLength})`;
  } else if (dataType === 'NUMBER' && precision != null) {
    type = scale != null && scale !== 0 ? `NUMBER(${precision},${scale})` : `NUMBER(${precision})`;
  }
  return type;
}
