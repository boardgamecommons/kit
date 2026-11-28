import { connectToShell, legalIndex, SEAT_SHAPES, useTokens } from '@boardgamecommons/core';
import type { Frame, Json, ToGame } from '@boardgamecommons/core';

useTokens();

type TileKind = 'herb' | 'bloom' | 'vine' | 'pond';

interface TerracesView {
  board: { w: number; h: number; cells: (TileKind | null)[] };
  scores: Record<string, number>;
  turn: string | null;
  phase: 'place' | 'draw';
  bag: number;
  handSizes: Record<string, number>;
  hand: { tile: string; kind: TileKind }[];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const KINDS: readonly TileKind[] = ['herb', 'bloom', 'vine', 'pond'];
const KIND_LABEL: Record<TileKind, string> = {
  herb: 'Herb',
  bloom: 'Bloom',
  vine: 'Vine',
  pond: 'Pond',
};

const app = document.getElementById('app')!;
let state: ToGame | null = null;
let selectedTile: string | null = null;
let proposeFn: ((move: Json) => void) | null = null;

function propose(move: Json): void {
  proposeFn?.(move);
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

function makeKindIcon(kind: TileKind, size = 20): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('class', 'cell-icon');
  svg.setAttribute('aria-hidden', 'true');

  const path = (d: string, fill = 'currentColor', stroke = 'none', sw = '0') => {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', fill);
    if (stroke !== 'none') {
      p.setAttribute('stroke', stroke);
      p.setAttribute('stroke-width', sw);
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    }
    return p;
  };

  if (kind === 'herb') {
    // Two leaves on a stem
    svg.append(
      path('M12 20V11', 'none', 'currentColor', '2.4'),
      path('M12 13C7 13 4 9.5 4 5c4.5 0 8 3 8 8Z'),
      path('M12 11c0-4.5 3.5-7 8-7 0 4.5-3 7-8 7Z'),
    );
  } else if (kind === 'bloom') {
    // 4-petal flower
    svg.append(
      path('M12 3a3.5 3.5 0 0 1 2.2 6.2A3.5 3.5 0 1 1 14.2 14.8 3.5 3.5 0 1 1 9.8 14.8 3.5 3.5 0 1 1 9.8 9.2 3.5 3.5 0 0 1 12 3Z'),
      path('M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z', 'none', 'currentColor', '1.8'),
    );
  } else if (kind === 'vine') {
    // Trellis diamond with inner cross
    svg.append(
      path('M12 3L21 12L12 21L3 12Z', 'none', 'currentColor', '2.5'),
      path('M12 7L17 12L12 17L7 12Z'),
    );
  } else {
    // Pond water droplet + ripple
    svg.append(
      path('M12 3.5C12 3.5 6.5 10 6.5 14a5.5 5.5 0 0 0 11 0c0-4-5.5-10.5-5.5-10.5Z'),
    );
  }
  return svg;
}

function previewBedPoints(board: TerracesView['board'], x: number, y: number, kind: TileKind): number {
  const { w, h, cells } = board;
  const seen = new Set<number>([y * w + x]);
  const stack: [number, number][] = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const idx = ny * w + nx;
      if (seen.has(idx) || cells[idx] !== kind) continue;
      seen.add(idx);
      stack.push([nx, ny]);
    }
  }
  return seen.size;
}

function seatLabel(frame: Frame, seat: string): string {
  const parts = [seat];
  if (frame.seat === seat) parts.push('(You)');
  else if (frame.bots.includes(seat)) parts.push('(Bot)');
  return parts.join(' ');
}

function syncSelectedTile(view: TerracesView, pending: Json | null): void {
  if (
    pending &&
    typeof pending === 'object' &&
    !Array.isArray(pending) &&
    (pending as { kind?: unknown }).kind === 'place' &&
    typeof (pending as { tile?: unknown }).tile === 'string'
  ) {
    const t = (pending as { tile: string }).tile;
    if (view.hand.some((h) => h.tile === t)) {
      selectedTile = t;
      return;
    }
  }
  if (!selectedTile || !view.hand.some((h) => h.tile === selectedTile)) {
    selectedTile = view.hand[0]?.tile ?? null;
  }
}

