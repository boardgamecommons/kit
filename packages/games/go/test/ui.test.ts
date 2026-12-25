// The Go table: where everything lies at every size, the closer look a finger gets, the count, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, Game, GameStory } from '@boardgamecommons/core';
import { createRng, frameFor, hostOf, startMatch } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import { describeEvent } from '../ui/events.ts';
import game from '../src/index.ts';

const [{ model, COLOURS }, { touch }, { story }] = await Promise.all(['model', 'touch', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const rng = createRng('ui');
const SIZES = { small: 9, medium: 13, full: 19 } as const;
const PHONE = { w: 390, h: 732 };

/** A table with these moves played, Black first. */
async function table(size: keyof typeof SIZES, moves: object[] = [], seat: string | null = 's0', options = {}): Promise<Frame> {
  const host = hostOf(game as Game);
  const rec = await startMatch(host, { version: 'test', seats: ['s0', 's1'], bots: [], seed: 'ui', options: { size, ...options } });
  let state = rec.state as any;
  moves.forEach((m) => {
    const res = game.applyMove(state, game.activeSeats(state)[0], m as any, rng) as any;
    assert.ok(res.ok, res.error);
    state = res.state;
  });
  return { ...(await frameFor(host, { ...rec, state } as any, seat)), seq: moves.length };
}
const place = (x: number, y: number) => ({ kind: 'place', x, y });
const inside = (scene: any) => {
  for (const i of scene.items) assert.ok(i.x >= -0.01 && i.y >= -0.01 && i.x + i.w <= scene.width + 0.01 && i.y + i.h <= scene.height + 0.01, `${i.id} is on the table`);
};

for (const [size, n] of Object.entries(SIZES) as [keyof typeof SIZES, number][])
  for (const narrow of [false, true])
    test(`${n}×${n} fits ${narrow ? 'a phone' : 'a wide table'}, clear of the players, and every point is there`, async () => {
      const scene = model({ frame: await table(size), pending: null }, narrow);
      inside(scene);
      const points = scene.items.filter((i: any) => i.kind === 'point');
      assert.equal(points.length, n * n);
      assert.ok(points.every((i: any) => i.moveIndex !== undefined && i.dropTarget && i.brings === 'supply'));
      for (const o of scene.items.filter((i: any) => i.kind === 'seat' || i.kind === 'tag'))
        for (const i of points) assert.ok(i.x + i.w <= o.x || i.x >= o.x + o.w || i.y + i.h <= o.y || i.y >= o.y + o.h, `${o.id} is clear of ${i.id}`);
    });

test('points are named as Go players name them', async () => {
  const { items } = model({ frame: await table('full'), pending: null });
  const name = (id: string) => items.find((i: any) => i.id === id).short;
  assert.deepEqual([name('point:0,0'), name('point:8,18'), name('point:18,3'), name('point:3,15')], ['A19', 'J1', 'T16', 'D4']);
});

for (const [w, h, narrow] of [[390, 732, true], [360, 580, true], [320, 480, true], [844, 341, false], [1024, 700, false]] as const)
  test(`with a finger, every 19×19 point can be brought up close and is at least 44 px wide at ${w}×${h}`, async () => {
    const frame = await table('full');
    const reach = { w, h };
    const whole = model({ frame, pending: null }, narrow, null, reach);
    const unit = Math.min((w - (w <= 600 ? 0 : 32)) / whole.width, (h - 32) / whole.height);
    for (const p of whole.items.filter((i: any) => i.kind === 'point')) {
      // The first tap stages the point it lands on and moves in.
      assert.ok(p.select && p.move, `${p.id} moves in`);
      const near = model({ frame, pending: p.move }, narrow, p.select, reach);
      inside(near);
      assert.equal(near.aim, false);
      const points = near.items.filter((i: any) => i.kind === 'point');
      assert.ok(points.some((i: any) => i.id === p.id && i.selected), `${p.id} is on show, chosen`);
      for (const i of points) assert.ok(i.w * unit >= 44 && i.h * unit >= 44, `${i.id} is ${(i.w * unit).toFixed(1)} px`);
      assert.ok(points.every((i: any) => i.select === undefined), 'another tap only corrects the point');
      assert.ok(near.items.some((i: any) => i.id === 'map' && i.select), 'the small board goes back');
    }
  });

test('the closer look ends with the move, and a mouse, a small board and a spectator never get one', async () => {
  const before = await table('full');
  const look = model({ frame: before, pending: null }, true, null, PHONE).items.find((i: any) => i.id === 'point:3,3').select;
  const after = model({ frame: await table('full', [place(3, 3)]), pending: null }, true, look, PHONE);
  assert.equal(after.items.filter((i: any) => i.kind === 'point').length, 361);
  for (const scene of [model({ frame: before, pending: null }, true, null, null), model({ frame: await table('small'), pending: null }, true, null, PHONE), model({ frame: await table('full', [], null), pending: null }, true, null, PHONE)])
    assert.ok(scene.items.every((i: any) => i.select === undefined));
});

test('a point says what it takes, and lights the group it joins', async () => {
  // White on E5 with one liberty left at E4.
  const frame = await table('small', [place(3, 4), place(4, 4), place(5, 4), place(0, 0), place(4, 3), place(0, 1)]);
  const p = model({ frame, pending: null }).items.find((i: any) => i.id === 'point:4,5');
  assert.equal(p.label, 'E4, empty, takes 1');
  assert.deepEqual(p.preview, { light: ['point:4,5', 'point:4,4'], value: '+1' });
});

test('taken stones go to the player who took them', async () => {
  const moves = [place(3, 4), place(4, 4), place(5, 4), place(0, 0), place(4, 3), place(0, 1), place(4, 5)];
  const frame = await table('small', moves);
  const log = [{ seq: 7, seat: 's0', events: [{ type: 'placed', seat: 's0', x: 4, y: 5, at: 'E4', taken: 1 }] }];
  const scene = model({ frame: { ...frame, log }, pending: null });
  assert.equal(scene.gone['stone:4,4'], 'seat:0');
  assert.ok(!scene.items.some((i: any) => i.id === 'stone:4,4'));
});

test('the count: a tap marks a whole group, and the scores follow', async () => {
  const moves = [place(4, 4), place(0, 0), place(4, 3), place(1, 0), { kind: 'pass' }, { kind: 'pass' }];
  const start = model({ frame: await table('small', moves), pending: null });
  const stone = start.items.find((i: any) => i.id === 'point:1,0');
  assert.deepEqual(stone.move, { kind: 'mark', x: 0, y: 0 }, 'either stone marks the group');
  assert.ok(stone.moveIndex !== undefined);
  assert.equal(start.items.find((i: any) => i.id === 'point:5,5').move, undefined);
  assert.deepEqual(start.items.filter((i: any) => i.kind === 'tag').map((i: any) => i.label), ['Agree', 'Play on']);
  const marked = model({ frame: await table('small', [...moves, { kind: 'mark', x: 0, y: 0 }]), pending: null });
  assert.ok(marked.items.filter((i: any) => ['stone:0,0', 'stone:1,0'].includes(i.id)).every((i: any) => i.dead && i.owner === 1));
  assert.match(marked.items.find((i: any) => i.id === 'seat:0').label, /81 points/);
  const agree = (scene: any) => scene.items.find((i: any) => i.id === 'tag:agree').move;
  assert.deepEqual([agree(start), agree(marked)], [{ kind: 'agree', marks: 0 }, { kind: 'agree', marks: 1 }], 'Agree names the marks on this screen');
  assert.match(marked.items.find((i: any) => i.id === 'point:1,0').label, /marked dead, mark as alive/);
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
test('the stones are told apart, and the lines from the board, in every theme', () => {
  const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const [name, c] of Object.entries(COLOURS) as [string, any][]) {
    assert.ok(contrast(c.stone[0], c.stone[1]) >= 7, `${name}: the two stones`);
    assert.ok(contrast(c.line, c.board) >= 4.5, `${name}: lines on the board`);
  }
});

test('No empty point is ever shared by touching it, on either turn', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 2, seed: 'touch-1', model, touch, secret: (i) => i.id.startsWith('point:') && !(i as any).stone, moves: 40 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['seat', 'stone']);
});

test('the story gives the score and the largest captures, all from the log', async () => {
  const { frame } = await finished(game, 2, 'story-1');
  const told = (await story(frame)) as GameStory;
  const scores = frame.outcome!.scores!;
  const [hi, lo] = Object.values(scores).sort((a, b) => b - a);
  const half = (v: number) => (Number.isInteger(v) ? `${v}` : `${Math.floor(v) || ''}½`);
  assert.ok(told.how.startsWith(`By ${half(hi - lo)}, ${half(hi)} to ${half(lo)}`), told.how);
  const captures = frame.log.flatMap((e) => e.events.map((ev) => ({ seq: e.seq, ...ev }) as any)).filter((e) => e.taken > 0);
  assert.ok(captures.length > 0, 'the seed has captures');
  assert.equal(told.turns.length, Math.min(3, captures.length));
  for (const t of told.turns) assert.ok(captures.some((c) => c.seq === t.seq && t.text.includes(`took ${c.taken} stone`) && t.text.endsWith(c.at)), t.text);
});

test('the move log is in plain words', () => {
  const say = (e: object) => describeEvent(e as any, { s1: 'Alex' });
  assert.equal(say({ type: 'placed', seat: 's0', x: 3, y: 3, at: 'D16', taken: 0 }), 'placed at D16');
  assert.equal(say({ type: 'placed', seat: 's0', x: 3, y: 3, at: 'D16', taken: 1 }), 'placed at D16 and took 1 stone');
  assert.equal(say({ type: 'marked', at: 'C3', stones: 4, dead: true }), 'marked 4 stones at C3 dead');
  assert.equal(say({ type: 'won', seat: 's1', by: 3.5 }), 'Alex won by 3.5');
  assert.equal(say({ type: 'turn-timeout' }), null);
});
