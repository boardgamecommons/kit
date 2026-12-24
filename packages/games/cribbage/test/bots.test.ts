import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import cribbage, { type State } from '../src/index.ts';

const table = (n: number) => ['s0', 's1', 's2', 's3'].slice(0, n);

/** The same table to `seat`, with every card it can't see (other hands, the crib, the rest of the deck) dealt out again, and others' answers changed. */
function reshuffled(st: State, seat: string, seed: string): State {
  const rng = createRng(seed);
  const open = st.counts.some((c) => c.crib) || cribbage.projectView(st, seat).crib !== null;
  const hidden = Object.keys(st.zones).filter((z) => (z.startsWith('hand:') || (z.startsWith('crib:') && !open)) && !z.endsWith(`:${seat}`));
  const known = new Set([...Object.entries(st.zones).flatMap(([z, c]) => (hidden.includes(z) ? [] : c)), st.starter]);
  let pool = rng.shuffle(playingCards.ids.filter((c) => !known.has(c)));
  const next: State = { ...st, zones: { ...st.zones }, calls: { ...st.calls } };
  for (const z of hidden) [next.zones[z], pool] = [pool.slice(0, st.zones[z].length), pool.slice(st.zones[z].length)];
  for (const s of Object.keys(st.calls)) if (s !== seat && st.calls[s] !== null) next.calls[s] = 29 - rng.int(3);
  return next;
}

test('no level throws, plays, claims or answers differently when what it cannot see is swapped', () => {
  let moved = 0;
  for (const tier of ['easy', 'normal', 'hard'] as const)
    for (const n of [2, 3, 4]) {
      let st = cribbage.setup({ seats: table(n), rng: createRng(`swap:${tier}:${n}`), options: { muggins: true } });
      for (let step = 0; st.dealNo < 1; step++) {
        const seat = cribbage.activeSeats(st).at(-1)!;
        const choose = (s: State) => cribbage.computeBotMove(s, seat, createRng(`${tier}:${n}:${step}`), tier);
        const move = choose(st);
        assert.ok(cribbage.getLegalMoves(st, seat).some((m) => JSON.stringify(m) === JSON.stringify(move)), `${tier}, step ${step}: ${JSON.stringify(move)} is not legal`);
        for (let k = 0; k < 3; k++) {
          const other = reshuffled(st, seat, `${tier}:${step}:${k}`);
          assert.deepEqual(cribbage.projectView(other, seat), cribbage.projectView(st, seat), 'the swap is invisible to the seat');
          if (JSON.stringify([other.zones, other.calls]) !== JSON.stringify([st.zones, st.calls])) moved++;
          assert.deepEqual(choose(other), move, `${tier} for ${n}, step ${step}: the bot used something hidden`);
        }
        const res = cribbage.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
        assert.ok(res.ok, res.ok ? '' : res.error);
        st = res.state;
      }
    }
  assert.ok(moved > 300, `only ${moved} swaps changed something hidden`);
});

/** The share of games won by one seat at `high` against the others at `low`, taking turns at which seat it is. */
function share(high: BotDifficulty, low: BotDifficulty, games: number, options?: Record<string, boolean>): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = table(2)[g % 2];
    const rng = createRng(`share:${g}`);
    let st = cribbage.setup({ seats: table(2), rng, options });
    while (!cribbage.outcome(st)) {
      const [seat] = cribbage.activeSeats(st);
      const res = cribbage.applyMove(st, seat, cribbage.computeBotMove(st, seat, rng, seat === strong ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    won += cribbage.outcome(st)!.winners.includes(strong) ? 1 : 0;
  }
  return won / games;
}

// The seeds are fixed, so these cannot flake. Cribbage is mostly luck, so the edge between levels is smaller than in Spades.
test('each level beats the one below', () => {
  const normal = share('normal', 'easy', 200);
  const hard = share('hard', 'normal', 300);
  console.log(`normal beats easy ${(normal * 100).toFixed(0)}%, hard beats normal ${(hard * 100).toFixed(0)}%`);
  assert.ok(normal >= 0.65, `normal won ${normal}`);
  assert.ok(hard >= 0.53, `hard won ${hard}`);
});
