import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { admit, createRng, describeProblem, hostOf, optionRuns, optionsProblem, type Game } from '@boardgamecommons/core';
import bridge, { type LastTrick, type State, type View } from '../src/index.ts';
import { BIDS, LONGEST, TEAMS, boardVulnerable, duplicate, honours, penalty, rubber } from '../src/score.ts';
import { PACK, SEATS, playing } from './hidden.ts';

type Options = Record<string, string>;
const [NS, EW] = TEAMS;
const rng = createRng('bridge-test');
const fresh = (options?: Options) => bridge.setup({ seats: SEATS, rng: createRng('base'), options });
const view = (st: State, seat: string | null) => bridge.projectView(st, seat) as View;
function ok(st: State, seat: string, move: object) {
  const res = bridge.applyMove(st, seat, move as never, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = bridge.applyMove(st, seat, move as never, rng);
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const card = (c: string) => ({ kind: 'play', card: c });
/** The state after these calls, each by whoever is next. */
const after = (st: State, ...calls: string[]) => calls.reduce((s, call) => ok(s, bridge.activeSeats(s)[0], { kind: 'call', call }).state, st);

// Every score in Richard Pavlicek's "Bridge Scores", www.rpbridge.net/2y67.htm. A row of `made`: level, suits, level reached, then the points when not
// vulnerable and vulnerable, plain, doubled and redoubled. A row of `down` is for one trick short, then two, and so on.
const PRINTED = JSON.parse(readFileSync(new URL('./scores.json', import.meta.url), 'utf8')) as { made: [number, string, number, ...number[]][]; down: number[][] };
const COLUMNS = ([1, 2, 4] as const).flatMap((doubled) => [false, true].map((vulnerable) => ({ doubled, vulnerable })));

test('every contract scores as in a published duplicate table: made with any overtricks, or down any number, doubled, redoubled and vulnerable', () => {
  const seen = new Set<string>();
  for (const [level, suits, reached, ...points] of PRINTED.made)
    for (const suit of suits)
      COLUMNS.forEach(({ doubled, vulnerable }, i) => {
        assert.equal(duplicate({ bid: `${level}-${suit}`, doubled }, vulnerable, reached + 6), points[i], `${level}${suit} ${doubled} ${vulnerable} made ${reached}`);
        seen.add(`${level}-${suit}:${doubled}:${vulnerable}:${reached + 6}`);
      });
  for (const bid of BIDS)
    PRINTED.down.forEach((points, k) => {
      const taken = Number(bid[0]) + 6 - (k + 1);
      if (taken < 0) return;
      COLUMNS.forEach(({ doubled, vulnerable }, i) => {
        assert.equal(-duplicate({ bid, doubled }, vulnerable, taken), points[i], `${bid} ${doubled} ${vulnerable} down ${k + 1}`);
        seen.add(`${bid}:${doubled}:${vulnerable}:${taken}`);
      });
    });
  // 35 contracts, 14 results, 6 columns: nothing was left out.
  assert.equal(seen.size, 35 * 14 * 6);
});

test('rubber bridge counts the bid towards a game and everything else above the line', () => {
  const at = (bid: string, doubled: 1 | 2 | 4, vulnerable: boolean, taken: number) => rubber({ bid, doubled }, vulnerable, taken);
  assert.deepEqual(at('2-S', 1, false, 10), { below: 60, above: 60, against: 0 });
  assert.deepEqual(at('3-N', 1, true, 9), { below: 100, above: 0, against: 0 });
  assert.deepEqual(at('2-H', 2, true, 9), { below: 120, above: 250, against: 0 });
  assert.deepEqual(at('1-N', 4, false, 8), { below: 160, above: 300, against: 0 });
  assert.deepEqual(at('6-C', 1, true, 12), { below: 120, above: 750, against: 0 });
  assert.deepEqual(at('7-N', 1, false, 13), { below: 220, above: 1000, against: 0 });
  assert.deepEqual(at('4-S', 2, true, 7), { below: 0, above: 0, against: 800 });
  assert.equal(penalty(1, true, 3), 300);
  const top = (s: string) => ['A', 'K', 'Q', 'J', '10'].map((r) => r + s);
  assert.equal(honours(top('H'), 'H'), 150);
  assert.equal(honours([...top('H').slice(1), '2H'], 'H'), 100);
  assert.equal(honours([...top('H').slice(2), '2H'], 'H'), 0);
  assert.equal(honours(top('H'), 'S'), 0);
  assert.equal(honours(['AC', 'AD', 'AH', 'AS'], null), 150);
  assert.equal(honours([...top('H'), 'AC', 'AD'], null), 0);
});

test('vulnerability follows the sixteen boards, and the deal goes round from North', () => {
  // None, North–South, East–West, both; then the same a step on, as on the boards of a set.
  const printed = 'O N E B N E B O E B O N B O N E'.split(' ').map((c) => ({ O: [], N: [NS], E: [EW], B: [NS, EW] })[c]!);
  assert.deepEqual(printed.map((_, n) => boardVulnerable(n)), printed);
  assert.deepEqual(boardVulnerable(16), []);
  const st = fresh();
  assert.deepEqual([view(st, 's0').dealer, bridge.activeSeats(st), view(st, 's0').sides], ['s2', ['s2'], { s0: NS, s1: EW, s2: NS, s3: EW }]);
});

test('thirteen cards each, seen by nobody else, and four seats only', () => {
  const st = fresh();
  assert.deepEqual(SEATS.map((s) => st.zones[`hand:${s}`].length), [13, 13, 13, 13]);
  assert.equal(new Set(Object.values(st.zones).flat()).size, 52);
  for (const s of SEATS) assert.deepEqual([...view(st, s).hand].sort(), [...st.zones[`hand:${s}`]].sort());
  assert.deepEqual(view(st, null).hand, []);
  for (const n of [2, 3, 5]) assert.throws(() => bridge.setup({ seats: SEATS.concat('s4').slice(0, n), rng }), /four seats/);
});

test('bids rise, a double needs a bid by the other pair, and a redouble needs a double', () => {
  let st = after(fresh(), 'pass', '1-H');
  assert.match(refused(st, 's0', { kind: 'call', call: '1-D' }), /higher/);
  assert.match(refused(st, 's0', { kind: 'call', call: '1-H' }), /higher/);
  assert.match(refused(st, 's0', { kind: 'call', call: 'redouble' }), /doubled your side/);
  assert.match(refused(st, 's1', { kind: 'call', call: 'pass' }), /not your turn/);
  assert.match(refused(st, 's0', card(st.zones['hand:s0'][0])), /auction is over/);
  assert.match(refused(st, 's0', { kind: 'call', call: '8-H' }), /not a call/);
  st = after(st, 'double');
  assert.match(refused(st, 's1', { kind: 'call', call: 'double' }), /double only a bid by the other pair/);
  st = after(st, 'redouble');
  assert.deepEqual(bridge.getLegalMoves(st, 's2').filter((m) => m.kind === 'call' && !BIDS.includes(m.call)), [{ kind: 'call', call: 'pass' }]);
  // A new bid wipes the redouble out.
  st = after(st, '1-S');
  assert.ok(bridge.getLegalMoves(st, 's3').some((m) => m.kind === 'call' && m.call === 'double'));
});

test('three passes end the auction, and the first of the pair to name the suit is declarer', () => {
  // s2 deals. s2 names hearts first and s0 raises: s2 plays, s0 is dummy, and s3 leads.
  let st = after(fresh(), '1-H', 'pass', '4-H', 'double', 'pass', 'pass', 'redouble', 'pass', 'pass');
  assert.equal(st.phase, 'bid');
  const res = ok(st, 's3', { kind: 'call', call: 'pass' });
  st = res.state;
  assert.deepEqual([st.phase, st.declarer, view(st, null).dummy, st.leader, st.contract], ['play', 's2', 's0', 's3', { bid: '4-H', doubled: 4 }]);
  assert.deepEqual(res.events.at(-1), { type: 'bridge.contract', declarer: 's2', dummy: 's0', bid: '4-H', doubled: 4 });
  // The other pair naming the same suit first changes nothing.
  assert.equal(after(fresh(), '1-S', '2-S', 'pass', 'pass', 'pass').declarer, 's3');
});

test('dummy goes down after the first card is led and not before, and declarer plays its cards', () => {
  let st = after(fresh(), '1-N', 'pass', 'pass', 'pass');
  assert.deepEqual(SEATS.map((s) => view(st, s).shown), [null, null, null, null]);
  assert.deepEqual(bridge.activeSeats(st), ['s3']);
  const dummy = [...st.zones['hand:s0']];
  st = ok(st, 's3', bridge.getLegalMoves(st, 's3')[0]).state;
  for (const s of [...SEATS, null]) assert.deepEqual([...view(st, s).shown!].sort(), [...dummy].sort());
  assert.deepEqual([bridge.activeSeats(st), view(st, null).turn], [['s2'], 's0']);
  assert.deepEqual(bridge.getLegalMoves(st, 's0'), []);
  assert.match(refused(st, 's0', card(dummy[0])), /You are dummy/);
  const moves = bridge.getLegalMoves(st, 's2');
  assert.ok(moves.length > 0 && moves.every((m) => m.kind === 'play' && dummy.includes(m.card)));
  assert.match(refused(st, 's2', card(st.zones['hand:s2'][0])), /Dummy does not hold/);
  st = ok(st, 's2', moves[0]).state;
  assert.deepEqual([bridge.activeSeats(st), view(st, null).shown!.length], [['s1'], 12]);
});

test('suits must be followed, by dummy too, and the best trump or the best of the suit led wins', () => {
  const st = playing(fresh(), '1-S', 's0', { s0: ['2S', '3D'], s1: ['5H', '9C'], s2: ['7H', 'AC'], s3: ['KH', '2C'] });
  let next = ok(st, 's1', card('5H')).state;
  assert.match(refused(next, 's0', card('AC')), /Dummy must follow suit: play a heart/);
  next = ok(next, 's0', card('7H')).state;
  assert.match(refused(next, 's3', card('2C')), /You must follow suit: play a heart/);
  next = ok(next, 's3', card('KH')).state;
  const res = ok(next, 's0', card('2S'));
  assert.deepEqual(res.events.at(-1), { type: 'bridge.trick-won', seat: 's0', cards: ['5H', '7H', 'KH', '2S'], by: ['s1', 's2', 's3', 's0'] });
  assert.equal(res.state.leader, 's0');
  // The same trick without trumps goes to the king.
  const plain = ['5H', '7H', 'KH', '2S'].reduce<State>((s, c) => ok(s, bridge.activeSeats(s)[0], card(c)).state, { ...st, contract: { bid: '1-N', doubled: 1 as const } });
  assert.equal(plain.leader, 's3');
});

test('no call and no card can be taken back', () => {
  let st = after(fresh(), 'pass');
  while (!bridge.outcome(st) && st.handNo < 1) {
    const [seat] = bridge.activeSeats(st);
    const res = ok(st, seat, bridge.computeBotMove(st, seat, rng, 'easy'));
    assert.equal(res.reveal, true);
    st = res.state;
  }
});

/** Twelve tricks nobody asks about: the first `n` to `winner`, and the rest to `other`. Every card but the last four is in one of them. */
function tricksOf(last: string[], n: number, winner: string, other: string): LastTrick[] {
  const rest = PACK.filter((c) => !last.includes(c));
  return Array.from({ length: 12 }, (_, i) => ({ cards: SEATS.map((seat, k) => ({ seat, card: rest[i * 4 + k] })), winner: i < n ? winner : other }));
}
/** The end of a hand: s0 is in `bid`, has `n` of twelve tricks, and s1 leads the last, which s0 trumps or wins. */
function lastTrick(bid: string, n: number, over: Partial<State> = {}, options?: Options) {
  const last = ['2H', '3H', '4H', 'AH'];
  let st = playing(fresh(options), bid, 's0', { s1: [last[0]], s2: [last[1]], s3: [last[2]], s0: [last[3]] }, { played: tricksOf(last, n, 's0', 's1'), ...over });
  for (const [seat, c] of [['s1', '2H'], ['s0', '3H'], ['s3', '4H']]) st = ok(st, seat, card(c)).state;
  const res = ok(st, 's0', card('AH'));
  return { state: res.state, result: res.state.results.at(-1)!, events: res.events };
}

test('a finished hand is scored, laid open for everyone, and the next waits until all four are ready', () => {
  const { state, result } = lastTrick('4-H', 9, { vulnerable: [NS] });
  assert.deepEqual([result.taken, result.points, state.scores, state.phase], [10, { [NS]: 620, [EW]: 0 }, { [NS]: 620, [EW]: 0 }, 'review']);
  for (const s of [...SEATS, null]) {
    const { hands, tricks } = view(state, s).review!;
    assert.deepEqual([Object.values(hands).map((h) => h.length), tricks.length], [[13, 13, 13, 13], 13]);
    assert.equal(new Set(Object.values(hands).flat()).size, 52);
  }
  assert.deepEqual(bridge.activeSeats(state), SEATS);
  let st = state;
  for (const s of ['s2', 's0', 's3']) st = ok(st, s, { kind: 'next' }).state;
  assert.match(refused(st, 's0', { kind: 'next' }), /You are ready/);
  assert.deepEqual([st.handNo, bridge.activeSeats(st)], [0, ['s1']]);
  const { state: next, events } = ok(st, 's1', { kind: 'next' });
  assert.deepEqual([next.handNo, next.phase, next.played, view(next, null).review, view(next, null).dealer], [1, 'bid', [], null, 's3']);
  assert.deepEqual(events.at(-1), { type: 'bridge.deal', hand: 2, dealer: 's3', vulnerable: [NS] });
});

test('a contract that fails scores for the other pair, and a hand everyone passes for nobody', () => {
  assert.deepEqual(lastTrick('4-H', 6, { contract: { bid: '4-H', doubled: 2 } }).result.points, { [NS]: 0, [EW]: 500 });
  const out = after(fresh(), 'pass', 'pass', 'pass', 'pass');
  assert.deepEqual([out.phase, out.results[0].contract, out.scores], ['review', null, { [NS]: 0, [EW]: 0 }]);
});

test('duplicate ends after its hands: the higher score wins, and a level score is shared', () => {
  for (const [hands, n] of [['four', 4], ['eight', 8], ['sixteen', 16]] as const) {
    const { state } = lastTrick('3-N', 8, { handNo: n - 1, scores: { [NS]: 0, [EW]: 500 } }, { hands });
    assert.deepEqual([state.phase, state.won], ['over', [EW]]);
    assert.deepEqual(bridge.outcome(state)!.winners, ['s1', 's3']);
    assert.deepEqual(bridge.activeSeats(state), []);
  }
  assert.deepEqual(lastTrick('3-N', 8, { handNo: 3, scores: { [NS]: 0, [EW]: 400 } }).state.won, [NS, EW]);
  assert.match(refused(lastTrick('3-N', 8, { handNo: 3 }).state, 's0', { kind: 'next' }), /game is over/);
});

const RUBBER = { scoring: 'rubber' };
test('a rubber: part scores add up to a game, a game wipes the other side’s part score, and makes a pair vulnerable', () => {
  const part = lastTrick('2-H', 7, { below: { [NS]: 40, [EW]: 60 } }, RUBBER);
  assert.deepEqual([part.state.games, part.state.below], [{ [NS]: 1, [EW]: 0 }, { [NS]: 0, [EW]: 0 }]);
  assert.deepEqual(part.result.points, { [NS]: 60, [EW]: 0 });
  let st = part.state;
  for (const s of SEATS) st = ok(st, s, { kind: 'next' }).state;
  assert.deepEqual(st.vulnerable, [NS]);
  const short = lastTrick('2-H', 7, {}, RUBBER);
  assert.deepEqual([short.state.games[NS], short.state.below[NS], short.result.below], [0, 60, 60]);
});

test('two games win a rubber: 700 if the others have none and 500 if they have one, and the higher total wins', () => {
  const win = (games: State['games'], scores = { [NS]: 0, [EW]: 0 }) => lastTrick('3-N', 8, { games, scores }, RUBBER);
  const [quick, slow] = [win({ [NS]: 1, [EW]: 0 }), win({ [NS]: 1, [EW]: 1 })];
  assert.deepEqual([quick.result.bonus, quick.result.points[NS], quick.state.won], [{ side: NS, points: 700 }, 800, [NS]]);
  assert.deepEqual([slow.result.bonus, slow.result.points[NS]], [{ side: NS, points: 500 }, 600]);
  assert.deepEqual(win({ [NS]: 1, [EW]: 1 }, { [NS]: 0, [EW]: 900 }).state.won, [EW]);
});

test('honours are paid to whoever was dealt them, defenders included', () => {
  const last = ['2S', '3S', '4S', 'AS'];
  const rest = PACK.filter((c) => !last.includes(c));
  const top = ['AH', 'KH', 'QH', 'JH', '10H'];
  const others = rest.filter((c) => !top.includes(c));
  const played = Array.from({ length: 12 }, (_, i) => ({ winner: 's0', cards: SEATS.map((seat, k) => ({ seat, card: k === 1 && i < 5 ? top[i] : others.pop()! })) }));
  let st = playing(fresh(RUBBER), '1-H', 's0', { s1: ['2S'], s2: ['3S'], s3: ['4S'], s0: ['AS'] }, { played });
  for (const [seat, c] of [['s1', '2S'], ['s0', '3S'], ['s3', '4S'], ['s0', 'AS']]) st = ok(st, seat, card(c)).state;
  assert.deepEqual(st.results[0].honours, [{ seat: 's1', points: 150 }]);
  assert.equal(st.results[0].points[EW], 150);
  assert.deepEqual(lastTrick('4-H', 9).result.honours, [], 'duplicate has no honours');
});

test('a rubber nobody has won after 24 hands stops, with 300 for the only game and 100 for the only part score', () => {
  const stop = (over: Partial<State>) => lastTrick('1-H', 0, { handNo: LONGEST - 1, ...over }, RUBBER);
  const none = { [NS]: 0, [EW]: 0 };
  assert.deepEqual(stop({ games: { [NS]: 1, [EW]: 0 } }).result.bonus, { side: NS, points: 300 });
  assert.deepEqual(stop({ games: { [NS]: 1, [EW]: 0 }, below: { [NS]: 40, [EW]: 0 } }).result.bonus, { side: NS, points: 400 });
  assert.deepEqual(stop({ below: { [NS]: 0, [EW]: 60 } }).result.bonus, { side: EW, points: 100 });
  const split = stop({ games: { [NS]: 1, [EW]: 0 }, below: { [NS]: 0, [EW]: 60 } });
  assert.equal(split.result.points[NS], 300);
  assert.equal(split.result.points[EW], 300 + 100, 'six down, and the part score');
  assert.equal(stop({ games: { [NS]: 1, [EW]: 1 }, below: none }).result.bonus, null);
  assert.equal(stop({}).state.phase, 'over');
});

test('nothing that isn’t a move gets through, and every refusal says why', () => {
  const st = fresh();
  for (const bad of [null, 1, 'pass', [], {}, { kind: 'call' }, { kind: 'call', call: 1 }, { kind: 'call', call: 'pass', card: '2C' }, { kind: 'play', card: '1C' }, { kind: 'play' }, { kind: 'next', x: 1 }, { kind: 'swap' }]) assert.ok(refused(st, 's2', bad).length > 10);
  assert.match(refused(st, 's9', { kind: 'call', call: 'pass' }), /not seated/);
  assert.match(refused(st, 's2', { kind: 'next' }), /not over/);
});

test('the game is fit to publish, with every option', async () => {
  assert.equal(optionsProblem(bridge.options, bridge.minSeats, bridge.maxSeats), null);
  const { runs } = optionRuns(bridge);
  assert.ok(runs.length > 3);
  const { problems, moves } = await admit(hostOf(bridge as unknown as Game), SEATS, { matches: runs.length, moves: 400, runs });
  assert.deepEqual(problems.map(describeProblem), []);
  assert.ok(moves > 1000);
});
