// A tutorial teaches a game by playing it: a fixed seed, scripted moves for the other seats, and steps that each say one thing.
// It is data beside the game (`tutorial.json`), so nothing here knows any game. A lesson is a tutorial being played.
import { act, answerForced, frameFor, startMatch, type GameHost } from './index.ts';
import { canonicalJson, jsonEqual, stateHash } from './rng.ts';
import type { Frame, Json, MatchRecord, OptionValues, SeatId } from './types.ts';

export interface TutorialStep {
  /** What the learner reads: a sentence or two, as plain text. */
  text: string;
  /** Ids of what the text is about, as the game's UI names the things on its table. */
  point?: string[];
  /** What to point at once the learner asks to be shown, when `point` alone leaves them to work it out. */
  show?: string[];
  /** Moves the other seats make before this step is shown, in order. */
  others?: { seat: SeatId; move: Json }[];
  /** The learner's moves that count, any of which leads on. A move may leave out fields: `{ kind: 'place', x: 2, y: 2 }` counts whichever
   * tile it is. Without any, the step is only read. */
  moves?: Json[];
  /** Said when the learner tries a legal move that doesn't count. */
  instead?: string;
}

export interface Tutorial {
  seats: number;
  /** The learner's seat. Default `s0`. */
  you?: SeatId;
  seed: string;
  options?: OptionValues;
  /** The last one is only read: the lesson ends on it. */
  steps: TutorialStep[];
}

/** A tutorial being played. `step` is the one on show, and the last one means the lesson is over. */
export interface Lesson {
  tutorial: Tutorial;
  rec: MatchRecord;
  step: number;
}

/** Where a published version holds its tutorial. */
export const TUTORIAL_FILE = 'assets/tutorial.json';

export const TUTORIAL_TEXT_MAX = 240;
const STEPS_MAX = 60;
/** A learner's choices multiply, and each way through is played. */
const WAYS_MAX = 256;
const INSTEAD = 'That move is allowed, but this lesson needs the marked one.';
const READ_ON = 'Read this step first, then go on.';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown) => typeof v === 'string' && v.trim() !== '' && v.length <= TUTORIAL_TEXT_MAX;

/** Why this is not a tutorial, in a sentence, or null when it is one. Whether its moves can be played is for `checkTutorial`. */
export function tutorialProblem(raw: unknown): string | null {
  if (!isObject(raw)) return 'tutorial.json must hold an object.';
  const { seats, you = 's0', seed, options, steps } = raw;
  if (!Number.isInteger(seats) || (seats as number) < 1 || (seats as number) > 100) return '"seats" must be the number of seats at the table.';
  const ids = Array.from({ length: seats as number }, (_, i) => `s${i}`);
  if (!ids.includes(you as string)) return `"you" must be one of the table's seats, s0 to s${(seats as number) - 1}.`;
  if (typeof seed !== 'string' || !seed) return '"seed" must be some text, so that every lesson is dealt the same.';
  if (options !== undefined && !isObject(options)) return '"options" must be an object of option values.';
  if (!Array.isArray(steps) || !steps.length || steps.length > STEPS_MAX) return `"steps" must list 1 to ${STEPS_MAX} steps.`;
  for (const [i, s] of steps.entries()) {
    const at = `Step ${i + 1}`;
    if (!isObject(s) || !isText(s.text)) return `${at}: "text" must be 1 to ${TUTORIAL_TEXT_MAX} characters.`;
    for (const field of ['point', 'show']) {
      const ids = s[field];
      if (ids !== undefined && !(Array.isArray(ids) && ids.every((p) => typeof p === 'string' && p))) return `${at}: "${field}" must list ids from the game's table.`;
    }
    if (s.instead !== undefined && !isText(s.instead)) return `${at}: "instead" must be 1 to ${TUTORIAL_TEXT_MAX} characters.`;
    if (s.moves !== undefined && !(Array.isArray(s.moves) && s.moves.length)) return `${at}: "moves" must list at least one move. Leave it out when there is nothing to play.`;
    if (s.others !== undefined && !(Array.isArray(s.others) && s.others.every((o) => isObject(o) && ids.includes(o.seat as string) && o.seat !== you && o.move !== undefined))) return `${at}: "others" must list moves as {seat, move}, for seats other than ${you}.`;
  }
  if ((steps.at(-1) as TutorialStep).moves) return 'The last step must have no "moves": the lesson ends on it.';
  return null;
}

/** Whether `move` is what a step's entry asks for: every field the entry names, and any value for the rest. */
const counts = (wanted: Json, move: Json): boolean =>
  isObject(wanted) && isObject(move) ? Object.entries(wanted).every(([k, v]) => k in move && jsonEqual(v as Json, move[k] as Json)) : jsonEqual(wanted, move);

const learner = (t: Tutorial): SeatId => t.you ?? 's0';

/** Plays what the other seats do as step `step` begins. Throws the rules' own reason when one of their moves is refused. */
async function enter(host: GameHost, tutorial: Tutorial, rec: MatchRecord, step: number): Promise<Lesson> {
  rec = await answerForced(host, rec, await host.status(rec.state), []);
  for (const { seat, move } of tutorial.steps[step].others ?? []) {
    const res = await act(host, rec, seat, { kind: 'move', move });
    if (!res.ok) throw new Error(`Step ${step + 1}: ${seat} can't play ${canonicalJson(move)}. ${res.error}`);
    rec = await answerForced(host, res.rec, await host.status(res.rec.state), []); // the script names only answers that were a choice
  }
  return { tutorial, rec, step };
}

