// How a figure is drawn: flat cut shapes, each inside one line of dark ink, in named groups, for a box 140 wide and 176 high with the feet at
// 0,0. rig.ts moves the groups.
import type { Key, Pose } from './rig.ts';

export type Place = (part: string, transform: string) => void;

/** One figure: a piece from a games box, with eyes. It has no hands or mouth, so it speaks with its weight and its own moving part. */
export interface Make {
  name: string;
  height: number;
  /** How far from the middle its foot reaches. It rocks over this edge, so it never lifts off the base by its middle. */
  foot: number;
  /** Where a bot's key goes in, and the way it points when that is not to the right. */
  key: [x: number, y: number, turn?: number];
  /** Stiffness and damping, as many times the usual: how heavy or springy it is. */
  feel?: [number, number];
  /** It has a front, drawn to the left, and is turned over where the table is on its right. */
  faces?: boolean;
  /** It rolls: it moves along instead of leaning. */
  rolls?: boolean;
  art(): string;
  /** What moves on this figure alone. */
  pose(v: Pose, place: Place, f: (n: number) => number): void;
  /** Its own way to win, and what it does now and then while it waits. */
  win: [number, Key][];
  idle: [number, Key][];
}

/** The seat shapes of `SEAT_SHAPES`, in the same order. */
export const MARKS = [
  '<circle r="8.5"/>',
  '<rect x="-8" y="-8" width="16" height="16" rx="1.5"/>',
  '<path d="M0-9.5 9.5 7.5H-9.5Z"/>',
  '<path d="M0-10.5 9 0 0 10.5-9 0Z"/>',
  '<path d="M0-10 3-3.4 10-2.8 4.7 1.9 6.3 9 0 5.2-6.3 9-4.7 1.9-10-2.8-3-3.4Z"/>',
  '<path d="M0-11 3-3 11 0 3 3 0 11-3 3-11 0-3-3Z"/>',
  '<path d="M-3.4-9.5H3.4V-3.4H9.5V3.4H3.4V9.5H-3.4V3.4H-9.5V-3.4H-3.4Z"/>',
  '<path d="M0 9.5-9.5-7.5H9.5Z"/>',
];

export const INK = '#352321';
export const PAPER = '#ffedc9';
/** Each paint is a colour, its shade and its light. */
export type Paint = readonly [string, string, string];

