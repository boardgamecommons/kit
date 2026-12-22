// Salvage's semantic presentation model: the one place that decides what the table shows and where. art.ts paints it, on the GPU and on the
// Compatibility renderer alike, and the accessibility mirror reads it.
//
// A crew's chosen card lies face down by its name. When everyone has chosen, the same piece sails to its wreck and turns over: `piece` says it is
// the same card, and `side` says which way up it is. The Kit does the rest.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { choose, formatSeat, handLayout, type Item, type Label, type Scene } from '@boardgamecommons/presentation';
import { ROUNDS, strength, type Move, type View } from '../src/index.ts';

export type Thing =
  /** `value` is null face down. */
  | (Item & { kind: 'card'; crew: number; value: number | null; won: boolean })
  | (Item & { kind: 'wreck'; hull: number })
  | (Item & { kind: 'coins'; coins: number })
  | (Item & { kind: 'crew'; crew: number; active: boolean; you: boolean });
export type SeaScene = Scene<Thing> & {
  round: number;
  /** What each crew hauled up last round, for celebrating it. */
  hauls: { wreck: string; coins: number }[];
};

export function model(msg: ToGame, narrow: boolean, local: string | null): SeaScene {
  const f: Frame = msg.frame;
  const v = f.view as unknown as View;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const c = choose<Move>(msg, local, ['card', 'wreck']);
  const [W, H] = narrow ? [420, 690] : [1200, 700];
  const items: Thing[] = [];
  const labels: Label[] = [];
  const card = narrow ? { w: 64, h: 92 } : { w: 104, h: 150 };
  const small = narrow ? { w: 38, h: 55 } : { w: 62, h: 89 };
  const crewOf = (seat: string) => v.seats.indexOf(seat);

  // The crews: rivals along the top, you at the foot of the table.
  const rivals = v.seats.filter((s) => s !== f.seat);
  const plate = narrow ? { w: 130, h: 66 } : { w: 250, h: 96 };
  const place = (seat: string) => {
    const i = rivals.indexOf(seat);
    if (i < 0) return narrow ? { x: 12, y: 520, w: 396, h: 44 } : { x: 34, y: 586, w: 190, h: 90 };
    return { x: W / 2 + (i - rivals.length / 2) * (plate.w + (narrow ? 6 : 24)) + (narrow ? 3 : 12), y: narrow ? 6 : 14, ...plate };
  };
  for (const seat of v.seats) {
    const at = place(seat);
    const you = seat === f.seat;
    const ready = v.ready.includes(seat);
    const row = you && narrow;
    items.push({ id: `crew:${seat}`, kind: 'crew', ...at, crew: crewOf(seat), you, active: f.activeSeats.includes(seat), label: `${formatSeat(f, seat)}: ${v.coins[seat]} coins${ready ? ', ready' : ''}` });
    labels.push(
      { id: `name:${seat}`, x: at.x + 16, y: at.y + at.h * (row ? 0.5 : 0.3), text: `${SEAT_SHAPES[crewOf(seat)]} ${formatSeat(f, seat)}`, size: narrow ? 14 : 20, align: 'start', look: 'strong', colour: '#2a1c10' },
      { id: `coins:${seat}`, x: row ? at.x + at.w - 16 : at.x + 16, y: at.y + at.h * (row ? 0.5 : 0.7), text: String(v.coins[seat]), size: narrow ? 22 : 34, align: row ? 'end' : 'start', look: 'strong', colour: '#2a1c10' },
    );
    // Its choice for this round, face down. Nobody else's frame says what it is, so there is nothing here to peek at.
    if (ready && !you) items.push({ id: `ready:${seat}`, piece: `sent:${seat}:${v.round}`, from: `crew:${seat}`, kind: 'card', x: at.x + at.w - small.w - 8, y: at.y + (at.h - small.h) / 2, ...small, side: 'back', crew: crewOf(seat), value: null, won: false, label: '' });
  }

  // The wrecks, staggered across the chart.
  const n = v.wrecks.length;
  const wreck = narrow ? { w: 132, h: 196 } : { w: 208, h: 252 };
  const spots = v.wrecks.map((_, i) => {
    if (!narrow) return { x: W / 2 + (i - (n - 1) / 2) * 226 - wreck.w / 2, y: 146 + (i % 2) * 44 };
    const top = n === 3 ? 3 : Math.ceil(n / 2);
    const across = i < top ? top : n - top;
    return { x: W / 2 + ((i < top ? i : i - top) - (across - 1) / 2) * 136 - wreck.w / 2, y: n === 3 ? 180 : i < top ? 84 : 294 };
  });
  v.wrecks.forEach((w, i) => {
    const at = spots[i];
    const tap = mine && c.picked.card ? c.tap('wreck', i) : {};
    items.push({
      id: `wreck:${i}`,
      kind: 'wreck',
      ...at,
      ...wreck,
      label: `Wreck ${i + 1}, ${w.coins} coins`,
      ...tap,
      raise: 0,
      dropTarget: mine,
      preview: tap.move ? { light: [`wreck:${i}`] } : undefined,
      hull: i,
      data: { wreck: String(i) },
    });
    const size = narrow ? 50 : 76;
    // The haul is a piece of its own: it goes to whoever wins it, and the next comes up from the deep.
    items.push({ id: `haul:${w.haul}`, kind: 'coins', x: at.x + (wreck.w - size) / 2, y: at.y + wreck.h * 0.3, w: size, h: size, coins: w.coins, side: String(w.coins), to: `crew:${v.last.find((p) => p.wreck === i && p.won)?.seat}`, label: '' });
  });

  // Last round's cards stay where they landed until the next reveal, so everyone can read what happened.
  v.last.forEach((p) => {
    const here = v.last.filter((o) => o.wreck === p.wreck);
    const i = here.indexOf(p);
    const at = spots[p.wreck];
    const step = Math.min(small.w + 4, (wreck.w - small.w) / Math.max(1, here.length - 1));
    const you = p.seat === f.seat;
    items.push({
      id: `sent:${p.seat}`,
      piece: you ? `card:${p.card}` : `sent:${p.seat}:${v.round - 1}`,
      from: `crew:${p.seat}`,
      kind: 'card',
      x: at.x + wreck.w / 2 + (i - (here.length - 1) / 2) * step - small.w / 2,
      y: at.y + wreck.h - small.h - 6,
      ...small,
      side: 'face',
      crew: crewOf(p.seat),
      value: strength(p.card),
      won: p.won > 0,
      label: `${formatSeat(f, p.seat)} sent ${strength(p.card)} to wreck ${p.wreck + 1}${p.won ? ` and won ${p.won} coins` : ''}`,
    });
  });

  // Your hand. A card you have sent waits by its wreck, seen only by you.
  const sent = v.mine ?? (msg.pending as Move | null);
  const hand = v.hand.filter((id) => id !== sent?.card);
  const lay = handLayout(hand.length, narrow ? { x: W / 2, bottom: H - 16, width: W - 16, card, step: 67 } : { x: W / 2, bottom: H - 18, width: 780, card, step: card.w + 12, arc: 8, spread: 4 });
  const show = (id: string, at: { x: number; y: number; w: number; h: number; tilt?: number }, extra: Partial<Item>) =>
    items.push({ id: `card:${id}`, from: f.seat ? `crew:${f.seat}` : undefined, kind: 'card', side: 'face', crew: crewOf(f.seat!), value: strength(id), won: false, label: `Card ${strength(id)}`, ...at, ...extra } as Thing);
  hand.forEach((id, i) => show(id, { ...lay[i], ...card }, mine ? { ...c.tap('card', id), raise: 20, draggable: true } : {}));
  if (sent) {
    const at = spots[sent.wreck];
    // Last round's cards may still lie there: then yours hangs below them.
    const low = v.last.some((p) => p.wreck === sent.wreck) ? small.h * 0.62 : small.h + 6;
    show(sent.card, { x: at.x + (wreck.w - small.w) / 2, y: at.y + wreck.h - low, ...small }, { selected: true, raise: 4, label: `Card ${strength(sent.card)}, sent to wreck ${sent.wreck + 1}` });
  }

  return {
    width: W,
    height: H,
    badge: `Round ${Math.min(v.round + 1, ROUNDS)}/${ROUNDS}`,
    status: f.outcome
      ? `Game over: ${f.outcome.winners.map((s) => formatSeat(f, s)).join(' and ')} won with ${v.coins[f.outcome.winners[0]]} coins.`
      : mine ? `Your turn: choose a ${c.picked.card ? 'wreck' : 'card'}.`
      : 'Waiting for the other crews…',
    confirmLabel: c.whole ? `Send ${strength(c.picked.card!)}` : undefined,
    items,
    labels,
    round: v.round,
    hauls: v.last.filter((p) => p.won).map((p) => ({ wreck: `wreck:${p.wreck}`, coins: p.won })),
  };
}
