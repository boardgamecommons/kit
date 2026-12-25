// Bridge's semantic presentation model: the other players round the table, the bids and what each means, dummy laid open, the trick in the middle, your hand,
// and all four hands once it is over. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { bidBox, cardName, cardShort, cardSuit, cardTable, formatSeat, indexOf, openHand, pairPlates, SUIT_WORD, trickItems, wonBid, type Bid, type CardScene, type CardThing, type FigureSpot, type Item, type Label } from '@boardgamecommons/presentation';
import type { HandResult, LastTrick, View } from '../src/index.ts';
import { BIDS, LEVELS, STRAINS, TEAMS, isBid, levelOf } from '../src/score.ts';
import { listen, words, type Meaning } from '../src/system.ts';
import { bidSuit, callName, callText, capital, contractName, contractText, ending, plural, possessive, shortSide } from './words.ts';

export type Thing =
  | CardThing
  /** The button that lies by whoever deals. */
  | (Item & { kind: 'dealer' });
export interface BridgeScene extends CardScene<Thing> {
  holding: boolean;
  /** Who took the trick being shown. */
  taken: string | null;
  /** What the last hand scored, the plate it rises from, and which hand that was. */
  scored: { hand: number; at: string; points: number } | null;
}

const INK: Record<string, string> = { [TEAMS[0]]: '#ffd98a', [TEAMS[1]]: '#bfe0ff' };
const DOUBLES = ['double', 'redouble'];

/** A few characters for the points a bid promises: `15–17`, `12+`. */
const points = (m: Meaning): string => (m.lo <= 0 ? (m.hi >= 25 ? '' : `0–${m.hi}`) : m.hi >= 25 ? `${m.lo}+` : m.lo === m.hi ? String(m.lo) : `${m.lo}–${m.hi}`);
const teamAt = (side: string) => TEAMS.indexOf(side as (typeof TEAMS)[number]);

/** The trick of a finished hand a player has stepped to. 0 is the whole hand. */
function trickOf(local: string | null, v: View): number {
  const [kind, hand, n] = local?.split('/') ?? [];
  return kind === 'trick' && Number(hand) === v.handNo && v.review ? Math.min(Number(n), v.review.tricks.length) : 0;
}

const inHand = (name: string) => (name === 'You' ? 'you' : name);

/** What was led and who won, for one trick of a finished hand. */
function trickWords(f: Frame, t: LastTrick, n: number): string {
  const [led, won] = [t.cards[0], t.cards.find((c) => c.seat === t.winner)!];
  const [leader, winner] = [formatSeat(f, led.seat), formatSeat(f, t.winner)];
  return `Trick ${n}: ${inHand(leader)} led ${cardShort(led.card)}${led === won ? ' and won' : `, ${inHand(winner)} won with ${cardShort(won.card)}`}.`;
}

function status(f: Frame, v: View, trick: number, pending: { call?: string } | null, heard: ReturnType<typeof listen> | null): string {
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (v.review && trick) return `${mine ? 'Your turn: ' : ''}${trickWords(f, v.review.tricks[trick - 1], trick)}`;
  if (f.outcome) return v.won.length > 1 ? 'Game over: a draw.' : `Game over: ${v.won[0]} won.`;
  if (v.phase === 'review') return mine ? 'Your turn: look over the hand, then go on.' : `Waiting for ${plural(f.activeSeats.length, 'player')} to go on.`;
  const wait = v.turn ? `Waiting for ${formatSeat(f, f.activeSeats[0] ?? v.turn)}` : 'Watching';
  if (heard) {
    if (mine && pending?.call) {
      const m = heard.next.find((x) => x.call === pending.call);
      return `Your turn: ${m ? `${callText(pending.call)} says ${words(m)}.` : `the bots read no more into ${callText(pending.call)} than its suit.`}`;
    }
    // The last thing anybody else said that wasn't a pass.
    const at = v.calls.findLastIndex((c) => c.call !== 'pass' && c.seat !== f.seat);
    const last = at < 0 ? '' : `${possessive(formatSeat(f, v.calls[at].seat))} ${callText(v.calls[at].call)}: ${words(heard.said[at])}.`;
    return mine ? (last ? `Your turn. ${last}` : 'Your turn: bid or pass.') : `${wait}. ${last}`.trim();
  }
  if (!mine) return f.seat !== null && f.seat === v.dummy ? `You are dummy: ${formatSeat(f, v.declarer!)} plays your cards.` : `${wait}…`;
  const dummy = v.turn === v.dummy;
  if (!v.led) return dummy ? 'Your turn: lead a card from dummy.' : 'Your turn: lead a card.';
  return `Your turn: ${dummy ? 'play from dummy, ' : ''}follow ${SUIT_WORD[v.led]} if ${dummy ? 'it' : 'you'} can.`;
}

