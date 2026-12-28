// node:crypto with what the browser has.
export const randomUUID = () => crypto.randomUUID();

export function randomBytes(size: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return { toString: () => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

export function randomInt(min: number, max?: number) {
  const [low, high] = max === undefined ? [0, min] : [min, max];
  return low + (crypto.getRandomValues(new Uint32Array(1))[0]! % (high - low));
}

const nodeCrypto = { randomUUID, randomBytes, randomInt };
export default nodeCrypto;
