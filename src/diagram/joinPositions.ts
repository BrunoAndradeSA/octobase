/* Posições livres dos cards do Modelo de joins. O cache vive só na memória do
   renderer e é chaveado pela view (owner.name), para sobreviver à troca de
   abas e ao popup. Trocar o layout limpa a entrada. */

export type JoinPosition = { x: number; y: number };

const positions = new Map<string, Map<string, JoinPosition>>();

export function joinPositionKey(owner: string, name: string): string {
  return `${owner.toUpperCase()}.${name.toUpperCase()}`;
}

export function loadJoinPositions(key: string): Map<string, JoinPosition> {
  const found = positions.get(key);
  return found ? new Map(found) : new Map();
}

export function saveJoinPositions(
  key: string,
  value: ReadonlyMap<string, JoinPosition>,
): void {
  if (value.size === 0) {
    positions.delete(key);
    return;
  }
  positions.set(key, new Map(value));
}

export function clearJoinPositions(key: string): void {
  positions.delete(key);
}

export function clearAllJoinPositions(): void {
  positions.clear();
}
