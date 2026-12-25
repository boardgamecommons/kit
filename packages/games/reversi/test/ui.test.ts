// The Reversi table: where everything lies, what a square says it will turn, the discs that turn over, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameStory } from '@boardgamecommons/core';
import { createRng } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import { describeEvent } from '../ui/events.ts';
import game from '../src/index.ts';

const [{ model, COLOURS }, { touch }, { story, settled }] = await Promise.all(['model', 'touch', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const rng = createRng('ui');
const seats = ['s0', 's1'];
const place = (x: number, y: number) => ({ kind: 'place', x, y });

function table(moves: object[] = []): Frame {
  let s: any = game.setup({ seats, rng });
  const log = moves.map((m, i) => {
    const res = game.applyMove(s, s.toMove, m as any, rng) as any;
    assert.ok(res.ok, res.error);
    s = res.state;
    return { seq: i + 1, seat: 's0', events: res.events };
  });
  return { view: s, seats, seat: 's0', activeSeats: game.activeSeats(s), legalMoves: game.getLegalMoves(s, 's0'), log, bots: [], seatNames: { s1: 'Alex' }, outcome: game.outcome(s), seq: moves.length } as unknown as Frame;
}

for (const narrow of [false, true])
  test(`the board fits ${narrow ? 'a phone, with squares a finger can hit' : 'a wide table'}, clear of the players`, () => {
    const scene = model({ frame: table(), pending: null }, narrow);
    for (const i of scene.items) assert.ok(i.x >= 0 && i.y >= 0 && i.x + i.w <= scene.width && i.y + i.h <= scene.height, `${i.id} is on the table`);
    const squares = scene.items.filter((i: any) => i.kind === 'square');
    assert.equal(squares.length, 64);
    if (narrow) assert.ok(squares.every((i: any) => (i.w * 390) / scene.width >= 44), 'at least 44 px at 390');
    for (const o of scene.items.filter((i: any) => i.kind === 'seat')) for (const i of squares) assert.ok(i.y + i.h <= o.y || i.y >= o.y + o.h || i.x + i.w <= o.x || i.x >= o.x + o.w, `${o.id} is clear of ${i.id}`);
  });

test('a square says how many it turns and lights them, and only those can be played', () => {
  const { items } = model({ frame: table(), pending: null });
  const open = items.filter((i: any) => i.moveIndex !== undefined);
  assert.deepEqual(open.map((i: any) => i.label), ['d3, turns 1', 'c4, turns 1', 'f5, turns 1', 'e6, turns 1']);
  assert.deepEqual(open[0].preview, { light: ['square:3,2', 'square:3,3'], value: '+1' });
});

test('a disc keeps its place and turns over', () => {
  const disc = (f: Frame) => model({ frame: f, pending: null }).items.find((i: any) => i.id === 'disc:3,3');
  const [before, after] = [disc(table()), disc(table([place(3, 2)]))];
  assert.deepEqual([before.side, after.side], ['White', 'Black']);
  assert.deepEqual([before.x, before.y], [after.x, after.y]);
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
test('the two faces are told apart, and the rings from their face, in every theme', () => {
  const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const [name, c] of Object.entries(COLOURS) as [string, any][]) {
    assert.ok(contrast(c.disc[0], c.disc[1]) >= 7, `${name}: the two faces`);
    for (const k of [0, 1]) assert.ok(contrast(c.disc[k], c.ring[k]) >= 3, `${name}: the rings on face ${k}`);
  }
});

test('No empty square is ever shared by touching it, on either turn', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 2, seed: 'touch-1', model, touch, secret: (i) => i.id.startsWith('square:') && !(i as any).disc, moves: 40 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['disc', 'seat']);
});

test('discs called safe never turn, whatever is played after', () => {
  let held = 0;
  for (let k = 0; k < 40; k++) {
    let s: any = game.setup({ seats, rng });
    const roll = createRng(`safe-${k}`);
    let safe = [new Set<number>(), new Set<number>()];
    while (!game.outcome(s)) {
      const cells = Int8Array.from(s.board.cells, (c: string | null) => (c === null ? 0 : c === 's0' ? 1 : 2));
      safe.forEach((set, side) => set.forEach((i) => assert.equal(cells[i], side + 1, `game ${k}: square ${i} turned`)));
      safe = [settled(cells, 1), settled(cells, 2)];
      held = Math.max(held, safe[0].size, safe[1].size);
      const legal = game.getLegalMoves(s, s.toMove);
      s = (game.applyMove(s, s.toMove, legal[Math.floor(roll.next() * legal.length)], rng) as any).state;
    }
  }
  assert.ok(held > 10, 'some games end with many safe discs');
});

test('the story gives the discs, and the moves that made some safe', async () => {
  const { frame } = await finished(game, 2, 'story-1');
  const told = (await story(frame)) as GameStory;
  const cells = (frame.view as any).board.cells as (string | null)[];
  const [hi, lo] = seats.map((s) => cells.filter((c) => c === s).length).sort((a, b) => b - a);
  assert.equal(told.how, hi === lo ? `${hi} discs each` : `By ${hi - lo}, ${hi} discs to ${lo}`);
  assert.equal(told.turns.length, 3);
  assert.deepEqual(Object.keys(told.best).sort(), seats);
});

test('the move log is in plain words', () => {
  const say = (e: object) => describeEvent(e as any, { s1: 'Alex' });
  assert.equal(say({ type: 'placed', seat: 's0', x: 3, y: 2, turned: 1 }), 'placed at d3 and turned 1');
  assert.equal(say({ type: 'skipped', seat: 's1' }), 'Alex had no move');
  assert.equal(say({ type: 'ended', discs: [40, 24] }), 'the game ended 40 to 24');
  assert.equal(say({ type: 'turn-timeout' }), null);
});
