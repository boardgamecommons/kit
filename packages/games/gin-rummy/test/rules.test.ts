import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, createRng, describeProblem, hostOf, optionRuns, optionsProblem, type Game } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import gin, { type Move, type State, type View } from '../src/index.ts';
import { redealt, unseenBy } from './hidden.ts';

const seats = ['s0', 's1'];
type Applied = ReturnType<typeof gin.applyMove>;
const cards = (s: string) => s.split(' ').filter(Boolean);
const fresh = (options?: Record<string, number | boolean>, seed = 'base') => gin.setup({ seats, rng: createRng(seed), options });
const view = (st: State, seat: string | null) => gin.projectView(st, seat) as View;

/** A hand in play with it on s0, who dealt. Cards not named are in the stock. */
function table(s0: string, s1: string, over: Partial<State> & { pile?: string; stock?: number } = {}): State {
  const { pile = 'KC', stock, ...rest } = over;
  const zones: State['zones'] = { 'hand:s0': cards(s0), 'hand:s1': cards(s1), pile: cards(pile), laid: [], stock: [] };
  const used = Object.values(zones).flat();
  assert.equal(new Set(used).size, used.length, 'a card is in two places');
  zones.stock = playingCards.ids.filter((c) => !used.includes(c)).slice(0, stock);
  // One turn each has gone by, so the first upcard is behind them.
  const turns = [{ seat: 's1', offered: null, took: false, threw: 'KC' }];
  return { ...fresh(), phase: 'discard', dealer: 's0', turn: 's0', limit: 10, turns, ...rest, zones };
}
function ok(st: State, seat: string, move: Move) {
  const res = gin.applyMove(st, seat, move, createRng('move'));
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = gin.applyMove(st, seat, move as Move, createRng('move'));
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const kinds = (st: State, seat: string) => [...new Set(gin.getLegalMoves(st, seat).map((m) => m.kind))];
const knock = (card: string): Move => ({ kind: 'knock', card });
const discard = (card: string): Move => ({ kind: 'discard', card });
const lay = (card: string, meld: number): Move => ({ kind: 'lay', card, meld });

test('the deal: ten cards each, one turned up, and the non-dealer is asked first', () => {
  const st = fresh();
  const other = seats.find((s) => s !== st.dealer)!;
  assert.deepEqual([st.zones['hand:s0'].length, st.zones['hand:s1'].length, st.zones.pile.length, st.zones.stock.length], [10, 10, 1, 31]);
  assert.deepEqual(gin.activeSeats(st), [other]);
  assert.deepEqual(kinds(st, other), ['take', 'pass']);
  assert.match(refused(st, other, { kind: 'draw' }), /or pass/);
  assert.match(refused(st, st.dealer, { kind: 'take' }), /not your turn/);
  const dealers = new Set(Array.from({ length: 20 }, (_, i) => fresh({}, `dealer:${i}`).dealer));
  assert.equal(dealers.size, 2, 'the first dealer is random');
});

test('if both pass on the first card, the non-dealer draws from the stock', () => {
  let st = fresh();
  const [dealer, other] = [st.dealer, seats.find((s) => s !== st.dealer)!];
  st = ok(st, other, { kind: 'pass' }).state;
  assert.deepEqual([st.phase, st.turn], ['offer', dealer]);
  const taken = ok(st, dealer, { kind: 'take' }).state;
  assert.deepEqual([taken.phase, taken.turn, taken.known[dealer]], ['discard', dealer, st.zones.pile]);
  st = ok(st, dealer, { kind: 'pass' }).state;
  assert.deepEqual([st.phase, st.turn, kinds(st, other)], ['draw', other, ['draw']]);
  assert.match(refused(st, other, { kind: 'take' }), /both passed/);
  st = ok(st, other, { kind: 'draw' }).state;
  st = ok(st, other, discard(st.zones[`hand:${other}`][0])).state;
  assert.deepEqual(kinds(st, dealer), ['take', 'draw'], 'the next turn is an ordinary one');
});

test('a card taken from the discards may not go straight back, but may on a later turn', () => {
  let st = ok(table('AC 3C 5C 7C 9C JC AD 3D 5D 7D', 'AH 3H 5H 7H 9H JH AS 3S 5S 7S', { phase: 'draw' }), 's0', { kind: 'take' }).state;
  assert.match(refused(st, 's0', discard('KC')), /just taken/);
  assert.ok(!gin.getLegalMoves(st, 's0').some((m) => 'card' in m && m.card === 'KC'));
  st = ok(st, 's0', discard('JC')).state;
  assert.deepEqual(st.known.s0, ['KC']);
  st = ok(ok(st, 's1', { kind: 'draw' }).state, 's1', discard('JH')).state;
  st = ok(ok(st, 's0', { kind: 'draw' }).state, 's0', discard('KC')).state;
  assert.deepEqual(st.known.s0, []);
  assert.match(refused(st, 's0', discard('AC')), /not your turn/);
  assert.match(refused(st, 's1', discard('AH')), /Take a card first/);
});

test('a knock needs ten points of deadwood or less after the discard', () => {
  const st = table('4C 5C 6C 9C 9D 9H AS 3D 6H 8D QS', '2C 2D 2H 5H 6S 8H 10H JD QD KD');
  assert.deepEqual(gin.getLegalMoves(st, 's0').filter((m) => m.kind === 'knock'), [], 'without the queen that is 18');
  assert.match(refused(st, 's0', knock('QS')), /18 points of deadwood/);
  const near = table('4C 5C 6C 9C 9D 9H AS 3D 6H 2S QS', '2C 2D 2H 5H 6S 8H 10H JD QD KD');
  assert.match(refused(near, 's0', knock('QS')), /12 points/);
  const may = table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '2C 2D 2H 5H 6S 8H 10H JD QD KD');
  assert.deepEqual(gin.getLegalMoves(may, 's0').filter((m) => m.kind === 'knock'), [knock('QS')], 'exactly ten');
});

