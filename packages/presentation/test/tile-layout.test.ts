// Where tiles, dominoes and chips go, and that a tile nobody has shown you says nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { admit, createRng, hostOf } from '@boardgamecommons/core';
import { loadUi } from '../../games/hex/test/load-model.ts';
import game, { type State } from './tiles-game/src/index.ts';

const file = (f: string) => loadUi(join(import.meta.dirname, f));
const [{ chainLayout, dominoRack }, { rackLayout, mahjongName, MAHJONG_FACES }, { chipStacks, chipWords, chipRow }, { model, LINE }] = await Promise.all(['../src/dominoes.ts', '../src/mahjong.ts', '../src/chips.ts', './tiles-game/ui/model.ts'].map(file));

type Box = { x: number; y: number; w: number; h: number };
const inside = (p: Box, b: Box) => p.x >= b.x - 0.01 && p.y >= b.y - 0.01 && p.x + p.w <= b.x + b.w + 0.01 && p.y + p.h <= b.y + b.h + 0.01;
const crosses = (a: Box, b: Box) => a.x + 0.01 < b.x + b.w && b.x + 0.01 < a.x + a.w && a.y + 0.01 < b.y + b.h && b.y + 0.01 < a.y + a.h;
const BOXES: Box[] = [{ x: 10, y: 200, w: 400, h: 300 }, { x: 0, y: 0, w: 300, h: 500 }, { x: 40, y: 190, w: 700, h: 330 }, { x: 5, y: 5, w: 1100, h: 200 }, { x: 0, y: 0, w: 320, h: 320 }];

test('a line of dominoes fits its box at every length, wherever it began, and no two tiles cross', () => {
  assert.equal(LINE.length, 28);
  const nine = Array.from({ length: 55 }, (_, i) => i % 5 === 2);
  for (const [doubles, most] of [[LINE.map(([a, b]: number[]) => a === b), 28], [nine, 55]] as [boolean[], number][])
    for (const box of BOXES)
      for (let n = 1; n <= doubles.length; n++)
        for (const first of new Set([0, n >> 1, n - 1])) {
          const { places, ends } = chainLayout(doubles.slice(0, n), { first, box, most });
          const said = `${n} of ${most}, first ${first}, in ${box.w} by ${box.h}`;
          for (const p of [...places, ends.left.along, ends.left.across, ends.right.along, ends.right.across]) assert.ok(inside(p, box), `${said}: inside`);
          places.forEach((p: Box, i: number) => {
            for (let j = 0; j < i; j++) assert.ok(!crosses(p, places[j]), `${said}: ${j} and ${i}`);
            for (const e of [ends.left, ends.right]) for (const next of [e.along, e.across]) assert.ok(!crosses(next, p), `${said}: the next place and ${i}`);
          });
          assert.ok(Math.min(places[0].w, places[0].h) > 8, `${said}: big enough to see`);
        }
});

test('ends that touch show the same number', () => {
  const { places } = chainLayout(LINE.map(([a, b]: number[]) => a === b), { first: 13, box: BOXES[0] });
  /** The middle of each half, and the number on it. */
  const halves = places.map((p: Box & { flip: boolean }, i: number) => {
    const ends = p.flip ? [...LINE[i]].reverse() : LINE[i];
    const across = p.w > p.h;
    return ends.map((n: number, k: number) => ({ n, x: p.x + p.w * (across ? 0.25 + k / 2 : 0.5), y: p.y + p.h * (across ? 0.5 : 0.25 + k / 2) }));
  });
  for (let i = 1; i < halves.length; i++) {
    const near = halves[i - 1].flatMap((a: any) => halves[i].map((b: any) => ({ a, b, far: Math.hypot(a.x - b.x, a.y - b.y) }))).sort((p: any, q: any) => p.far - q.far)[0];
    assert.equal(near.a.n, near.b.n, `tiles ${i - 1} and ${i}`);
  }
});

test('a hand of dominoes takes as few rows as keep each one wide enough for a finger, and never leaves its box', () => {
  const o = { x: 210, bottom: 684, width: 412, height: 298, most: 54, least: 48 };
  for (let n = 1; n <= 24; n++) {
    const rack = dominoRack(n, o);
    assert.equal(rack.length, n);
    rack.forEach((t: Box, i: number) => {
      assert.ok(inside(t, { x: 4, y: 386, w: 412, h: 298 }), `${n} tiles, ${i}: ${JSON.stringify(t)}`);
      for (const u of rack.slice(0, i)) assert.ok(!crosses(t, u));
      if (n <= 16) assert.ok(t.w >= 47, `${n} tiles are ${t.w} wide`);
    });
  }
  const rows = (n: number) => new Set(dominoRack(n, o).map((t: Box) => t.y)).size;
  assert.deepEqual([rows(7), rows(8), rows(16)], [1, 1, 2]);
});

