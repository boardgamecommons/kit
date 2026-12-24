// The Euchre table: what it tells each player, what others may see touched, and how a finished hand is held on show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRng, frameFor, hostOf, startMatch, type Frame, type Game, type MatchRecord } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type State } from '../src/index.ts';

const [{ model, lastTrickWords }, { touch }, { lastOfHand }] = await Promise.all(['model', 'touch', 'hold'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const SEATS = ['s0', 's1', 's2', 's3'];
const host = hostOf(game as unknown as Game);
const start = (seed: string) => startMatch(host, { version: 'test', seats: SEATS, bots: [], seed });
const scene = (frame: unknown, narrow: boolean, extra: unknown = null, pending: unknown = null) => model({ t: 'frame', frame, pending }, narrow, null, extra);

/** The same table to `viewer`, with every card they can't see dealt out again: the other hands, the three left over and what the dealer laid away. */
function redealt(st: State, viewer: string | null, seed: string): State {
  const dealer = SEATS[(st.handNo + 3) % 4];
  // Everyone knows the dealer took the card turned up, and not whether they kept it.
  const hidden = [...SEATS.filter((s) => s !== viewer).map((s) => `hand:${s}`), 'kitty', ...(viewer === dealer ? [] : ['laid'])];
  const fixed = (c: string) => c === st.turned;
  const pool = createRng(seed).shuffle(hidden.flatMap((z) => st.zones[z]).filter((c) => !fixed(c)));
  const zones = { ...st.zones };
  for (const z of hidden) zones[z] = st.zones[z].map((c) => (fixed(c) ? c : pool.pop()!));
  return { ...st, zones };
}

test('swapping every hidden card changes nothing a player is sent, may do or sees, spectators included', async () => {
  let [swapped, held] = [0, 0];
  // Random play almost never passes a hand out, so one game does nothing but pass until it has thrown two in.
  for (const seed of ['hide-1', 'hide-2', 'hide-3', 'passes']) {
    const rng = createRng(seed);
    const rec = await start(seed);
    let st = rec.state as unknown as State;
    for (let n = 0; n < 60 && !game.outcome(st); n++) {
      for (const viewer of [...SEATS, null]) {
        const other = redealt(st, viewer, `${seed}:${n}`);
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) swapped++;
        const [a, b] = await Promise.all([st, other].map((state) => frameFor(host, { ...rec, state } as unknown as MatchRecord, viewer)));
        assert.deepEqual(b, a, `${seed}, move ${n}, ${viewer}: the frame`);
        for (const narrow of [false, true]) assert.deepEqual(scene(b, narrow), scene(a, narrow), `${seed}, move ${n}, ${viewer}: the table`);
        // What a move of theirs tells everyone may name only the card they moved, until a fresh deal turns one up.
        for (const move of viewer ? game.getLegalMoves(st, viewer) : []) {
          const [x, y] = [st, other].map((s) => game.applyMove(s, viewer!, move, createRng('same')));
          assert.ok(x.ok && y.ok);
          assert.deepEqual(y.events, x.events);
          assert.equal(y.reveal, x.reveal);
          held++;
        }
      }
      const [seat] = game.activeSeats(st);
      const legal = game.getLegalMoves(st, seat);
      const res = game.applyMove(st, seat, seed === 'passes' && n < 16 ? { kind: 'call', call: 'pass' } : legal[rng.int(legal.length)], rng);
      assert.ok(res.ok);
      // A hand thrown in is never shown, not even as it goes.
      const thrown = res.events.find((e) => e.type === 'euchre.thrown-in');
      if (thrown) assert.deepEqual(thrown, { type: 'euchre.thrown-in', hand: st.handNo + 1 });
      st = res.state;
    }
  }
  assert.ok(swapped > 700 && held > 400, `${swapped} swaps, ${held} moves`);
});

test('every card a player may not see is a secret the leak check looks for', async () => {
  const st = (await start('secret')).state as unknown as State;
  const all = playingCards.pack({ from: '9' });
  for (const viewer of [...SEATS, null]) {
    const seen = [...(viewer ? st.zones[`hand:${viewer}`] : []), st.turned];
    assert.deepEqual([...game.secretsFor!(st, viewer)].sort(), all.filter((c) => !seen.includes(c)).sort());
  }
});

test('no card in a hand, no call and not the card turned up is ever shared by touching it', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 4, seed: 'touch-1', model, touch, secret: (i) => /^(hand:|turned$)/.test(i.id) || (i.kind === 'kitty' && i.w > 60) || (i.kind === 'call' && i.id !== 'bid'), moves: 70 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 500, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['bid', 'dealer', 'kitty', 'pair', 'seat', 'taken', 'trick'].filter((k) => shared.has(k)));
  for (const kind of ['pair', 'seat', 'taken', 'trick']) assert.ok(shared.has(kind), kind);
});

