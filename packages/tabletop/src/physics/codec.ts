import type { Impact, Point, Watch } from './index.ts';

export type Sample = Point & { id: number; angle: number };
export type Sound = Omit<Impact, 'a' | 'b'>;
export type Film = { ticks: number; frames: Sample[][]; sounds: Sound[] };
const kinds = ['disc', 'peg', 'rail', 'hole20'] as const;
export const FRAME = 32; // 960 / 30

/** Keep the last position in each interval, including a disc's final partial interval. */
export function recorder() {
  const frames: Sample[][] = [];
  const watch: Watch = (tick, id, x, y, angle) => {
    const n = Math.ceil(tick / FRAME);
    while (frames.length < n) frames.push([]);
    const row = frames[n - 1];
    const sample = { id, x: Math.round(x), y: Math.round(y), angle };
    const i = row.findIndex(d => d.id === id);
    if (i < 0) row.push(sample);
    else row[i] = sample;
  };
  return { watch, frames };
}

/** Version 1, big endian. Duration determines frame count. Eight-byte sounds fill the tail. */
export function encode({ ticks, frames, sounds }: Film): Uint8Array {
  const bytes = new Uint8Array(3 + frames.reduce((n, row) => n + 1 + 6 * row.length, 0) + 8 * sounds.length);
  const data = new DataView(bytes.buffer);
  let pos = 0;
  const put = (v: number, limit = 255) => {
    if (!Number.isInteger(v) || v < 0 || v > limit) throw RangeError('Outside keyframe range');
    if (limit === 255) bytes[pos++] = v;
    else { data.setUint16(pos, v); pos += 2; }
  };
  const point = (p: Point) => { put(p.x + 32768, 65535); put(p.y + 32768, 65535); };
  put(1);
  put(ticks, 65535);
  if (frames.length !== Math.ceil(ticks / FRAME)) throw RangeError('Wrong frame count');
  for (const row of frames) {
    put(row.length);
    for (const d of row) { put(d.id); point(d); put(d.angle); }
  }
  for (const h of sounds) {
    if (h.tick > ticks) throw RangeError('Invalid impact');
    put(h.tick, 65535);
    put(kinds.indexOf(h.kind));
    put(Math.min(255, Math.round(h.impulse / 512)));
    point(h);
  }
  return bytes;
}

export function decode(bytes: Uint8Array): Film {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  const byte = () => data.getUint8(pos++);
  const word = () => { const n = data.getUint16(pos); pos += 2; return n; };
  const point = () => ({ x: word() - 32768, y: word() - 32768 });
  if (byte() !== 1) throw RangeError('Unknown keyframe version');
  const ticks = word();
  const frames = Array.from({ length: Math.ceil(ticks / FRAME) }, () =>
    Array.from({ length: byte() }, () => ({ id: byte(), ...point(), angle: byte() })));
  const sounds: Sound[] = [];
  while (pos < bytes.length) {
    const tick = word(), kind = kinds[byte()];
    if (!kind || tick > ticks) throw RangeError('Invalid impact');
    sounds.push({ tick, kind, impulse: byte() * 512, ...point() });
  }
  return { ticks, frames, sounds };
}
