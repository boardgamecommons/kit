// The Millrace bots. They are handed what their seat may see and nothing else. A bot tries each card it could lay against many guesses at
// what the others hold and will do, and keeps the one that leaves the valley best off on average. It looks one round ahead, no further.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import type { Move, View } from './index.ts';
import { pack, type Card } from './deal.ts';
import { SCENARIOS, type Scenario } from './scenarios.ts';
import { front, HEAP, ROUNDS, run, SHARE, sum, type Order, type Use } from './valley.ts';

const packs = new Map<string, Card[]>();
/** The cards that could have this back. */
function behind(sc: Scenario, on: number, rain: number): Card[] {
  const key = `${sc.banks.length}:${sc.sky ?? 0}:${on}:${rain}`;
  let of = packs.get(key);
  if (!of) packs.set(key, (of = pack(sc.banks.length, sc.sky).filter((c) => c.on === on && c.rain === rain)));
  return of;
}

const W = { fill: 10, spill: 3, bag: 1.5, near: 4, up: 0.35, brim: 0.6, late: 6 };

/** How well off the valley is after a round. */
function worth(sc: Scenario, orders: readonly Order[][], done: readonly number[], levels: readonly number[], bags: number, round: number): number {
  let v = 0;
  const left = ROUNDS - round;
  for (let i = 0; i < sc.banks.length; i++) {
    const o = orders[i][done[i]];
    const rest = orders[i].length - done[i];
    if (levels[i] > sc.banks[i] - 2) v -= W.brim * (levels[i] - sc.banks[i] + 2);
    if (!o) continue;
    if (rest > left) v -= 40;
    // A mill with many orders and few rounds comes first.
    const press = left > 0 ? rest / left : 0;
    v -= W.late * press * rest;
    // Water already above its gate, and some of what is higher still.
    const above = levels.slice(0, i).reduce((a, b) => a + b, 0) * W.up;
    v += W.near * Math.min(1, (levels[i] + Math.min(above, o.at / 2)) / o.at) * (0.6 + press);
  }
  return v + W.bag * bags;
}

export function chooseMove(v: View, seat: string, rng: Rng, difficulty: BotDifficulty = 'normal'): Move {
  const sc = SCENARIOS[v.valley - 1];
  const mills = sc.banks.length;
  const mine = v.hands[seat];
  const cards = mine.map((c) => ({ n: c.n, on: c.on, rain: c.rain, ...front(c.face!) }));
  const next = v.orders.map((o, i) => o[v.done[i]]);
  const guesses = difficulty === 'easy' ? 4 : difficulty === 'hard' ? 60 : 24;
  const each = SHARE[v.seats.length];
  const laidBy = (s: string) => v.laid.filter((c) => c.seat === s).length;
  // The rest of its own cards this round, after this one.
  const extra = each - laidBy(seat) - 1;
  const scores = cards.map(() => [0, 0]);
  for (let k = 0; k < guesses; k++) {
    const rain = sc.banks.map(() => 0);
    const open = sc.banks.map(() => 0);
    let bagged = 0;
    const lay = (c: { on: number; rain: number; gate: number; open: number }, use: Use) => {
      rain[c.on] += c.rain;
      if (use === 'open') open[c.gate] += c.open;
      else bagged++;
    };
    const guess = (c: { on: number; rain: number; face: string | null }) => {
      if (c.face) return { on: c.on, rain: c.rain, ...front(c.face) };
      const of = behind(sc, c.on, c.rain);
      return of[rng.int(of.length)];
    };
    for (const c of v.laid) lay(guess(c), c.bag ?? !rng.int(8) ? 'bag' : 'open');
    for (const c of v.wind) lay(guess(c), 'open');
    for (const s of v.seats) {
      if (s === seat) continue;
      let n = each - laidBy(s);
      const from = [...v.hands[s]];
      for (; n > 0; n--) {
        // A card somebody lit is most likely the one they mean to lay.
        const lit = from.findIndex((c) => c.shown);
        const at = lit >= 0 && rng.int(4) ? lit : rng.int(from.length);
        lay(guess(from.splice(at, 1)[0]), rng.int(8) ? 'open' : 'bag');
      }
    }
    const [r0, o0, b0] = [[...rain], [...open], bagged];
    // One guess at the rest of its own cards for all of the choices.
    const own = extra > 0 ? rng.shuffle(cards.map((_, i) => i)) : [];
    for (let i = 0; i < cards.length; i++)
      for (const use of ['open', 'bag'] as const) {
        for (let g = 0; g < mills; g++) [rain[g], open[g]] = [r0[g], o0[g]];
        bagged = b0;
        lay(cards[i], use);
        for (let e = 0, at = 0; e < extra; at++) if (own[at] !== i) (lay(cards[own[at]], 'open'), e++);
        const t = run(sc, v.levels, rain, open, next);
        const spilt = sum(t.spills);
        const bags = Math.min(HEAP, v.bags + bagged) - spilt;
        const done = v.done.map((d, g) => d + Number(t.filled.includes(g)));
        scores[i][use === 'open' ? 0 : 1] += bags < 0 ? -80 : W.fill * t.filled.length - W.spill * spilt + worth(sc, v.orders, done, t.levels, bags, v.round);
      }
  }
  let best: { i: number; u: number; s: number } = { i: 0, u: 0, s: -Infinity };
  // Others are counting on a card it has lit.
  mine.forEach((c, i) => { if (c.shown) scores[i][0] += guesses * 3; });
  scores.forEach((pair, i) => pair.forEach((s, u) => { if (s > best.s) best = { i, u, s }; }));
  const card = cards[best.i];
  // Before anybody has laid, light a card that others can build on: it opens a gate that has an order waiting. One a round is enough.
  const lit = Object.values(v.hands).some((h) => h.some((c) => c.shown));
  if (difficulty !== 'easy' && v.lanterns > 0 && v.seats.length > 1 && !v.laid.length && !lit && !best.u && next[card.gate] && card.open >= 3) return { kind: 'show', card: card.n };
  return { kind: 'lay', card: card.n, use: best.u ? 'bag' : 'open' };
}
