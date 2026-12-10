/* Texto vivo e id de commit do Program Window — o editor é NÃO-controlado e o
   commit para o estado é throttled (~150ms, mesmo scheduler do SQL Editor em
   src/editor/sqlCommit.ts), então o modelo do Monaco é a fonte de verdade e o
   estado pode estar defasado na tecla. Puro e testado:
   electron/tests/program-source.test.js (npm run test:program-source). */

/** Chave de unit do modelo — espelha o retorno de unitPathKey (programDocument). */
export type ProgramUnitKey = 'spec' | 'body' | 'main';

/** Caminho do modelo Monaco de uma unit: fonte única do path do ProgramEditor e
    da leitura viva em compileProgram (src/App.tsx). */
export function programModelPath(tabId: string, unitKey: ProgramUnitKey): string {
  return `program-${tabId}-${unitKey}.plsql`;
}

/** Id de commit do Program Window: aba e unit capturados NA TECLA. O scheduler
    compara o id inteiro — trocar de unit (ou de aba) muda o id e faz flush do
    pendente anterior, então o último texto digitado nunca se perde. */
export function makeProgramCommitId(tabId: string, unitIdx: number): string {
  return `${tabId}|${unitIdx}`;
}

/** Inverso de makeProgramCommitId; id malformado vira null (apply ignora). */
export function parseProgramCommitId(
  id: string | null,
): { tabId: string; unitIdx: number } | null {
  if (!id) return null;
  const at = id.lastIndexOf('|');
  if (at <= 0) return null;
  const tail = id.slice(at + 1);
  if (!/^\d+$/.test(tail)) return null;
  return { tabId: id.slice(0, at), unitIdx: Number(tail) };
}

/** Texto vivo do modelo quando existe (unit exibida ao menos uma vez); sem
    modelo, o texto do estado — unit nunca exibida não tem digitação própria. */
export function resolveProgramUnitText(
  model: { getValue(): string } | null | undefined,
  stateText: string,
): string {
  return model ? model.getValue() : stateText;
}
