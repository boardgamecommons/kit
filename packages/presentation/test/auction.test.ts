// The card table with an auction, a kitty, a doubled pack and a hand laid face up: nothing hidden shows, and everything fits a finger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, admit, botMove, createRng, frameFor, hostOf, startMatch, type Frame, type Game, type MatchRecord } from '@boardgamecommons/core';
import { loadUi } from '../../games/hex/test/load-model.ts';
import type { Item, Scene } from '../src/scene.ts';
import game, { type State } from './auction-game/src/index.ts';
import { touched } from './touched.ts';

const ui = (f: string) => loadUi(new URL(`auction-game/ui/${f}.ts`, import.meta.url).pathname);
const [{ model }, { touch }] = await Promise.all([ui('model'), ui('touch')]);
const host = hostOf(game as unknown as Game);
const seatsFor = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const sceneOf = (frame: Frame, narrow: boolean, pending: unknown = null): Scene => model({ t: 'frame', frame, pending }, narrow, null);

/** Every position of a match between bots. */
async function* match(players: number, seed: string): AsyncGenerator<MatchRecord> {
  const seats = seatsFor(players);
  let rec = await startMatch(host, { version: 'test', seats, bots: seats, seed });
  for (;;) {
    yield rec;
    const { activeSeats, outcome } = await host.status(rec.state);
    if (outcome) return;
    const res = await act(host, rec, activeSeats[0], { kind: 'move', move: await botMove(host, rec, activeSeats[0]) });
    assert.ok(res.ok);
    rec = res.rec;
  }
}

test('no hidden card reaches anyone, with two of each card in the pack and a kitty', async () => {
  for (const n of [3, 4]) assert.deepEqual((await admit(host, seatsFor(n), { matches: 12, moves: 200 })).problems, []);
});

test('a view stays the same whichever hidden cards are where', async () => {
  let moved = 0;
  for (const players of [3, 4])
    for (const seed of ['swap-1', 'swap-2', 'swap-3'])
      for await (const rec of match(players, seed)) {
        const state = rec.state as unknown as State;
        for (const viewer of [...state.seats, null]) {
          const view = game.projectView(state, viewer);
          // What this viewer can't see: the other hands but dummy's, and the kitty unless it is theirs.
          const places = [...state.seats.filter((s) => s !== viewer && s !== view.dummy).map((s) => `hand:${s}`), ...(state.declarer === viewer && viewer ? [] : ['kitty'])];
          const pool = createRng(`${seed}:${rec.seq}:${viewer}`).shuffle(places.flatMap((p) => state.zones[p]));
          const swapped = structuredClone(state);
          for (const p of places) swapped.zones[p] = pool.splice(0, state.zones[p].length);
          if (JSON.stringify(swapped) !== JSON.stringify(state)) moved++;
          assert.deepEqual(game.projectView(swapped, viewer), view, `${seed} seq ${rec.seq} ${viewer}`);
        }
      }
  assert.ok(moved > 500, `only ${moved} swaps`);
});

test('touching a bid, a card in hand or a card laid away is never shared', async () => {
  for (const players of [3, 4]) {
    const { told, looked, shared, unread } = await touched({ game, players, seed: 'auction-touch', model, touch, secret: (i) => /^(hand|laid|call):/.test(i.id) });
    assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
    assert.ok(looked > 1000, `only ${looked} things pressed`);
    assert.ok(shared.has('kitty') && shared.has('trick') && !shared.has('call'), [...shared].join());
  }
});

const pressable = (s: Scene) => s.items.filter((i) => i.moveIndex !== undefined);
const over = (a: Item, b: Item) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;

test('all 38 calls are on the table at once, clear of everything else, and large enough for a finger', async () => {
  const seats = seatsFor(4);
  let rec = await startMatch(host, { version: 'test', seats, bots: [], seed: 'bids' });
  const said = new Set<string>();
  const look = async (seat: string) => {
    const frame = await frameFor(host, rec, seat);
    // The stage is as wide as a phone held upright, and about 580 px wide on one held sideways.
    for (const [narrow, stage] of [[true, 390], [false, 580]] as const) {
      const scene = sceneOf(frame, narrow);
      const calls = scene.items.filter((i) => i.kind === 'call');
      assert.equal(calls.length, 37, '35 bids, pass, and double or redouble');
      for (const i of calls) {
        assert.ok(Math.min(i.w, i.h) * (stage / scene.width) >= 43.9, `${i.id} is ${i.w} by ${i.h}`);
        for (const j of scene.items) if (i !== j && j.label) assert.ok(!over(i, j), `${i.id} lies over ${j.id}, ${narrow ? 'narrow' : 'wide'}`);
        assert.ok(i.x >= 0 && i.y >= 0 && i.x + i.w <= scene.width && i.y + i.h <= scene.height);
        if (i.moveIndex !== undefined) said.add(i.id);
      }
      const ids = scene.labels!.map((l) => l.id);
      assert.equal(new Set(ids).size, ids.length, 'no two labels share an id');
    }
    return sceneOf(frame, true);
  };
  const say = async (seat: string, call: string) => {
    const res = await act(host, rec, seat, { kind: 'move', move: { kind: 'call', call } });
    assert.ok(res.ok);
    rec = res.rec;
  };
  assert.equal(pressable(await look('s0')).filter((i) => i.kind === 'call').length, 36, 'every bid and pass');
  await say('s0', '1-H');
  await look('s1');
  await say('s1', 'double');
  const scene = await look('s2');
  assert.equal(said.size, 38);
  const label = (call: string) => scene.items.find((i) => i.id === `call:${call}`)!.label;
  assert.match(label('1-H'), /^1 hearts, bid by .+, stands$/);
  assert.equal(scene.labels!.find((l) => l.id === 'by:1-H')!.text, '●');
  assert.equal(scene.items.find((i) => i.id === 'call:1-D')!.moveIndex, undefined);
  const watching = sceneOf(await frameFor(host, rec, null), true);
  assert.ok(watching.items.filter((i) => i.kind === 'call').every((i) => i.move === undefined && !i.draggable), 'a spectator may read the bids and make none');
});

