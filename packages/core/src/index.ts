// The Board Game Commons kernel (PRD C-1, C-2): seats, seeds, the action log, undo, projection and replay.
// Game code never sees a seed or another seat's view; the kernel calls it through a GameHost, which is
// either in-process (hostOf) or the sandbox (the runtime), so both run the same kernel.
import type { FigureId } from './figures.ts';
import { resolveOptions } from './options.ts';
import { canonicalJson, rngStreams, jsonEqual, sha256Hex, stateHash } from './rng.ts';
import { outcomeProblem, teamsProblem, teamTalk, togetherHolds } from './teams.ts';
import type { Action, BotDifficulty, Frame, Game, GameEvent, HeldAnswer, Json, LogEntry, MatchRecord, MoveResult, OptionValues, Outcome, Rng, SeatId, TableBallot } from './types.ts';

export * from './types.ts';
export * from './actions.ts';
import type { ViewerPermission } from './actions.ts';
export { rngStreams, reseed, type RngStreams } from './rng.ts';
export { canonicalJson, createRng, sha256Hex, stateHash } from './rng.ts';
export { mcts, mctsOptionsForDifficulty, type MctsDifficultyConfig, type MctsOptions } from './mcts.ts';
export { changedOptions, describeOptions, knownOptions, optionAllowed, optionChoices, optionRuns, optionsProblem, resolveOptions, type OptionRun } from './options.ts';
export * from './sdk.ts';
export * from './tutorial.ts';
export * from './story.ts';
export * from './frame-kit.ts';
export * from './figures.ts';
export { teamTalk } from './teams.ts';
export { admit, describeProblem, type Problem } from './admission.ts';
export { manifestProblem, licenceProblem, licenceAllowed, AI_KINDS, AI_LEVELS } from './manifest.ts';

export interface Status {
  activeSeats: SeatId[];
  outcome: Outcome | null;
  publicReplay?: false;
  /** Effective per-phase turn limit from Game.turnSecondsFor, or null when the phase pauses the clock. */
  turnSeconds?: number | null;
  /** Optional phase key for the turn clock; unchanged keys across partial simultaneous moves keep the deadline. */
  phaseKey?: string;
  teams?: Record<SeatId, string>;
  /** Seats that may write to their team alone now. */
  teamChat?: SeatId[];
  /** A question is open whose answerers are a secret (Game.asking). */
  asking?: true;
  /** The seats asked that have a choice to make. Never sent on. */
  choosing?: SeatId[];
  /** The game takes moves it doesn't list (Game.allowsMove). For admission; no frame carries it. */
  unlisted?: true;
}

export type HostView = Status & { view: Json; legalMoves: Json[]; tableBallot?: TableBallot };

/** The async face of a Game. Seeds cross the boundary as strings; the host builds the Rng. */
export interface GameHost {
  setup(seats: SeatId[], rngSeed: string, options?: OptionValues): Promise<Json>;
  apply(state: Json, seat: SeatId, move: Json, rngSeed: string): Promise<MoveResult<Json> & { legal: boolean; /** the rules used the rng */ drew?: true; /** an unlisted move as the rules were given it, for the log */ move?: Json }>;
  /** Only for previously validated, trusted log entries. */
  applyTrusted?: GameHost['apply'];
  view(state: Json, seat: SeatId | null): Promise<HostView>;
  status(state: Json): Promise<Status>;
  bot(state: Json, seat: SeatId, rngSeed: string, difficulty?: BotDifficulty): Promise<Json>;
  abandon(state: Json, seat: SeatId): Promise<Json>;
  /** The game's secretsFor, for admission's leak fuzz. Rooms never call it. */
  secrets?(state: Json, seat: SeatId | null): Promise<string[]>;
  secretAudiences?(state: Json): Promise<Record<string, SeatId[]>>;
}

/** The most a move that isn't listed may hold: values, counting objects and lists themselves, and characters in one text or name. */
const MOVE_VALUES = 64;
const MOVE_TEXT = 200;

