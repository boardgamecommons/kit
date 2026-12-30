// The Board Game Commons rules contract (PRD C-1) and the wire protocol between client and room.
// Game code is pure: no I/O, no clocks, no Math.random. The kernel owns seats, seeds and views.

import type { PhysicalIntent } from './actions.ts';
import type { FigureId } from './figures.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type SeatId = string;

export const BOT_DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type BotDifficulty = (typeof BOT_DIFFICULTIES)[number];

/** A structured log event. `type` is an i18n key; no HTML anywhere. */
export interface GameEvent {
  type: string;
  /** Optional plain-text log entry, following the mover's name. */
  summary?: string;
  /** Inherits this event’s visibility. */
  intents?: PhysicalIntent[];
  /** Seats allowed to see this event. Omitted means everyone, spectators and replays included. */
  visibleTo?: SeatId[];
  [key: string]: Json | undefined;
}

export interface Rng {
  rngFor?(purpose: string): Rng;
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform integer in [0, n). */
  int(n: number): number;
  /** A shuffled copy. */
  shuffle<T>(items: readonly T[]): T[];
}

export type OptionValue = boolean | number | string;
/** An option's value by its id. */
export type OptionValues = { [id: string]: OptionValue };

/** A choice a table makes before it starts. Labels are what players read, so keep them to a name. */
export type GameOption = {
  id: string;
  label: string;
  /** The seat counts that may change it, such as `[7, 8]`. Omitted means all of them. */
  seats?: number[];
} & (
  | { kind: 'switch'; default: boolean }
  /** Whole numbers from `min` to `max`, `step` apart (1 when omitted). */
  | { kind: 'range'; min: number; max: number; step?: number; default: number }
  | { kind: 'choice'; choices: { value: string; label: string }[]; default: string }
);

/** An option a table changed from its default. `text` is the value as players read it. */
export type ChangedOption = { id: string; label: string; value: OptionValue; text: string };

export interface SetupCtx {
  seats: readonly SeatId[];
  rng: Rng;
  /** Every option in `Game.options`, checked, with defaults filled in. Absent when the game declares none. */
  options?: OptionValues;
}

export type MoveResult<S> =
  | { ok: true; state: S; events: GameEvent[]; /** true when the move revealed hidden information */ reveal?: boolean; revealsHiddenInfo?: boolean }
  | { ok: false; /** plain-text reason a player can read (T-4) */ error: string };

export interface Outcome {
  /** Every seat that won. A team that wins has all its seats here; a table that wins together has everyone, and one that loses together nobody. */
  winners: SeatId[];
  scores?: Record<SeatId, number>;
  /** A score for each team, by the names `teams` gives. */
  teamScores?: Record<string, number>;
  /** The whole table played against the game: whether it won, and the level it reached, out of `levels` when there is a last one. */
  together?: { won: boolean; level?: number; levels?: number };
}

export type TableBallot<M extends Json = Json> = {
  title: string;
  choices: { label: string; move: M }[];
};

/** What a spectator frame shows of a TableBallot. Moves stay on the host; `key` names the exact public table it was offered on. */
export type PublicBallot = { key: string; title: string; choices: { label: string }[] };

