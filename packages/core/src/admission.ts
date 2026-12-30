// Admission (PRD R-7): what a version must pass before the runtime accepts it. A few seeded matches of random
// legal moves run through the same kernel and host the rooms use; every frame is searched for leaks, and each
// match must rerun and replay to the same states. Runs through any GameHost, so the runtime runs it in the sandbox.
import { act, frameFor, replay, seatsDue, startMatch, type GameHost } from './index.ts';
import { togetherHolds } from './teams.ts';
import type { OptionRun } from './options.ts';
import { createRng, sha256Hex, stateHash } from './rng.ts';
import type { Frame, GameEvent, Json, MatchRecord, SeatId } from './types.ts';

/** `seed` is the admission match number: `bgc fuzz --seed <seed>` plays that match again. `seq` is the move it showed at. */
export type Problem = { kind: 'leak' | 'nondeterministic' | 'stuck'; message: string; seed: number; seq: number;
  /** What the match changed from the game's defaults, in words. */
  setup?: string };

/** One line per problem, for a Designer to act on. */
export const describeProblem = (p: Problem) => `seed ${p.seed}, move ${p.seq}${p.setup ? `, with ${p.setup}` : ''}: ${p.message}`;

/** Every string leaf of a JSON value, keyed by its path. */
function leaves(v: unknown, path = '', out = new Map<string, string>()) {
  if (typeof v === 'string') out.set(path, v);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) leaves(x, `${path}/${k}`, out);
  return out;
}
const strings = (v: unknown) => new Set(leaves(v).values());
const visible = (events: GameEvent[], seat: SeatId | null) => events.filter((e) => !e.visibleTo || (seat !== null && e.visibleTo.includes(seat)));

/**
 * Leak rules, checked for every seat and a spectator after every move:
 * 1. The seed never reaches a frame, and no token the game's secretsFor lists for a viewer reaches its view,
 *    legal moves or new log entries (a log entry is checked against secrets hidden before the move or newly
 *    created on it, skipping only tokens already visible to that viewer in the prior frame); on non-reveal moves
 *    (reveal: false), tokens hidden from both the viewer and the mover before the move cannot appear in the
 *    viewer's visible state or new log entries without reveal: true.
 * 2. A raw-state token that another seat's view shows, and that neither this viewer's view nor the spectator view
 *    shows, is private to that seat and must be in secretsFor(viewer), so a game cannot pass by under-declaring;
 *    and a token hidden from anyone may only be shared within its declared audience.
 * 3. Each move is applied again under another move seed; a visible event value that changes with the seed is
 *    hidden randomness and must be in the viewer's own view (its new hand), so a reveal-and-rehide move is checked.
 * A token every seat and spectator sees is public by the game's own projection; no rule can read intent there.
 */
