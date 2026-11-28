import { connectToShell, legalIndex, SEAT_SHAPES, useTokens } from '@boardgamecommons/core';
import type { Frame, Json, ToGame } from '@boardgamecommons/core';

useTokens();

interface HexState {
  board: { n: number; cells: (string | null)[] };
  seats: string[];
  toMove: string;
  ply: number;
  swapped: boolean;
  winner: string | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const R = 27;
const R_DRAW = 26;
const W = Math.sqrt(3) * R;
const ORIGIN_X = 74;
const ORIGIN_Y = 60;
const VB_W = 852;
const VB_H = 532;
const COLS = 'ABCDEFGHIJK';

const app = document.getElementById('app')!;
let state: ToGame | null = null;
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

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function center(q: number, r: number): [number, number] {
  return [ORIGIN_X + (q + r * 0.5) * W, ORIGIN_Y + r * 1.5 * R];
}

function hexPoints(cx: number, cy: number, radius: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = ((60 * i - 90) * Math.PI) / 180;
    pts.push(`${(cx + radius * Math.cos(a)).toFixed(2)},${(cy + radius * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function seatLabel(frame: Frame, seat: string): string {
  const parts = [seat];
  if (frame.seat === seat) parts.push('(You)');
  else if (frame.bots.includes(seat)) parts.push('(Bot)');
  return parts.join(' ');
}

function cellCoord(q: number, r: number): string {
  return `${COLS[q] ?? q}${r + 1}`;
}

function addStone(g: SVGGElement, cx: number, cy: number, seatIdx: number, preview = false): void {
  if (seatIdx === 0) {
    if (!preview) g.append(svgEl('circle', { cx, cy, r: 15, class: 'stone-0' }));
    g.append(svgEl('circle', { cx, cy, r: 8, class: 'stone-mark' }));
    g.append(svgEl('circle', { cx, cy, r: 2.5, class: 'stone-mark-fill' }));
  } else {
    if (!preview) g.append(svgEl('rect', { x: cx - 14, y: cy - 14, width: 28, height: 28, rx: 4, class: 'stone-1' }));
    g.append(svgEl('rect', { x: cx - 7, y: cy - 7, width: 14, height: 14, rx: 1.5, class: 'stone-mark' }));
  }
}

function render(): void {
  if (!state) return;
  const { frame, pending } = state;
  const view = frame.view as unknown as HexState;
  const n = view.board.n;
  const [s0, s1] = view.seats;
  const pendingKey = pending !== null ? JSON.stringify(pending) : null;
  const myTurn = frame.seat !== null && frame.activeSeats.includes(frame.seat);
  const mySeatIdx = frame.seat === s1 ? 1 : 0;

  const activeEl = document.activeElement;
  const focusedCell = activeEl instanceof Element ? activeEl.getAttribute('data-cell') : null;
  const focusedSwap = activeEl instanceof HTMLElement && activeEl.classList.contains('swap-btn');

  const root = document.createDocumentFragment();

  // 1. Status bar
  const status = el('header', 'status-bar');
  const meta = el('div', 'status-meta');
  meta.append(el('span', 'pill', `Move ${view.ply + 1}`));
  if (view.swapped) meta.append(el('span', 'pill', 'Sides swapped'));
  if (myTurn) meta.append(el('span', 'pill pill-turn', '● Your turn'));

  let prompt = 'Spectating';
  if (view.winner) {
    prompt = `Game over — ${seatLabel(frame, view.winner)} connected!`;
  } else if (myTurn) {
    prompt = 'Your turn — choose an empty hex';
  } else {
    prompt = `Waiting for ${seatLabel(frame, view.toMove)}…`;
  }
  status.append(meta, el('h1', 'status-prompt', prompt));
  root.append(status);

  // 2. Players strip (colour + shape + edge goal)
  const players = el('section', 'players');
  players.setAttribute('aria-label', 'Players and edge goals');
  [
    { seat: s0, idx: 0, goal: 'Connects Top ↔ Bottom' },
    { seat: s1, idx: 1, goal: 'Connects Left ↔ Right' },
  ].forEach(({ seat, idx, goal }) => {
    const isActive = !view.winner && view.toMove === seat;
    const card = el('div', `player-card seat-${idx}${isActive ? ' is-active' : ''}`);
    const name = el('div', 'player-name');
    const shape = el('span', `shape-${idx}`, SEAT_SHAPES[idx]);
    shape.setAttribute('aria-hidden', 'true');
    name.append(shape, document.createTextNode(seatLabel(frame, seat)));
    card.append(name, el('div', 'player-goal', goal));
    players.append(card);
  });
  root.append(players);

  // 3. Swap rule bar (shown when swap is legal)
  const swapMove: Json = { kind: 'swap' };
  const swapIdx = legalIndex(frame, swapMove);
  if (swapIdx >= 0) {
    const swapBar = el('section', 'swap-bar');
    swapBar.setAttribute('aria-label', 'Swap rule');
    swapBar.append(el('p', 'swap-note', 'Pie rule: take the opening stone mirrored across the diagonal instead of placing.'));
    const isSwapPending = pendingKey === JSON.stringify(swapMove);
    const btn = el('button', `swap-btn${isSwapPending ? ' is-pending' : ''}`, isSwapPending ? '✓ Swap sides (selected)' : 'Swap sides');
    btn.type = 'button';
    btn.dataset.moveIndex = String(swapIdx);
    btn.setAttribute('aria-pressed', String(isSwapPending));
    btn.addEventListener('click', () => propose(swapMove));
    swapBar.append(btn);
    root.append(swapBar);
  }

  // 4. 11x11 SVG rhombus board
  const panel = el('section', 'board-panel');
  panel.setAttribute('aria-label', 'Hex board');
  panel.append(el('p', 'scroll-hint', 'Swipe sideways to pan the 11×11 board'));

  const scroller = el('div', 'board-scroll');
  scroller.setAttribute('data-scroll-x', '');

  const svg = svgEl('svg', {
    class: 'hex-svg',
    viewBox: `0 0 ${VB_W} ${VB_H}`,
    role: 'group',
    'aria-label': 'Hex 11 by 11 board',
  });

  // Edge rails (colour + shape markers)
  const [tlX, tlY] = center(0, 0);
  const [trX, trY] = center(n - 1, 0);
  const [blX, blY] = center(0, n - 1);
  const [brX, brY] = center(n - 1, n - 1);

  // Top edge (s0: circle)
  svg.append(svgEl('line', { x1: tlX - 18, y1: tlY - R - 11, x2: trX + 18, y2: trY - R - 11, class: 'edge-0' }));
  // Bottom edge (s0: circle)
  svg.append(svgEl('line', { x1: blX - 18, y1: blY + R + 11, x2: brX + 18, y2: brY + R + 11, class: 'edge-0' }));
  // Left edge (s1: square)
  svg.append(svgEl('line', { x1: tlX - W * 0.5 - 14, y1: tlY - 12, x2: blX - W * 0.5 - 14, y2: blY + 12, class: 'edge-1' }));
  // Right edge (s1: square)
  svg.append(svgEl('line', { x1: trX + W * 0.5 + 14, y1: trY - 12, x2: brX + W * 0.5 + 14, y2: brY + 12, class: 'edge-1' }));

  // Shape markers along edges + coordinate labels
  for (let q = 0; q < n; q++) {
    const [tx, ty] = center(q, 0);
    const [bx, by] = center(q, n - 1);
    svg.append(svgEl('circle', { cx: tx, cy: ty - R - 11, r: 4.5, class: 'edge-pip-0', 'aria-hidden': 'true' }));
    svg.append(svgEl('circle', { cx: bx, cy: by + R + 11, r: 4.5, class: 'edge-pip-0', 'aria-hidden': 'true' }));
    const colLbl = svgEl('text', { x: tx, y: ty - R - 24, class: 'coord-label', 'aria-hidden': 'true' });
    colLbl.textContent = COLS[q] ?? String(q);
    svg.append(colLbl);
  }
  for (let r = 0; r < n; r++) {
    const [lx, ly] = center(0, r);
    const [rx, ry] = center(n - 1, r);
    svg.append(svgEl('rect', { x: lx - W * 0.5 - 18, y: ly - 4, width: 8, height: 8, class: 'edge-pip-1', 'aria-hidden': 'true' }));
    svg.append(svgEl('rect', { x: rx + W * 0.5 + 10, y: ry - 4, width: 8, height: 8, class: 'edge-pip-1', 'aria-hidden': 'true' }));
    const rowLbl = svgEl('text', { x: lx - W * 0.5 - 35, y: ly, class: 'coord-label', 'aria-hidden': 'true' });
    rowLbl.textContent = String(r + 1);
    svg.append(rowLbl);
  }

  // Edge legends inside SVG
  const botLbl = svgEl('text', { x: (blX + brX) / 2, y: blY + R + 27, class: 'edge-text-0', 'aria-hidden': 'true' });
  botLbl.textContent = `${SEAT_SHAPES[0]} ${s0} Top ↔ Bottom`;
  svg.append(botLbl);

  const rightLbl = svgEl('text', { x: trX + W * 0.5 + 44, y: trY + 4, class: 'edge-text-1', 'aria-hidden': 'true' });
  rightLbl.textContent = `${SEAT_SHAPES[1]} ${s1}`;
  svg.append(rightLbl);

  // Hex cells
  for (let r = 0; r < n; r++) {
    for (let q = 0; q < n; q++) {
      const owner = view.board.cells[r * n + q];
      const move: Json = { kind: 'place', q, r };
      const idx = legalIndex(frame, move);
      const isPending = pendingKey !== null && pendingKey === JSON.stringify(move);
      const [cx, cy] = center(q, r);

      const classes = ['hex-cell'];
      if (idx >= 0) classes.push('is-legal');
      if (isPending) classes.push('is-pending');

      const coord = cellCoord(q, r);
      const ownerDesc = owner ? `occupied by ${owner}` : isPending ? 'selected' : idx >= 0 ? 'empty, legal move' : 'empty';
      const g = svgEl('g', {
        class: classes.join(' '),
        role: 'button',
        tabindex: '0',
        'data-cell': `${q},${r}`,
        'aria-label': `Hex ${coord}, ${ownerDesc}`,
        'aria-pressed': String(isPending),
      });
      if (idx >= 0) g.setAttribute('data-move-index', String(idx));

      g.append(svgEl('polygon', { class: 'hex-poly', points: hexPoints(cx, cy, R_DRAW) }));

      if (owner === s0) {
        addStone(g, cx, cy, 0);
      } else if (owner === s1) {
        addStone(g, cx, cy, 1);
      } else if (isPending) {
        addStone(g, cx, cy, mySeatIdx, true);
      } else if (idx >= 0) {
        g.append(svgEl('circle', { cx, cy, r: 3.5, class: 'legal-dot' }));
      }

      g.addEventListener('click', () => propose(move));
      g.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          propose(move);
        }
      });
      svg.append(g);
    }
  }

  scroller.append(svg);
  panel.append(scroller);
  root.append(panel);

  app.replaceChildren(root);

  if (focusedSwap) {
    app.querySelector<HTMLElement>('.swap-btn')?.focus({ preventScroll: true });
  } else if (focusedCell) {
    const target = app.querySelector<SVGElement>(`[data-cell="${CSS.escape(focusedCell)}"]`);
    target?.focus({ preventScroll: true });
  }
}

connectToShell((msg) => {
  state = msg;
  render();
}).then((api) => {
  proposeFn = api.propose;
});