/** Whether an unlisted move is small, plain JSON. Anyone at a table can send anything, so a game is only asked about one that is. */
function plainMove(move: unknown): boolean {
  let left = MOVE_VALUES;
  const plain = (v: unknown): boolean => {
    if (--left < 0) return false;
    if (v === null || typeof v === 'boolean') return true;
    if (typeof v === 'number') return Number.isFinite(v);
    if (typeof v === 'string') return v.length <= MOVE_TEXT;
    if (typeof v !== 'object') return false;
    if (Array.isArray(v)) return v.length <= left && v.every(plain);
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return false;
    const keys = Object.keys(v);
    return keys.length <= left && keys.every((k) => k.length <= MOVE_TEXT && k !== '__proto__' && plain((v as Record<string, unknown>)[k]));
  };
  return plain(move);
}

/** An unlisted move the game takes, as the text of it reads back, or null. The rules and the log get that copy, so a -0, which text can't hold,
 * is a 0 from the start. The game is asked with a copy of what the seat sees, so its answer can't tell the player more than that, and nothing
 * it does to the copies reaches the match. */
function allowed(game: Game, state: Json, seat: SeatId, move: Json): { move: Json } | null {
  if (!game.allowsMove || !plainMove(move) || !game.activeSeats(state).includes(seat)) return null;
  const text = JSON.stringify(move);
  const view = JSON.parse(JSON.stringify(game.projectView(state, seat)));
  try {
    return game.allowsMove(view, seat, JSON.parse(text)) === true ? { move: JSON.parse(text) } : null;
  } catch {
    return null;
  }
}

/** Said when the rules allowed a move they can't play, in place of their own words. */
const BROKEN = "The game's rules allowed this move and then could not play it.";
const NOT_LEGAL = 'That move is not one of your legal moves right now.';

/** The same rng, telling `used` when it is asked for anything. */
const watched = (rng: Rng, used: () => void): Rng => ({
  ...(rng.rngFor ? { rngFor: (purpose: string) => watched(rng.rngFor!(purpose), used) } : {}),
  next: () => (used(), rng.next()),
  int: (n) => (used(), rng.int(n)),
  shuffle: (items) => (used(), rng.shuffle(items)),
});