export interface Game<S extends Json = Json, M extends Json = Json, V extends Json = Json> {
  id: string;
  name: string;
  minSeats: number;
  maxSeats: number;
  /** What a table may choose before it starts. The kernel checks the choices and hands them to `setup`. */
  options?: GameOption[];
  /** Set false when the seed or action log must stay private after the match ends. */
  publicReplay?: boolean;
  /** Public choices for a simultaneous ballot, or null outside the voting phase. */
  tableBallot?(state: S): TableBallot<M> | null;
  /** Per-phase turn time limit in seconds, or null to pause the clock. Omit to use the table's turnSeconds. */
  turnSecondsFor?(state: S): number | null;
  /** Optional phase key for the turn clock; partial simultaneous moves with the same key keep the running deadline. */
  phaseKey?(state: S): string | null;
  setup(ctx: SetupCtx): S;
  /** Seats that may move now. Empty when the game is over. */
  activeSeats(state: S): SeatId[];
  /** For a question put to several seats at once when who could say yes is a secret, such as who may claim a discard. While it is true every
   * active seat is asked, and must be: one with nothing to choose has exactly one legal move, such as a pass. So a game asks after every
   * discard, and not only when somebody could take it. The room holds the answers and tells nobody of them until all are in. Then it plays
   * them together, in the order of `activeSeats`, as one entry of the log. A seat's answer must be legal whatever the others say. */
  asking?(state: S): boolean;
  getLegalMoves(state: S, seat: SeatId): M[];
  /** For moves too many to list, such as a flick at any angle: whether `seat` may make one that `getLegalMoves` left out. `getLegalMoves` then
   * returns a sample, at least one whenever the seat is active, for bots, lessons and random play. `view` is what `projectView` gives the seat,
   * so this answer can't tell the player anything hidden; the reason for a refusal is still `applyMove`'s `error`, which must say only what
   * the seat can see. `applyMove` has to play whatever this allows. The move comes from the player unchecked and goes into the log as it is: check
   * every field, and refuse one with a field you don't know. Only `true` allows it. A listed move is never asked about. */
  allowsMove?(view: V, seat: SeatId, move: Json): boolean;
  applyMove(state: S, seat: SeatId, move: M, rng: Rng): MoveResult<S>;
  /** What `seat` may see; `null` is a spectator. Called on every outbound payload. */
  projectView(state: S, seat: SeatId | null): V;
  /** Assert in fuzz that unseen changes cannot influence this bot. */
  fairBot?: boolean;
  computeBotMove(state: S, seat: SeatId, rng: Rng, difficulty?: BotDifficulty): M;
  /** The state after `seat` leaves for good (a bot takes over or the seat is skipped). */
  handleAbandon(state: S, seat: SeatId): S;
  outcome(state: S): Outcome | null;
  /** Leak-fuzzer hook: string tokens hidden from `viewer` in this state (card ids in other hands, deck order). */
  secretsFor?(state: S, viewer: SeatId | null): string[];
  /** The team each seat plays for, by the name players read, such as `{ s0: 'Red', s1: 'Blue' }`. Everyone sees it, spectators too: while sides
   * are secret, leave those seats out. Omit it in a game without teams. */
  teams?(state: S): Record<SeatId, string>;
  /** Seats that may write to their team alone just now. Omit it where partners may not talk in private, as in most partnership card games. */
  teamChat?(state: S): SeatId[];
  /** Intended audiences for tokens shared privately. Spectators are never in a private audience. */
  secretAudiences?(state: S): Record<string, SeatId[]>;
}

/** One accepted action, append-only. */
export interface LogEntry {
  seq: number;
  /** '' for 'answers', which several seats gave. */
  seat: SeatId;
  /** 'move' when omitted (backward-compatible with existing logs). An entry of 'answers' closes a question (Game.asking), and its `move` is every
   * seat's answer, as `{ seat, move, clientMoveId? }`. */
  kind?: 'move' | 'abandon' | 'answers';
  move: Json;
  events: GameEvent[];
  reveal: boolean;
  revealsHiddenInfo?: boolean;
  /** The rules used the kernel's `rng` for this move, so undo can't cross it. Absent on a move that didn't, and on one from an older Kit. */
  drew?: true;
  /** Client-chosen id, so a resent move after a reconnect is applied once (T-5). */
  clientMoveId?: string;
}

/** One seat's answer to a question still open (Game.asking). */
export interface HeldAnswer {
  move: Json;
  clientMoveId?: string;
  /** Why it was given, such as a time-out. Only its own seat is told. */
  events?: GameEvent[];
}