test('a knock: the rival lays off, then the difference goes to the knocker', () => {
  const st = table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '3C 9S 2D 2H 5H 6S 8H 10H JD QD');
  let res = ok(st, 's0', knock('QS'));
  assert.equal(res.reveal, true);
  assert.deepEqual([res.state.phase, res.state.turn], ['layoff', 's1']);
  assert.deepEqual(res.state.knock!.deadwood, 10);
  const [run, set] = ['4C', '9C'].map((c) => res.state.knock!.melds.findIndex((m) => m.includes(c)));
  assert.deepEqual(gin.getLegalMoves(res.state, 's1'), [...[lay('3C', run), lay('9S', set)].sort((a, b) => (a as { meld: number }).meld - (b as { meld: number }).meld), { kind: 'done' }]);
  assert.match(refused(res.state, 's1', lay('3C', set)), /does not fit/);
  assert.match(refused(res.state, 's1', lay('3C', 7)), /no such meld/);
  assert.match(refused(res.state, 's1', lay('4H', run)), /do not hold/);
  assert.match(refused(res.state, 's0', { kind: 'done' }), /not your turn/);
  const early = ok(res.state, 's1', { kind: 'done' }).state;
  assert.equal(early.scores.s0, 3 + 9 + 2 + 2 + 5 + 6 + 8 + 10 + 10 + 10 - 10, 'what was not laid off counts');
  res = ok(res.state, 's1', lay('3C', run));
  assert.deepEqual(res.state.knock!.melds[run], cards('3C 4C 5C 6C'));
  assert.equal(res.state.phase, 'layoff');
  res = ok(res.state, 's1', lay('9S', set));
  assert.equal(res.state.phase, 'show', 'nothing else fits, so it is counted');
  assert.deepEqual(res.state.scores, { s0: 43, s1: 0 });
  assert.deepEqual([res.state.result!.how, res.state.result!.points, res.state.result!.bonus, res.state.result!.laid], ['knock', 43, 0, ['3C', '9S']]);
});

test('a card laid off can make room for the next', () => {
  const st = table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '2C 3C 5H 6S 8H 10H JD QD KD 7H');
  let next = ok(st, 's0', knock('QS')).state;
  const run = next.knock!.melds.findIndex((m) => m.includes('4C'));
  assert.deepEqual(gin.getLegalMoves(next, 's1'), [lay('3C', run), { kind: 'done' }]);
  next = ok(next, 's1', lay('3C', run)).state;
  assert.deepEqual(gin.getLegalMoves(next, 's1'), [lay('2C', run), { kind: 'done' }]);
});

test('an undercut: as little deadwood as the knocker, or less, wins the difference and 25', () => {
  const st = table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '2C 2D 2H 5H 6H 7H JD JH JS 10H');
  const { result, scores } = ok(st, 's0', knock('QS')).state;
  assert.deepEqual([result!.how, result!.winner, result!.points], ['undercut', 's1', 25], 'level at ten');
  assert.deepEqual(scores, { s0: 0, s1: 25 });
  const less = ok(table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '2C 2D 2H 5H 6H 7H JD JH JC 7S'), 's0', knock('QS')).state.result!;
  assert.deepEqual([less.how, less.points], ['undercut', 28]);
});

