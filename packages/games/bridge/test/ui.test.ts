// The bridge table: that it tells nobody a card they can't see, what others may see touched, the bids and what they mean, dummy, and the review of a hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, botMove, createRng, frameFor, hostOf, startMatch, type Frame, type Game, type MatchRecord } from '@boardgamecommons/core';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import bridge, { type Move, type State, type View } from '../src/index.ts';
import { BIDS } from '../src/score.ts';
import { PACK, SEATS, redealt, unseen } from './hidden.ts';

const [{ model, lastTrickWords }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const host = hostOf(bridge as unknown as Game);
const start = (seed: string, options?: Record<string, string>) => startMatch(host, { version: 'test', seats: SEATS, bots: [], seed, options });
const scene = (frame: unknown, narrow: boolean, { local = null, extra = null, pending = null }: { local?: string | null; extra?: unknown; pending?: unknown } = {}) => model({ t: 'frame', frame, pending }, narrow, local, extra);
const item = (s: any, id: string) => s.items.find((i: any) => i.id === id);

async function make(rec: MatchRecord, move: object): Promise<MatchRecord> {
  const res = await act(host, rec, bridge.activeSeats(rec.state as unknown as State)[0], { kind: 'move', move: move as never });
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.rec;
}
async function after(seed: string, calls: string[], options?: Record<string, string>): Promise<MatchRecord> {
  let rec = await start(seed, options);
  for (const call of calls) rec = await make(rec, { kind: 'call', call });
  return rec;
}
/** Plays with bots until `done` says so. */
async function until(rec: MatchRecord, done: (st: State) => boolean): Promise<MatchRecord> {
  while (!done(rec.state as unknown as State)) rec = await make(rec, (await botMove(host, rec, bridge.activeSeats(rec.state as unknown as State)[0], 'easy')) as object);
  return rec;
}

/** Everything a player might send, allowed or not. What comes back may not tell where a card is. */
const PROBES = [...PACK.map((card) => ({ kind: 'play', card })), ...['pass', 'double', 'redouble', ...BIDS].map((call) => ({ kind: 'call', call })), { kind: 'next' }];

test('swapping every hidden card changes nothing a player is sent, told, may do or sees, spectators included, over three hands', async () => {
  const n = { swapped: 0, refused: 0, others: 0, shown: 0, review: 0 };
  for (const [seed, calls, options] of [['hide-1', ['1-N'], {}], ['hide-2', ['1-S', 'double', '4-S'], {}], ['hide-3', [], { scoring: 'rubber' }]] as [string, string[], Record<string, string>][]) {
    const rng = createRng(seed);
    const rec = await start(seed, options);
    const frameOf = (state: State, viewer: string | null) => frameFor(host, { ...rec, state } as unknown as MatchRecord, viewer);
    let st = rec.state as unknown as State;
    for (let turn = 0; st.handNo < 3 && st.phase !== 'over'; turn++) {
      const [seat] = bridge.activeSeats(st);
      const options = bridge.getLegalMoves(st, seat);
      const move: Move = st.phase === 'bid' ? { kind: 'call', call: st.handNo ? (st.calls.length ? 'pass' : `${st.handNo}-H`) : (calls[st.calls.length] ?? 'pass') } : options[rng.int(options.length)];
      for (const viewer of [...SEATS, null]) {
        const at = `${seed}, move ${turn}, ${viewer}`;
        assert.deepEqual([...bridge.secretsFor!(st, viewer)].sort(), unseen(st, viewer), `${at}: what the leak check looks for`);
        if (st.handNo && turn % 3) continue;
        const other = redealt(st, viewer, `${seed}:${turn}`);
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) n.swapped++;
        const [a, b] = await Promise.all([st, other].map((state) => frameOf(state, viewer)));
        assert.deepEqual(b, a, `${at}: the frame`);
        const v = a.view as unknown as View;
        if (v.shown) n.shown++;
        if (v.review) n.review++;
        for (const narrow of [false, true]) for (const extra of [false, true]) assert.deepEqual(scene(b, narrow, { extra }), scene(a, narrow, { extra }), `${at}: the table`);
        // Every answer to anything they try is the same, whoever holds what.
        if (viewer) for (const m of PROBES.filter((_, i) => i % 3 === turn % 3)) {
          const [x, y] = [st, other].map((s) => {
            const res = bridge.applyMove(s, viewer, m as never, createRng('same'));
            return res.ok ? { events: res.events, reveal: res.reveal } : res.error;
          });
          // The last card of a hand lays every hand open, so there the answer is meant to differ.
          if (typeof x !== 'string' && x.events.some((e) => e.type === 'bridge.hand-scored')) continue;
          assert.deepEqual(y, x, `${at}: ${JSON.stringify(m)}`);
          if (typeof x === 'string') n.refused++;
        }
        if (viewer === seat || move.kind === 'next') continue;
        // Somebody else's move tells them the card that was played, and dummy when it goes down, and nothing of the rest.
        const x = bridge.applyMove(st, seat, move, createRng('same'));
        assert.ok(x.ok);
        if (x.state.phase === 'review') continue;
        const still = unseen(x.state, viewer);
        const kept = redealt(st, viewer, `${seed}:${turn}:others`, unseen(st, viewer).filter((c) => !still.includes(c)));
        const y = bridge.applyMove(kept, seat, move, createRng('same'));
        // With other cards in hand they might have had to follow suit.
        if (!y.ok) continue;
        assert.deepEqual([y.events, y.reveal], [x.events, x.reveal], `${at}: ${JSON.stringify(move)} by ${seat}`);
        assert.deepEqual(await frameOf(y.state, viewer), await frameOf(x.state, viewer), `${at}: after ${JSON.stringify(move)} by ${seat}`);
        n.others++;
      }
      const res = bridge.applyMove(st, seat, move, rng);
      assert.ok(res.ok);
      st = res.state;
    }
  }
  assert.ok(n.swapped > 500 && n.refused > 10_000 && n.others > 300 && n.shown > 300 && n.review > 20, JSON.stringify(n));
});