function render(): void {
  if (!state) return;
  const { frame, pending } = state;
  const view = frame.view as unknown as TerracesView;
  if (!selectedTile || !view.hand.some((h) => h.tile === selectedTile)) {
    selectedTile = view.hand[0]?.tile ?? null;
  }

  const pendingKey = pending !== null ? JSON.stringify(pending) : null;
  const myTurn = frame.seat !== null && frame.activeSeats.includes(frame.seat);
  const chosenEntry = view.hand.find((h) => h.tile === selectedTile) ?? null;

  const activeEl = document.activeElement;
  const focusedCell = activeEl instanceof HTMLElement ? activeEl.dataset.cell : undefined;
  const focusedTile = activeEl instanceof HTMLElement ? activeEl.dataset.tile : undefined;
  const focusedDraw = activeEl instanceof HTMLElement && activeEl.dataset.action === 'draw';

  const root = document.createDocumentFragment();

  // 1. Status bar
  const status = el('header', 'status-bar');
  const meta = el('div', 'status-meta');
  meta.append(el('span', 'pill', `Bag: ${view.bag} tile${view.bag === 1 ? '' : 's'}`));
  meta.append(el('span', 'pill', frame.outcome ? 'Finished' : view.phase === 'place' ? 'Phase: Place' : 'Phase: Draw'));
  if (myTurn) meta.append(el('span', 'pill pill-turn', '● Your turn'));

  let prompt = 'Spectating';
  if (frame.outcome) {
    const winners = frame.outcome.winners.map((w) => seatLabel(frame, w)).join(' & ');
    prompt = `Game over — ${winners} won!`;
  } else if (myTurn) {
    prompt =
      view.phase === 'place'
        ? chosenEntry
          ? `Place ${KIND_LABEL[chosenEntry.kind]} on a highlighted square`
          : 'Choose a tile and place it on the board'
        : view.bag > 0
          ? 'Draw a tile from the bag to end your turn'
          : 'Bag is empty — tap End turn to finish your turn';
  } else if (view.turn) {
    prompt = `Waiting for ${seatLabel(frame, view.turn)}…`;
  }
  status.append(meta, el('h1', 'status-prompt', prompt));
  root.append(status);

  // 2. Scores strip
  const scoresGrid = el('section', 'scores-grid');
  scoresGrid.setAttribute('aria-label', 'Scores');
  frame.seats.forEach((seat, idx) => {
    const isActive = !frame.outcome && view.turn === seat;
    const card = el('div', `score-card${isActive ? ' is-active' : ''}`);
    card.dataset.seatIdx = String(idx);

    const head = el('div', 'score-head');
    const name = el('span', 'score-name');
    const shape = el('span', `seat-shape-${idx}`, SEAT_SHAPES[idx % SEAT_SHAPES.length]);
    shape.setAttribute('aria-hidden', 'true');
    name.append(shape, document.createTextNode(seatLabel(frame, seat)));
    head.append(name, el('span', '', `${view.scores[seat] ?? 0} pts`));

    const handCount = view.handSizes[seat] ?? 0;
    card.append(head, el('div', 'score-sub', `${handCount} tile${handCount === 1 ? '' : 's'} in hand`));
    scoresGrid.append(card);
  });
  root.append(scoresGrid);

  // 3. Main play layout: 6x6 board + controls
  const layout = el('div', 'play-layout');

  // 3a. 6x6 Board
  const boardWrap = el('section', 'board-wrap');
  boardWrap.setAttribute('aria-label', 'Garden terrace 6 by 6 board');
  const grid = el('div', 'board-grid');

  const pendingPlace =
    pending && typeof pending === 'object' && !Array.isArray(pending) && (pending as { kind?: unknown }).kind === 'place'
      ? (pending as { tile: string; x: number; y: number })
      : null;

  for (let y = 0; y < view.board.h; y++) {
    for (let x = 0; x < view.board.w; x++) {
      const existing = view.board.cells[y * view.board.w + x];
      const move: Json = { kind: 'place', tile: selectedTile ?? '', x, y };
      const idx = selectedTile ? legalIndex(frame, move) : -1;
      const isPending = pendingPlace !== null && pendingPlace.x === x && pendingPlace.y === y;

      const btn = el('button', 'cell');
      btn.type = 'button';
      btn.dataset.cell = `${x},${y}`;
      if (idx >= 0) {
        btn.dataset.moveIndex = String(idx);
        btn.classList.add('is-legal');
      }
      if (isPending) btn.classList.add('is-pending');
      btn.setAttribute('aria-pressed', String(isPending));

      if (existing) {
        btn.classList.add(`cell-kind-${existing}`);
        btn.setAttribute('aria-label', `Row ${y + 1}, Column ${x + 1}, ${KIND_LABEL[existing]}`);
        btn.append(makeKindIcon(existing, 20), el('span', 'cell-label', KIND_LABEL[existing]));
      } else if (isPending && chosenEntry) {
        const pts = previewBedPoints(view.board, x, y, chosenEntry.kind);
        btn.setAttribute('aria-label', `Row ${y + 1}, Column ${x + 1}, selected for ${KIND_LABEL[chosenEntry.kind]}, scores ${pts}`);
        btn.append(makeKindIcon(chosenEntry.kind, 18), el('span', 'cell-pts', `✓ +${pts}`));
      } else if (idx >= 0 && chosenEntry) {
        const pts = previewBedPoints(view.board, x, y, chosenEntry.kind);
        btn.setAttribute(
          'aria-label',
          `Row ${y + 1}, Column ${x + 1}, empty, place ${KIND_LABEL[chosenEntry.kind]} for ${pts} point${pts === 1 ? '' : 's'}`,
        );
        btn.append(el('span', 'cell-pts', `+${pts}`));
      } else {
        btn.setAttribute('aria-label', `Row ${y + 1}, Column ${x + 1}, empty`);
      }

      btn.addEventListener('click', () => propose(move));
      grid.append(btn);
    }
  }
  boardWrap.append(grid);
  layout.append(boardWrap);

  // 3b. Controls column
  const controls = el('div', 'controls');

  // Hand tiles panel
  const handPanel = el('section', 'panel');
  handPanel.setAttribute('aria-label', 'Your tiles');
  const hTitle = el('h2', 'panel-title');
  hTitle.append(el('span', '', 'Your tiles'), el('span', 'panel-hint', `${view.hand.length} held`));
  handPanel.append(hTitle);

  if (!frame.seat) {
    handPanel.append(el('p', 'panel-hint', 'Spectating — player tiles are hidden.'));
  } else if (view.hand.length === 0) {
    handPanel.append(el('p', 'panel-hint', 'No tiles left in hand.'));
  } else {
    handPanel.append(el('p', 'panel-hint', 'Pick a tile, then tap a highlighted square to place it.'));
    const row = el('div', 'tiles-row');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Choose a tile to place');
    for (const entry of view.hand) {
      const isSelected = entry.tile === selectedTile;
      const btn = el('button', `tile-btn${isSelected ? ' is-selected' : ''}`);
      btn.type = 'button';
      btn.dataset.tile = entry.tile;
      btn.setAttribute('aria-pressed', String(isSelected));

      const swatch = el('span', `tile-swatch swatch-${entry.kind}`);
      swatch.append(makeKindIcon(entry.kind, 22));
      const info = el('span', 'tile-info');
      info.append(
        el('span', 'tile-name', KIND_LABEL[entry.kind]),
        el('span', 'tile-state', isSelected ? 'Selected' : 'Tap to choose'),
      );
      btn.append(swatch, info);
      btn.addEventListener('click', () => {
        selectedTile = entry.tile;
        render();
      });
      row.append(btn);
    }
    handPanel.append(row);
  }
  controls.append(handPanel);

  // Draw panel
  const drawPanel = el('section', 'panel');
  drawPanel.setAttribute('aria-label', 'Tile bag');
  const drawMove: Json = { kind: 'draw' };
  const drawIdx = legalIndex(frame, drawMove);
  const isDrawPending = pendingKey !== null && pendingKey === JSON.stringify(drawMove);

  const dTitle = el('h2', 'panel-title');
  dTitle.append(el('span', '', 'Tile bag'), el('span', 'panel-hint', `${view.bag} remaining`));
  drawPanel.append(dTitle);

  const drawBtn = el(
    'button',
    `draw-btn${drawIdx >= 0 ? ' is-legal' : ''}${isDrawPending ? ' is-pending' : ''}`,
    isDrawPending
      ? view.bag > 0
        ? '✓ Draw tile (selected)'
        : '✓ End turn (selected)'
      : view.bag > 0
        ? `Draw tile (${view.bag} in bag)`
        : 'End turn (bag empty)',
  );
  drawBtn.type = 'button';
  drawBtn.dataset.action = 'draw';
  if (drawIdx >= 0) drawBtn.dataset.moveIndex = String(drawIdx);
  drawBtn.setAttribute('aria-pressed', String(isDrawPending));
  drawBtn.addEventListener('click', () => propose(drawMove));
  drawPanel.append(drawBtn);
  controls.append(drawPanel);

  // Legend panel
  const legendPanel = el('section', 'panel');
  legendPanel.setAttribute('aria-label', 'Tile kinds legend');
  legendPanel.append(el('h2', 'panel-title', 'Garden kinds'));
  const legend = el('div', 'legend');
  for (const kind of KINDS) {
    const item = el('span', 'legend-item');
    const chip = el('span', `legend-chip swatch-${kind}`);
    chip.append(makeKindIcon(kind, 14));
    item.append(chip, document.createTextNode(KIND_LABEL[kind]));
    legend.append(item);
  }
  legendPanel.append(legend);
  controls.append(legendPanel);

  layout.append(controls);
  root.append(layout);

  app.replaceChildren(root);

  if (focusedDraw) {
    app.querySelector<HTMLElement>('button[data-action="draw"]')?.focus({ preventScroll: true });
  } else if (focusedTile) {
    app.querySelector<HTMLElement>(`button[data-tile="${CSS.escape(focusedTile)}"]`)?.focus({ preventScroll: true });
  } else if (focusedCell) {
    app.querySelector<HTMLElement>(`button[data-cell="${CSS.escape(focusedCell)}"]`)?.focus({ preventScroll: true });
  }
}

connectToShell((msg) => {
  state = msg;
  syncSelectedTile(msg.frame.view as unknown as TerracesView, msg.pending);
  render();
}).then((api) => {
  proposeFn = api.propose;
});
