// The Oh Hell table: what others may see touched, that no swapped card shows, the bids, and what is shown between hands and at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, botMove, createRng, frameFor, hostOf, startMatch, type Frame, type Game, type MatchRecord } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type State } from '../src/index.ts';

const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const host = hostOf(game as unknown as Game);
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const start = (n: number, seed: string, options?: Record<string, string>) => startMatch(host, { version: 'test', seats: seatsOf(n), bots: [], seed, options });
const HOLDS = [null, 'trick', 'hand'];

for (const players of [4, 7])
  test(`no card in a hand, and no bid still to make, is ever shared by touching it, for ${players}`, async () => {
    const { told, looked, shared } = await touched({ game, players, seed: 'touch-1', model, touch, secret: (i) => /^(hand|bid):/.test(i.id), moves: players === 7 ? 24 : 40 });
    assert.deepEqual(told.slice(0, 5), []);
    assert.ok(looked > 500, `only ${looked} things pressed`);
    assert.ok(shared.has('seat') && shared.has('turned') && shared.has('said'));
  });

/** The same table with every card `viewer` can't see dealt out again, the other hands and the stock, but for a card `kept` where it is. */
function swapped(st: State, viewer: string | null, seed: string, kept?: string): State {
  const hidden = [...st.seats.filter((s) => s !== viewer).map((s) => `hand:${s}`), 'stock'];
  let pool = createRng(seed).shuffle(hidden.flatMap((z) => st.zones[z]).filter((c) => c !== kept));
  const next: State = { ...st, zones: { ...st.zones } };
  for (const z of hidden) {
    const stays = st.zones[z].filter((c) => c === kept);
    const dealt = pool.slice(0, st.zones[z].length - stays.length);
    pool = pool.slice(dealt.length);
    next.zones[z] = [...stays, ...dealt];
  }
  return next;
}

test('swapping every card a player can’t see changes nothing they are sent, nothing they may do and nothing on their table', async () => {
  let swaps = 0;
  for (const n of [3, 7]) {
    let rec: MatchRecord = await start(n, `swap-${n}`, { order: 'up', most: 'five' });
    for (let step = 0; step < 6 * n; step++) {
      const [turn] = game.activeSeats(rec.state as unknown as State);
      for (const viewer of [...rec.seats, null]) {
        const st = rec.state as unknown as State;
        const other = swapped(st, viewer, `${n}:${step}`);
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) swaps++;
        const [a, z] = await Promise.all([rec.state, other as never].map((state) => frameFor(host, { ...rec, state }, viewer)));
        assert.deepEqual(z, a, `${n} players, move ${step}: the frame of ${viewer}`);
        for (const narrow of [false, true]) for (const hold of HOLDS) assert.deepEqual(model({ t: 'frame', frame: z, pending: null }, narrow, null, hold), model({ t: 'frame', frame: a, pending: null }, narrow, null, hold));
      }
      const res = await act(host, rec, turn, { kind: 'move', move: await botMove(host, rec, turn) });
      assert.ok(res.ok);
      rec = res.rec;
    }
  }
  assert.ok(swaps > 200, `only ${swaps} swaps moved a card`);
});

