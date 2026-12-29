// sim, bots and fuzz: headless matches through the same kernel the rooms run.
import { checkSerialisation, invariants } from './invariants.ts';
import { act, admit, botMove, createRng, describeOptions, describeProblem, hostOf, mcts, optionChoices, optionRuns, replay, resolveOptions, seatsDue, sha256Hex, startMatch, stateHash } from '@boardgamecommons/core';
import type { Game, GameHost, Json, MatchRecord, OptionRun, OptionValue, OptionValues, Outcome, SeatId } from '@boardgamecommons/core';

const MOVE_CAP = 20_000;
const MCTS_ITERATIONS = 50;

export function seatsFor(game: Game, wanted?: number): SeatId[] {
  const n = wanted ?? game.maxSeats;
  if (!Number.isInteger(n) || n < game.minSeats || n > game.maxSeats) throw new Error(`${game.name} is played by ${game.minSeats} to ${game.maxSeats} seats, not ${wanted}.`);
  return Array.from({ length: n }, (_, i) => `s${i}`);
}

/** `--option size=13` as the values a game takes. Whatever it can't read stays text, for the game's own refusal to name. */
export function parseOptions(game: Game, given: string[] | undefined, seats: number): OptionValues | undefined {
  if (!given?.length) return undefined;
  const values: Record<string, OptionValue> = {};
  for (const text of given) {
    const at = text.indexOf('=');
    if (at < 1) throw new Error(`--option takes a name and a value, such as size=13, not "${text}".`);
    const [id, raw] = [text.slice(0, at), text.slice(at + 1)];
    const option = game.options?.find((o) => o.id === id);
    values[id] = (option ? optionChoices(option).find((c) => String(c.value) === raw)?.value : undefined) ?? raw;
  }
  const res = resolveOptions(game.options ?? [], values, seats);
  if (!res.ok) throw new Error(res.error);
  return res.values;
}

/** The setups to play: one fixed by --option, else every pair of the game's options, at `seatCount` seats or as many as each allows. */
function setupsFor(game: Game, seatCount?: number, options?: OptionValues): OptionRun[] {
  const seats = seatsFor(game, seatCount).length;
  if (options) return [{ seats, options, changes: describeOptions(game.options, options) }];
  return optionRuns(seatCount === undefined ? game : { ...game, minSeats: seats, maxSeats: seats }).runs;
}

type Pick = (rec: MatchRecord, seat: SeatId, moves: Json[]) => Json | Promise<Json>;
type Played = { rec: MatchRecord; outcome: Outcome | null; problem?: string };

/** Moves for every seat until the game ends. A game that is not over but cannot move, or that passes the cap, is a deadlock. */
async function playMatch(game: Game, host: GameHost, seats: SeatId[], seed: string, pick: Pick, options?: OptionValues): Promise<Played> {
  let rec = await startMatch(host, { version: `${game.id}@0.0.0+cli`, seats, bots: [], seed, options });
  for (let i = 0; i < MOVE_CAP; i++) {
    const status = await host.status(rec.state);
    if (status.outcome) return { rec, outcome: status.outcome };
    let seat: SeatId | undefined;
    let legalMoves: Json[] = [];
    for (const s of seatsDue(rec, status)) {
      const moves = game.getLegalMoves(rec.state as any, s);
      if (moves.length > 0) {
        seat = s;
        legalMoves = moves;
        break;
      }
    }
    if (!seat) return { rec, outcome: null, problem: `no seat has a legal move at move ${rec.seq}` };
    const res = await act(host, rec, seat, { kind: 'move', move: await pick(rec, seat, legalMoves) }, [], status);
    if (!res.ok) return { rec, outcome: null, problem: `${seat} was refused at move ${rec.seq + 1}: ${res.error}` };
    rec = res.rec;
  }
  return { rec, outcome: null, problem: `still going after ${MOVE_CAP} moves` };
}

export async function sim(game: Game, seed: string, seatCount?: number, host: GameHost = hostOf(game), options?: OptionValues) {
  const played = await playMatch(game, host, seatsFor(game, seatCount), seed, (rec, seat) => botMove(host, rec, seat), options);
  if (!played.outcome) throw new Error(`The match did not finish: ${played.problem}.`);
  return { outcome: played.outcome, hash: stateHash(played.rec.state), moves: played.rec.log.length };
}

/** At least one match for each setup, so `matches` is a minimum for a game with options. */
export async function bots(game: Game, wanted: number, bot: 'random' | 'mcts' | undefined, seatCount?: number, options?: OptionValues) {
  const host = hostOf(game);
  const setups = setupsFor(game, seatCount, options);
  const matches = game.options?.length ? Math.max(wanted, setups.length) : wanted;
  const started = Date.now();
  let completed = 0;
  const problems: string[] = [];
  for (let m = 0; m < matches; m++) {
    const seed = sha256Hex(`bots:${m}`);
    const setup = setups[m % setups.length];
    const pick: Pick = (rec, seat, moves) => {
      const rng = createRng(`${seed}:pick:${rec.seq}`);
      if (bot === 'random') return moves[rng.int(moves.length)];
      if (bot === 'mcts') return mcts(game, rec.state as any, seat, rng, { iterations: MCTS_ITERATIONS });
      return botMove(host, rec, seat);
    };
    const played = await playMatch(game, host, seatsFor(game, setup.seats), seed, pick, setup.options).catch((e: Error) => ({ outcome: null, problem: e.message }));
    if (played.outcome) completed++;
    else problems.push(`match ${m}${setup.changes ? `, with ${setup.changes}` : ''}: ${played.problem}`);
  }
  return { result: { matches, completed, deadlocks: matches - completed, ms: Date.now() - started }, problems };
}

