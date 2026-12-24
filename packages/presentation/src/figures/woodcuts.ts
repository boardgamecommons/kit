// The figures: twelve pieces from a games box, cut and inked alike, each with one part that moves only its own way.
import type { FigureId } from '@boardgamecommons/core';
import { body, both, box, cut, disc, el, etch, eyes, g, INK, p, PAPER, type Make, type Paint } from './draw.ts';

const CLAY: Paint = ['#db7351', '#ac4737', '#ffc492'];
const OCEAN: Paint = ['#4f9291', '#2a6068', '#92cabc'];
const SALT: Paint = ['#f3d6a0', '#cc9566', '#fff1c8'];
const MOSS: Paint = ['#9dac69', '#617b55', '#e0df9d'];
const IRIS: Paint = ['#9b84b4', '#65597f', '#cfb9da'];
const INDIGO: Paint = ['#4e6276', '#303b53', '#93abb4'];
const OCHRE: Paint = ['#e2a341', '#b96a37', '#ffda82'];
const TAN = '#dca876';

const within = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const wheel = (x: number, y: number, r: number, c: string) => disc(x, y, r, c, 3.6) + disc(x, y, r * .39, PAPER, 2.6);

export const woodcuts: Record<FigureId, Make> = {
  penny: {
    name: 'Penny', height: 111, foot: 14, key: [30, -40], feel: [.86, .92], faces: true,
    art: () => g('foot', cut('M-21-17Q-39-9-35-4Q-32 0-12-4L-1-14Z', OCHRE[0])) + cut('M6-13Q-6-8-4-3Q1 1 23-4L26-16Z', OCHRE[0])
      + body('M-27-86C-25-107-4-115 12-104Q24-98 25-78C26-59 39-35 36-17L40-8Q21-4 16-10C-8-3-35-11-37-35Q-39-49-28-70Z', INDIGO, 'M9-105Q23-84 14-63L11-13 17-10 39-9 35-21Q36-33 26-65Q24-97 9-105', 'M-18-94Q-13-101-5-101')
      + p('M-26-73C-25-92 1-98 5-80Q8-67-5-61C15-52 19-33 11-12Q-17-6-31-24Q-42-37-25-72Z', PAPER) + p('M-32-28Q-18-15 12-23L11-12Q-21-6-32-28', TAN)
      + cut('M-26-78L-45-69-26-65Q-22-70-26-78', OCHRE[0], 3) + eyes(-12, -73, 10, -6) + g('flipper', cut('M15-60Q29-55 31-22Q17-26 9-47', INDIGO[1], 3) + etch('M14-55Q25-45 26-33', 2.5, INDIGO[0])),
    pose(v, T, f) {
      T('flipper', `rotate(${f(-within((v.arm - 12) * .56 + v.open * 13 + v.fan * 6, -18, 65))} 15 -55)`);
      T('foot', `rotate(${f(within(12 * v.trail + v.open * 4, -4, 17))} -15 -11)`);
    },
    win: [[0, { arm: 6, rot: 4, eye: .62 }], [.17, { arm: 125, rot: 7, fan: .92, open: .25 }], [.58, { arm: 85, rot: 2, fan: .35 }], [.78, { arm: 25, rot: -10, tilt: -9 }], [1.12, { arm: 22, fan: .1 }], [1.35, {}]],
    idle: [[0, { lx: -.95 }], [.18, { arm: 80, rot: 6, fan: .2 }], [.51, { arm: 49, rot: 4, fan: .95 }], [.68, { fan: -.15, arm: 36, rot: 2, eye: 0 }], [.78, { arm: 26, fan: .57 }], [1.08, {}]],
  },
  deuce: {
    name: 'Deuce', height: 92, foot: 0, key: [40, -40], feel: [1.55, .87],
    art: () => g('roll', body('M-43-65Q-43-71-36-74L-8-86Q-2-89 5-87L37-78Q44-76 44-68V-27Q44-20 38-17L11-4Q6-2-1-4L-36-14Q-43-16-43-23Z', CLAY, 'M6-58L43-74V-23L7-3-39-14-42-24 2-13Z', 'M-36-60L-36-48')
      + p('M-40-71L-6-85 2-86 39-75 6-59Z', CLAY[2]) + etch('M-42-69L6-56 42-73M6-56L6-5', 3.2) + [-1, 0, 1].map((i) => el(i * 20, -72 + i * 1.5, 5, 3, INK)).join('') + both((s) => el(25 + 7 * s, -39 - 13 * s, 4.2, 5.4, PAPER)) + eyes(-16, -40, 13, 10)),
    pose(v, T, f) {
      // The rig has already leaned it by `rot`. A die turns on its lowest corner instead: to its left, or the way it already leans.
      const way = within(v.rot / 1.5 - 1, -1, 1);
      T('roll', `rotate(${f(within(way * v.fan * 14 + v.tilt * .48 - 4 * v.open + v.rot, -14, 18) - v.rot)} 6 -3)`);
    },
    win: [[0, { fan: -.49, eye: .6 }], [.18, { fan: 1.17, y: -14 }], [.37, { fan: .98 }], [.6, { fan: -.92 }], [.84, { fan: .3 }], [1.09, {}]],
    idle: [[0, { fan: -.23, lx: -.5 }], [.16, { fan: .92 }], [.6, { fan: 1.2, eye: .86, ask: 1 }], [.88, { fan: .52 }], [1.04, { fan: -.29, eye: 0 }], [1.16, {}]],
  },
  dogear: {
    name: 'Dogear', height: 106, foot: 22, key: [30, -32],
    art: () => both((s) => g(s < 0 ? 'rear' : 'front', box(-28, -88, 56, 81, 7, CLAY[0], 3.5) + box(-22, -82, 44, 69, 4, 'none', 2.4, CLAY[2])))
      + body('M-26-84Q-26-93-18-93H10L29-74V-12Q29-4 21-4H-19Q-26-4-26-12Z', [PAPER, TAN, '#fff7e7'], 'M20-82L29-72V-7L24-4H-22L-26-13H19Z', 'M-19-73V-83H-9')
      + g('corner', cut('M10-93L7-80Q6-73 13-73L29-74Z', CLAY[2], 2.8)) + both((s) => p(`M${s * 14} ${-48 + s * 24}l5 7-5 7-5-7Z`, CLAY[1])) + eyes(-1, -50, 13),
    pose(v, T, f) {
      for (const [part, a] of [['rear', -within(18 + v.trail * 14 + v.open * 6, 2, 39)], ['front', within(18 + v.fan * 14 + v.open * 8, 2, 39)]] as const)
        T(part, `translate(0 ${f(-Math.max(0, Math.abs(a) - 18) * .34)}) rotate(${f(a)} 0 -12)`);
      T('corner', `rotate(${f((v.trail - v.fan) * 8 + v.open * 6)} 14 -78)`);
    },
    win: [[0, { fan: -.87, eye: .6 }], [.21, { fan: 1.22, rot: -7, open: .3 }], [.72, { fan: .89, rot: 3 }], [.92, { fan: -.94 }], [1.22, { fan: .05 }], [1.4, {}]],
    idle: [[0, { fan: -.67 }], [.16, { fan: .9 }], [.52, { fan: .37 }], [.68, { fan: .93, lx: .64 }], [.95, { fan: -.58, eye: 0 }], [1.07, {}]],
  },
  sleeper: {
    name: 'Sleeper', height: 102, foot: 25, key: [40, -44], faces: true, rolls: true,
    art: () => cut('M-12-64L-16-85H4L1-62Z', OCEAN[1]) + box(-20, -90, 28, 9, 3, OCEAN[0], 3) + g('steam', cut('M-5-95Q-13-105-1-108Q5-116 15-110Q28-111 26-103Q24-97 15-99Q7-96 4-100Z', PAPER, 2.6))
      + cut('M9-19V-72L38-77 43-21Z', OCEAN[0]) + cut('M4-73L4-79 43-84 47-76Z', OCEAN[1]) + cut('M18-64L32-66 33-48 18-47Z')
      + body('M-42-24V-45Q-41-67-20-66L8-68Q25-62 23-26Z', OCEAN, 'M-10-63Q11-57 7-25L23-27V-51Q21-68 3-67Z', 'M-35-50Q-34-56-27-58')
      + disc(-18, -41, 20, OCEAN[1]) + disc(-18, -41, 16, SALT[0], 2.4) + eyes(-20, -42) + cut('M-46-26L44-30 47-18-47-14Z', CLAY[0])
      + wheel(-25, -12, 10, OCEAN[1]) + wheel(7, -13, 11, OCEAN[0]) + wheel(32, -14, 10, OCEAN[1]) + g('rod', etch('M8-12L32-13', 5) + etch('M8-12L32-13', 2, PAPER)),
    pose(v, T, f) {
      const steam = within(.46 + .34 * v.trail + .42 * v.open, .12, 1);
      T('steam', `translate(${f((steam - .46) * 8)} ${f(-94 - 5 * (steam - .46))}) scale(${f(steam)}) translate(0 94)`);
      const crank = v.x / 11 + v.fan + v.open * .74;
      T('rod', `translate(${f(2.9 * Math.sin(crank))} ${f(2.9 * (1 - Math.cos(crank)))})`);
    },
    win: [[0, { x: 2, fan: -.29 }], [.2, { x: -2, fan: 1, open: .63 }], [.46, { x: -3, fan: -.13 }], [.67, { x: -6, fan: 1, open: .48 }], [.94, { x: -5, fan: .04 }], [1.36, {}]],
    idle: [[0, { fan: -.39, eye: .7 }], [.32, { open: .63, fan: .93 }], [.55, { fan: -.34, x: -1.5 }], [.75, { fan: .78, x: -3 }], [1.13, {}]],
  },
  sidestep: {
    name: 'Sidestep', height: 114, foot: 30, key: [22, -34], faces: true,
    art: () => g('neck', g('crest', cut('M-7-94Q20-103 30-70L36-52 29-56 34-31 21-35 21-24 0-26Z', CLAY[0]) + etch('M16-80Q23-70 24-62', 2.5, CLAY[2]))
      + body('M-32-71L-21-91-24-107Q-14-107-7-98L6-109 9-91Q25-78 20-52L27-18H-24Q-7-35-8-58L-23-48Q-33-42-41-53L-44-61Z', SALT, 'M5-94Q17-65 4-49L-15-22 25-19 20-60Q21-83 5-94Z', 'M-26-68L-17-82')
      + eyes(-14, -73, 10, -8) + etch('M-37-55L-33-53', 2.5) + etch('M-2-28Q6-34 8-41', 2, SALT[1])) + box(-30, -21, 61, 9, 3, CLAY[0], 3.5) + box(-34, -13, 69, 11, 4, SALT[0], 3.5),
    pose(v, T, f) {
      T('neck', `rotate(${f(within(v.tilt * .64 - v.open * 4, -10, 8))} 0 -18)`);
      T('crest', `rotate(${f(-v.trail * 9 - v.open * 5)} 0 -86)`);
    },
    win: [[0, { tilt: 5, rot: 2 }], [.26, { tilt: -15, rot: -8, fan: .76 }], [.7, { tilt: -8, rot: -3, fan: .35 }], [.9, { tilt: -11, rot: -5, fan: .69 }], [1.26, {}]],
    idle: [[0, { lx: -.74, fan: .28 }], [.2, { tilt: -10, rot: -7, fan: .55, eye: .3 }], [.57, { tilt: -14, rot: -12, fan: .71, eye: 0 }], [.9, { rot: 2.8, fan: -.22 }], [1.14, {}]],
  },
  vigil: {
    name: 'Vigil', height: 121, foot: 22, key: [25, -42],
    art: () => g('fire', body('M-1-74C-27-84-2-100 1-117Q12-110 10-99L15-102Q24-81-1-74Z', [OCHRE[0], CLAY[0], OCHRE[2]], 'M-5-76Q12-82 15-100Q23-82-5-76Z', 'M-6-90L-1-100')) + etch('M0-72L-1-84', 4)
      + body('M-25-66Q-24-74-14-72Q0-68 18-75Q27-76 26-63V-24Q34-19 32-11L-33-9Q-38-20-25-24Z', IRIS, 'M15-71V-32Q13-18 4-14L32-12 24-26 25-69Z', 'M-18-61V-53')
      + cut('M-24-65Q-28-76-14-72Q0-68 19-75Q27-75 26-66V-47Q22-40 18-47V-61Q14-58 7-62Q2-53-4-61Q-13-67-24-65Z', IRIS[2], 2.5) + eyes(-4, -43) + cut('M-43-18Q0-13 44-19Q39-2 5-2Q-35 0-43-18Z', OCHRE[0]) + etch('M-31-12L-21-9', 2.2, OCHRE[2]),
    pose(v, T, f) {
      const flame = within(.86 + .24 * v.fan + .22 * v.open, .53, 1.13);
      T('fire', `translate(-1 -75) rotate(${f(within(v.lx * 8 + v.fan * 16 - v.trail * 8 - v.open * 14, -22, 21))}) scale(${f(1 + (.86 - flame) * .48)} ${f(flame)}) translate(1 75)`);
    },
    win: [[0, { fan: -.62, eye: .4 }], [.19, { fan: .96, lx: -1, open: .64, rot: 4 }], [.4, { fan: .61, lx: 1, rot: -4 }], [.67, { fan: 1, open: .25 }], [1.12, {}]],
    idle: [[0, { lx: -.65 }], [.14, { open: .45, fan: .54, lx: -1 }], [.37, { fan: -.82, eye: .1, rot: 4 }], [.72, { lx: .66, fan: .6, rot: -2 }], [1.13, {}]],
  },
  inky: {
    name: 'Inky', height: 114, foot: 29, key: [36, -24],
    art: () => g('nib', cut('M-4-61L0-87 26-111 29-79 7-59Z', OCHRE[0]) + etch('M25-106L13-83') + disc(13, -83, 3, INK, 1) + etch('M6-87L13-94', 3, OCHRE[2]))
      + body('M-19-58H18L20-49 33-42Q38-41 38-31V-10Q38-3 28-3H-31Q-39-4-38-14V-36Q-36-43-23-48Z', IRIS, 'M12-57L14-41 24-35V-17Q24-11 12-10H-36L-33-4H36V-40L19-50 17-57Z', 'M-29-28V-34L-20-40')
      + box(-24, -66, 47, 11, 3, IRIS[2], 3.6) + eyes(-6, -29, 13),
    pose(v, T, f) {
      T('nib', `rotate(${f(within(v.tilt * .48 + v.fan * 19 - v.trail * 6 + v.open * 9, -21, 23))} 1 -61)`);
    },
    win: [[0, { fan: -.36 }], [.17, { fan: .92, rot: 4, tilt: 6 }], [.38, { fan: -.62, tilt: -7 }], [.59, { fan: .9, rot: 5, tilt: 5 }], [.98, { fan: .02 }], [1.22, {}]],
    idle: [[0, { tilt: -3 }], [.19, { fan: -.72, rot: 3 }], [.38, { fan: .93 }], [.59, { fan: -.46 }], [.77, { fan: .32 }], [1.02, {}]],
  },
  dash: {
    name: 'Dash', height: 74, foot: 31, key: [-30, -38, -90], feel: [1.6, .88], faces: true, rolls: true,
    art: () => g('fin', cut('M23-35Q38-42 45-59L50-27Z', CLAY[1])) + cut('M-16-40L1-60Q16-66 25-37Z', OCEAN[2]) + etch('M6-58L7-41')
      + body('M-54-21Q-55-35-25-39L-3-43 32-42Q55-39 54-21L52-13-51-10Z', CLAY, 'M-53-18L35-25 43-39Q56-35 52-14L-51-10Z', 'M-44-28L-34-32')
      + eyes(-5, -29, 12, -4) + both((s) => g(s < 0 ? 'west' : 'east', wheel(s * 31, -15, 13, INDIGO[0]) + etch(`M${s * 31 - 3}-15h6`, 2))),
    pose(v, T, f) {
      T('fin', `rotate(${f(within(-v.open * 15 - v.trail * 12, -23, 12))} 36 -36)`);
      for (const [part, x] of [['west', -31], ['east', 31]] as const) T(part, `rotate(${f(((v.x / 13) * 180) / Math.PI - v.rot)} ${x} -15)`);
    },
    win: [[0, { x: 3, rot: 2, fan: -.34 }], [.25, { x: -7, rot: 6, fan: 1.08, open: .4 }], [.53, { x: -6, rot: -5, fan: .56 }], [.85, { x: -2, rot: 2, fan: .18 }], [1.22, {}]],
    idle: [[0, { x: 1.5, fan: -.23 }], [.24, { x: -4, fan: .8, rot: 4 }], [.55, { x: -6, fan: .42, rot: -2 }], [.79, { x: 2, rot: 2, fan: -.14, ask: 1 }], [1.26, {}]],
  },
  latch: {
    name: 'Latch', height: 80, foot: 15, key: [18, -50, -72], feel: [1.28, .72], faces: true,
    art: () => g('wire', etch('M20-20C58-20 61-61 42-60S34-37 43-46', 5) + etch('M20-20C58-20 61-61 42-60S34-37 43-46', 2, OCHRE[0]))
      + body('M-50-20Q-42-36-21-42Q-14-58 2-58Q30-58 32-25Q32-5 14-5L-35-6Q-49-8-50-20Z', MOSS, 'M4-57C35-27 14-12-13-11L-42-10-34-6H20Q37-16 30-39L16-55Z', 'M-37-29L-29-34')
      + g('ear', disc(-4, -56, 17, MOSS[0], 3.6) + disc(-4, -56, 9, SALT[0], 2.4)) + eyes(-26, -24, 10, -8) + disc(-49, -19, 3.6, INK, 1) + etch('M-11-6Q-9-14-2-12', 2.5),
    pose(v, T, f) {
      T('ear', `rotate(${f(within(v.trail * 28 + v.open * 13, -25, 38))} -8 -41)`);
      T('wire', `rotate(${f(-v.fan * 15 - v.open * 8)} 20 -20)`);
    },
    win: [[0, { fan: -.52, eye: .52 }], [.17, { x: -4, y: -14, fan: 1, rot: 7 }], [.42, { x: -5, fan: .22, rot: -4 }], [.65, { x: -2, y: -5, fan: .87 }], [.82, { fan: .15 }], [1.14, {}]],
    idle: [[0, { fan: -.19 }], [.15, { fan: 1.03 }], [.45, { lx: -1, tilt: -5, rot: -6, fan: .66, x: -3 }], [.79, { fan: .42, lx: -.96, eye: 0 }], [.91, { lx: -.5 }], [1.16, {}]],
  },
  mica: {
    name: 'Mica', height: 96, foot: 0, key: [36, -36],
    art: () => body('M-46-41Q-51-46-46-52L-6-90Q-1-95 5-89L45-51Q51-46 44-39L6-4Q0 1-6-4Z', OCEAN, 'M43-53L-1-15-43-40-4-3 3-3 47-45Z', 'M-31-57L-8-79')
      + `<g transform="translate(0 -47)">${g('petals', [0, 90, 180, 270].map((a) => `<g transform="rotate(${a})">${p('M0-15Q-17-25 0-37Q15-28 0-15Z', PAPER)}${p('M0-19L-4-27 0-32 4-27Z', OCEAN[1])}</g>`).join(''))}</g>` + eyes(-1, -47, 11),
    pose(v, T, f) {
      // The petals draw in as they pass the flat sides of the tile.
      const angle = v.fan * 90 + v.open * 13;
      const turned = (angle * Math.PI) / 180;
      T('petals', `rotate(${f(angle)}) scale(${f(Math.min(1 + .04 * v.open, 1.065 / (Math.abs(Math.sin(turned)) + Math.abs(Math.cos(turned)))))})`);
    },
    win: [[0, { fan: -.12 }], [.18, { fan: .51, rot: -7, y: -6 }], [.5, { fan: 1, rot: 7 }], [.81, { fan: 1 }], [1.21, {}]],
    idle: [[0, { fan: -.07 }], [.19, { fan: .51 }], [.67, { fan: 1.02, eye: .72, ask: 1 }], [1.02, { fan: .97 }], [1.34, {}]],
  },
  hinge: {
    name: 'Hinge', height: 96, foot: 32, key: [42, -40], feel: [1.46, .93],
    art: () => body('M-45-60H44V-4H16V-31H-10V-4H-43Z', OCHRE, 'M34-60V-14H18V-4H44V-60ZM-10-14H-43V-4H-10Z', 'M-37-44V-53L-29-53')
      + g('flap', box(-44, -87, 60, 28, 4, OCHRE[1], 3.4) + box(-41, -84, 26, 21, 2, OCHRE[0]) + etch('M-14-86V-60')) + etch('M-15-59V-31M16-59V-31') + eyes(0, -46, 10),
    pose(v, T) {
      // It folds in clicks, and never rests between two.
      T('flap', `rotate(${-5 * within(Math.round(v.fan * 4 + v.open * 2), 0, 5)} -44 -59)`);
    },
    win: [[0, { rot: -2 }], [.18, { fan: 1, rot: 5 }], [.46, { fan: .14 }], [.64, { fan: .77, rot: 4 }], [.89, {}], [1.12, {}]],
    idle: [[0, { lx: .7 }], [.16, { fan: .88 }], [.56, { fan: .81, eye: .5, ask: 1 }], [.8, { fan: .36 }], [.96, { eye: 0 }], [1.08, {}]],
  },
  ante: {
    name: 'Ante', height: 75, foot: 27, key: [38, -34],
    art: () => [0, 1, 2].map((i) => {
      const [base, shade, light] = i === 1 ? [PAPER, SALT[1], '#fff6de'] : IRIS;
      return g(`chip${i}`, `<g transform="translate(${[0, 4, -3][i]} ${-12 - i * 21})">${box(-37, -11, 74, 21, 8, base, 3.5)}${p('M19-9H31Q42 0 30 8H19Z', shade)}${etch('M-27-5H-19', 3, light)}${i === 2 ? eyes(-2, 0, 13) : etch('M-12-9V8M8-9V8', 4, shade)}</g>`);
    }).join(''),
    pose(v, T, f) {
      T('chip2', `translate(${f(-v.fan * 10 + v.lx * 2)} ${f(-v.open * 4 - Math.abs(v.fan) * 2.2)}) rotate(${f(v.fan * 3.5)} -3 -54)`);
      T('chip1', `translate(${f(v.trail * 6)} 0)`);
    },
    win: [[0, { fan: -.25 }], [.16, { fan: 1, open: .92 }], [.44, { fan: -1, open: .87 }], [.72, { fan: .45, open: .65 }], [1.07, {}], [1.33, {}]],
    idle: [[0, {}], [.18, { fan: .93, open: .62 }], [.5, { fan: -.77, open: .31 }], [.83, { fan: .29 }], [1.07, {}]],
  },
};
