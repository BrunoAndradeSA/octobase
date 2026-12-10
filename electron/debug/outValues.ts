import type { TargetValue } from './target';

export type OutParameterSlot = {
  name: string;
  mode: 'OUT' | 'IN OUT';
  dataType: string;
  bindName: string;
};

/** Correlaciona parâmetros OUT/IN OUT aos binds posicionais p1..pN. */
export function outParameterSlots(values: TargetValue[] | undefined): OutParameterSlot[] {
  const slots: OutParameterSlot[] = [];
  (values ?? []).forEach((parameter, index) => {
    const mode = String(parameter.mode ?? 'IN')
      .toUpperCase()
      .replace(/\s*\/\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (mode !== 'OUT' && mode !== 'IN OUT') return;
    slots.push({
      name: parameter.name,
      mode,
      dataType: parameter.dataType,
      bindName: `p${index + 1}`,
    });
  });
  return slots;
}