/** One synchronous entry point per host operation. The sandbox bundle calls this same function. */
export function callGame(game: Game, op: string, a: any): Json {
  const status = (state: Json): Status => {
    const res: Status = {
      activeSeats: game.activeSeats(state),
      outcome: game.outcome(state),
      ...(game.publicReplay === false ? { publicReplay: false } : {}),
    };
    if (game.turnSecondsFor) {
      const secs = game.turnSecondsFor(state);
      if (secs !== null && (typeof secs !== 'number' || !Number.isFinite(secs) || !(secs > 0) || secs > 30 * 86_400)) {
        throw new Error('turnSecondsFor must return a positive number of seconds (at most 30 days) or null.');
      }
      res.turnSeconds = secs;
    }
    if (game.phaseKey) {
      const key = game.phaseKey(state);
      if (typeof key === 'string' && key.length > 0) res.phaseKey = key;
    }
    if (game.teams) res.teams = game.teams(state);
    if (game.teamChat) res.teamChat = game.teamChat(state);
    if (game.allowsMove) res.unlisted = true;
    if (!res.outcome && game.asking?.(state)) {
      const count = new Map(res.activeSeats.map((s) => [s, game.getLegalMoves(state, s).length]));
      const stuck = res.activeSeats.find((s) => !count.get(s));
      if (stuck !== undefined || !count.size) throw new Error(`Everyone asked needs a legal move, even if it is only to pass, and ${stuck ?? 'nobody is asked'}${stuck ? ' has none' : ''}.`);
      res.asking = true;
      res.choosing = res.activeSeats.filter((s) => game.allowsMove || count.get(s)! > 1);
    }
    const problem = teamsProblem(res.teams, res.teamChat) ?? outcomeProblem(res.outcome);
    if (problem) throw new Error(problem);
    return res;
  };
  switch (op) {
    case 'setup': {
      // The version's own rules check its options, whatever the host did, and fill in what a table did not say.
      const options = game.options ? resolveOptions(game.options, a.options, a.seats.length) : null;
      if (options && !options.ok) throw new Error(options.error);
      return game.setup({ seats: a.seats, rng: rngStreams(a.rngSeed), options: options ? options.values : a.options });
    }
    case 'apply': {
      const legalMoves = game.getLegalMoves(a.state, a.seat);
      const listed = legalMoves.some((m) => jsonEqual(m, a.move));
      const taken = listed ? null : allowed(game, a.state, a.seat, a.move);
      const legal = listed || taken !== null;
      let res: MoveResult<Json>;
      let drew = false;
      try {
        res = game.applyMove(a.state, a.seat, taken ? taken.move : a.move, watched(rngStreams(a.rngSeed), () => (drew = true)));
      } catch (e) {
        // A malformed move may trip the game's code; that is just an illegal move. A legal move that throws
        // is a game fault or a sandbox limit (stack, CPU, memory), which must reach the caller as such.
        if (listed) throw e;
        if (legal) throw new Error(BROKEN);
        res = { ok: false, error: NOT_LEGAL };
      }
      if (!legal) return { ok: false, legal, error: !res.ok && typeof res.error === 'string' && res.error.trim() ? res.error : NOT_LEGAL };
      // A player can try a million of these, looking for one whose failure tells them something.
      if (!listed && !res.ok) throw new Error(BROKEN);
      return { ...res, legal, ...(drew ? { drew } : {}), ...(taken ? { move: JSON.parse(JSON.stringify(taken.move)) } : {}) } as unknown as Json;
    }
    case 'view': {
      const tableBallot = a.seat === null ? game.tableBallot?.(a.state) : null;
      if (tableBallot != null && (
        typeof tableBallot.title !== 'string' || !tableBallot.title.trim() ||
        !Array.isArray(tableBallot.choices) || !tableBallot.choices.length ||
        tableBallot.choices.some(choice => !choice || typeof choice.label !== 'string' || !choice.label.trim() || choice.move === undefined)
      )) {
        throw new Error('A table ballot needs a title and at least one labelled move.');
      }
      const current = status(a.state);
      return {
        ...(tableBallot ? { tableBallot } : {}),
        ...current,
        view: game.projectView(a.state, a.seat),
        legalMoves: a.seat !== null && current.activeSeats.includes(a.seat) ? game.getLegalMoves(a.state, a.seat) : [],
      } as unknown as Json;
    }
    case 'status':
      return status(a.state) as unknown as Json;
    case 'bot':
      return game.computeBotMove(JSON.parse(JSON.stringify(a.state)), a.seat, rngStreams(a.rngSeed), a.difficulty ?? 'normal');
    case 'abandon':
      return game.handleAbandon(a.state, a.seat);
    case 'secretAudiences':
      return game.secretAudiences?.(a.state) ?? {};
    case 'secrets':
      return game.secretsFor?.(a.state, a.seat) ?? [];
  }
  throw new Error(`unknown op ${op}`);
}

/** In-process host. Results are round-tripped through JSON, as they would be from the sandbox. */
export function hostOf(game: Game): GameHost {
  const call = async (op: string, args: object): Promise<any> => JSON.parse(JSON.stringify(callGame(game, op, args)));
  return {
    setup: (seats, rngSeed, options) => call('setup', { seats, rngSeed, options }),
    applyTrusted: async (state, seat, move, rngSeed) => JSON.parse(JSON.stringify({
      ...game.applyMove(state, seat, move, rngStreams(rngSeed)), legal: true,
    })),
    apply: (state, seat, move, rngSeed) => call('apply', { state, seat, move, rngSeed }),
    view: (state, seat) => call('view', { state, seat }),
    status: (state) => call('status', { state }),
    bot: (state, seat, rngSeed, difficulty) => call('bot', { state, seat, rngSeed, ...(difficulty ? { difficulty } : {}) }),
    abandon: (state, seat) => call('abandon', { state, seat }),
    secretAudiences: (state) => call('secretAudiences', { state }),
    secrets: (state, seat) => call('secrets', { state, seat }),
  };
}

