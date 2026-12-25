// How a game of Oh Hell was won, from the bids, the tricks and the scores everyone saw.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';

type BySeat = Record<SeatId, number>;
type Moment = { seq: number; text: string; weight: number };
type Hand = { no: number; seq: number; bids: BySeat; taken: BySeat; scores: BySeat };

/** A bid this high is worth telling, made or missed. */
const BIG = 3;
/** This many exact bids in a row is a run. */
const RUN = 3;

const handsOf = (frame: Frame): Hand[] =>
  frame.log.flatMap((e) =>
    e.events
      .filter((ev) => ev.type === 'oh-hell.hand-scored')
      .map((ev) => ({ no: Number(ev.hand), seq: e.seq, bids: ev.bids as BySeat, taken: ev.taken as BySeat, scores: ev.scores as BySeat })),
  );

const say = (n: number) => String(n).replace('-', '−');
const tricks = (n: number) => `${n} trick${n === 1 ? '' : 's'}`;

export function story(frame: Frame): GameStory {
  const { winners, scores = {} } = frame.outcome!;
  const hands = handsOf(frame);
  const turns: Moment[] = [];
  const top: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  const run: BySeat = Object.fromEntries(frame.seats.map((s) => [s, 0]));
  const changes: Moment[] = [];
  let leader: SeatId | undefined;

  for (const [i, h] of hands.entries()) {
    const at = { seq: h.seq };
    const high = Math.max(...Object.values(h.scores));
    const ahead = frame.seats.filter((s) => h.scores[s] === high);
    // A shared lead changes nothing until one player is alone in front again.
    if (ahead.length === 1) {
      if (leader && leader !== ahead[0]) changes.push({ ...at, text: `{${ahead[0]}} took the lead in hand ${h.no}`, weight: 30 + h.no });
      leader = ahead[0];
    }
    for (const s of frame.seats) {
      const [bid, taken] = [h.bids[s], h.taken[s]];
      const exact = bid === taken;
      // A run is told once, at its full length.
      run[s] = exact ? run[s] + 1 : 0;
      const next = hands[i + 1];
      if (run[s] >= RUN && !(next && next.bids[s] === next.taken[s])) turns.push({ ...at, text: `{${s}} was exactly right ${run[s]} hands running, up to hand ${h.no}`, weight: run[s] * 14 });
      if (bid >= BIG) turns.push({ ...at, text: `{${s}} ${exact ? `bid ${bid} and made it` : `bid ${bid} and took ${taken}`} in hand ${h.no}`, weight: bid * (exact ? 12 : 10) });
      if (exact) top[s].push({ ...at, text: bid ? `Bid ${bid} and took exactly ${bid} in hand ${h.no}` : `Bid 0 and took nothing in hand ${h.no}`, weight: bid ? bid * 20 : 10 });
      else if (taken) top[s].push({ ...at, text: `Took ${tricks(taken)} in hand ${h.no}`, weight: taken / 100 });
    }
  }
  // The last change of leader is the one that settled it.
  if (changes.length) changes.at(-1)!.weight += 40;
  turns.push(...changes);
  // A quiet game still gets told: who of the winners was right, and when.
  if (turns.length < 2)
    for (const h of hands)
      for (const s of winners) if (h.bids[s] === h.taken[s]) turns.push({ seq: h.seq, text: `{${s}} was exactly right in hand ${h.no}`, weight: 1 + h.bids[s] });

  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [first] = weightiest(top[s], 1);
    if (first) best[s] = { seq: first.seq, text: first.text };
  }

  const won = scores[winners[0]];
  const behind = Math.max(...frame.seats.filter((s) => !winners.includes(s)).map((s) => scores[s]));
  const how = winners.length === 1 ? `By ${won - behind}, ${say(won)} to ${say(behind)}` : `Shared by ${winners.length} players on ${say(won)}`;
  return { how, turns: weightiest(turns).map(({ seq, text }) => ({ seq, text })), best };
}
