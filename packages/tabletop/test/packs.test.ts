// Packs that are not 52 cards, trumps that reorder them, auctions and kitties.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auction, hand, kitty, playingCards, tricks, trumps, zones, type AuctionRules, type Call } from '../src/index.ts';

const { pack, bowers, joker } = playingCards;
const SEATS = ['s0', 's1', 's2', 's3'];
const count = (cards: readonly string[], card: string) => cards.filter((c) => c === card).length;

test('packs of 24, 32, 43 and 48 cards hold what they should', () => {
  assert.deepEqual(pack(), playingCards.ids);
  assert.equal(pack({ from: '9' }).length, 24);
  assert.equal(pack({ from: '7' }).length, 32);
  assert.equal(new Set(pack({ from: '7' })).size, 32);
  const five = pack({ from: { C: '5', S: '5', D: '4', H: '4' }, jokers: 1 });
  assert.equal(five.length, 43);
  assert.deepEqual([count(five, '4D'), count(five, '4H'), count(five, '4C'), count(five, '4S'), count(five, joker)], [1, 1, 0, 0, 1]);
  const doubled = pack({ from: '9', copies: 2 });
  assert.equal(doubled.length, 48);
  assert.ok(doubled.every((c) => count(doubled, c) === 2), 'both copies have one name');
  assert.throws(() => pack({ from: '1' }), /no such rank/);
  assert.equal(playingCards.name(joker), 'the joker');
  assert.deepEqual(['2C', 'X', 'AH'].sort(playingCards.compare), ['X', '2C', 'AH']);
});

/** [what is tried, the cards, the trick, the winning place, a hand, what it must follow] */
type Row = [string, ReturnType<typeof trumps> | typeof playingCards | { suit: (c: string) => string; rank: (c: string) => number; trump: string; named: string }, string[], number, string[], string | null];
const euchre = trumps({ suit: 'H', top: bowers('H') });
const fiveHundred = trumps({ suit: 'S', top: [joker, ...bowers('S')] });
const noTrumps = trumps({ top: [joker] });
const grand = trumps({ top: ['JC', 'JS', 'JH', 'JD'], ranks: ['7', '8', '9', 'Q', 'K', '10', 'A'] });
const doppelkopf = trumps({ suit: 'D', top: ['10H', 'QC', 'QS', 'QH', 'QD', 'JC', 'JS', 'JH', 'JD'], ranks: ['9', 'K', '10', 'A'] });
const pinochle = trumps({ suit: 'C', ranks: ['9', 'J', 'Q', 'K', '10', 'A'] });