function badge(v: View): string {
  const hand = `Hand ${v.handNo + 1}${v.house.rubber ? '' : ` of ${v.house.hands}`}`;
  return `${hand} · ${v.phase === 'over' ? 'Finished' : v.phase === 'review' ? 'Review' : v.phase === 'bid' ? 'Bidding' : `${contractText(v.contract!)} · Trick ${Math.min(v.tricksDone + 1, 13)}/13`}`;
}

/** How the hand went, and what it scored. */
function resultWords(f: Frame, r: HandResult): [contract: string, ended: string, scored: string] {
  // A hand passed out scores nothing itself, but it may be the last of a rubber nobody won, which is worth something.
  const scored = TEAMS.filter((s) => r.points[s]).map((s) => `${s} +${r.points[s]}`).join(', ') || 'No score';
  if (!r.contract) return ['Everyone passed', '', scored];
  return [`${contractText(r.contract)} by ${inHand(formatSeat(f, r.declarer!))}`, capital(ending(r.contract, r.taken)), scored];
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null = null, extra?: unknown): BridgeScene {
  const v = f.view as unknown as View;
  /** The trick still on show. It may be the last of the hand, before the hands are laid open. */
  const held = extra && v.lastTrick ? v.lastTrick : null;
  const bidding = v.phase === 'bid';
  const playing = v.phase === 'play' || (held !== null && v.phase === 'review');
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you.
  const around = v.seats.map((_, k) => v.seats[(me + k) % 4]);
  const trick = trickOf(local, v);
  const waiting = pending as { kind?: string; card?: string; call?: string } | null;
  const heard = bidding ? listen(v.calls.map((c) => c.call)) : null;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const shown = playing ? v.shown ?? (v.phase === 'review' ? [] : null) : null;
  const open = shown ? around.indexOf(v.dummy!) : 0;
  const table = cardTable(narrow, { auction: bidding, open });
  const { width: W, height, card } = table;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const r = v.results.at(-1);
  const scene = (more: Partial<BridgeScene>): BridgeScene => ({
    width: W, height, card, items, labels, figures, places: [],
    status: status(f, v, trick, waiting, heard),
    badge: badge(v),
    confirmLabel: waiting?.kind === 'call' ? (waiting.call === 'pass' ? 'Pass' : isBid(waiting.call!) ? `Bid ${callText(waiting.call!)}` : capital(waiting.call!)) : waiting?.kind === 'next' ? 'Next hand' : waiting?.card ? `Play ${cardShort(waiting.card)}` : undefined,
    holding: held !== null,
    taken: held?.winner ?? null,
    scored: r && !held && (v.phase === 'review' || v.phase === 'over') ? TEAMS.filter((s) => r.points[s]).map((s) => ({ hand: r.hand, at: `pair:${teamAt(s)}`, points: r.points[s] })).sort((a, b) => b.points - a.points)[0] ?? null : null,
    ...more,
  });

  // Your own pair is always on the left. Dummy's cards on a phone need the room, so the scores move down beside your card.
  const plated = !(narrow && open);
  const sides = [v.sides[around[0]], v.sides[around[1]]];
  const state = (side: string) => [...(v.vulnerable.includes(side) ? ['Vulnerable'] : []), ...(v.house.rubber && v.below[side] ? [`${v.below[side]} below`] : [])];
  if (plated) {
    const plates = pairPlates(table, sides.map((side) => {
      const seats = v.seats.filter((s) => v.sides[s] === side);
      const took = playing ? `, took ${plural(seats.reduce((n, s) => n + v.taken[s], 0), 'trick')}` : '';
      const rubber = v.house.rubber ? `, ${plural(v.games[side], 'game')} and ${v.below[side]} below the line` : '';
      return { team: teamAt(side), name: shortSide(side), ink: INK[side], total: String(v.scores[side]), ...(v.house.rubber && { of: 2, lit: v.games[side] }), label: `${side}, ${seats.map((s) => formatSeat(f, s)).join(' and ')}: ${plural(v.scores[side], 'point')}${rubber}${v.vulnerable.includes(side) ? ', vulnerable' : ', not vulnerable'}${took}` };
    }));
    items.push(...plates.items);
    labels.push(...plates.labels);
    sides.forEach((side, i) => {
      const plate = plates.items[i];
      labels.push({ id: `state:${teamAt(side)}`, x: i ? plate.x + plate.w : plate.x, y: plate.y + plate.h + (narrow ? 11 : 17), text: state(side).join(' · '), size: narrow ? 13 : 18, align: i ? 'end' : 'start', tone: INK[side] });
    });
  } else sides.forEach((side, i) => labels.push({ id: `state:${teamAt(side)}`, x: W - 6, y: 384 + i * 19, text: [`${shortSide(side)} ${v.scores[side]}`, ...state(side)].join(' · '), size: 14, align: 'end', look: 'strong', tone: INK[side] }));

  if (v.review && !playing) {
    reviewed(f, v, narrow, around, trick, waiting?.kind === 'next', items, labels, figures);
    return scene({});
  }

  // One of each pair gathers the tricks for both: declarer, and the defender who led.
  const keeper = (seat: string) => (!v.declarer ? seat : v.sides[seat] === v.sides[v.declarer] ? v.declarer : v.seats[(v.seats.indexOf(v.declarer) + 1) % 4]);
  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const at = table.seat(k);
    const facing = k === open && open > 0;
    const mate = around[(k + 2) % 4];
    const last = v.calls.findLastIndex((c) => c.seat === seat);
    const call = last < 0 ? undefined : v.calls[last].call;
    const gathers = playing && keeper(seat) === seat;
    const taken = gathers ? v.taken[seat] + v.taken[mate] - (held && keeper(held.winner) === seat ? 1 : 0) : 0;
    const role = seat === v.declarer ? `plays ${contractName(v.contract!)}` : seat === v.dummy ? 'dummy' : 'defends';
    const said = bidding ? (call ? `${call === 'pass' ? 'passed' : `called ${callName(call)}`}: ${words(heard!.said[last])}` : 'yet to call') : `${role}${gathers ? `, ${plural(taken, 'trick')} so far${seat === v.declarer ? ` of ${levelOf(v.contract!.bid) + 6}` : ''}` : ''}`;
    items.push({
      id: `seat:${seat}`, kind: 'seat', ...at.box, cards: k === 0 || facing ? 0 : v.handSizes[seat], you: k === 0, active: !f.outcome && v.turn === seat && !held,
      label: `${name}, ${v.sides[seat]}: ${said}${k && playing ? `, ${plural(v.handSizes[seat], 'card')}` : ''}`,
      ...(bidding && mine && k === 0 && { dropTarget: true }),
    });
    figures.push({ seat, ...at.figure });
    items.push({ id: `taken:${seat}`, kind: 'taken', ...at.pile, tricks: narrow && open && !facing && k ? 0 : taken, label: taken ? `${plural(taken, 'trick')} for ${v.sides[seat]}` : '' });
    const now = bidding ? (call ? callText(call) : '–') : seat === v.dummy ? 'Dummy' : seat === v.declarer ? `${taken} of ${levelOf(v.contract!.bid) + 6}` : gathers ? String(taken) : '';
    const title = `${SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length]} ${name}`;
    // The card dummy plays lies under the middle of its hand, so on a wide table the name stops short of it and the rest is said on its far side.
    const written = facing && !narrow
      ? [{ id: `name:${seat}`, x: at.words.x, y: at.words.y, text: title, size: 22, align: 'start' as const, look: 'strong' as const, fit: 166 }, { id: `role:${seat}`, x: 672, y: at.words.y, text: now, size: 22, align: 'start' as const, look: 'strong' as const, fit: 112 }]
      : table.words(k, seat, title, now).map((l) => (facing ? { ...l, fit: 134 }
        // On a phone the contract lies beside this line.
        : narrow && k && seat === v.declarer && playing && l.id.startsWith('score:') ? { ...l, x: l.x - 22 } : l));
    labels.push(...written.map((l) => ({ ...l, tone: INK[v.sides[seat]] })));
    if (seat !== v.dealer || !bidding) return;
    const size = narrow ? 24 : 38;
    const { box } = at;
    const spot = !narrow && k === 2 ? { x: 420, y: 2 } : k ? { x: box.x + box.w - size * 0.7, y: box.y - size * 0.35 } : narrow ? { x: 36, y: box.y + 6 } : { x: box.x + box.w - size * 0.7, y: box.y + box.h - size * 0.8 };
    items.push({ id: 'dealer', kind: 'dealer', ...spot, w: size, h: size, label: `${name} dealt` });
    labels.push({ id: 'dealer', x: spot.x + size / 2, y: spot.y + size / 2, text: 'D', size: size * 0.56, within: { w: size, h: size * 0.7 }, look: 'strong', colour: '#2a1c10' });
  });

  if (heard) {
    const top = v.calls.findLast((c) => isBid(c.call))?.call ?? null;
    const doubled = v.calls.slice(v.calls.findLastIndex((c) => isBid(c.call)) + 1).findLast((c) => DOUBLES.includes(c.call))?.call;
    const tileOf = (call: string): Bid => {
      const m = heard.next.find((x) => x.call === call);
      // Trying a bid that has been made says whose it was and what it meant.
      const made = isBid(call) ? v.calls.findIndex((c) => c.call === call) : -1;
      return {
        call, text: callText(call), name: `${capital(callName(call))}${mine && m ? `: ${words(m)}` : ''}`, suit: bidSuit(call),
        // Dimmed by the bids that stand, whoever's turn it is, so that everyone sees the same box.
        gone: isBid(call) && top !== null && call !== top && BIDS.indexOf(call) < BIDS.indexOf(top),
        note: mine && m && isBid(call) ? points(m) : undefined,
        about: made >= 0 ? `${possessive(formatSeat(f, v.calls[made].seat))} ${callText(call)} said ${words(heard.said[made])}.` : m && `${callText(call)} says ${words(m)}.`,
      };
    };
    const box = bidBox(f, table, {
      rows: [...STRAINS].reverse().map((s) => LEVELS.map((l) => tileOf(`${l}-${s}`))),
      calls: [tileOf('pass'), tileOf(doubled === 'double' ? 'redouble' : 'double')],
      made: v.calls.filter((c) => isBid(c.call)), stands: top, move: (call) => ({ kind: 'call', call }), pending,
    });
    items.push(...box.items);
    labels.push(...box.labels);
  } else if (v.declarer) {
    const won = wonBid(f, table, around.indexOf(v.declarer), v.declarer, { call: v.contract!.bid, text: contractText(v.contract!).replace(' ', ''), name: contractName(v.contract!), suit: bidSuit(v.contract!.bid) });
    items.push(won.item);
    labels.push(won.label);
  }

  if (playing) items.push(...trickItems(f, table, around, held ? held.cards : v.trick, held?.winner ?? null).map((i) => (held ? { ...i, to: `taken:${keeper(held.winner)}` } : i)));

  // Your hand, or for somebody watching from dummy's place, the one that lies open there.
  const hand = f.seat === null && v.shown && around[0] === v.dummy ? v.shown : v.hand;
  const lay = table.hand(hand.length);
  const live = playing && mine && !held;
  const fromDummy = live && v.turn === v.dummy;
  if (live) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, table.spots[fromDummy ? open : 0]), label: '', dropTarget: true });
  const act = (c: string, on: boolean): Partial<CardThing> & { shade: boolean } => {
    const move: Json = { kind: 'play', card: c };
    const moveIndex = on ? indexOf(f.legalMoves, move) : undefined;
    return { move: on ? move : undefined, moveIndex, shade: on && moveIndex === undefined, draggable: on, onto: ['table'], swing: true, selected: on && waiting?.card === c, data: { card: c }, about: v.trump === cardSuit(c) ? 'A trump beats every card of another suit.' : `The highest card of the suit led takes the trick${v.trump ? ', unless a trump is played' : ''}.` };
  };
  if (open) {
    // Trumps lie at one end, as people put a dummy down.
    const laid = v.trump ? [...shown!.filter((c) => cardSuit(c) === v.trump), ...shown!.filter((c) => cardSuit(c) !== v.trump)] : shown!;
    for (const i of openHand(f, table, v.dummy!, laid) as (CardThing & { kind: 'card' })[]) {
      const more = fromDummy ? act(i.card, true) : null;
      items.push({ ...i, ...more, label: `${cardName(i.card)}, dummy${more?.moveIndex !== undefined ? ', play' : ''}` } as CardThing);
    }
  }
  hand.forEach((c, i) => {
    const more = act(c, live && !fromDummy && f.seat !== null);
    items.push({
      id: `hand:${c}`, piece: `card:${c}`, from: `seat:${v.dealer}`, kind: 'card', ...lay[i], ...card, card: c, won: false,
      ...more,
      // The cards you may play stand up from the rest.
      y: lay[i].y - (more.moveIndex !== undefined ? 14 : 0),
      raise: narrow ? 18 : 26,
      label: `${cardName(c)}${more.moveIndex !== undefined ? ', play' : ''}`,
    } as CardThing);
  });
  return scene({ places: playing ? table.spots : [] });
}

