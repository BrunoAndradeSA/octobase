/* Tipos das abas de detalhe, separados do App para que `detailTabs` possa ser
   testado sem compilar o App inteiro. */

/** Tipos com detalhe próprio; os demais continuam abrindo a fonte em all_source. */
export type ObjectKind = 'TABLE' | 'VIEW' | 'SEQUENCE' | 'INDEX' | 'PACKAGE' | 'JOB';

export type DetailTab =
  | 'structure'
  | 'data'
  | 'constraints'
  | 'indexes'
  | 'tables'
  | 'model'
  | 'properties'
  | 'ddl'
  | 'spec'
  | 'body';

export type BottomTab = 'results' | 'source' | 'calls' | DetailTab;
