/* Comparação exata de NUMBER que o IPC entrega como texto (38 dígitos).
   Não usa Number/double: 12345678901234567890 e ...891 precisam ordenar
   corretamente. Aceita sinal, decimal e notação científica. */
type ParsedNumber = { sign: -1 | 0 | 1; digits: bigint; exp10: number };

const NUMBER_TEXT = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const MAX_EXP = 1000;

function parseNumberText(value: string): ParsedNumber | null {
  const text = value.trim();
  if (!text) return null;
  const match = NUMBER_TEXT.exec(text);
  if (!match) return null;
  const [, signText, intPart = '', fracPart = '', expText] = match;
  if (!intPart && !fracPart) return null;
  const digitsText = `${intPart}${fracPart}`.replace(/^0+/, '');
  if (!digitsText) return { sign: 0, digits: 0n, exp10: 0 };
  const exp10 = Number(expText ?? '0') - fracPart.length;
  if (!Number.isSafeInteger(exp10) || Math.abs(exp10) > MAX_EXP) return null;
  return {
    sign: signText === '-' ? -1 : 1,
    digits: BigInt(digitsText),
    exp10,
  };
}

/** -1/0/1, ou null quando um dos lados não é numérico. */
export function compareNumberText(a: unknown, b: unknown): number | null {
  const left = parseNumberText(String(a ?? ''));
  const right = parseNumberText(String(b ?? ''));
  if (!left || !right) return null;
  if (left.sign !== right.sign) return left.sign < right.sign ? -1 : 1;
  if (left.sign === 0) return 0;
  /* Alinha os expoentes para comparar os mantissas como inteiros. */
  let leftDigits = left.digits;
  let rightDigits = right.digits;
  if (left.exp10 > right.exp10) {
    leftDigits *= 10n ** BigInt(left.exp10 - right.exp10);
  } else if (right.exp10 > left.exp10) {
    rightDigits *= 10n ** BigInt(right.exp10 - left.exp10);
  }
  const magnitude = leftDigits === rightDigits ? 0 : leftDigits < rightDigits ? -1 : 1;
  return magnitude * left.sign;
}
