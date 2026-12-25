// Euchre's semantic presentation model: three players round the table with fans of cards, the card turned up and the calls or the trick in the
// middle, both pairs' scores and your hand. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { bidBox, cardName, cardShort, cardSuit, cardTable, formatSeat, indexOf, kittyItem, pairPlates, scoreSheet, SUIT_WORD, trickItems, wonBid, type Bid, type CardScene, type CardTable, type CardThing, type FigureSpot, type Item, type Label, type Suit } from '@boardgamecommons/presentation';
import type { LastTrick, View } from '../src/index.ts';
import { SISTER, TEAMS, type Team } from '../src/score.ts';

export type Thing =
  | CardThing
  /** The button that lies by whoever deals. */
  | (Item & { kind: 'dealer' });
export interface EuchreScene extends CardScene<Thing> {
  holding: boolean;
  /** Who took the trick being shown. */
  taken: string | null;
  /** What the last hand was worth, to which pair, and which hand that was. */
  scored: { hand: number; to: Team; points: number } | null;
}

const PAIR_INK: Record<Team, string> = { Gold: '#ffd98a', Silver: '#dfe7ee' };
const SIGN: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** `Hearts`, to start a sentence. */
const Suits = (s: string) => SUIT_WORD[s][0].toUpperCase() + SUIT_WORD[s].slice(1);

function status(f: Frame, v: View): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  if (f.seat === null || !f.activeSeats.includes(f.seat)) return v.turn ? `Waiting for ${formatSeat(f, v.turn)}…` : 'Watching.';
  switch (v.phase) {
    case 'order':
      return 'Your turn: order up or pass.';
    case 'name':
      return v.house.stick && v.calls.length === 7 ? 'Your turn: you must name trumps.' : 'Your turn: name trumps or pass.';
    case 'discard':
      return 'Your turn: lay a card away.';
    default:
      return v.led ? `Your turn: follow ${SUIT_WORD[v.led]} if you can.` : 'Your turn: lead a card.';
  }
}

function badge(v: View): string {
  const now = v.phase === 'over' ? 'Finished' : v.trump === null ? 'Calling' : `${SIGN[v.trump]}${v.alone ? ' alone' : ''}${v.phase === 'play' ? ` · Trick ${Math.min(v.tricksDone + 1, 5)}/5` : ''}`;
  return `Hand ${v.handNo + 1} · ${now}`;
}

const callText = (call: string, turned: string): Bid => {
  if (call === 'pass') return { call, text: 'Pass', name: 'Pass' };
  const alone = call.endsWith('-alone');
  const order = call.startsWith('order');
  const suit = (order ? cardSuit(turned) : call.slice(5, 6)) as Suit;
  return {
    call,
    suit,
    text: `${order ? 'Order up ' : ''}${SIGN[suit]}${alone ? ' alone' : ''}`,
    name: `${order ? 'Order up' : 'Name'} ${SUIT_WORD[suit]}${alone ? ', alone' : ''}`,
    about: alone ? 'Your partner sits out. All five tricks score 4 points.' : `${Suits(suit)} become trumps, and your pair must take three of the five tricks.`,
  };
};

