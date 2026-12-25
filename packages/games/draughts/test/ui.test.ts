// The Draughts table on both boards: where everything lies, what a square says, a chain made stop by stop, a rival's chain shown jump by
// jump, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameStory } from '@boardgamecommons/core';
import { createRng } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type State } from '../src/index.ts';

const [{ model, drawIn }, { touch }, { story }, { describeEvent, sayEvent }, { landings }] = await Promise.all(['model', 'touch', 'story', 'events', 'hops'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const rng = createRng('ui');
const seats = ['s0', 's1'];
type Kind = 'english' | 'international';

function table(o: { kind?: Kind; men?: Record<number, string>; toMove?: string; moves?: number[][]; seat?: string | null; more?: Partial<State> } = {}): Frame {
  let s: any = game.setup({ seats, rng, options: { rules: o.kind ?? 'english' } });
  if (o.men) s = { ...s, board: s.board.map((_: unknown, i: number) => (o.men![i + 1] ? `${o.men![i + 1]}${i + 1}` : null)) };
  s = { ...s, toMove: o.toMove ?? 's0', ...o.more };
  const log = (o.moves ?? []).map((path, i) => {
    const seat = s.toMove;
    const res = game.applyMove(s, seat, { path } as any, rng) as any;
    assert.ok(res.ok, res.error);
    s = res.state;
    return { seq: i + 1, seat, events: res.events };
  });
  const seat = o.seat === undefined ? 's0' : o.seat;
  return { view: game.projectView(s, seat), seats, seat, activeSeats: game.activeSeats(s), legalMoves: seat ? game.getLegalMoves(s, seat) : [], log, bots: [], seatNames: { s1: 'Alex' }, outcome: game.outcome(s), seq: log.length } as unknown as Frame;
}
const show = (frame: Frame, local: string | null = null, extra: unknown = 0, narrow = false, pending: any = null) => model({ frame, pending }, narrow, local, extra);
const item = (scene: any, id: string) => scene.items.find((i: any) => i.id === id);
const marks = (scene: any) => scene.items.filter((i: any) => i.kind === 'mark').map((i: any) => i.id.slice(5)).sort();
/** Tapping these squares in turn. */
const tapped = (frame: Frame, ...squares: number[]) => squares.reduce((local: string | null, n) => item(show(frame, local), `square:${n}`).select, null);

for (const kind of ['english', 'international'] as const)
  for (const narrow of [false, true])
    test(`the ${kind} board fits ${narrow ? 'a phone' : 'a wide table'}, clear of the players and the men taken`, () => {
      const [n, men] = kind === 'english' ? [8, 12] : [10, 20];
      const every = Object.fromEntries(Array.from({ length: men }, (_, i) => [i + 1, 'b']));
      // All but one of White's men are off the board, which fills Black's tray.
      const frame = table({ kind, men: { ...every, [(n * n) / 2]: 'w' }, more: { taken: Array.from({ length: men - 1 }, (_, i) => `w${i + 20}`) } });
      const scene = show(frame, null, 0, narrow);
      for (const i of scene.items) assert.ok(i.x >= 0 && i.y >= 0 && i.x + i.w <= scene.width + 0.01 && i.y + i.h <= scene.height + 0.01, `${i.id} is on the table`);
      const squares = scene.items.filter((i: any) => i.kind === 'square');
      assert.equal(squares.length, (n * n) / 2);
      // A finger aims with the lens, so a square may be smaller than one. It still has to be seen.
      if (narrow) assert.ok(squares.every((i: any) => (i.w * 390) / scene.width >= 37), 'at least 37 px at 390');
      const apart = (a: any, b: any) => a.y + a.h <= b.y + 0.01 || a.y >= b.y + b.h - 0.01 || a.x + a.w <= b.x + 0.01 || a.x >= b.x + b.w - 0.01;
      const off = scene.items.filter((i: any) => i.kind === 'seat' || i.gone);
      assert.equal(off.length, 2 + men - 1);
      for (const o of off) for (const i of [...squares, ...off]) assert.ok(i === o || (i.gone && o.gone) || apart(o, i), `${o.id} is clear of ${i.id}`);
      assert.equal(new Set(scene.items.map((i: any) => i.id)).size, scene.items.length, 'every id is its own');
    });

test('each player sees their own men nearest', () => {
  const y = (frame: Frame, square: number) => item(show(frame), `square:${square}`).y;
  const mine = table();
  const theirs = table({ seat: 's1' });
  assert.ok(y(mine, 1) > y(mine, 32) && y(theirs, 1) < y(theirs, 32));
});

test('a square says what it holds and what can be done there', () => {
  const start = show(table());
  assert.equal(item(start, 'square:9').label, '9, black man, can move');
  assert.equal(item(start, 'square:1').label, '1, black man');
  assert.equal(item(start, 'square:14').label, '14, empty');
  assert.equal(start.status, 'Your turn: move a black man.');
  const held = show(table(), tapped(table(), 9));
  assert.equal(held.status, 'Your turn: choose where it goes.');
  assert.equal(item(held, 'square:14').label, '14, empty, move here');
  assert.deepEqual(item(held, 'square:14').move, { path: [9, 14] });
  assert.deepEqual(marks(held), ['go:13', 'go:14', 'held:9']);
  const king = show(table({ men: { 15: 'B', 32: 'W' } }));
  assert.equal(item(king, 'square:15').label, '15, black king, can move');
  assert.match(item(king, 'seat:s0').label, /Black, 1 man left, 1 is a king, took 0$/);
});

// From 10 the man on 1 may go on to 17 or to 19.
const chain = { men: { 1: 'b', 12: 'b', 6: 'w', 14: 'w', 15: 'w', 16: 'w', 32: 'w' } };
test('a man that has to take is ringed, and its chain is made stop by stop', () => {
  const frame = table(chain);
  const all = show(frame);
  assert.deepEqual(marks(all), ['must:1', 'must:12']);
  assert.equal(all.status, 'Your turn: you have to take.');
  const up = show(frame, tapped(frame, 1));
  assert.equal(item(up, 'square:10').label, '10, empty, take 2');
  assert.deepEqual(item(up, 'square:19').preview, { light: ['square:6', 'square:15', 'square:19'], value: '×2' });
  assert.equal(item(up, 'square:10').move, undefined, 'stopping there is not a move');
  const on = show(frame, tapped(frame, 1, 10));
  assert.deepEqual([on.status, item(on, 'man:b1').x], ['Your turn: keep jumping.', item(on, 'square:10').x]);
  assert.ok(marks(on).includes('take:6'), 'what it has jumped is marked, and stays on the board until the move is made');
  assert.ok(item(on, 'man:w6'));
  const whole = show(frame, tapped(frame, 1, 10), 0, false, { path: [1, 10, 19] });
  assert.deepEqual([whole.status, whole.confirmLabel], ['Your turn: confirm the move.', 'Take 2']);
});

test('the international game says how many have to be taken', () =>
  assert.equal(show(table({ kind: 'international', men: { 40: 'w', 34: 'b', 23: 'b', 1: 'b' } })).status, 'Your turn: you have to take 2.'));

test('a rival’s chain is shown jump by jump, and each man leaves as it is jumped', () => {
  const frame = table({ ...chain, toMove: 's0', seat: 's1', moves: [[1, 10, 19]] });
  assert.equal(landings(frame), 2);
  assert.equal(landings({ ...frame, seat: 's0' }), 0, 'your own was made by hand');
  const [first, done] = [show(frame, null, 1), show(frame)];
  assert.equal(item(first, 'man:b1').x, item(first, 'square:10').x);
  assert.deepEqual([item(first, 'man:w6').gone, item(first, 'man:w15').gone], [true, false]);
  assert.equal(item(done, 'man:b1').x, item(done, 'square:19').x);
  assert.deepEqual([item(done, 'man:w6').gone, item(done, 'man:w15').gone], [true, true]);
});

test('a king that can jump all the way round is put down on its own square, and goes round by any stop', () => {
  const frame = table({ men: { 6: 'B', 12: 'b', 9: 'w', 10: 'w', 16: 'w', 17: 'w', 18: 'w', 32: 'w' } });
  const up = show(frame, tapped(frame, 6));
  assert.ok(!item(up, 'man:b6').onto.includes('square:6'));
  assert.deepEqual([item(up, 'square:6').dropTarget, item(up, 'square:6').move, item(up, 'square:6').selected], [false, undefined, true]);
  assert.equal(show(frame, tapped(frame, 6, 6)).status, 'Your turn: you have to take.');
  assert.deepEqual(item(up, 'square:15').move, { path: [6, 15, 22, 13, 6] });
  assert.equal(item(up, 'square:15').label, '15, empty, take 4');
  assert.equal(show(frame, tapped(frame, 6), 0, false, { path: [6, 15, 22, 13, 6] }).confirmLabel, 'Take 4');
});

test('a man is crowned where its chain ends, not on the way', () => {
  const frame = table({ men: { 15: 'b', 1: 'b', 16: 'w', 18: 'w', 25: 'w' }, seat: 's1', moves: [[15, 22, 29]] });
  const [first, done] = [show(frame, null, 1), show(frame)];
  assert.deepEqual([item(first, 'man:b15').crowned, item(done, 'man:b15').crowned], [false, true]);
  assert.match(item(first, 'seat:s1').label, /2 men left/);
  assert.match(item(first, 'seat:s0').label, /2 men left, took 1$/);
  assert.equal(first.labels.find((l: any) => l.id === 'count:1').text, '2');
});

test('the table says when a draw is near, and why it came', () => {
  assert.equal(show(table()).badge, undefined);
  const men = { 1: 'B', 32: 'W' };
  assert.equal(show(table({ men, more: { quiet: 60 } })).badge, 'Draw in 20 turns');
  assert.equal(show(table({ men, more: { seen: 2 } })).badge, 'Position seen twice');
  assert.equal(show(table({ men, more: { seen: 2, quiet: 78 } })).badge, 'Draw in 2 turns');
  assert.equal(show(table({ men })).status, 'Your turn: move a black king.');
  assert.equal(drawIn({ rules: 'international', quiet: 10, few: { limit: 10, turns: 7 } }), 3);
  assert.equal(show(table({ men, more: { quiet: 79 }, moves: [[1, 6]] })).status, 'Game over: a draw.');
});

for (const kind of ['english', 'international'] as const)
  test(`no empty square is ever shared by touching it, by the ${kind} rules`, async () => {
    const { told, looked, shared } = await touched({ game: only(kind), players: 2, seed: `touch-${kind}`, model: (m, narrow, local) => model(m, narrow, local, 0), touch, secret: (i) => i.kind === 'square' && !i.man, moves: 30 });
    assert.deepEqual(told.slice(0, 5), []);
    assert.ok(looked > 1000, `only ${looked} things pressed`);
    assert.ok([...shared].every((k) => ['square', 'man', 'seat'].includes(k)), [...shared].join());
  });
/** The game with its rules already chosen. */
function only(kind: Kind) {
  return { ...(game as any), options: undefined, setup: (o: object) => (game as any).setup({ ...o, options: { rules: kind } }) };
}

test('the story says how it was won, and the moves that took the most', async () => {
  for (const kind of ['english', 'international'] as const) {
    const { frame } = await finished(game, 2, `story-${kind}`, { rules: kind });
    const told = (await story(frame)) as GameStory;
    assert.match(told.how!, /^By |came up three times$|only kings moving$|held out$/);
    assert.ok(told.turns.length > 0);
    for (const t of told.turns) assert.match(t.text, /^\{s[01]\} (took \d+ m[ae]n|crowned a king on)/);
  }
});

test('the move log is in the numbers players use', () => {
  const say = (e: object) => describeEvent(e as any, { s1: 'Alex' });
  const moved = { type: 'moved', seat: 's1', path: [9, 14], taken: [], crowned: false };
  assert.equal(say(moved), 'moved 9–14');
  assert.equal(say({ ...moved, path: [22, 15, 6], taken: [18, 10], crowned: true }), 'took 2, 22×15×6, and crowned a king');
  assert.equal(sayEvent({ ...moved, path: [22, 15, 6], taken: [18, 10] } as any, {}), 'took 2, from 22 to 15, then 6');
  assert.equal(say({ type: 'won', why: 'blocked' }), 'left the other player no move');
  assert.equal(say({ type: 'drawn', why: 'repeat' }), 'The same position came up three times, so it is a draw');
  assert.equal(say({ type: 'turn-timeout' }), null);
});
