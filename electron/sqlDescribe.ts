/* DESCRIBE compartilhado entre SQL Window e Command Window. Puro: recebe um
   executor injetado e devolve as linhas estruturadas do dicionário. A SQL
   Window usa como resultado de grid; a Command Window formata o mesmo
   resultado em transcript. ALL_OBJECTS resolve o tipo; tabelas/views usam
   ALL_TAB_COLUMNS e rotinas usam ALL_ARGUMENTS/ALL_PROCEDURES. */
import { catalogColumnType } from './catalogType';

export type DescribeTarget = {
  owner: string;
  name: string;
  subname?: string | null;
};

export type DescribeRow = Record<string, any>;

export type DescribeExecutor = (
  sql: string,
  binds: Record<string, unknown>,
) => Promise<DescribeRow[]>;

export type DescribeCommand =
  | { kind: 'none' }
  | { kind: 'error'; message: string }
  | { kind: 'describe'; target: DescribeTarget };

export type DescribeResult = {
  objectType: string;
  label: string;
  columns: string[];
  rows: DescribeRow[];
  missing: boolean;
  emptyText?: string;
};

type ParsedPart = { text: string; quoted: boolean };

/** Divide `owner.objeto.membro` respeitando identificadores citados com `""`.
    Devolve null para mais de três partes ou sintaxe inválida. */
function splitObjectParts(text: string): ParsedPart[] | null {
  const parts: ParsedPart[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) return null;
    const ch = text[i];
    if (ch === '"') {
      i++;
      let value = '';
      let closed = false;
      while (i < text.length) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        value += text[i];
        i++;
      }
      if (!closed || !value) return null;
      parts.push({ text: value, quoted: true });
    } else {
      const start = i;
      while (i < text.length && /[A-Za-z0-9_$#]/.test(text[i])) i++;
      if (i === start) return null;
      parts.push({ text: text.slice(start, i).toUpperCase(), quoted: false });
    }
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) break;
    if (text[i] !== '.') return null;
    i++;
  }
  return parts.length >= 1 && parts.length <= 3 ? parts : null;
}

/** Resolve o alvo de DESCRIBE no vocabulário do ObjectRef. Sem owner explícito
    o chamador usa o schema da sessão; aqui só preservamos o que foi digitado. */
export function parseObjectTarget(text: string): DescribeTarget | null {
  const parts = splitObjectParts(text.trim());
  if (!parts) return null;
  if (parts.length === 1) {
    return { owner: '', name: parts[0].text };
  }
  if (parts.length === 2) {
    return { owner: parts[0].text, name: parts[1].text };
  }
  return {
    owner: parts[0].text,
    name: parts[1].text,
    subname: parts[2].text,
  };
}

function stripLeadingComments(sql: string): string {
  let s = sql.trimStart();
  while (s) {
    if (s.startsWith('--')) {
      const nl = s.search(/\r?\n/);
      s = nl < 0 ? '' : s.slice(nl).trimStart();
      continue;
    }
    if (s.startsWith('/*')) {
      const end = s.indexOf('*/', 2);
      s = end < 0 ? '' : s.slice(end + 2).trimStart();
      continue;
    }
    break;
  }
  return s;
}

