/* Mensagens de erro de sessão/Kill: primeira linha do Oracle e mapeamento
   ORA→código de negócio. Puro e testado (M2). */

export function oracleMessage(error: unknown): string {
  return String((error as any)?.message ?? error ?? '').split('\n')[0];
}

export function sessionKillError(error: unknown): { ok: false; code: string; error: string } {
  const message = oracleMessage(error);
  if (/ORA-01031/.test(message)) {
    return {
      ok: false,
      code: 'E_PRIVILEGE',
      error:
        'Privilégio insuficiente para encerrar sessões. Use SYSDBA ou conceda ALTER SYSTEM ao usuário SYSOPER.',
    };
  }
  if (/ORA-00030/.test(message)) {
    return {
      ok: false,
      code: 'E_NO_SESSION',
      error: 'A sessão não existe mais — ela pode ter sido encerrada por outro cliente.',
    };
  }
  if (/ORA-00031/.test(message)) {
    return {
      ok: false,
      code: 'E_KILL_PENDING',
      error: 'A sessão já está marcada para encerramento; aguarde o Oracle concluir.',
    };
  }
  return { ok: false, code: 'E_KILL', error: message || 'Falha ao encerrar a sessão.' };
}
