import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty, type OptionValues } from '@boardgamecommons/core';
import ohHell, { type State } from '../src/index.ts';

const TIERS = ['easy', 'normal', 'hard'] as const;
const table = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);

/** The same table to `seat`, with the other hands and the stock dealt out again. */
function reshuffled(st: State, seat: string, seed: string): State {
  const hidden = [...st.seats.filter((s) => s !== seat).map((s) => `hand:${s}`), 'stock'];
  let pool = createRng(seed).shuffle(hidden.flatMap((z) => st.zones[z]));
  const next: State = { ...st, zones: { ...st.zones } };
  for (const z of hidden) {
    const size = st.zones[z].length;
    next.zones[z] = pool.slice(0, size);
    pool = pool.slice(size);
  }
  return next;
}

for (const n of [3, 4, 7]) {
  test(`at ${n} seats every move is legal, and none changes when the hidden hands and the stock are swapped`, () => {
    let moved = 0;
    for (const tier of TIERS) {
      let st = ohHell.setup({ seats: table(n), rng: createRng(`swap:${tier}`) });
      for (let step = 0; !ohHell.outcome(st); step++) {
        const [seat] = ohHell.activeSeats(st);
        const choose = (s: State) => ohHell.computeBotMove(s, seat, createRng(`swap:${tier}:${step}`), tier);
        const move = choose(st);
        assert.ok(ohHell.getLegalMoves(st, seat).some((m) => JSON.stringify(m) === JSON.stringify(move)), `${tier}, step ${step}: ${JSON.stringify(move)} is not legal`);
        const other = reshuffled(st, seat, `${tier}:${step}`);
        assert.deepEqual(ohHell.projectView(other, seat), ohHell.projectView(st, seat), 'the swap is invisible to the seat');
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) moved++;
        assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used a hidden card`);
        const res = ohHell.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
        assert.ok(res.ok, res.ok ? '' : res.error);
        st = res.state;
      }
    }
    assert.ok(moved > 400, `only ${moved} swaps changed a hidden card`);
  });
}

test('every way to play the match gives legal moves at every level', () => {
  const houses: OptionValues[] = [{ scoring: 'tricks', most: 'ten' }, { scoring: 'misses', order: 'up', hook: false }];
  for (const [i, options] of houses.entries()) {
    for (const tier of TIERS) {
      const rng = createRng(`house:${i}`);
      let st = ohHell.setup({ seats: table(5), rng, options });
      while (!ohHell.outcome(st)) {
        const [seat] = ohHell.activeSeats(st);
        const res = ohHell.applyMove(st, seat, ohHell.computeBotMove(st, seat, rng, tier), rng);
        assert.ok(res.ok, res.ok ? '' : res.error);
        st = res.state;
      }
    }
  }
});

const base = ohHell.setup({ seats: table(4), rng: createRng('sense') });
/** A hand with hearts trumps, by default the fifth of the match with three cards each, where s0 holds `mine` and the rest of the pack is dealt to the others. */
function at(mine: string[], trick: string[], over: Partial<State>): State {
  const zones: State['zones'] = Object.fromEntries(Object.keys(base.zones).map((z) => [z, []]));
  const pack = createRng('rest').shuffle([...base.zones.stock, ...base.zones.turned, ...table(4).flatMap((s) => base.zones[`hand:${s}`])]).filter((c) => ![...mine, ...trick, '4H'].includes(c));
  Object.assign(zones, { turned: ['4H'], trick, 'hand:s0': mine });
  ['s1', 's2', 's3'].forEach((s, i) => (zones[`hand:${s}`] = pack.splice(0, mine.length - (i < trick.length ? 1 : 0))));
  zones.stock = pack;
  return { ...base, zones, handNo: 4, ...over };
}
const pick = (st: State, tier: BotDifficulty) => ohHell.computeBotMove(st, 's0', createRng('x'), tier);

test('a bot takes tricks while it needs them, and ducks once it has them', () => {
  const play = (mine: string[], trick: string[], mineBid: number, tier: BotDifficulty) =>
    pick(at(mine, trick, { phase: 'play', leader: 's1', bids: { s0: mineBid, s1: 1, s2: 1, s3: 0 } }), tier);
  for (const tier of ['normal', 'hard'] as const) {
    // Last to play, holding a card that wins the trick and one that loses it.
    assert.deepEqual(play(['KD', '8D', '2C'], ['5D', '9D', '7D'], 1, tier), { kind: 'play', card: 'KD' }, tier);
    assert.deepEqual(play(['KD', '8D', '2C'], ['5D', '9D', '7D'], 0, tier), { kind: 'play', card: '8D' }, tier);
    // Out of the suit led: trump in for a trick, or throw away the card most likely to win one.
    assert.deepEqual(play(['3H', '6C', '2S'], ['5D', '9D', '7D'], 1, tier), { kind: 'play', card: '3H' }, tier);
    assert.deepEqual(play(['AC', '3C', '2S'], ['5D', '9D', '7D'], 0, tier), { kind: 'play', card: 'AC' }, tier);
  }
});

test('a bot bids what its hand is worth, and never the bid the dealer is barred from', () => {
  // Nobody has bid yet, and s0 is first.
  const none = { s0: null, s1: null, s2: null, s3: null };
  for (const tier of ['normal', 'hard'] as const) {
    assert.deepEqual(pick(at(['AH', 'KH', 'QH'], [], { phase: 'bid', bids: none }), tier), { kind: 'bid', tricks: 3 }, tier);
    assert.deepEqual(pick(at(['2C', '3D', '2S'], [], { phase: 'bid', bids: none }), tier), { kind: 'bid', tricks: 0 }, tier);
    // In the sixth hand, two cards each, s0 deals and holds one sure trick, but the others have bid one between them.
    const barred = at(['AH', '2C'], [], { phase: 'bid', handNo: 5, leader: 's1', bids: { s0: null, s1: 1, s2: 0, s3: 0 } });
    assert.equal(ohHell.projectView(barred, 's0').barred, 1);
    const bid = pick(barred, tier);
    assert.ok(ohHell.getLegalMoves(barred, 's0').some((m) => JSON.stringify(m) === JSON.stringify(bid)), `${tier}: ${JSON.stringify(bid)}`);
  }
});

/** The share of matches won by one seat at `high` against the rest at `low`, taking turns at where it sits. */
function share(n: number, high: BotDifficulty, low: BotDifficulty, games: number): number {
  const seats = table(n);
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = seats[g % n];
    const rng = createRng(`share:${g}`);
    let st = ohHell.setup({ seats, rng });
    while (!ohHell.outcome(st)) {
      const [seat] = ohHell.activeSeats(st);
      const res = ohHell.applyMove(st, seat, ohHell.computeBotMove(st, seat, rng, seat === strong ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    const { winners } = ohHell.outcome(st)!;
    won += winners.includes(strong) ? 1 / winners.length : 0;
  }
  return won / games;
}

// The seeds are fixed, so these cannot flake. `node scripts/bot-levels.ts oh-hell` plays the games behind them.
test('each level beats the one below', () => {
  const normal = share(4, 'normal', 'easy', 300);
  const hard = share(4, 'hard', 'normal', 150);
  console.log(`at a table of four, one normal wins ${(normal * 100).toFixed(0)}% against easy and one hard ${(hard * 100).toFixed(0)}% against normal; an equal share is 25%`);
  assert.ok(normal >= 0.32, `normal won ${normal}`);
  assert.ok(hard >= 0.34, `hard won ${hard}`);
});
