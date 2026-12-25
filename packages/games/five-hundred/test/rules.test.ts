import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, createRng, describeProblem, hostOf, optionRuns, optionsProblem, type Game } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import game, { packFor, type Move, type State, type View } from '../src/index.ts';
import { BIDS, bidPoints, bidValue } from '../src/score.ts';

const FOUR = ['s0', 's1', 's2', 's3'];
const THREE = FOUR.slice(0, 3);
const rng = createRng('500-test');
const fresh = (seats = FOUR, options?: Record<string, string | boolean>) => game.setup({ seats, rng: createRng('base'), options });
const view = (st: State, seat: string | null) => game.projectView(st, seat) as View;

/** A state of play built from the cards each seat holds; `trick` is led by `leader`. */
function play(hands: Record<string, string[]>, over: Partial<State> & { trick?: string[]; piles?: Record<string, string[]>; laid?: string[] } = {}, seats = FOUR): State {
  const { trick = [], piles = {}, laid = [], ...rest } = over;
  const zones: Record<string, string[]> = { trick, laid, kitty: [] };
  for (const s of seats) [zones[`hand:${s}`], zones[`won:${s}`]] = [hands[s] ?? [], piles[s] ?? []];
  return { ...fresh(seats), phase: 'play', bid: '7-H', bidder: 's0', leader: 's0', tricksDone: 1, ...rest, zones };
}
function ok(st: State, seat: string, move: object) {
  const res = game.applyMove(st, seat, move as never, rng);
  assert.ok(res.ok, res.ok ? '' : `${JSON.stringify(move)}: ${res.error}`);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = game.applyMove(st, seat, move as never, rng);
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const card = (c: string, suit?: string) => ({ kind: 'play', card: c, ...(suit ? { suit } : {}) });
const call = (c: string) => ({ kind: 'call', call: c });
/** Calls in turn from the dealer's left. */
const said = (st: State, ...calls: string[]) => calls.reduce((s, c) => ok(s, game.activeSeats(s)[0], call(c)).state, st);
const calls = (st: State) => game.getLegalMoves(st, game.activeSeats(st)[0]).map((m) => (m as Move & { kind: 'call' }).call);

test('ten cards each and three in the kitty, from 43 cards or 33, and nobody sees another hand', () => {
  for (const [seats, size, lowest] of [[FOUR, 43, ['4D', '4H', '5C', '5S']], [THREE, 33, ['7C', '7D', '7S', '7H']]] as const) {
    const st = fresh([...seats]);
    const all = Object.values(st.zones).flat();
    assert.equal(new Set(all).size, size);
    assert.ok(all.includes('X') && lowest.every((c) => all.includes(c)));
    assert.ok(!['4C', '4S', '3D', '2H'].some((c) => all.includes(c)));
    assert.equal(st.zones.kitty.length, 3);
    for (const viewer of [...seats, null]) {
      const text = JSON.stringify(view(st, viewer));
      for (const z of [...seats.filter((x) => x !== viewer).map((s) => `hand:${s}`), 'kitty']) for (const c of st.zones[z]) assert.ok(!text.includes(`"${c}"`), `${c} of ${z} reached ${viewer}`);
    }
  }
  assert.deepEqual(game.teams!(fresh()), { s0: 'Gold', s1: 'Silver', s2: 'Gold', s3: 'Silver' });
  assert.deepEqual(game.teams!(fresh(THREE)), {});
  assert.equal(game.teamChat, undefined, 'partners may not talk in private');
  assert.throws(() => fresh(['s0', 's1']), /three or four/);
});

/** The Avondale table, copied out number by number. Rows are six to ten tricks. */
const AVONDALE: Record<string, number[]> = {
  S: [40, 140, 240, 340, 440],
  C: [60, 160, 260, 360, 460],
  D: [80, 180, 280, 380, 480],
  H: [100, 200, 300, 400, 500],
  N: [120, 220, 320, 420, 520],
};
test('every bid is worth what the Avondale table says, made and failed, for every number of tricks', () => {
  assert.equal(BIDS.length, 27);
  for (const [strain, row] of Object.entries(AVONDALE))
    row.forEach((worth, i) => {
      const bid = `${i + 6}-${strain}`;
      assert.equal(bidValue(bid), worth);
      for (let taken = 0; taken <= 10; taken++) assert.equal(bidPoints(bid, taken), taken < i + 6 ? -worth : taken === 10 && worth < 250 ? 250 : worth, `${bid} with ${taken}`);
    });
  for (const [bid, worth] of [['misere', 250], ['open-misere', 500]] as const) for (let taken = 0; taken <= 10; taken++) assert.equal(bidPoints(bid, taken), taken ? -worth : worth);
});

/** Plays out the tenth trick, which s0 leads and wins, when each seat has taken `won` tricks before it. */
function finish(won: number[], over: Partial<State> = {}, seats = FOUR) {
  const out = seats.length === 4 && /misere/.test(over.bid ?? '') ? 1 : 0;
  const hands: Record<string, string[]> = { s0: [/misere/.test(over.bid ?? '') ? 'AH' : 'X'], s1: ['9C'], s2: ['10C'], s3: ['QC'] };
  let st = play(hands, { tricksDone: 9, piles: Object.fromEntries(seats.map((s, i) => [s, Array(won[i] * (seats.length - out)).fill('9D')])), ...over }, seats);
  for (;;) {
    const [s] = game.activeSeats(st);
    const res = ok(st, s, card(st.zones[`hand:${s}`][0]));
    if (res.events.some((e) => e.type === 'five-hundred.hand-scored')) return res;
    st = res.state;
  }
}

test('every bid is scored on the table when a hand is played out, made and failed, with 10 a trick to the others', () => {
  for (const bid of BIDS.filter((b) => !/misere/.test(b))) {
    const need = Number(bid.split('-')[0]);
    const worth = AVONDALE[bid.slice(-1)][need - 6];
    // s0 takes the last trick, so the pair needs one fewer before it.
    const made = finish([need - 1, 10 - need, 0, 0], { bid }).state;
    assert.deepEqual(made.lastHand!.points, { Gold: need === 10 ? Math.max(250, worth) : worth, Silver: (10 - need) * 10 }, bid);
    assert.equal(made.lastHand!.made, true);
    const failed = finish([need - 3, 11 - need, 1, 0], { bid }).state;
    assert.deepEqual(failed.lastHand!.points, { Gold: -worth, Silver: (11 - need) * 10 }, bid);
    assert.equal(failed.lastHand!.made, false);
  }
  const slam = finish([4, 0, 5, 0], { bid: '7-C' }).state;
  assert.deepEqual(slam.lastHand!.points, { Gold: 250, Silver: 0 }, 'all ten tricks score at least 250');
  // At a table of three each of the others scores their own tricks.
  assert.deepEqual(finish([5, 3, 1], { bid: '6-S' }, THREE).state.lastHand!.points, { s0: 40, s1: 30, s2: 10 });
});

test('a finished hand is scored and the next is dealt to the left', () => {
  const { state, reveal } = finish([6, 2, 1, 0], { scores: { Gold: 100, Silver: -40 } });
  assert.deepEqual([state.scores, state.phase, state.handNo, state.lastTrick, reveal], [{ Gold: 300, Silver: -20 }, 'bid', 1, null, true]);
  assert.deepEqual([game.activeSeats(state), view(state, null).dealer], [['s1'], 's0']);
  assert.deepEqual([state.bid, state.bidder, state.jokerSuit, state.zones.laid], [null, null, null, []]);
});

test('500 is won only by making a bid, and −500 loses', () => {
  const at = (scores: Record<string, number>, won: number[], bid = '7-H', seats = FOUR) => finish(won, { scores, bid }, seats).state;
  assert.equal(game.outcome(at({ Gold: 299, Silver: 0 }, [6, 3, 0, 0])), null, '499 is not enough');
  const won = at({ Gold: 300, Silver: 480 }, [6, 3, 0, 0]);
  assert.deepEqual(game.outcome(won), { winners: ['s0', 's2'], teamScores: { Gold: 500, Silver: 510 } }, 'the bidders win, even behind');
  assert.deepEqual(game.activeSeats(won), []);
  assert.match(refused(won, 's0', card('9C')), /over/);
  const tricks = at({ Gold: 300, Silver: 490 }, [3, 6, 0, 0]);
  assert.deepEqual([game.outcome(tricks), tricks.scores], [null, { Gold: 100, Silver: 550 }], 'tricks against a bid never win');
  assert.equal(game.outcome(at({ Gold: -299, Silver: 0 }, [3, 6, 0, 0])), null, '−499 plays on');
  assert.deepEqual(game.outcome(at({ Gold: -300, Silver: -200 }, [3, 6, 0, 0])), { winners: ['s1', 's3'], teamScores: { Gold: -500, Silver: -140 } });
  assert.deepEqual(game.outcome(at({ s0: -300, s1: 20, s2: 40 }, [3, 4, 2], '7-H', THREE)), { winners: ['s1', 's2'], scores: { s0: -500, s1: 60, s2: 60 } }, 'level, so they share it');
  assert.deepEqual(game.outcome(at({ s0: -300, s1: 0, s2: 40 }, [3, 4, 2], '7-H', THREE))!.winners, ['s2']);
});

test('bids rise in the Avondale order, a pass is final, and the kitty goes to the highest bidder', () => {
  const st = fresh();
  // Written out, so a slip in the order can't hide.
  const order = '6-S 6-C 6-D 6-H 6-N 7-S 7-C 7-D 7-H 7-N misere 8-S 8-C 8-D 8-H 8-N 9-S 9-C 9-D 9-H 9-N 10-S 10-C 10-D open-misere 10-H 10-N'.split(' ');
  assert.deepEqual(BIDS, order);
  assert.deepEqual(new Set(calls(st)), new Set(['pass', ...order.filter((b) => b !== 'misere')]), 'misère needs a bid of seven first');
  assert.match(refused(st, 's0', call('misere')), /only over a bid of seven/);
  for (const [stands, may] of [['6-N', false], ['7-S', true], ['7-N', true], ['8-S', false]] as const) assert.equal(calls(said(st, stands)).includes('misere'), may, stands);
  assert.ok(calls(said(st, '10-D')).includes('open-misere'));
  assert.ok(!calls(said(st, '10-H')).includes('open-misere'));
  assert.match(refused(said(st, '8-C'), 's1', call('8-S')), /^Bid higher/);
  assert.match(refused(st, 's1', call('pass')), /not your turn/);
  // s1 passes, so the turn skips them from then on.
  const second = said(st, '6-S', 'pass', '7-S', 'pass', '7-D');
  assert.deepEqual(game.activeSeats(second), ['s2']);
  const won = said(second, 'pass');
  assert.deepEqual([won.phase, won.bidder, won.bid, won.leader], ['lay', 's0', '7-D', 's0']);
  assert.deepEqual([...won.zones['hand:s0']].sort(), [...st.zones['hand:s0'], ...st.zones.kitty].sort());
  assert.deepEqual([view(won, 's0').picked, view(won, 's2').picked, view(won, null).picked], [st.zones.kitty, [], []]);
});

test('all pass, and the hand is thrown in unseen', () => {
  const res = ok(said(fresh(), 'pass', 'pass', 'pass'), 's3', call('pass'));
  assert.deepEqual(res.events.map((e) => e.type), ['five-hundred.call', 'five-hundred.thrown-in', 'five-hundred.deal']);
  assert.deepEqual([res.state.phase, res.state.handNo, game.activeSeats(res.state), res.state.scores], ['bid', 1, ['s1'], { Gold: 0, Silver: 0 }]);
});

test('three cards are laid away, and only the bidder learns which', () => {
  const st = said(fresh(), '7-C', 'pass', 'pass', 'pass');
  const mine = st.zones['hand:s0'];
  assert.equal(game.getLegalMoves(st, 's0').length, 286);
  assert.match(refused(st, 's1', { kind: 'lay', cards: mine.slice(0, 3) }), /not you/);
  assert.match(refused(st, 's0', { kind: 'lay', cards: [mine[0], mine[0], mine[1]] }), /three different/);
  assert.match(refused(st, 's0', { kind: 'lay', cards: [mine[0], mine[1], st.zones['hand:s1'][0]] }), /that you hold/);
  assert.match(refused(st, 's0', card(mine[0])), /until three have been laid away/);
  const [a, b] = [mine.slice(0, 3), mine.slice(-3)].map((cards) => ok(st, 's0', { kind: 'lay', cards }));
  for (const viewer of ['s1', 's2', 's3', null]) assert.deepEqual(view(a.state, viewer), view(b.state, viewer));
  assert.deepEqual(a.events, b.events);
  assert.deepEqual(view(a.state, 's0').laid, mine.slice(0, 3));
  assert.deepEqual([a.state.phase, game.activeSeats(a.state), a.state.zones['hand:s0'].length], ['play', ['s0'], 10]);
  for (const viewer of ['s1', 's2', 's3', null]) for (const c of mine.slice(0, 3)) assert.ok(game.secretsFor!(a.state, viewer).includes(c));
});

/** The winner by the rules as written down, card by card, with none of the game's own code. */
function byTheBook(trump: string, cards: string[]): number {
  const same: Record<string, string> = { H: 'D', D: 'H', C: 'S', S: 'C' };
  const down = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4'];
  const order = trump === 'N' ? ['X'] : ['X', `J${trump}`, `J${same[trump]}`, ...down.filter((r) => r !== 'J').map((r) => r + trump)];
  for (const c of [...order, ...down.map((r) => r + cards[0].slice(-1))]) if (cards.includes(c)) return cards.indexOf(c);
  throw new Error('nobody won');
}
test('every pair of cards, led and answered, agrees with the rules written down card by card', () => {
  const pack = packFor(4);
  let looked = 0;
  for (const trump of [...playingCards.suits, 'N'])
    for (const a of pack)
      for (const b of pack) {
        if (a === b || (trump === 'N' && a === 'X')) continue;
        const [c, d] = pack.filter((x) => x !== a && x !== b).slice(looked % 39, (looked % 39) + 2);
        const cards = [a, b, c, d];
        let st = play(Object.fromEntries(FOUR.map((s, i) => [s, [cards[i]]])), { bid: `6-${trump}` });
        for (const [i, s] of FOUR.entries()) st = ok(st, s, card(cards[i])).state;
        assert.equal(st.lastTrick!.winner, FOUR[byTheBook(trump, cards)], `${trump}: ${cards}`);
        looked++;
      }
  assert.equal(looked, 5 * 43 * 42 - 42);
});

test('the joker and the left bower follow trumps, and not the suit printed on them', () => {
  const led = play({ s1: ['JD', 'X', 'AC'] }, { trick: ['9H'] });
  assert.equal(refused(led, 's1', card('AC')), 'You must follow suit: play one of your hearts. The jack of diamonds is one of them.');
  assert.deepEqual(game.getLegalMoves(led, 's1'), [card('JD'), card('X')]);
  const diamond = play({ s1: ['JD', '9D', 'AC'] }, { trick: ['8D'] });
  assert.deepEqual(game.getLegalMoves(diamond, 's1'), [card('9D')]);
  const joker = play({ s1: ['9D', '4H', 'AC'] }, { trick: ['X'] });
  assert.deepEqual(game.getLegalMoves(joker, 's1'), [card('4H')], 'the joker leads trumps');
  assert.equal(refused(play({ s0: ['X', '9C'] }), 's0', card('X', 'S')), 'Only a joker with no suit is led as one.');
});

// Known positions of the joker without trumps: what s1 may play, and who takes the trick.
type Joker = { why: string; bid?: string; over?: Partial<State>; trick?: string[]; hand: string[]; may: object[] };
const JOKER: Joker[] = [
  { why: 'a player who can follow may not play it', trick: ['9C'], hand: ['X', '7C', 'AD'], may: [card('7C')] },
  { why: 'a player who can’t follow may play it, or anything else', trick: ['9C'], hand: ['X', '7D', 'AD'], may: [card('X'), card('7D'), card('AD')] },
  { why: 'in a misère a player who can’t follow must play it', bid: 'misere', trick: ['9C'], hand: ['X', '7D', 'AD'], may: [card('X')] },
  { why: 'in an open misère too', bid: 'open-misere', trick: ['9C'], hand: ['X', '7D', 'AD'], may: [card('X')] },
  { why: 'in a misère a player who can follow still must', bid: 'misere', trick: ['9C'], hand: ['X', '7C', 'AD'], may: [card('7C')] },
  { why: 'it is led as a suit nobody has led', over: { leader: 's1', suitsLed: ['C', 'H'] }, hand: ['X', '7D'], may: [card('X', 'S'), card('X', 'D'), card('7D')] },
  { why: 'once all four suits are led it can’t be led', over: { leader: 's1', suitsLed: ['C', 'H', 'S', 'D'] }, hand: ['X', '7D'], may: [card('7D')] },
  { why: 'as the last card it is led with no suit', over: { leader: 's1', suitsLed: ['C', 'H', 'S', 'D'], tricksDone: 9 }, hand: ['X'], may: [card('X')] },
  { why: 'given to clubs, it follows clubs', over: { jokerSuit: 'C' }, trick: ['9C'], hand: ['X', '7D', '7C'], may: [card('X'), card('7C')] },
  { why: 'given to clubs, it must follow when it is the only club', over: { jokerSuit: 'C' }, trick: ['9C'], hand: ['X', '7D'], may: [card('X')] },
  { why: 'given to clubs, it can’t be played when another suit can be followed', over: { jokerSuit: 'C' }, trick: ['9D'], hand: ['X', '7D'], may: [card('7D')] },
  { why: 'given to clubs, it is led as a club after clubs were led', over: { jokerSuit: 'C', leader: 's1', suitsLed: ['C'] }, hand: ['X', '7D'], may: [card('X'), card('7D')] },
];
test('known joker positions without trumps give the moves the rules say', () => {
  const key = (m: object) => JSON.stringify(m);
  for (const { why, bid = '7-N', over, trick, hand, may } of JOKER) {
    const st = play({ s1: hand }, { bid, trick, suitsLed: trick ? [trick[0].slice(-1)] : [], ...over });
    assert.deepEqual(game.getLegalMoves(st, 's1').map(key).sort(), may.map(key).sort(), why);
    // Whatever isn't listed is refused, and whatever is listed is taken.
    for (const c of hand) for (const suit of [undefined, 'C', 'D', 'S', 'H']) {
      const m = card(c, suit);
      if (may.map(key).includes(key(m))) ok(st, 's1', m);
      else refused(st, 's1', m);
    }
  }
});

test('the joker wins its trick, whatever it was led as, and the others follow that suit', () => {
  let st = play({ s0: ['X', '9D'], s1: ['AS', '5C'], s2: ['KS', '6C'], s3: ['AD', 'AH'] }, { bid: '7-N' });
  st = ok(st, 's0', card('X', 'S')).state;
  assert.deepEqual([view(st, null).led, st.suitsLed], ['S', ['S']]);
  assert.deepEqual(game.getLegalMoves(st, 's1'), [card('AS')]);
  assert.match(refused(st, 's1', card('5C')), /follow suit: play one of your spades/);
  for (const [s, c] of [['s1', 'AS'], ['s2', 'KS'], ['s3', 'AD']]) st = ok(st, s, card(c)).state;
  assert.equal(st.lastTrick!.winner, 's0');
  assert.match(refused({ ...st, zones: { ...st.zones, 'hand:s0': ['X', '9D'] } }, 's0', card('X', 'S')), /A spade has been led already/);
  assert.match(refused({ ...st, zones: { ...st.zones, 'hand:s0': ['X', '9D'] } }, 's0', card('X')), /Say which suit/);
  // Discarded on another suit, it wins too. Given to a suit that isn't the one led, it doesn't.
  for (const [jokerSuit, winner] of [[null, 's1'], ['H', 's0'], ['C', 's1']] as const) {
    let t = play({ s0: ['AC'], s1: ['X'], s2: ['KC'], s3: ['QC'] }, { bid: '7-N', jokerSuit });
    for (const [s, c] of [['s0', 'AC'], ['s1', 'X'], ['s2', 'KC'], ['s3', 'QC']]) t = ok(t, s, card(c)).state;
    assert.equal(t.lastTrick!.winner, winner, `joker in ${jokerSuit}`);
  }
});

test('a bidder with the joker may give it a suit once, before the first lead, and only without trumps', () => {
  const hands = { s0: ['X', '9D'], s1: ['AS', '5C'], s2: ['KS', '6C'], s3: ['AD', 'AH'] };
  const name = (suit: string) => ({ kind: 'name', suit });
  for (const bid of ['7-N', 'misere', 'open-misere']) {
    const st = play(hands, { bid, tricksDone: 0 });
    assert.equal(game.getLegalMoves(st, 's0').filter((m) => m.kind === 'name').length, 4, bid);
    const named = ok(st, 's0', name('D')).state;
    assert.deepEqual([game.activeSeats(named), named.jokerSuit], [['s0'], 'D']);
    assert.deepEqual(game.getLegalMoves(named, 's0'), [card('9D'), card('X')], 'it is a diamond now');
    refused(named, 's0', name('C'));
  }
  assert.match(refused(play(hands, { bid: '7-H', tricksDone: 0 }), 's0', name('D')), /no trumps/);
  refused(play(hands, { bid: '7-N', tricksDone: 1 }), 's0', name('D'));
  refused(play({ ...hands, s0: ['9D'], s1: ['X'] }, { bid: '7-N', tricksDone: 0 }), 's0', name('D'));
  refused(play(hands, { bid: '7-N', tricksDone: 0 }), 's1', name('D'));
  // A bidder with no joker looks the same to the others as one who said nothing.
  const [has, not] = ['X', '8D'].map((c) => play({ ...hands, s0: [c, '9D'], s1: ['AS', c === 'X' ? '8D' : 'X'] }, { bid: '7-N', tricksDone: 0 }));
  assert.deepEqual(view(has, 's2'), view(not, 's2'));
});

test('a misère sits the partner out, opens after the first trick, and ends with the first trick the bidder takes', () => {
  let st = play({ s0: ['4H', '9D'], s1: ['5H', '6C'], s2: ['AH', 'AD'], s3: ['6H', '7C'] }, { bid: 'open-misere', tricksDone: 0 });
  assert.equal(view(st, null).out, 's2');
  assert.match(refused(st, 's2', card('AH')), /sit this hand out/);
  assert.equal(view(st, 's1').shown, null);
  for (const [s, c] of [['s0', '4H'], ['s1', '5H'], ['s3', '6H']]) st = ok(st, s, card(c)).state;
  assert.deepEqual([st.lastTrick!.winner, game.activeSeats(st), view(st, 's1').shown], ['s3', ['s3'], ['9D']]);
  assert.ok(!game.secretsFor!(st, 's1').includes('9D') && game.secretsFor!(st, 's1').includes('AD'), 'the partner’s cards stay hidden');
  assert.equal(view({ ...st, bid: 'misere' }, 's1').shown, null, 'a plain misère stays closed');
  for (const [s, c] of [['s3', '7C'], ['s0', '9D']]) st = ok(st, s, card(c)).state;
  const res = ok({ ...st, zones: { ...st.zones, 'hand:s0': ['4D'] } }, 's1', card('6C'));
  assert.equal(res.state.lastTrick!.winner, 's3', 'the hand goes on while the bidder takes nothing');
  // The bidder wins the second trick, and the hand is over at once.
  let lost = play({ s0: ['9D', '4H'], s1: ['5D', '6C'], s2: ['AH', 'AD'], s3: ['6D', '7C'] }, { bid: 'misere', tricksDone: 1 });
  for (const [s, c] of [['s0', '9D'], ['s1', '5D']]) lost = ok(lost, s, card(c)).state;
  const over = ok(lost, 's3', card('6D')).state;
  assert.deepEqual([over.handNo, over.lastHand!.made, over.scores], [1, false, { Gold: -250, Silver: 0 }]);
  // Nobody sits out at a table of three.
  assert.equal(view(play({}, { bid: 'misere' }, THREE), null).out, null);
  // Lost to nobody for ten tricks, it is made, and the others score nothing.
  const made = finish([0, 5, 0, 4], { bid: 'misere', bidder: 's1', leader: 's0', scores: { Gold: 0, Silver: 0 } });
  assert.equal(made.state.lastHand!.made, false, 's1 had taken tricks');
  const clean = finish([5, 0, 4, 0], { bid: 'misere', bidder: 's1' }).state;
  assert.deepEqual([clean.lastHand!.made, clean.scores], [true, { Gold: 0, Silver: 250 }]);
});

test('a table may play without misère', () => {
  const st = said(fresh(FOUR, { misere: false }), '7-S');
  assert.ok(!calls(st).some((c) => /misere/.test(c)));
  assert.match(refused(st, 's1', call('open-misere')), /without misère/);
  assert.equal(optionsProblem(game.options, game.minSeats, game.maxSeats), null);
});

test('no move can be taken back, so a partner never sees one that was not meant', () => {
  for (const seats of [FOUR, THREE]) {
    let st = fresh(seats);
    const r = createRng('no-undo');
    for (let i = 0; i < 90 && !game.outcome(st); i++) {
      const [seat] = game.activeSeats(st);
      const legal = game.getLegalMoves(st, seat);
      const res = ok(st, seat, legal[r.int(legal.length)]);
      assert.equal(res.reveal, true, `move ${i}`);
      st = res.state;
    }
  }
});

test('every malformed move is refused with a reason and never throws', () => {
  const st = fresh();
  const laying = said(st, '7-N', 'pass', 'pass', 'pass');
  const playing = ok(laying, 's0', game.getLegalMoves(laying, 's0')[0]).state;
  const junk = [null, undefined, 'pass', 7, [], {}, { kind: 'jump' }, { kind: 'call' }, call('toString'), call('7-X'), { kind: 'call', call: ['pass'] }, { kind: 'play' }, card('3H'), card('ZZ'), { kind: 'lay' }, { kind: 'lay', cards: 'X' }, { kind: 'lay', cards: ['X', 'X', 'X'] }, { kind: 'lay', cards: [1, 2, 3] }, { kind: 'name' }, { kind: 'name', suit: 'N' }, { kind: 'play', card: 'AH', suit: 'toString' }, { kind: 'play', card: 'AH', extra: 1 }];
  for (const at of [st, laying, playing]) for (const move of junk) assert.ok(refused(at, 's0', move).length > 8);
  assert.match(refused(st, 's9', call('pass')), /not seated/);
});

test('random matches with every option and number of players leak nothing, replay the same and never stick', async () => {
  const { runs } = optionRuns(game);
  for (const seats of [FOUR, THREE]) {
    const { problems, moves } = await admit(hostOf(game as unknown as Game), seats, { matches: runs.length * 6, moves: 400, runs: runs.map((r) => ({ ...r, seats: seats.length })) });
    assert.deepEqual(problems.map(describeProblem), []);
    assert.ok(moves > 500, `${moves} moves`);
  }
});
