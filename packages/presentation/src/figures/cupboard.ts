// Games cupboard: one figure from each kind of game, each made and moved its own way. Peg is from a board game, Bit from an arcade,
// Jack from a pack of cards, Grumble from a dungeon, Zip from a race and Dollop from a puzzle.
import type { FigureId } from '@boardgamecommons/core';
import { arms, ball, el, eyes, g, gloss, id, INK, limb, line, mouth, p, u, under, type Make } from './draw.ts';

const GOWN = 'M-8-46H8C11-30 24-20 27-4 27 2 14 4 0 4S-27 2-27-4C-24-20-11-30-8-46Z';
const PX = 6.4;
const SPRITE = ['...oo....', '....o....', '.#######.', '#########', '#########', '#########', '#########', '.#######.', '..#####..', '..##.##..', '.###.###.'];
const sprite = (part: 'front' | 'sides') => SPRITE.flatMap((row, y) => [...row].map((c, x) => {
  if (c === '.') return '';
  const X = (x - 4.5) * PX, Y = (y - 7) * PX, at = (dx: number, dy: number) => (SPRITE[y + dy]?.[x + dx] ?? '.') !== '.', d = 6;
  if (part === 'sides') return (at(0, -1) ? '' : p(`M${X} ${Y}l${d}-${d}h${PX}l-${d} ${d}Z`, c === 'o' ? '#fff6c2' : '#ffb3dc', 'stroke="#ffb3dc" stroke-width=".4"')) + (at(1, 0) ? '' : p(`M${X + PX} ${Y}l${d}-${d}v${PX}l-${d} ${d}Z`, '#7c1450', 'stroke="#7c1450" stroke-width=".4"'));
  return `<rect x="${X}" y="${Y}" width="${PX + .3}" height="${PX + .3}" fill="${c === 'o' ? '#ffd84d' : y < 3 ? '#ff7cc0' : y > 8 ? '#7c1450' : y > 6 ? '#d62f88' : '#f54fa5'}"/>`; })).join('');