export interface MatchInit {
  version: string;
  seats: SeatId[];
  bots: SeatId[];
  botDifficulty?: BotDifficulty;
  seed: string;
  options?: OptionValues;
}

const setupSeed = (seed: string) => `${seed}:setup`;
const moveSeed = (seed: string, seq: number) => `${seed}:move:${seq}`;
const botSeed = (seed: string, seq: number) => `${seed}:bot:${seq}`;

export async function startMatch(host: GameHost, init: MatchInit): Promise<MatchRecord> {
  const state = await host.setup(init.seats, setupSeed(init.seed), init.options);
  return {
    version: init.version,
    seats: [...init.seats],
    bots: [...init.bots],
    ...(init.botDifficulty ? { botDifficulty: init.botDifficulty } : {}),
    seed: init.seed,
    options: init.options,
    seq: 0,
    state,
    log: [],
    revealBarrierSeq: 0,
  };
}

export type ActResult = { ok: true; rec: MatchRecord; duplicate?: boolean } | { ok: false; error: string };

type Answered = { seat: SeatId; move: Json; clientMoveId?: string };

/** What one entry of the log does to a match, played again. Several answers go in one after another, each with a seed of its own. */
export async function applyEntry(host: GameHost, state: Json, seed: string, e: LogEntry, trusted = false): Promise<Json> {
  if (e.kind === 'abandon') return host.abandon(state, e.seat);
  const moves = e.kind === 'answers' ? (e.move as unknown as Answered[]).map((a) => ({ ...a, seed: `${moveSeed(seed, e.seq)}:${a.seat}` })) : [{ seat: e.seat, move: e.move, seed: moveSeed(seed, e.seq) }];
  for (const m of moves) {
    const res = trusted && host.applyTrusted
      ? await host.applyTrusted(state, m.seat, m.move, m.seed)
      : await host.apply(state, m.seat, m.move, m.seed);
    if (!res.ok) throw Object.assign(new Error(`replay diverged at seq ${e.seq}: ${res.error}`), { seq: e.seq });
    state = res.state;
  }
  return state;
}

/** Whether a move with this id has been played, or waits as an answer. */
export const hasMove = (rec: MatchRecord, clientMoveId: string): boolean =>
  rec.log.some((e) => e.clientMoveId === clientMoveId || (e.kind === 'answers' && (e.move as unknown as Answered[]).some((a) => a.clientMoveId === clientMoveId))) ||
  Object.values(rec.held ?? {}).some((a) => a.clientMoveId === clientMoveId);

/** The seats that may act now: those active, without any whose answer is already in. */
export const seatsDue = (rec: MatchRecord, status: Status): SeatId[] => (status.asking ? status.activeSeats.filter((s) => !rec.held?.[s]) : status.activeSeats);

/** The players a room waits for: seats due that no bot plays and, in a question, that have a choice. */
export const playersDue = (rec: MatchRecord, status: Status): SeatId[] =>
  status.outcome ? [] : seatsDue(rec, status).filter((s) => !rec.bots.includes(s) && (!status.asking || status.choosing!.includes(s)));

