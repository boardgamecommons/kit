// How a die tumbles: which sides come up on the way to the one it was rolled, and how it turns and hops. The rules have already rolled it, so this
// only ever ends on `face`. The sides on the way are for show. Arithmetic only, for motion.ts.
import type { Item, Scene } from './scene.ts';

/** `sides` come up in order: the first is the side that was up, the last is what was rolled. */
export interface Roll { sides: number[]; age: number; ms: number; way: 1 | -1 }

/** Degrees a die turns on the table as it tumbles. */
export const SPIN = 150;

const out = (t: number) => 1 - (1 - t) ** 3;

/** The same number for the same roll, so both renderers show the same tumble. */
function chance(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h ^ (h >>> 15)) >>> 0;
}

/** The roll that takes a die from the side `was` (0 when it had none) to `item.face`. */
export function rollOf(item: Item, was: number): Roll {
  const [to, faces, h] = [item.face ?? 1, item.faces ?? 6, chance(`${item.piece ?? item.id}:${item.rolled}`)];
  const from = was >= 1 && was <= faces ? was : 0;
  let sides: number[];
  if (faces === 6) {
    // Rolled one way, a cube shows four sides in turn, and opposite sides add up to 7.
    const beside = [1, 2, 3, 4, 5, 6].filter((f) => f !== to && f !== 7 - to);
    const next = from && beside.includes(from) ? from : beside[h % 4];
    const round = [to, next, 7 - to, 7 - next];
    const steps = from === to ? 4 : from === 7 - to ? 6 : 5;
    sides = Array.from({ length: steps + 1 }, (_, i) => round[(steps - i) % 4]);
  } else {
    sides = [from || 1 + (h % faces)];
    for (let i = 1; i < 5; i++) sides.push(1 + ((sides[i - 1] + ((h >>> (i * 3)) % Math.max(1, faces - 1))) % faces));
    sides.push(to);
  }
  return { sides, age: 0, ms: 760 + (h % 5) * 60, way: h & 32 ? 1 : -1 };
}

/** Where a roll has got to: `face` is going under by `turn` radians, 0 to a quarter turn, and `next` is coming up beside it. */
export function tumbling(r: Roll): { p: number; face: number; next: number; turn: number; spin: number } {
  const p = Math.min(1, r.age / r.ms);
  const at = out(p) * (r.sides.length - 1);
  const i = Math.min(r.sides.length - 2, Math.floor(at));
  return { p, face: r.sides[i], next: r.sides[i + 1], turn: ((at - i) * Math.PI) / 2, spin: (1 - out(p)) * r.way };
}

/** How high a die is as it is thrown and bounces twice. */
export function hop(p: number): number {
  for (const [from, to, high] of [[0, 0.5, 46], [0.5, 0.78, 14], [0.78, 0.94, 4]]) if (p >= from && p < to) return Math.sin(((p - from) / (to - from)) * Math.PI) * high;
  return 0;
}

/** Whether any die in `next` has been rolled since `prev`. */
export function anyRolled(prev: Scene, next: Scene): boolean {
  const before = new Map(prev.items.map((i) => [i.piece ?? i.id, i.rolled]));
  return next.items.some((i) => i.rolled && i.rolled !== before.get(i.piece ?? i.id));
}