/** Everything a room persists. Never sent to a client: it holds the seed and the full state. */
export interface MatchRecord {
  version: string; // gameId@semver+sha256
  seats: SeatId[];
  bots: SeatId[];
  botDifficulty?: BotDifficulty;
  seed: string; // server secret, 256-bit hex
  /** Every option's value. Absent for a game with no options, and at tables older than options. */
  options?: OptionValues;
  seq: number;
  state: Json;
  log: LogEntry[];
  /** Highest seq whose move revealed hidden information or drew on chance. Undo cannot cross it (T-3). */
  revealBarrierSeq: number;
  /** Answers to the question that is open. Nobody but its own seat may learn that one is here. */
  held?: Record<SeatId, HeldAnswer>;
  /** The question stays open even when every answer is in, until its room says otherwise: somebody has just given up a seat, and closing now
   * would tell whether that seat had a choice. */
  hold?: true;
}

/** The per-seat payload a client receives. Built only from projectView and visible events. */
export interface Frame {
  seq: number;
  version: string;
  seat: SeatId | null;
  seats: SeatId[];
  bots: SeatId[];
  botDifficulty?: BotDifficulty;
  /** Optional display names per seat (nicknames from the room). Never passed to game rules. */
  seatNames?: Record<SeatId, string>;
  /** The figures players chose (figureOf gives every other seat's). Left out when nobody has chosen. Never passed to game rules. */
  figures?: Record<SeatId, FigureId>;
  activeSeats: SeatId[];
  /** A question is open whose answerers are a secret (Game.asking): `activeSeats` holds everyone asked, and this seat only while it has a choice
   * still to make. */
  asking?: true;
  /** This seat's own answer has arrived and waits for the others. */
  answered?: true;
  /** Human seats that have missed a turn clock and may be expelled into a bot. */
  timedOutSeats?: SeatId[];
  view: Json;
  legalMoves: Json[];
  tableBallot?: PublicBallot;
  /** Each seat's team, in a game with teams. The same for everyone. */
  teams?: Record<SeatId, string>;
  /** This seat may write to its team alone now. */
  teamChat?: true;
  /** For the answers to a question (Game.asking), `seat` is the one their first public event names, or '' when there is none. `mine` says that this
   * seat was asked. */
  log: { seq: number; seat: SeatId; events: GameEvent[]; mine?: true }[];
  canUndo: boolean;
  outcome: Outcome | null;
  turnDeadlineMs?: number;
  serverNowMs?: number;
  /** The number of the room's last action, on a player's frame. A move sent with it is dropped if the seat has acted since. */
  rev?: number;
}

export type Action = { kind: 'move'; move: Json; clientMoveId?: string } | { kind: 'undo' } | { kind: 'abandon' };

export const REACTION_IDS = ['thumbs-up', 'suspicious', 'clap', 'laugh', 'shrug', 'alert'] as const;
export type ReactionId = (typeof REACTION_IDS)[number];

export const CHAT_MAX_LENGTH = 280;
export const CHAT_HISTORY_LIMIT = 100;

/** One out-of-band table chat message. Stored outside MatchRecord so it never affects replay hashes. */
/** What a message says of its voice note. The recording is fetched apart from it, by the message's id. */
export interface ChatVoice {
  seconds: number;
  /** How loud it is along the way, 0 to 1: at most VOICE_LEVELS_LIMIT of them. */
  levels: readonly number[];
  /** What was said, in order. Null is a word that was refused: the note has a scream there, and nothing here says what the word was. */
  words: readonly (string | null)[];
  /** When each scream starts and ends, in seconds. */
  screams: readonly (readonly [number, number])[];
}
export const VOICE_LEVELS_LIMIT = 64;

export interface ChatMessage {
  id: string;
  seat: SeatId;
  /** Of a voice note, the words alone. */
  text: string;
  ts: number;
  /** Set on a voice note while the host still has its recording. */
  voice?: ChatVoice;
  /** Set on a message only this team was sent. */
  team?: string;
}

export interface ReactionEvent {
  id: string;
  seat: SeatId;
  reaction: ReactionId;
  ts: number;
}

/** What a table's host has set for its chat. A connection that hears nothing has the usual: filter on, not locked, words allowed. */
export interface ChatSettings {
  /** Names and messages holding a word on the host's list are refused. */
  filter: boolean;
  /** The filter can't be turned off: strangers can sit here. */
  filterLocked: boolean;
  /** Only quick reactions, no messages. */
  reactionsOnly: boolean;
  /** This host takes voice notes. Left out by one that doesn't. */
  voice?: true;
}

