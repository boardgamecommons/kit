import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, createRng, describeProblem, hostOf, optionRuns, optionsProblem, type Game } from '@boardgamecommons/core';
import spades, { type State, type View } from '../src/index.ts';
import { sideResult } from '../src/score.ts';

const SEATS = ['s0', 's1', 's2', 's3'];
const rng = createRng('spades-test');
const fresh = (options?: Record<string, string | boolean>) => spades.setup({ seats: SEATS, rng: createRng('base'), options });
const view = (st: State, seat: string | null) => spades.projectView(st, seat) as View;

/** A play-phase state built from the cards each seat holds; `trick` is led by `leader`. */
function play(hands: Record<string, string[]>, over: Partial<State> & { trick?: string[]; won?: Record<string, string[]> } = {}): State {
  const { trick = [], won = {}, ...rest } = over;
  const zones: State['zones'] = { trick };
  for (const s of SEATS) [zones[`hand:${s}`], zones[`won:${s}`]] = [hands[s] ?? [], won[s] ?? []];
  return { ...fresh(), phase: 'play', bids: { s0: 3, s1: 3, s2: 3, s3: 3 }, tricksDone: 1, ...rest, zones };
}
function ok(st: State, seat: string, move: object) {
  const res = spades.applyMove(st, seat, move as never, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = spades.applyMove(st, seat, move as never, rng);
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const card = (c: string) => ({ kind: 'play', card: c });
const bid = (n: number) => ({ kind: 'bid', tricks: n });

test('partners sit across from each other, and nobody sees another hand, a partner’s included', () => {
  const st = fresh();
  assert.deepEqual(spades.teams!(st), { s0: 'Gold', s1: 'Silver', s2: 'Gold', s3: 'Silver' });
  assert.equal(new Set(SEATS.flatMap((s) => view(st, s).hand)).size, 52);
  for (const viewer of [...SEATS, null]) {
    const text = JSON.stringify(view(st, viewer));
    for (const s of SEATS.filter((x) => x !== viewer)) for (const c of st.zones[`hand:${s}`]) assert.ok(!text.includes(`"${c}"`), `${c} of ${s} reached ${viewer}`);
  }
  assert.equal(spades.teamChat, undefined, 'partners may not talk in private');
});

test('everyone bids once in turn, then the same seat leads; nobody plays before that', () => {
  let st = fresh();
  assert.match(refused(st, 's0', card(view(st, 's0').hand[0])), /until everyone has bid/);
  assert.match(refused(st, 's1', bid(3)), /not your turn to bid/);
  for (const [i, s] of SEATS.entries()) {
    assert.deepEqual(spades.activeSeats(st), [s]);
    assert.equal(spades.getLegalMoves(st, s).length, 14);
    st = ok(st, s, bid(i)).state;
  }
  assert.deepEqual(view(st, null).bids, { s0: 0, s1: 1, s2: 2, s3: 3 });
  assert.equal(st.phase, 'play');
  assert.deepEqual(spades.activeSeats(st), ['s0']);
  assert.match(refused(st, 's0', bid(2)), /Bidding is over/);
});

test('without nil the lowest bid is one', () => {
  const st = fresh({ nil: false });
  assert.match(refused(st, 's0', bid(0)), /without nil/);
  assert.equal(spades.getLegalMoves(st, 's0').length, 13);
});

test('follow suit, and spades wait until they are broken', () => {
  const led = play({ s1: ['3D', '9D', 'AS'] }, { trick: ['5D'], leader: 's0' });
  assert.equal(refused(led, 's1', card('AS')), 'You must follow suit: play a diamond.');
  assert.equal(refused(led, 's1', card('KS')), 'You do not hold the king of spades.');
  assert.equal(refused(play({ s0: ['2S', '3C'] }, { leader: 's0' }), 's0', card('2S')), 'Spades have not been broken yet.');
  ok(play({ s0: ['2S', '3C'] }, { leader: 's0', broken: true }), 's0', card('2S'));
  ok(play({ s0: ['2S', '3S'] }, { leader: 's0' }), 's0', card('2S'));
  assert.equal(ok(play({ s1: ['2S', '3C'] }, { trick: ['5D'], leader: 's0' }), 's1', card('2S')).state.broken, true);
});

test('the highest spade takes the trick, and its player leads the next', () => {
  let st = play({ s0: ['AD', '2C'], s1: ['2S', '3C'], s2: ['3S', '4C'], s3: ['KD', '5C'] }, { leader: 's0' });
  for (const [s, c] of [['s0', 'AD'], ['s1', '2S'], ['s2', '3S'], ['s3', 'KD']]) st = ok(st, s, card(c)).state;
  assert.equal(st.lastTrick!.winner, 's2');
  assert.deepEqual(spades.activeSeats(st), ['s2']);
  assert.equal(view(st, null).taken.s2, 1);
});

test('scoring: bids, bags, the penalty at ten bags, and nil', () => {
  const s = (bids: number[], taken: number[], bags = 0, penalties = true) => {
    const { points, bags: after } = sideResult(bids, taken, bags, penalties);
    return [points, after];
  };
  assert.deepEqual(s([4, 3], [4, 3]), [70, 0]);
  assert.deepEqual(s([4, 3], [6, 3]), [72, 2]);
  assert.deepEqual(s([4, 3], [3, 3]), [-70, 0]);
  assert.deepEqual(s([4, 3], [6, 3], 9), [72 - 100, 1]);
  assert.deepEqual(s([4, 3], [6, 3], 9, false), [72, 11]);
  assert.deepEqual(s([0, 4], [0, 4]), [140, 0], 'nil holds');
  assert.deepEqual(s([0, 4], [2, 4]), [40 - 100 + 2, 2], 'a failed nil’s tricks are bags');
  assert.deepEqual(s([0, 4], [2, 3]), [-40 - 100 + 2, 2], 'and never help the partner');
  assert.deepEqual(s([0, 0], [0, 0]), [200, 0]);
  assert.deepEqual(s([0, 0], [1, 0]), [1, 1]);
});

const lastTrick = { s0: ['AC'], s1: ['2C'], s2: ['3C'], s3: ['4C'] };
/** Plays the thirteenth trick, which s0 takes. The twelve before went three to each seat. */
function finish(over: Partial<State>) {
  const won = Object.fromEntries(SEATS.map((s) => [s, Array(12).fill('2D')]));
  let st = play(lastTrick, { tricksDone: 12, leader: 's0', won, ...over });
  let res = ok(st, 's0', card('AC'));
  for (const [s, c] of [['s1', '2C'], ['s2', '3C'], ['s3', '4C']]) res = ok((st = res.state), s, card(c));
  return res;
}

test('a finished hand is scored and the next is dealt to the left', () => {
  const res = finish({ scores: { Gold: 100, Silver: 40 } });
  assert.deepEqual(res.state.scores, { Gold: 161, Silver: 100 });
  assert.deepEqual(res.state.bags, { Gold: 1, Silver: 0 });
  assert.equal(res.reveal, true);
  assert.equal(res.state.phase, 'bid');
  assert.deepEqual(spades.activeSeats(res.state), ['s1']);
  assert.equal(view(res.state, null).dealer, 's0');
});

test('the game ends when a pair reaches the target or sinks as far below nothing, and a tie plays on', () => {
  const won = (st: State) => spades.outcome(st);
  assert.deepEqual(won(finish({ scores: { Gold: 450, Silver: 300 } }).state), { winners: ['s0', 's2'], teamScores: { Gold: 511, Silver: 360 } });
  assert.equal(won(finish({ scores: { Gold: 430, Silver: 300 } }).state), null);
  const both = finish({ scores: { Gold: 440, Silver: 480 } }).state;
  assert.deepEqual(won(both)!.winners, ['s1', 's3'], 'the higher of two past the target wins');
  assert.equal(won(finish({ scores: { Gold: 449, Silver: 450 } }).state), null, 'level at 510');
  const sunk = finish({ bids: { s0: 6, s1: 3, s2: 6, s3: 3 }, scores: { Gold: -400, Silver: 0 } }).state;
  assert.deepEqual(won(sunk), { winners: ['s1', 's3'], teamScores: { Gold: -520, Silver: 60 } });
  assert.deepEqual(spades.activeSeats(sunk), []);
  assert.match(refused(sunk, 's0', card('2C')), /over/);
});

test('no bid and no card can be taken back, so a partner never sees one that was not meant', () => {
  let st = fresh();
  const r = createRng('no-undo');
  for (let i = 0; i < 70 && !spades.outcome(st); i++) {
    const [seat] = spades.activeSeats(st);
    const legal = spades.getLegalMoves(st, seat);
    const res = ok(st, seat, legal[r.int(legal.length)]);
    assert.equal(res.reveal, true, `move ${i}`);
    st = res.state;
  }
});

test('a host accepts the options as declared', () => assert.equal(optionsProblem(spades.options, spades.minSeats, spades.maxSeats), null));

test('every malformed move is refused with a reason and never throws', () => {
  const st = fresh();
  for (const move of [null, undefined, 'bid', 7, [], {}, { kind: 'jump' }, { kind: 'bid' }, bid(14), bid(-1), bid(1.5), { kind: 'bid', tricks: '3' }, { kind: 'play' }, card('ZZ')]) assert.ok(refused(st, 's0', move).length > 8);
});

test('random matches with every pair of options leak nothing, replay the same and never stick', async () => {
  const { runs } = optionRuns(spades);
  const { problems, moves } = await admit(hostOf(spades as unknown as Game), SEATS, { matches: runs.length, moves: 400, runs });
  assert.deepEqual(problems.map(describeProblem), []);
  assert.ok(moves > 1000);
});
