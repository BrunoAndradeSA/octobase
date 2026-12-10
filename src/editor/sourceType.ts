/* Tipos com fonte editável no Program Window — movido de App.tsx (plano
   estado-por-aba, Task 5): o App e o ResultsPanel (sourceEditTarget) precisam
   do predicado sem ciclo de runtime. Puro (só dados + normalizeType). */
import { normalizeType } from '../explorer/objectTypes';

/* Objetos cuja fonte armazenada em ALL_SOURCE pode ser recompilada como DDL.
   Views e materialized views ficam fora do Program Window: a fonte delas é o
   DDL de DBMS_METADATA, não ALL_SOURCE. */
const COMPILABLE_SOURCE_TYPES = new Set([
  'PROCEDURE',
  'FUNCTION',
  'PACKAGE',
  'PACKAGE BODY',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
]);

export function isCompilableSourceType(type: string): boolean {
  return COMPILABLE_SOURCE_TYPES.has(normalizeType(type));
}