export const p = (d: string, fill: string, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;
export const el = (x: number, y: number, rx: number, ry: number, fill: string, more = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${more}/>`;
export const line = (d: string, stroke: string, w: number, more = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
/** A group the rig moves. */
export const g = (part: string, inner: string, more = '') => `<g data-p="${part}" ${more}>${inner}</g>`;
export const both = (draw: (side: -1 | 1) => string) => draw(-1) + draw(1);

const inked = (w: number, colour = INK) => `stroke="${colour}" stroke-width="${w}" stroke-linejoin="round"`;
/** A shape cut out and inked round its edge. */
export const cut = (d: string, fill = INK, w = 3.4) => p(d, fill, `${inked(w)} stroke-linecap="round"`);
/** A line of ink. */
export const etch = (d: string, w = 2.6, colour = INK) => line(d, colour, w);
export const disc = (x: number, y: number, r: number, fill: string, w = 3.1) => el(x, y, r, r, fill, inked(w));
export const box = (x: number, y: number, w: number, h: number, r: number, fill: string, edge = 0, colour = INK) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${edge ? inked(edge, colour) : ''}/>`;
/** The main body: its shape, the side in shade, its edge again over that, and a stroke of light. */
export const body = (d: string, [base, shade, light]: Paint, shaded: string, lit: string) => cut(d, base) + p(shaded, shade) + etch(d, 3.5) + etch(lit, 3.7, light);
/** Two eyes, each closing about its own middle, with a separate stroke for the closed lid. */
export const eyes = (x: number, y: number, gap = 10, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn})">${g('eyes', both((s) => `<g transform="translate(${(s * gap) / 2} 0)">${g(s < 0 ? 'eyeL' : 'eyeR', box(-2.15, -5, 4.3, 10, 2.1, INK))}${g(s < 0 ? 'lidL' : 'lidR', etch('M-2.75-.86Q0 1.85 2.75-.86', 2.25))}</g>`))}</g>`;

/** What pops up beside a figure: a second, wordless way to read an act. */
const tag = (inner: string) => `<circle r="19" fill="#0E1511" stroke="#DEE4DD" stroke-width="2.5"/>${inner}`;
const W = '#fff';
const SYMBOLS: Record<string, string> = {
  wave: tag(line('M-8 3C-9-3-5-9 0-10M-3 6C-4 1-1-3 3-4M3 9C2 6 4 3 7 2', W, 3.4)),
  clap: tag(line('M0-12V-7M-9-9-6-5M9-9 6-5', '#F2C14E', 3) + '<rect x="-9" y="-4" width="8" height="15" rx="4" fill="#fff" transform="rotate(14 -5 4)"/><rect x="1" y="-4" width="8" height="15" rx="4" fill="#fff" transform="rotate(-14 5 4)"/>'),
  laugh: tag(line('M-10-4-5-1-10 2M10-4 5-1 10 2', W, 3) + p('M-7 5H7C6 12-6 12-7 5Z', W)),
  shrug: tag(line('M-5-5C-5-12 6-12 6-5 6-1 0-1 0 4', W, 3.6) + el(0, 10, 2.3, 2.3, W)),
  suspicious: tag(p('M-12 0C-7-8 7-8 12 0 7 6-7 6-12 0Z', W) + el(4, -.5, 4, 4, '#0E1511') + line('M-12-7 12-9', W, 3)),
  'thumbs-up': tag(p('M-10-1H-5V10H-10ZM-3-1 1-11C5-11 5-7 4-3H9C12-3 12 0 10 1 12 3 11 5 9 5 10 8 8 10 6 10H-3Z', W)),
  alert: tag(line('M0-10V2', '#FFB3B0', 4.6) + el(0, 9, 2.7, 2.7, '#FFB3B0')),
  knock: tag(`<rect x="-8" y="-9" width="15" height="12" rx="4" fill="#fff"/>${line('M-4-8V-3M-.3-8V-3M3.4-8V-3', '#0E1511', 1.6)}${line('M-10 9H10', W, 3)}${line('M10 5 13 2M-11 5-13 2', '#F2C14E', 2.6)}`),
  win: tag(p('M0-12 3.5-4 12-3.4 5.5 2.3 7.5 11 0 6.3-7.5 11-5.5 2.3-12-3.4-3.5-4Z', '#F2C14E')),
  away: tag(p('M4-10A10.5 10.5 0 1 0 10 5 9 9 0 0 1 4-10Z', '#cfd8ff')),
};

const KEY = cut('M-6-3H12C10-14 28-17 29-6 29-2 25-1 22 0 25 1 29 2 29 6 28 17 10 14 12 3H-6Z', '#e2a341', 3) + both((s) => el(21, s * 6.5, 2.6, 2.6, INK));

/** The whole figure as SVG, on a base with its seat's shape and colour (`--tone` and `--deep`, from the page). `flip` turns its front to the right. */
export function draw(m: Make, { seat, bot, flip = false }: { seat: number; bot: boolean; flip?: boolean }): string {
  const key = bot ? `<g transform="translate(${m.key[0]} ${m.key[1]}) rotate(${m.key[2] ?? 0})"><g class="key">${KEY}</g></g>` : '';
  return `<svg viewBox="-70 -156 140 176" aria-hidden="true">
${el(0, 12, 54, 8, '#000', 'class="drop" opacity=".3"')}
${g('tip', `<ellipse class="ring" cx="0" cy="5" rx="56" ry="14.5" fill="none" stroke="#FFD166" stroke-width="4"/>
<path d="M-48 2V8A48 10 0 0 0 48 8V2Z" style="fill:var(--deep)" ${inked(3.4)}/><ellipse cy="2" rx="48" ry="10" style="fill:var(--tone)" ${inked(3.4)}/>
${g('shade', el(0, 1, 38, 6, INK, 'opacity=".45"'))}
<g${flip ? ' transform="scale(-1 1)"' : ''}>${g('root', key + m.art())}</g>
<g class="mark" transform="translate(0 11)" style="fill:var(--tone)" stroke="${INK}" stroke-width="5" paint-order="stroke" stroke-linejoin="round">${MARKS[seat % MARKS.length]}</g>`)}
<g class="talk" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" transform="translate(-46 ${-m.height - 2}) rotate(-135)"><path d="M0-7Q5 0 0 7"/><path d="M8-13Q17 0 8 13"/></g>
<g transform="translate(48 ${-m.height - 8})">${g('sign', Object.entries(SYMBOLS).map(([k, s]) => `<g data-sign="${k}" style="display:none">${s}</g>`).join(''))}</g></svg>`;
}
