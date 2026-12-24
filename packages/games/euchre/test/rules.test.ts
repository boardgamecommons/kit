import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, createRng, describeProblem, hostOf, optionRuns, optionsProblem, type Game } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import euchre, { type Move, type State, type View } from '../src/index.ts';
import { SISTER, handPoints } from '../src/score.ts';

const SEATS = ['s0', 's1', 's2', 's3'];
const rng = createRng('euchre-test');
const fresh = (options?: Record<string, string | boolean>) => euchre.setup({ seats: SEATS, rng: createRng('base'), options });
const view = (st: State, seat: string | null) => euchre.projectView(st, seat) as View;

/** A state of play built from the cards each seat holds; `trick` is led by `leader`. */
function play(hands: Record<string, string[]>, over: Partial<State> & { trick?: string[]; won?: Record<string, string[]>; laid?: string[] } = {}): State {
  const { trick = [], won = {}, laid = [], ...rest } = over;
  const zones: State['zones'] = { trick, up: [], laid, kitty: [] };
  for (const s of SEATS) [zones[`hand:${s}`], zones[`won:${s}`]] = [hands[s] ?? [], won[s] ?? []];
  return { ...fresh(), phase: 'play', trump: 'H', maker: 's0', leader: 's0', tricksDone: 1, ...rest, zones };
}
function ok(st: State, seat: string, move: object) {
  const res = euchre.applyMove(st, seat, move as never, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = euchre.applyMove(st, seat, move as never, rng);
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const card = (c: string) => ({ kind: 'play', card: c });
const call = (c: string) => ({ kind: 'call', call: c });
/** Calls in turn from the dealer's left. */
const said = (st: State, ...calls: string[]) => calls.reduce((s, c) => ok(s, euchre.activeSeats(s)[0], call(c)).state, st);
const calls = (st: State) => euchre.getLegalMoves(st, euchre.activeSeats(st)[0]).map((m) => (m as Move & { kind: 'call' }).call);
const suitUp = (st: State) => playingCards.suit(st.turned);

test('five cards each and one turned up from 24, partners across, and nobody sees another hand', () => {
  const st = fresh();
  assert.deepEqual(euchre.teams!(st), { s0: 'Gold', s1: 'Silver', s2: 'Gold', s3: 'Silver' });
  const all = Object.values(st.zones).flat();
  assert.equal(new Set(all).size, 24);
  assert.ok(all.every((c) => !/^[2-8]/.test(c)));
  for (const viewer of [...SEATS, null]) {
    const text = JSON.stringify(view(st, viewer));
    for (const s of SEATS.filter((x) => x !== viewer)) for (const c of st.zones[`hand:${s}`]) assert.ok(!text.includes(`"${c}"`), `${c} of ${s} reached ${viewer}`);
    for (const c of st.zones.kitty) assert.ok(!text.includes(`"${c}"`), `${c} of the kitty reached ${viewer}`);
  }
  assert.equal(euchre.teamChat, undefined, 'partners may not talk in private');
});

// Trumps, the cards in the order played from s0, and who takes the trick. `null` sits out.
const KNOWN: [trump: string, trick: string, winner: string, why: string][] = [
  ['H', '9H JD JH AH', 's2', 'the right bower beats the left'],
  ['H', '9H JD AH KH', 's1', 'the left bower beats the ace'],
  ['H', 'AD KD JD 9D', 's2', 'the left bower trumps its own printed suit'],
  ['H', 'AD KD QD 9D', 's0', 'the highest of the suit led'],
  ['H', 'AC KC 9H QC', 's2', 'the lowest trump beats an ace'],
  ['H', 'JC QC 9C KC', 's3', 'a black jack is a plain jack'],
  ['D', '9D JH JD AD', 's2', 'the right bower beats the left'],
  ['D', 'AH KH JH 9H', 's2', 'the left bower trumps hearts'],
  ['D', 'JH AD KD QD', 's0', 'the left bower leads trumps'],
  ['D', 'AS JS QS 9D', 's3', 'the lowest trump'],
  ['C', '9C JS JC AC', 's2', 'the right bower beats the left'],
  ['C', 'AS KS JS 9S', 's2', 'the left bower trumps spades'],
  ['C', 'AC QC JS KC', 's2', 'the left bower beats the ace'],
  ['C', 'JD QD AS 10D', 's1', 'an ace of another suit wins nothing'],
  ['S', '9S JC JS AS', 's2', 'the right bower beats the left'],
  ['S', 'AC KC JC 9C', 's2', 'the left bower trumps clubs'],
  ['S', 'KS AS QS JC', 's3', 'the left bower beats the ace'],
  ['S', '10H 9H AD AC', 's0', 'nobody follows higher and nobody trumps'],
];
test('a table of known tricks gives the right winner for every trumps, bowers included', () => {
  for (const [trump, trick, winner, why] of KNOWN) {
    const cards = trick.split(' ');
    let st = play(Object.fromEntries(SEATS.map((s, i) => [s, [cards[i]]])), { trump });
    // Each holds one card, so any may be played.
    for (const [i, s] of SEATS.entries()) st = ok(st, s, card(cards[i])).state;
    assert.equal(st.lastTrick!.winner, winner, `${trump}: ${trick}: ${why}`);
  }
  for (const s of playingCards.suits) assert.equal(`J${SISTER[s]}`, playingCards.bowers(s)[1], 'the table and the rules agree on the left bower');
});

/** The winner by the rules as written down, card by card, with none of the game's own code. */
function byTheBook(trump: string, cards: string[]): number {
  const same: Record<string, string> = { H: 'D', D: 'H', C: 'S', S: 'C' };
  const order = [`J${trump}`, `J${same[trump]}`, ...['A', 'K', 'Q', '10', '9'].map((r) => r + trump)];
  for (const c of order) if (cards.includes(c)) return cards.indexOf(c);
  for (const r of ['A', 'K', 'Q', 'J', '10', '9']) if (cards.includes(r + cards[0].slice(-1))) return cards.indexOf(r + cards[0].slice(-1));
  throw new Error('nobody won');
}
test('every pair of cards, led and answered, agrees with the rules written down card by card', () => {
  const pack = playingCards.pack({ from: '9' });
  let looked = 0;
  for (const trump of playingCards.suits)
    for (const a of pack)
      for (const b of pack) {
        if (a === b) continue;
        const [c, d] = pack.filter((x) => x !== a && x !== b).slice(looked % 20, (looked % 20) + 2);
        const cards = [a, b, c, d];
        let st = play(Object.fromEntries(SEATS.map((s, i) => [s, [cards[i]]])), { trump });
        for (const [i, s] of SEATS.entries()) st = ok(st, s, card(cards[i])).state;
        assert.equal(st.lastTrick!.winner, SEATS[byTheBook(trump, cards)], `${trump}: ${cards}`);
        looked++;
      }
  assert.equal(looked, 4 * 24 * 23);
});

test('the left bower follows trumps and not the suit printed on it', () => {
  // Hearts are trumps, so the jack of diamonds is a heart.
  const trumpLed = play({ s1: ['JD', 'AC'] }, { trick: ['9H'] });
  assert.equal(refused(trumpLed, 's1', card('AC')), 'You must follow suit: play one of your hearts. The jack of diamonds is one of them.');
  assert.deepEqual(euchre.getLegalMoves(trumpLed, 's1'), [card('JD')]);
  const diamondLed = play({ s1: ['JD', 'AC'] }, { trick: ['9D'] });
  assert.equal(euchre.getLegalMoves(diamondLed, 's1').length, 2, 'it is no diamond');
  const bowerLed = play({ s1: ['9D', 'KH', 'AC'] }, { trick: ['JD'] });
  assert.deepEqual(euchre.getLegalMoves(bowerLed, 's1'), [card('KH')]);
  assert.equal(view(bowerLed, null).led, 'H');
  assert.equal(refused(diamondLed, 's1', card('KS')), 'You do not hold the king of spades.');
});

test('order it up, and the dealer takes the card and lays one away that nobody else learns', () => {
  let st = said(fresh(), 'pass', 'order');
  assert.deepEqual([st.phase, st.maker, st.trump, st.alone], ['discard', 's1', suitUp(st), false]);
  assert.deepEqual(euchre.activeSeats(st), ['s3']);
  assert.equal(st.zones['hand:s3'].length, 6);
  assert.match(refused(st, 's0', card(st.zones['hand:s0'][0])), /until the dealer has laid one away/);
  const gone = st.zones['hand:s3'].find((c) => c !== st.turned)!;
  const [kept, laidTurned] = [gone, st.turned].map((c) => ok(st, 's3', { kind: 'discard', card: c }));
  for (const viewer of ['s0', 's1', 's2', null]) assert.deepEqual(view(kept.state, viewer), view(laidTurned.state, viewer), 'not even whether it was the card turned up');
  assert.deepEqual(kept.events, laidTurned.events);
  assert.equal(view(kept.state, 's3').laid, gone);
  st = kept.state;
  assert.deepEqual([st.phase, euchre.activeSeats(st)], ['play', ['s0']]);
  assert.ok(euchre.secretsFor!(st, 's0').includes(gone));
});

test('all pass, and another suit may be named; all pass again, and the hand is thrown in', () => {
  const st = said(fresh(), 'pass', 'pass', 'pass', 'pass');
  assert.equal(st.phase, 'name');
  assert.equal(calls(st).length, 7);
  assert.ok(!calls(st).some((c) => c.includes(`name-${suitUp(st)}`)));
  assert.match(refused(st, 's0', call(`name-${suitUp(st)}`)), /^Name a suit other than \w+, which was turned down, or pass\.$/);
  assert.match(refused(st, 's0', call('order')), /^Name a suit/);
  const other = calls(st)[1];
  const named = said(st, 'pass', other);
  assert.deepEqual([named.phase, named.trump, named.maker], ['play', other.slice(-1), 's1']);
  assert.ok(SEATS.every((s) => named.zones[`hand:${s}`].length === 5));
  const thrown = said(st, 'pass', 'pass', 'pass', 'pass');
  assert.deepEqual([thrown.phase, thrown.handNo, view(thrown, null).dealer, thrown.scores], ['order', 1, 's0', { Gold: 0, Silver: 0 }]);
  assert.deepEqual(euchre.activeSeats(thrown), ['s1']);
});

test('where the dealer must name, the dealer’s second pass is refused', () => {
  const st = said(fresh({ stick: true }), ...Array(7).fill('pass'));
  assert.deepEqual(euchre.activeSeats(st), ['s3']);
  assert.ok(!calls(st).includes('pass'));
  assert.equal(calls(st).length, 6);
  assert.match(refused(st, 's3', call('pass')), /dealer must name trumps/);
});

test('going alone sits the partner out, and the lead passes over an empty seat', () => {
  // s2 alone: the dealer's left, s0, is their partner, so s1 leads.
  let st = said(fresh(), 'pass', 'pass', 'order-alone');
  assert.equal(st.phase, 'discard', 'a rival dealer still takes the card');
  st = ok(st, 's3', { kind: 'discard', card: st.turned }).state;
  assert.equal(view(st, null).out, 's0');
  assert.match(refused(st, 's0', card(st.zones['hand:s0'][0])), /sit this hand out/);
  const order: string[] = [];
  for (let i = 0; i < 3; i++) {
    const [s] = euchre.activeSeats(st);
    order.push(s);
    st = ok(st, s, euchre.getLegalMoves(st, s)[0]).state;
  }
  assert.deepEqual(order, ['s1', 's2', 's3']);
  assert.equal(st.tricksDone, 1);
  assert.equal(Object.values(view(st, null).taken).reduce((a, b) => a + b), 1);
  // s1 alone: their partner deals, so nobody takes the card.
  const mate = said(fresh(), 'pass', 'order-alone');
  assert.deepEqual([mate.phase, view(mate, null).out, euchre.activeSeats(mate)], ['play', 's3', ['s0']]);
  assert.deepEqual(mate.zones.up, [mate.turned]);
});

test('scoring: three or four tricks 1, all five 2, all five alone 4, fewer than three 2 to the others', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => handPoints(n, false)), [-2, -2, -2, 1, 1, 2]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => handPoints(n, true)), [-2, -2, -2, 1, 1, 4]);
});

