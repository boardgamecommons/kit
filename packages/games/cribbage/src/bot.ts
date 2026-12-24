// The Cribbage bots. They are handed what their seat may see and nothing else: this file never touches the rules' state.
// easy: normal's play with slips, and it misses points in its own hand under muggins. normal: keeps the four cards that count best on average,
// whoever has the crib, and plays for the points in front of it. hard: weighs the crib too, and plays the cards out against many hands it can't see.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { playingCards, tricks } from '@boardgamecommons/tabletop';
import type { Move, View } from './index.ts';
import { countSteps, order, pointsOf, quickCount } from './score.ts';

const everyCard = Array.from({ length: 52 }, (_, c) => c);
const { number: id } = playingCards;

/** Cribs and hands the bot imagines for each decision. */
const CRIBS = 90;
const DEALS = 40;

/** The cards to throw, best first: what is kept averaged over every starter, and the crib over `samples` imagined ones, for or against its owner. */
function rankThrows(v: View, seat: string, legal: { cards: string[] }[], rng: Rng, samples: number): { cards: string[] }[] {
  const mine = v.hand.map(id);
  const unseen = everyCard.filter((c) => !mine.includes(c));
  // Points in a rival's crib count against you, but with three at the table the third player loses as much by them.
  const rivals = new Set(Object.values(v.sides)).size - 1;
  const own = v.sides[v.dealer] === v.sides[seat] ? 1 : -1 / rivals;
  // The same cribs for every choice, so luck favours none.
  const cribs = Array.from({ length: samples }, () => rng.shuffle(unseen).slice(0, 4));
  return legal
    .map((m) => {
      const thrown = m.cards.map(id);
      const kept = mine.filter((c) => !thrown.includes(c));
      let hand = 0;
      for (const s of unseen) hand += quickCount(kept, s, false);
      let crib = 0;
      for (const c of cribs) crib += quickCount([...thrown, ...c.slice(0, 4 - thrown.length)], c[3], true);
      return { m, worth: hand / unseen.length + (samples ? (own * crib) / samples : 0) };
    })
    .sort((a, b) => b.worth - a.worth)
    .map((x) => x.m);
}

/** The points for playing the last of these ranks (1 to 13), since the count last started again. */
function playPoints(run: number[], count: number): number {
  let points = count === 15 || count === 31 ? 2 : 0;
  const n = run.length;
  let alike = 1;
  while (alike < n && run[n - 1 - alike] === run[n - 1]) alike++;
  points += alike * (alike - 1);
  for (let k = n; k > 2; k--) {
    let [seen, lowest, highest] = [0, 14, 0];
    for (let i = n - k; i < n; i++) {
      seen |= 1 << run[i];
      lowest = Math.min(lowest, run[i]);
      highest = Math.max(highest, run[i]);
    }
    let kinds = 0;
    for (let m = seen; m; m &= m - 1) kinds++;
    if (kinds === k && highest - lowest === k - 1) return points + k;
  }
  return points;
}

const worthOf = (rank: number) => Math.min(10, rank);

/** What playing `rank` is worth now, less what it is likely to give the next player. `held` are the ranks in this hand. */
function sense(run: number[], count: number, rank: number, held: number[]): number {
  const now = count + worthOf(rank);
  let score = playPoints([...run, rank], now) * 10;
  const after = 15 - now;
  // A ten is the likeliest card to come, so a count of 5 or 21 invites two points.
  if (after === 10 || 31 - now === 10) score -= 8;
  else if ((after > 0 && after < 10) || (31 - now < 10 && now < 31)) score -= 3;
  if (!run.length) {
    // Below five nobody can make fifteen on the next card, and a pair led may come back as three.
    if (rank < 5) score += 4;
    if (rank === 5) score -= 8;
    if (held.filter((r) => r === rank).length > 1) score += 3;
  } else if (Math.abs(rank - run[run.length - 1]) <= 2 && rank !== run[run.length - 1]) score -= 3;
  // Small cards are kept for the end of the count.
  return score + worthOf(rank) * 0.3;
}

