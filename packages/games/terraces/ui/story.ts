// How a game of Terraces was won, from the tiles everyone saw placed.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import { KIND_LABEL, type TileKind } from './model.ts';

type Placed = { seq: number; seat: SeatId; kind: string; points: number };

const bedOf = (p: Placed) => `a ${p.kind} bed of ${p.points}`;

export function story(frame: Frame): GameStory {
  const { winners, scores = {} } = frame.outcome!;
  const placed: Placed[] = frame.log.flatMap((e) =>
    e.events.filter((ev) => ev.type === 'terraces.place').map((ev) => ({ seq: e.seq, seat: String(ev.seat), kind: KIND_LABEL[ev.tileKind as TileKind].toLowerCase(), points: Number(ev.points) })),
  );

  // The placement after which the winner was never caught again. A shared win has none.
  const total: Record<SeatId, number> = Object.fromEntries(frame.seats.map((s) => [s, 0]));
  let ahead: number | null = null;
  for (const p of placed) {
    total[p.seat] += p.points;
    const led = winners.length === 1 && frame.seats.every((s) => s === winners[0] || total[s] < total[winners[0]]);
    ahead = led ? (ahead ?? p.seq) : null;
  }
  const turns = weightiest(placed.map((p) => ({ ...p, weight: p.seq === ahead ? Infinity : p.points }))).map((p) => ({
    seq: p.seq,
    text: `{${p.seat}} made ${bedOf(p)}${p.seq === ahead ? ' and stayed ahead' : ''}`,
  }));

  const best: GameStory['best'] = {};
  for (const seat of frame.seats) {
    const top = placed.filter((p) => p.seat === seat).reduce<Placed | null>((a, p) => (a && a.points >= p.points ? a : p), null);
    if (top) best[seat] = { seq: top.seq, text: `Made ${bedOf(top)}` };
  }

  const top = scores[winners[0]];
  const next = Math.max(...frame.seats.filter((s) => !winners.includes(s)).map((s) => scores[s]));
  const how = winners.length > 1 ? `Level on ${top}` : `By ${top - next}, ${top} to ${next}`;
  return { how, turns, best };
}