/** Where the card turned up lies, with the calls in rows beside it. Every tile is large enough for a finger, on a phone held sideways too. */
function callSpots(table: CardTable) {
  const { narrow, card } = table;
  const [w, h, gap] = narrow ? [302, 60, 2] : [382, 91, 2];
  const x = narrow ? 112 : 477;
  const y = narrow ? 194 : 164;
  return {
    turned: { x: narrow ? 10 : 334, y: y + (3 * h + 2 * gap - card.h) / 2, w: card.w, h: card.h },
    bids: { x, y, w, h: 2 * h + gap, most: { w, h } },
    calls: { x, y: y + 2 * (h + gap), w, h },
  };
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, _local: string | null = null, extra?: unknown): EuchreScene {
  const v = f.view as unknown as View;
  /** The trick still on show. It may be the last of the hand before, when the next is already dealt: those cards wait until it is gathered in. */
  const held = v.phase === 'over' ? null : ((extra as LastTrick | null | undefined) ?? null);
  const dealt = held === null || v.phase === 'play';
  const table = cardTable(narrow);
  const { width: W, card } = table;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you: you, then west, your partner, and east.
  const around = [0, 1, 2, 3].map((k) => v.seats[(me + k) % 4]);
  const teamOf = (seat: string): Team => TEAMS[v.seats.indexOf(seat) % 2];
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const chosen = pending as { kind?: string; card?: string; call?: string } | null;
  const calling = v.phase === 'order' || v.phase === 'name';
  const playing = v.phase === 'play' || v.phase === 'discard';

  // Your own pair is always on the left. A stud lights for each point, up to the game.
  const plates = pairPlates(table, [teamOf(around[0]), teamOf(around[1])].map((team) => {
    const seats = v.seats.filter((s) => teamOf(s) === team);
    const took = playing ? `, took ${plural(seats.reduce((n, s) => n + v.taken[s], 0), 'trick')}` : '';
    return { team: TEAMS.indexOf(team), name: team, ink: PAIR_INK[team], total: String(v.scores[team]), lit: v.scores[team], of: v.house.target, label: `${team}, ${seats.map((s) => formatSeat(f, s)).join(' and ')}: ${plural(v.scores[team], 'point')} of ${v.house.target}${took}` };
  }));
  items.push(...plates.items);
  labels.push(...plates.labels);

  const figures: FigureSpot[] = [];
  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const taken = v.taken[seat] - (held && v.phase === 'play' && held.winner === seat ? 1 : 0);
    const at = table.seat(k);
    const out = seat === v.out;
    // In the second round each seat has passed once, and only what it says now matters.
    const passed = calling && dealt && v.calls.slice(v.phase === 'name' ? 4 : 0).some((c) => c.seat === seat);
    const said = v.phase === 'over' ? 'finished' : calling ? (passed ? 'passed' : 'yet to call') : `${seat === v.maker ? `called ${SUIT_WORD[v.trump!]}${v.alone ? ' alone' : ''}, ` : ''}${out ? 'sits this hand out' : `took ${plural(taken, 'trick')}`}`;
    const cards = k === 0 || out || !dealt ? 0 : v.handSizes[seat];
    items.push({ id: `seat:${seat}`, kind: 'seat', ...at.box, cards, you: k === 0, active: !f.outcome && f.activeSeats.includes(seat), label: `${name}, ${teamOf(seat)}: ${said}${k && playing && !out ? `, ${plural(v.handSizes[seat], 'card')}` : ''}` });
    figures.push({ seat, ...at.figure });
    items.push({ id: `taken:${seat}`, kind: 'taken', ...at.pile, tricks: playing ? taken : 0, label: taken && playing ? `${name} took ${plural(taken, 'trick')}` : '' });
    const shape = SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length];
    const count = v.phase === 'over' ? '' : calling ? (passed ? 'Pass' : '–') : out ? 'Out' : String(taken);
    labels.push(...table.words(k, seat, `${shape} ${name}`, count).map((l) => ({ ...l, tone: PAIR_INK[teamOf(seat)] })));
    if (seat !== v.dealer || v.phase === 'over') return;
    const size = narrow ? 24 : 38;
    const { box } = at;
    const spot = k ? { x: box.x + box.w - size * 0.7, y: box.y - size * 0.35 } : narrow ? { x: 36, y: box.y + 6 } : { x: box.x + box.w - size * 0.7, y: box.y + box.h - size * 0.8 };
    items.push({ id: 'dealer', kind: 'dealer', ...spot, w: size, h: size, label: `${name} deals` });
    labels.push({ id: 'dealer', x: spot.x + size / 2, y: spot.y + size / 2, text: 'D', size: size * 0.56, within: { w: size, h: size * 0.7 }, look: 'strong', colour: '#2a1c10' });
  });

  if (v.phase === 'over') {
    const rows = [...TEAMS].sort((a, b) => v.scores[b] - v.scores[a]).map((t) => ({ id: t, name: t, total: String(v.scores[t]), won: Boolean(f.outcome?.winners.some((w) => teamOf(w) === t)) }));
    const sheet = scoreSheet(table, rows, `Final scores: ${rows.map((r) => `${r.name} ${r.total}`).join(', ')}`);
    items.push(sheet.item);
    labels.push(...sheet.labels);
  } else if (calling && dealt) {
    // The card turned up lies on the three left over. Once turned down it can't be had, but everyone still remembers it.
    const spots = callSpots(table);
    items.push({ ...kittyItem(table, 3), ...spots.turned, ...card });
    items.push({ id: 'turned', piece: `card:${v.turned}`, from: `seat:${v.dealer}`, to: `seat:${v.dealer}`, kind: 'card', x: spots.turned.x + card.w * 0.15, y: spots.turned.y - card.h * 0.135, ...card, card: v.turned, shade: v.phase === 'name', won: false, label: `${cardName(v.turned)}, turned ${v.phase === 'name' ? 'down' : 'up'}` });
    const ways = v.phase === 'order' ? ['order'] : ['C', 'D', 'S', 'H'].filter((s) => s !== cardSuit(v.turned)).map((s) => `name-${s}`);
    const rows = [ways, ways.map((w) => `${w}-alone`)].map((r) => r.map((c) => callText(c, v.turned)));
    const box = bidBox(f, { ...table, ...spots }, { rows, calls: [callText('pass', v.turned)], made: [], stands: null, move: (call) => ({ kind: 'call', call }), pending });
    items.push(...box.items);
    labels.push(...box.labels);
    if (mine) items.find((i) => i.id === `seat:${around[0]}`)!.dropTarget = true;
  }
  if (playing) {
    items.push(kittyItem(table, v.phase === 'discard' ? 3 : 4));
    const won = wonBid(f, table, around.indexOf(v.maker!), v.maker!, { call: v.calls.at(-1)!.call, text: SIGN[v.trump!], name: `${SUIT_WORD[v.trump!]}${v.alone ? ' alone' : ''}`, suit: v.trump as Suit });
    items.push(won.item);
    labels.push(won.label);
  }
  if (held || v.phase === 'play') items.push(...trickItems(f, table, around, held ? held.cards : v.trick, held ? held.winner : null));

  const cards = dealt ? v.hand : [];
  const lay = table.hand(cards.length);
  const laying = v.phase === 'discard' && mine;
  const live = laying || (v.phase === 'play' && mine && !held);
  if (live) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, laying ? table.row(1)[0] : table.spots[0]), label: '', dropTarget: true });
  cards.forEach((c, i) => {
    const move: Json = { kind: laying ? 'discard' : 'play', card: c };
    const moveIndex = live ? indexOf(f.legalMoves, move) : undefined;
    const legal = moveIndex !== undefined;
    const bower = v.trump === null ? '' : c === `J${v.trump}` ? 'right' : c === `J${SISTER[v.trump]}` ? 'left' : '';
    items.push({
      id: `hand:${c}`,
      piece: `card:${c}`,
      from: `seat:${v.dealer}`,
      kind: 'card',
      ...lay[i],
      // The cards you may play stand up from the rest.
      y: lay[i].y - (legal && !laying ? 14 : 0),
      ...card,
      card: c,
      shade: (live && !legal) || f.seat === v.out,
      won: false,
      move,
      moveIndex,
      about: bower ? `The ${bower} bower: the ${bower === 'right' ? '' : 'second '}highest trump.` : v.trump === cardSuit(c) ? 'A trump beats every card of another suit.' : 'The highest card of the suit led takes the trick, unless a trump is played.',
      draggable: live,
      onto: ['table'],
      swing: true,
      selected: live && chosen?.card === c,
      raise: narrow ? 18 : 26,
      label: `${cardName(c)}${bower ? `, ${bower} bower` : ''}${legal ? (laying ? ', lay away' : ', play') : ''}`,
      data: { card: c },
    });
  });

  return {
    width: W,
    height: table.height,
    status: status(f, v),
    badge: badge(v),
    confirmLabel: chosen?.call ? callText(chosen.call, v.turned).text.replace(/^(?=[♣♦♠♥])/, 'Call ') : chosen?.card ? `${chosen.kind === 'discard' ? 'Lay away' : 'Play'} ${cardShort(chosen.card)}` : undefined,
    holding: held !== null,
    items,
    labels,
    figures,
    // Only the dealer knows which card they laid away, so only they see it go.
    gone: v.laid ? { [`card:${v.laid}`]: 'kitty' } : undefined,
    places: laying ? table.row(1) : held || v.phase === 'play' ? table.spots : [],
    card,
    taken: held?.winner ?? null,
    scored: v.lastHand && { hand: v.lastHand.hand, to: v.lastHand.to, points: v.lastHand.points },
  };
}

/** The last trick in words, for screen readers. */
export function lastTrickWords(f: Frame): string | null {
  const last = (f.view as unknown as View).lastTrick;
  return last && `Last trick: ${formatSeat(f, last.winner)} won ${last.cards.map((c) => cardShort(c.card)).join(' ')}`;
}
