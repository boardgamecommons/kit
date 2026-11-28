import { connectToShell, legalIndex, SEAT_SHAPES, useTokens } from '@boardgamecommons/core';
import type { Frame, Json, ToGame } from '@boardgamecommons/core';

useTokens();

interface HeartsView {
  seats: string[];
  phase: 'pass' | 'play' | 'over';
  handNo: number;
  passDir: 'left' | 'right' | 'across' | 'hold';
  hand: string[];
  picked: Record<string, number>;
  myPicks: string[];
  handSizes: Record<string, number>;
  trick: { seat: string; card: string }[];
  turn: string | null;
  leader: string;
  broken: boolean;
  tricksDone: number;
  scores: Record<string, number>;
  handPoints: Record<string, number>;
}

const SUIT_SYM: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const RANK_WORD: Record<string, string> = {
  '2': 'Two', '3': 'Three', '4': 'Four', '5': 'Five', '6': 'Six',
  '7': 'Seven', '8': 'Eight', '9': 'Nine', '10': 'Ten',
  J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace',
};
const DIR_LABEL: Record<string, string> = {
  left: '← Pass 3 left',
  right: '→ Pass 3 right',
  across: '↑ Pass 3 across',
  hold: 'Hold hand (no pass)',
};

const app = document.getElementById('app')!;
let state: ToGame | null = null;
let proposeFn: ((move: Json) => void) | null = null;

function propose(move: Json): void {
  proposeFn?.(move);
}

function suitOf(card: string): string {
  return card.slice(-1);
}

function rankOf(card: string): string {
  return card.slice(0, -1);
}

function isRed(card: string): boolean {
  const s = suitOf(card);
  return s === 'H' || s === 'D';
}

