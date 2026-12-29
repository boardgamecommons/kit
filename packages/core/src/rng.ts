// Seeded PRNG and canonical hashing. Pure TypeScript so the same code runs in Node, workerd and QuickJS.
import type { Json, Rng } from './types.ts';

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

// QuickJS has no TextEncoder, and this runs inside the sandbox.
function utf8(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** SHA-256 of a UTF-8 string, as 8 words. */
function sha256Words(text: string): Uint32Array {
  const bytes = utf8(text);
  const len = bytes.length;
  const blocks = Math.ceil((len + 9) / 64);
  const msg = new Uint8Array(blocks * 64);
  msg.set(bytes);
  msg[len] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(msg.length - 8, Math.floor((len * 8) / 2 ** 32));
  view.setUint32(msg.length - 4, (len * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(b * 64 + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, bb, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = bb;
      bb = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += bb; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return h;
}

export function sha256Hex(text: string): string {
  return [...sha256Words(text)].map((x) => x.toString(16).padStart(8, '0')).join('');
}

/** JSON with object keys sorted, so equal values always serialise the same way. */
export function canonicalJson(value: Json): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
    .join(',')}}`;
}

const hasOwn = Object.prototype.hasOwnProperty;
const isJsonNull = (v: unknown): boolean => v === null || (typeof v === 'number' && !Number.isFinite(v));

/** Allocation-free structural equality matching `canonicalJson(a) === canonicalJson(b)`. */
export function jsonEqual(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return isJsonNull(a) && isJsonNull(b);
  }
  const aArr = Array.isArray(a);
  const bArr = Array.isArray(b);
  if (aArr || bArr) {
    if (!aArr || !bArr || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!jsonEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ao = a as Record<string, Json>;
  const bo = b as Record<string, Json>;
  let aCount = 0;
  for (const k in ao) {
    if (!hasOwn.call(ao, k)) continue;
    const av = ao[k];
    if (av === undefined) continue;
    aCount++;
    if (!hasOwn.call(bo, k)) return false;
    const bv = bo[k];
    if (bv === undefined || !jsonEqual(av, bv)) return false;
  }
  let bCount = 0;
  for (const k in bo) {
    if (!hasOwn.call(bo, k)) continue;
    if (bo[k] !== undefined) bCount++;
  }
  return aCount === bCount;
}

export const stateHash = (state: Json): string => sha256Hex(canonicalJson(state));

/** sfc32 seeded from SHA-256 of the seed string, initialised lazily on first draw. */
export function createRng(seed: string): Rng {
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  let seeded = false;
  const step = () => {
    const t = (((a + b) >>> 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t / 4294967296;
  };
  const next = () => {
    if (!seeded) {
      [a, b, c, d] = sha256Words(seed);
      seeded = true;
      for (let i = 0; i < 12; i++) step();
    }
    return step();
  };
  const int = (n: number) => Math.floor(next() * n);
  return {
    next,
    int,
    shuffle<T>(items: readonly T[]): T[] {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

/** One advancing generator per purpose. Keep this object outside serialised game state. */
export interface RngStreams extends Rng {
  rngFor(purpose: string): Rng;
}

export function rngStreams(root: string): RngStreams {
  const streams = new Map<string, Rng>();
  return {
    ...createRng(root),
    rngFor(purpose) {
      let rng = streams.get(purpose);
      if (!rng) {
        rng = createRng(JSON.stringify(['stream', root, purpose]));
        streams.set(purpose, rng);
      }
      return rng;
    },
  };
}

/** Give a search clone fresh chance streams derived solely from its planner. */
export function reseed(planner: Rng): RngStreams {
  return rngStreams(JSON.stringify(['search', planner.int(2 ** 32), planner.int(2 ** 32)]));
}