/** Plays the answers to a question together, once all are in. */
async function closeQuestion(host: GameHost, rec: MatchRecord, { activeSeats }: Status): Promise<MatchRecord> {
  const { held = {}, hold: _, ...rest } = rec;
  const seq = rec.seq + 1;
  let { state } = rec;
  const events: GameEvent[] = [];
  const move: Answered[] = [];
  for (const [i, seat] of activeSeats.entries()) {
    const { move: chosen, clientMoveId } = held[seat];
    const res = await host.apply(state, seat, chosen, `${moveSeed(rec.seed, seq)}:${seat}`);
    if (!res.ok) throw new Error(`An answer by ${seat} was legal alone and refused after the others: ${res.error}`);
    state = res.state;
    // The one event before the last answer is in would say whose answer it came from.
    if (res.events.length && i < activeSeats.length - 1) throw new Error('A question must wait for every answer before anything comes of it.');
    events.push(...res.events);
    move.push({ seat, move: res.move ?? chosen, ...(clientMoveId ? { clientMoveId } : {}) });
  }
  for (const seat of activeSeats) events.push(...(held[seat].events ?? []).map((e) => ({ ...e, visibleTo: [seat] })));
  const entry: LogEntry = { seq, seat: '', kind: 'answers', move: move as unknown as Json, events, reveal: true };
  return { ...rest, seq, state, log: [...rec.log, entry], revealBarrierSeq: seq };
}

/** Answers a question for the seats with no choice, and for `bots`, and closes it. While anybody else still has a choice to make it does nothing,
 * so that nobody can tell from it who has. */
export async function answerForced(host: GameHost, rec: MatchRecord, status: Status, bots: SeatId[] = rec.bots): Promise<MatchRecord> {
  if (!status.asking || rec.hold) return rec;
  const left = seatsDue(rec, status);
  if (left.some((s) => status.choosing!.includes(s) && !bots.includes(s))) return rec;
  const held = { ...rec.held };
  for (const seat of left) held[seat] = { move: status.choosing!.includes(seat) ? await botMove(host, rec, seat) : (await host.view(rec.state, seat)).legalMoves[0] };
  return closeQuestion(host, { ...rec, held }, status);
}

/** Applies one action for `seat`. `extraEvents` lets the runtime log why a move happened (a turn timeout). An answer to a question
 * (Game.asking) is only kept, with `seq` and the log as they were, until the last one closes it. */
export async function act(host: GameHost, rec: MatchRecord, seat: SeatId, action: Action, extraEvents: GameEvent[] = [], status?: Status): Promise<ActResult> {
  if (!rec.seats.includes(seat)) return { ok: false, error: 'You are not seated at this table.' };
  if (action.kind === 'abandon') {
    if (rec.bots.includes(seat)) return { ok: false, error: 'That seat has already left the table.' };
    const current = status ?? await host.status(rec.state);
    if (current.outcome) return { ok: false, error: 'The game is over, so you cannot abandon it.' };
    const seq = rec.seq + 1;
    const state = await host.abandon(rec.state, seat);
    const events = extraEvents.length ? extraEvents : [{ type: 'seat-abandoned', seat }];
    const entry: LogEntry = { seq, seat, kind: 'abandon', move: null, events, reveal: true };
    const { held, hold, ...rest } = rec;
    // A question goes on without its player, unless the game has closed it.
    const open = current.asking && (await host.status(state)).asking ? { ...(held ? { held } : {}), ...(hold ? { hold } : {}) } : {};
    return {
      ok: true,
      rec: { ...rest, ...open, bots: [...rec.bots, seat], seq, state, log: [...rec.log, entry], revealBarrierSeq: seq },
    };
  }
  if (action.kind === 'move' && action.clientMoveId && hasMove(rec, action.clientMoveId)) return { ok: true, rec, duplicate: true };
  const current = status ?? await host.status(rec.state);
  if (current.outcome) return { ok: false, error: 'The game is over, so no more moves can be made.' };
  if (action.kind === 'undo') return current.asking ? { ok: false, error: ASKED } : undo(host, rec, seat);
  if (!current.activeSeats.includes(seat)) return { ok: false, error: 'It is not your turn yet.' };
  if (current.asking && rec.held?.[seat]) return { ok: false, error: 'You have already answered.' };
  const seq = rec.seq + 1;
  const res = await host.apply(rec.state, seat, action.move, moveSeed(rec.seed, seq));
  if (!res.ok) return { ok: false, error: res.error };
  if (current.asking) {
    const answer: HeldAnswer = { move: res.move ?? action.move, ...(action.clientMoveId ? { clientMoveId: action.clientMoveId } : {}), ...(extraEvents.length ? { events: extraEvents } : {}) };
    const next = { ...rec, held: { ...rec.held, [seat]: answer } };
    return { ok: true, rec: next.hold || seatsDue(next, current).length ? next : await closeQuestion(host, next, current) };
  }
  const entry: LogEntry = { seq, seat, move: res.move ?? action.move, events: [...extraEvents, ...res.events], reveal: !!(res.reveal || res.revealsHiddenInfo), ...(res.revealsHiddenInfo ? { revealsHiddenInfo: true } : {}), ...(res.drew ? { drew: true } : {}) };
  if (action.clientMoveId) entry.clientMoveId = action.clientMoveId;
  const next = { ...rec, seq, state: res.state, log: [...rec.log, entry], revealBarrierSeq: entry.reveal || entry.drew ? seq : rec.revealBarrierSeq };
  if (next.revealBarrierSeq < seq) undoState.set(next, rec.state);
  return { ok: true, rec: next };
}