const DECK = ['C', 'D', 'S', 'H'].flatMap((suit) => ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'].map((rank) => rank + suit));

test('what a move says, and why one is refused, never depends on a card the listener can’t see', async () => {
  let [heard, refused, deals] = [0, 0, 0];
  for (const n of [3, 7]) {
    let rec: MatchRecord = await start(n, `says-${n}`, { order: 'up', most: 'five' });
    while (rec.log.length < 9 * n) {
      const st = rec.state as unknown as State;
      const [turn] = game.activeSeats(st);
      const move = (await botMove(host, rec, turn)) as { kind: string; card?: string };
      const res = await act(host, rec, turn, { kind: 'move', move });
      assert.ok(res.ok);
      const { events } = res.rec.log.at(-1)!;
      for (const viewer of [...rec.seats, null]) {
        const other = swapped(st, viewer, `says:${n}:${rec.log.length}`, move.card);
        // The next deal is shuffled from a whole pack, so with the same shuffle it too comes out the same.
        const [a, z] = [st, other].map((s) => game.applyMove(s, turn, move as never, createRng('next')));
        // In another hand the card may be one that has to follow suit and can't be played.
        if (a.ok && z.ok) {
          assert.deepEqual(z.events, a.events, `${n} players, move ${rec.log.length}: what ${viewer} hears`);
          heard++;
        }
        if (viewer !== null) for (const tried of [...DECK.map((card) => ({ kind: 'play', card })), ...[0, 1, 5, 9].map((tricks) => ({ kind: 'bid', tricks }))]) {
          const [was, now] = [st, other].map((s) => {
            const tryIt = game.applyMove(s, viewer, tried as never, createRng('try'));
            return tryIt.ok ? 'played' : tryIt.error;
          });
          if (was !== 'played') refused++;
          assert.equal(now, was, `${n} players, move ${rec.log.length}: ${viewer} tries ${JSON.stringify(tried)}`);
        }
      }
      rec = res.rec;
      // A deal is told in facts everyone can see on the table, and nothing beside them.
      const dealt = events?.find((e: any) => e.type === 'oh-hell.deal');
      if (dealt) {
        const v = (await frameFor(host, rec, null)).view as any;
        assert.deepEqual(dealt, { type: 'oh-hell.deal', hand: v.handNo + 1, dealer: v.dealer, size: v.size, turned: v.turned });
        deals++;
      }
    }
  }
  assert.ok(heard > 200 && refused > 10_000 && deals >= 4, `${heard} moves heard, ${refused} refused, ${deals} deals`);
});

test('every bid is a target of at least 44 px on a phone held either way, for every number of players and size of hand', async () => {
  for (const n of [3, 4, 5, 6, 7])
    for (const most of ['five', 'seven', 'ten']) {
      const rec = await start(n, 'bids', { most });
      const frame = await frameFor(host, rec, 's0');
      for (const [narrow, px] of [[true, 390 / 420], [false, 340 / 700]] as const) {
        const scene = model({ t: 'frame', frame, pending: null }, narrow, null, null);
        const bids = scene.items.filter((i: any) => i.kind === 'bid');
        assert.equal(bids.length, (frame.view as any).size + 1);
        for (const i of bids) assert.ok(i.moveIndex !== undefined && i.w * px >= 44 && i.h * px >= 44, `${n} players, bid ${i.id}: ${i.w * px} by ${i.h * px}`);
        // No tile lies over another, a player or the card turned up.
        const solid = scene.items.filter((i: any) => ['bid', 'seat', 'said'].includes(i.kind) || i.id === 'turned');
        for (const [k, a] of solid.entries()) for (const c of solid.slice(k + 1)) assert.ok(a.x + a.w <= c.x + 0.01 || c.x + c.w <= a.x + 0.01 || a.y + a.h <= c.y + 0.01 || c.y + c.h <= a.y + 0.01, `${n} players${narrow ? ' on a phone' : ''}: ${a.id} and ${c.id}`);
      }
      const watching = await frameFor(host, rec, null);
      assert.ok(!model({ t: 'frame', frame: watching, pending: null }, true, null, null).items.some((i: any) => i.kind === 'bid'), 'a spectator has nothing to bid');
    }
});

test('the dealer’s barred bid is marked, and a player on track has a brass tile', async () => {
  let rec: MatchRecord = await start(3, 'barred', { most: 'five' });
  for (const [seat, tricks] of [['s0', 2], ['s1', 1]] as const) {
    const res = await act(host, rec, seat, { kind: 'move', move: { kind: 'bid', tricks } });
    assert.ok(res.ok);
    rec = res.rec;
  }
  const scene = model({ t: 'frame', frame: await frameFor(host, rec, 's2'), pending: null }, false, null, null);
  assert.deepEqual(scene.items.filter((i: any) => i.barred).map((i: any) => [i.id, i.moveIndex]), [['bid:2', undefined]]);
  assert.match(scene.status, /any number but 2/);
});

test('after a hand its last trick and who was right are shown, and nothing of the next', async () => {
  let rec: MatchRecord = await start(5, 'between', { order: 'up', most: 'five' });
  for (let i = 0; i < 10; i++) {
    const [seat] = game.activeSeats(rec.state as unknown as State);
    const res = await act(host, rec, seat, { kind: 'move', move: await botMove(host, rec, seat) });
    assert.ok(res.ok);
    rec = res.rec;
  }
  const frame = await frameFor(host, rec, 's0');
  const view = frame.view as any;
  assert.equal(view.handNo, 1);
  const scene = model({ t: 'frame', frame, pending: null }, true, null, 'hand');
  const of = (id: string) => scene.items.filter((i: any) => i.id.startsWith(id));
  assert.equal(of('trick:').length, 5);
  assert.deepEqual([of('hand:').length, of('bid:').length], [0, 0]);
  assert.deepEqual(scene.scored, view.lastHand.points);
  for (const i of of('said:')) assert.equal(i.state === 'exact', view.lastHand.bids[i.id.slice(5)] === view.lastHand.taken[i.id.slice(5)]);
  assert.match(scene.status, /^(Exactly right: \d+ points|You bid \d and took \d)\.$/);
  const next = model({ t: 'frame', frame, pending: null }, true, null, null);
  assert.equal(next.items.filter((i: any) => i.id.startsWith('hand:')).length, 2);
});

test('a score of three figures stays clear of the cards played, for every number of players', async () => {
  for (const n of [3, 4, 5, 6, 7]) {
    const frame = await frameFor(host, await start(n, 'room'), 's0');
    const view = frame.view as any;
    const scored = { ...frame, view: { ...view, phase: 'play', bids: Object.fromEntries(view.seats.map((s: string) => [s, 1])), scores: Object.fromEntries(view.seats.map((s: string) => [s, 188])) } };
    for (const narrow of [false, true]) {
      const scene = model({ t: 'frame', frame: scored, pending: null }, narrow, null, null);
      for (const l of scene.labels.filter((l: any) => l.id.startsWith('score:'))) {
        const wide = l.size * 0.62 * 3;
        const [x, y] = [l.x - (l.align === 'end' ? wide : l.align === 'start' ? 0 : wide / 2), l.y - l.size / 2];
        for (const p of scene.places) {
          // How far a card laid askew reaches past its own box, and the line round its place.
          const lean = (Math.abs(p.tilt) * Math.PI) / 180;
          const [dx, dy] = [(Math.sin(lean) * scene.card.h) / 2 + 3, (Math.sin(lean) * scene.card.w) / 2 + 3];
          assert.ok(x + wide <= p.x - dx || p.x + scene.card.w + dx <= x || y + l.size <= p.y - dy || p.y + scene.card.h + dy <= y, `${n} players${narrow ? ' on a phone' : ''}: ${l.id} and the card at ${p.x}, ${p.y}`);
        }
      }
    }
  }
});

test('the final board shows every score and no cards, for seven', async () => {
  const { frame } = await finished(game, 7, 'over-1');
  for (const narrow of [false, true]) {
    const scene = model({ t: 'frame', frame, pending: null }, narrow, null);
    assert.ok(!scene.items.some((i: any) => i.kind === 'card' || i.kind === 'said'));
    for (const [seat, n] of Object.entries((frame as Frame).outcome!.scores!)) assert.equal(scene.labels.find((l: any) => l.id === `total:${seat}`).text, String(n));
    const ids = scene.labels.map((l: any) => l.id);
    assert.equal(new Set(ids).size, ids.length, 'no two labels share an id');
    assert.match(scene.status, /^Game over: .+ won\.$/);
  }
});
