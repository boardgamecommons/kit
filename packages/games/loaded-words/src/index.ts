// Loaded Words: two teams, one table of nine words, and a pair of scales each. The other team loads one pan, and your weigher answers on
// the other. Pure rules: state is plain JSON.
import type { Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { teams, type Teams } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { BOARD, POINTS, TARGET, TEAMS, TRAY } from './score.ts';
import { wordAt, wordsFor, type Grade, type Spelling } from './words.ts';

const OPTIONS: GameOption[] = [
  { id: 'words', label: 'Words', kind: 'choice', choices: [{ value: 'easy', label: 'Things' }, { value: 'mixed', label: 'Things and life' }, { value: 'hard', label: 'Ideas too' }], default: 'mixed' },
  { id: 'spelling', label: 'Spelling', kind: 'choice', choices: [{ value: 'au', label: 'Australian' }, { value: 'us', label: 'American' }], default: 'au' },
];

/** Which way the scales tip: below 0 to the word the other team loaded, above 0 to the weigher's own. 2 is hard down. */
export type Tip = -2 | -1 | 1 | 2;
export type Weighing = { load: string; answer: string; tip: Tip };
export type Phase = 'load' | 'weigh' | 'name' | 'over';
export type Move = { kind: 'load'; word: string } | { kind: 'weigh'; word: string; tip: Tip } | { kind: 'name'; word: string };
/** A team's scales: every weighing of the word it looks for now, and what the other team has just loaded. */
export type Side = { weighings: Weighing[]; load: string | null; weigher: string; loader: string };
/** How a team's round ended. `word` is the secret once it is known: they named it, or missed it three times. */
export type Result = { named: string; right: boolean; points: number; word: string | null };
export type Card = { word: string; /** Teams that named it and were wrong. */ off: string[] };
export type State = {
  teams: Teams;
  seats: string[];
  round: number;
  phase: Phase;
  board: Card[];
  /** Each team's secret, as `Brass:kettle`, so that it is never mistaken for the word lying in front of everyone. */
  marks: { [team: string]: string };
  trays: { [team: string]: string[] };
  pile: string[];
  /** Words that have been weighed or found, for the next pile. */
  used: string[];
  sides: { [team: string]: Side };
  votes: { [seat: string]: string };
  /** How many secrets each team has finished with. */
  done: { [team: string]: number };
  scores: { [team: string]: number };
  last: { [team: string]: Result } | null;
};
export type View = Omit<State, 'marks' | 'trays' | 'pile' | 'used' | 'done'> & { tray: string[]; mark: string | null };

const fail = (error: string): MoveResult<State> => ({ ok: false, error });
const other = (team: string) => (team === TEAMS[0] ? TEAMS[1] : TEAMS[0]);
const secret = (st: State, team: string) => st.marks[team].slice(team.length + 1);
const both = <T>(f: (team: string) => T): { [team: string]: T } => Object.fromEntries(TEAMS.map((t) => [t, f(t)]));
const sideOf = (st: { teams: Teams; seats: string[] }, team: string) => st.seats.filter((s) => st.teams[s] === team);

/** Who weighs and who loads. The scales pass on with each new secret; loading goes round the rest of the team, a round each. */
function roles(st: { teams: Teams; seats: string[] }, team: string, done: number, round: number): { weigher: string; loader: string } {
  const all = sideOf(st, team);
  const weigher = all[done % all.length];
  const rest = all.filter((s) => s !== weigher);
  return { weigher, loader: rest[(round - 1) % rest.length] };
}

/** Takes the next word. When the pile is out the used words are shuffled into a new one: everybody has seen the order they were played in. */
function draw(pile: string[], used: string[], rng: Rng): string {
  if (!pile.length) pile.push(...rng.shuffle(used.splice(0)));
  return pile.shift()!;
}

/** A secret for `team`: any word on the table but the other team's. */
function mark(board: Card[], team: string, theirs: string | null, rng: Rng): string {
  const open = board.filter((c) => c.word !== theirs);
  return `${team}:${open[rng.int(open.length)].word}`;
}

function setup(seats: readonly SeatId[], grade: Grade, spelling: Spelling, rng: Rng): State {
  const pile = rng.shuffle(wordsFor(grade).map((id) => wordAt(id, spelling)));
  const who = { teams: teams.split(seats, TEAMS), seats: [...seats] };
  const board = pile.splice(0, BOARD).map((word) => ({ word, off: [] }));
  const trays = both(() => pile.splice(0, TRAY));
  const first = mark(board, TEAMS[0], null, rng);
  const marks = { [TEAMS[0]]: first, [TEAMS[1]]: mark(board, TEAMS[1], first.slice(TEAMS[0].length + 1), rng) };
  return {
    ...who, round: 1, phase: 'load', board, marks, trays, pile, used: [],
    sides: both((t) => ({ weighings: [], load: null, ...roles(who, t, 0, 1) })),
    votes: {}, done: both(() => 0), scores: both(() => 0), last: null,
  };
}

const active = (st: State): string[] =>
  st.phase === 'load' ? TEAMS.filter((t) => st.sides[other(t)].load === null).map((t) => st.sides[t].loader)
  : st.phase === 'weigh' ? TEAMS.filter((t) => st.sides[t].load !== null).map((t) => st.sides[t].weigher)
  : st.phase === 'name' ? st.seats.filter((s) => s !== st.sides[st.teams[s]].weigher && !(s in st.votes))
  : [];

/** The word most of a team named. The loader's settles a tie. */
function named(st: State, team: string): string {
  const said = sideOf(st, team).filter((s) => s in st.votes).map((s) => st.votes[s]);
  const count = (w: string) => said.filter((x) => x === w).length;
  const most = Math.max(...said.map(count));
  const lead = st.votes[st.sides[team].loader];
  return count(lead) === most ? lead : said.find((w) => count(w) === most)!;
}

/** Everyone has named a word: score both teams, replace what was found, deal the trays up and start the next round. */
function endRound(st: State, events: GameEvent[], rng: Rng): State {
  const [pile, used] = [[...st.pile], [...st.used]];
  const last = both((team): Result => {
    const word = named(st, team);
    const tries = st.sides[team].weighings.length;
    const right = word === secret(st, team);
    return { named: word, right, points: right ? POINTS[tries - 1] : 0, word: right || tries === POINTS.length ? secret(st, team) : null };
  });
  for (const team of TEAMS) events.push({ type: 'loaded-words.named', team, ...last[team], tries: st.sides[team].weighings.length });
  const scores = both((t) => st.scores[t] + last[t].points);
  const [a, b] = TEAMS.map((t) => scores[t]);
  if (Math.max(a, b) >= TARGET && a !== b) {
    events.push({ type: 'loaded-words.over', team: a > b ? TEAMS[0] : TEAMS[1], scores });
    return { ...st, phase: 'over', scores, last };
  }
  const finished = TEAMS.filter((t) => last[t].word !== null);
  const gone = finished.map((t) => last[t].word!);
  const board = st.board.map(({ word, off }) => {
    if (gone.includes(word)) return { word: draw(pile, used, rng), off: [] };
    // A team that starts on a new secret starts with every word open.
    const still = off.filter((t) => !finished.includes(t as (typeof TEAMS)[number]));
    const wrong = TEAMS.filter((t) => last[t].word === null && last[t].named === word);
    return { word, off: [...still, ...wrong] };
  });
  const trays = both((t) => [...st.trays[t]]);
  for (const t of TEAMS) while (trays[t].length < TRAY) trays[t].push(draw(pile, used, rng));
  // After the trays are filled, so that a word still on show as this round's answer is never in one.
  used.push(...gone, ...finished.flatMap((t) => st.sides[t].weighings.flatMap((w) => [w.load, w.answer])));
  const marks = { ...st.marks };
  for (const t of finished) marks[t] = mark(board, t, marks[other(t)].slice(other(t).length + 1), rng);
  const done = both((t) => st.done[t] + Number(last[t].word !== null));
  const round = st.round + 1;
  return {
    ...st, round, phase: 'load', board, marks, trays, pile, used, votes: {}, done, scores, last,
    sides: both((t) => ({ weighings: last[t].word === null ? st.sides[t].weighings : [], load: null, ...roles(st, t, done[t], round) })),
  };
}

const TIPS: readonly Tip[] = [-2, -1, 1, 2];

function legalMoves(st: State, seat: SeatId): Move[] {
  if (!active(st).includes(seat)) return [];
  const team = st.teams[seat];
  if (st.phase === 'load') return st.trays[team].map((word) => ({ kind: 'load', word }));
  if (st.phase === 'weigh') return st.trays[team].flatMap((word) => TIPS.map((tip): Move => ({ kind: 'weigh', word, tip })));
  return st.board.filter((c) => !c.off.includes(team)).map((c) => ({ kind: 'name', word: c.word }));
}

// A word on the scales can't be taken back. Its team has seen it, so a second weighing would be a second clue.
function applyMove(st: State, seat: SeatId, move: Move, rng: Rng): MoveResult<State> {
  if (st.phase === 'over') return fail('The game is over.');
  const team = st.teams[seat];
  if (team === undefined) return fail('You are not seated at this table.');
  const m = (move ?? {}) as { kind?: unknown; word?: unknown; tip?: unknown };
  const { weigher, loader } = st.sides[team];
  if (!['load', 'weigh', 'name'].includes(m.kind as string)) return fail('Load a word, weigh one, or name one.');
  if (typeof m.word !== 'string') return fail('Choose a word.');
  const word = m.word;
  if (m.kind !== st.phase) return fail(st.phase === 'load' ? 'The scales are being loaded.' : st.phase === 'weigh' ? 'The weighers are answering.' : 'It is time to name a word.');
  if (m.kind === 'load') {
    if (seat !== loader) return fail('Someone else on your team loads this round.');
    if (st.sides[other(team)].load !== null) return fail('You have loaded a word already.');
    if (!st.trays[team].includes(word)) return fail('That word is not in your tray.');
    const sides = { ...st.sides, [other(team)]: { ...st.sides[other(team)], load: word } };
    const next = { ...st, sides, trays: { ...st.trays, [team]: st.trays[team].filter((w) => w !== word) } };
    return { ok: true, state: { ...next, phase: TEAMS.every((t) => sides[t].load !== null) ? 'weigh' : 'load' }, events: [{ type: 'loaded-words.load', seat, team, word }], reveal: true };
  }
  if (m.kind === 'weigh') {
    if (seat !== weigher) return fail('Only the weigher touches the scales.');
    const load = st.sides[team].load;
    if (load === null) return fail('You have weighed already.');
    if (!st.trays[team].includes(word)) return fail('That word is not in your tray.');
    if (!TIPS.includes(m.tip as Tip)) return fail('Tip the scales one way or the other.');
    const tip = m.tip as Tip;
    const sides = { ...st.sides, [team]: { ...st.sides[team], load: null, weighings: [...st.sides[team].weighings, { load, answer: word, tip }] } };
    const next = { ...st, sides, trays: { ...st.trays, [team]: st.trays[team].filter((w) => w !== word) } };
    return { ok: true, state: { ...next, phase: TEAMS.every((t) => sides[t].load === null) ? 'name' : 'weigh' }, events: [{ type: 'loaded-words.weigh', seat, team, load, answer: word, tip }], reveal: true };
  }
  if (seat === weigher) return fail('You know the word, so your team names it.');
  if (seat in st.votes) return fail('You have named a word already.');
  const card = st.board.find((c) => c.word === word);
  if (!card) return fail('That word is not on the table.');
  if (card.off.includes(team)) return fail('Your team has tried that word.');
  const next: State = { ...st, votes: { ...st.votes, [seat]: word } };
  const events: GameEvent[] = [{ type: 'loaded-words.vote', seat, team, word }];
  if (active(next).length) return { ok: true, state: next, events };
  return { ok: true, state: endRound(next, events, rng), events, reveal: true };
}

const loadedWords: Game<State, Move, View> = {
  id: 'loaded-words',
  name: 'Loaded Words',
  minSeats: 4,
  maxSeats: 10,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length < 4 || seats.length > 10) throw new Error('Loaded Words is for 4 to 10 players.');
    return setup(seats, (options?.words as Grade) ?? 'mixed', (options?.spelling as Spelling) ?? 'au', rng);
  },
  activeSeats: active,
  phaseKey: (st) => `${st.round}:${st.phase}`,
  getLegalMoves: legalMoves,
  applyMove,
  projectView(st, seat) {
    const { marks, trays, pile: _pile, used: _used, done: _done, ...open } = st;
    const team = seat === null ? undefined : st.teams[seat];
    return { ...open, tray: team ? trays[team] : [], mark: team && st.phase !== 'over' && st.sides[team].weigher === seat ? marks[team] : null };
  },
  computeBotMove: (st, seat, rng) => chooseMove(loadedWords.projectView(st, seat), seat, rng),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    const [a, b] = TEAMS;
    return teams.outcome(st.teams, [st.scores[a] > st.scores[b] ? a : b], st.scores);
  },
  teams: (st) => st.teams,
  // A weigher knows the word, so what they may say is what they put on the scales.
  teamChat: (st) => (st.phase === 'over' ? [] : st.seats.filter((s) => s !== st.sides[st.teams[s]].weigher)),
  secretsFor(st, viewer) {
    const team = viewer === null ? undefined : st.teams[viewer];
    return [
      ...TEAMS.filter((t) => st.phase !== 'over' && st.sides[t].weigher !== viewer).map((t) => st.marks[t]),
      ...TEAMS.filter((t) => t !== team).flatMap((t) => st.trays[t]),
      // The next few to be drawn stand for the pile: all of it is left out of every view.
      ...st.pile.slice(0, 20),
    ];
  },
  secretAudiences: (st) => ({
    ...Object.fromEntries(TEAMS.flatMap((t) => st.trays[t].map((w) => [w, sideOf(st, t)]))),
    ...(st.phase === 'over' ? {} : Object.fromEntries(TEAMS.map((t) => [st.marks[t], [st.sides[t].weigher]]))),
  }),
};

export default loadedWords;
