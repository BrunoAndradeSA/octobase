/* DDL de DROP do Explorer: citação de identificador, tipos suportados e
   sufixos reativos (cascade constraints/force). Puro e testado (M2). */
import { normalizeCompileType } from './compileText';

/** Nome já no formato de banco; sempre citado por segurança de caixa e
    palavras reservadas — `"SCOTT"."EMP"` é aceito pelo Oracle em todos os
    comandos DDL desta lista. */
export function oracleQuotedIdent(value: unknown): string {
  /* Preserva a caixa de objetos citados ("MyPackage"); os nomes unquoted do
     dicionário já chegam em maiúsculas. */
  return `"${String(value ?? '').trim().replace(/"/g, '""')}"`;
}

/* Tipos com DDL de drop direto e único — sufixos `drop `, `drop public `,
   `BODY`, `cascade constraint`, ` cascade`. Tipos especiais (AQ, scheduler,
   job, dblink) e itens de sistema (LOB) ficam fora: exigem blocos PL/SQL
   diferentes ou dono diferente (registrado como lacuna em docs/GUIDELINES.md). */
export const DROP_DDL_TYPES = new Set<string>([
  'TABLE',
  'VIEW',
  'MATERIALIZED VIEW',
  'SYNONYM',
  'PACKAGE',
  'PACKAGE BODY',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'TYPE',
  'TYPE BODY',
  'SEQUENCE',
  'INDEX',
]);

/* Sufixos de dependência: `cascade constraints` em ORA-2449 (drop de TABLE
   referenciada por FKs) e `force` em ORA-2303 (drop de TYPE com
   tabelas/objetos dependentes). O próximo sufixo é confirmado pelo usuário no
   diálogo. */
export function buildDropDdl(
  type: string,
  owner: string,
  name: string,
  cascade: string,
): string {
  const t = normalizeCompileType(type);
  const o = oracleQuotedIdent(owner);
  const n = oracleQuotedIdent(name);
  let ddl: string;
  switch (t) {
    case 'TABLE':
      ddl = `drop table ${o}.${n}`;
      break;
    case 'VIEW':
      ddl = `drop view ${o}.${n}`;
      break;
    case 'MATERIALIZED VIEW':
      ddl = `drop materialized view ${o}.${n}`;
      break;
    case 'SYNONYM':
      // all_objects lista sinônimos públicos com owner PUBLIC — "drop public synonym"
      ddl = owner.trim().toUpperCase() === 'PUBLIC' ? `drop public synonym ${n}` : `drop synonym ${o}.${n}`;
      break;
    case 'PACKAGE':
      ddl = `drop package ${o}.${n}`;
      break;
    case 'PACKAGE BODY':
      ddl = `drop package body ${o}.${n}`;
      break;
    case 'PROCEDURE':
      ddl = `drop procedure ${o}.${n}`;
      break;
    case 'FUNCTION':
      ddl = `drop function ${o}.${n}`;
      break;
    case 'TRIGGER':
      ddl = `drop trigger ${o}.${n}`;
      break;
    case 'TYPE':
      ddl = `drop type ${o}.${n}`;
      break;
    case 'TYPE BODY':
      ddl = `drop type body ${o}.${n}`;
      break;
    case 'SEQUENCE':
      ddl = `drop sequence ${o}.${n}`;
      break;
    case 'INDEX':
      ddl = `drop index ${o}.${n}`;
      break;
    default:
      throw new Error(`Tipo de objeto não droppável: ${t || '(vazio)'}.`);
  }
  if (cascade) {
    if (t === 'TABLE') ddl += ' cascade constraints';
    else if (t === 'TYPE') ddl += ' force';
  }
  return ddl;
}