// Retain one previous state while the live record exists. Never serialise the cache or chain records.
const undoState = new WeakMap<MatchRecord, Json>();

const ASKED = 'Wait until everyone has answered.';

function undoBlocker(rec: MatchRecord, seat: SeatId | null): string | null {
  const last = rec.log.at(-1);
  if (!last) return 'There is no move to undo.';
  if (last.kind === 'abandon') return 'An abandoned seat cannot be undone.';
  if (last.kind === 'answers') return 'Answers cannot be undone.';
  if (last.seat !== seat) return 'Only the player who made the last move can undo it.';
  if (last.drew && !last.reveal) return 'That move was settled by chance, so it cannot be undone.';
  if (last.revealsHiddenInfo || last.reveal || last.seq <= rec.revealBarrierSeq) return 'That move revealed hidden information, so it cannot be undone.';
  return null;
}

async function undo(host: GameHost, rec: MatchRecord, seat: SeatId): Promise<ActResult> {
  const blocker = undoBlocker(rec, seat);
  if (blocker) return { ok: false, error: blocker };
  const log = rec.log.slice(0, -1);
  const state = undoState.has(rec) ? undoState.get(rec)! : (await replay(host, rec, log, { mode: 'fast' })).state;
  const barrier = log.reduce((b, e) => (e.reveal || e.revealsHiddenInfo || e.drew ? e.seq : b), 0);
  return { ok: true, rec: { ...rec, seq: log.length ? log.at(-1)!.seq : 0, state, log, revealBarrierSeq: barrier } };
}

const visible = (events: GameEvent[], seat: SeatId | null) =>
  events.filter((e) => !e.visibleTo || (seat !== null && e.visibleTo.includes(seat)));

/** The log as `seat` may read it. */
export const logFor = (entries: LogEntry[], seat: SeatId | null): Frame['log'] =>
  entries.map((e) => {
    const events = visible(e.events, seat);
    if (e.kind !== 'answers') return { seq: e.seq, seat: e.seat, events };
    const named = events.find((ev) => !ev.visibleTo)?.seat;
    const mine = (e.move as unknown as Answered[]).some((a) => a.seat === seat);
    return { seq: e.seq, seat: typeof named === 'string' ? named : '', events, ...(mine ? { mine: true as const } : {}) };
  });

function after(log: LogEntry[], seq: number, limit = log.length) {
  let low = 0, high = log.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (log[mid].seq <= seq) low = mid + 1;
    else high = mid;
  }
  return log.slice(low, low + limit);
}