async function leaksAfterMove(host: GameHost, rec: MatchRecord, alt: GameEvent[] | null, before: Map<SeatId | null, Set<string>>, visibleBefore: Map<SeatId | null, Set<string>>, logSeen: number): Promise<{ found: string[]; frames: Map<SeatId | null, Frame> }> {
  const found: string[] = [];
  const viewers: (SeatId | null)[] = [...rec.seats, null];
  // Each frame carries only the log since the last search. What came before was searched then and never changes, and going through it again after
  // every move would make a long match take the square of its length.
  const logAfterSeq = logSeen ? rec.log[logSeen - 1].seq : undefined;
  const frames = new Map(await Promise.all(viewers.map(async (v) => [v, await frameFor(host, rec, v, { logAfterSeq })] as const)));
  const declared = new Map(await Promise.all(viewers.map(async (v) => [v, new Set(host.secrets ? await host.secrets(rec.state, v) : [])] as const)));
  const audiences = new Map(Object.entries(await host.secretAudiences?.(rec.state) ?? {}));
  const stateTokens = strings(rec.state);
  const spectator = strings(frames.get(null)!.view);
  for (const viewer of viewers) {
    const hidden = declared.get(viewer)!;
    for (const [token, audience] of audiences) {
      if (viewer === null || !audience.includes(viewer)) hidden.add(token);
    }
  }
  const hiddenFromSomeone = new Set([...declared.values()].flatMap((s) => [...s]));
  const last = rec.log.at(-1);
  const moverPrior = last ? before.get(last.seat) : undefined;
  for (const viewer of viewers) {
    const who = viewer ?? 'a spectator';
    const frame = frames.get(viewer)!;
    if (JSON.stringify(frame).includes(rec.seed)) found.push(`the seed reached ${who} at move ${rec.seq}`);
    const secrets = declared.get(viewer)!;
    const visibleState = { view: frame.view, legalMoves: frame.legalMoves, tableBallot: frame.tableBallot, teams: frame.teams, activeSeats: frame.activeSeats, outcome: frame.outcome };
    const current = JSON.stringify(visibleState);
    // A team's name is the Designer's own words, so it may tell a secret without repeating it: 'Traitors' for 'traitor'.
    const names = [...new Set(Object.values(frame.teams ?? {}))];
    for (const secret of secrets) {
      const name = secret.length > 2 && names.find((n) => n !== secret && n.toLowerCase().includes(secret.toLowerCase()));
      if (name) found.push(`${JSON.stringify(secret)} is hidden from ${who}, and the team name ${JSON.stringify(name)} tells it, at move ${rec.seq}`);
    }
    const fresh = frame.log.map((e) => {
      const entry = rec.log.findLast((x) => x.seq === e.seq)!;
      return { events: JSON.stringify(e.events), exempt: entry.reveal ? JSON.stringify(entry.move) : '' };
    });
    const prior = before.get(viewer) ?? secrets;
    const seen = visibleBefore.get(viewer) ?? new Set<string>();
    for (const secret of secrets) {
      const token = JSON.stringify(secret);
      if (current.includes(token)) found.push(`${token} reached ${who}'s view at move ${rec.seq}`);
      else if ((prior.has(secret) || !seen.has(secret)) && fresh.some((e) => e.events.includes(token) && (audiences.has(secret) || !e.exempt.includes(token)))) found.push(`${token} reached ${who}'s log at move ${rec.seq}`);
    }
    if (last && !last.reveal && moverPrior) {
      for (const secret of prior) {
        if (secrets.has(secret) || !moverPrior.has(secret) || seen.has(secret)) continue;
        const token = JSON.stringify(secret);
        if (current.includes(token)) found.push(`${token} was hidden before move ${rec.seq} and reached ${who}'s view without reveal: true`);
        else if (fresh.some((e) => e.events.includes(token))) found.push(`${token} was hidden before move ${rec.seq} and reached ${who}'s log without reveal: true`);
      }
    }
    before.set(viewer, secrets);
    visibleBefore.set(viewer, strings(visibleState));
    const mine = strings(frame.view);
    for (const w of rec.seats) {
      if (w === viewer) continue;
      const theirs = [...strings(frames.get(w)!.view)].filter((t) => stateTokens.has(t) && !spectator.has(t));
      const t = theirs.find((t) => !mine.has(t) && !secrets.has(t));
      if (t !== undefined) found.push(`${JSON.stringify(t)} is private to ${w}'s view, yet secretsFor(${viewer}) does not declare it hidden from ${who}, at move ${rec.seq}`);
      const shared = viewer === null ? undefined : theirs.find((t) => {
        if (!mine.has(t) || !hiddenFromSomeone.has(t)) return false;
        const audience = audiences.get(t);
        return !audience?.includes(w) || !audience.includes(viewer);
      });
      if (shared !== undefined) found.push(`${JSON.stringify(shared)} is private to ${w}'s view and the game hides it, yet ${who} sees it too, at move ${rec.seq}`);
    }
    if (alt && last) {
      const other = leaves(visible(alt, viewer));
      for (const [p, v] of leaves(visible(last.events, viewer)))
        if (other.get(p) !== v && !mine.has(v)) found.push(`${JSON.stringify(v)} in move ${rec.seq}'s events depends on hidden randomness and reached ${who}, whose view does not show it`);
    }
  }
  return { found, frames };
}

/** In a game that takes unlisted moves, how often one of the bots' own is played. */
const BOT_EVERY = 8;