/** Plays the fifth trick, which s0 takes with a trump. `won` says how many tricks each seat has taken before it. */
function finish(won: number[], over: Partial<State> = {}) {
  const size = over.alone ? 3 : 4;
  const hands: Record<string, string[]> = { s0: ['AH'], s1: ['9C'], s2: ['10C'], s3: ['QC'] };
  let st = play(hands, { tricksDone: 4, won: Object.fromEntries(SEATS.map((s, i) => [s, Array(won[i] * size).fill('9D')])), ...over });
  for (;;) {
    const [s] = euchre.activeSeats(st);
    const res = ok(st, s, card(hands[s][0]));
    if (res.events.some((e) => e.type === 'euchre.hand-scored')) return res;
    st = res.state;
  }
}

test('a finished hand is scored and the next is dealt to the left', () => {
  const made = finish([1, 1, 1, 1], { scores: { Gold: 3, Silver: 4 } });
  assert.deepEqual(made.state.scores, { Gold: 4, Silver: 4 });
  assert.deepEqual(made.state.lastHand, { hand: 1, maker: 's0', team: 'Gold', alone: false, trump: 'H', taken: 3, to: 'Gold', points: 1 });
  assert.deepEqual([made.state.phase, euchre.activeSeats(made.state), view(made.state, null).dealer], ['order', ['s1'], 's0']);
  assert.equal(made.state.lastTrick, null);
  assert.deepEqual(finish([2, 0, 2, 0]).state.scores, { Gold: 2, Silver: 0 });
  assert.deepEqual(finish([4, 0, 0, 0], { alone: true }).state.scores, { Gold: 4, Silver: 0 });
  assert.deepEqual(finish([1, 2, 0, 1]).state.scores, { Gold: 0, Silver: 2 }, 'euchred');
  assert.deepEqual(finish([1, 1, 1, 1], { maker: 's1' }).state.scores, { Gold: 2, Silver: 0 });
});

