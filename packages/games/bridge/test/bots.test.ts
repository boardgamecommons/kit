import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import bridge, { type State } from '../src/index.ts';
import { measure } from '../../../../scripts/bridge-contracts.ts';
import { PACK, SEATS, playing, redealt } from './hidden.ts';

const TIERS = ['easy', 'normal', 'hard'] as const;
const fresh = (seed = 'table', options?: Record<string, string>) => bridge.setup({ seats: SEATS, rng: createRng(seed), options });

test('no level calls or plays differently when the cards it cannot see are swapped', () => {
  const moved = { call: 0, lead: 0, dummy: 0, play: 0 };
  for (const tier of TIERS) {
    let st = fresh(`swap:${tier}`);
    for (let step = 0; st.handNo < 2; step++) {
      const [seat] = bridge.activeSeats(st);
      const choose = (s: State) => bridge.computeBotMove(s, seat, createRng(`swap:${step}`), tier);
      const move = choose(st);
      const res = bridge.applyMove(st, seat, move, createRng(`apply:${step}`));
      assert.ok(res.ok, res.ok ? '' : `${tier}, step ${step}: ${JSON.stringify(move)}: ${res.error}`);
      for (const k of [0, 1]) {
        if (move.kind === 'next') break;
        const other = redealt(st, seat, `${tier}:${step}:${k}`);
        assert.deepEqual(bridge.projectView(other, seat), bridge.projectView(st, seat), 'the swap is invisible to the seat');
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) moved[move.kind === 'call' ? 'call' : st.played.length + st.zones.trick.length === 0 ? 'lead' : bridge.projectView(st, seat).turn !== seat ? 'dummy' : 'play']++;
        assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used a hidden card`);
      }
      st = res.state;
    }
  }
  assert.ok(moved.call > 40 && moved.lead > 5 && moved.dummy > 60 && moved.play > 200, `too few swaps changed a hidden card: ${JSON.stringify(moved)}`);
});

test('normal and hard take what is theirs and leave a partner’s trick alone', () => {
  for (const tier of ['normal', 'hard'] as const) {
    const pick = (st: State) => bridge.computeBotMove(st, bridge.activeSeats(st)[0], createRng('x'), tier);
    // s0 is declarer in no trumps with four tricks left, and s3, a defender, is last to play.
    const four = (trick: string[], s3: string[]) => {
      const hands = { s0: ['2D', '3D', '4D'], s1: ['7S', '8S', '9S'], s2: ['5D', '6D', '7D'], s3 };
      const gone = PACK.filter((c) => ![...Object.values(hands).flat(), ...trick].includes(c));
      const played = Array.from({ length: 9 }, (_, i) => ({ winner: 's0', cards: SEATS.map((seat, k) => ({ seat, card: gone[i * 4 + k] })) }));
      const st = playing(fresh(), '3-N', 's0', hands, { leader: 's0', played });
      return { ...st, zones: { ...st.zones, trick } };
    };
    assert.deepEqual(pick(four(['QH', '3H', '4H'], ['KH', '5H', '2C', '3C'])), { kind: 'play', card: 'KH' }, `${tier}: let the queen win`);
    assert.deepEqual(pick(four(['QH', 'AH', '4H'], ['KH', '5H', '2C', '3C'])), { kind: 'play', card: '5H' }, `${tier}: threw a king under a partner’s ace`);
  }
});

/** The share of matches won by `high` against `low`, a pair of each, with a level match shared. */
function share(high: BotDifficulty, low: BotDifficulty, games: number, options?: Record<string, string>): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = g % 2 ? ['s1', 's3'] : ['s0', 's2'];
    const rng = createRng(`share:${g}`);
    let st = bridge.setup({ seats: SEATS, rng, options });
    while (!bridge.outcome(st)) {
      const [seat] = bridge.activeSeats(st);
      const res = bridge.applyMove(st, seat, bridge.computeBotMove(st, seat, rng, strong.includes(seat) ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    const { winners } = bridge.outcome(st)!;
    won += winners.length > 2 ? 0.5 : winners.includes(strong[0]) ? 1 : 0;
  }
  return won / games;
}

test('every level finishes a rubber', () => {
  for (const [a, b] of [['hard', 'easy'], ['normal', 'easy']] as const) share(a, b, 2, { scoring: 'rubber' });
});

// The seeds are fixed, so these cannot flake. `node scripts/bot-levels.ts bridge` plays the games behind them.
test('each level beats the one below', () => {
  const [normal, hard] = [share('normal', 'easy', 80), share('hard', 'normal', 50)];
  console.log(`normal beats easy ${(normal * 100).toFixed(0)}%, hard beats normal ${(hard * 100).toFixed(0)}%`);
  assert.ok(normal >= 0.6 && hard >= 0.6, `${normal} ${hard}`);
});

// What counts as sensible is written down in RULES.md.
test('on 1,000 hands the bots reach a sensible contract on at least 85 in 100, and a game on 9 in 10 that have one', () => {
  const m = measure();
  assert.ok(m.sensible >= 850, `${m.sensible} sensible contracts`);
  assert.ok(m.near / m.bid >= 0.82, `${m.near} of ${m.bid} make, or fail by one`);
  assert.ok(m.inGame / m.games >= 0.9, `${m.inGame} of ${m.games} games reached`);
});
