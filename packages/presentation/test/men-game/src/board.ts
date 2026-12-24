// Where the men stand, how each one moves, and what a move takes. The table uses it too.
export type Kind = 'king' | 'queen' | 'rook' | 'knight' | 'pawn' | 'man';
export type Man = { id: string; shade: 'white' | 'black'; kind: Kind };
/** Men by square, a1 to h8. */
export type Board = { [square: string]: Man };
export type Move = { path: string[]; to?: 'queen' | 'knight' };

const by = (square: string, dx: number, dy: number): string | null => {
  const [x, y] = [square.charCodeAt(0) - 97 + dx, Number(square[1]) - 1 + dy];
  return x < 0 || y < 0 || x > 7 || y > 7 ? null : `${String.fromCharCode(97 + x)}${y + 1}`;
};
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const SLANT = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const LEAPS = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];

function jumps(board: Board, path: string[], shade: string, gone: string[]): string[][] {
  const at = path[path.length - 1];
  const on = SLANT.flatMap(([dx, dy]) => {
    const [over, to] = [by(at, dx, dy), by(at, dx * 2, dy * 2)];
    if (!over || !to || !board[over] || board[over].shade === shade || gone.includes(over) || (board[to] && to !== path[0])) return [];
    return jumps(board, [...path, to], shade, [...gone, over]);
  });
  return on.length ? on : path.length > 1 ? [path] : [];
}

export function movesOf(board: Board, shade: Man['shade']): Move[] {
  const out: Move[] = [];
  const up = shade === 'white' ? 1 : -1;
  for (const [from, man] of Object.entries(board)) {
    if (man.shade !== shade) continue;
    const go = (to: string | null) => to && board[to]?.shade !== shade && out.push({ path: [from, to] });
    if (man.kind === 'king') for (const [dx, dy] of [...STRAIGHT, ...SLANT]) go(by(from, dx, dy));
    else if (man.kind === 'knight') for (const [dx, dy] of LEAPS) go(by(from, dx, dy));
    else if (man.kind === 'rook' || man.kind === 'queen')
      for (const [dx, dy] of man.kind === 'rook' ? STRAIGHT : [...STRAIGHT, ...SLANT])
        for (let to = by(from, dx, dy); to; to = by(to, dx, dy)) {
          go(to);
          if (board[to]) break;
        }
    else if (man.kind === 'man') {
      for (const path of jumps(board, [from], shade, [])) out.push({ path });
      for (const dx of [-1, 1]) {
        const to = by(from, dx, up);
        if (to && !board[to]) out.push({ path: [from, to] });
      }
    } else
      for (const dx of [-1, 0, 1]) {
        const to = by(from, dx, up);
        if (!to || (dx ? board[to]?.shade !== (up > 0 ? 'black' : 'white') : board[to])) continue;
        if (to[1] === (up > 0 ? '8' : '1')) out.push({ path: [from, to], to: 'queen' }, { path: [from, to], to: 'knight' });
        else out.push({ path: [from, to] });
      }
  }
  return out;
}

/** The squares whose men a move takes. */
export function takes(board: Board, { path }: Move): string[] {
  if (board[path[0]].kind !== 'man') return board[path[1]] ? [path[1]] : [];
  return path.slice(1).flatMap((to, i) => (Math.abs(to.charCodeAt(0) - path[i].charCodeAt(0)) === 2 ? [by(path[i], (to.charCodeAt(0) - path[i].charCodeAt(0)) / 2, (Number(to[1]) - Number(path[i][1])) / 2)!] : []));
}

export function after(board: Board, move: Move): Board {
  const next = { ...board };
  for (const square of [...takes(board, move), move.path[0]]) delete next[square];
  const man = board[move.path[0]];
  next[move.path[move.path.length - 1]] = move.to ? { ...man, kind: move.to } : man;
  return next;
}
