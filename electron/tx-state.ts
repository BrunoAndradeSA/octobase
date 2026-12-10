/* Pendência de transação da sessão: heurística por verbo do statement. Usada pelo
   main (guarda de troca/desconexão e estado devolvido ao renderer) e pelo brilho de
   Commit/Rollback no topbar.
   DML abre transação (espera commit/rollback); DDL, COMMIT e ROLLBACK simples encerram;
   consulta, `rollback to savepoint` e `alter session` não mexem. Falso-positivo é
   aceitável (pede confirmação a mais); falso-negativo não. */

export type TxEffect = 'open' | 'close' | 'keep';

const OPENS =
  /^\s*(insert|update|delete|merge|lock|call|begin|declare|set\s+transaction)\b/i;
const CLOSES =
  /^\s*(create|alter|drop|truncate|grant|revoke|comment|rename|purge|audit|noaudit|flashback|analyze|commit|rollback)\b/i;
const KEEP = /^\s*(select|with|values)\b/i;
const LOCK = /\bfor\s+update\b/i;
// ALTER SESSION/SYSTEM não comita a transação aberta; COMMIT/ROLLBACK TO SAVEPOINT também não.
const KEEP_SPECIAL = /^\s*(alter\s+(session|system)|rollback\b[\s\S]*\bto\b|savepoint)\b/i;
/* `WITH ... DML` (23ai) abre transação, ao contrário do `WITH ... SELECT`.
   Falso-positivo é aceitável (pede confirmação a mais); o que não pode é
   classificar DML como keep (rollback silencioso). */
const WITH_DML = /^\s*with\b[\s\S]*?\b(insert|update|delete|merge)\b/i;
/* EXPLAIN PLAN insere em plan_table: abre transação. */
const EXPLAIN = /^\s*explain\b/i;

/** Efeito do statement na transação: 'open' abre, 'close' encerra, 'keep' não mexe. */
export function txEffect(sql: string): TxEffect {
  // Comentários fora: não mudam o primeiro verbo nem escondem um `for update`.
  const body = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  if (KEEP_SPECIAL.test(body)) return 'keep';
  if (LOCK.test(body)) return 'open'; // consulta com lock também espera commit
  if (CLOSES.test(body)) return 'close';
  if (EXPLAIN.test(body)) return 'open'; // EXPLAIN PLAN grava em plan_table
  if (WITH_DML.test(body)) return 'open'; // WITH ... INSERT/UPDATE/DELETE/MERGE
  if (KEEP.test(body)) return 'keep';
  if (OPENS.test(body)) return 'open';
  return 'open'; // desconhecido: conservador, assume que a sessão pode estar devendo
}

/** Próxima pendência depois de um statement que rodou. */
export function nextTxDirty(pending: boolean, sql: string): boolean {
  const effect = txEffect(sql);
  if (effect === 'open') return true;
  if (effect === 'close') return false;
  return pending;
}
