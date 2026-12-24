// A shaken table: how each piece hops and slides, and that it ends exactly where it was. Pure arithmetic from a seed the room gave everyone,
// so every screen rattles alike and node can test it. Nothing here moves a piece: a renderer adds the jolt to where the piece lies.

export interface Quake {
  /** The same on every screen. */
  seed: number;
  /** 0.35 a tremble, 1 a good shake. */
  power: number;
}
export const QUAKE_MS = 900;

/** Tells every renderer on the page. */
export const QUAKE = 'bgc:shake';
export const rattle = (quake: Quake): boolean => dispatchEvent(new CustomEvent<Quake>(QUAKE, { detail: quake }));

const chance = (seed: number, i: number) => {
  const v = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
  return v - Math.floor(v);
};
const hash = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);

/** How far a piece is from its place, `t` of the way through a shake. Lengths are in parts of the piece's size and `tilt` in degrees. All are
 * 0 at the start and the end. */
export function jolt({ seed, power }: Quake, id: string, t: number): { x: number; y: number; up: number; tilt: number } {
  if (!(t > 0 && t < 1)) return { x: 0, y: 0, up: 0, tilt: 0 };
  const r = (i: number) => chance((seed % 1000) + hash(id), i);
  const fade = (1 - t) ** 2 * power;
  const wave = (i: number, amount: number) => Math.sin(t * (24 + r(i) * 12)) * amount * fade * (r(i + 5) < 0.5 ? -1 : 1);
  return { x: wave(1, 0.09), y: wave(2, 0.09), up: Math.abs(Math.sin(t * (13 + r(3) * 9) + r(4))) * 0.3 * fade * Math.min(1, t * 12), tilt: wave(5, 9) };
}
