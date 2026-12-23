// How a game of Hearts was won, from the cards everyone saw played.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';

type Points = Record<SeatId, number>;
/** A trick that cost points. `queen` is who played the queen of spades to it. */
type Trick = { seq: number; seat: SeatId; points: number; queen: SeatId | null };
type Hand = { no: number; seq: number; points: Points; moon: SeatId | null; tricks: Trick[] };

const pts = (n: number) => `${n} point${n === 1 ? '' : 's'}`;

function handsOf(frame: Frame): Hand[] {
  const hands: Hand[] = [];
  let tricks: Trick[] = [];
  let queen: SeatId | null = null;
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type === 'hearts.play' && ev.card === 'QS') queen = String(ev.seat);
      if (ev.type === 'hearts.trick-won') {
        if (Number(ev.points) > 0) tricks.push({ seq: e.seq, seat: String(ev.seat), points: Number(ev.points), queen });
        queen = null;
      }
      if (ev.type === 'hearts.hand-scored') {
        hands.push({ no: Number(ev.hand), seq: e.seq, points: ev.points as Points, moon: typeof ev.moon === 'string' ? ev.moon : null, tricks });
        tricks = [];
      }
    }
  return hands;
}

const took = (t: Trick) => (t.queen ? `took the queen of spades${t.points > 13 ? ` and ${pts(t.points - 13)} more` : ''}` : `took ${pts(t.points)} in one trick`);

export function story(frame: Frame): GameStory {
  const { winners, scores = {} } = frame.outcome!;
  const hands = handsOf(frame);

  // What each trick did to the winners' lead over the nearest player behind them. A moon turns a hand's tricks upside down, so there
  // the hand counts, not its tricks.
  const total: Points = Object.fromEntries(frame.seats.map((s) => [s, 0]));
  const rest = frame.seats.filter((s) => !winners.includes(s));
  const lead = () => (rest.length ? Math.min(...rest.map((s) => total[s])) - Math.max(...winners.map((s) => total[s])) : 0);
  const swings: { seq: number; text: string; weight: number }[] = [];
  const add = (points: Points, seq: number, text: string) => {
    const before = lead();
    for (const [s, n] of Object.entries(points)) total[s] += n;
    swings.push({ seq, text, weight: Math.abs(lead() - before) });
  };
  for (const h of hands) {
    if (h.moon) add(h.points, h.seq, `{${h.moon}} shot the moon in hand ${h.no}`);
    else for (const t of h.tricks) add({ [t.seat]: t.points }, t.seq, `{${t.seat}} ${took(t)} in hand ${h.no}`);
  }

  const best: GameStory['best'] = {};
  for (const seat of frame.seats) {
    const moments = hands.flatMap((h) => {
      if (h.moon) return h.moon === seat ? [{ seq: h.seq, text: `Shot the moon in hand ${h.no}`, weight: 100 }] : [];
      const given = h.tricks.find((t) => t.queen === seat && t.seat !== seat);
      const mine = h.points[seat];
      return [
        ...(given ? [{ seq: given.seq, text: `Gave {${given.seat}} the queen of spades in hand ${h.no}`, weight: given.points }] : []),
        // The other three share the 26 less these: a clean hand is worth nearly nine points on each of them.
        { seq: h.seq, text: mine ? `Took only ${pts(mine)} in hand ${h.no}` : `Took no points in hand ${h.no}`, weight: Math.max(0.1, (26 - mine) / 3 - mine) },
      ];
    });
    const [top] = weightiest(moments, 1);
    if (top) best[seat] = { seq: top.seq, text: top.text };
  }

  const low = scores[winners[0]];
  const next = Math.min(...rest.map((s) => scores[s]));
  const how = winners.length > 1 ? `Level on ${low}` : `By ${next - low}, ${low} to ${next}`;
  return { how, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
