/* DESCRIBE da Command Window. Não conhece IPC: recebe um executor injetado e
   devolve linhas de transcript. ALL_OBJECTS resolve o tipo; tabelas/views usam
   ALL_TAB_COLUMNS e rotinas usam ALL_ARGUMENTS/ALL_PROCEDURES. */
import { catalogColumnType } from '../../electron/catalogType';
import { formatCommandTable, type CommandOutputLine } from './commandFormat';
import type { CommandWindowTarget } from './commandParser';

export type DescribeRow = Record<string, any>;
export type DescribeExecutor = (
  sql: string,
  binds: Record<string, unknown>,
) => Promise<DescribeRow[]>;

function ownerOf(target: CommandWindowTarget, currentUser: string): string {
  /* Unquoted já vem maiúsculo do parser; citado preserva a caixa. */
  return target.owner || currentUser.toUpperCase();
}

function targetLabel(owner: string, target: CommandWindowTarget): string {
  return `${owner}.${target.name}${target.subname ? `.${target.subname}` : ''}`;
}

function tableLines(columns: string[], rows: DescribeRow[]): CommandOutputLine[] {
  return formatCommandTable(columns, rows).map(text => ({ tone: 'output', text }));
}

function argumentLines(rows: DescribeRow[]): CommandOutputLine[] {
  if (!rows.length) return [{ tone: 'meta', text: '(sem argumentos)' }];
  return tableLines(
    ['SOBRECARGA', 'ARGUMENTO', 'TIPO', 'MODO', 'POSIÇÃO'],
    rows.map(row => [
      row.OVERLOAD == null
        ? row.SUBPROGRAM_ID == null
          ? '-'
          : String(row.SUBPROGRAM_ID)
        : String(row.OVERLOAD),
      row.ARGUMENT_NAME == null ? '(retorno)' : String(row.ARGUMENT_NAME),
      String(row.DATA_TYPE ?? ''),
      String(row.IN_OUT ?? 'IN'),
      row.POSITION == null ? '' : String(row.POSITION),
    ]),
  );
}

export async function describeObject(
  exec: DescribeExecutor,
  target: CommandWindowTarget,
  currentUser: string,
): Promise<CommandOutputLine[]> {
  const owner = ownerOf(target, currentUser);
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
    return [{ tone: 'error', text: `Objeto ${label} não encontrado.` }];
  }

  const lines: CommandOutputLine[] = [
    { tone: 'meta', text: `DESCRIBE ${label} — ${objectType}` },
  ];

  if (/^(TABLE|VIEW|MATERIALIZED VIEW)$/.test(objectType)) {
    const columns = await exec(
      `select column_name, data_type, data_length, char_length,
              data_precision, data_scale, nullable
         from all_tab_columns
        where owner = :owner and table_name = :name
        order by column_id`,
      binds,
    );
    if (!columns.length) lines.push({ tone: 'meta', text: '(0 coluna(s))' });
    else {
      lines.push(
        ...tableLines(
          ['COLUNA', 'TIPO', 'OBRIGATÓRIO'],
          columns.map(row => [
            String(row.COLUMN_NAME ?? ''),
            catalogColumnType(row),
            row.NULLABLE === 'N' ? 'SIM' : 'NÃO',
          ]),
        ),
      );
    }
    return lines;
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
    lines.push(...argumentLines(args));
    return lines;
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
    if (!members.length) lines.push({ tone: 'meta', text: '(nenhum subprograma)' });
    else {
      lines.push(
        ...tableLines(
          ['SUBPROGRAMA'],
          members.map(row => [String(row.PROCEDURE_NAME ?? '')]),
        ),
      );
    }
    return lines;
  }

  const args = await exec(
    `select overload, subprogram_id, argument_name, data_type, in_out, position
       from all_arguments
      where owner = :owner and object_name = :name
      order by subprogram_id, overload nulls first, position`,
    binds,
  );
  lines.push(...argumentLines(args));
  return lines;
}
