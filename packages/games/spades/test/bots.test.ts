import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import spades, { type State } from '../src/index.ts';

const SEATS = ['s0', 's1', 's2', 's3'];
const TIERS = ['easy', 'normal', 'hard'] as const;

/** The same table to `seat`, with the other three hands, its partner's included, dealt out again. */
function reshuffled(st: State, seat: string, seed: string): State {
  const others = SEATS.filter((s) => s !== seat);
  let pool = createRng(seed).shuffle(others.flatMap((s) => st.zones[`hand:${s}`]));
  const next: State = { ...st, zones: { ...st.zones } };
  for (const s of others) {
    const size = st.zones[`hand:${s}`].length;
    next.zones[`hand:${s}`] = pool.slice(0, size);
    pool = pool.slice(size);
  }
  return next;
}

test('no level bids or plays differently when the cards it cannot see are swapped, so partners share only bids and cards played', () => {
  let moved = 0;
  for (const tier of TIERS) {
    let st = spades.setup({ seats: SEATS, rng: createRng(`swap:${tier}`) });
    for (let step = 0; st.handNo < 2; step++) {
      const [seat] = spades.activeSeats(st);
      const choose = (s: State) => spades.computeBotMove(s, seat, createRng(`swap:${tier}:${step}`), tier);
      const move = choose(st);
      assert.ok(spades.getLegalMoves(st, seat).some((m) => JSON.stringify(m) === JSON.stringify(move)), `${tier}, step ${step}: ${JSON.stringify(move)} is not legal`);
      for (let k = 0; k < 2; k++) {
        const other = reshuffled(st, seat, `${tier}:${step}:${k}`);
        assert.deepEqual(spades.projectView(other, seat), spades.projectView(st, seat), 'the swap is invisible to the seat');
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) moved++;
        assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used a hidden card`);
      }
      const res = spades.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
  }
  assert.ok(moved > 400, `only ${moved} swaps changed a hidden card`);
});

test('a bot holds back when its partner is winning, and covers its partner’s nil', () => {
  const base = spades.setup({ seats: SEATS, rng: createRng('team') });
  const at = (bids: State['bids'], trick: string[], mine: string[]): State => {
    const zones: State['zones'] = Object.fromEntries(Object.keys(base.zones).map((z) => [z, []]));
    zones.trick = trick;
    zones['hand:s0'] = mine;
    const rest = Array.from({ length: 3 }, (_, i) => ['4H', '5H', '6H'].map((c) => c.replace('H', 'CDH'[i])));
    SEATS.slice(1).forEach((s, i) => (zones[`hand:${s}`] = rest[i].slice(0, mine.length - (i < trick.length ? 1 : 0))));
    return { ...base, zones, phase: 'play', bids, leader: 's1', tricksDone: 10 };
  };
  for (const tier of ['normal', 'hard'] as const) {
    const pick = (st: State) => spades.computeBotMove(st, 's0', createRng('x'), tier);
    // s2 is winning with the ace, and s0 is last to play.
    assert.deepEqual(pick(at({ s0: 3, s1: 3, s2: 3, s3: 3 }, ['3D', 'AD', '7D'], ['KD', '2D', '8S'])), { kind: 'play', card: '2D' }, tier);
    // The same trick, but s2 bid nil and is winning it with the nine.
    assert.deepEqual(pick(at({ s0: 3, s1: 3, s2: 0, s3: 3 }, ['3D', '9D', '7D'], ['KD', '2D', '8S'])), { kind: 'play', card: 'KD' }, tier);
  }
});

/** The share of games won by a pair at `high` against a pair at `low`, taking turns at who bids first. */
function share(high: BotDifficulty, low: BotDifficulty, games: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = g % 2 ? ['s1', 's3'] : ['s0', 's2'];
    const rng = createRng(`share:${g}`);
    let st = spades.setup({ seats: SEATS, rng });
    while (!spades.outcome(st)) {
      const [seat] = spades.activeSeats(st);
      const res = spades.applyMove(st, seat, spades.computeBotMove(st, seat, rng, strong.includes(seat) ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    won += spades.outcome(st)!.winners.includes(strong[0]) ? 1 : 0;
  }
  return won / games;
}

// The seeds are fixed, so these cannot flake. `node scripts/bot-levels.ts spades` plays the games behind them.
test('each level beats the one below', () => {
  const normal = share('normal', 'easy', 100);
  const hard = share('hard', 'normal', 60);
  console.log(`normal beats easy ${(normal * 100).toFixed(0)}%, hard beats normal ${(hard * 100).toFixed(0)}%`);
  assert.ok(normal >= 0.6, `normal won ${normal}`);
  assert.ok(hard >= 0.55, `hard won ${hard}`);
});