test('tiles already down keep to the same way round as the line grows', () => {
  const doubles = LINE.map(([a, b]: number[]) => a === b);
  const shape = (n: number) => chainLayout(doubles.slice(0, n), { first: 0, box: BOXES[0] }).places.map((p: any) => `${p.w > p.h}${p.flip}`);
  for (let n = 1; n < 28; n++) assert.deepEqual(shape(n + 1).slice(0, n), shape(n));
});

test('14 tiles stand in a rack with room for a finger on a phone', () => {
  const rack = rackLayout(14, { x: 210, bottom: 700, width: 403, apart: true });
  for (const t of rack) assert.ok((t.w * 390) / 420 >= 44 && t.x >= 0 && t.x + t.w <= 420, 'wide enough, and on the table');
  rack.forEach((t: Box, i: number) => rack.slice(0, i).forEach((u: Box) => assert.ok(!crosses(t, u))));
  assert.equal(new Set(rackLayout(14, { x: 600, bottom: 690, width: 1030, apart: true }).map((t: Box) => t.y)).size, 1, 'one row on a wide table');
});

test('chips add up, and are counted in words', () => {
  for (const n of [0, 1, 4, 5, 135, 999, 12_345]) {
    const stacks = chipStacks(n);
    assert.equal(stacks.reduce((sum: number, s: any) => sum + s.value * s.count, 0), n);
    assert.ok(stacks.every((s: any) => s.count >= 1 && s.count <= 10));
    const row = chipRow(stacks, { x: 200, bottom: 100, width: 160, size: 44 });
    for (const c of row) assert.ok(c.x >= 119.9 && c.x + c.w <= 280.1 && Math.abs(c.y + c.h - 100) < 0.01);
  }
  assert.equal(chipWords(chipStacks(135)), '135: 1 of 100, 1 of 25, 2 of 5');
  assert.throws(() => chipStacks(3, [2, 4]));
});

test('every face has a name of its own', () => {
  assert.equal(MAHJONG_FACES.length, 34);
  assert.equal(new Set(MAHJONG_FACES.map(mahjongName)).size, 34);
  assert.deepEqual(['d5', 'east', 'red'].map(mahjongName), ['5 dots', 'East wind', 'Red dragon']);
});

test('nothing a player is sent, and nothing on the table, changes with a tile they have not been shown', () => {
  const rng = createRng('hidden');
  const seats = ['s0', 's1'];
  let s = game.setup({ seats, rng } as never);
  for (let k = 0; k < 28; k++) {
    const mover = game.activeSeats(s)[0];
    const move = game.computeBotMove!(s, mover, rng);
    const play = (state: State) => {
      const res = game.applyMove(state, mover, move, rng);
      assert.ok(res.ok);
      return res;
    };
    for (const seat of ['s0', 's1', null]) {
      // The same table with every hidden tile swapped for another, but for the one about to be put down.
      const other = rng.shuffle([...s.wall, ...s.racks.flatMap((r, i) => (seats[i] === seat ? [] : r))].filter((t) => t !== move.put));
      const swap = (t: string) => (t === move.put ? t : other.pop()!);
      const swapped = { ...s, wall: s.wall.map(swap), racks: s.racks.map((r, i) => (seats[i] === seat ? r : r.map(swap))) };
      const sent = (state: State) => ({
        view: game.projectView(state, seat as never), seats, seat, activeSeats: game.activeSeats(state), legalMoves: seat ? game.getLegalMoves(state, seat) : [], outcome: game.outcome(state), seq: k,
        log: [{ seq: k + 1, seat: mover, events: play(state).events.filter((e) => !e.visibleTo || (seat !== null && e.visibleTo.includes(seat))) }],
      });
      const [real, changed] = [sent(s), sent(swapped)];
      assert.deepEqual(changed, real, `move ${k}: what ${seat} is sent`);
      for (const narrow of [false, true]) assert.deepEqual(model({ frame: changed, pending: null }, narrow), model({ frame: real, pending: null }, narrow), `move ${k}: what ${seat} sees`);
    }
    s = play(s).state;
  }
});

test('the leak check knows what is hidden, and a draw cannot be taken back', async () => {
  const run = (g: typeof game) => admit(hostOf(g as never), ['s0', 's1']);
  const kinds = async (g: typeof game) => JSON.stringify(await run(g));
  assert.doesNotMatch(await kinds(game), /"leak"/);
  const leaky = { ...game, projectView: (s: State, seat: string | null) => ({ ...(game.projectView(s, seat as never) as object), behind: s.wall }) } as unknown as typeof game;
  assert.match(await kinds(leaky), /"leak"/);
  const s = game.setup({ seats: ['s0', 's1'], rng: createRng('undo') } as never);
  const res = game.applyMove(s, 's0', game.getLegalMoves(s, 's0')[0], createRng('undo'));
  assert.ok(res.ok && res.reveal);
});
