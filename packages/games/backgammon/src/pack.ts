// The network's weights as text: two characters each, for a number from -2048 to 2047, after how many of those steps make 1.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function pack(w: ArrayLike<number>): string {
  let most = 0;
  for (let i = 0; i < w.length; i++) most = Math.max(most, Math.abs(w[i]));
  const steps = Math.floor(2047 / most);
  let out = `${steps}:`;
  for (let i = 0; i < w.length; i++) {
    const n = Math.round(w[i] * steps) + 2048;
    out += LETTERS[n >> 6] + LETTERS[n & 63];
  }
  return out;
}

export function unpack(text: string): Float64Array {
  const from = text.indexOf(':') + 1;
  const steps = Number(text.slice(0, from - 1));
  const at = new Map(Array.from(LETTERS, (c, i) => [c, i]));
  const w = new Float64Array((text.length - from) / 2);
  for (let i = 0; i < w.length; i++) w[i] = (at.get(text[from + i * 2])! * 64 + at.get(text[from + i * 2 + 1])! - 2048) / steps;
  return w;
}