/** All four hands as they were dealt, with the tricks to step through and the way on to the next hand. */
function reviewed(f: Frame, v: View, narrow: boolean, around: string[], n: number, going: boolean, items: Thing[], labels: Label[], figures: FigureSpot[]): void {
  const { hands, tricks } = v.review!;
  const card = narrow ? { w: 58, h: 83 } : { w: 84, h: 120 };
  // On a phone one under another, your own nearest you. On a wide table each at its side.
  const rows = narrow ? [{ x: 6, y: 420 }, { x: 6, y: 87 }, { x: 6, y: 198 }, { x: 6, y: 309 }] : [{ x: 360, y: 534 }, { x: 28, y: 292 }, { x: 360, y: 76 }, { x: 692, y: 292 }];
  const step = narrow ? (408 - card.w) / 12 : 33;
  const width = step * 12 + card.w;
  const now = n ? tricks[n - 1] : null;
  around.forEach((seat, k) => {
    const { x, y } = rows[k];
    const name = formatSeat(f, seat);
    const role = seat === v.declarer ? `${contractText(v.contract!)}` : seat === v.dummy ? 'Dummy' : '';
    items.push({ id: `seat:${seat}`, kind: 'seat', x, y: y - (narrow ? 22 : 32), w: narrow ? 200 : 320, h: narrow ? 20 : 30, cards: 0, you: false, active: false, label: `${name}, ${v.sides[seat]}${role ? `, ${seat === v.dummy ? 'dummy' : `played ${contractName(v.contract!)}`}` : ''}: ${hands[seat].map(cardShort).join(' ')}` });
    labels.push({ id: `name:${seat}`, x, y: y - (narrow ? 12 : 17), text: `${SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length]} ${name}${role ? ` · ${role}` : ''}`, size: narrow ? 14 : 20, align: 'start', look: 'strong', tone: INK[v.sides[seat]] });
    if (v.taken[seat]) labels.push({ id: `took:${seat}`, x: x + width, y: y - (narrow ? 12 : 17), text: plural(v.taken[seat], 'trick'), size: narrow ? 13 : 18, align: 'end' });
    figures.push({ seat, x: x + width * (narrow ? 0.62 : 0.7), y: y - 2, size: narrow ? 26 : 44 });
    hands[seat].forEach((c, i) => {
      const inTrick = now?.cards.some((p) => p.card === c) ?? false;
      items.push({ id: `dealt:${c}`, piece: `card:${c}`, from: `seat:${seat}`, kind: 'card', x: x + i * step, y, ...card, card: c, shade: now !== null && !inTrick, won: inTrick && now!.winner === seat, label: `${cardName(c)}${inTrick ? `, played to trick ${n}${now!.winner === seat ? ', won it' : ''}` : ''}` });
    });
  });

  const lines = resultWords(f, v.results.at(-1)!);
  const middle = narrow ? 210 : 600;
  // One line on a phone, where it goes right across, and a line for each on a wide table, beside your hand.
  (narrow ? [lines.slice(0, 2).filter(Boolean).join(': ').replace(/: ./, (x) => x.toLowerCase()), lines[2]] : lines).forEach((text, i) =>
    labels.push({ id: `result:${i}`, x: narrow ? middle : 28, y: narrow ? 526 + i * 24 : 536 + i * 32, text, size: i ? (narrow ? 15 : 19) : narrow ? 18 : 22, align: narrow ? 'middle' : 'start', fit: narrow ? 410 : 320, look: i ? 'plain' : 'strong' }));
  if (f.outcome) labels.push({ id: 'won', x: narrow ? middle : 28, y: narrow ? 576 : 642, text: v.won.length > 1 ? '★ A draw' : `★ ${v.won[0]} won`, size: narrow ? 22 : 28, align: narrow ? 'middle' : 'start', fit: narrow ? 410 : 320, look: 'strong' });

  // The tiles are named as calls are, so that nothing on this table is shared by touch. Each is big enough for a finger on a phone held sideways.
  const to = (k: number) => `trick/${v.handNo}/${k}`;
  const [left, steps, below, h, side, wide, gap] = narrow ? [9, 622, 622, 56, 62, 124, 6] : [850, 436, 538, 92, 92, 126, 6];
  const tile = (id: string, text: string, label: string, x: number, y: number, w: number, more: Partial<CardThing>) => {
    items.push({ id, kind: 'call', x, y, w, h, state: 'open', raise: 0, label, data: { call: id.slice(5) }, ...more } as CardThing);
    labels.push({ id, x: x + w / 2, y: y + h / 2 - 2, text, size: w === side ? 34 : narrow ? 20 : 23, within: { w: w - 8, h: h * 0.7 }, look: 'strong', colour: '#1f2430' });
  };
  if (tricks.length) {
    const count = tricks.length + 1;
    tile('call:back', '‹', n ? (n === 1 ? 'The whole hand' : `Trick ${n - 1}`) : `Trick ${tricks.length}`, left, steps, side, { select: to((n + count - 1) % count) });
    tile('call:trick', n ? `Trick ${n}` : 'All cards', n ? trickWords(f, tricks[n - 1], n) : 'The whole hand is shown', left + side + gap, steps, wide, { state: 'gone' } as Partial<CardThing>);
    tile('call:on', '›', n === tricks.length ? 'The whole hand' : `Trick ${n + 1}`, left + side + wide + gap * 2, steps, side, { select: to((n + 1) % count) });
  }
  if (!f.outcome && f.seat !== null) {
    const move: Json = { kind: 'next' };
    const moveIndex = indexOf(f.legalMoves, move);
    const ready = moveIndex === undefined;
    tile('call:next', ready ? 'Ready' : 'Next hand', ready ? 'You are ready for the next hand' : 'Go on to the next hand', narrow ? left + side * 2 + wide + gap * 3 : left, below, narrow ? 136 : side * 2 + wide + gap * 2, { move, moveIndex, selected: going });
  }
}

/** The last trick in words, for screen readers. */
export function lastTrickWords(f: Frame): string | null {
  const v = f.view as unknown as View;
  return v.lastTrick && `Last trick: ${formatSeat(f, v.lastTrick.winner)} won ${v.lastTrick.cards.map((c) => cardShort(c.card)).join(' ')}`;
}
