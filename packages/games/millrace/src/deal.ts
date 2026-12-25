// The deal. Every deal is made round a way to win: a line of play is chosen first, the orders are taken from what it does, and the cards are
// shuffled into hands only as far as that line can still be played. So no table is ever dealt a valley it can't save.
import { createRng, type Rng } from '@boardgamecommons/core';
import { HAND, LAID, ROUNDS, run, SHARE, sum, windy, type Back, type Front, type Order, type Turn } from './valley.ts';
import { ordersFor, type Level, type Scenario } from './scenarios.ts';

export type Card = Front & Back;
/** `piles[seat]` in the order they are drawn: the first few are the opening hand. `wind` is what the wind lays, a card a round.
 * `line[round]` is the winning line, as cards by seat. */
export type Deal = { piles: Card[][]; wind: Card[]; orders: Order[][]; line: Card[][][] };

/** The pack: 60 cards, shared evenly between a valley's gates. More of the rain falls high on the hill. */
export function pack(mills: number, sky = 0): Card[] {
  const opens = [2, 2, 3, 3, 4, 5];
  const rains = sky > 0 ? [0, 1, 1, 2, 2, 2] : [0, 1, 1, 1, 2, 3];
  const falls = Array.from({ length: 60 }, (_, i) => { const k = i % (mills < 5 ? mills + 2 : mills); return k < mills ? k : k - mills; });
  return falls.map((_, i) => ({ gate: i % mills, open: opens[Math.floor(i / mills) % 6], on: falls[(i * 7) % 60], rain: rains[(i * 11 + Math.floor(i / 6)) % 6] }));
}

/** How many ways of laying four cards a deal may try. All of them take the hosted engine about half the time it allows. */
export const TRIES = 7000;
/** Deals known to come out quickly in every valley, at every level and for any number of players: a test holds them to that. */
export const SPARES = [66, 75, 79, 127, 182, 204, 205, 215, 272, 300, 317, 352, 394, 442, 461, 581];
export const spare = (n: number): Rng => createRng(`spare-${n}`);

type Round = { four: Card[]; turn: Turn };

export function deal(sc: Scenario, level: Level, seats: number, rng: Rng): Deal {
  // Few deals run out of tries, but one that did would be a table that never opens.
  const { line, orders } = search(sc, level, seats, rng, TRIES) ?? search(sc, level, seats, spare(SPARES[rng.int(SPARES.length)]), TRIES)!;
  const n = SHARE[seats];
  const dealt = line.map(({ four }) => Array.from({ length: seats }, (_, i) => four.slice(i * n, (i + 1) * n)));
  const piles = Array.from({ length: seats }, (_, i) => shuffled(dealt.map((r) => r[i]), HAND[seats], rng));
  return { piles, wind: windy(seats) ? line.map(({ four }) => four[LAID - 1]) : [], orders, line: dealt };
}

/** A winning line and the orders it fills, or null when `tries` runs out first. */
export function search(sc: Scenario, level: Level, seats: number, rng: Rng, tries: number): { line: Round[]; orders: Order[][] } | null {
  const mills = sc.banks.length;
  const all = pack(mills, sc.sky);
  for (;;) {
    const deck = rng.shuffle(all);
    const line: Round[] = [];
    let stuck = 0;
    while (line.length < ROUNDS) {
      const levels = line.at(-1)?.turn.levels ?? sc.start;
      // Of a few ways to lay four cards that hold every bank, one that doesn't leave the ponds too full for the next.
      let best: (Round & { cost: number }) | null = null;
      for (let k = 0; k < 12; k++) {
        if (tries-- <= 0) return null;
        // Four at random, moved to the front.
        for (let i = 0; i < LAID; i++) {
          const j = i + rng.int(deck.length - i);
          [deck[i], deck[j]] = [deck[j], deck[i]];
        }
        const four = deck.slice(0, LAID);
        const [rain, open] = [Array(mills).fill(0), Array(mills).fill(0)];
        for (const c of four) (rain[c.on] += c.rain, open[c.gate] += c.open);
        const turn = run(sc, levels, rain, open, []);
        if (sum(turn.spills)) continue;
        // Two mills on one shaft need rounds in which both turn, and few come up by chance.
        const both = sc.shaft?.every((g) => turn.flows[g] >= 2 + level.slack);
        const cost = Math.max(0, sum(turn.levels) - mills * 1.4) + rng.next() * 1.5 - (both ? 5 : 0);
        if (!best || cost < best.cost) best = { cost, four, turn };
      }
      if (best) {
        line.push(best);
        for (const c of best.four) deck.splice(deck.indexOf(c), 1);
        // With no way on, take the last two rounds back and go another way. Every fifth time start again, because a bad beginning can
        // hold up a deal for a long while.
      } else for (const back of line.splice(++stuck % 5 ? -2 : 0)) deck.push(...back.four);
    }
    const orders = choose(sc, ordersFor(sc, level, seats), level.slack, line.map((r) => r.turn.flows), rng);
    if (orders) return { line, orders };
  }
}

/** Shuffles a seat's cards so that each is drawn no later than the round the line lays it in. Every order that allows is as likely as any
 * other: the cards due first choose first, each among all the places left to it. So while the line is played, every card in a hand is as
 * likely as the next to be the one it lays, and the order a hand lies in, which everyone sees, says nothing. */
function shuffled(byRound: Card[][], hand: number, rng: Rng): Card[] {
  const out: (Card | null)[] = byRound.flat().map(() => null);
  let laid = 0;
  for (const cards of byRound) {
    for (const card of cards) {
      const free = out.flatMap((c, i) => (c === null && i < hand + laid ? [i] : []));
      out[free[rng.int(free.length)]] = card;
    }
    laid += cards.length;
  }
  return out as Card[];
}

/** Takes the orders from what the line does at each mill, in the order it does it, or null when it does too little. */
function choose(sc: Scenario, count: number, slack: number, flows: number[][], rng: Rng): Order[][] | null {
  const mills = sc.banks.length;
  const picked: number[][] = Array.from({ length: mills }, () => []);
  let need = count;
  const take = (g: number, r: number) => (picked[g].push(r), need--);
  const good = (g: number, r: number) => flows[r][g] >= 2 + slack && !picked[g].includes(r);
  if (sc.shaft) {
    const both = rng.shuffle(flows.map((_, r) => r).filter((r) => sc.shaft!.every((g) => good(g, r)))).slice(0, Math.floor(count / 4));
    if (both.length < Math.floor(count / 4)) return null;
    for (const r of both) for (const g of sc.shaft) take(g, r);
  }
  const free = Array.from({ length: mills }, (_, g) => g).filter((g) => !sc.shaft?.includes(g));
  while (need > 0) {
    const least = rng.shuffle(free).sort((a, b) => picked[a].length - picked[b].length);
    const g = least.find((m) => flows.some((_, r) => good(m, r)));
    if (g === undefined) return null;
    const rounds = flows.map((_, r) => r).filter((r) => good(g, r));
    take(g, rounds[rng.int(rounds.length)]);
  }
  if (picked.some((p) => !p.length)) return null;
  const exact = Math.round((count * (sc.exact ?? 0)) / 10);
  const marked = new Set(rng.shuffle(picked.flatMap((p, g) => p.map((r) => `${g}:${r}`))).slice(0, exact));
  return picked.map((p, g) => p.sort((a, b) => a - b).map((r) => (marked.has(`${g}:${r}`) ? { at: flows[r][g], exact: true as const } : { at: flows[r][g] - slack })));
}
