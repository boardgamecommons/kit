// Measures the contracts Bridge's bots bid, on 1,000 hands dealt from fixed seeds, against what each hand can make when every card is seen and played
// perfectly. Usage: node scripts/bridge-contracts.ts [--show n]
// Those answers are in packages/games/bridge/test/tricks.json: for each hand 20 hexadecimal digits, the tricks for clubs, diamonds, hearts, spades and
// no trumps when seat 0, 1, 2 and 3 is declarer. They were worked out once with Bo Haglund's DDS. `--deals` prints the hands for doing it again.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createRng } from '@boardgamecommons/core';
import { bidding, playingCards } from '@boardgamecommons/tabletop';
import { BIDS, STRAINS, TEAMS, boardVulnerable, duplicate, isBid, levelOf, strainOf, trickPoints, type Doubled } from '../packages/games/bridge/src/score.ts';
import { shapeOf } from '../packages/games/bridge/src/shape.ts';
import { choose, listen, words } from '../packages/games/bridge/src/system.ts';

const SEATS = ['s0', 's1', 's2', 's3'];
export const HANDS = 1000;
export const dealt = (n: number): string[][] => {
  const pack = createRng(`bridge-contracts:${n}`).shuffle([...playingCards.ids]);
  return SEATS.map((_, s) => pack.slice(s * 13, s * 13 + 13).sort(playingCards.compare));
};
export const calledOn = (hands: string[][], dealer: number): string[] => {
  const shapes = hands.map(shapeOf);
  const calls: string[] = [];
  for (;;) {
    const said = calls.map((call, i) => ({ seat: SEATS[(dealer + i) % 4], call }));
    const turn = bidding.turn(SEATS, SEATS[dealer], said, { bids: BIDS, sides: { s0: 'a', s1: 'b', s2: 'a', s3: 'b' } });
    if (turn === null) return calls;
    calls.push(choose(calls, shapes[SEATS.indexOf(turn)]));
  }
};
const GAMES = ['3-N', '4-H', '4-S', '5-C', '5-D'];

export interface Measure {
  /** Hands somebody bid. */
  bid: number;
  /** Contracts that make, or fail by one trick, when every card is seen. */
  near: number;
  /** Hands where a side holds 26 high-card points or more and can make a game, and how often it bids one. */
  games: number;
  inGame: number;
  /** Slams that make with 33 points or more, and how often one is bid; slams bid, and how many of them make. */
  slams: number;
  inSlam: number;
  slamsBid: number;
  slamsMade: number;
  /** Near, and in game where `games` asks for it. */
  sensible: number;
  /** International match points lost on each hand against the best both sides could do. */
  imps: number;
}
const IMPS = [20, 50, 90, 130, 170, 220, 270, 320, 370, 430, 500, 600, 750, 900, 1100, 1300, 1500, 1750, 2000, 2250, 2500, 3000, 3500, 4000];
const imps = (n: number) => IMPS.filter((x) => x <= Math.abs(n)).length;

/** The score for seats 0 and 2 when both sides bid as well as anybody could. */
function par(tricks: (seat: number, strain: number) => number, vulnerable: (seat: number) => boolean): number {
  const value = (side: number, bid: string): number =>
    Math.max(...[side, side + 2].map((seat) => {
      const taken = tricks(seat, STRAINS.indexOf(strainOf(bid)));
      const down = taken < levelOf(bid) + 6;
      return duplicate({ bid, doubled: down ? 2 : 1 }, vulnerable(seat), taken);
    }));
  // Each side in turn takes the bid that suits it best over the one that stands, until neither can do better.
  let [at, now, passes] = [-1, 0, 0];
  for (let side = 0; passes < 2; side = 1 - side) {
    const sign = side ? -1 : 1;
    let [best, bestAt] = [now * sign, -1];
    for (let i = at + 1; i < BIDS.length; i++) {
      const v = value(side, BIDS[i]);
      if (v > best) [best, bestAt] = [v, i];
    }
    if (bestAt < 0) passes++;
    else [at, now, passes] = [bestAt, best * sign, 0];
  }
  return now;
}

