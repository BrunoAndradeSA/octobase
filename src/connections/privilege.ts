import type { PrivilegeKey } from './types';

/** Rótulo acessível da coroa; `null` para conexões sem privilégio administrativo. */
export function privilegeCrownLabel(privilege: PrivilegeKey): string | null {
  if (privilege === 'sysdba') return 'Conexão SYSDBA';
  if (privilege === 'sysoper') return 'Conexão SYSOPER';
  return null;
}

/** Nome acessível da linha da árvore, incluindo a coroa e o estado das abas. */
export function connectionRowAriaLabel(args: {
  name: string;
  privilege: PrivilegeKey;
  active: boolean;
  openTabs: number;
}): string {
  const crown = privilegeCrownLabel(args.privilege);
  const state = args.active
    ? ' (aba ativa)'
    : args.openTabs > 0
      ? ` (${args.openTabs} aba(s) aberta(s))`
      : '';
  return `${args.name}${crown ? `, ${crown}` : ''}${state}`;
}
