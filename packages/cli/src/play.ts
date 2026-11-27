// sim, bots and fuzz: headless matches through the same kernel the rooms run.
import { act, botMove, createRng, frameFor, hostOf, mcts, replay, sha256Hex, startMatch, stateHash } from '@boardfolk/core';
import type { Game, GameHost, Json, MatchRecord, Outcome, SeatId } from '@boardfolk/core';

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

/** One random match. With `check`, every frame is searched for the seed and for secretsFor tokens. */
async function fuzzMatch(game: Game, host: GameHost, seats: SeatId[], seed: string, check: boolean) {
  const rng = createRng(`fuzz:${seed}`);
  const notes: string[] = [];
  let rec = await startMatch(host, { version: `${game.id}@0.0.0+fuzz`, seats, bots: [], seed });
  // Views and legal moves are scanned against every current secret. A new log entry is scanned against tokens
  // hidden from the viewer both before and after its move (minus the card a revealing move plays), because a
  // card played in an earlier hand is public history even after it is dealt again.
  let logSeen = 0;
  const before = new Map<SeatId | null, Set<string>>();
  for (let step = 0; ; step++) {
    const { activeSeats, outcome } = await host.status(rec.state);
    if (outcome) return { rec, notes };
    // Frames of a finished game are not checked: its end may show everything, and secretsFor still lists the cards.
    if (check)
      for (const viewer of [...seats, null]) {
        const frame = await frameFor(host, rec, viewer);
        const who = viewer ?? 'a spectator';
        if (JSON.stringify(frame).includes(seed)) notes.push(`the seed reached ${who} at move ${rec.seq}`);
        const current = JSON.stringify({ view: frame.view, legalMoves: frame.legalMoves, activeSeats: frame.activeSeats, outcome: frame.outcome });
        const fresh = frame.log.slice(logSeen).map((e) => {
          const entry = rec.log.find((x) => x.seq === e.seq)!;
          return { events: JSON.stringify(e.events), exempt: entry.reveal ? JSON.stringify(entry.move) : '' };
        });
        const secrets = game.secretsFor?.(rec.state as any, viewer) ?? [];
        const prior = before.get(viewer) ?? new Set(secrets);
        for (const secret of secrets) {
          const token = JSON.stringify(secret);
          if (current.includes(token)) notes.push(`${token} reached ${who} in its view at move ${rec.seq}`);
          else if (prior.has(secret) && fresh.some((e) => e.events.includes(token) && !e.exempt.includes(token))) notes.push(`${token} reached ${who} in the log at move ${rec.seq}`);
        }
        before.set(viewer, new Set(secrets));
      }
    logSeen = rec.log.length;
    if (step >= MOVE_CAP) throw new Error(`The match did not finish within ${MOVE_CAP} moves.`);
    const seat = rng.shuffle(activeSeats)[0];
    const moves = game.getLegalMoves(rec.state as any, seat);
    if (!moves.length) throw new Error(`${seat} has no legal move at move ${rec.seq}, so the game is stuck.`);
    const res = await act(host, rec, seat, { kind: 'move', move: moves[rng.int(moves.length)] });
    if (!res.ok) throw new Error(`A legal move was refused at move ${rec.seq + 1}: ${res.error}`);
    rec = res.rec;
  }
}

export async function fuzz(game: Game, seeds: number, seatCount?: number) {
  const host = hostOf(game);
  const seats = seatsFor(game, seatCount);
  let leaks = 0;
  let nondeterministic = 0;
  const notes: string[] = [];
  for (let i = 0; i < seeds; i++) {
    const seed = sha256Hex(`fuzz:${i}`);
    const { rec, notes: found } = await fuzzMatch(game, host, seats, seed, true);
    leaks += found.length;
    notes.push(...found.slice(0, 3).map((n) => `seed ${i}: ${n}`));
    const again = await replay(host, { version: rec.version, seats, bots: [], seed }, rec.log);
    if (again.hash !== stateHash(rec.state)) (nondeterministic++, notes.push(`seed ${i}: replaying the log gave a different final state`));
    if (stateHash((await fuzzMatch(game, host, seats, seed, false)).rec.state) !== stateHash(rec.state)) (nondeterministic++, notes.push(`seed ${i}: a second run gave a different final state`));
  }
  return { result: { leaks, nondeterministic }, notes };
}
