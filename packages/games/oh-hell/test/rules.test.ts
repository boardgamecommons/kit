import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, createRng, describeProblem, hostOf, optionRuns, optionsProblem, type Game } from '@boardgamecommons/core';
import ohHell, { type State, type View } from '../src/index.ts';
import { handSizes, points } from '../src/score.ts';

type Options = Record<string, string | boolean>;
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const SEATS = seatsOf(4);
const rng = createRng('oh-hell-test');
const fresh = (options?: Options, seats = SEATS) => ohHell.setup({ seats, rng: createRng('base'), options });
const view = (st: State, seat: string | null) => ohHell.projectView(st, seat) as View;

/** A play-phase state built from the cards each seat holds; `trick` is led by `leader`. The first hand of a growing match unless told. */
function play(hands: Record<string, string[]>, over: Partial<State> & { trick?: string[]; trumps?: string } = {}): State {
  const { trick = [], trumps = '2H', ...rest } = over;
  const zones: State['zones'] = { trick, turned: [trumps], stock: [] };
  for (const s of SEATS) [zones[`hand:${s}`], zones[`won:${s}`]] = [hands[s] ?? [], []];
  return { ...fresh({ order: 'up', most: 'five' }), phase: 'play', bids: { s0: 1, s1: 0, s2: 0, s3: 1 }, leader: 's0', ...rest, zones };
}
function ok(st: State, seat: string, move: object) {
  const res = ohHell.applyMove(st, seat, move as never, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = ohHell.applyMove(st, seat, move as never, rng);
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const card = (c: string) => ({ kind: 'play', card: c });
const bid = (n: number) => ({ kind: 'bid', tricks: n });
/** Plays one card each from s0 round, in a match's only trick of the hand. */
function trick(hands: string[], over: Parameters<typeof play>[1] = {}) {
  let res = ok(play(Object.fromEntries(SEATS.map((s, i) => [s, [hands[i]]])), over), 's0', card(hands[0]));
  for (const i of [1, 2, 3]) res = ok(res.state, SEATS[i], card(hands[i]));
  return res;
}

test('hand sizes for each order, never leaving nothing to turn up', () => {
  assert.deepEqual(handSizes('up', 5, 4), [1, 2, 3, 4, 5]);
  assert.deepEqual(handSizes('down', 5, 4), [5, 4, 3, 2, 1]);
  assert.deepEqual(handSizes('both', 5, 4), [5, 4, 3, 2, 1, 2, 3, 4, 5]);
  assert.equal(handSizes('both', 7, 3).length, 13);
  assert.equal(handSizes('both', 10, 3).length, 19);
  for (const [players, top] of [[3, 10], [4, 10], [5, 10], [6, 8], [7, 7]]) assert.equal(Math.max(...handSizes('up', 10, players)), top);
});

test('three to seven seats are each dealt the hand’s size, with one card turned and the rest unused', () => {
  for (const n of [3, 4, 5, 6, 7])
    for (const [order, size] of [['up', 1], ['down', 7], ['both', 7]] as const) {
      const st = fresh({ order }, seatsOf(n));
      const v = view(st, 's0');
      assert.deepEqual(Object.values(v.handSizes), Array(n).fill(size));
      assert.equal(v.stock, 52 - n * size - 1);
      assert.equal(v.trump, v.turned.at(-1));
      assert.equal(new Set(Object.values(st.zones).flat()).size, 52);
    }
  for (const n of [2, 8]) assert.throws(() => fresh({}, seatsOf(n)), /three to seven/);
});

test('bids go round once from the dealer’s left, then the same seat leads', () => {
  let st = fresh();
  assert.equal(view(st, null).dealer, 's3');
  assert.match(refused(st, 's0', card(view(st, 's0').hand[0])), /until everyone has bid/);
  assert.match(refused(st, 's1', bid(1)), /not your turn to bid/);
  assert.match(refused(st, 's0', bid(8)), /only 7 tricks/);
  for (const s of SEATS) {
    assert.deepEqual(ohHell.activeSeats(st), [s]);
    st = ok(st, s, bid(1)).state;
  }
  assert.equal(st.phase, 'play');
  assert.deepEqual(ohHell.activeSeats(st), ['s0']);
  assert.match(refused(st, 's0', bid(2)), /Bidding is over/);
});

test('the dealer may not make the bids come out even, unless the table allows it', () => {
  const toDealer = (hook: boolean, bids: number[]) => {
    let st = fresh({ hook });
    for (const [i, n] of bids.entries()) st = ok(st, SEATS[i], bid(n)).state;
    return st;
  };
  const st = toDealer(true, [2, 2, 0]);
  assert.equal(view(st, null).barred, 3);
  assert.match(refused(st, 's3', bid(3)), /can’t add up to 7/);
  assert.deepEqual(ohHell.getLegalMoves(st, 's3').map((m) => (m as { tricks: number }).tricks), [0, 1, 2, 4, 5, 6, 7]);
  assert.equal(view(toDealer(true, [4, 3, 0]), null).barred, 0);
  const over = toDealer(true, [5, 5, 0]);
  assert.equal(view(over, null).barred, null);
  assert.equal(ohHell.getLegalMoves(over, 's3').length, 8);
  const off = toDealer(false, [2, 2, 0]);
  assert.equal(view(off, null).barred, null);
  ok(off, 's3', bid(3));
});

test('follow suit, and trumps may be led or played when void', () => {
  const led = play({ s1: ['3D', '9D', '2H'] }, { trick: ['5D'] });
  assert.equal(refused(led, 's1', card('2H')), 'You must follow suit: play a diamond.');
  assert.equal(refused(led, 's1', card('KS')), 'You do not hold the king of spades.');
  assert.match(refused(led, 's2', card('3D')), /not your turn/);
  ok(play({ s1: ['2H', '3C'] }, { trick: ['5D'] }), 's1', card('2H'));
  ok(play({ s0: ['2H', '3C'] }), 's0', card('2H'));
});

test('the highest trump wins, else the highest card of the suit led, and its player leads', () => {
  const winner = (cards: string[]) => trick(cards, { handNo: 4 }).events!.find((e) => e.type === 'oh-hell.trick-won')!.seat;
  assert.equal(winner(['9D', 'AS', 'KD', '3D']), 's2');
  assert.equal(winner(['AD', '3H', '4H', 'KD']), 's2');
  assert.equal(winner(['2C', 'AS', 'AD', 'AH']), 's3');
  const st = ok(ok(ok(ok(play({ s0: ['2C', '3S'], s1: ['AC', '4S'], s2: ['5C', '5S'], s3: ['6C', '6S'] }, { handNo: 1 }), 's0', card('2C')).state, 's1', card('AC')).state, 's2', card('5C')).state, 's3', card('6C')).state;
  assert.deepEqual([ohHell.activeSeats(st), view(st, null).taken.s1, st.lastTrick!.winner], [['s1'], 1, 's1']);
});

test('the three ways of scoring', () => {
  for (const scoring of ['exact', 'tricks', 'misses'] as const) assert.deepEqual([points(3, 3, scoring), points(0, 0, scoring)], [13, 10]);
  assert.deepEqual([points(3, 1, 'exact'), points(1, 3, 'exact')], [0, 0]);
  assert.deepEqual([points(3, 1, 'tricks'), points(1, 3, 'tricks')], [1, 3]);
  assert.deepEqual([points(3, 1, 'misses'), points(1, 3, 'misses')], [-2, -2]);
});

test('a finished hand is scored and the deal moves left', () => {
  const res = trick(['AD', '2D', '3D', '4D'], { scores: { s0: 5, s1: 0, s2: 0, s3: 0 } });
  assert.deepEqual(res.state.scores, { s0: 16, s1: 10, s2: 10, s3: 0 });
  assert.deepEqual(res.state.lastHand!.points, { s0: 11, s1: 10, s2: 10, s3: 0 });
  assert.deepEqual(res.events!.map((e) => e.type), ['oh-hell.play', 'oh-hell.trick-won', 'oh-hell.hand-scored', 'oh-hell.deal']);
  const v = view(res.state, null);
  assert.deepEqual([v.phase, v.handNo, v.dealer, v.size, v.turn, v.lastTrick], ['bid', 1, 's0', 2, 's1', null]);
});

test('the last hand ends the game, and level leaders share it', () => {
  const last = (scores: number[]) => trick(['AD', '2D', '3D', '4D'], { handNo: 4, tricksDone: 4, scores: Object.fromEntries(SEATS.map((s, i) => [s, scores[i]])) }).state;
  assert.deepEqual(ohHell.outcome(last([30, 0, 0, 0]))!.winners, ['s0']);
  const shared = last([9, 10, 0, 0]);
  assert.deepEqual(ohHell.outcome(shared), { winners: ['s0', 's1'], scores: { s0: 20, s1: 20, s2: 10, s3: 0 } });
  assert.deepEqual(ohHell.activeSeats(shared), []);
  assert.match(refused(shared, 's0', card('AD')), /over/);
});

test('no bid and no card can be taken back', () => {
  let st = fresh();
  const r = createRng('no-undo');
  for (let i = 0; i < 70 && !ohHell.outcome(st); i++) {
    const [seat] = ohHell.activeSeats(st);
    const legal = ohHell.getLegalMoves(st, seat);
    const res = ok(st, seat, legal[r.int(legal.length)]);
    assert.equal(res.reveal, true, `move ${i}`);
    st = res.state;
  }
});

test('nobody sees another hand or the cards not dealt', () => {
  const st = fresh();
  for (const viewer of [...SEATS, null]) {
    const text = JSON.stringify(view(st, viewer));
    const secret = [...st.zones.stock, ...SEATS.filter((s) => s !== viewer).flatMap((s) => st.zones[`hand:${s}`])];
    for (const c of secret) assert.ok(!text.includes(`"${c}"`), `${c} reached ${viewer}`);
    assert.deepEqual([...ohHell.secretsFor!(st, viewer)].sort(), [...secret].sort());
  }
});

test('a host accepts the options as declared', () => assert.equal(optionsProblem(ohHell.options, ohHell.minSeats, ohHell.maxSeats), null));

test('every malformed move is refused with a reason and never throws', () => {
  const st = fresh();
  for (const move of [null, undefined, 'bid', 7, [], {}, { kind: 'jump' }, { kind: 'bid' }, bid(8), bid(-1), bid(1.5), { kind: 'bid', tricks: '3' }, { kind: 'play' }, card('ZZ')]) assert.ok(refused(st, 's0', move).length > 8);
  assert.match(refused(st, 's9', bid(1)), /not seated/);
});

test('random matches with every pair of options leak nothing, replay the same and never stick', async () => {
  const { runs } = optionRuns(ohHell);
  const { problems, moves } = await admit(hostOf(ohHell as unknown as Game), SEATS, { matches: runs.length, moves: 400, runs });
  assert.deepEqual(problems.map(describeProblem), []);
  assert.ok(moves > 1000);
});