/** Deals the table and opens the first step. */
export async function startLesson(host: GameHost, tutorial: Tutorial, version: string): Promise<Lesson> {
  const seats = Array.from({ length: tutorial.seats }, (_, i) => `s${i}`);
  const rec = await startMatch(host, { version, seats, bots: seats.filter((s) => s !== learner(tutorial)), seed: tutorial.seed, options: tutorial.options });
  return enter(host, tutorial, rec, 0);
}

export const lessonOver = (l: Pick<Lesson, 'tutorial' | 'step'>): boolean => l.step >= l.tutorial.steps.length - 1;

export type LessonResult = { ok: true; lesson: Lesson } | { ok: false; error: string };

/** Goes on from a step that is only read. */
export async function readOn(host: GameHost, l: Lesson): Promise<LessonResult> {
  if (lessonOver(l)) return { ok: false, error: 'The lesson is over.' };
  if (l.tutorial.steps[l.step].moves) return { ok: false, error: 'Play the marked move to go on.' };
  return { ok: true, lesson: await enter(host, l.tutorial, l.rec, l.step + 1) };
}

/** The learner's move. One that the rules refuse gets the rules' own reason, so trying things teaches too. */
export async function playInLesson(host: GameHost, l: Lesson, move: Json, clientMoveId?: string): Promise<LessonResult> {
  const step = l.tutorial.steps[l.step];
  const res = await act(host, l.rec, learner(l.tutorial), { kind: 'move', move, ...(clientMoveId ? { clientMoveId } : {}) });
  if (!res.ok) return res;
  if (res.duplicate) return { ok: true, lesson: l };
  if (!step.moves) return { ok: false, error: lessonOver(l) ? 'The lesson is over.' : READ_ON };
  if (!step.moves.some((m) => counts(m, move))) return { ok: false, error: step.instead ?? INSTEAD };
  // The check has played every listed move that counts. One it never saw must not leave the learner with no way on.
  const sure = step.moves.some((m) => jsonEqual(m, move)) || (await host.view(l.rec.state, learner(l.tutorial))).legalMoves.some((m) => jsonEqual(m, move));
  const next = sure ? await enter(host, l.tutorial, res.rec, l.step + 1) : await enter(host, l.tutorial, res.rec, l.step + 1).catch(() => null);
  if (!next || (!sure && !lessonOver(next) && l.tutorial.steps[next.step].moves && !(await movesOn(host, next)).length)) return { ok: false, error: step.instead ?? INSTEAD };
  return { ok: true, lesson: next };
}

/** The moves that count now: the listed ones, and any the step names exactly that the rules take without listing. */
async function movesOn(host: GameHost, l: Lesson): Promise<Json[]> {
  const [wanted, you] = [l.tutorial.steps[l.step].moves ?? [], learner(l.tutorial)];
  const listed = (await host.view(l.rec.state, you)).legalMoves;
  const out = listed.filter((m) => wanted.some((w) => counts(w, m)));
  for (const w of wanted) if (!out.some((m) => counts(w, m)) && (await act(host, l.rec, you, { kind: 'move', move: w })).ok) out.push(w);
  return out;
}

export interface TutorialCheck {
  ok: boolean;
  steps: number;
  /** How many different tables a learner can end on. */
  endings: number;
  problems: string[];
}

/** Plays a tutorial every way its listed moves and its steps' own allow, on the game's rules as they are now. Every way needs a move that counts, and every entry in
 * `moves` must be playable on some way. `onStep` sees the learner's table at each step, for a test that everything `point` names is there. */
export async function checkTutorial(host: GameHost, raw: unknown, onStep?: (frame: Frame, step: TutorialStep, index: number) => void | Promise<void>): Promise<TutorialCheck> {
  const problem = tutorialProblem(raw);
  if (problem) return { ok: false, steps: 0, endings: 0, problems: [problem] };
  const tutorial = raw as Tutorial;
  const { steps } = tutorial;
  let ways: Lesson[] = [];
  const failed = (...problems: string[]): TutorialCheck => ({ ok: false, steps: steps.length, endings: 0, problems: [...new Set(problems)] });
  try {
    ways = [await startLesson(host, tutorial, 'check')];
    for (const [i, step] of steps.entries()) {
      const at = `Step ${i + 1}`;
      const next = new Map<string, Lesson>();
      const keep = (l: Lesson) => next.set(stateHash(l.rec.state), l);
      const unplayed = new Set(step.moves);
      for (const l of ways) {
        const frame = await frameFor(host, l.rec, learner(tutorial));
        await onStep?.(frame, step, i);
        if (i === steps.length - 1) continue;
        if (!step.moves) {
          keep(await enter(host, tutorial, l.rec, i + 1));
          continue;
        }
        const legal = await movesOn(host, l);
        for (const wanted of step.moves) if (legal.some((m) => counts(wanted, m))) unplayed.delete(wanted);
        if (!legal.length) return failed(`${at}: none of the learner's moves is legal now, such as ${canonicalJson(step.moves[0])}. ${await refusal(host, l, step.moves[0])}`);
        for (const move of legal) {
          const res = await playInLesson(host, l, move);
          if (!res.ok) return failed(`${at}: the learner can't play ${canonicalJson(move)}. ${res.error}`);
          keep(res.lesson);
        }
        if (next.size > WAYS_MAX) return failed(`${at}: there are more than ${WAYS_MAX} ways on from here. Let fewer moves count.`);
      }
      if (unplayed.size) return failed(...[...unplayed].map((m) => `${at}: ${canonicalJson(m)} is never legal here.`));
      if (i < steps.length - 1) ways = [...next.values()];
    }
  } catch (e) {
    return failed((e as Error).message);
  }
  return { ok: true, steps: steps.length, endings: ways.length, problems: [] };
}

async function refusal(host: GameHost, l: Lesson, move: Json): Promise<string> {
  const res = await act(host, l.rec, learner(l.tutorial), { kind: 'move', move });
  return res.ok ? '' : res.error;
}
