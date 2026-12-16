/* Helpers puros de texto Oracle e fingerprint de conexão. Extraídos do
   oracleSessions.ts e cobertos por main-helpers.test.js (M2). */

/* MODULE/ACTION/CLIENT_IDENTIFIER/CLIENT_INFO são bytes no servidor; cortar por
   bytes evita ORA-06502 em nomes com acentos, sem quebrar o UTF-8. */
export function truncateOracleText(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let out = '';
  for (const ch of value) {
    if (Buffer.byteLength(out + ch, 'utf8') > maxBytes) break;
    out += ch;
  }
  return out;
}

/** Identidade do alvo salvo; impede que um Kill use uma conexão editada. */
export function connectionFingerprint(user: string, connectString: string): string {
  return `${user}\u0000${connectString}`;
}
