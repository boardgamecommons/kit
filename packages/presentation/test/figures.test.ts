// The figures at the seats: what they do as the game goes on, how they are drawn, and that every one can do every act.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'esbuild';
import { FIGURE_IDS, SEAT_SHAPES, type Frame } from '@boardgamecommons/core';
import { browser } from '../../../checks/lib.ts';
import { cupboard } from '../src/figures/cupboard.ts';
import { draw, MARKS } from '../src/figures/draw.ts';
import { actsBetween, perform, seated, stateOf, takeSeat } from '../src/figures/seats.ts';

const at = (seq: number, more: Partial<Frame> = {}) =>
  ({ seq, seat: 's0', seats: ['s0', 's1', 's2'], bots: ['s1'], seatNames: { s0: 'Priya' }, activeSeats: ['s0'], log: [], outcome: null, ...more }) as unknown as Frame;
const moved = (...by: [number, string][]) => by.map(([seq, seat]) => ({ seq, seat, events: [] }));

test('whoever moved plays, once each, however many moves arrive together', () => {
  const log = moved([1, 's0'], [2, 's1'], [3, 's2'], [4, 's1']);
  assert.deepEqual(actsBetween(at(1), at(4, { log })), [['s1', 'play'], ['s2', 'play']]);
});

test('nothing is acted out when a table opens, repeats itself or takes a move back', () => {
  const log = moved([1, 's0'], [2, 's1']);
  assert.deepEqual(actsBetween(null, at(2, { log })), []);
  assert.deepEqual(actsBetween(at(2), at(2, { log })), []);
  assert.deepEqual(actsBetween(at(3), at(2, { log })), []);
  assert.deepEqual(actsBetween(null, at(2, { log, outcome: { winners: ['s0'] } })), [], 'a finished table opened later stays still');
});

test('a finished game is won and lost, and a shared win is everyone’s who shared it', () => {
  const end = at(5, { log: moved([5, 's1']), outcome: { winners: ['s0', 's2'] } });
  assert.deepEqual(actsBetween(at(4), end), [['s0', 'win'], ['s1', 'lose'], ['s2', 'win']]);
});

test('an open seat has no figure, and only the player to move is waited for', () => {
  assert.deepEqual(['s0', 's1', 's2', 's9'].map((s) => seated(at(1), s)), [true, true, false, false]);
  assert.deepEqual(['s0', 's1'].map((s) => stateOf(at(1), s)), ['turn', 'here']);
  assert.equal(stateOf(at(1, { outcome: { winners: [] } }), 's0'), 'here', 'nobody is to move once it is over');
});

test('perform reaches the figure at that seat, and nothing once it has left', () => {
  const did: string[] = [];
  const leave = takeSeat('s0', (act) => did.push(`first ${act}`));
  perform('s0', 'wave');
  perform('s1', 'wave');
  const leaveNext = takeSeat('s0', (act) => did.push(`next ${act}`));
  leave(); // The one before goes after its successor has come, as React may do it.
  perform('s0', 'clap');
  leaveNext();
  perform('s0', 'laugh');
  assert.deepEqual(did, ['first wave', 'next clap']);
});

test('every id has a drawing, on a base for each seat shape, and only a bot has a key', () => {
  assert.deepEqual(Object.keys(cupboard).sort(), [...FIGURE_IDS].sort());
  assert.equal(MARKS.length, SEAT_SHAPES.length);
  assert.equal(new Set(MARKS).size, MARKS.length);
  for (const id of FIGURE_IDS) {
    assert.ok(draw(cupboard[id], { seat: 3, bot: true }).includes('class="key"'), `${id} as a bot`);
    const player = draw(cupboard[id], { seat: 3, bot: false });
    assert.ok(!player.includes('class="key"'), `${id} as a player`);
    assert.ok(player.includes(MARKS[3]), `${id} stands on its seat’s shape`);
  }
});

test('two figures on a page never share a gradient, even the same one twice', () => {
  const ids = [...FIGURE_IDS, ...FIGURE_IDS].map((id) => [...draw(cupboard[id], { seat: 0, bot: false }).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  assert.equal(new Set(ids.flat()).size, ids.flat().length);
  for (const id of FIGURE_IDS) {
    const svg = draw(cupboard[id], { seat: 0, bot: true });
    const own = new Set([...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    for (const [, used] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(own.has(used), `${id} uses ${used}, which it does not define`);
  }
});

test('every figure can do every act and then settles; with motion off it holds one still pose', async () => {
  const dir = join(import.meta.dirname, '../src/figures');
  const out = await build({
    stdin: { contents: `export { Figure, ACTS } from './rig.ts'; export { cupboard } from './cupboard.ts';`, resolveDir: dir, loader: 'ts' },
    bundle: true, format: 'iife', globalName: 'figures', write: false,
  });
  const b = await browser();
  try {
    const page = await b.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent('<body style="--tone: #56B4E9; --deep: #123"></body>');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    const faults = await page.evaluate(async () => {
      const { Figure, ACTS, cupboard } = (globalThis as any).figures;
      const found: string[] = [];
      const pose = (f: any) => [...f.svg.querySelectorAll('[data-p], [data-sign]')].map((e) => `${e.dataset.p ?? e.dataset.sign} ${e.getAttribute('transform')} ${e.getAttribute('d')} ${e.style.display} ${e.style.opacity}`).join('\n');
      const make = (id: string) => {
        const host = document.body.appendChild(document.createElement('div'));
        host.style.cssText = 'width:120px;display:inline-block';
        return new Figure(host, cupboard[id], { seat: 0, bot: false });
      };
      // Steps by hand, so the test does not wait for time to pass or race the page's own frames.
      globalThis.requestAnimationFrame = () => 1;
      let clock = 0;
      performance.now = () => clock;
      const step = (f: any) => ((clock += 1000 / 60), f.step(1 / 60));
      for (const id of Object.keys(cupboard)) {
        const f = make(id);
        const settle = () => {
          let n = 0;
          while (step(f)) if (++n > 600) return false;
          return true;
        };
        if (!settle()) found.push(`${id} never comes to rest`);
        const rest = pose(f);
        for (const act of Object.keys(ACTS)) {
          f.perform(act, { towards: { x: 900, y: 40 } });
          for (let i = 0; i < 14; i++) step(f);
          if (pose(f) === rest) found.push(`${id} does nothing for ${act}`);
          if (/NaN|undefined|Infinity/.test(pose(f))) found.push(`${id} breaks in ${act}`);
          if (!settle()) found.push(`${id} never finishes ${act}`);
          if (pose(f) !== rest) found.push(`${id} does not return from ${act}`);
        }
        f.set('turn');
        if (!settle()) found.push(`${id} keeps drawing through a long turn`);
        f.set('offline');
        settle();
        const gone = pose(f);
        f.perform('wave');
        step(f);
        if (pose(f) !== gone) found.push(`${id} acts while its player is offline`);
        f.remove();
      }
      document.documentElement.dataset.motion = 'off';
      for (const id of Object.keys(cupboard)) {
        const f = make(id);
        const rest = pose(f);
        for (const act of Object.keys(ACTS)) {
          f.perform(act);
          const held = pose(f);
          if (held === rest) found.push(`${id} shows nothing for ${act} with motion off`);
          if (step(f) || pose(f) !== held) found.push(`${id} moves in ${act} with motion off`);
        }
      }
      await new Promise((r) => setTimeout(r, 1600));
      return found;
    });
    assert.deepEqual(faults, []);
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
});