test('gin: no deadwood wins 25 and all of the rival’s, and nothing may be laid off', () => {
  const st = table('4C 5C 6C 9C 9D 9H 2S 3S 4S 5S QS', '3C 9S 2D 2H 5H 6S 8H 10H JD QD');
  const { state, events } = ok(st, 's0', knock('QS'));
  assert.deepEqual([state.phase, state.result!.how, state.result!.points, state.result!.laid], ['show', 'gin', 65 + 25, []]);
  assert.ok(events.some((e) => e.type === 'gin-rummy.knock' && e.gin === true));
  const both = ok(table('4C 5C 6C 9C 9D 9H 2S 3S 4S 5S QS', '2C 2D 2H 5H 6H 7H JD JH JC JS'), 's0', knock('QS')).state.result!;
  assert.deepEqual([both.how, both.winner, both.points], ['gin', 's0', 25], 'gin cannot be undercut');
});

test('the hand is void when a turn ends with two cards in the stock, unless that player knocks', () => {
  const st = table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '3C 9S 2D 2H 5H 6S 8H 10H JD QD', { stock: 2 });
  const { state, events, reveal } = ok(st, 's0', discard('QS'));
  assert.deepEqual([state.phase, state.result!.how, state.result!.winner, state.scores], ['show', 'void', null, { s0: 0, s1: 0 }]);
  assert.equal(reveal, true);
  assert.deepEqual(view(state, 's0').result!.hands, null, 'nobody shows their hand');
  assert.ok(!JSON.stringify([view(state, 's0'), events]).includes('"9S"'));
  assert.equal(ok(st, 's0', knock('QS')).state.phase, 'layoff');
  assert.equal(ok({ ...st, zones: { ...st.zones, stock: [...st.zones.stock, '7S'] } }, 's0', discard('QS')).state.phase, 'draw');
  const again = ok(ok(state, 's0', { kind: 'next' }).state, 's1', { kind: 'next' }).state;
  assert.equal(again.dealer, 's0', 'the same player deals again');
});

test('the winner of a hand deals the next, once both are ready', () => {
  const st = ok(table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '2C 2D 2H 5H 6H 7H JD JH JS 10H'), 's0', knock('QS')).state;
  assert.deepEqual(gin.activeSeats(st), seats);
  const one = ok(st, 's1', { kind: 'next' }).state;
  assert.deepEqual(gin.activeSeats(one), ['s0']);
  assert.match(refused(one, 's1', { kind: 'next' }), /once both players are/);
  const next = ok(one, 's0', { kind: 'next' }).state;
  assert.deepEqual([next.handNo, next.dealer, next.turn, next.phase, next.scores, next.knock, next.result], [1, 's1', 's0', 'offer', { s0: 0, s1: 25 }, null, null]);
});

test('the first to the target wins the match', () => {
  const st = table('4C 5C 6C 9C 9D 9H 2S 3S 4S 5S QS', '3C 9S 2D 2H 5H 6S 8H 10H JD QD', { scores: { s0: 20, s1: 90 } });
  const { state, events } = ok(st, 's0', knock('QS'));
  assert.deepEqual(gin.outcome(state), { winners: ['s0'], scores: { s0: 110, s1: 90 } });
  assert.equal(events.at(-1)!.type, 'gin-rummy.game-over');
  assert.deepEqual(gin.activeSeats(state), []);
  assert.match(refused(state, 's0', { kind: 'next' }), /over/);
  assert.equal(gin.outcome(ok({ ...st, house: { target: 150, oklahoma: false } }, 's0', knock('QS')).state), null);
});

test('Oklahoma: the first card turned up is the most a player may knock with', () => {
  const limits = new Set<number>();
  for (let i = 0; i < 60; i++) {
    const st = fresh({ oklahoma: true }, `ok:${i}`);
    assert.equal(st.limit, { A: 1, J: 10, Q: 10, K: 10 }[st.zones.pile[0].slice(0, -1)] ?? Number(st.zones.pile[0].slice(0, -1)));
    limits.add(st.limit);
  }
  assert.equal(limits.size, 10);
  assert.match(refused(table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '3C 9S 2D 2H 5H 6S 8H 10H JD QD', { limit: 9 }), 's0', knock('QS')), /9 or less/);
});