test('no card in a hand and no bid is ever shared by touching it, and dummy’s cards point at dummy', async () => {
  const { told, looked, shared, unread } = await touched({ game: bridge, players: 4, seed: 'touch-1', model, touch, secret: (i) => /^(hand|dealt):/.test(i.id) || (i.kind === 'call' && i.id !== 'bid'), moves: 75 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['bid', 'dealer', 'pair', 'seat', 'taken', 'trick']);
});

/** A phone held upright and sideways: how large the table is drawn, and the least a tile may measure. Sideways the page makes each button 44 px itself. */
const SCREENS = [[true, 390 / 420, 44], [false, 309 / 700, 40]] as const;
test('every bid is big enough for a finger on a phone held either way, and says what it means', async () => {
  const frame = await frameFor(host, await after('calls', ['1-H', 'pass']), 's0');
  for (const [narrow, scale, least] of SCREENS) {
    const s = scene(frame, narrow);
    const open = s.items.filter((i: any) => i.kind === 'call' && i.moveIndex !== undefined);
    assert.equal(open.length, frame.legalMoves.length);
    for (const c of open) assert.ok(c.w * scale >= least && c.h * scale >= least, `${c.id}: ${c.w * scale} by ${c.h * scale}`);
    assert.equal(item(s, 'call:2-H').label, '2 hearts: 6 to 9 points, 3 or more hearts');
    assert.equal(s.labels.find((l: any) => l.id === 'note:2-H').text, '6–9');
    assert.match(item(s, 'call:1-H').about, /^Bot 1’s 1♥ said 12 to 21 points|^Open seat’s 1♥ said 12 to 21 points/);
    assert.match(s.status, /^Your turn\. .*1♥: 12 to 21 points, 5 or more hearts\.$/);
    assert.match(scene(frame, narrow, { pending: { kind: 'call', call: '2-H' } }).status, /2♥ says 6 to 9 points, 3 or more hearts/);
    assert.equal(scene(frame, narrow, { pending: { kind: 'call', call: '2-H' } }).confirmLabel, 'Bid 2♥');
  }
  const watching = scene(await frameFor(host, await start('calls'), null), true);
  assert.ok(watching.items.every((i: any) => i.move === undefined), 'a spectator can press nothing');
});

test('declarer plays dummy’s cards from the open hand, and nobody else can press them', async () => {
  let rec = await after('dummy', ['pass', 'pass', '2-S', 'pass', 'pass', 'pass']);
  for (const s of SEATS) assert.ok(!scene(await frameFor(host, rec, s), false).items.some((i: any) => i.id.startsWith('open:')), 'dummy waits for the first card');
  rec = await make(rec, (await host.view(rec.state, 's1')).legalMoves[0] as object);
  for (const narrow of [false, true]) {
    const mine = scene(await frameFor(host, rec, 's0'), narrow);
    const open = mine.items.filter((i: any) => i.id.startsWith('open:'));
    assert.equal(open.length, 13);
    assert.equal(open.filter((i: any) => i.moveIndex !== undefined).length, (await host.view(rec.state, 's0')).legalMoves.length);
    assert.ok(mine.items.filter((i: any) => i.id.startsWith('hand:')).every((i: any) => i.move === undefined), 'my own cards wait');
    assert.match(mine.status, /dummy/);
    // Trumps lie first.
    const suits = open.map((i: any) => i.card.slice(-1));
    assert.equal(suits.lastIndexOf('S') + 1, suits.filter((x: string) => x === 'S').length);
    for (const s of ['s1', 's3', null]) assert.ok(scene(await frameFor(host, rec, s), narrow).items.filter((i: any) => i.id.startsWith('open:')).every((i: any) => i.move === undefined));
    const dummy = scene(await frameFor(host, rec, 's2'), narrow);
    assert.match(dummy.status, /^You are dummy/);
    assert.ok(dummy.items.every((i: any) => i.moveIndex === undefined));
  }
});

test('after a hand its last trick is held, then all four hands lie open and every trick can be stepped through', async () => {
  const rec = await until(await after('review', ['1-N', 'pass', 'pass', 'pass']), (st) => st.phase === 'review');
  const frame = await frameFor(host, rec, 's0');
  const { tricks } = (frame.view as unknown as View).review!;
  assert.match(lastTrickWords(frame as Frame), /^Last trick: .+ won /);
  for (const narrow of [false, true]) {
    const held = scene(frame, narrow, { extra: true });
    assert.deepEqual([held.items.filter((i: any) => i.id.startsWith('trick:')).length, held.items.filter((i: any) => i.id.startsWith('dealt:')).length], [4, 0]);
    let s = scene(frame, narrow);
    assert.equal(s.items.filter((i: any) => i.id.startsWith('dealt:')).length, 52);
    assert.equal(item(s, 'call:next').label, 'Go on to the next hand');
    for (let n = 1; n <= 13; n++) {
      s = scene(frame, narrow, { local: item(s, 'call:on').select });
      const lit = s.items.filter((i: any) => i.id.startsWith('dealt:') && !i.shade).map((i: any) => i.card).sort();
      assert.deepEqual(lit, tricks[n - 1].cards.map((c) => c.card).sort(), `trick ${n}`);
      assert.match(s.status, new RegExp(`^Your turn: Trick ${n}: `));
    }
    assert.match(scene(frame, narrow, { local: item(s, 'call:on').select }).status, /look over the hand/);
    assert.match(scene(frame, narrow, { local: item(scene(frame, narrow), 'call:back').select }).status, /Trick 13/);
    for (const [, scale, least] of SCREENS.filter(([k]) => k === narrow)) for (const i of s.items.filter((x: any) => x.kind === 'call')) assert.ok(i.w * scale >= least && i.h * scale >= least, i.id);
  }
});

test('nothing on the table lies off its edge or over a bid, at any time in a rubber', async () => {
  let rec = await start('edges', { scoring: 'rubber' });
  let looked = 0;
  while (rec.log.length < 180) {
    for (const viewer of ['s0', 's1', null]) {
      const frame = await frameFor(host, rec, viewer);
      for (const narrow of [false, true]) for (const extra of [false, true]) {
        const s = scene(frame, narrow, { extra });
        assert.equal(new Set(s.items.map((i: any) => i.id)).size, s.items.length, 'every item has a name of its own');
        assert.equal(new Set(s.labels.map((l: any) => l.id)).size, s.labels.length, 'and every label');
        for (const i of s.items) assert.ok(i.x >= -1 && i.y >= -13 && i.x + i.w <= s.width + 1 && i.y + i.h <= s.height + 1, `${i.id} at ${rec.log.length}${narrow ? ' on a phone' : ''}: ${i.x},${i.y} ${i.w}x${i.h}`);
        const tiles = s.items.filter((i: any) => i.kind === 'call');
        for (const [k, a] of tiles.entries()) for (const c of s.items.filter((i: any) => ['seat', 'dealer', 'pair', 'card'].includes(i.kind) && a.id !== 'bid').concat(tiles.slice(k + 1))) assert.ok(a.x + a.w <= c.x + 0.01 || c.x + c.w <= a.x + 0.01 || a.y + a.h <= c.y + 0.01 || c.y + c.h <= a.y + 0.01, `${a.id} and ${c.id} at ${rec.log.length}${narrow ? ' on a phone' : ''}`);
        looked++;
      }
    }
    rec = await make(rec, (await botMove(host, rec, bridge.activeSeats(rec.state as unknown as State)[0], 'normal')) as object);
  }
  assert.ok(looked > 1000);
});

test('the last hand of a rubber nobody won says what the rubber was worth, even when everyone passed', async () => {
  let rec = await start('rubber-end', { scoring: 'rubber' });
  for (let n = 0; n < 4; n++) rec = await make(rec, { kind: 'call', call: 'pass' });
  const frame = await frameFor(host, rec, 's0');
  const v = frame.view as unknown as View;
  const words = (points: number) => {
    const last = { ...v.results.at(-1)!, points: { ...v.results.at(-1)!.points, 'North–South': points } };
    return JSON.stringify(scene({ ...frame, view: { ...v, results: [...v.results.slice(0, -1), last] } }, false));
  };
  assert.match(words(0), /Everyone passed/);
  assert.match(words(0), /No score/);
  assert.match(words(300), /North–South \+300/);
  assert.doesNotMatch(words(300), /No score/);
});