test('a table for three keeps everyone, the trick and the bids apart', async () => {
  for await (const rec of match(3, 'three'))
    for (const seat of [...seatsFor(3), null])
      for (const narrow of [true, false]) {
        const { items, width, height } = sceneOf(await frameFor(host, rec, seat), narrow);
        const lying = items.filter((i) => i.label && /^(seat|trick|call|kitty|bid|laid)/.test(i.id));
        assert.equal(items.filter((i) => i.kind === 'seat').length, 3);
        for (const [n, a] of lying.entries()) {
          assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height, a.id);
          for (const b of lying.slice(n + 1)) if (!(a.id.startsWith('trick') && b.id.startsWith('trick'))) assert.ok(!over(a, b), `${a.id} lies over ${b.id}, ${narrow ? 'narrow' : 'wide'}`);
        }
      }
});

test('each card is one piece, the card played is the one that travels, and only one of two is lifted', async () => {
  let twins = 0;
  let open = 0;
  for (const players of [3, 4])
    for (const seed of ['pieces-1', 'pieces-2', 'pieces-3']) {
      let before: Scene | null = null;
      for await (const rec of match(players, seed)) {
        const narrow = rec.seq % 2 === 0;
        const frame = await frameFor(host, rec, 's0');
        const scene = sceneOf(frame, narrow);
        const pieces = scene.items.map((i) => i.piece ?? i.id);
        assert.equal(new Set(pieces).size, pieces.length, `${seed} seq ${rec.seq}: a piece is there twice`);
        const mine = scene.items.find((i) => i.id === 'trick:s0');
        const last = rec.log.at(-1)?.events.find((e) => e.type === 'played');
        if (mine && last?.seat === 's0') {
          const was: Item | undefined = before!.items.find((i) => i.piece === mine.piece);
          assert.ok(was, 'it was in the hand');
          assert.ok(!scene.items.some((i) => i.id.startsWith('hand:') && i.piece === mine.piece));
        }
        for (const move of frame.legalMoves as { kind: string; card?: string }[]) {
          if (!move.card) continue;
          assert.equal(sceneOf(frame, narrow, move).items.filter((i) => i.selected).length, 1);
          if (scene.items.filter((i) => i.moveIndex !== undefined && (i as { card?: string }).card === move.card).length === 2) twins++;
        }
        if (scene.items.some((i) => i.id.startsWith('open:'))) open++;
        before = scene;
      }
    }
  assert.ok(twins > 5 && open > 5, `${twins} pairs, ${open} open hands`);
});

test('the open hand is laid out clear of the trick and the players, and can be played from with a finger', async () => {
  let looked = 0;
  for (const seed of ['open-1', 'open-2', 'open-3'])
    for await (const rec of match(4, seed))
      for (const seat of [...seatsFor(4), null])
        for (const [narrow, stage] of [[true, 390], [false, 580]] as const) {
          const scene = sceneOf(await frameFor(host, rec, seat), narrow);
          const cards = scene.items.filter((i) => i.id.startsWith('open:'));
          if (!cards.length) continue;
          looked++;
          const rest = scene.items.filter((i) => /^(trick|seat|hand|bid|taken)/.test(i.id) && i.label && !(i.kind === 'seat' && cards.some((c) => over(c, i))));
          assert.equal(scene.items.filter((i) => i.kind === 'seat' && cards.some((c) => over(c, i))).length, 1, 'only its owner’s own place');
          for (const c of cards) for (const r of rest) assert.ok(!over(c, r), `${c.id} lies over ${r.id}, ${narrow ? 'narrow' : 'wide'}, seat ${seat}`);
          // What shows of a card is at least a finger wide and high.
          for (const c of cards)
            for (const d of cards) {
              if (c === d) continue;
              const gap = c.y === d.y ? Math.abs(c.x - d.x) : Math.abs(c.y - d.y);
              assert.ok(gap * (stage / scene.width) >= 43.9, `${c.id} and ${d.id} are ${gap} apart`);
            }
        }
  assert.ok(looked > 100, `${looked}`);
});