const TABLE: Row[] = [
  // Bowers.
  ['the right bower beats the left', euchre, ['JD', 'AH', 'JH', 'KH'], 2, ['9H', 'AD'], 'H'],
  ['the left bower beats the ace of trumps', euchre, ['AH', 'JD', '9H', 'QH'], 1, ['AD', 'KD'], null],
  ['the left bower must follow trumps', euchre, ['9H', '10H', 'QH', 'KH'], 3, ['JD', 'AC'], 'H'],
  ['the left bower does not follow its printed suit', euchre, ['AD', 'KD', '9D', 'JD'], 3, ['JD', 'AC'], null],
  ['a led left bower asks for trumps, not diamonds', euchre, ['JD', 'AD', 'KD', '9H'], 0, ['AD', '9H'], 'H'],
  ['the other jacks are plain cards', euchre, ['JC', 'QC', '9C', '10C'], 1, ['JS', '9C'], 'C'],
  // The joker.
  ['a led joker wins and asks for trumps', fiveHundred, ['X', 'JS', 'JC', 'AS'], 0, ['JC', 'AC'], 'S'],
  ['the joker beats both bowers', fiveHundred, ['JS', 'JC', 'X', 'AS'], 2, ['X', 'AD'], 'S'],
  ['the joker may not be kept back when trumps are led', fiveHundred, ['5S', '6S', '7S', '8S'], 3, ['X', 'AD'], 'S'],
  ['the joker trumps another suit', fiveHundred, ['AD', 'X', 'KD', '4D'], 1, ['X', '4D'], 'D'],
  ['without trumps a led joker wins, and nobody can follow it', noTrumps, ['X', 'AS', 'AH', 'AC'], 0, ['AS', '2H'], null],
  ['without trumps the others follow the suit the joker was named', { ...noTrumps, named: 'H' }, ['X', 'AH', 'KH', 'AC'], 0, ['AS', '5H'], 'H'],
  ['a hand without the named suit is free', { ...noTrumps, named: 'H' }, ['X', 'AH', 'KH', 'AC'], 0, ['AS', '5C'], null],
  ['without trumps the joker beats a suit it can follow no other way', noTrumps, ['AD', 'KD', 'X', '4D'], 2, ['X', 'AS'], null],
  ['without trumps the jacks are plain cards', noTrumps, ['JS', 'JC', 'QS', 'JH'], 2, ['JC', '4H'], null],
  // Cards that are always trumps.
  ['with only jacks for trumps, clubs is highest', grand, ['JS', 'JC', 'AS', 'JH'], 1, ['JD', 'AS'], 'T'],
  ['a jack does not follow its printed suit', grand, ['10H', 'AH', 'KH', 'JH'], 3, ['JH', 'AS'], null],
  ['a ten beats a king', grand, ['KH', '10H', '9H', 'QH'], 1, ['7H'], 'H'],
  // Doubled packs.
  ['of two the same, the first wins', pinochle, ['AH', 'AH', '10H', 'KH'], 0, ['AH', '9C'], 'H'],
  ['of two the same trumps, the first wins', pinochle, ['9H', 'AC', 'AC', '10C'], 1, ['9C', '9C'], null],
  ['the ten of hearts is the highest trump, and the first of two', doppelkopf, ['QC', '10H', '10H', 'QC'], 1, ['10H', 'AH'], 'D'],
  ['a queen of hearts follows trumps', doppelkopf, ['9D', 'AD', 'QH', '10D'], 2, ['QH', 'AH'], 'D'],
  ['the ten of hearts does not follow hearts', doppelkopf, ['AH', 'KH', '9H', 'KH'], 0, ['10H', '9S'], null],
  ['a doubled left bower follows trumps', euchre, ['AH', 'JD', 'JD', '9H'], 1, ['JD', 'JD', 'AS'], 'H'],
];
for (const [what, cards, trick, wins, held, follow] of TABLE)
  test(`trumps: ${what}`, () => {
    assert.equal(tricks.winner(trick, cards), wins);
    assert.equal(tricks.mustFollow(held, trick, cards), follow);
  });

test('in every suit the two bowers are the two highest trumps, and each suit has the right number of cards', () => {
  for (const s of playingCards.suits) {
    const cards = trumps({ suit: s, top: bowers(s) });
    const order = pack({ from: '9' }).filter((c) => cards.suit(c) === s).sort(cards.compare);
    assert.deepEqual(order.slice(-3), [`A${s}`, bowers(s)[1], bowers(s)[0]]);
    assert.equal(order.length, 7);
    assert.equal(pack({ from: '9' }).filter((c) => cards.suit(c) === playingCards.suit(bowers(s)[1])).length, 5);
  }
});

test('a hand is sorted with every trump together at the end', () => {
  assert.deepEqual(['X', 'JC', 'JS', 'AS', '4D', 'AC', 'JH', '5S'].sort(fiveHundred.compare), ['AC', '4D', 'JH', '5S', 'AS', 'JC', 'JS', 'X']);
});

test('moving one of two identical cards leaves the other where it was', () => {
  const z = { 'hand:s0': ['9H', 'AC'], 'hand:s1': ['9H', '9H'], trick: [] };
  assert.deepEqual(zones.move(z, '9H', 'trick', 'hand:s1'), { 'hand:s0': ['9H', 'AC'], 'hand:s1': ['9H'], trick: ['9H'] });
  assert.throws(() => zones.move(z, 'AC', 'trick', 'hand:s1'), /in no zone/);
  assert.throws(() => zones.move(z, 'AC', 'trick', 'hand:s9'), /in no zone/);
});

const auctionOf = (rules: AuctionRules, first: string, said: string) => {
  const calls: Call[] = [];
  for (const call of said.split(' ').filter(Boolean)) {
    const seat = auction.turn(SEATS, first, calls, rules)!;
    assert.ok(seat, `the auction was over before ${call}`);
    assert.ok(auction.legal(SEATS, first, calls, rules, seat).includes(call), `${seat} may not say ${call}`);
    calls.push({ seat, call });
  }
  return { calls, turn: auction.turn(SEATS, first, calls, rules), standing: auction.standing(calls), may: (seat: string) => auction.legal(SEATS, first, calls, rules, seat) };
};
const BRIDGE: AuctionRules = { bids: [1, 2, 3, 4, 5, 6, 7].flatMap((n) => ['C', 'D', 'H', 'S', 'N'].map((s) => n + s)), sides: { s0: 'NS', s1: 'EW', s2: 'NS', s3: 'EW' } };

