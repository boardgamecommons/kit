import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import euchre, { type Move, type State } from '../src/index.ts';

const SEATS = ['s0', 's1', 's2', 's3'];
const TIERS = ['easy', 'normal', 'hard'] as const;
const dealerOf = (st: State) => SEATS[(st.handNo + 3) % 4];

/** The same table to `seat`, with every card it can't know dealt out again: the other hands, its partner's included, the kitty, and the card
 * laid away unless `seat` laid it. A turned card the dealer took and has not played goes back to the dealer's hand, or to the laid pile. */
function reshuffled(st: State, seat: string, seed: string, turnedTo: 'hand' | 'laid'): State {
  const dealer = `hand:${dealerOf(st)}`;
  const hidden = [...SEATS.filter((s) => s !== seat).map((s) => `hand:${s}`), 'kitty', ...(seat === dealerOf(st) ? [] : ['laid'])];
  const cards = hidden.flatMap((z) => st.zones[z]);
  const kept = cards.includes(st.turned) ? (turnedTo === 'laid' && st.zones.laid.length ? 'laid' : dealer) : null;
  let pool = createRng(seed).shuffle(cards.filter((c) => c !== st.turned));
  const zones = { ...st.zones };
  for (const z of hidden) {
    const n = st.zones[z].length - (z === kept ? 1 : 0);
    zones[z] = [...(z === kept ? [st.turned] : []), ...pool.slice(0, n)];
    pool = pool.slice(n);
  }
  return { ...st, zones };
}

