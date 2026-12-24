// How a figure is drawn: a few shaded forms in named groups, for a box 140 wide and 176 high with the feet at 0,0. rig.ts moves the groups.
import type { Pose } from './rig.ts';

export type Place = (part: string, transform: string) => void;

/** One figure. Everything but `skull`, `face` and `arms` may be left out. */
export interface Make {
  name: string;
  /** Where the head turns, and the right shoulder. */
  head: [number, number];
  arm: [number, number];
  /** How far the face slides as the head turns. */
  turn: number;
  /** Half the mouth's width. */
  lip?: number;
  /** Where the sign beside the head goes. */
  sign: [number, number];
  /** Where a bot's key goes in, when the shoulder is not its widest point. */
  key?: number;
  /** Stiffness and damping, as many times the usual: how heavy or springy it is. */
  feel?: [number, number];
  /** Moves only this many times a second, on its own grid. */
  steps?: number;
  /** Hops and rocks, and never squashes. */
  stiff?: boolean;
  /** Its engine shakes it for a moment as its turn starts. */
  buzz?: boolean;
  defs?(): string;
  tail?(): string;
  body?(): string;
  behind?(): string;
  skull(): string;
  face(): string;
  nose?(): string;
  over?(): string;
  arms(): string;
  /** What moves on this figure alone. */
  pose?(v: Pose, place: Place, f: (n: number) => number): void;
}

/** This drawing's prefix, so two figures on a page never share a gradient. */
let G = '';
let drawn = 0;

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