const px = (x: number, y: number, w: number, h: number, fill: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const shag = (rx: number, ry: number, tufts: number, deep: number) => Array.from({ length: tufts * 2 }, (_, i) => { const a = i / (tufts * 2) * Math.PI * 2, r = i % 2 ? 1 : 1 - deep; return `${i ? 'L' : 'M'}${(Math.sin(a + (i % 2 ? .06 : 0)) * rx * r).toFixed(1)} ${(-Math.cos(a) * ry * r).toFixed(1)}`; }).join('') + 'Z';
const LEAF = 'M0 9C-9 4-9-4 0-11 9-4 9 4 0 9ZM0 5V14';
const jelly = 'M0-34C20-34 30-16 32 4 34 16 40 22 34 28 28 33 22 27 16 29 10 34 5 28 0 28S-10 34-16 29C-22 27-28 33-34 28-40 22-34 16-32 4-30-16-20-34 0-34Z';

export const cupboard: Record<FigureId, Make> = {
  peg: {
    name: 'Peg', head: [0, -68], arm: [17, -40], turn: 6, lip: 5.5, sign: [46, -120], feel: [1.25, .62], stiff: true,
    defs: () => ball('w', '#ffe5b8', '#e2ae70', '#8e5a2b') + ball('a', '#e3d4ff', '#8c62c9', '#3c2268') + ball('b', '#e8edf0', '#a5b2bb', '#4e5a64') + ball('p', '#ffb7a0', '#ef5a3a', '#8e1d0c'),
    body: () => p(GOWN, u('a')) + p('M-27-4C-26.5-8-24.5-12-22-16-8-10 8-10 22-16 24.5-12 26.5-8 27-4 27 2 14 4 0 4S-27 2-27-4Z', u('b')) + under(GOWN) + line('M-11-34C-13-26-19-19-21-12', '#fff', 4, 'opacity=".42"') + el(0, -47, 14, 5, u('w')) + el(0, -45, 14, 3, '#5a3414', 'opacity=".3"'),
    skull: () => el(0, 0, 23, 23, u('w')) + line('M-19-5C-8-12 10-11 20-6M-21 5C-9 0 10 0 21 5M-15 15C-6 11 7 11 15 15', '#8e5a2b', 1.3, 'opacity=".28"') + el(0, 0, 23, 23, u('under')),
    face: () => el(-14, 7, 5, 4, '#e8674f', 'opacity=".65"') + el(14, 7, 5, 4, '#e8674f', 'opacity=".65"') + eyes(9, 0, 3.9, { gap: 9.5 }) + mouth(8.5),
    over: () => g('hat', g('plume', p('M-3-24C-20-40-14-64 8-66 30-66 34-48 26-36 24-44 16-50 9-46 4-42 4-32 3-24Z', u('p')) + line('M1-28C-2-42 4-56 16-57', '#ffc9b5', 2)) + p('M-26 9C-28-20-14-29 0-29S28-20 26 9L17 7C18-5 10-9 4-10L0 0-4-10C-10-9-18-5-17 7Z', u('b')) + line('M0-28V-4', '#dfe6ea', 3) + gloss(-13, -17, 7, 3, .7, -50)),
    arms: () => arms(`<path d="M0 0V20" stroke="#a96f38" stroke-width="5.5" stroke-linecap="round"/>${el(0, 23, 7.5, 7.5, u('w'))}${gloss(-2.5, 20.5, 2.5, 1.5, .7)}`),
    pose(v, T, f) {
      T('hat', `translate(${f(v.lx * 2.5)} ${f(Math.max(-9, -Math.max(0, v.fan) * 5 - v.brow * 1.2) + (v.fan < 0 ? 3 : 0))}) rotate(${f(v.lx * 3 + (v.fan < 0 ? -v.fan * 9 : 0))})`);
      T('plume', `rotate(${f(-v.rot * .8 - v.tilt * .6 + v.fan * 9)} 0 -26)`);
    },
  },
  bit: {
    name: 'Bit', head: [0, -26], arm: [25, -27], turn: 5, sign: [44, -98], steps: 11,
    behind: () => sprite('sides'), skull: () => sprite('front'),
    face: () => [-1, 1].map((s) => g(s < 0 ? 'eyeL' : 'eyeR', px(-4.5, -7, 9, 14, INK) + px(-4.5, -7, 4.5, 5, '#fff'), `data-x="${s * 12}" data-y="-13"`)).join('') + g('smiles', [-12, 12].map((x) => px(x - 7, -11, 4.7, 4.7, INK) + px(x - 2.4, -15.5, 4.8, 4.7, INK) + px(x + 2.3, -11, 4.7, 4.7, INK)).join('')) + g('brows', [-1, 1].map((s) => g(s < 0 ? 'browL' : 'browR', px(-6, -2, 12, 4, '#7c1450'), `data-x="${s * 12}" data-y="-26"`)).join('')) + g('pix', px(-7, 0, 14, 4, INK)) + px(-26, -4, 7, 4.5, '#ff9fd0') + px(19, -4, 7, 4.5, '#ff9fd0'),
    arms: () => arms(px(-4, -3, 8, 16, '#d62f88') + px(-5.5, 13, 11, 9, '#ff7cc0')),
    pose(v, T, f) {
      T('pix', `translate(0 ${v.smile < 0 ? 2 : 0}) scale(${v.open > .4 ? .8 : v.smile < 0 ? .7 : 1} ${f(1 + Math.max(0, v.open) * 2.2)})`);
    },
  },
  jack: {
    name: 'Jack', head: [0, -56], arm: [25, -48], turn: 5, lip: 6.5, sign: [46, -112], feel: [.7, .62],
    defs: () => `<linearGradient id="${id('a')}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffdf4"/><stop offset=".6" stop-color="#fbefd2"/><stop offset="1" stop-color="#d9bf92"/></linearGradient>` + ball('b', '#6f8cf0', '#2f4bb8', '#141f5e'),
    tail: () => line('M-11-20-15-9-9 2M11-20 15-9 9 2', '#14205c', 7) + line('M-11-20-15-9M11-20 15-9', '#2f4bb8', 7), 
    behind: () => `<rect x="-29" y="-42" width="58" height="84" rx="7" fill="#8a6a3e" transform="translate(3 2)"/>`,
    skull: () => p('M-22-42H14L29-27V35A7 7 0 0 1 22 42H-22A7 7 0 0 1-29 35V-35A7 7 0 0 1-22-42Z', u('a')) + `<path d="M-19-36H11L23-24V32A4 4 0 0 1 19 36H-19A4 4 0 0 1-23 32V-32A4 4 0 0 1-19-36Z" fill="none" stroke="#2f4bb8" stroke-width="1.8"/>` + [['-14 -24 0'], ['14 27 180']].map(([t]) => { const [x, y, r] = t.split(' '); return `<g transform="translate(${x} ${y}) rotate(${r}) scale(.62)" fill="#d6402f" stroke="#d6402f" stroke-width="2.4" stroke-linecap="round"><path d="${LEAF}"/></g>`; }).join('') + g('fold', p('M0 0 15 15H4A4 4 0 0 1 0 11Z', '#c9a769')),
    face: () => el(-15, 5, 5, 3.5, '#e8674f', 'opacity=".55"') + el(15, 5, 5, 3.5, '#e8674f', 'opacity=".55"') + eyes(11, -4, 5, { gap: 11.5, brow: '#2f4bb8' }) + mouth(7) + g('chin', `<g transform="translate(-8 26) scale(.9)">${p('M-9 0C-4-7 4-7 9 0 4 4-4 4-9 0Z', u('b'))}${p('M9 0C14-7 22-7 27 0 22 4 14 4 9 0Z', u('b'))}${el(9, 0, 3.5, 3.5, '#f0b732')}</g>`),
    arms: () => arms(p('M-4-2 4-2 7 8-1 9 5 18-3 20-7 9 0 8Z', '#f7e7c4', 'stroke="#b8945a" stroke-width="1" stroke-linejoin="round"') + `<circle cx="1" cy="23" r="7.5" fill="#fffdf4" stroke="#b8945a" stroke-width="1"/>`),
    pose(v, T, f) {
      T('fold', `translate(14 -42) scale(${f(1 + Math.max(-.2, v.fan) * -.32 + (v.fan < 0 ? -v.fan * .5 : 0))})`);
      T('behind', `translate(${f(-v.lx * 4)} 0)`);
    },
  },
  grumble: {
    name: 'Grumble', head: [0, -46], arm: [34, -38], turn: 7, lip: 17, sign: [50, -108], feel: [.62, .82],
    defs: () => ball('a', '#ffb877', '#d9682a', '#6b2410') + ball('b', '#fffbe6', '#ecd9a8', '#94733c'),
    tail: () => p('M-26-6C-32 8-6 9-6 2ZM26-6C32 8 6 9 6 2Z', '#8f3514') + [-22, -15, 15, 22].map((x) => el(x, 5, 3, 2.5, '#ecd9a8')).join(''), 
    behind: () => [-1, 1].map((s) => g(s < 0 ? 'earL' : 'earR', `<g transform="scale(${s} 1)">${p('M-6 6C-6-10 6-20 18-18 34-15 36 4 24 9 28 0 24-7 17-6 12-5 10 2 11 10Z', u('b'), 'stroke="#7d5f2e" stroke-width="1"')}${line('M3-8 9-1M12-16 13-6M25-14 20-5', '#a5844c', 1.8)}</g>`)).join(''),
    skull: () => p(shag(40, 46, 19, .13), u('a')) + p(shag(40, 46, 19, .13), u('under')) + line('M-24-14l3 6M-8-32l2 6M9-31l-1 6M26-12l-4 6M-28 8l4 5M28 9l-4 5M-13 33l2 5M12 33l-2 5', '#8f3514', 2.5, 'opacity=".55"') + p('M-10-40-6-50-1-42 4-52 8-41Z', '#d9682a') + gloss(-15, -26, 9, 4, .3),
    face: () => eyes(11.5, -11, 5, { white: 8.5, gap: 15, brow: '#6b2410' }) + mouth(9, '#4a0f16', '#3a0d10', 2.4) + g('tusks', p('M-14 17C-15 9-11 4-9 4-7 8-6 13-7 18ZM14 17C15 9 11 4 9 4 7 8 6 13 7 18Z', u('b'), 'stroke="#7d5f2e" stroke-width=".8"')), nose: () => el(0, 1, 5.5, 3.8, '#6b2410') + gloss(-1.5, 0, 2, 1, .5),
    arms: () => arms(p('M-8-2-10 8-7 8-10 18-6 17-8 26 0 31 8 26 6 17 10 18 7 8 10 8 8-2Z', u('a')) + [-5, 0, 5].map((x) => el(x, 28, 2.3, 3.2, '#ecd9a8')).join('')),
    pose(v, T, f) {
      for (const [q, s] of [['earL', -1], ['earR', 1]] as const) T(q, `translate(${s * 27} -24) rotate(${f(s * -v.fan * 13)})`);
      T('tusks', `translate(0 ${f(Math.max(0, v.open) * 6 + 1)})`);
      for (const q of ['pupL', 'pupR']) T(q, `translate(${f(v.lx * 3.2)} ${f(v.ly * 3)}) scale(1 ${f(1 / Math.max(.3, Math.min(1, v.eye)))})`);
    },
  },
  zip: {
    name: 'Zip', head: [0, -62], arm: [21, -34], key: 36, turn: 6, lip: 5, sign: [44, -108], feel: [1.5, .8], buzz: true,
    defs: () => ball('a', '#a9f0ff', '#22a6cf', '#0a3f63') + ball('w', '#ffffff', '#f1f1ee', '#9aa0a8') + ball('t', '#6a7078', '#2a2e36', '#08090c', '.4 .3 .7') + ball('v', '#ffe6bf', '#f3bd86', '#a8673a'),
    
    body: () => [-1, 1].map((s) => `<g transform="translate(${s * 34} -9)">${el(0, 0, 10, 15, u('t'))}${el(s * 1.5, 0, 4.5, 7, '#ffd84d')}</g>`).join('') + p('M-33-9C-35-26-25-40-12-42H12C25-40 35-26 33-9 30 3 14 5 0 5S-30 3-33-9Z', u('a')) + under('M-33-9C-35-26-25-40-12-42H12C25-40 35-26 33-9 30 3 14 5 0 5S-30 3-33-9Z') + p('M-5-42H5L7 5H-7Z', '#fff', 'opacity=".9"') + `<circle cy="-15" r="11.5" fill="#fff" stroke="#0a3f63" stroke-width="2"/>` + line('M-4.5-20.500H4L-1.5-9', '#0a3f63', 3.2) + [-1, 1].map((s) => el(s * 21, -18, 5.5, 5.5, '#fff6c2', 'stroke="#0a3f63" stroke-width="1.8"')).join('') + el(0, -41, 16, 5, '#0a2438') + p('M-26 1H26L22 7H-22Z', '#c9ced4') + gloss(-21, -31, 7, 3, .6, -46),
    behind: () => g('scarf', p('M4 16C18 12 26 22 40 14 42 20 38 24 44 28 30 34 20 24 4 25Z', '#ff5a4d') + p('M20 17.5 27 18.5 28 28 21 26.500Z', '#fff', 'opacity=".85"')),
    skull: () => el(0, 0, 27, 26, u('w')) + p('M-5-25.800H5L6-6H-6Z', '#22a6cf') + el(0, 0, 27, 26, u('under')) + gloss(-13, -14, 7, 4, .95, -40),
    face: () => p('M-20-5C-20-13-10-13 0-13S20-13 20-5 20 17 0 17-20 13-20-5Z', u('v'), 'stroke="#59606b" stroke-width="3"') + eyes(9.5, -1, 5, { gap: 8.5 }) + mouth(8), 
    over: () => g('hat', line('M-24-13C-12-19 12-19 24-13', '#3a2015', 5) + [-1, 1].map((s) => el(s * 10, -17, 9.5, 6.5, '#7fd6f0', 'stroke="#c98a2b" stroke-width="3"') + gloss(s * 10 - 3, -19, 3, 1.3, .9)).join('')),
    arms: () => arms(limb('#ff5a4d', '#5a3a24', 10, 15, 7)),
    pose(v, T, f) {
      T('hat', `translate(${f(v.lx * 5)} ${f(v.ly * 2 - Math.max(0, v.fan) * 5)})`);
      T('scarf', `rotate(${f(-v.fan * 24 - v.rot)}) scale(${f(1 + v.fan * .08)} 1)`);
    },
  },
  dollop: {
    name: 'Dollop', head: [0, -30], arm: [30, -26], turn: 9, lip: 7, sign: [44, -94], feel: [.8, .42],
    defs: () => ball('a', '#fbffd6', '#c9ea45', '#5b8a10', '.36 .2 .9') + `<radialGradient id="${id('i')}" cx=".5" cy=".9" r=".62"><stop offset="0" stop-color="#fdffc9" stop-opacity=".9"/><stop offset="1" stop-color="#fdffc9" stop-opacity="0"/></radialGradient>`,
    behind: () => g('blob', p('M-9 6C-11-8-4-14 1-24 3-28 10-27 9-21 7-12 13-6 11 6Z', u('a')) + gloss(-1, -12, 1.8, 5, .7, 14)),
    skull: () => p(jelly, u('a')) + p(jelly, u('i')) + [[-20, 14, 3.5], [22, 6, 2.5], [16, 19, 4], [-9, 21, 2.2], [24, -7, 1.8]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".45"/><circle cx="${x - r * .3}" cy="${y - r * .3}" r="${r * .35}" fill="#fff"/>`).join('') + line('M-23-4C-21-16-15-25-6-28', '#fff', 5, 'opacity=".85"'),
    face: () => eyes(12, -5, 5.5, { white: 8.5, gap: 15, brow: '#4a7208' }) + mouth(9, '#5a1a33', '#2f4a05'),
    arms: () => arms(`<path d="M0-2V13" stroke="#b5d936" stroke-width="13" stroke-linecap="round"/><path d="M-2 2V11" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".6"/>`),
    pose(v, T, f) {
      T('blob', `translate(0 -30) rotate(${f(-v.rot * 1.3 - v.tilt - v.lx * 10 + (v.fan < 0 ? -v.fan * 62 : 0))}) scale(1 ${f(Math.min(1.3, 1 + v.fan * .26 + v.sq * .8))})`);
      for (const q of ['pupL', 'pupR']) T(q, `translate(${f(v.lx * 3)} ${f(v.ly * 2.8)}) scale(1 ${f(1 / Math.max(.3, Math.min(1, v.eye)))})`);
      for (const [q, s, a] of [['armR', 1, v.ar], ['armL', -1, v.al]] as const) T(q, `translate(${s * 30} -26) scale(${s} 1) rotate(${f(-a)}) scale(${f(.4 + Math.min(1, Math.abs(a - 12) / 50) * .75)})`);
    },
  },
};
