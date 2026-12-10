/** Referência canônica a um objeto Oracle, compartilhada por Explorer, editor,
    navegação e (futuramente) Command Window. `subname` identifica membro de
    package/type quando a referência aponta para um subprograma. */
export type ObjectRef = {
  owner: string;
  name: string;
  type: string;
  /** Membro de package/type; ausente em referências ao objeto inteiro. */
  subname?: string | null;
};