test('the game ends when a pair reaches 5, 7 or 10', () => {
  for (const [name, target] of [['five', 5], ['seven', 7], ['ten', 10]] as const) {
    const at = (Gold: number) => finish([1, 1, 1, 1], { house: { stick: false, target }, scores: { Gold, Silver: target - 1 } }).state;
    assert.equal(euchre.outcome(at(target - 2)), null);
    const over = at(target - 1);
    assert.deepEqual(euchre.outcome(over), { winners: ['s0', 's2'], teamScores: { Gold: target, Silver: target - 1 } });
    assert.deepEqual(euchre.activeSeats(over), []);
    assert.match(refused(over, 's0', card('9C')), /over/);
    assert.equal(fresh({ target: name }).house.target, target);
  }
});

test('no call and no card played can be taken back, so a partner never sees one that was not meant', () => {
  let st = fresh();
  const r = createRng('no-undo');
  for (let i = 0; i < 90 && !euchre.outcome(st); i++) {
    const [seat] = euchre.activeSeats(st);
    const legal = euchre.getLegalMoves(st, seat);
    const move = legal[r.int(legal.length)];
    const res = ok(st, seat, move);
    assert.equal(Boolean(res.reveal), move.kind !== 'discard', `move ${i}`);
    st = res.state;
  }
});

test('a host accepts the options as declared', () => assert.equal(optionsProblem(euchre.options, euchre.minSeats, euchre.maxSeats), null));

test('every malformed move is refused with a reason and never throws', () => {
  const st = fresh();
  for (const move of [null, undefined, 'pass', 7, [], {}, { kind: 'jump' }, { kind: 'call' }, call('toString'), call('name-H-alone-alone'), { kind: 'call', call: ['pass'] }, { kind: 'play' }, card('8H'), card('ZZ'), { kind: 'discard', card: st.zones['hand:s0'][0] }]) assert.ok(refused(st, 's0', move).length > 8);
});

test('random matches with every pair of options leak nothing, replay the same and never stick', async () => {
  const { runs } = optionRuns(euchre);
  const { problems, moves } = await admit(hostOf(euchre as unknown as Game), SEATS, { matches: runs.length, moves: 400, runs });
  assert.deepEqual(problems.map(describeProblem), []);
  assert.ok(moves > 1000);
});
