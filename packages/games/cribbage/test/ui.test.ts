// The Cribbage table: counting out, its words, what others may see touched, and the story of a finished match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, botMove, frameFor, hostOf, startMatch, type Frame, type Game, type GameEvent, type GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type View } from '../src/index.ts';

const [{ model }, { touch }, { describeEvent, sayEvent }, { story }, { after }, { pegboard }] = await Promise.all(['model', 'touch', 'events', 'story', 'counting', 'board'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const table = (n: number) => ['s0', 's1', 's2', 's3'].slice(0, n);
const names = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };
const host = hostOf(game as unknown as Game);
const viewOf = (f: Frame) => f.view as unknown as View;

/** Every frame `s0` sees in a match of bots, until `stop` says so. */
async function frames(n: number, seed: string, stop: (v: View) => boolean, muggins = false): Promise<Frame[]> {
  let rec = await startMatch(host, { version: 'test', seats: table(n), bots: table(n).slice(1), seed, options: { target: 121, muggins } });
  const all = [await frameFor(host, rec, 's0')];
  while (!stop(viewOf(all.at(-1)!)) && !all.at(-1)!.outcome) {
    const seat = (await host.status(rec.state)).activeSeats[0];
    const res = await act(host, rec, seat, { kind: 'move', move: await botMove(host, rec, seat) });
    assert.ok(res.ok);
    rec = res.rec;
    all.push(await frameFor(host, rec, 's0'));
  }
  return all;
}
const draw = (frame: Frame, narrow: boolean, extra: unknown = null, local: string | null = null) => model({ t: 'frame', frame, pending: null }, narrow, local, extra);

// With muggins, so that claims and answers are pressed on too.
const muggins = { ...game, setup: (o: Parameters<typeof game.setup>[0]) => game.setup({ ...o, options: { target: 121, muggins: true } }) };

for (const n of [2, 3, 4])
  test(`with ${n} players, no card in a hand, throw, claim or answer is ever shared by touching it`, async () => {
    const secret = (i: { id: string }) => /^(hand|number|tab):|^deck$/.test(i.id);
    const { told, looked, shared, unread } = await touched({ game: muggins, players: n, seed: 'touch-1', model, touch, secret, moves: 45 });
    assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
    assert.ok(looked > 300, `only ${looked} things pressed`);
    assert.ok(shared.has('pile') && shared.has('seat') && shared.has('board'), [...shared].join());
    assert.ok(![...shared].some((s) => ['hand', 'number', 'shown', 'tab'].includes(s)), [...shared].join());
  });

test('hands are counted out one score at a time, and the pegs follow', async () => {
  for (const [n, seed] of [[2, 'count-1'], [3, 'count-2'], [4, 'count-3']] as const) {
    const all = await frames(n, seed, (v) => v.phase === 'show');
    const [before, frame] = [viewOf(all.at(-2)!), all.at(-1)!];
    const v = viewOf(frame);
    assert.equal(v.phase, 'show');
    const shown = (at: unknown) => Object.fromEntries(Object.entries(draw(frame, false, at).shown).map(([s, x]: any) => [s, x.score]));
    // Before the first hand only the last cards in play have been pegged.
    const start = shown({ dealNo: 0, index: 0, steps: 0 });
    const running = { ...start };
    let at: any = { dealNo: 0, index: 0, steps: 0 };
    let [seen, hand] = [0, -1];
    while (at) {
      const c = v.counts[at.index];
      if (at.index !== hand) hand = at.index;
      else running[v.sides[c.seat]] += c.steps[at.steps - 1].points;
      assert.deepEqual(shown(at), running, `${n} players, hand ${at.index + 1}, score ${at.steps}`);
      const lit = draw(frame, false, at).items.filter((i: any) => i.kind === 'card' && i.won).map((i: any) => i.card);
      assert.deepEqual(lit.sort(), at.steps ? [...c.steps[at.steps - 1].cards].sort() : []);
      at = after(at, v.counts);
      seen++;
    }
    assert.equal(seen, v.counts.reduce((t, c) => t + c.steps.length + 1, 0));
    assert.deepEqual(running, v.scores);
    for (const s of Object.keys(start)) assert.ok(start[s] >= before.scores[s], 'the last cards count first');
  }
});

test('every number, tab and the deck is a target of at least 44 px on a 390 px phone, and nothing hangs over the edge', async () => {
  for (const n of [2, 3, 4])
    for (const muggins of [false, true])
      for (const frame of await frames(n, `phone-${n}`, (v) => v.dealNo > 0, muggins)) {
        const scene = draw(frame, true);
        const px = 390 / scene.width;
        for (const i of scene.items) {
          assert.ok(i.x >= -1 && i.x + i.w <= scene.width + 1 && i.y >= -1 && i.y + i.h <= scene.height + 1, `${i.id} at ${i.x},${i.y}`);
          if (i.kind !== 'card' && (i.moveIndex !== undefined || i.select !== undefined)) assert.ok(i.w * px >= 44 && i.h * px >= 44, `${i.id} is ${(i.w * px).toFixed(1)} px wide, ${(i.h * px).toFixed(1)} px tall`);
        }
        const ids = [...scene.items, ...scene.labels].map((x: any) => x.id);
        assert.equal(new Set(scene.items.map((i: any) => i.piece ?? i.id)).size, scene.items.length, 'a piece is on the table once');
        assert.equal(new Set(scene.labels.map((l: any) => l.id)).size, scene.labels.length, ids.join());
        // Every legal move can be made by pressing something.
        if (frame.legalMoves.length && viewOf(frame).phase !== 'discard') assert.equal(scene.items.filter((i: any) => i.moveIndex !== undefined).length, frame.legalMoves.length);
      }
});

test('no two holes of the pegboard touch, and the last hole is the target', () => {
  for (const [sides, target] of [[2, 121], [3, 121], [2, 61], [3, 61]]) {
    const b = pegboard({ x: 4, y: 2, w: 412, h: 54 }, sides, target);
    const holes = Array.from({ length: sides }, (_, s) => Array.from({ length: target + 1 }, (_, n) => b.hole(s, n))).flat();
    for (const [i, [x, y]] of holes.entries()) {
      assert.ok(x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h, `hole ${i} is on the board`);
      for (const [u, w] of holes.slice(i + 1)) assert.ok(Math.hypot(x - u, y - w) > b.step * 0.9);
    }
  }
});

test('the move log is in plain words, and said aloud without signs', () => {
  const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
  const steps = [{ kind: 'fifteen', cards: ['7C', '8D'], points: 2 }, { kind: 'run', cards: ['6S', '7C', '8D'], points: 3 }];
  assert.deepEqual(say({ type: 'cribbage.discarded', seat: 's1' }), ['chose cards for the crib', 'chose cards for the crib']);
  assert.deepEqual(say({ type: 'cribbage.cut', card: '4D', seat: 's1', points: 0 }), ['The starter is Four of diamonds (4♦)', 'The starter is Four of diamonds']);
  assert.deepEqual(say({ type: 'cribbage.cut', card: 'JD', seat: 's1', points: 2 })[1], 'The starter is Jack of diamonds: Maya plus 2 for his heels');
  assert.deepEqual(say({ type: 'cribbage.play', seat: 's1', card: '8D', count: 21 }), ['played Eight of diamonds (8♦) for 21', 'played Eight of diamonds for 21']);
  assert.deepEqual(say({ type: 'cribbage.scored', seat: 's1', as: 'play', points: 5, steps, score: 9 }), ['Maya +5, fifteen and run of 3', 'Maya plus 5, fifteen and run of 3']);
  assert.deepEqual(say({ type: 'cribbage.scored', seat: 's1', as: 'hand', points: 5, steps, score: 9 }), [null, null]);
  assert.deepEqual(say({ type: 'cribbage.counted', seat: 's0', crib: false, points: 5, steps, cards: [] }), ['Counted your hand: 5 (fifteen 2, run of 3 3)', 'You, hand: 5 points']);
  assert.deepEqual(say({ type: 'cribbage.counted', seat: 's1', crib: true, points: 0, steps: [], claimed: 4 }), ['Counted Maya’s crib: 0, claimed as 4', 'Maya, crib: 0 points']);
  assert.deepEqual(say({ type: 'turn-timeout' }), [null, null]);
});

test('the story gives the margin and names scores that were pegged', async () => {
  for (const n of [2, 3, 4]) {
    const { frame } = await finished(game, n, `story-${n}`);
    const told = (await story(frame)) as GameStory;
    const totals = Object.values(viewOf(frame).scores).sort((a, b) => b - a);
    assert.equal(told.how, `By ${121 - totals[1]}, 121 to ${totals[1]}`);
    assert.deepEqual(Object.keys(told.best).sort(), table(n));
    for (const t of told.turns) assert.ok(frame.log.find((e) => e.seq === t.seq)!.events.some((e) => e.type === 'cribbage.scored' && t.text.startsWith(`{${e.seat}}`)), t.text);
  }
});