test('swapping every hidden card changes nothing a player is sent, may do, is refused or is told before the hands are shown', () => {
  const seen = { swapped: 0, moves: 0, refused: 0, layoff: 0, void: 0, shown: 0 };
  for (let g = 0; g < 14; g++) {
    const rng = createRng(`hide:${g}`);
    let st: State = fresh({ target: 150 }, `hide:${g}`);
    for (let i = 0; i < 260 && !gin.outcome(st); i++) {
      if (st.phase === 'layoff') seen.layoff++;
      if (st.phase === 'show') seen[st.result!.how === 'void' ? 'void' : 'shown']++;
      const tries = [{ kind: 'take' }, { kind: 'pass' }, { kind: 'draw' }, { kind: 'done' }, { kind: 'next' }, ...playingCards.ids.flatMap((card) => [discard(card), knock(card), lay(card, 0), lay(card, 1)])] as Move[];
      for (const viewer of [...seats, null]) {
        const other = redealt(st, viewer, `${g}:${i}:${viewer}`);
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) seen.swapped++;
        assert.deepEqual(view(other, viewer), view(st, viewer), `${viewer}: the view`);
        assert.deepEqual([...gin.secretsFor!(st, viewer)].sort(), unseenBy(st, viewer).flatMap((h) => h.cards).sort(), 'what the leak check looks for');
        if (viewer === null) continue;
        assert.deepEqual(gin.getLegalMoves(other, viewer), gin.getLegalMoves(st, viewer));
        for (const move of tries) {
          const x: Applied = gin.applyMove(st, viewer, move, createRng('same'));
          const y: Applied = gin.applyMove(other, viewer, move, createRng('same'));
          if (!x.ok || !y.ok) {
            assert.deepEqual(y, x, `${viewer}: ${JSON.stringify(move)} refused`);
            seen.refused++;
            continue;
          }
          // Whether a move can be taken back must not turn on hidden cards.
          assert.equal(y.reveal, x.reveal, JSON.stringify(move));
          const rival: string = seats.find((s) => s !== viewer)!;
          const told = (r: Extract<Applied, { ok: true }>, to: string) => r.events.filter((e) => (!e.visibleTo || e.visibleTo.includes(to)) && e.type !== 'gin-rummy.hand-over' && e.type !== 'gin-rummy.game-over');
          assert.deepEqual(told(y, rival), told(x, rival), `${viewer}: what the other player hears`);
          seen.moves++;
        }
      }
      const [seat] = gin.activeSeats(st);
      const legal = gin.getLegalMoves(st, seat);
      const move = rng.next() < 0.7 ? gin.computeBotMove(st, seat, rng, 'normal') : legal[rng.int(legal.length)];
      const next: Move = st.phase === 'discard' && g % 5 === 0 ? legal.filter((m) => m.kind === 'discard')[rng.int(10)] : move;
      st = ok(st, seat, next).state;
    }
  }
  assert.ok(seen.swapped > 3000 && seen.moves > 5000 && seen.refused > 100_000, JSON.stringify(seen));
  for (const k of ['layoff', 'void', 'shown'] as const) assert.ok(seen[k] > 2, `${k}: ${JSON.stringify(seen)}`);
});

test('only the player who drew is told the card', () => {
  const st = table('AC 3C 5C 7C 9C JC AD 3D 5D 7D', 'AH 3H 5H 7H 9H JH AS 3S 5S 7S', { phase: 'draw' });
  const { state, events, reveal } = ok(st, 's0', { kind: 'draw' });
  const card = state.zones['hand:s0'].at(-1)!;
  assert.equal(reveal, true, 'or taking it back would let them draw again');
  assert.deepEqual(events.filter((e) => JSON.stringify(e).includes(card)).map((e) => e.visibleTo), [['s0']]);
});

test('a host accepts the options as declared', () => assert.equal(optionsProblem(gin.options, gin.minSeats, gin.maxSeats), null));

test('every malformed move is refused with a reason and never throws', () => {
  const discarding = table('4C 5C 6C 9C 9D 9H AS 3D 4H 2S QS', '3C 9S 2D 2H 5H 6S 8H 10H JD QD');
  for (const st of [fresh(), discarding, ok(discarding, 's0', knock('QS')).state])
    for (const move of [null, undefined, 'draw', 7, [], {}, { kind: 'jump' }, { kind: 'discard' }, discard('ZZ'), { kind: 'knock', card: ['QS'] }, { kind: 'lay', card: '3C' }, lay('3C', -1), lay('3C', 0.5), { kind: 'lay', card: '3C', meld: '0' }])
      assert.ok(refused(st, st.turn, move).length > 8);
});

test('random matches with every pair of options leak nothing, replay the same and never stick', async () => {
  const { runs } = optionRuns(gin);
  const { problems, moves } = await admit(hostOf(gin as unknown as Game), seats, { matches: Math.max(runs.length, 6), moves: 600, runs });
  assert.deepEqual(problems.map(describeProblem), []);
  assert.ok(moves > 400);
});