test('no level calls, lays away or plays differently when the cards it cannot see are swapped', () => {
  const moved = { call: 0, discard: 0, play: 0 };
  const turned = { hand: 0, laid: 0 };
  for (const tier of TIERS) {
    let st = euchre.setup({ seats: SEATS, rng: createRng(`swap:${tier}`) });
    for (let step = 0; st.handNo < 6; step++) {
      const [seat] = euchre.activeSeats(st);
      const choose = (s: State) => euchre.computeBotMove(s, seat, createRng(`swap:${tier}:${step}`), tier);
      const move = choose(st);
      assert.ok(euchre.getLegalMoves(st, seat).some((m) => JSON.stringify(m) === JSON.stringify(move)), `${tier}, step ${step}: ${JSON.stringify(move)} is not legal`);
      for (const to of ['hand', 'laid'] as const) {
        const other = reshuffled(st, seat, `${tier}:${step}:${to}`, to);
        assert.deepEqual(euchre.projectView(other, seat), euchre.projectView(st, seat), 'the swap is invisible to the seat');
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) moved[move.kind]++;
        if (seat !== dealerOf(st) && other.zones[to === 'laid' ? 'laid' : `hand:${dealerOf(st)}`].includes(st.turned)) turned[to]++;
        assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used a hidden card`);
      }
      const res = euchre.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
  }
  assert.ok(moved.call > 60 && moved.discard > 10 && moved.play > 400, `too few swaps changed a hidden card: ${JSON.stringify(moved)}`);
  assert.ok(turned.hand > 50 && turned.laid > 50, `the turned card was too rarely in doubt: ${JSON.stringify(turned)}`);
});

/** A table where s0 holds `mine` and the others hold what is left of the pack. s0 calls first, or last as the dealer. */
function table(mine: string[], over: Partial<State> & { turned: string; trick?: string[] }): State {
  const { trick = [], ...rest } = over;
  const base = euchre.setup({ seats: SEATS, rng: createRng('table') });
  let pool = playingCards.pack({ from: '9' }).filter((c) => ![...mine, ...trick, over.turned].includes(c));
  const zones: State['zones'] = { ...Object.fromEntries(Object.keys(base.zones).map((z) => [z, []])), trick, up: [over.turned], 'hand:s0': mine };
  SEATS.slice(1).forEach((s, i) => {
    const n = mine.length - (i < trick.length ? 1 : 0);
    zones[`hand:${s}`] = pool.slice(0, n);
    pool = pool.slice(n);
  });
  return { ...base, zones: { ...zones, kitty: pool.slice(0, 3) }, ...rest };
}
const passes = (first: number, n: number) => Array.from({ length: n }, (_, i) => ({ seat: SEATS[(first + i) % 4], call: 'pass' }));

test('normal and hard call and play with plain sense', () => {
  for (const tier of ['normal', 'hard'] as const) {
    const pick = (st: State) => euchre.computeBotMove(st, 's0', createRng('x'), tier);
    const call = (st: State) => (pick(st) as Move & { kind: 'call' }).call;
    assert.match(call(table(['JH', 'JD', 'AH', '9C', '10S'], { turned: '9H' })), /^order/, `${tier}: both bowers and the ace`);
    assert.equal(call(table(['9C', '10C', '9D', 'QD', '10S'], { turned: 'KH' })), 'pass', `${tier}: rubbish`);
    const stuck = table(['9C', '10C', '9D', 'QD', '10S'], { turned: 'KH', handNo: 1, phase: 'name', calls: passes(1, 7), house: { stick: true, target: 10 } });
    assert.match(call(stuck), /^name-/, `${tier}: the dealer must name`);
    // The dealer has taken the nine of hearts, and the lone club makes a void.
    const calls = [...passes(1, 3), { seat: 's0', call: 'order' }];
    const took = table(['JH', 'AH', '9H', '9C', 'AS', 'KS'], { turned: '9H', handNo: 1, phase: 'discard', trump: 'H', maker: 's0', leader: 's1', calls });
    for (const s of SEATS.slice(1)) took.zones[`hand:${s}`].pop();
    took.zones.up = [];
    assert.deepEqual(pick(took), { kind: 'discard', card: '9C' }, tier);
    // s2 is winning with the ace, and s0 is last to play with no diamond.
    const last = table(['9H', '10C', '9S', 'QS'], { turned: '9C', phase: 'play', trump: 'H', maker: 's1', leader: 's1', trick: ['KD', 'AD', '9D'] });
    assert.notDeepEqual(pick(last), { kind: 'play', card: '9H' }, `${tier}: trumped a partner’s ace`);
    // s1 is winning with it instead, so the trump goes in.
    const theirs = table(['9H', '10C', '9S', 'QS'], { turned: '9C', phase: 'play', trump: 'H', maker: 's1', leader: 's1', trick: ['AD', 'KD', '9D'] });
    assert.deepEqual(pick(theirs), { kind: 'play', card: '9H' }, tier);
  }
});

/** The share of games won by a pair at `high` against a pair at `low`, taking turns at who calls first. */
function share(high: BotDifficulty, low: BotDifficulty, games: number, options?: Record<string, string | boolean>): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = g % 2 ? ['s1', 's3'] : ['s0', 's2'];
    const rng = createRng(`share:${g}`);
    let st = euchre.setup({ seats: SEATS, rng, options });
    while (!euchre.outcome(st)) {
      const [seat] = euchre.activeSeats(st);
      const res = euchre.applyMove(st, seat, euchre.computeBotMove(st, seat, rng, strong.includes(seat) ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    won += euchre.outcome(st)!.winners.includes(strong[0]) ? 1 : 0;
  }
  return won / games;
}

test('every level finishes games under every house rule', () => {
  for (const stick of [false, true]) {
    for (const target of ['five', 'seven', 'ten']) {
      share('hard', 'easy', 2, { stick, target });
      share('normal', 'easy', 2, { stick, target });
    }
  }
});

// The seeds are fixed, so these cannot flake. `node scripts/bot-levels.ts euchre` plays the games behind them.
test('each level beats the one below', () => {
  const normal = share('normal', 'easy', 200);
  const hard = share('hard', 'normal', 100);
  console.log(`normal beats easy ${(normal * 100).toFixed(0)}%, hard beats normal ${(hard * 100).toFixed(0)}%`);
  assert.ok(normal >= 0.68, `normal won ${normal}`);
  assert.ok(hard >= 0.53, `hard won ${hard}`);
});
