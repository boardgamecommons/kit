// sim, bots and fuzz: headless matches through the same kernel the rooms run.
import { act, admit, botMove, createRng, hostOf, mcts, sha256Hex, startMatch, stateHash } from '@boardgamecommons/core';
import type { Game, GameHost, Json, MatchRecord, Outcome, SeatId } from '@boardgamecommons/core';

const MOVE_CAP = 20_000;
const MCTS_ITERATIONS = 50;

export function seatsFor(game: Game, wanted?: number): SeatId[] {
  const n = wanted ?? game.maxSeats;
  if (!Number.isInteger(n) || n < game.minSeats || n > game.maxSeats) throw new Error(`${game.name} is played by ${game.minSeats} to ${game.maxSeats} seats, not ${wanted}.`);
  return Array.from({ length: n }, (_, i) => `s${i}`);
}

type Pick = (rec: MatchRecord, seat: SeatId, moves: Json[]) => Json | Promise<Json>;
type Played = { rec: MatchRecord; outcome: Outcome | null; problem?: string };

/** Moves for every seat until the game ends. A game that is not over but cannot move, or that passes the cap, is a deadlock. */
async function playMatch(game: Game, host: GameHost, seats: SeatId[], seed: string, pick: Pick): Promise<Played> {
  let rec = await startMatch(host, { version: `${game.id}@0.0.0+cli`, seats, bots: [], seed });
  for (let i = 0; i < MOVE_CAP; i++) {
    const { activeSeats, outcome } = await host.status(rec.state);
    if (outcome) return { rec, outcome };
    const seat = activeSeats.find((s) => game.getLegalMoves(rec.state as any, s).length > 0);
    if (!seat) return { rec, outcome: null, problem: `no seat has a legal move at move ${rec.seq}` };
    const res = await act(host, rec, seat, { kind: 'move', move: await pick(rec, seat, game.getLegalMoves(rec.state as any, seat)) });
    if (!res.ok) return { rec, outcome: null, problem: `${seat} was refused at move ${rec.seq + 1}: ${res.error}` };
    rec = res.rec;
  }
  return { rec, outcome: null, problem: `still going after ${MOVE_CAP} moves` };
}

export async function sim(game: Game, seed: string, seatCount?: number) {
  const host = hostOf(game);
  const played = await playMatch(game, host, seatsFor(game, seatCount), seed, (rec, seat) => botMove(host, rec, seat));
  if (!played.outcome) throw new Error(`The match did not finish: ${played.problem}.`);
  return { outcome: played.outcome, hash: stateHash(played.rec.state), moves: played.rec.log.length };
}

export async function bots(game: Game, matches: number, bot: 'random' | 'mcts' | undefined, seatCount?: number) {
  const host = hostOf(game);
  const seats = seatsFor(game, seatCount);
  const started = Date.now();
  let completed = 0;
  const problems: string[] = [];
  for (let m = 0; m < matches; m++) {
    const seed = sha256Hex(`bots:${m}`);
    const pick: Pick = (rec, seat, moves) => {
      const rng = createRng(`${seed}:pick:${rec.seq}`);
      if (bot === 'random') return moves[rng.int(moves.length)];
      if (bot === 'mcts') return mcts(game, rec.state as any, seat, rng, { iterations: MCTS_ITERATIONS });
      return botMove(host, rec, seat);
    };
    const played = await playMatch(game, host, seats, seed, pick).catch((e: Error) => ({ outcome: null, problem: e.message }));
    if (played.outcome) completed++;
    else problems.push(`match ${m}: ${played.problem}`);
  }
  return { result: { matches, completed, deadlocks: matches - completed, ms: Date.now() - started }, problems };
}

/** The runtime's admission checks (R-7, ADR 0004), run locally over whole games: `seeds` matches to the end. */
export async function fuzz(game: Game, seeds: number, seatCount?: number) {
  const { problems } = await admit(hostOf(game), seatsFor(game, seatCount), { matches: seeds, moves: MOVE_CAP });
  const stuck = problems.find((p) => p.kind === 'stuck');
  if (stuck) throw new Error(`The game is stuck: ${stuck.message}.`);
  const leaks = problems.filter((p) => p.kind === 'leak').length;
  const nondeterministic = problems.filter((p) => p.kind === 'nondeterministic').length;
  return { result: { leaks, nondeterministic }, notes: problems.map((p) => p.message) };
}