/** Plays one seeded match of random legal moves, up to `moves` long. With `check`, also searches it for leaks. */
async function play(host: GameHost, seats: SeatId[], options: OptionRun['options'], i: number, moves: number, check: boolean, wholeGame: boolean, inspect?: InspectStep) {
  const seed = sha256Hex(`admission:${i}`);
  const pick = createRng(`admission-picks:${i}`);
  const problems: Problem[] = [];
  const hashes: string[] = [];
  let rec = await startMatch(host, { version: 'admission@0.0.0+check', seats, bots: [], seed, options });
  const before = new Map<SeatId | null, Set<string>>();
  const visibleBefore = new Map<SeatId | null, Set<string>>();
  let alt: GameEvent[] | null = null;
  let logSeen = 0;
  for (let n = 0; ; n++) {
    hashes.push(stateHash(rec.state));
    let frames: Map<SeatId | null, Frame> | undefined;
    if (check && !rec.held) {
      const checked = await leaksAfterMove(host, rec, alt, before, visibleBefore, logSeen);
      frames = checked.frames;
      for (const message of checked.found) problems.push({ kind: 'leak', message, seed: i, seq: rec.seq });
    }
    logSeen = rec.log.length;
    const status = await host.status(rec.state);
    if (!togetherHolds(status.outcome, seats)) problems.push({ kind: 'stuck', message: 'together.won needs every seat in winners', seed: i, seq: rec.seq });
    if (inspect) {
      const leak = await inspect(rec, i, n);
      if (leak) problems.push({ kind: 'leak', message: leak, seed: i, seq: rec.seq });
      if (!status.outcome && n >= moves) problems.push({ kind: 'stuck', message: `still playing after ${moves} steps`, seed: i, seq: rec.seq });
    }
    if (status.outcome || n >= moves) break;
    const ready: { seat: SeatId; legal: Json[] }[] = [];
    for (const seat of seatsDue(rec, status)) {
      const legal = (status.asking ? null : frames?.get(seat)?.legalMoves) ?? (await host.view(rec.state, seat)).legalMoves;
      if (legal.length) ready.push({ seat, legal });
    }
    if (!ready.length) {
      problems.push({ kind: 'stuck', message: `no active seat has a legal move at move ${rec.seq}, and the game is not over`, seed: i, seq: rec.seq });
      break;
    }
    const { seat, legal } = ready[pick.int(ready.length)];
    let move = legal[pick.int(legal.length)];
    // Random discards can void hand after hand. Keep the random prefix, then ask
    // the game's seeded players to pursue a win under the same remaining budget.
    if (wholeGame && n >= 1024) {
      move = await host.bot(rec.state, seat, `${seed}:bot:${rec.seq + 1}`);
    } else if (status.unlisted) {
      // The moves players will really make are not on the list, so some are the bots' own.
      if (n % BOT_EVERY === 0) move = await host.bot(rec.state, seat, `${seed}:bot:${rec.seq + 1}`);
      if (check && n === 0 && typeof legal[0] === 'object' && legal[0] !== null && !Array.isArray(legal[0]) && (await host.apply(rec.state, seat, { ...legal[0], unknown: 'field' }, `${seed}:extra`)).ok)
        problems.push({ kind: 'leak', message: 'allowsMove took a move with a field the game does not have, and everyone can read the log: refuse unknown fields', seed: i, seq: rec.seq });
    }
    const other = check ? await act(host, { ...rec, seed: `${seed}:counterfactual` }, seat, { kind: 'move', move }, [], status) : null;
    alt = other?.ok ? other.rec.log.at(-1)?.events ?? null : null;
    const res = await act(host, rec, seat, { kind: 'move', move }, [], status);
    if (!res.ok) {
      problems.push({ kind: 'stuck', message: `a legal move by ${seat} was refused at move ${rec.seq + 1}: ${res.error}`, seed: i, seq: rec.seq + 1 });
      break;
    }
    rec = res.rec;
  }
  return { rec, hashes, problems };
}

type InspectStep = (rec: MatchRecord, seed: number, step: number) => Promise<string | void>;

/** Runs `matches` seeded matches, numbered from `first`, of up to `moves` moves each, and returns every problem found.
 * With `runs` (options.ts `optionRuns`), match n is set up as the nth of them, starting over after the last, so a match
 * number always names the same setup. Without, every match is played by `seats`. */
export async function admit(host: GameHost, seats: SeatId[], { matches = 2, moves = 100, first: from = 0, runs, inspect }: { matches?: number; moves?: number; first?: number; runs?: OptionRun[]; inspect?: InspectStep } = {}) {
  const problems: Problem[] = [];
  let played = 0;
  for (let i = from; i < from + matches; i++) {
    const run = runs?.length ? runs[i % runs.length] : undefined;
    const at = run ? Array.from({ length: run.seats }, (_, n) => `s${n}`) : seats;
    const { found, moves: n } = await checkMatch(host, at, run?.options, i, moves, inspect).catch((e: Error) => {
      throw run?.changes ? new Error(`With ${run.changes}: ${e.message}`, { cause: e }) : e;
    });
    problems.push(...found.map((p) => (run?.changes ? { ...p, setup: run.changes } : p)));
    played += n;
  }
  return { problems, moves: played, matches };
}

async function checkMatch(host: GameHost, seats: SeatId[], options: OptionRun['options'], i: number, moves: number, inspect?: InspectStep): Promise<{ found: Problem[]; moves: number }> {
  const first = await play(host, seats, options, i, moves, true, !!inspect, inspect);
  const found = [...first.problems];
  const second = await play(host, seats, options, i, moves, false, !!inspect);
  const at = first.hashes.findIndex((h, k) => second.hashes[k] !== h);
  if (at >= 0 || second.hashes.length !== first.hashes.length) {
    const seq = at >= 0 ? at : Math.min(first.hashes.length, second.hashes.length);
    found.push({ kind: 'nondeterministic', message: `a second run of the same seed and moves reached a different state at move ${seq}`, seed: i, seq });
  }
  const again = await replay(host, { version: first.rec.version, seats, bots: [], seed: first.rec.seed, options }, first.rec.log).catch((e: Error) => ({ hash: `error: ${e.message}` }));
  if (again.hash !== stateHash(first.rec.state) || (inspect && (
    JSON.stringify(first.rec) !== JSON.stringify(second.rec) ||
    !('state' in again) || JSON.stringify(again.state) !== JSON.stringify(first.rec.state)
  ))) found.push({ kind: 'nondeterministic', message: 'replaying the log did not reach the same final state', seed: i, seq: first.rec.seq });
  return { found, moves: first.rec.log.length };
}