test('an auction where a pass leaves you in ends on three passes after a call, or four with no bid', () => {
  assert.equal(BRIDGE.bids.length, 35);
  assert.deepEqual(auctionOf(BRIDGE, 's1', '').may('s1'), [...BRIDGE.bids, 'pass']);
  assert.equal(auctionOf(BRIDGE, 's1', 'pass pass pass').turn, 's0');
  assert.deepEqual([auctionOf(BRIDGE, 's1', 'pass pass pass pass').turn, auctionOf(BRIDGE, 's1', 'pass pass pass pass').standing], [null, null]);
  const back = auctionOf(BRIDGE, 's0', 'pass 1H pass 2H 2S pass pass');
  assert.deepEqual([back.turn, back.standing], ['s3', { seat: 's0', bid: '2S', doubled: 1 }]);
  assert.equal(auctionOf(BRIDGE, 's0', 'pass 1H pass 2H 2S pass pass pass').turn, null);
  assert.equal(back.may('s3')[0], '2N', 'a bid must be higher');
  assert.deepEqual(back.may('s1'), [], 'not your turn');
  assert.deepEqual(auctionOf(BRIDGE, 's0', '7N').may('s1'), ['double', 'pass']);
});

test('only rivals double and only the bidder’s side redoubles, and a new bid clears it', () => {
  assert.ok(!auctionOf(BRIDGE, 's0', '').may('s0').includes('double'), 'nothing to double');
  assert.ok(!auctionOf(BRIDGE, 's0', '1C pass').may('s2').includes('double'), 'not your partner’s bid');
  const doubled = auctionOf(BRIDGE, 's0', '1C double');
  assert.equal(doubled.standing!.doubled, 2);
  assert.ok(doubled.may('s2').includes('redouble') && !doubled.may('s2').includes('double'));
  assert.ok(!auctionOf(BRIDGE, 's0', '1C double pass').may('s3').includes('redouble'));
  assert.ok(!auctionOf(BRIDGE, 's0', '1C double redouble').may('s3').some((c) => /double/.test(c)));
  assert.equal(auctionOf(BRIDGE, 's0', '1C double redouble pass pass').turn, 's1', 'a redouble gives everyone another turn');
  assert.deepEqual(auctionOf(BRIDGE, 's0', '1C double 1D').standing, { seat: 's2', bid: '1D', doubled: 1 });
});

test('an auction where a pass is final goes round those still in, and stops when the bidder is alone', () => {
  const rules: AuctionRules = { bids: ['6S', '6C', '6D', '6H', '6N', '7S'], passIsOut: true };
  assert.equal(auctionOf(rules, 's2', '6S pass 6C').turn, 's1');
  assert.equal(auctionOf(rules, 's2', '6S pass 6C pass').turn, 's2', 's3 is out');
  const done = auctionOf(rules, 's2', '6S pass 6C pass pass');
  assert.deepEqual([done.turn, done.standing], [null, { seat: 's0', bid: '6C', doubled: 1 }]);
  assert.equal(auctionOf(rules, 's0', 'pass pass pass').turn, 's3', 'the last may still bid');
  assert.equal(auctionOf(rules, 's0', 'pass pass pass 6S').turn, null);
  assert.equal(auctionOf(rules, 's0', 'pass pass pass pass').turn, null);
  assert.ok(!done.may('s0').includes('double'));
});

test('a kitty is seen by its owner and nobody else, a spectator included', () => {
  const cards = ['4D', 'X', '5S'];
  assert.deepEqual(kitty.seen(cards, 's1', 's1'), cards);
  for (const viewer of ['s0', null]) assert.deepEqual(kitty.seen(cards, 's1', viewer), []);
  for (const viewer of ['s0', null]) assert.deepEqual(kitty.seen(cards, null, viewer), [], 'nobody has won it yet');
});

test('a discard is the right number of cards out of that hand, two of a card included', () => {
  assert.deepEqual(kitty.discard(['9H', 'AC', '9H', 'X'], ['9H', '9H'], 2), { hand: ['AC', 'X'], kitty: ['9H', '9H'] });
  assert.equal(kitty.discard(['9H', 'AC'], ['9H', '9H'], 2), null);
  assert.equal(kitty.discard(['9H', 'AC'], ['9H'], 2), null);
});

test('audiences name who may see each hidden card, and leave out what everyone sees', () => {
  assert.deepEqual(hand.audiences({ s0: ['9H', '9H', 'AC'], s1: ['9H', 'KD'] }, ['X', 'KD'], ['AC']), { '9H': ['s0', 's1'], KD: ['s1'], X: [] });
});
