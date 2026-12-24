// 500's semantic presentation model: the other players round the table with fans of cards, the bids, the trick or the cards to lay away in the
// middle, the scores and your hand. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { bidBox, cardName, cardShort, cardSuit, cardTable, formatSeat, indexOf, kittyItem, openHand, pairPlates, scoreSheet, SUIT_WORD, trickItems, wonBid, type Bid, type CardScene, type CardThing, type FigureSpot, type Item, type Label } from '@boardgamecommons/presentation';
import type { LastTrick, View } from '../src/index.ts';
import { LEVELS, MISERE, OPEN_MISERE, STRAINS, TEAMS, bidValue, isMisere, levelOf, mayFollow } from '../src/score.ts';
import { SIGN, bidName, bidSuit, bidText, capital, plural, score, spoken } from './words.ts';

export type Thing =
  | CardThing
  /** The button that lies by whoever deals. */
  | (Item & { kind: 'dealer' });
export interface FiveHundredScene extends CardScene<Thing> {
  holding: boolean;
  /** Who took the trick being shown. */
  taken: string | null;
  /** What the last bid was worth, the item it rises from, and which hand that was. */
  scored: { hand: number; at: string; points: number } | null;
}

const JOKER = 'X';
const INK: Record<string, string> = { Gold: '#ffd98a', Silver: '#dfe7ee' };
const TINT = '#fff6dd';

/** What a player has in hand before they choose: three cards on their way out, or a joker that needs a suit. */
type Local = { staged: string[]; joker: boolean };
function localOf(local: string | null, pending: Json, v: View, seq: number): Local {
  const p = pending as { kind?: string; cards?: string[]; card?: string; suit?: string } | null;
  if (p?.kind === 'lay') return { staged: p.cards ?? [], joker: false };
  const [kind, turn, rest = ''] = local?.split(':') ?? [];
  return {
    staged: kind === 'lay' && Number(turn) === v.handNo ? rest.split(',').filter((c, i, a) => v.hand.includes(c) && a.indexOf(c) === i).slice(0, 3) : [],
    joker: p ? p.kind === 'play' && p.card === JOKER && p.suit !== undefined : kind === 'joker' && Number(turn) === seq,
  };
}

function status(f: Frame, v: View, chosen: Local): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  if (f.seat === null || !f.activeSeats.includes(f.seat)) return v.turn ? `Waiting for ${formatSeat(f, v.turn)}…` : 'Watching.';
  if (v.phase === 'bid') return 'Your turn: bid or pass.';
  if (v.phase === 'lay') {
    const left = 3 - chosen.staged.length;
    return left ? `Your turn: lay away ${left < 3 ? `${left} more` : '3 cards'}.` : 'Your turn: 3 cards ready.';
  }
  if (chosen.joker) return 'Your turn: choose a suit for the joker.';
  if (!v.led) return 'Your turn: lead a card.';
  return `Your turn: follow ${SUIT_WORD[v.led] ?? 'the joker'} if you can.`;
}

function badge(v: View): string {
  const bid = v.bid && `${bidText(v.bid)}${v.jokerSuit ? ` · Joker ${SIGN[v.jokerSuit]}` : ''}`;
  const now = v.phase === 'over' ? 'Finished' : v.phase === 'bid' ? 'Bidding' : v.phase === 'lay' ? bid : `${bid} · Trick ${Math.min(v.tricksDone + 1, 10)}/10`;
  return `Hand ${v.handNo + 1} · ${now}`;
}