/** A lit, rounded surface: bright at the upper left, dark at the lower right. */
export const ball = (id: string, light: string, base: string, dark: string, at = '.36 .24 .8') => { const [x, y, r] = at.split(' '); return `<radialGradient id="${G}${id}" cx="${x}" cy="${y}" r="${r}"><stop offset="0" stop-color="${light}"/><stop offset=".42" stop-color="${base}"/><stop offset="1" stop-color="${dark}"/></radialGradient>`; };
/** A gradient's id in this drawing, and how a shape uses it. */
export const id = (name: string) => `${G}${name}`;
export const u = (name: string) => `url(#${id(name)})`;
export const p = (d: string, fill: string, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;
export const el = (x: number, y: number, rx: number, ry: number, fill: string, more = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${more}/>`;
export const line = (d: string, stroke: string, w: number, more = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
/** A group the rig moves. */
export const g = (part: string, inner: string, more = '') => `<g data-p="${part}" ${more}>${inner}</g>`;
export const gloss = (x: number, y: number, rx: number, ry: number, a = .5, turn = -24) => el(x, y, rx, ry, '#fff', `opacity="${a}" transform="rotate(${turn} ${x} ${y})"`);
/** Light bounced up off the table, and the shadow above it. */
export const under = (d: string) => p(d, u('under'));

export const INK = '#1b1512';
/** Two bead eyes, their happy arcs and brows. */
export const eyes = (x: number, y: number, r: number, { ink = INK, brow = ink, gap = r * 2.1, white = 0 }: { ink?: string; brow?: string; gap?: number; white?: number } = {}) =>
  [-1, 1].map((s) => g(s < 0 ? 'eyeL' : 'eyeR', white
    ? `<ellipse rx="${white}" ry="${white * 1.12}" fill="#fff"/><g data-p="${s < 0 ? 'pupL' : 'pupR'}"><circle r="${r}" fill="${ink}"/><circle cx="${-r * .3}" cy="${-r * .38}" r="${r * .34}" fill="#fff"/></g>`
    : `<ellipse rx="${r}" ry="${r * 1.12}" fill="${ink}"/><circle cx="${-r * .28}" cy="${-r * .4}" r="${r * .36}" fill="#fff"/><circle cx="${r * .34}" cy="${r * .42}" r="${r * .17}" fill="#fff" opacity=".7"/>`, `data-x="${s * x}" data-y="${y}"`)).join('')
  + g('smiles', [-1, 1].map((s) => line(`M${s * x - (white || r) * .95} ${y + r * .45}Q${s * x} ${y - (white || r) * 1.5} ${s * x + (white || r) * .95} ${y + r * .45}`, ink, Math.max(2.8, r * .58))).join(''))
  + g('brows', [-1, 1].map((s) => g(s < 0 ? 'browL' : 'browR', line(`M${-r * 1.05} 0Q0 -2 ${r * 1.05} 0`, brow, 3), `data-x="${s * x}" data-y="${y - gap}"`)).join(''));
export const mouth = (y: number, fill = '#5b1d1f', stroke = INK, w = 2.2) => `<g transform="translate(0 ${y})"><path data-p="mouth" fill="${fill}" stroke="${stroke}" stroke-width="${w}" stroke-linejoin="round"/></g>`;
/** Arms hang from the shoulder, pointing down; the rig swings them. */
export const arms = (draw: string) => g('armL', draw) + g('armR', draw);
export const limb = (fill: string, hand: string, w = 13, len = 24, r = 8) => `<path d="M0 0V${len}" stroke="${fill}" stroke-width="${w}" stroke-linecap="round"/>${el(0, len + 2, r, r, hand)}${gloss(-r * .3, len - r * .3, r * .35, r * .22, .3)}`;



/** What pops up beside a head: a second, wordless way to read an act. */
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


/** The whole figure as SVG, on a base with its seat's shape and colour (`--tone` and `--deep`, from the page). */
export function draw(m: Make, { seat, bot }: { seat: number; bot: boolean }): string {
  G = `f${++drawn}`;
  return `<svg viewBox="-70 -156 140 176" aria-hidden="true"><defs>${m.defs?.() ?? ''}
<linearGradient id="${G}under" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="#1c0f2c" stop-opacity="0"/><stop offset=".86" stop-color="#1c0f2c" stop-opacity=".2"/><stop offset="1" style="stop-color:var(--tone)" stop-opacity=".3"/></linearGradient>
<linearGradient id="${G}rim" x1="0" x2="1"><stop offset="0" style="stop-color:var(--deep)"/><stop offset=".35" style="stop-color:var(--tone)"/><stop offset="1" style="stop-color:var(--deep)"/></linearGradient>
<radialGradient id="${G}drop"><stop offset=".3" stop-color="#000" stop-opacity=".55"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
${ball('k', '#fff2b8', '#dba632', '#7c5208')}</defs>
${el(0, 11, 48, 9, `url(#${G}drop)`, 'class="drop"')}
${g('tip', `<ellipse class="ring" cx="0" cy="5" rx="43" ry="13" fill="none" stroke="#FFD166" stroke-width="4"/>
<path d="M-36 3V8A36 10 0 0 0 36 8V3Z" fill="url(#${G}rim)"/><ellipse cy="3" rx="36" ry="10" style="fill:var(--tone)"/><ellipse cy="3" rx="32" ry="8" style="fill:var(--deep)" opacity=".45"/>
${g('shade', el(0, 3, 27, 6.5, '#000', 'opacity=".38"'))}
${g('root', g('squash', (bot ? `<g transform="translate(${m.key ?? Math.max(22, m.arm[0] + 1)} -30)"><g class="key"><path d="M0-3.5H18V3.5H0Z" fill="#a87517"/><path d="M17 0C17-15 38-17 37-6 37-2 32-1 28 0 32 1 37 2 37 6 38 17 17 15 17 0Z" fill="${u('k')}" stroke="#6b4606" stroke-width="1.2"/><circle cx="29" cy="-7" r="3" fill="#5a3b05"/><circle cx="29" cy="7" r="3" fill="#5a3b05"/></g></g>` : '')
    + (m.tail?.() ?? '') + (m.body?.() ?? '') + g('head', g('behind', m.behind?.() ?? '') + m.skull() + g('face', m.face()) + g('nose', m.nose?.() ?? '') + (m.over?.() ?? '')) + m.arms()))}
<g class="mark" transform="translate(0 11)" style="fill:var(--tone)" stroke="#0E1511" stroke-width="5" paint-order="stroke" stroke-linejoin="round">${MARKS[seat % MARKS.length]}</g>`)}
<g class="talk" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" transform="translate(${m.head[0] + 38} ${m.head[1] + 8})"><path d="M0-7Q5 0 0 7"/><path d="M8-13Q17 0 8 13"/></g>
${g('sign', Object.entries(SYMBOLS).map(([k, s]) => `<g data-sign="${k}" style="display:none">${s}</g>`).join(''))}</svg>`;
}