/** The runtime's admission checks (R-7, ADR 0004), run locally over whole games: `seeds` matches to the end, and at least
 * one for each setup. `only` plays a single match again, as a problem's seed names it. */
export async function fuzz(game: Game, seeds: number, seatCount?: number, only?: number, options?: OptionValues) {
  const runs = setupsFor(game, seatCount, options);
  const matches = only !== undefined ? 1 : game.options?.length ? Math.max(seeds, runs.length) : seeds;
  const host = hostOf(checkSerialisation(game));
  const { problems } = await admit(host, seatsFor(game, seatCount), { inspect: invariants(host, game.fairBot), matches, moves: MOVE_CAP, first: only ?? 0, runs });
  const stuck = problems.find((p) => p.kind === 'stuck');
  if (stuck) throw new Error(`The game is stuck at ${describeProblem(stuck)}.`);
  const leaks = problems.filter((p) => p.kind === 'leak').length;
  const nondeterministic = problems.filter((p) => p.kind === 'nondeterministic').length;
  return { result: { leaks, nondeterministic }, matches, notes: problems.map(describeProblem) };
}

const isHttpUrl = (url: URL) => url.protocol === 'http:' || url.protocol === 'https:';
const isLoopbackHost = (hostname: string) => hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';

function parseOrigin(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return isHttpUrl(u) ? u.origin : null;
  } catch {
    return null;
  }
}

/** Whether BGC_TOKEN may be sent to `requestUrl`: origin must strictly match `trustedRegistry` and use HTTPS (or loopback HTTP). */
export function shouldSendReplayToken(requestUrl: URL, trustedRegistry?: string): boolean {
  const trustedOrigin = parseOrigin(trustedRegistry);
  if (!trustedOrigin || requestUrl.origin !== trustedOrigin) return false;
  return requestUrl.protocol === 'https:' || (requestUrl.protocol === 'http:' && isLoopbackHost(requestUrl.hostname));
}

/** Fetches a finished table's seed and log from its host and replays them on this folder's rules (ticket 73). */
export async function replayTable(game: Game, tableUrl: string, registry?: string, token?: string, trustedRegistry?: string) {
  let url: URL;
  try {
    url = new URL(tableUrl);
  } catch {
    throw new Error(`"${tableUrl}" is not a table link. Copy it from the table, such as https://host/t/<table id>.`);
  }
  if (!isHttpUrl(url)) {
    throw new Error(`"${tableUrl}" is not a table link. Copy it from the table, such as https://host/t/<table id>.`);
  }
  const id = url.pathname.match(/\/t\/([0-9a-f]{32})/)?.[1] ?? (() => { throw new Error('That link names no table. A table link ends in /t/<table id>.'); })();
  let requestUrl: URL;
  if (registry !== undefined) {
    let regUrl: URL;
    try {
      regUrl = new URL(registry);
    } catch {
      throw new Error(`"${registry}" is not a valid registry URL.`);
    }
    if (!isHttpUrl(regUrl)) throw new Error(`"${registry}" is not a valid registry URL.`);
    requestUrl = new URL(`${registry.replace(/\/+$/, '')}/api/v1/tables/${id}/replay`);
  } else {
    requestUrl = new URL(`${url.origin}/api/v1/tables/${id}/replay`);
  }
  const sendToken = Boolean(token && shouldSendReplayToken(requestUrl, trustedRegistry ?? registry));
  const res = await fetch(requestUrl, sendToken ? { headers: { authorization: `Bearer ${token}` }, redirect: 'error' } : {});
  const body = (await res.json().catch(() => ({}))) as { error?: string; version: string; seats: SeatId[]; bots: SeatId[]; seed: string; options?: OptionValues; log: MatchRecord['log']; finalHash: string };
  if (!res.ok) {
    const detail = body.error ?? `The host answered ${res.status}.`;
    if (res.status === 410 && token && !sendToken) {
      throw new Error(`${detail} BGC_TOKEN was not sent to ${requestUrl.origin}; pass --registry <url> or set BGC_REGISTRY_URL to a trusted HTTPS registry to authenticate.`);
    }
    throw new Error(detail);
  }
  const moves = body.log.length;
  const table = { version: body.version, moves, hash: body.finalHash };
  try {
    const { hash } = await replay(hostOf(game), body, body.log);
    return { ...table, matches: hash === body.finalHash, divergedAt: hash === body.finalHash ? null : 'final' as const, error: null };
  } catch (e) {
    return { ...table, matches: false, divergedAt: (e as { seq?: number }).seq ?? null, error: (e as Error).message };
  }
}
