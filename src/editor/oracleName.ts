/* Regra única de identificador Oracle inserido pelo autocomplete.
   Nomes simples do dicionário são maiúsculos e podem entrar sem aspas; quando
   o chamador pede minúsculas (SQL Window), o identificador simples desce sem
   aspas — minúsculo sem aspas resolve o mesmo objeto maiúsculo. Nomes mistos/
   minúsculos ou iguais a palavra reservada só são o mesmo objeto se citados,
   então preservam caixa e aspas. Módulo puro: a lista de reservadas é injetada. */
const SIMPLE_IDENTIFIER = /^[A-Z][A-Z0-9_$#]*$/;

export function oracleName(
  name: string,
  reserved: ReadonlySet<string>,
  lowercase = false,
): string {
  if (SIMPLE_IDENTIFIER.test(name) && !reserved.has(name)) {
    return lowercase ? name.toLowerCase() : name;
  }
  return `"${name.replace(/"/g, '""')}"`;
}
