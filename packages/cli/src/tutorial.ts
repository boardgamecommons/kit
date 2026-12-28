// tutorial.json: the lesson a game teaches itself with. `bgc tutorial check` plays it on the rules as they are now.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { botMove, checkTutorial, hostOf, playInLesson, readOn, seatsDue, startLesson, tutorialProblem, TUTORIAL_TEXT_MAX, type Game, type Json, type Lesson, type LessonResult, type SeatId, type Tutorial, type TutorialCheck } from '@boardgamecommons/core';

export const TUTORIAL = 'tutorial.json';

/** The folder's tutorial, unchecked, or null when it has none. */
export function readTutorial(dir: string): unknown {
  const file = join(dir, TUTORIAL);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${TUTORIAL} is not JSON: ${(e as Error).message}`);
  }
}

export async function checkGameTutorial(game: Game, raw: unknown): Promise<TutorialCheck> {
  const result = await checkTutorial(hostOf(game), raw);
  const { seats } = (raw ?? {}) as Partial<Tutorial>;
  if (result.ok && (seats! < game.minSeats || seats! > game.maxSeats)) return { ...result, ok: false, problems: [`"seats" is ${seats}, but ${game.name} takes ${game.minSeats} to ${game.maxSeats}.`] };
  return result;
}

function openingText(move: Json): string {
  const name = (v: Json) => typeof v === 'string' ? v : JSON.stringify(v);
  const label = move && typeof move === 'object' && !Array.isArray(move)
    ? Object.entries(move).map(([key, value]) => {
        const words = Array.isArray(value) ? value.map(name).join(', ') : name(value);
        return key === 'kind' || key === move.kind || words.startsWith(`${key}-`) ? words : `${key} ${words}`;
      }).join(' ')
    : name(move);
  const text = `Try "${label}" as your opening move. Choose Show me for a hint.`;
  return label && text.length <= TUTORIAL_TEXT_MAX ? text : 'Choose Show me to see one opening move, then play it.';
}

async function draftOpening(game: Game): Promise<Tutorial> {
  const host = hostOf(game);
  const setup = { seats: game.minSeats, seed: 'starter-1' };
  const end = { text: 'You played a legal opening move.' };
  const { rec } = await startLesson(host, { ...setup, steps: [end] }, 'draft');
  const status = await host.status(rec.state);
  for (const seat of status.choosing ?? seatsDue(rec, status)) {
    if (!(await host.view(rec.state, seat)).legalMoves.length) continue;
    const move = await botMove(host, rec, seat);
    return { ...setup, you: seat, steps: [{ text: openingText(move), moves: [move] }, end] };
  }
  throw new Error(`Nobody has an opening move in ${game.name}. Write ${TUTORIAL} with a different setup.`);
}

export async function draftTutorial(game: Game, dir: string): Promise<TutorialCheck> {
  const tutorial = await draftOpening(game);
  const result = await checkGameTutorial(game, tutorial);
  if (!result.ok) throw new Error(result.problems.join(' '));
  try {
    writeFileSync(join(dir, TUTORIAL), `${JSON.stringify(tutorial, null, 2)}\n`, { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${TUTORIAL} already exists. Edit it or run bgc tutorial check.`);
    throw e;
  }
  return result;
}

export interface TutorialEnd {
  step: number;
  view: Json;
  /** Whoever may move there, with what they may play: what to write next. */
  active: { seat: SeatId; legalMoves: Json[] }[];
}

/** The table at a step, following the first legal move that counts at each one before it. */
export async function showTutorial(game: Game, raw: unknown, step?: number): Promise<TutorialEnd> {
  const problem = tutorialProblem(raw);
  if (problem) throw new Error(problem);
  const tutorial = raw as Tutorial;
  const last = Math.min(step ?? tutorial.steps.length, tutorial.steps.length) - 1;
  const host = hostOf(game);
  let lesson: Lesson = await startLesson(host, tutorial, 'show');
  while (lesson.step < last) {
    const { moves } = tutorial.steps[lesson.step];
    let res: LessonResult | undefined;
    if (!moves) res = await readOn(host, lesson);
    else for (const move of (await host.view(lesson.rec.state, tutorial.you ?? 's0')).legalMoves) if ((res = await playInLesson(host, lesson, move)).ok) break;
    if (!res?.ok) throw new Error(`Step ${lesson.step + 1}: ${res?.error ?? 'the learner has no legal move.'}`);
    lesson = res.lesson;
  }
  const { rec } = lesson;
  const activeSeats = seatsDue(rec, await host.status(rec.state));
  const { view } = await host.view(rec.state, tutorial.you ?? 's0');
  return { step: last + 1, view, active: await Promise.all(activeSeats.map(async (seat) => ({ seat, legalMoves: (await host.view(rec.state, seat)).legalMoves }))) };
}
