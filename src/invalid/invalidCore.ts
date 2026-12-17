/* Helpers puros do modal de objetos inválidos (decisão local §2.6).
   Sem imports de runtime: o teste unitário compila só este módulo. */

/** Formatos de data que o modal consome (listagem e resumo). */
export type InvalidRowLike = {
  name: string;
  type: string;
  errorLine: number | null;
  errorText: string | null;
  compilable: boolean;
};

/** `last_ddl_time` chega do Oracle como `YYYY-MM-DD HH24:MI:SS` (hora do
    servidor): reformatamos sem reinterpretar fuso. */
export function formatOracleDateTime(value: string | null | undefined): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw);
  if (!match) return raw;
  const [, year, month, day, hour, minute, second] = match;
  const time = second ? `${hour}:${minute}:${second}` : `${hour}:${minute}`;
  return `${day}/${month}/${year} ${time}`;
}

/** Chave estável de linha para React e para o botão "Compilando…". */
export function invalidObjectKey(obj: { name: string; type: string }): string {
  return `${String(obj.type ?? '').toUpperCase()}|${String(obj.name ?? '')}`;
}

/** Contadores reais do rail — nunca métricas inventadas (DESIGN.md §4). */
export function invalidCounts(
  objects: ReadonlyArray<Pick<InvalidRowLike, 'compilable'>>,
): { total: number; compilable: number; nonCompilable: number } {
  let compilable = 0;
  for (const obj of objects) if (obj.compilable) compilable += 1;
  return {
    total: objects.length,
    compilable,
    nonCompilable: objects.length - compilable,
  };
}

export const MISSING_ERROR_TEXT = 'Erro não registrado no dicionário (USER_ERRORS vazio).';

/** Segunda faixa do item: linha + texto do primeiro erro, ou aviso neutro
    quando USER_ERRORS não tem linha para o objeto (views, sinônimos...). */
export function formatInvalidRowError(
  obj: Pick<InvalidRowLike, 'errorLine' | 'errorText'>,
): string {
  const text = String(obj.errorText ?? '').trim();
  if (!text) return MISSING_ERROR_TEXT;
  return obj.errorLine != null && obj.errorLine > 0
    ? `linha ${obj.errorLine}: ${text}`
    : text;
}

/** Resumo do "Compilar todos" — só números reais devolvidos pelo main. */
export function formatCompileAllSummary(result: {
  compiled: number;
  remaining: number;
  failures?: ReadonlyArray<unknown>;
}): string {
  const parts = [`${result.compiled} objeto(s) compilado(s)`];
  parts.push(
    result.remaining > 0
      ? `${result.remaining} ainda inválido(s)`
      : 'nenhum objeto inválido restante',
  );
  if (result.failures?.length) {
    parts.push(`${result.failures.length} com erro de compilação`);
  }
  return parts.join(' · ');
}