const view = (over: Record<string, unknown>) => async (seed = 'calls') => {
  const frame = await frameFor(host, await start(seed), 's0');
  return { ...frame, view: { ...(frame.view as object), ...over } } as unknown as Frame;
};

test('every call is a target of at least 44 px on a phone, upright and sideways', async () => {
  let rec = await start('calls');
  for (const [round, tiles] of [[0, 3], [1, 7]]) {
    if (round) {
      let st = rec.state as unknown as State;
      for (const s of SEATS) st = (game.applyMove(st, s, { kind: 'call', call: 'pass' }, createRng('x')) as { state: State }).state;
      rec = { ...rec, state: st as never };
    }
    const frame = await frameFor(host, rec, 's0');
    for (const [narrow, scale] of [[true, 390 / 420], [false, 0.49]] as const) {
      const calls = scene(frame, narrow).items.filter((i: any) => i.kind === 'call');
      assert.equal(calls.length, tiles);
      for (const c of calls) assert.ok(c.moveIndex !== undefined && c.w * scale >= 44 && c.h * scale >= 44, `${c.id}: ${c.w} by ${c.h}`);
    }
  }
  const watching = scene({ ...(await frameFor(host, rec, null)) }, true);
  assert.ok(watching.items.every((i: any) => i.move === undefined), 'a spectator can press nothing');
});

test('both bowers are named, and the left one is called a trump', async () => {
  const frame = await view({ phase: 'play', trump: 'H', maker: 's0', calls: [{ seat: 's0', call: 'order' }], hand: ['9C', 'JD', 'JH', 'JS', 'AH'], led: null })();
  const labels = Object.fromEntries(scene(frame, false).items.filter((i: any) => i.id.startsWith('hand:')).map((i: any) => [i.card, i]));
  assert.match(labels.JH.label, /^Jack of hearts, right bower/);
  assert.match(labels.JD.label, /^Jack of diamonds, left bower/);
  assert.equal(labels.JD.about, 'The left bower: the second highest trump.');
  assert.doesNotMatch(labels.JS.label, /bower/);
});

test('the fifth trick of a hand is shown before the next hand', async () => {
  let rec = await start('hold');
  const { act } = await import('@boardgamecommons/core');
  for (let n = 0; n < 80; n++) {
    const { activeSeats } = await host.status(rec.state);
    const { legalMoves } = await host.view(rec.state, activeSeats[0]);
    const res = await act(host, rec, activeSeats[0], { kind: 'move', move: legalMoves.at(-1)! });
    assert.ok(res.ok);
    rec = res.rec;
    if ((rec.state as unknown as State).lastHand) break;
  }
  const frame = await frameFor(host, rec, 's1');
  const trick = lastOfHand({ t: 'frame', frame, pending: null });
  assert.ok(trick.cards.some((c: { seat: string }) => c.seat === trick.winner));
  const [held, dealt] = [scene(frame, false, trick), scene(frame, false)];
  assert.equal(held.items.filter((i: any) => i.id.startsWith('trick:')).length, trick.cards.length);
  assert.ok(!held.items.some((i: any) => i.id.startsWith('hand:') || i.kind === 'call'), 'the new hand waits');
  assert.equal(dealt.items.filter((i: any) => i.id.startsWith('hand:')).length, 5);
  assert.equal(lastTrickWords(frame), null);
});

test('the final board shows both scores and no cards, and no two labels share a name', async () => {
  const { frame } = await finished(game, 4, 'end-1');
  for (const narrow of [false, true]) {
    const s = scene(frame, narrow);
    for (const [team, n] of Object.entries(frame.outcome!.teamScores!)) assert.equal(s.labels.find((l: any) => l.id === `points:${team}`).text, String(n));
    assert.ok(!s.items.some((i: any) => i.kind === 'card'));
    const ids = s.labels.map((l: any) => l.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.match(s.status, /^Game over: .+ and .+ won\.$/);
  }
});