function cardName(card: string): string {
  const r = rankOf(card);
  const s = suitOf(card);
  return `${RANK_WORD[r] ?? r} of ${SUIT_WORD[s] ?? s}`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function seatLabel(frame: Frame, seat: string): string {
  const parts = [seat];
  if (frame.seat === seat) parts.push('(You)');
  else if (frame.bots.includes(seat)) parts.push('(Bot)');
  return parts.join(' ');
}

function buildMiniCard(card: string, extraClass = ''): HTMLElement {
  const box = el('div', `mini-card ${extraClass}`.trim());
  const colour = isRed(card) ? 'suit-red' : 'suit-black';
  const top = el('div', `card-corner ${colour}`);
  top.append(el('span', '', rankOf(card)), el('span', '', SUIT_SYM[suitOf(card)] ?? suitOf(card)));
  const mid = el('div', `card-pip ${colour}`, SUIT_SYM[suitOf(card)] ?? suitOf(card));
  mid.setAttribute('aria-hidden', 'true');
  box.setAttribute('aria-label', cardName(card));
  box.append(top, mid);
  return box;
}

function promptText(frame: Frame, view: HeartsView): string {
  if (frame.outcome) {
    const winners = frame.outcome.winners.map((w) => seatLabel(frame, w)).join(' & ');
    return `Game over — ${winners} won`;
  }
  const myTurn = frame.seat !== null && frame.activeSeats.includes(frame.seat);
  if (view.phase === 'pass') {
    if (myTurn) {
      const left = 3 - view.myPicks.length;
      return `Your turn — pick ${left} more card${left === 1 ? '' : 's'} to pass ${view.passDir}`;
    }
    return frame.seat ? 'Waiting for other seats to pick pass cards…' : 'Spectating — passing phase';
  }
  if (myTurn) {
    if (view.trick.length === 0) {
      return view.tricksDone === 0 ? 'Your turn — lead with the Two of clubs' : 'Your turn — lead a card';
    }
    const ledSuit = SUIT_WORD[suitOf(view.trick[0].card)] ?? '';
    return `Your turn — follow ${ledSuit} if you can`;
  }
  if (view.turn) return `Waiting for ${seatLabel(frame, view.turn)}…`;
  return 'Spectating';
}

function render(): void {
  if (!state) return;
  const { frame, pending } = state;
  const view = frame.view as unknown as HeartsView;
  const pendingKey = pending !== null ? JSON.stringify(pending) : null;

  const focusedCard = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.card : undefined;

  const root = document.createDocumentFragment();

  // 1. Status bar
  const status = el('header', 'status-bar');
  const meta = el('div', 'status-meta');
  meta.append(el('span', 'pill', `Hand ${view.handNo + 1}`));
  if (view.phase === 'pass') {
    meta.append(el('span', 'pill', DIR_LABEL[view.passDir] ?? view.passDir));
  } else if (view.phase === 'play') {
    meta.append(el('span', 'pill', `Trick ${view.tricksDone + 1} of 13`));
  } else {
    meta.append(el('span', 'pill', 'Finished'));
  }
  if (view.broken) {
    meta.append(el('span', 'pill pill-broken', '♥ Hearts broken'));
  }
  if (frame.seat && frame.activeSeats.includes(frame.seat)) {
    meta.append(el('span', 'pill pill-turn', '● Your turn'));
  }
  status.append(meta, el('h1', 'status-prompt', promptText(frame, view)));
  root.append(status);

  // 2. Seats & scores
  const seatsGrid = el('section', 'seats-grid');
  seatsGrid.setAttribute('aria-label', 'Scores and seats');
  view.seats.forEach((seat, idx) => {
    const isActive = frame.activeSeats.includes(seat);
    const card = el('div', `seat-card${isActive ? ' is-active' : ''}`);
    card.dataset.seatIdx = String(idx);

    const head = el('div', 'seat-head');
    const name = el('span', 'seat-name');
    const shape = el('span', `seat-shape-${idx}`, SEAT_SHAPES[idx % SEAT_SHAPES.length]);
    shape.setAttribute('aria-hidden', 'true');
    name.append(shape, document.createTextNode(seatLabel(frame, seat)));
    head.append(name, el('span', 'seat-score', `${view.scores[seat] ?? 0} pts`));

    const stats = el('div', 'seat-stats');
    const handPts = view.handPoints[seat] ?? 0;
    stats.append(el('span', '', `+${handPts} this hand`));
    if (view.phase === 'pass') {
      stats.append(el('span', '', `· ${view.picked[seat] ?? 0}/3 picked`));
    } else {
      const count = view.handSizes[seat] ?? 0;
      stats.append(el('span', '', `· ${count} card${count === 1 ? '' : 's'}`));
    }
    card.append(head, stats);
    seatsGrid.append(card);
  });
  root.append(seatsGrid);

  // 3. Table arena (Pass / Trick / Outcome)
  const arena = el('section', 'arena');
  arena.setAttribute('aria-label', view.phase === 'pass' ? 'Passing area' : view.phase === 'over' ? 'Final scores' : 'Current trick');

  if (view.phase === 'over') {
    const box = el('div', 'outcome-box');
    const winners = frame.outcome?.winners ?? [];
    box.append(el('h2', 'outcome-heading', winners.length ? `${winners.map((w) => seatLabel(frame, w)).join(' & ')} won` : 'Match complete'));
    const list = el('ol', 'standings');
    const ranked = [...view.seats].sort((a, b) => (view.scores[a] ?? 0) - (view.scores[b] ?? 0));
    for (const s of ranked) {
      const idx = view.seats.indexOf(s);
      const li = el('li', winners.includes(s) ? 'winner' : '');
      li.append(el('span', '', `${SEAT_SHAPES[idx % SEAT_SHAPES.length]} ${seatLabel(frame, s)}`), el('span', '', `${view.scores[s] ?? 0} pts`));
      list.append(li);
    }
    box.append(list);
    arena.append(box);
  } else if (view.phase === 'pass') {
    const title = el('h2', 'arena-title');
    title.append(el('span', '', 'Passing phase'), el('span', '', `${view.myPicks.length} of 3 picked`));
    arena.append(title);

    const box = el('div', 'pass-box');
    box.append(el('p', 'pass-dir', DIR_LABEL[view.passDir] ?? view.passDir));
    const slots = el('div', 'pass-slots');
    const pendingPassCard =
      pending && typeof pending === 'object' && !Array.isArray(pending) && (pending as { kind?: unknown }).kind === 'pass'
        ? String((pending as { card?: unknown }).card ?? '')
        : null;
    for (let i = 0; i < 3; i++) {
      const pickedCard = view.myPicks[i];
      if (pickedCard) {
        slots.append(buildMiniCard(pickedCard));
      } else if (i === view.myPicks.length && pendingPassCard) {
        slots.append(buildMiniCard(pendingPassCard, 'is-pending-slot'));
      } else {
        slots.append(el('div', 'pass-slot', `Slot ${i + 1}`));
      }
    }
    box.append(slots);
    arena.append(box);
  } else {
    const title = el('h2', 'arena-title');
    title.append(
      el('span', '', 'Current trick'),
      el('span', '', `Lead: ${seatLabel(frame, view.leader)}`),
    );
    arena.append(title);

    const compass = el('div', 'compass');
    const myIdx = frame.seat ? Math.max(0, view.seats.indexOf(frame.seat)) : 0;
    const positions: { cls: string; seat: string; idx: number }[] = [
      { cls: 'slot-north', seat: view.seats[(myIdx + 2) % 4], idx: (myIdx + 2) % 4 },
      { cls: 'slot-west', seat: view.seats[(myIdx + 1) % 4], idx: (myIdx + 1) % 4 },
      { cls: 'slot-east', seat: view.seats[(myIdx + 3) % 4], idx: (myIdx + 3) % 4 },
      { cls: 'slot-south', seat: view.seats[myIdx], idx: myIdx },
    ];
    const trickBySeat = new Map(view.trick.map((t, i) => [t.seat, { card: t.card, led: i === 0 }]));

    for (const pos of positions) {
      const slot = el('div', `trick-slot ${pos.cls}`);
      const tag = el('span', 'trick-seat-tag');
      const shape = el('span', `seat-shape-${pos.idx}`, SEAT_SHAPES[pos.idx % SEAT_SHAPES.length]);
      shape.setAttribute('aria-hidden', 'true');
      tag.append(shape, document.createTextNode(pos.seat === frame.seat ? 'You' : pos.seat));

      const played = trickBySeat.get(pos.seat);
      if (played) {
        slot.append(buildMiniCard(played.card, played.led ? 'is-led' : ''), tag);
      } else {
        const empty = el('div', 'trick-empty', view.turn === pos.seat ? 'Next' : '—');
        slot.append(empty, tag);
      }
      compass.append(slot);
    }
    const center = el('div', 'slot-center trick-center-note');
    center.textContent = view.trick.length ? `Led ${SUIT_SYM[suitOf(view.trick[0].card)] ?? ''}` : 'Lead';
    compass.append(center);
    arena.append(compass);
  }
  root.append(arena);

  // 4. Hand tray
  const handSec = el('section', 'hand-section');
  const handHead = el('div', 'hand-header');
  handHead.append(
    el('h2', 'hand-title', frame.seat ? `Your hand (${view.hand.length})` : 'Hand'),
    el('span', 'hand-hint', frame.legalMoves.length ? `${frame.legalMoves.length} legal · swipe for more` : 'No legal moves now'),
  );
  handSec.append(handHead);

  const tray = el('div', 'hand-tray');
  tray.setAttribute('data-scroll-x', '');
  tray.setAttribute('role', 'group');
  tray.setAttribute('aria-label', 'Your hand');

  if (!frame.seat) {
    tray.append(el('p', 'empty-hand', 'Spectating — player hands are hidden.'));
  } else if (view.hand.length === 0) {
    tray.append(el('p', 'empty-hand', 'No cards left in hand.'));
  } else {
    const moveKind: 'pass' | 'play' = view.phase === 'pass' ? 'pass' : 'play';
    for (const card of view.hand) {
      const move: Json = { kind: moveKind, card };
      const idx = legalIndex(frame, move);
      const isPending = pendingKey !== null && pendingKey === JSON.stringify(move);
      const isPicked = view.phase === 'pass' && view.myPicks.includes(card);
      const btn = el('button', 'card-btn');
      btn.type = 'button';
      btn.dataset.card = card;
      if (idx >= 0) {
        btn.dataset.moveIndex = String(idx);
        btn.classList.add('is-legal');
      }
      if (isPicked) btn.classList.add('is-picked');
      if (isPending) btn.classList.add('is-pending');

      btn.setAttribute('aria-pressed', String(isPending));

      const sr = el('span', 'sr-only', cardName(card));
      const colour = isRed(card) ? 'suit-red' : 'suit-black';
      const top = el('span', `card-corner ${colour}`);
      top.setAttribute('aria-hidden', 'true');
      top.append(el('span', '', rankOf(card)), el('span', '', SUIT_SYM[suitOf(card)] ?? suitOf(card)));

      const mid = el('span', `card-pip ${colour}`, SUIT_SYM[suitOf(card)] ?? suitOf(card));
      mid.setAttribute('aria-hidden', 'true');

      const foot = el('span', 'card-foot');
      foot.setAttribute('aria-hidden', 'true');
      const tagText = isPending ? '✓ Pick' : isPicked ? 'Passed' : idx >= 0 ? (moveKind === 'pass' ? '● Pass' : '● Play') : '';
      const tag = el('span', 'card-tag', tagText);
      const pts = card === 'QS' ? '13' : suitOf(card) === 'H' ? '1' : '';
      const ptSpan = el('span', colour, pts);
      foot.append(tag, ptSpan);

      btn.append(sr, top, mid, foot);
      btn.addEventListener('click', () => propose(move));
      tray.append(btn);
    }
  }
  handSec.append(tray);
  root.append(handSec);

  app.replaceChildren(root);

  if (focusedCard) {
    const target = app.querySelector<HTMLElement>(`button[data-card="${CSS.escape(focusedCard)}"]`);
    target?.focus({ preventScroll: true });
  }
}

connectToShell((msg) => {
  state = msg;
  render();
}).then((api) => {
  proposeFn = api.propose;
});