export function measure(show = 0): Measure {
  const answers = JSON.parse(readFileSync(new URL('../packages/games/bridge/test/tricks.json', import.meta.url), 'utf8')) as string[];
  const m: Measure = { bid: 0, near: 0, games: 0, inGame: 0, slams: 0, inSlam: 0, slamsBid: 0, slamsMade: 0, sensible: 0, imps: 0 };
  const worst: { lost: number; text: string }[] = [];
  answers.forEach((answer, n) => {
    const hands = dealt(n);
    const dealer = (n + 2) % 4;
    const calls = calledOn(hands, dealer);
    const tricks = (seat: number, strain: number) => parseInt(answer[seat * 5 + strain], 16);
    const vul = boardVulnerable(n);
    const vulnerable = (seat: number) => vul.includes(TEAMS[seat % 2]);
    const best = par(tricks, vulnerable);
    const at = calls.findLastIndex(isBid);
    const bid = at < 0 ? null : calls[at];
    let score = 0;
    let [declarer, off] = [-1, 0];
    if (bid) {
      m.bid++;
      const doubled: Doubled = calls.includes('redouble', at) ? 4 : calls.includes('double', at) ? 2 : 1;
      const first = calls.findIndex((c, i) => isBid(c) && strainOf(c) === strainOf(bid) && (i - at) % 2 === 0);
      declarer = (dealer + first) % 4;
      const taken = tricks(declarer, STRAINS.indexOf(strainOf(bid)));
      off = Math.max(0, levelOf(bid) + 6 - taken);
      if (off < 2) m.near++;
      if (levelOf(bid) > 5) m.slamsBid++, (m.slamsMade += off ? 0 : 1);
      score = duplicate({ bid, doubled }, vulnerable(declarer), taken) * (declarer % 2 ? -1 : 1);
    }
    let missed = false;
    for (const side of [0, 1]) {
      const points = shapeOf(hands[side]).hcp + shapeOf(hands[side + 2]).hcp;
      const can = (b: string, up = 0) => [side, side + 2].some((s) => tricks(s, STRAINS.indexOf(strainOf(b))) >= levelOf(b) + 6 + up);
      const reached = bid !== null && declarer % 2 === side && trickPoints({ bid, doubled: 1 }) >= 100;
      if (points > 25 && GAMES.some((g) => can(g))) {
        m.games++;
        if (reached) m.inGame++;
        else missed = true;
      }
      if (points > 32 && STRAINS.some((s) => can(`6-${s}`))) {
        m.slams++;
        if (reached && levelOf(bid!) > 5) m.inSlam++;
      }
    }
    if ((off < 2 || (score * (declarer % 2 ? -1 : 1) >= best * (declarer % 2 ? -1 : 1))) && !missed) m.sensible++;
    const lost = Math.sign(best - score) * imps(best - score);
    m.imps += Math.abs(lost) / answers.length;
    if (show) {
      const said = listen(calls).said;
      worst.push({ lost: Math.abs(lost), text: `${n}: ${bid ?? 'passed out'} by ${declarer}, ${score} against ${best}, off ${off}${missed ? ', missed a game' : ''}\n${hands.map((h, s) => `  ${s} ${['S', 'H', 'D', 'C'].map((x) => h.filter((c) => c.endsWith(x)).map((c) => c.slice(0, -1).replace('10', 'T')).reverse().join('') || '-').join(' ').padEnd(20)} ${shapeOf(h).hcp}`).join('\n')}\n  ${calls.map((c, i) => `${(dealer + i) % 4}:${c}${c === 'pass' ? '' : ` [${words(said[i])}]`}`).join('  ')}` });
    }
  });
  if (show) for (const w of worst.sort((a, b) => b.lost - a.lost).slice(0, show)) console.log(`${w.lost} ${w.text}\n`);
  return m;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { show: { type: 'string' }, deals: { type: 'boolean' } } });
  if (values.deals) for (let n = 0; n < HANDS; n++) console.log(`N:${dealt(n).map((h) => ['S', 'H', 'D', 'C'].map((s) => h.filter((c) => c.endsWith(s)).map((c) => c.slice(0, -1).replace('10', 'T')).reverse().join('')).join('.')).join(' ')}`);
  else {
    const m = measure(Number(values.show ?? 0));
    const share = (a: number, b: number) => `${a} of ${b} (${((a / b) * 100).toFixed(1)}%)`;
    console.log(`sensible contracts: ${share(m.sensible, HANDS)}
make, or fail by one: ${share(m.near, m.bid)}
games with 26 points or more, reached: ${share(m.inGame, m.games)}
slams with 33 points or more, reached: ${share(m.inSlam, m.slams)}
slams bid that make: ${share(m.slamsMade, m.slamsBid)}
match points lost a hand against perfect bidding by both sides: ${m.imps.toFixed(2)}`);
  }
}
