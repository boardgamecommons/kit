// tutorial.json: the lesson a game teaches itself with. `bgc tutorial check` plays it on the rules as they are now.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkTutorial, hostOf, playInLesson, readOn, seatsDue, startLesson, tutorialProblem, type Game, type Json, type Lesson, type LessonResult, type SeatId, type Tutorial, type TutorialCheck } from '@boardgamecommons/core';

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