/** Remove comentários fora de identificadores citados; preserva `"a--b"`. */
function stripCommentsOutsideQuotes(text: string): string {
  let out = '';
  let inQuote = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const nx = text[i + 1] ?? '';
    if (inQuote) {
      out += c;
      if (c === '"') {
        if (nx === '"') {
          out += nx;
          i += 2;
          continue;
        }
        inQuote = false;
      }
      i++;
      continue;
    }
    if (c === '"') {
      inQuote = true;
      out += c;
      i++;
      continue;
    }
    if (c === '-' && nx === '-') {
      i += 2;
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
      out += ' ';
      continue;
    }
    if (c === '/' && nx === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      out += ' ';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Reconhece `DESC`/`DESCRIBE` no início de um statement (SQL*Plus). Qualquer
    outro texto devolve `none` e segue para o driver como SQL comum. */
export function parseDescribeCommand(sql: string): DescribeCommand {
  const body = stripLeadingComments(sql);
  const match = /^(describe|desc)(?![\w$#])([\s\S]*)$/i.exec(body);
  if (!match) return { kind: 'none' };
  const targetText = stripCommentsOutsideQuotes(match[2])
    .replace(/[\s;/]+$/, '')
    .trim();
  if (!targetText) {
    return {
      kind: 'error',
      message: 'Informe o objeto: DESCRIBE [owner.]objeto[.membro].',
    };
  }
  const target = parseObjectTarget(targetText);
  if (!target) {
    return {
      kind: 'error',
      message: `Objeto inválido para DESCRIBE: ${targetText}.`,
    };
  }
  return { kind: 'describe', target };
}

const ARGUMENT_COLUMNS = ['SOBRECARGA', 'ARGUMENTO', 'TIPO', 'MODO', 'POSIÇÃO'];

function ownerOf(target: DescribeTarget, defaultOwner: string): string {
  /* Unquoted já vem maiúsculo do parser; citado preserva a caixa. */
  return target.owner || String(defaultOwner ?? '').toUpperCase();
}

function targetLabel(owner: string, target: DescribeTarget): string {
  return `${owner}.${target.name}${target.subname ? `.${target.subname}` : ''}`;
}

function argumentRows(rows: DescribeRow[]): DescribeRow[] {
  return rows.map(row => ({
    SOBRECARGA:
      row.OVERLOAD == null
        ? row.SUBPROGRAM_ID == null
          ? '-'
          : String(row.SUBPROGRAM_ID)
        : String(row.OVERLOAD),
    ARGUMENTO: row.ARGUMENT_NAME == null ? '(retorno)' : String(row.ARGUMENT_NAME),
    TIPO: String(row.DATA_TYPE ?? ''),
    MODO: String(row.IN_OUT ?? 'IN'),
    POSIÇÃO: row.POSITION == null ? '' : String(row.POSITION),
  }));
}

export async function describeTarget(
  exec: DescribeExecutor,
  target: DescribeTarget,
  defaultOwner: string,
): Promise<DescribeResult> {
  const owner = ownerOf(target, defaultOwner);
  const label = targetLabel(owner, target);
  const binds = { owner, name: target.name };

  const found = await exec(
    `select object_type from (
       select object_type from all_objects
        where owner = :owner and object_name = :name
          and object_type not in ('PACKAGE BODY', 'TYPE BODY')
        order by decode(object_type, 'TABLE', 0, 'VIEW', 1, 'MATERIALIZED VIEW', 2, 'SYNONYM', 3, 4)
     ) where rownum = 1`,
    binds,
  );
  const objectType = String(found[0]?.OBJECT_TYPE ?? '').toUpperCase();
  if (!objectType) {
    return { missing: true, label, objectType: '', columns: [], rows: [] };
  }

  if (/^(TABLE|VIEW|MATERIALIZED VIEW)$/.test(objectType)) {
    const columns = await exec(
      `select column_name, data_type, data_length, char_length,
              data_precision, data_scale, nullable
         from all_tab_columns
        where owner = :owner and table_name = :name
        order by column_id`,
      binds,
    );
    return {
      missing: false,
      label,
      objectType,
      columns: ['COLUNA', 'TIPO', 'OBRIGATÓRIO'],
      rows: columns.map(row => ({
        COLUNA: String(row.COLUMN_NAME ?? ''),
        TIPO: catalogColumnType(row),
        OBRIGATÓRIO: row.NULLABLE === 'N' ? 'SIM' : 'NÃO',
      })),
      emptyText: '(0 coluna(s))',
    };
  }

  if (target.subname) {
    const args = await exec(
      `select a.overload, a.subprogram_id, a.argument_name, a.data_type,
              a.in_out, a.position
         from all_arguments a
        where a.owner = :owner and a.object_name = :name
          and exists (
            select 1 from all_procedures p
             where p.owner = a.owner and p.object_name = a.object_name
               and p.subprogram_id = a.subprogram_id
               and p.procedure_name = :subname
          )
        order by a.subprogram_id, a.overload nulls first, a.position`,
      { ...binds, subname: target.subname },
    );
    return {
      missing: false,
      label,
      objectType,
      columns: ARGUMENT_COLUMNS,
      rows: argumentRows(args),
      emptyText: '(sem argumentos)',
    };
  }

  if (objectType === 'PACKAGE' || objectType === 'TYPE') {
    const members = await exec(
      `select distinct procedure_name
         from all_procedures
        where owner = :owner and object_name = :name
          and procedure_name is not null
        order by procedure_name`,
      binds,
    );
    return {
      missing: false,
      label,
      objectType,
      columns: ['SUBPROGRAMA'],
      rows: members.map(row => ({
        SUBPROGRAMA: String(row.PROCEDURE_NAME ?? ''),
      })),
      emptyText: '(nenhum subprograma)',
    };
  }

  const args = await exec(
    `select overload, subprogram_id, argument_name, data_type, in_out, position
       from all_arguments
      where owner = :owner and object_name = :name
      order by subprogram_id, overload nulls first, position`,
    binds,
  );
  return {
    missing: false,
    label,
    objectType,
    columns: ARGUMENT_COLUMNS,
    rows: argumentRows(args),
    emptyText: '(sem argumentos)',
  };
}
