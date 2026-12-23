// How a game of Hex was won. Hex has no score, so a move's worth is how far it moved the odds: the share of games each player wins when
// the empty cells are filled at random, which is how the Hex bot judges a position. Random fills go on doubting a win that is already
// certain, so the story also finds the move that made it certain, and leaves out the stones that only filled in the join.
import { createRng, weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import { coord, winningChain, type HexView } from './model.ts';

const FILLS = 200;
/** How long to work before letting the page breathe. */
const SLICE_MS = 12;

type Move = { seq: number; seat: SeatId; side: 0 | 1; cell: number; swap: boolean };

/** For a board of `n`, counts how many of the same random fills side 0 wins. Every position is judged on the same fills, so two positions
 * differ only by what was played between them. */
function judge(n: number) {
  const size = n * n;
  const rng = createRng('hex-story');
  const orders = Array.from({ length: FILLS }, () => rng.shuffle(Array.from({ length: size }, (_, i) => i)));
  const full = new Int8Array(size);
  const seen = new Int32Array(size);
  const todo = new Int32Array(size);
  let mark = 0;
  const joined = () => {
    mark++;
    let top = 0;
    const visit = (i: number) => {
      if (full[i] === 0 && seen[i] !== mark) (seen[i] = mark), (todo[top++] = i);
    };
    for (let q = 0; q < n; q++) visit(q);
    while (top) {
      const i = todo[--top];
      const q = i % n;
      if (i >= size - n) return true;
      visit(i + n);
      if (i >= n) visit(i - n);
      if (q > 0) visit(i - 1), visit(i + n - 1);
      if (q < n - 1) {
        visit(i + 1);
        if (i >= n) visit(i - n + 1);
      }
    }
    return false;
  };
  return (cells: Int8Array, toMove: 0 | 1): number => {
    let wins = 0;
    for (const order of orders) {
      full.set(cells);
      let who: number = toMove;
      for (const i of order) if (full[i] < 0) (full[i] = who), (who = 1 - who);
      if (joined()) wins++;
    }
    return wins / FILLS;
  };
}

/** The six neighbours in order round a cell. Two next to each other are the cells between a stone and one a bridge away. */
const ROUND = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]] as const;

/** Whether `side` has joined its edges for certain with the other player to move: a chain of touching stones and bridges, where every gap
 * has two empty cells and no two gaps share one. Whichever cell is taken, the other closes the gap. It can miss a certain win, but
 * never claims one that could be stopped. */
export function certain(cells: Int8Array, n: number, side: 0 | 1): boolean {
  // Along the way to the far edge, and across it.
  const place = (across: number, along: number) => (side === 0 ? along * n + across : across * n + along);
  const spot = (i: number) => (side === 0 ? { across: i % n, along: Math.floor(i / n) } : { across: Math.floor(i / n), along: i % n });
  const inside = (across: number, along: number) => across >= 0 && along >= 0 && across < n && along < n;
  /** The two empty cells of a gap, or null when one is off the board or taken. */
  const gap = (pair: [number, number][]) => (pair.every(([a, b]) => inside(a, b) && cells[place(a, b)] === -1) ? pair.map(([a, b]) => place(a, b)) : null);
  type Way = { at: number; gaps: number[][] };
  const reached = new Set<number>();
  // Fewest gaps first, so the way that is checked is the one least likely to use a cell twice.
  let level: Way[] = [];
  for (let a = 0; a < n; a++) if (cells[place(a, 0)] === side) level.push({ at: place(a, 0), gaps: [] });
  let later: Way[] = [];
  for (let a = 0; a < n; a++) {
    const g = cells[place(a, 1)] === side && gap([[a, 0], [a + 1, 0]]);
    if (g) later.push({ at: place(a, 1), gaps: [g] });
  }
  const sound = (gaps: number[][]) => new Set(gaps.flat()).size === gaps.length * 2;
  while (level.length || later.length) {
    for (let k = 0; k < level.length; k++) {
      const { at, gaps } = level[k];
      if (reached.has(at)) continue;
      reached.add(at);
      const { across, along } = spot(at);
      if (along === n - 1) return sound(gaps);
      const end = along === n - 2 ? gap([[across, n - 1], [across - 1, n - 1]]) : null;
      if (end && sound([...gaps, end])) return true;
      ROUND.forEach(([a, b], i) => {
        const [c, d] = ROUND[(i + 1) % 6];
        if (inside(across + a, along + b) && cells[place(across + a, along + b)] === side) level.push({ at: place(across + a, along + b), gaps });
        if (!inside(across + a + c, along + b + d) || cells[place(across + a + c, along + b + d)] !== side) return;
        const g = gap([[across + a, along + b], [across + c, along + d]]);
        if (g) later.push({ at: place(across + a + c, along + b + d), gaps: [...gaps, g] });
      });
    }
    [level, later] = [later, []];
  }
  return false;
}

export async function story(frame: Frame): Promise<GameStory> {
  const v = frame.view as unknown as HexView;
  const { n } = v.board;
  const at = (q: unknown, r: unknown) => Number(r) * n + Number(q);
  const moves: Move[] = frame.log.flatMap((e) =>
    e.events
      .filter((ev) => ev.type === 'placed' || ev.type === 'swapped')
      .map((ev) => ({ seq: e.seq, seat: String(ev.seat), side: ev.seat === v.seats[0] ? (0 as const) : (1 as const), cell: at(ev.q, ev.r), swap: ev.type === 'swapped' })),
  );

  const odds = judge(n);
  const cells = new Int8Array(n * n).fill(-1);
  let before = odds(cells, 0);
  let since = performance.now();
  const winner = v.winner!;
  /** The winner's move that made the win certain, if they never let it slip after. */
  let sealed: number | null = null;
  const swings: (Move & { weight: number; from: number; to: number })[] = [];
  for (const m of moves) {
    if (m.swap) cells.fill(-1);
    cells[m.cell] = m.side;
    const after = odds(cells, m.side === 0 ? 1 : 0);
    const [from, to] = m.side === 0 ? [before, after] : [1 - before, 1 - after];
    swings.push({ ...m, from, to, weight: to - from });
    if (m.seat === winner) sealed = certain(cells, n, m.side) ? (sealed ?? m.seq) : null;
    before = after;
    if (performance.now() - since > SLICE_MS) {
      await new Promise((r) => setTimeout(r));
      since = performance.now();
    }
  }

  const name = (m: Move) => coord(m.cell % n, Math.floor(m.cell / n));
  const played = (m: (typeof swings)[number]) =>
    m.seq === sealed ? `played ${name(m)}${m.seq === moves.at(-1)!.seq ? ' and completed the join' : ', and the join could not be stopped'}` : m.swap ? 'swapped to take the opening stone' : `played ${name(m)}: odds ${Math.round(m.from * 100)}% to ${Math.round(m.to * 100)}%`;
  const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
  const told = swings.filter((m) => sealed === null || m.seq <= sealed).map((m) => (m.seq === sealed ? { ...m, weight: Infinity } : m));
  const best: GameStory['best'] = {};
  for (const seat of v.seats) {
    const [top] = weightiest(told.filter((m) => m.seat === seat), 1);
    if (top) best[seat] = { seq: top.seq, text: capital(played(top)) };
  }
  const stones = moves.filter((m) => m.seat === winner).length;
  return {
    how: `A chain of ${winningChain(v).length} from ${winner === v.seats[0] ? 'top to bottom' : 'left to right'}, on stone ${stones}`,
    turns: weightiest(told).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${played(m)}` })),
    best,
  };
}
