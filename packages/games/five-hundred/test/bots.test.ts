import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import game, { packFor, type Move, type State } from '../src/index.ts';
import { redealt } from './hidden.ts';

const FOUR = ['s0', 's1', 's2', 's3'];
const THREE = FOUR.slice(0, 3);
const TIERS = ['easy', 'normal', 'hard'] as const;
const MISERES = ['misere', 'open-misere'];

/** A table where `bidder` has won with `bid`, whatever they hold. */
function won(seats: string[], bid: string, bidder: string, seed: string): State {
  let st = game.setup({ seats, rng: createRng(seed) });
  const calls = seats.map((seat) => ({ seat, call: seat === bidder ? bid : 'pass' }));
  st = { ...st, calls, phase: 'lay', bidder, bid, leader: bidder, picked: st.zones.kitty, zones: { ...st.zones, [`hand:${bidder}`]: [...st.zones[`hand:${bidder}`], ...st.zones.kitty], kitty: [] } };
  return st;
}

test('no level bids, lays away or plays differently when the cards it cannot see are swapped', () => {
  const moved: Record<string, number> = { call: 0, lay: 0, play: 0, name: 0, open: 0 };
  for (const seats of [FOUR, THREE])
    for (const tier of TIERS) {
      // Two hands from the deal, then each contract without trumps, which bots reach too seldom to wait for.
      const starts = [game.setup({ seats, rng: createRng(`swap:${tier}`) }), ...['7-N', ...MISERES].map((bid) => won(seats, bid, 's1', `swap:${bid}:${tier}`))];
      for (const [n, start] of starts.entries()) {
        let st = start;
        const last = n ? 1 : 2;
        for (let step = 0; st.handNo < last && !game.outcome(st); step++) {
          const [seat] = game.activeSeats(st);
          const choose = (s: State) => game.computeBotMove(s, seat, createRng(`swap:${n}:${step}`), tier);
          const move = choose(st);
          const res = game.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
          assert.ok(res.ok, res.ok ? '' : `${tier}, step ${step}: ${JSON.stringify(move)}: ${res.error}`);
          for (const k of [0, 1]) {
            const other = redealt(st, seat, `${tier}:${step}:${k}`);
            assert.deepEqual(game.projectView(other, seat), game.projectView(st, seat), 'the swap is invisible to the seat');
            if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) moved[move.kind]++, (moved.open += Number(st.bid === 'open-misere' && st.tricksDone > 0));
            assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used a hidden card`);
          }
          st = res.state;
        }
      }
    }
  console.log(JSON.stringify(moved));
  assert.ok(moved.call > 60 && moved.lay > 40 && moved.play > 800 && moved.open > 40, `too few swaps changed a hidden card: ${JSON.stringify(moved)}`);
});

/** A table where s0 holds `mine` and bids first, and the others hold what is left of the pack. */
function table(mine: string[], over: Partial<State> = {}): State {
  const base = game.setup({ seats: FOUR, rng: createRng('table') });
  const pool = createRng('rest').shuffle(packFor(4).filter((c) => !mine.includes(c)));
  const zones = { ...base.zones, 'hand:s0': mine, 'hand:s1': pool.slice(0, 10), 'hand:s2': pool.slice(10, 20), 'hand:s3': pool.slice(20, 30), kitty: pool.slice(30, 33) };
  return { ...base, zones, ...over };
}

test('normal and hard bid and play with plain sense', () => {
  for (const tier of ['normal', 'hard'] as const) {
    const pick = (st: State) => game.computeBotMove(st, 's0', createRng('x'), tier);
    const call = (st: State) => (pick(st) as Move & { kind: 'call' }).call;
    assert.match(call(table(['X', 'JH', 'JD', 'AH', 'KH', 'QH', '10H', 'AC', 'AS', '5C'])), /^([89]|10)-[HN]$/, `${tier}: a wall of hearts`);
    assert.equal(call(table(['8C', 'KC', 'QC', '9S', 'KS', '10D', 'QD', '9H', 'QH', '7H'])), 'pass', `${tier}: rubbish`);
    const low = ['4H', '5H', '6H', '5C', '6C', '7C', '5S', '6S', '4D', '5D'];
    assert.match(call(table(low, { calls: [{ seat: 's0', call: '6-S' }, { seat: 's1', call: '7-S' }, { seat: 's2', call: 'pass' }, { seat: 's3', call: 'pass' }] })), /misere/, `${tier}: nothing that can win`);
    // s2 is winning with the ace, and s0 is last to play with no diamond.
    const last = (trick: string[]) => {
      const st = table(['9H', '10C', '9S', 'QS'], { phase: 'play', bid: '7-H', bidder: 's1', leader: 's1', tricksDone: 6 });
      return { ...st, zones: { ...st.zones, trick, kitty: [] } };
    };
    assert.notDeepEqual(pick(last(['KD', 'AD', '9D'])), { kind: 'play', card: '9H' }, `${tier}: trumped a partner’s ace`);
    assert.deepEqual(pick(last(['AD', 'KD', '9D'])), { kind: 'play', card: '9H' }, tier);
  }
});

/** The share of games won by `high` against `low`: a pair of each, or one of the first against two of the second. */
function share(high: BotDifficulty, low: BotDifficulty, games: number, seats = FOUR, options?: Record<string, boolean>): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = seats.length === 3 ? [`s${g % 3}`] : g % 2 ? ['s1', 's3'] : ['s0', 's2'];
    const rng = createRng(`share:${g}`);
    let st = game.setup({ seats, rng, options });
    while (!game.outcome(st)) {
      const [seat] = game.activeSeats(st);
      const res = game.applyMove(st, seat, game.computeBotMove(st, seat, rng, strong.includes(seat) ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    const { winners } = game.outcome(st)!;
    won += winners.includes(strong[0]) ? 1 / (seats.length === 3 ? winners.length : 1) : 0;
  }
  return won / games;
}

test('every level finishes games with and without misère, at three seats and four', () => {
  for (const seats of [FOUR, THREE]) for (const misere of [false, true]) for (const [a, b] of [['hard', 'easy'], ['normal', 'easy']] as const) share(a, b, 1, seats, { misere });
});

// The seeds are fixed, so these cannot flake. `node scripts/bot-levels.ts five-hundred` plays the games behind them.
test('each level beats the one below, in pairs and alone', () => {
  const [normal, hard] = [share('normal', 'easy', 80), share('hard', 'normal', 40)];
  const [normal3, hard3] = [share('normal', 'easy', 60, THREE), share('hard', 'normal', 30, THREE)];
  const said = [normal, hard, normal3, hard3].map((x) => `${(x * 100).toFixed(0)}%`);
  console.log(`pairs: normal beats easy ${said[0]}, hard beats normal ${said[1]}; three players, where a third is even: ${said[2]}, ${said[3]}`);
  assert.ok(normal >= 0.62 && hard >= 0.55 && normal3 >= 0.38 && hard3 >= 0.38, said.join(' '));
});
