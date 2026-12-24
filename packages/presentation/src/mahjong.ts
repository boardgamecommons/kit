// Mahjong tiles: ivory faces on bamboo, standing in a rack, lying in a row or stacked in a wall. The faces come from
// `@boardgamecommons/presentation/faces/mahjong`. Until that picture arrives, and in High Contrast, each face is a number and its suit's sign.
//
// A tile whose face the rules hide from this player has `face: null`, and the Scene can say no more than it was told. Give such a tile an `id`
// from its place in the wall or the rack, never one the rules keep for the tile itself, or a player could follow it to where it turns up.
import type { Place } from './layout.ts';
import type { G, Paint } from './paint.ts';
import { darker, lighter } from './pieces.ts';

/** Characters, dots or bamboo from 1 to 9, a wind, or a dragon. */
export type MahjongFace = `${'c' | 'd' | 'b'}${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}` | 'east' | 'south' | 'west' | 'north' | 'red' | 'green' | 'white';

const HONOURS = ['east', 'south', 'west', 'north', 'red', 'green', 'white'] as const;
const SUITS = { c: ['character', 'characters'], d: ['dot', 'dots'], b: ['bamboo', 'bamboo'] } as const;
export const MAHJONG_FACES: readonly MahjongFace[] = [...(['c', 'd', 'b'] as const).flatMap((s) => ([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map((n) => `${s}${n}` as const)), ...HONOURS];

const honour = (face: MahjongFace) => (HONOURS as readonly string[]).includes(face);
/** Its name in words, for a label: "5 dots", "East wind", "Red dragon". */
export const mahjongName = (face: MahjongFace): string =>
  honour(face) ? `${face[0].toUpperCase()}${face.slice(1)} ${HONOURS.indexOf(face as 'east') < 4 ? 'wind' : 'dragon'}` : `${face[1]} ${SUITS[face[0] as 'c'][face[1] === '1' ? 0 : 1]}`;
/** What the corner says to someone who does not read Chinese. */
const corner = (face: MahjongFace) => (face === 'white' ? 'Wh' : honour(face) ? face[0].toUpperCase() : face[1]);

/** A tile is this much taller than it is wide, the edge that shows included. */
export const MAHJONG_TALL = 1.5;
const EDGE = 0.17;
const [IVORY, BAMBOO] = ['#f6efdf', '#c99a4b'];

/** Paints a tile. `stands` shows its top edge, as in a rack; otherwise it lies flat and shows its near one. `corner` adds a number or letter. */
export function mahjongTile(g: G, w: number, h: number, o: { face: MahjongFace | null; stands?: boolean; corner?: boolean; picture?: string }, p: Paint): void {
  const edge = p.contrast ? 0 : w * EDGE;
  const [r, top, tall] = [w * 0.1, o.stands ? edge : 0, h - edge];
  const box = (x: number, y: number, bw: number, bh: number, br = r) => {
    g.beginPath();
    g.roundRect(x, y, bw, bh, br);
  };
  const [near, far] = o.face ? [IVORY, BAMBOO] : [BAMBOO, IVORY];
  g.save();
  if (!p.contrast) {
    // Two layers, glued: the one behind shows as a thin line past the one in front.
    box(0, 0, w, h);
    g.fillStyle = darker(far, 0.22);
    g.fill();
    box(0, o.stands ? edge * 0.45 : 0, w, h - edge * 0.45);
    g.fillStyle = darker(near, 0.2);
    g.fill();
  }
  box(0, top, w, tall);
  if (p.contrast) g.fillStyle = o.face ? '#ffffff' : '#000000';
  else if (o.face) {
    const lit = g.createLinearGradient(0, top, w * 0.5, top + tall);
    lit.addColorStop(0, '#fffdf6');
    lit.addColorStop(1, IVORY);
    g.fillStyle = lit;
  } else g.fillStyle = BAMBOO;
  g.fill();
  if (p.contrast) {
    [g.lineWidth, g.strokeStyle] = [Math.max(1.5, w * 0.04), o.face ? '#000000' : '#ffffff'];
    g.stroke();
  } else {
    if (!o.face) {
      g.save();
      g.clip();
      // The grain of split bamboo, the same on every tile.
      for (let k = 1; k < 9; k++) {
        g.fillStyle = k % 2 ? 'rgba(120, 78, 24, 0.16)' : 'rgba(255, 232, 178, 0.2)';
        g.fillRect((w * k) / 9 - w * 0.02, top, w * 0.045, tall);
      }
      g.restore();
    }
    box(w * 0.02, top + w * 0.02, w * 0.96, tall - w * 0.04, r * 0.9);
    [g.lineWidth, g.strokeStyle] = [w * 0.025, o.face ? 'rgba(255, 255, 255, 0.9)' : lighter(BAMBOO, 0.35)];
    g.stroke();
  }
  if (o.face) {
    g.translate(0, top);
    face(g, w, tall, o.face, o, p);
  }
  g.restore();
}

function face(g: G, w: number, h: number, f: MahjongFace, o: { corner?: boolean; picture?: string }, p: Paint): void {
  const picture = p.contrast || !o.picture ? null : p.image(o.picture);
  const ink = p.contrast ? '#000000' : '#1f2430';
  const write = (text: string, x: number, y: number, size: number, colour = ink) => {
    g.font = `700 ${size}px system-ui, sans-serif`;
    [g.fillStyle, g.textAlign, g.textBaseline] = [colour, 'center', 'middle'];
    g.fillText(text, x, y);
  };
  const at = MAHJONG_FACES.indexOf(f);
  if (f === 'white') {
    const top = o.corner ? w * 0.26 : 0;
    for (const [inset, width] of [[0.17, 0.05], [0.26, 0.022]]) {
      g.beginPath();
      g.roundRect(w * inset, top + w * inset, w * (1 - inset * 2), h - top - w * inset * 2, w * 0.04);
      [g.lineWidth, g.strokeStyle] = [w * width, p.contrast ? '#000000' : '#1c3f94'];
      g.stroke();
    }
  } else if (picture) {
    const [cw, ch] = [picture.naturalWidth / 9, picture.naturalHeight / 4];
    // With a corner to read, the face is smaller and stands clear of it.
    const k = o.corner ? 0.78 : 0.98;
    const fw = Math.min(w, (h * cw) / ch) * k;
    const fh = (fw * ch) / cw;
    g.drawImage(picture, (at % 9) * cw, Math.floor(at / 9) * ch, cw, ch, o.corner ? w * 0.99 - fw : (w - fw) / 2, o.corner ? h * 0.97 - fh : (h - fh) / 2, fw, fh);
  } else if (honour(f)) {
    // Winds in a ring and dragons in a square, so N the wind is never taken for a dragon.
    g.beginPath();
    if (at < 31) g.arc(w / 2, h / 2, w * 0.34, 0, Math.PI * 2);
    else g.rect(w * 0.18, h / 2 - w * 0.32, w * 0.64, w * 0.64);
    [g.lineWidth, g.strokeStyle] = [w * 0.05, ink];
    g.stroke();
    write(corner(f), w / 2, h / 2 + w * 0.02, w * 0.46);
  } else {
    write(f[1], w / 2, h * 0.33, w * 0.6);
    g.beginPath();
    const y = h * 0.76;
    if (f[0] === 'd') g.arc(w / 2, y, w * 0.13, 0, Math.PI * 2);
    else if (f[0] === 'b') for (const dx of [-0.2, 0, 0.2]) g.rect(w * (0.47 + dx), y - w * 0.15, w * 0.06, w * 0.3);
    else g.moveTo(w * 0.3, y - w * 0.13), g.lineTo(w * 0.7, y + w * 0.13), g.moveTo(w * 0.7, y - w * 0.13), g.lineTo(w * 0.3, y + w * 0.13);
    [g.lineWidth, g.strokeStyle, g.fillStyle] = [w * 0.07, ink, ink];
    if (f[0] === 'b') g.fill();
    else g.stroke();
    return;
  }
  if (o.corner && (picture || f === 'white')) write(corner(f), w * (f === 'white' ? 0.24 : 0.17), w * 0.21, w * 0.32, p.contrast ? ink : '#7a1f1f');
}

export interface RackPlace extends Place { w: number; h: number }

/** Stands `count` tiles in a rack `width` wide, in one row, or in two where a tile would be narrower than `least`. `apart` leaves a space before
 * the last one, the tile just drawn. */
export function rackLayout(count: number, o: { x: number; bottom: number; width: number; most?: number; least?: number; apart?: boolean }): RackPlace[] {
  const { least = 48, most = 64 } = o;
  const space = o.apart && count > 1 ? 0.35 : 0;
  const rows = o.width / (count + space) >= least || count < 2 ? 1 : 2;
  const each = Math.ceil(count / rows);
  const w = Math.min(most, o.width / (each + space));
  const h = w * MAHJONG_TALL;
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / each);
    const n = Math.min(each, count - row * each);
    const last = row === rows - 1;
    const long = (n + (last ? space : 0)) * w;
    return { x: o.x - long / 2 + (i % each) * w + (i === count - 1 ? space * w : 0), y: o.bottom - h * (rows - row) - (rows - 1 - row) * 6, w, h, tilt: 0 };
  });
}

/** A wall of face-down tiles, two high, `long` stacks from end to end. `left` tiles are still in it: they leave from the right, top one first.
 * List them in this order, so the top of each stack is drawn over the bottom one. */
export function wallLayout(left: number, o: { x: number; y: number; width: number; long: number }): RackPlace[] {
  const w = o.width / o.long;
  const h = w * MAHJONG_TALL;
  return Array.from({ length: left }, (_, i) => ({ x: o.x + (i >> 1) * w, y: o.y + (i % 2 ? 0 : w * EDGE * 1.6), w, h, tilt: 0 }));
}