/** Trusted host API. Never accept a permission directly from a client. No raw moves or seeds. */
export function logSlice(rec: MatchRecord, viewer: ViewerPermission, afterSeq = 0, limit = 100): Frame['log'] {
  if (![afterSeq, limit].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new RangeError('Invalid log range');
  const entries = after(rec.log, afterSeq, limit);
  if (viewer === 'spectator-omniscient' || viewer === 'replay-postgame') {
    return entries.map(({ seq, seat, events }) => ({ seq, seat, events }));
  }
  if (viewer === 'spectator-redacted') return logFor(entries, null);
  if (typeof viewer === 'object') {
    if (!rec.seats.includes(viewer.seat)) throw new RangeError('Invalid seat');
    return logFor(entries, viewer.seat);
  }
  if (!Number.isInteger(viewer) || viewer < 0 || viewer >= rec.seats.length) throw new RangeError('Invalid seat');
  return logFor(entries, rec.seats[viewer]);
}

/** Builds a `Frame` from an already-fetched `host.view` result for `rec.state`. */
export function frameFromView(
  rec: MatchRecord,
  seat: SeatId | null,
  v: HostView,
  opts?: { logAfterSeq?: number; turnDeadlineMs?: number; serverNowMs?: number; timedOutSeats?: SeatId[]; seatNames?: Record<SeatId, string>; figures?: Record<SeatId, FigureId> },
): Frame {
  const entries = after(rec.log, opts?.logAfterSeq ?? 0);
  const answered = !!v.asking && seat !== null && !!rec.held?.[seat];
  const free = !v.asking || (seat !== null && !answered && v.choosing!.includes(seat));
  return {
    seq: rec.seq,
    version: rec.version,
    seat,
    seats: rec.seats,
    bots: rec.bots,
    ...(rec.botDifficulty ? { botDifficulty: rec.botDifficulty } : {}),
    ...(opts?.seatNames && Object.keys(opts.seatNames).length ? { seatNames: { ...opts.seatNames } } : {}),
    ...(opts?.figures && Object.keys(opts.figures).length ? { figures: { ...opts.figures } } : {}),
    // Each seat learns whether it must answer itself, and nothing of the others.
    activeSeats: free ? v.activeSeats : v.activeSeats.filter((s) => s !== seat),
    ...(v.asking ? { asking: true as const } : {}),
    ...(answered ? { answered: true as const } : {}),
    ...(opts?.timedOutSeats?.length ? { timedOutSeats: opts.timedOutSeats } : {}),
    view: v.view,
    legalMoves: free ? v.legalMoves : [],
    // Allowlist the public fields, so nothing else a game puts on its ballot (moves, tallies) reaches the table.
    ...(v.tableBallot ? { tableBallot: {
      key: sha256Hex(canonicalJson({ seq: rec.seq, view: v.view, ballot: v.tableBallot } as Json)),
      title: v.tableBallot.title,
      choices: v.tableBallot.choices.map(({ label }) => ({ label })),
    } } : {}),
    ...(v.teams ? { teams: Object.fromEntries(rec.seats.flatMap((s) => (typeof v.teams![s] === 'string' ? [[s, v.teams![s]]] : []))) } : {}),
    ...(teamTalk(v, rec.seats, seat) ? { teamChat: true as const } : {}),
    log: logFor(entries, seat),
    canUndo: !v.outcome && !v.asking && undoBlocker(rec, seat) === null,
    // Admission refuses a game that says the table won when only some of it did. One that slips past shows the winners it named.
    outcome: togetherHolds(v.outcome, rec.seats) ? v.outcome : { ...v.outcome!, together: undefined },
    ...(opts?.turnDeadlineMs !== undefined ? { turnDeadlineMs: opts.turnDeadlineMs } : {}),
    ...(opts?.serverNowMs !== undefined ? { serverNowMs: opts.serverNowMs } : {}),
  };
}

/** The only thing a seat or spectator ever receives about a match. */
export async function frameFor(
  host: GameHost,
  rec: MatchRecord,
  seat: SeatId | null,
  opts?: { logAfterSeq?: number; turnDeadlineMs?: number; serverNowMs?: number; timedOutSeats?: SeatId[]; seatNames?: Record<SeatId, string>; figures?: Record<SeatId, FigureId> },
): Promise<Frame> {
  return frameFromView(rec, seat, await host.view(rec.state, seat), opts);
}

/** A legal move chosen by the game's bot for `seat`, seeded so replays and reruns agree. */
export async function botMove(host: GameHost, rec: MatchRecord, seat: SeatId, difficulty?: BotDifficulty): Promise<Json> {
  return host.bot(rec.state, seat, botSeed(rec.seed, rec.seq + 1), difficulty ?? rec.botDifficulty ?? 'normal');
}

/** Moves bot seats until a human must act or the game ends, returning the final `Status` for `rec.state`. */
export async function playBotsWithStatus(
  host: GameHost,
  rec: MatchRecord,
  maxMoves = 100_000,
  initialStatus?: Status,
  /** Hears the match after each bot's move, in order. */
  onMove?: (rec: MatchRecord) => void,
): Promise<{ rec: MatchRecord; status: Status }> {
  let status = initialStatus;
  for (let i = 0; i < maxMoves; i++) {
    const current = status ?? await host.status(rec.state);
    status = undefined;
    if (current.asking) {
      const next = await answerForced(host, rec, current);
      if (next === rec) return { rec, status: current };
      rec = next;
      onMove?.(rec);
      continue;
    }
    const seat = current.outcome ? undefined : current.activeSeats.find((s) => rec.bots.includes(s));
    if (!seat) return { rec, status: current };
    const res = await act(host, rec, seat, { kind: 'move', move: await botMove(host, rec, seat) }, [], current);
    if (!res.ok) throw new Error(`bot ${seat} chose a refused move at seq ${rec.seq + 1}: ${res.error}`);
    rec = res.rec;
    onMove?.(rec);
  }
  throw new Error(`bots made ${maxMoves} moves without the game ending`);
}

/** Moves bot seats until a human must act or the game ends. Throws if a bot's move is refused. */
export async function playBots(host: GameHost, rec: MatchRecord, maxMoves = 100_000): Promise<MatchRecord> {
  return (await playBotsWithStatus(host, rec, maxMoves)).rec;
}

/** Rebuilds the state from seed + version + log. Throws if any logged move no longer applies. */
export async function replay(host: GameHost, init: MatchInit, log: LogEntry[], options: {
  /** Only skip validation for trusted history. new-action validates the last entry. */
  mode?: 'strict' | 'new-action' | 'fast';
  onStep?: (step: { index: number; seq: number; state: Json }) => void;
} = {}): Promise<{ state: Json; hash: string }> {
  let state = await host.setup(init.seats, setupSeed(init.seed), init.options);
  for (const [index, e] of log.entries()) {
    const trusted = options.mode === 'fast' || (options.mode === 'new-action' && index < log.length - 1);
    state = await applyEntry(host, state, init.seed, e, trusted);
    options.onStep?.({ index, seq: e.seq, state });
  }
  return { state, hash: stateHash(state) };
}

/** Play a compact prefix or fork an existing scenario without changing its record. */
export async function scenario(host: GameHost, start: MatchInit | MatchRecord, prefix: readonly (readonly [SeatId, Json])[]): Promise<MatchRecord> {
  let rec = 'log' in start ? start : await startMatch(host, start);
  for (const [index, [seat, move]] of prefix.entries()) {
    const result = await act(host, rec, seat, { kind: 'move', move });
    if (!result.ok) throw new Error(`Scenario action ${index + 1} by ${seat}: ${result.error}`);
    rec = result.rec;
  }
  return rec;
}