/** Where a player's finger is. Seats see the table from their own sides, so it is on a thing by the name that thing has on every screen, or
 * a place on the bare table measured from the player's own side, where 1 is the edge. */
export type Touch = { on: string } | { x: number; y: number };

/** What a player does with a hand on the table. A touch of null takes the hand away. `raise` asks for a high five from anyone but
 * the seats this player `hides`, and `nudge` reminds the player who is due to move. `power` is how hard the table is shaken, 0.35 to 1. */
export type HandMoment =
  | { t: 'touch'; at: Touch | null }
  | { t: 'knock'; at: Touch }
  | { t: 'wave' }
  | { t: 'raise'; hides?: SeatId[] }
  | { t: 'shake'; power: number }
  | { t: 'nudge'; to: SeatId };

/** What the table is told of it. Every screen makes the same rattle from `seed`. Two hands up at once are a high five. */
export type HandShown = Exclude<HandMoment, { t: 'shake' | 'raise' }> | { t: 'raise' } | { t: 'shake'; power: number; seed: number } | { t: 'five'; with: SeatId };

/** A seated player who isn't looking: their page is hidden, or no page of theirs is connected. */
export type Absence = 'away' | 'offline';

// Wire protocol, JSON over one WebSocket per seat.
export type ClientMessage =
  | { t: 'move'; move: Json; clientMoveId: string; rev?: number }
  | { t: 'undo'; rev?: number }
  | { t: 'sync' }
  | { t: 'abandon' }
  | { t: 'chat'; text: string; clientMessageId: string; /** Only to the sender's team. */ to?: 'team' }
  | { t: 'reaction'; reaction: ReactionId }
  | { t: 'figure'; figure: FigureId }
  /** Whether this page is on show. A connection that never says so is. */
  | { t: 'presence'; status: 'here' | 'away' }
  | HandMoment;

/** `slow`: take your time, with a day or so for a turn. */
export type Pace = 'live' | 'slow';

export interface LobbyState {
  version: string;
  seat: SeatId | null;
  seats: SeatId[];
  bots: SeatId[];
  seatNames: Record<SeatId, string>;
  figures?: Record<SeatId, FigureId>;
  turnSeconds?: number;
  /** Set at a table made for whoever arrives next. A seat given up there is open again, and chat waits for the match. */
  pace?: Pace;
  /** Who may start the match now, where that isn't whoever has the first seat no bot has. Null while nobody is seated. */
  host?: SeatId | null;
}

export type ServerMessage =
  /** `dropped`: this move came too late, because the same seat had acted in another browser. */
  | { t: 'frame'; frame: Frame; logFromSeq?: number; dropped?: string }
  | { t: 'lobby'; lobby: LobbyState }
  | { t: 'error'; error: string; clientMoveId?: string; clientMessageId?: string }
  | { t: 'revoked'; reason: string; kind?: 'withdrawn' | 'bot_takeover' | /** Somebody else may have the seat: the match had not started. */ 'released' }
  | { t: 'chat'; message: ChatMessage }
  | { t: 'chat-history'; messages: ChatMessage[] }
  | { t: 'chat-settings'; settings: ChatSettings }
  | { t: 'reaction'; event: ReactionEvent }
  /** Everyone who came to the table and isn't looking at it now. A connection that hears nothing has nobody to name. */
  | { t: 'presence'; absent: Record<SeatId, Absence> }
  /** What a player's hand did. Passed on and never kept. The player hears their own `raise`, `shake`, `five` and `nudge` too: only the room
   * knows whether they happened. */
  | { t: 'hand'; seat: SeatId; hand: HandShown }
  /** Not now: this player may try again in `ms`, or, when that is 0, not this turn. */
  | { t: 'rest'; what: 'raise' | 'shake' | 'nudge'; ms: number }
  | { t: 'rematch'; tableId: string; initiatedBy: string; /** Everyone was moved round one seat. */ swapped?: boolean };