/** Plays the rest of the cards out by card sense, and returns how many more points `me`'s side makes than each other side on average. */
function playOut(hands: number[][], side: number[], start: number[], me: number, first: number): number {
  const made = [0, 0, 0, 0];
  let run = [...start];
  let count = run.reduce((n, r) => n + worthOf(r), 0);
  let [seat, last, next] = [me, me, first];
  const players = hands.length;
  for (;;) {
    const hand = hands[seat];
    let card = next;
    next = 0;
    if (!card) {
      let best = -Infinity;
      for (const r of hand) {
        if (count + worthOf(r) > 31) continue;
        const s = sense(run, count, r, hand);
        if (s > best) [best, card] = [s, r];
      }
    }
    if (card) {
      hand.splice(hand.indexOf(card), 1);
      run.push(card);
      count += worthOf(card);
      made[side[seat]] += playPoints(run, count);
      last = seat;
    }
    // Whoever can play next, or a fresh count after the last player.
    let found = -1;
    if (count < 31) for (let i = 1; i <= players && found < 0; i++) if (hands[(last + i) % players].some((r) => count + worthOf(r) <= 31)) found = (last + i) % players;
    if (found < 0) {
      if (count < 31) made[side[last]]++;
      [run, count] = [[], 0];
      for (let i = 1; i <= players && found < 0; i++) if (hands[(last + i) % players].length) found = (last + i) % players;
      if (found < 0) break;
    }
    seat = found;
  }
  const others = made.filter((_, s) => s !== side[me]).reduce((n, p) => n + p, 0);
  return made[side[me]] - others / Math.max(...side);
}

function thinkPlay(v: View, seat: string, legal: string[], rng: Rng): string {
  const me = v.seats.indexOf(seat);
  const known = new Set([...v.hand, ...v.mine, ...v.pile.map((p) => p.card), v.starter!].map(id));
  const unseen = everyCard.filter((c) => !known.has(c));
  const room = v.seats.map((s, i) => (i === me ? 0 : v.handSizes[s]));
  const run = v.pile.slice(v.from).map((p) => order(p.card));
  // Whoever said go holds nothing that small.
  const least = v.seats.map((s) => (v.gone.includes(s) ? 32 - v.count : 0));
  const names = [...new Set(Object.values(v.sides))];
  const side = v.seats.map((s) => names.indexOf(v.sides[s]));
  const rank = (c: number) => ((c % 13) + 1) % 13 + 1;
  const totals = legal.map(() => 0);
  for (let d = 0; d < DEALS; d++) {
    const rest = tricks.dealUnseen(unseen, room, (s, c) => worthOf(rank(c)) >= least[s], rng).map((cards) => cards.map(rank));
    rest[me] = v.hand.map(order);
    legal.forEach((card, i) => (totals[i] += playOut(rest.map((h) => [...h]), side, run, me, order(card))));
  }
  return legal[totals.indexOf(Math.max(...totals))];
}

/** A move for `seat` from what it can see. `legal` is what it may do now. */
export function chooseMove(v: View, seat: string, legal: Move[], rng: Rng, difficulty: BotDifficulty): Move {
  if (legal.length === 1) return legal[0];
  const slip = (chance: number) => difficulty === 'easy' && rng.next() < chance;
  if (v.phase === 'discard') {
    const ranked = rankThrows(v, seat, legal as { cards: string[] }[], rng, difficulty === 'hard' ? CRIBS : 0);
    return (slip(0.6) ? ranked[rng.int(Math.min(8, ranked.length))] : ranked[0]) as Move;
  }
  if (v.phase === 'play') {
    const cards = legal.flatMap((m) => (m.kind === 'play' ? [m.card] : []));
    if (slip(0.5)) return { kind: 'play', card: cards[rng.int(cards.length)] };
    if (difficulty === 'hard') return { kind: 'play', card: thinkPlay(v, seat, cards, rng) };
    const run = v.pile.slice(v.from).map((p) => order(p.card));
    // It doesn't look at what a card leaves for the next player.
    const scores = cards.map((c) => playPoints([...run, order(c)], v.count + worthOf(order(c))) * 10 + worthOf(order(c)));
    return { kind: 'play', card: cards[scores.indexOf(Math.max(...scores))] };
  }
  // Under muggins the cards being counted lie face up, so anyone can count them.
  const { seat: owner, crib } = v.showing!;
  const steps = countSteps(crib ? v.crib! : v.laid[owner], v.starter!, crib);
  const worth = pointsOf(steps);
  if (v.phase === 'claim') {
    const missed = steps.length && slip(0.3) ? steps[rng.int(steps.length)].points : 0;
    return { kind: 'claim', points: worth - missed };
  }
  const sees = difficulty === 'hard' || rng.next() < (difficulty === 'normal' ? 0.7 : 0.3);
  return { kind: 'call', points: sees ? Math.max(worth, v.claim!) : v.claim! };
}
