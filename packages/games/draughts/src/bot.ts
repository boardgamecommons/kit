// The draughts bots look ahead with tabletop's `search`. A bot counts men and kings, likes the middle and its back row, trades when it is
// ahead, and hunts with its kings once few men are left.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { search, type Duel } from '@boardgamecommons/tabletop';
import { after, BOARDS, crowns, mustTake, plays, xy, type Board, type Cells, type Play, type Rules, type Side } from './board.ts';

type At = { cells: Cells; side: Side };

/** Moves ahead, and the chance of playing any move at all. */
const LEVEL: Record<BotDifficulty, { depth: number; slip: number }> = { easy: { depth: 1, slip: 0.3 }, normal: { depth: 2, slip: 0.05 }, hard: { depth: 20, slip: 0 } };
/** Positions looked at for one move. The dearest move of a real game then takes about 600 ms on the hosted engine, which stops a bot at 1000. */
const BUDGET: Record<Rules, number> = { english: 2200, international: 1200 };
const MAN = 100;
const WON = 100_000;

/** What standing on each square is worth to a man of each side, and to a king. */
function values(b: Board): { man: number[][]; king: number[] } {
  const size = (b.n * b.n) / 2;
  const middle = (i: number) => {
    const [x, y] = xy(b.n, i);
    return b.n - 1 - Math.max(Math.abs(2 * x - b.n + 1), Math.abs(2 * y - b.n + 1));
  };
  const man = (side: Side) =>
    Array.from({ length: size }, (_, i) => {
      const [x, y] = xy(b.n, i);
      const gone = side === 1 ? y : b.n - 1 - y;
      // The back row keeps the other side from being crowned. A man near the far one is nearly a king.
      return gone === 0 ? 9 : gone * 2 + (gone > b.n - 4 ? (gone - b.n + 4) * 6 : 0) + (x > 1 && x < b.n - 2 ? 4 : 0);
    });
  return { man: [[], man(1), man(2)], king: Array.from({ length: size }, (_, i) => 2 * middle(i)) };
}
const VALUES: Record<Rules, ReturnType<typeof values>> = { english: values(BOARDS.english), international: values(BOARDS.international) };

export interface Asked { rules: Rules; cells: Cells; side: Side; /** Positions that would be coming back. */ before: string[] }

function duel(rules: Rules, before: Set<string>): Duel<At, Play> {
  const b = BOARDS[rules];
  const { man, king } = VALUES[rules];
  const KING = b.flying ? 330 : 140;
  return {
    moves: ({ cells, side }) => plays(b, cells, side),
    after: ({ cells, side }, play) => ({ cells: after(b, cells, play), side: side === 1 ? 2 : 1 }),
    score({ cells, side }, over) {
      if (over) return -WON;
      // Nobody may stand still with something to take, so this is not a position to stop at.
      if (mustTake(b, cells, side)) return -WON / 2;
      let [black, white, men] = [0, 0, 0];
      const kings: number[][] = [[], [], []];
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (!c) continue;
        men++;
        if (c === 1) black += MAN + man[1][i];
        else if (c === 2) white += MAN + man[2][i];
        else if (c === 3) (black += KING + king[i]), kings[1].push(i);
        else (white += KING + king[i]), kings[2].push(i);
      }
      const lead = black - white;
      // Ahead, every trade helps.
      let worth = lead + Math.round((lead * 6) / men);
      if (men < 9 && Math.abs(lead) > 60) {
        const [hunter, prey] = lead > 0 ? [1, 2] : [2, 1];
        let far = 0;
        for (const i of kings[hunter]) for (const j of kings[prey]) {
          const [[ax, ay], [bx, by]] = [xy(b.n, i), xy(b.n, j)];
          far += Math.max(Math.abs(ax - bx), Math.abs(ay - by));
        }
        worth += lead > 0 ? -3 * far : 3 * far;
      }
      return side === 1 ? worth : -worth;
    },
    promise: ({ cells }, play) => play.takes.length * 10 + (crowns(b, cells, play) ? 8 : 0),
    loud: (_, play) => play.takes.length > 0,
    drawn: before.size ? ({ cells, side }) => before.has(`${cells.join('')}${side}`) : undefined,
  };
}

export function choosePlay({ rules, cells, side, before }: Asked, rng: Rng, difficulty: BotDifficulty): Play {
  return search(duel(rules, new Set(before)), { cells, side }, { ...LEVEL[difficulty], budget: BUDGET[rules], rng })!;
}
