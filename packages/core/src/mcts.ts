// A small generic UCT Monte Carlo tree search over any Game. Pure and deterministic for a given Rng.
import type { Game, Json, Rng, SeatId } from './types.ts';

export interface MctsOptions<S extends Json> {
  iterations: number;
  /** UCT exploration weight; defaults to √2. */
  exploration?: number;
  /** A cheap playout from `state` to the winning seats. Default: random legal moves until `outcome`. */
  rollout?: (state: S, rng: Rng) => SeatId[];
}

type Node<S extends Json, M extends Json> = {
  state: S;
  /** The seat that moves from this state: shortcut, the first active seat with a legal move, so simultaneous turns are not modelled. */
  toMove: SeatId | undefined;
  /** The seat whose move led here; the node's wins are counted for it. */
  mover: SeatId;
  move: M | null;
  parent: Node<S, M> | null;
  children: Node<S, M>[];
  legalMoves: M[] | null;
  untried: M[] | null;
  visits: number;
  wins: number;
};

/** A legal move for `seat` in `state`, chosen by `iterations` playouts. Throws if `seat` has no legal move. */
export function mcts<S extends Json, M extends Json>(game: Game<S, M, any>, state: S, seat: SeatId, rng: Rng, opts: MctsOptions<S>): M {
  const rootMoves = game.getLegalMoves(state, seat);
  if (rootMoves.length === 0) throw new Error(`${game.id}: seat ${seat} has no legal move`);
  if (rootMoves.length === 1) return rootMoves[0];
  const c = opts.exploration ?? Math.SQRT2;

  const nextTurn = (s: S): { seat: SeatId; moves: M[] } | undefined => {
    for (const x of game.activeSeats(s)) {
      const moves = game.getLegalMoves(s, x);
      if (moves.length > 0) return { seat: x, moves };
    }
    return undefined;
  };

  const playout =
    opts.rollout ??
    ((s: S) => {
      for (let i = 0; i < 100_000; i++) {
        const out = game.outcome(s);
        if (out) return out.winners;
        const turn = nextTurn(s);
        if (!turn) return [];
        const res = game.applyMove(s, turn.seat, turn.moves[rng.int(turn.moves.length)], rng);
        if (!res.ok) return [];
        s = res.state;
      }
      return [];
    });

  const make = (s: S, mover: SeatId, move: M | null, parent: Node<S, M> | null, turn = nextTurn(s)): Node<S, M> => ({
    state: s,
    toMove: turn?.seat,
    mover,
    move,
    parent,
    children: [],
    legalMoves: turn?.moves ?? null,
    untried: null,
    visits: 0,
    wins: 0,
  });
  const open = (n: Node<S, M>): M[] => {
    if (n.untried !== null) return n.untried;
    const moves = n.legalMoves;
    n.legalMoves = null;
    return (n.untried = game.outcome(n.state) || n.toMove === undefined || !moves ? [] : rng.shuffle(moves));
  };
  const uct = (n: Node<S, M>) => n.wins / n.visits + c * Math.sqrt(Math.log(n.parent!.visits) / n.visits);

  const root = make(state, seat, null, null, { seat, moves: rootMoves }); // in a simultaneous phase `seat` need not be the first active seat
  root.legalMoves = null;
  root.untried = rng.shuffle(rootMoves);
  for (let i = 0; i < opts.iterations; i++) {
    let node = root;
    while (open(node).length === 0 && node.children.length) node = node.children.reduce((a, b) => (uct(b) > uct(a) ? b : a));
    const untried = open(node);
    if (untried.length) {
      const move = untried.pop()!;
      const res = game.applyMove(node.state, node.toMove!, move, rng);
      if (res.ok) {
        const child = make(res.state, node.toMove!, move, node);
        node.children.push(child);
        node = child;
      }
    }
    const winners = game.outcome(node.state)?.winners ?? playout(node.state, rng);
    for (let n: Node<S, M> | null = node; n; n = n.parent) {
      n.visits++;
      if (winners.includes(n.mover)) n.wins++;
    }
  }
  if (!root.children.length) return rootMoves[0];
  return root.children.reduce((a, b) => (b.visits > a.visits ? b : a)).move as M;
}
