/* Pilha de navegação do popup de Modelo de view. Puro para testar ciclo,
   limite e Voltar sem DOM. */

export type ViewRef = { owner: string; name: string };

export type ViewJoinStack = {
  stack: ViewRef[];
  index: number;
  blocked?: 'cycle' | 'limit';
};

export const VIEW_JOIN_STACK_LIMIT = 16;

export function viewKey(ref: ViewRef): string {
  return `${ref.owner.toUpperCase()}.${ref.name.toUpperCase()}`;
}

export function currentView(state: ViewJoinStack): ViewRef {
  return state.stack[state.index];
}

export function pushView(
  state: ViewJoinStack,
  ref: ViewRef,
  limit: number = VIEW_JOIN_STACK_LIMIT,
): ViewJoinStack {
  const key = viewKey(ref);
  const path = state.stack.slice(0, state.index + 1);
  if (path.some(item => viewKey(item) === key)) {
    return { stack: state.stack, index: state.index, blocked: 'cycle' };
  }
  if (path.length >= limit) {
    return { stack: state.stack, index: state.index, blocked: 'limit' };
  }
  const stack = [...path, ref];
  return { stack, index: stack.length - 1 };
}

export function popView(state: ViewJoinStack): ViewJoinStack {
  if (state.index <= 0) return { stack: state.stack, index: 0 };
  return { stack: state.stack, index: state.index - 1 };
}