const tileOf = (call: string): Bid => {
  if (call === 'pass') return { call, text: 'Pass', name: 'Pass' };
  const value = bidValue(call);
  const about = isMisere(call)
    ? `Lose every trick to score ${value}.${call === OPEN_MISERE ? ' Your cards go face up after the first trick.' : ' It may be bid only over a bid of seven.'}`
    : `Take ${levelOf(call)} of the ten tricks${bidSuit(call) ? ` with ${SUIT_WORD[bidSuit(call)!]} as trumps` : ' without trumps'} to score ${value}, or lose as much.`;
  return { call, suit: bidSuit(call), text: call === OPEN_MISERE ? 'Open' : bidText(call), name: capital(bidName(call)), note: String(value), about };
};

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null = null, extra?: unknown): FiveHundredScene {
  const v = f.view as unknown as View;
  /** The trick still on show. It may be the last of the hand before, when the next is already dealt: those cards wait until it is gathered in. */
  const held = v.phase === 'over' ? null : ((extra as LastTrick | null | undefined) ?? null);
  const dealt = held === null || v.phase === 'play';
  const n = v.seats.length;
  const pairs = n === 4;
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you.
  const around = v.seats.map((_, k) => v.seats[(me + k) % n]);
  const bidding = v.phase === 'bid' && dealt;
  const open = v.shown ? around.indexOf(v.bidder!) : 0;
  const table = cardTable(narrow, { players: n as 3 | 4, auction: bidding, open });
  const { width: W, height, card, centre } = table;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const chosen = localOf(local, pending, v, f.seq);
  const waiting = pending as { kind?: string; card?: string; call?: string; suit?: string } | null;
  const playing = v.phase === 'play';
  const top = v.calls.findLast((c) => c.call !== 'pass')?.call ?? null;
  const inkOf = (seat: string) => INK[v.sides[seat]] ?? TINT;

  // Your own pair is always on the left. An open hand on a phone needs the room, so the scores move down beside your card.
  const plated = pairs && !(narrow && open);
  if (plated) {
    const plates = pairPlates(table, [v.sides[around[0]], v.sides[around[1]]].map((team) => {
      const seats = v.seats.filter((s) => v.sides[s] === team);
      const took = playing ? `, took ${plural(seats.reduce((sum, s) => sum + v.taken[s], 0), 'trick')}` : '';
      return { team: TEAMS.indexOf(team as (typeof TEAMS)[number]), name: team, ink: INK[team], total: score(v.scores[team]), label: `${team}, ${seats.map((s) => formatSeat(f, s)).join(' and ')}: ${plural(v.scores[team], 'point').replace('-', 'minus ')}${took}` };
    }));
    items.push(...plates.items);
    labels.push(...plates.labels);
  }

  if (pairs && !plated) labels.push({ id: 'scores', x: W - 6, y: 402, text: TEAMS.map((t) => `${t} ${score(v.scores[t])}`).join('\u2002'), size: 14, align: 'end', look: 'strong' });

  const figures: FigureSpot[] = [];
  /** Beside an open hand on a phone the names have no room for the tricks under them, so those are only counted. */
  const crowded = narrow && open > 0;
  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const at = table.seat(k);
    const out = seat === v.out;
    const taken = playing ? v.taken[seat] - (held?.winner === seat ? 1 : 0) : 0;
    const call = v.calls.findLast((c) => c.seat === seat)?.call;
    const facing = k === open && open > 0;
    const cards = k === 0 || out || !dealt || facing ? 0 : v.handSizes[seat];
    const said = v.phase === 'over' ? 'finished' : !dealt ? 'waiting for the deal' : bidding ? (call ? (call === 'pass' ? 'passed' : `bid ${bidName(call)}`) : 'yet to bid') : `${seat === v.bidder ? `bid ${bidName(v.bid!)}, ` : ''}${out ? 'sits this hand out' : v.phase === 'lay' ? (seat === v.bidder ? 'laying cards away' : 'waiting') : `took ${plural(taken, 'trick')}`}`;
    items.push({ id: `seat:${seat}`, kind: 'seat', ...at.box, cards, you: k === 0, active: !f.outcome && f.activeSeats.includes(seat), label: `${name}${pairs ? `, ${v.sides[seat]}` : `, ${spoken(v.scores[seat])} points`}: ${said}${k && playing && !out ? `, ${plural(v.handSizes[seat], 'card')}` : ''}` });
    figures.push({ seat, ...at.figure });
    items.push({ id: `taken:${seat}`, kind: 'taken', ...at.pile, tricks: crowded && !facing && k ? 0 : taken, label: taken ? `${name} took ${plural(taken, 'trick')}` : '' });
    const shape = SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length];
    const now = v.phase === 'over' || !dealt ? '' : bidding ? (call ? (call === 'pass' ? 'Pass' : call === OPEN_MISERE ? 'Open' : bidText(call)) : '–') : out ? 'Out' : playing ? String(taken) : '';
    const points = pairs ? now : `${score(v.scores[seat])}${now && `\u2002${playing ? `+${now}` : now}`}`;
    labels.push(...table.words(k, seat, `${shape} ${name}`, points).map((l) => (pairs ? { ...l, tone: inkOf(seat) } : l)));
    if (seat !== v.dealer || v.phase === 'over') return;
    const size = narrow ? 24 : 38;
    const { box } = at;
    const strip = bidding && !narrow && pairs && k === 2;
    const spot = strip ? { x: 420, y: 2 } : facing ? { x: at.words.x - (narrow ? 72 : 118), y: at.words.y - size / 2 } : k ? { x: box.x + box.w - size * 0.7, y: box.y - size * 0.35 } : narrow ? { x: 36, y: box.y + 6 } : { x: box.x + box.w - size * 0.7, y: box.y + box.h - size * 0.8 };
    items.push({ id: 'dealer', kind: 'dealer', ...spot, w: size, h: size, label: `${name} deals` });
    labels.push({ id: 'dealer', x: spot.x + size / 2, y: spot.y + size / 2, text: 'D', size: size * 0.56, within: { w: size, h: size * 0.7 }, look: 'strong', colour: '#2a1c10' });
  });

  const sideName = (s: string) => (pairs ? s : formatSeat(f, s));
  if (v.phase === 'over') {
    const rows = Object.keys(v.scores).sort((a, b) => Number(v.won.includes(b)) - Number(v.won.includes(a)) || v.scores[b] - v.scores[a]).map((s) => ({ id: s, name: sideName(s), total: score(v.scores[s]), won: v.won.includes(s) }));
    const sheet = scoreSheet(table, rows, `Final scores: ${rows.map((r) => `${r.name} ${spoken(v.scores[r.id])}`).join(', ')}`);
    items.push(sheet.item);
    labels.push(...sheet.labels);
  } else if (bidding) {
    // No trumps on top, as it ranks highest, and the miseres at the end of the rows where there is room.
    // Dimmed by what may still be bid, whoever's turn it is, so that everyone sees the same box.
    const gone = (call: string) => call !== top && !mayFollow(call, top);
    const rows = [...STRAINS].reverse().map((s) => LEVELS.map((l) => `${l}-${s}`));
    if (v.house.misere) rows[0].push(OPEN_MISERE), rows[1].push(MISERE);
    const box = bidBox(f, table, { rows: rows.map((r) => r.map((call) => ({ ...tileOf(call), gone: gone(call) }))), calls: [tileOf('pass')], made: v.calls, stands: top, move: (call) => ({ kind: 'call', call }), pending });
    items.push(...box.items);
    labels.push(...box.labels);
    if (mine) items.find((i) => i.id === `seat:${around[0]}`)!.dropTarget = true;
  }
  // Face down in the deal, then in the bidder's hand, and three others lie there while the hand is played.
  if (!open && v.phase !== 'over') items.push(kittyItem(table, !dealt || bidding ? 3 : v.phase === 'lay' ? 0 : 3));
  if (v.bid && v.phase !== 'over') {
    const won = wonBid(f, table, around.indexOf(v.bidder!), v.bidder!, { ...tileOf(v.bid), name: `${bidName(v.bid)}${v.jokerSuit ? `, with the joker in ${SUIT_WORD[v.jokerSuit]}` : ''}` });
    items.push(won.item);
    labels.push(won.label);
  }
  if (held || playing) items.push(...trickItems(f, table, around, held ? held.cards : v.trick, held ? held.winner : null));
  if (open) items.push(...openHand(f, table, v.bidder!, v.shown!));

  // Your hand, or for somebody watching from the bidder's place, the hand that lies face up there.
  const laying = v.phase === 'lay' && mine;
  const hand = !dealt ? [] : f.seat === null && v.shown && around[0] === v.bidder ? v.shown : v.hand;
  const staged = laying ? chosen.staged : [];
  const kept = hand.filter((c) => !staged.includes(c));
  const lay = table.hand(kept.length);
  const slots = table.row(3);
  const live = laying || (playing && mine && !held);
  const handTop = Math.min(...lay.map((l) => l.y), height - card.h);
  const next = laying ? slots[staged.length] : table.spots[0];
  if (live && next) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, next), label: '', dropTarget: true });
  if (staged.length) items.push({ id: 'hand', kind: 'zone', unseen: true, x: 0, y: handTop - card.h * 0.3, w: W, h: height - handTop + card.h * 0.3, label: '', dropTarget: true });
  const inOrder = (a: string, b: string) => v.hand.indexOf(a) - v.hand.indexOf(b);
  // A joker with no suit is led as one, so it takes two steps.
  const asSuits = live && playing ? f.legalMoves.flatMap((m) => { const p = m as { kind: string; suit?: string }; return p.kind === 'play' && p.suit ? [p.suit] : []; }) : [];
  for (const c of hand) {
    const slot = staged.indexOf(c);
    const at = slot >= 0 ? slots[slot] : lay[kept.indexOf(c)];
    let move: Json | undefined;
    let moveIndex: number | undefined;
    let select: string | undefined;
    let verb = '';
    if (laying) {
      const then = slot >= 0 ? staged.filter((x) => x !== c) : staged.length < 3 ? [...staged, c].sort(inOrder) : null;
      if (then) select = `lay:${v.handNo}:${then.join(',')}`;
      if (then?.length === 3) move = { kind: 'lay', cards: then };
      if (slot < 0 && then) moveIndex = move ? indexOf(f.legalMoves, move) : 0;
      verb = slot >= 0 ? ', ready to lay away' : then ? ', lay away' : '';
    } else if (c === JOKER && asSuits.length) {
      select = `joker:${f.seq}`;
      moveIndex = f.legalMoves.findIndex((m) => (m as { card?: string }).card === JOKER);
      verb = ', lead as a suit';
    } else if (f.seat !== null) {
      move = { kind: 'play', card: c };
      moveIndex = live ? indexOf(f.legalMoves, move) : undefined;
      verb = moveIndex !== undefined ? ', play' : '';
    }
    const legal = moveIndex !== undefined;
    const rank = v.trump === null || c === JOKER ? '' : c === `J${v.trump}` ? 'right' : c === `J${{ C: 'S', S: 'C', D: 'H', H: 'D' }[v.trump]}` ? 'left' : '';
    const wild = c === JOKER && v.jokerSuit ? `, highest of ${SUIT_WORD[v.jokerSuit]}` : '';
    items.push({
      id: `hand:${c}`,
      piece: `card:${c}`,
      from: v.picked.includes(c) ? `seat:${v.bidder}` : `seat:${v.dealer}`,
      to: slot >= 0 ? 'kitty' : undefined,
      kind: 'card',
      ...at,
      // The cards you may play stand up from the rest.
      y: at.y - (live && playing && legal ? 14 : 0),
      ...card,
      card: c,
      shade: (live && playing && !legal) || (f.seat !== null && f.seat === v.out),
      won: false,
      select,
      move,
      moveIndex,
      about: c === JOKER ? (v.trump ? 'The joker is the highest trump.' : v.jokerSuit ? `The joker is the highest of ${SUIT_WORD[v.jokerSuit]}.` : 'Without trumps the joker beats every card, and is played only when you can’t follow suit.') : rank ? `The ${rank} bower: the ${rank === 'right' ? 'highest' : 'second highest'} trump after the joker.` : v.trump === cardSuit(c) ? 'A trump beats every card of another suit.' : `The highest card of the suit led takes the trick${v.trump || v.phase === 'bid' ? ', unless a trump is played' : ''}.`,
      draggable: live,
      onto: [slot >= 0 ? 'hand' : 'table'],
      swing: true,
      selected: slot >= 0 || (live && playing && (waiting?.card === c || (c === JOKER && chosen.joker))),
      raise: slot >= 0 ? 5 : narrow ? 18 : 26,
      label: `${cardName(c)}${rank ? `, ${rank} bower` : ''}${wild}${v.picked.includes(c) ? ', from the kitty' : ''}${verb}`,
      data: { card: c },
    });
  }

  // The suits for the joker: to give it one before the first lead, or to lead it as one.
  const naming = f.legalMoves.some((m) => (m as { kind: string }).kind === 'name');
  if (live && playing && (naming || chosen.joker)) {
    const lead = chosen.joker || !naming;
    const [w, h, gap] = narrow ? [84, 60, 8] : [120, 92, 12];
    const all = ['S', 'C', 'D', 'H'];
    const [x, y] = [centre.x - (all.length * (w + gap) - gap) / 2, centre.y - h / 2 + (narrow ? 0 : 10)];
    all.forEach((suit, i) => {
      const move: Json = lead ? { kind: 'play', card: JOKER, suit } : { kind: 'name', suit };
      const moveIndex = indexOf(f.legalMoves, move);
      const spot = { x: x + i * (w + gap), y, w, h };
      items.push({ id: `joker:${suit}`, kind: 'call', ...spot, state: moveIndex === undefined ? 'gone' : 'open', raise: 0, move, moveIndex, selected: waiting?.suit === suit && waiting.kind === (lead ? 'play' : 'name'), label: lead ? `Lead the joker as ${SUIT_WORD[suit]}` : `Make the joker the highest of ${SUIT_WORD[suit]}`, about: lead ? `Everyone must follow ${SUIT_WORD[suit]}, and the joker wins the trick.` : `The joker then follows ${SUIT_WORD[suit]} for the whole hand.`, data: { joker: suit } });
      labels.push({ id: `joker:${suit}`, x: spot.x + w / 2, y: spot.y + h / 2, text: SIGN[suit], size: h * 0.68, within: { w: w - 6, h: h * 0.8 }, look: 'strong', colour: moveIndex === undefined ? '#1f2430' : { S: '#1b1f2a', C: '#1b1f2a', D: '#a5281b', H: '#a5281b' }[suit] });
    });
    labels.push({ id: 'joker', x: centre.x, y: y - (narrow ? 18 : 26), text: lead ? 'Lead the joker as' : 'Suit for the joker', size: narrow ? 18 : 24, look: 'strong' });
  }

  const r = v.lastHand;
  const text = waiting?.kind === 'call' ? (waiting.call === 'pass' ? 'Pass' : `Bid ${isMisere(waiting.call!) ? bidName(waiting.call!) : bidText(waiting.call!)}`) : waiting?.kind === 'lay' ? 'Lay 3 cards away' : waiting?.kind === 'name' ? `Joker in ${SIGN[waiting.suit!]}` : waiting?.card ? (waiting.suit ? `Lead joker as ${SIGN[waiting.suit]}` : `Play ${cardShort(waiting.card)}`) : undefined;
  return {
    width: W,
    height,
    status: status(f, v, chosen),
    badge: badge(v),
    confirmLabel: text,
    holding: held !== null,
    items,
    labels,
    figures,
    // Only the bidder knows which cards they laid away, so only they see them go.
    gone: v.laid.length ? Object.fromEntries(v.laid.map((c) => [`card:${c}`, 'kitty'])) : undefined,
    places: laying ? slots : (held || playing) && !(live && playing && (naming || chosen.joker)) ? table.spots.filter((_, k) => around[k] !== v.out) : [],
    card,
    taken: held?.winner ?? null,
    scored: r && { hand: r.hand, at: pairs && plated ? `pair:${TEAMS.indexOf(r.side as (typeof TEAMS)[number])}` : `seat:${r.bidder}`, points: r.points[r.side] },
  };
}

/** The last trick in words, for screen readers. */
export function lastTrickWords(f: Frame): string | null {
  const last = (f.view as unknown as View).lastTrick;
  return last && `Last trick: ${formatSeat(f, last.winner)} won ${last.cards.map((c) => cardShort(c.card)).join(' ')}`;
}
