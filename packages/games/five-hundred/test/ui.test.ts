// The 500 table: what it tells each player, what others may see touched, how the joker and the cards laid away are chosen, and how a finished hand is
// held on show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, createRng, frameFor, hostOf, startMatch, type Frame, type Game, type MatchRecord, type MoveResult } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { touchAt } from '../../../presentation/src/hands/touch.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { packFor, type State } from '../src/index.ts';
import { BIDS } from '../src/score.ts';
import { redealt, unseen } from './hidden.ts';

const [{ model, lastTrickWords }, { touch }, { lastOfHand }] = await Promise.all(['model', 'touch', 'hold'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const FOUR = ['s0', 's1', 's2', 's3'];
const THREE = FOUR.slice(0, 3);
const host = hostOf(game as unknown as Game);
const start = (seed: string, seats = FOUR) => startMatch(host, { version: 'test', seats, bots: [], seed });
const scene = (frame: unknown, narrow: boolean, { local = null, extra = null, pending = null }: { local?: string | null; extra?: unknown; pending?: unknown } = {}) => model({ t: 'frame', frame, pending }, narrow, local, extra);
const item = (s: any, id: string) => s.items.find((i: any) => i.id === id);

/** The match after these calls, from the dealer's left. */
async function after(seed: string, calls: string[], seats = FOUR): Promise<MatchRecord> {
  let rec = await start(seed, seats);
  for (const call of calls) rec = await make(rec, { kind: 'call', call });
  return rec;
}
async function make(rec: MatchRecord, move: object): Promise<MatchRecord> {
  const { activeSeats } = await host.status(rec.state);
  const res = await act(host, rec, activeSeats[0], { kind: 'move', move: move as never });
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.rec;
}
const legal = async (rec: MatchRecord) => (await host.view(rec.state, (await host.status(rec.state)).activeSeats[0])).legalMoves;

/** What the bidder says first in each hand after the one a case starts with. Lost bids this high end the game in a few hands. */
const LATER = ['7-D', '8-C', '9-H', '10-N'];
/** Moves worth sending whether or not the rules allow them: every card, played, led as a suit or laid away with two from the hand, every bid and
 * every suit for the joker. What comes back may not tell where a card is. */
function probes(st: State, seat: string): object[] {
  const pack = packFor(st.seats.length);
  const [a, b] = st.zones[`hand:${seat}`];
  return [
    ...pack.flatMap((card) => [{ kind: 'play', card }, { kind: 'play', card, suit: 'D' }, { kind: 'lay', cards: [card, a, b] }]),
    ...['pass', ...BIDS].map((call) => ({ kind: 'call', call })),
    ...['S', 'C', 'D', 'H'].map((suit) => ({ kind: 'name', suit })),
  ];
}
const told = (st: State, seat: string, move: object) => {
  const res = game.applyMove(st, seat, move as never, createRng('same'));
  return res.ok ? { events: res.events, reveal: res.reveal } : { error: res.error };
};

test('swapping every hidden card changes nothing a player is sent, told, may do or sees, spectators included, to the end of the game', async () => {
  const n = { swapped: 0, held: 0, refused: 0, others: 0, open: 0, later: 0 };
  // Each contract that hides or shows cards in its own way, then a hand nobody bids on.
  for (const [seats, calls] of [[FOUR, ['7-H']], [FOUR, ['7-N']], [FOUR, ['7-S', 'misere']], [FOUR, ['open-misere']], [THREE, ['8-C']], [THREE, ['open-misere']], [FOUR, []], [THREE, []]] as [string[], string[]][]) {
    const seed = `hide-${calls.join('-')}-${seats.length}`;
    const rng = createRng(seed);
    const rec = await start(seed, seats);
    const frameOf = (state: State, viewer: string | null) => frameFor(host, { ...rec, state } as unknown as MatchRecord, viewer);
    let st = rec.state as unknown as State;
    for (let turn = 0; ; turn++) {
      const over = game.outcome(st) !== null;
      assert.ok(turn < 1000, `${seed}: the game doesn’t end`);
      const [seat] = game.activeSeats(st);
      const options = over ? [] : game.getLegalMoves(st, seat);
      const said = st.handNo ? (st.calls.length ? 'pass' : LATER[Math.min(st.handNo, LATER.length) - 1]) : (calls[st.calls.length] ?? 'pass');
      const move = st.phase === 'bid' ? { kind: 'call' as const, call: said } : options[rng.int(options.length)];
      for (const viewer of [...seats, null]) {
        const at = `${seed}, move ${turn}, ${viewer}`;
        assert.deepEqual([...game.secretsFor!(st, viewer)].sort(), unseen(st, viewer), `${at}: what the leak check looks for`);
        // The first hand is looked at move by move, and those after it at every third.
        if (st.handNo && turn % 3 && !over) continue;
        const other = redealt(st, viewer, `${seed}:${turn}`);
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) n.swapped++;
        const [a, b] = await Promise.all([st, other].map((state) => frameOf(state, viewer)));
        assert.deepEqual(b, a, `${at}: the frame`);
        if ((a.view as { shown: unknown }).shown) n.open++;
        if (st.handNo) n.later++;
        for (const narrow of [false, true]) assert.deepEqual(scene(b, narrow), scene(a, narrow), `${at}: the table`);
        // What a move of theirs tells everyone may name only the card they moved, and a refusal nothing they couldn't know. The last card of a
        // hand deals the next, so its events are the same too.
        if (viewer) {
          const moves = game.getLegalMoves(st, viewer);
          for (const m of [...(moves.length > 40 ? moves.filter((_, i) => i % 13 === 0) : moves), ...probes(st, viewer).filter((_, i) => i % 4 === turn % 4)]) {
            const [x, y] = [st, other].map((s: State): ReturnType<typeof told> => told(s, viewer, m));
            assert.deepEqual(y, x, `${at}: ${JSON.stringify(m)}`);
            if ('error' in x) n.refused++;
            else n.held++;
          }
        }
        // Somebody else's move tells them the card that was played and nothing of the rest of that hand. The three cards laid away differ.
        if (over || viewer === seat) continue;
        const x: MoveResult<State> = game.applyMove(st, seat, move, createRng('same'));
        assert.ok(x.ok);
        // Cards the move shows them stay where they are: the one played, the kitty for whoever won it with the last pass, an open hand.
        const still = x.state.handNo === st.handNo ? unseen(x.state, viewer) : [];
        const shown = still.length ? unseen(st, viewer).filter((c) => !still.includes(c)) : [];
        const keep = [...shown, ...(move.kind === 'play' ? [move.card] : move.kind === 'name' ? ['X'] : [])];
        const kept = redealt(st, viewer, `${seed}:${turn}:others`, keep);
        const y = game.applyMove(kept, seat, move.kind === 'lay' ? game.getLegalMoves(kept, seat)[0] : move, createRng('same'));
        // With other cards in hand they might have had to follow suit.
        if (!y.ok) continue;
        assert.deepEqual([y.events, y.reveal], [x.events, x.reveal], `${at}: ${JSON.stringify(move)} by ${seat}`);
        assert.deepEqual(await frameOf(y.state, viewer), await frameOf(x.state, viewer), `${at}: after ${JSON.stringify(move)} by ${seat}`);
        n.others++;
      }
      if (over) break;
      const res = game.applyMove(st, seat, move, rng);
      assert.ok(res.ok);
      // A hand thrown in is never shown, not even as it goes.
      const thrown = res.events.find((e) => e.type === 'five-hundred.thrown-in');
      if (thrown) assert.deepEqual(thrown, { type: 'five-hundred.thrown-in', hand: st.handNo + 1 });
      st = res.state;
    }
  }
  assert.ok(n.swapped > 1500 && n.held > 1500 && n.refused > 20_000 && n.others > 700 && n.open > 40 && n.later > 500, JSON.stringify(n));
});

test('no card in a hand, no bid tile and no kitty is ever shared by touching it', async () => {
  const shared = new Set<string>();
  for (const players of [4, 3]) {
    const t = await touched({ game, players, seed: `touch-${players}`, model, touch, secret: (i) => /^hand:/.test(i.id) || (i.kind === 'call' && i.id !== 'bid'), moves: 60 });
    assert.deepEqual(t.told.slice(0, 5), []);
    assert.ok(t.looked > 500, `only ${t.looked} things pressed`);
    assert.deepEqual([...t.unread], [], 'a room passes on every name');
    for (const k of t.shared) shared.add(k);
  }
  assert.deepEqual([...shared].sort(), ['bid', 'dealer', 'kitty', 'pair', 'seat', 'taken', 'trick'].filter((k) => shared.has(k)));
  for (const kind of ['bid', 'pair', 'seat', 'taken', 'trick']) assert.ok(shared.has(kind), kind);
});

const SCREENS = [[true, 390 / 420], [false, 0.49]] as const;
test('every bid is a target of at least 44 px on a phone, upright and sideways, and shows what it is worth', async () => {
  for (const seats of [FOUR, THREE]) {
    const rec = await after('calls', ['7-S'], seats);
    const frame = await frameFor(host, rec, 's1');
    for (const [narrow, scale] of SCREENS) {
      const s = scene(frame, narrow);
      const calls = s.items.filter((i: any) => i.kind === 'call');
      const open = calls.filter((c: any) => c.moveIndex !== undefined);
      assert.equal(open.length, frame.legalMoves.length, 'every bid that may be made is there');
      for (const c of open) assert.ok(c.w * scale >= 44 && c.h * scale >= 44, `${c.id}: ${c.w} by ${c.h}`);
      const words = s.labels.map((l: any) => l.text);
      for (const worth of ['160', '250', '500', '520']) assert.ok(words.includes(worth), `${worth} is not on the table`);
      assert.match(item(s, 'call:misere').label, /mis[eè]re/i);
    }
  }
  const watching = scene(await frameFor(host, await start('calls'), null), true);
  assert.ok(watching.items.every((i: any) => i.move === undefined), 'a spectator can press nothing');
});

test('a bid is dimmed by its place in the order, and the same for whoever watches', async () => {
  const gone = async (calls: string[], viewer: string | null) => {
    const s = scene(await frameFor(host, await after('dim', calls), viewer), false);
    return BIDS.filter((b) => item(s, `call:${b}`).state === 'gone');
  };
  const below = (bid: string) => BIDS.slice(0, BIDS.indexOf(bid));
  for (const [calls, dim] of [
    [[], ['misere']],
    [['6-H'], [...below('6-H'), 'misere']],
    [['7-C'], below('7-C')],
    [['8-S'], below('8-S')],
    [['7-S', 'misere'], below('misere')],
    [['10-D'], below('10-D')],
    [['10-H'], below('10-H')],
    [['open-misere'], below('open-misere')],
  ] as [string[], string[]][])
    for (const viewer of [...FOUR, null]) assert.deepEqual(await gone(calls, viewer), dim, `${calls.at(-1)} stands, seen by ${viewer}`);
});

test('three cards are staged one by one, put back, and laid away together', async () => {
  const rec = await after('lay', ['7-N', 'pass', 'pass', 'pass']);
  const frame = await frameFor(host, rec, 's0');
  for (const narrow of [false, true]) {
    let s = scene(frame, narrow);
    const cards = s.items.filter((i: any) => i.id.startsWith('hand:'));
    assert.equal(cards.length, 13);
    assert.equal(cards.filter((c: any) => /from the kitty/.test(c.label)).length, 3);
    let local = cards[5].select;
    s = scene(frame, narrow, { local });
    assert.match(s.status, /lay away 2 more/);
    // Pressing it again puts it back.
    const back = item(s, cards[5].id);
    assert.ok(back.selected && back.onto[0] === 'hand');
    assert.match(scene(frame, narrow, { local: back.select }).status, /lay away 3 cards/);
    local = item(s, cards[0].id).select;
    s = scene(frame, narrow, { local });
    const third = item(s, cards[9].id);
    const move = { kind: 'lay', cards: [cards[0], cards[5], cards[9]].map((c: any) => c.card) };
    assert.deepEqual(third.move, move);
    assert.deepEqual(frame.legalMoves[third.moveIndex], move);
    const done = scene(frame, narrow, { local: third.select, pending: move });
    assert.equal(done.items.filter((i: any) => i.selected).length, 3);
    assert.equal(done.confirmLabel, 'Lay 3 cards away');
  }
});

test('a joker without trumps is given a suit, or led as one, from tiles a finger can press', async () => {
  const base = await frameFor(host, await start('joker'), 's0');
  const at = (over: object, legalMoves: object[]) => ({ ...base, legalMoves, view: { ...(base.view as object), phase: 'play', bid: '7-N', bidder: 's0', calls: [{ seat: 's0', call: '7-N' }], hand: ['9C', 'AD', 'X'], turn: 's0', led: null, ...over } }) as unknown as Frame;
  const plays = [{ kind: 'play', card: '9C' }, { kind: 'play', card: 'AD' }];
  const as = (...suits: string[]) => suits.map((suit) => ({ kind: 'play', card: 'X', suit }));
  const first = at({}, [...plays, ...as('C', 'D', 'S', 'H'), ...['C', 'D', 'S', 'H'].map((suit) => ({ kind: 'name', suit }))]);
  const later = at({ tricksDone: 2, suitsLed: ['C', 'S'] }, [...plays, ...as('D', 'H')]);
  for (const [narrow, scale] of SCREENS) {
    const naming = scene(first, narrow);
    const tiles = (s: any) => s.items.filter((i: any) => i.id.startsWith('joker:'));
    assert.deepEqual(tiles(naming).map((t: any) => t.move.kind), Array(4).fill('name'));
    const leading = scene(first, narrow, { local: item(naming, 'hand:X').select });
    assert.deepEqual(tiles(leading).map((t: any) => t.move.kind), Array(4).fill('play'));
    assert.match(leading.status, /choose a suit for the joker/);
    assert.deepEqual(tiles(scene(later, narrow)), [], 'no tiles until the joker is chosen');
    const some = tiles(scene(later, narrow, { local: item(scene(later, narrow), 'hand:X').select }));
    assert.deepEqual(some.filter((t: any) => t.moveIndex !== undefined).map((t: any) => t.move.suit), ['D', 'H']);
    for (const t of [...tiles(naming), ...some]) assert.ok(t.w * scale >= 44 && t.h * scale >= 44, `${t.id}: ${t.w} by ${t.h}`);
  }
  // Whoever holds the joker may be seen touching the cloth just as anyone else may, or a closed cloth would tell who has it.
  for (const narrow of [true, false]) {
    const without = scene(at({ hand: ['9C', 'AD', 'KD'] }, plays), narrow);
    const [a, b] = [touch(without, first), touch(scene(first, narrow), first)];
    assert.ok(b.top.rx > 100);
    assert.deepEqual(b.top, a.top);
    assert.ok(b.boxes.filter((x: any) => x.choice).every((box: any) => box.name === undefined), 'a tile itself is never shared');
    const edge = { x: b.top.x + b.top.rx * 0.9, y: b.top.y };
    assert.ok(touchAt(b, 's0', edge.x, edge.y));
    assert.deepEqual(touchAt(b, 's0', edge.x, edge.y), touchAt(a, 's0', edge.x, edge.y));
  }
  const hearts = scene(at({ bid: '7-H', trump: 'H', hand: ['JS', 'AH', 'JD', 'JH', 'X'] }, []), false);
  assert.match(item(hearts, 'hand:JH').label, /^Jack of hearts, right bower/);
  assert.match(item(hearts, 'hand:JD').label, /^Jack of diamonds, left bower/);
  assert.doesNotMatch(item(hearts, 'hand:JS').label, /bower/);
});

test('an open misère lies face up in front of its bidder, for everyone, once the first trick is over', async () => {
  for (const seats of [FOUR, THREE]) {
    let shown = 0;
    // Any deal will do, if the bidder loses the first trick: 500 lost at once would end the game.
    let rec!: MatchRecord;
    for (let n = 0; !shown && n < 200; n++) {
      if (n % 10 === 0) rec = await after(`open-${n}`, ['open-misere', ...seats.slice(1).map(() => 'pass')], seats);
      const moves = (await legal(rec)) as { kind: string; card?: string }[];
      const low = moves.filter((m) => m.kind === 'play').sort((a, b) => parseInt(a.card!) - parseInt(b.card!) || 0)[0] ?? moves[0];
      rec = await make(rec, low);
      const st = rec.state as unknown as State;
      if (st.phase === 'over') n += 9 - (n % 10);
      if (st.phase !== 'play' || !st.tricksDone) continue;
      for (const viewer of [...seats.slice(1), null])
        for (const narrow of [false, true]) {
          const s = scene(await frameFor(host, rec, viewer), narrow);
          const labels = s.items.filter((i: any) => i.kind === 'card' && !i.id.startsWith('trick:')).map((i: any) => i.card);
          for (const c of st.zones['hand:s0']) assert.ok(labels.includes(c), `${viewer} can’t see ${c}`);
          shown++;
        }
    }
    assert.ok(shown, 'the bidder took the first trick, every time');
  }
});

test('the last trick of a hand is shown before the next hand', async () => {
  let rec = await start('hold');
  for (let n = 0; n < 120 && !(rec.state as unknown as State).lastHand; n++) {
    const moves = await legal(rec);
    // One bid, then passes.
    rec = await make(rec, (n === 0 ? { kind: 'call', call: '6-S' } : (moves.find((m) => (m as { call?: string }).call === 'pass') ?? moves[0])) as object);
  }
  const frame = await frameFor(host, rec, 's1');
  const trick = lastOfHand({ t: 'frame', frame, pending: null });
  assert.ok(trick.cards.some((c: { seat: string }) => c.seat === trick.winner));
  const [held, dealt] = [scene(frame, false, { extra: trick }), scene(frame, false)];
  assert.equal(held.items.filter((i: any) => i.id.startsWith('trick:')).length, trick.cards.length);
  assert.ok(!held.items.some((i: any) => i.id.startsWith('hand:') || i.kind === 'call'), 'the new hand waits');
  assert.equal(dealt.items.filter((i: any) => i.id.startsWith('hand:')).length, 10);
  assert.equal(lastTrickWords(frame), null);
});

test('the final board shows every score and no cards, and no two labels share a name', async () => {
  for (const players of [4, 3]) {
    const { frame } = await finished(game, players, 'end-1');
    const total = frame.outcome!.teamScores ?? frame.outcome!.scores!;
    for (const narrow of [false, true]) {
      const s = scene(frame, narrow);
      for (const n of Object.values(total)) assert.ok(s.labels.some((l: any) => l.text === String(n).replace('-', '−')), `${n} is not on the board`);
      assert.ok(!s.items.some((i: any) => i.kind === 'card'));
      const ids = s.labels.map((l: any) => l.id);
      assert.equal(new Set(ids).size, ids.length);
      assert.match(s.status, /^Game over: .+ won\.$/);
    }
  }
});
